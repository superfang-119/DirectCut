import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectTabMeta } from '../components/TopTitleBar'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { TimelineCanvasHandle } from '../types/magicAnim'
import { makeDefaultProject, makeUuid, type Project } from '../types/project'

interface TabSnapshot extends ProjectTabMeta {
  project: Project
  undoStack: Project[]
  redoStack: Project[]
  selectedClipId: string | null
  playhead: number
}

interface UseProjectTabsOptions {
  language: AppLanguage
  projectRef: React.MutableRefObject<Project>
  playheadRef: React.MutableRefObject<number>
  selectedClipIdRef: React.MutableRefObject<string | null>
  localSyncSeqRef: React.MutableRefObject<number>
  syncedSeqRef: React.MutableRefObject<number>
  undoStackRef: React.MutableRefObject<Project[]>
  redoStackRef: React.MutableRefObject<Project[]>
  liveBaseRef: React.MutableRefObject<Project | null>
  isLiveDraggingRef: React.MutableRefObject<boolean>
  timelineRef: React.RefObject<TimelineCanvasHandle | null>
  setProject: React.Dispatch<React.SetStateAction<Project>>
  selectSingleClip: (id: string | null) => void
  setActiveFolderId: (id: string | null) => void
  stopPlayback: () => Promise<void>
  updateReadout: (sec: number, peakL: number, peakR: number) => void
  showToast: (msg: string, ms?: number) => void
  onTabsPruned?: () => void
}

export function useProjectTabs({
  language,
  projectRef,
  playheadRef,
  selectedClipIdRef,
  localSyncSeqRef,
  syncedSeqRef,
  undoStackRef,
  redoStackRef,
  liveBaseRef,
  isLiveDraggingRef,
  timelineRef,
  setProject,
  selectSingleClip,
  setActiveFolderId,
  stopPlayback,
  updateReadout,
  showToast,
  onTabsPruned
}: UseProjectTabsOptions) {
  const ex = getExtraTranslations(language)
  const initialTabIdRef = useRef<string>(makeUuid())

  const [tabs, setTabs] = useState<ProjectTabMeta[]>(() => [
    { id: initialTabIdRef.current, title: 'Untitled.room', filePath: '', dirty: false, lastSavedAt: null }
  ])
  const [activeTabId, setActiveTabId] = useState<string>(initialTabIdRef.current)
  const [projectTitle, setProjectTitle] = useState('Untitled.room')
  const [projectPath, setProjectPath] = useState<string>('')
  const [activeDirty, setActiveDirty] = useState(false)
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null)
  const [autoSaveTick, setAutoSaveTick] = useState(0)

  const tabSnapshotsRef = useRef<Map<string, TabSnapshot>>(new Map())
  const tabCounterRef = useRef(1)
  const editVersionRef = useRef(0)

  const tabsRef = useRef<ProjectTabMeta[]>(tabs)
  tabsRef.current = tabs
  const projectTitleRef = useRef<string>(projectTitle)
  projectTitleRef.current = projectTitle
  const projectPathRef = useRef<string>(projectPath)
  projectPathRef.current = projectPath
  const activeTabIdRef = useRef<string>(activeTabId)
  activeTabIdRef.current = activeTabId
  const activeDirtyRef = useRef<boolean>(activeDirty)
  activeDirtyRef.current = activeDirty
  const lastSavedAtRef = useRef<number | null>(lastSavedAt)
  lastSavedAtRef.current = lastSavedAt
  const onTabsPrunedRef = useRef(onTabsPruned)
  onTabsPrunedRef.current = onTabsPruned

  useEffect(() => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId
          ? { ...t, title: projectTitle, filePath: projectPath, dirty: activeDirty, lastSavedAt }
          : t
      )
    )
  }, [activeTabId, projectTitle, projectPath, activeDirty, lastSavedAt])

  const markDirty = useCallback(() => {
    editVersionRef.current += 1
    setActiveDirty(true)
    setAutoSaveTick((v) => v + 1)
  }, [])

  const applyMcpProjectMeta = useCallback(
    (title: string | undefined, filePath: string | undefined) => {
      syncedSeqRef.current = localSyncSeqRef.current
      if (title) setProjectTitle(title)
      setProjectPath(filePath || '')
      setActiveDirty(false)
      if (filePath) setLastSavedAt(Date.now())
    },
    [localSyncSeqRef, syncedSeqRef]
  )

  // 2-second debounced atomic auto-save
  useEffect(() => {
    if (!projectPath || !activeDirty || !window.openEditroom?.saveRoomSilent) return
    const tabIdAtSchedule = activeTabId
    const pathAtSchedule = projectPath
    const versionAtSchedule = editVersionRef.current

    const timer = window.setTimeout(() => {
      if (activeTabIdRef.current !== tabIdAtSchedule || projectPathRef.current !== pathAtSchedule) return
      const json = JSON.stringify({ version: 1, project: projectRef.current }, null, 2) + '\n'
      void window.openEditroom.saveRoomSilent(pathAtSchedule, json).then((res) => {
        if (!res?.ok) return
        if (activeTabIdRef.current === tabIdAtSchedule) {
          setLastSavedAt(res.savedAt ?? Date.now())
          if (editVersionRef.current === versionAtSchedule) setActiveDirty(false)
        }
      })
    }, 2000)

    return () => window.clearTimeout(timer)
  }, [autoSaveTick, projectPath, activeDirty, activeTabId, projectRef])

  const getAllActiveAssetIds = useCallback(() => {
    const ids = new Set<string>()
    for (const a of projectRef.current.assets) ids.add(a.id)
    for (const snap of tabSnapshotsRef.current.values()) {
      for (const a of snap.project.assets) ids.add(a.id)
    }
    return ids
  }, [projectRef])

  const saveCurrentTabSnapshot = useCallback(() => {
    const id = activeTabIdRef.current
    tabSnapshotsRef.current.set(id, {
      id,
      title: projectTitleRef.current,
      filePath: projectPathRef.current,
      dirty: activeDirtyRef.current,
      lastSavedAt: lastSavedAtRef.current,
      project: projectRef.current,
      undoStack: [...undoStackRef.current],
      redoStack: [...redoStackRef.current],
      selectedClipId: selectedClipIdRef.current,
      playhead: playheadRef.current
    })
  }, [playheadRef, projectRef, redoStackRef, selectedClipIdRef, undoStackRef])

  const activateTabSnapshot = useCallback(
    (snap: TabSnapshot) => {
      void stopPlayback()
      liveBaseRef.current = null
      isLiveDraggingRef.current = false
      undoStackRef.current = [...snap.undoStack]
      redoStackRef.current = [...snap.redoStack]
      playheadRef.current = snap.playhead
      timelineRef.current?.invalidateDynamic()
      updateReadout(snap.playhead, 0, 0)
      void window.openEditroom?.audioControl('seek', snap.playhead)
      // CRITICAL: Tab switch is a local UI project switch -> increment localSyncSeqRef.
      localSyncSeqRef.current += 1
      setActiveTabId(snap.id)
      setProject(snap.project)
      setProjectTitle(snap.title)
      setProjectPath(snap.filePath)
      setActiveDirty(snap.dirty)
      setLastSavedAt(snap.lastSavedAt)
      selectSingleClip(snap.selectedClipId)
      setActiveFolderId(null)
    },
    [
      isLiveDraggingRef,
      liveBaseRef,
      localSyncSeqRef,
      playheadRef,
      redoStackRef,
      selectSingleClip,
      setActiveFolderId,
      setProject,
      stopPlayback,
      timelineRef,
      undoStackRef,
      updateReadout
    ]
  )

  const switchTab = useCallback(
    (targetId: string) => {
      if (targetId === activeTabIdRef.current) return
      saveCurrentTabSnapshot()
      const snap = tabSnapshotsRef.current.get(targetId)
      if (snap) activateTabSnapshot(snap)
    },
    [saveCurrentTabSnapshot, activateTabSnapshot]
  )

  const createNewTab = useCallback(
    (opts?: { title?: string; filePath?: string; project?: Project; dirty?: boolean }) => {
      saveCurrentTabSnapshot()
      tabCounterRef.current += 1
      const newId = makeUuid()
      const title = opts?.title ?? `Untitled ${tabCounterRef.current}.room`
      const nextSnap: TabSnapshot = {
        id: newId,
        title,
        filePath: opts?.filePath ?? '',
        dirty: opts?.dirty ?? false,
        lastSavedAt: opts?.filePath ? Date.now() : null,
        project: opts?.project ?? makeDefaultProject(),
        undoStack: [],
        redoStack: [],
        selectedClipId: null,
        playhead: 0
      }
      tabSnapshotsRef.current.set(newId, nextSnap)
      setTabs((prev) => [
        ...prev,
        { id: newId, title: nextSnap.title, filePath: nextSnap.filePath, dirty: nextSnap.dirty, lastSavedAt: nextSnap.lastSavedAt }
      ])
      activateTabSnapshot(nextSnap)
    },
    [saveCurrentTabSnapshot, activateTabSnapshot]
  )

  const closeTab = useCallback(
    (targetId: string) => {
      const prevTabs = tabsRef.current
      if (prevTabs.length <= 1) {
        const freshId = makeUuid()
        const freshSnap: TabSnapshot = {
          id: freshId,
          title: 'Untitled.room',
          filePath: '',
          dirty: false,
          lastSavedAt: null,
          project: makeDefaultProject(),
          undoStack: [],
          redoStack: [],
          selectedClipId: null,
          playhead: 0
        }
        tabSnapshotsRef.current.clear()
        tabSnapshotsRef.current.set(freshId, freshSnap)
        setTabs([{ id: freshId, title: freshSnap.title, filePath: '', dirty: false, lastSavedAt: null }])
        activateTabSnapshot(freshSnap)
        window.setTimeout(() => onTabsPrunedRef.current?.(), 0)
        return
      }
      const idx = prevTabs.findIndex((t) => t.id === targetId)
      if (idx < 0) return
      const remaining = prevTabs.filter((t) => t.id !== targetId)
      tabSnapshotsRef.current.delete(targetId)
      setTabs(remaining)
      if (targetId === activeTabIdRef.current) {
        const nextSnap = tabSnapshotsRef.current.get(remaining[Math.max(0, idx - 1)].id)
        if (nextSnap) activateTabSnapshot(nextSnap)
      }
      window.setTimeout(() => onTabsPrunedRef.current?.(), 0)
    },
    [activateTabSnapshot]
  )

  const handleOpenRoom = useCallback(async () => {
    const res = await window.openEditroom?.openRoomDialog()
    if (!res) return
    try {
      const parsed = JSON.parse(res.content)
      const proj = (parsed.project ?? parsed) as Project
      const parts = res.filePath.split(/[\\/]/)
      const title = parts[parts.length - 1] || 'Project.room'
      if (!projectPathRef.current && !activeDirtyRef.current) {
        undoStackRef.current = []
        redoStackRef.current = []
        playheadRef.current = 0
        timelineRef.current?.invalidateDynamic()
        localSyncSeqRef.current += 1
        setProject(proj)
        setProjectPath(res.filePath)
        setProjectTitle(title)
        setActiveDirty(false)
        setLastSavedAt(Date.now())
        selectSingleClip(null)
        setActiveFolderId(null)
      } else {
        createNewTab({ title, filePath: res.filePath, project: proj, dirty: false })
      }
      showToast(`${ex.toastOpened} ${title}`, 2000)
    } catch {
      showToast(ex.casesLoadFailed, 2800)
    }
  }, [
    createNewTab,
    ex.casesLoadFailed,
    ex.toastOpened,
    localSyncSeqRef,
    playheadRef,
    redoStackRef,
    selectSingleClip,
    setActiveFolderId,
    setProject,
    showToast,
    timelineRef,
    undoStackRef
  ])

  const handleSaveRoom = useCallback(
    async (forceSaveAs = false) => {
      const json = JSON.stringify({ version: 1, project: projectRef.current }, null, 2) + '\n'
      const existingPath = projectPathRef.current
      if (!forceSaveAs && existingPath && window.openEditroom?.saveRoomSilent) {
        const res = await window.openEditroom.saveRoomSilent(existingPath, json)
        if (res?.ok) {
          setActiveDirty(false)
          setLastSavedAt(res.savedAt ?? Date.now())
          showToast(`${ex.toastSaved} ${projectTitleRef.current}`, 1800)
          return
        }
      }
      const saved = await window.openEditroom?.saveRoomDialog(json, projectTitleRef.current)
      if (saved) {
        localSyncSeqRef.current += 1
        setProjectPath(saved)
        const parts = saved.split(/[\\/]/)
        const nextTitle = parts[parts.length - 1] || projectTitleRef.current
        setProjectTitle(nextTitle)
        setActiveDirty(false)
        setLastSavedAt(Date.now())
        showToast(`${ex.toastSaved} ${nextTitle}`, 2000)
      }
    },
    [ex.toastSaved, localSyncSeqRef, projectRef, showToast]
  )

  return {
    tabs,
    activeTabId,
    projectTitle,
    projectPath,
    projectTitleRef,
    projectPathRef,
    activeDirty,
    lastSavedAt,
    setProjectTitle,
    setProjectPath,
    markDirty,
    applyMcpProjectMeta,
    getAllActiveAssetIds,
    switchTab,
    createNewTab,
    closeTab,
    handleOpenRoom,
    handleSaveRoom
  }
}
