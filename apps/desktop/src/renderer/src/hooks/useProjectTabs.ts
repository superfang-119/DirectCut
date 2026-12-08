import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectTabMeta } from '../components/TopTitleBar'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { TimelineCanvasHandle } from '../types/magicAnim'
import { makeDefaultProject, makeUuid, normalizeLoadedProject, type Project } from '../types/project'
import { readBrandStorage, removeBrandStorage, writeBrandStorage } from '../../../shared/brand'

const OPEN_TABS_STORAGE_KEY = 'directcut.openTabs.v1'

function normalizeFsPath(p: string): string {
  if (!p) return ''
  const isWin = typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent)
  return isWin ? p.replace(/\//g, '\\').toLowerCase() : p
}

interface PersistedTabSlots {
  filePaths: string[]
  activeFilePath?: string
}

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
  tabSwitchLockedRef?: React.MutableRefObject<boolean>
  autoSaveEnabled?: boolean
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
  onTabsPruned,
  tabSwitchLockedRef,
  autoSaveEnabled = true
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
  const [pendingCloseTab, setPendingCloseTab] = useState<ProjectTabMeta | null>(null)
  const pendingCloseQueueRef = useRef<ProjectTabMeta[]>([])

  const tabSnapshotsRef = useRef<Map<string, TabSnapshot>>(new Map())
  const tabCounterRef = useRef(1)
  const editVersionRef = useRef(0)
  const blockedAutoSavePathsRef = useRef<Set<string>>(new Set())
  const bootRestoredRef = useRef(false)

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

  // 2-second debounced atomic auto-save (respects user Auto-Save setting & blocks damaged/unreadable project paths)
  useEffect(() => {
    if (!autoSaveEnabled || !projectPath || !activeDirty || !window.directCut?.saveRoomSilent) return
    const normScheduled = normalizeFsPath(projectPath)
    if (normScheduled && blockedAutoSavePathsRef.current.has(normScheduled)) return
    const tabIdAtSchedule = activeTabId
    const pathAtSchedule = projectPath
    const versionAtSchedule = editVersionRef.current

    const timer = window.setTimeout(() => {
      if (activeTabIdRef.current !== tabIdAtSchedule || projectPathRef.current !== pathAtSchedule) return
      if (normScheduled && blockedAutoSavePathsRef.current.has(normScheduled)) return
      const json = JSON.stringify({ version: 1, project: projectRef.current }, null, 2) + '\n'
      void window.directCut.saveRoomSilent(pathAtSchedule, json).then((res) => {
        if (!res?.ok) return
        if (activeTabIdRef.current === tabIdAtSchedule) {
          setLastSavedAt(res.savedAt ?? Date.now())
          if (editVersionRef.current === versionAtSchedule) setActiveDirty(false)
        }
      })
    }, 2000)

    return () => window.clearTimeout(timer)
  }, [autoSaveEnabled, autoSaveTick, projectPath, activeDirty, activeTabId, projectRef])

  // 2.5-second debounced async crash-recovery snapshot for dirty Untitled projects
  useEffect(() => {
    if (projectPath || !activeDirty || !window.directCut?.saveRecoverySnapshot) return
    const tabIdAtSchedule = activeTabId
    const titleAtSchedule = projectTitle
    const timer = window.setTimeout(() => {
      if (activeTabIdRef.current !== tabIdAtSchedule || projectPathRef.current) return
      const json = JSON.stringify({ version: 1, project: projectRef.current })
      void window.directCut.saveRecoverySnapshot?.(tabIdAtSchedule, titleAtSchedule, json)
    }, 2500)
    return () => window.clearTimeout(timer)
  }, [autoSaveTick, projectPath, activeDirty, activeTabId, projectTitle, projectRef])

  // Persist open file-backed tab slots to localStorage for restart restoration
  useEffect(() => {
    try {
      const filePaths = Array.from(new Set(tabs.map((t) => t.filePath).filter((p) => Boolean(p))))
      if (filePaths.length === 0) {
        removeBrandStorage(OPEN_TABS_STORAGE_KEY, 'openeditroom.openTabs.v1')
        return
      }
      const activeTab = tabs.find((t) => t.id === activeTabId)
      const payload: PersistedTabSlots = {
        filePaths,
        activeFilePath: activeTab?.filePath || undefined
      }
      writeBrandStorage(OPEN_TABS_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // ignore localStorage errors
    }
  }, [tabs, activeTabId])

  // Mirror dirty state across all open tabs to the main process for close-window guard
  useEffect(() => {
    const dirtyTabs = tabs.filter((t) => t.dirty)
    void window.directCut?.setDirtyState?.({
      hasDirty: dirtyTabs.length > 0,
      dirtyTitles: dirtyTabs.map((t) => t.title)
    })
  }, [tabs])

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
      void window.directCut?.audioControl('seek', snap.playhead)
      // CRITICAL: Tab switch is a local UI project switch -> increment localSyncSeqRef and update refs synchronously
      // so immediate MCP syncProject flushes never serialize the previous tab's stale projectRef.
      localSyncSeqRef.current += 1
      activeTabIdRef.current = snap.id
      projectRef.current = snap.project
      projectTitleRef.current = snap.title
      projectPathRef.current = snap.filePath
      activeDirtyRef.current = snap.dirty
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
      projectRef,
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
      if (tabSwitchLockedRef?.current) {
        showToast(language === 'zh-CN' ? 'Magic AI 运行期间无法切换工程标签' : 'Cannot switch tabs while Magic AI is running', 2200)
        return
      }
      if (targetId === activeTabIdRef.current) return
      saveCurrentTabSnapshot()
      const snap = tabSnapshotsRef.current.get(targetId)
      if (snap) activateTabSnapshot(snap)
    },
    [language, saveCurrentTabSnapshot, activateTabSnapshot, showToast, tabSwitchLockedRef]
  )

  const createNewTab = useCallback(
    (opts?: { id?: string; title?: string; filePath?: string; project?: Project; dirty?: boolean }) => {
      if (tabSwitchLockedRef?.current) {
        showToast(language === 'zh-CN' ? 'Magic AI 运行期间无法新建工程标签' : 'Cannot open new tab while Magic AI is running', 2200)
        return
      }
      saveCurrentTabSnapshot()
      tabCounterRef.current += 1
      const newId = opts?.id || makeUuid()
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
      const nextTabs: ProjectTabMeta[] = [
        ...tabsRef.current,
        { id: newId, title: nextSnap.title, filePath: nextSnap.filePath, dirty: nextSnap.dirty, lastSavedAt: nextSnap.lastSavedAt }
      ]
      tabsRef.current = nextTabs
      setTabs(nextTabs)
      activateTabSnapshot(nextSnap)
    },
    [language, saveCurrentTabSnapshot, activateTabSnapshot, showToast, tabSwitchLockedRef]
  )

  const closeTab = useCallback(
    (targetId: string) => {
      void window.directCut?.deleteRecoverySnapshot?.(targetId)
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
        const onlyList: ProjectTabMeta[] = [{ id: freshId, title: freshSnap.title, filePath: '', dirty: false, lastSavedAt: null }]
        tabsRef.current = onlyList
        setTabs(onlyList)
        activateTabSnapshot(freshSnap)
        window.setTimeout(() => onTabsPrunedRef.current?.(), 0)
        return
      }
      const idx = prevTabs.findIndex((t) => t.id === targetId)
      if (idx < 0) return
      const remaining = prevTabs.filter((t) => t.id !== targetId)
      tabSnapshotsRef.current.delete(targetId)
      tabsRef.current = remaining
      setTabs(remaining)
      if (targetId === activeTabIdRef.current) {
        const nextSnap = tabSnapshotsRef.current.get(remaining[Math.max(0, idx - 1)].id)
        if (nextSnap) activateTabSnapshot(nextSnap)
      }
      window.setTimeout(() => onTabsPrunedRef.current?.(), 0)
    },
    [activateTabSnapshot]
  )

  const openRoomFromContent = useCallback(
    (filePath: string, content: string, opts?: { title?: string; dirty?: boolean; tabId?: string; silentToast?: boolean }): boolean => {
      try {
        const parsed = JSON.parse(content) as { project?: Project }
        const rawProj = (parsed.project ?? parsed) as Project
        if (!rawProj || !Array.isArray(rawProj.clips) || !Array.isArray(rawProj.videoTracks)) {
          const normBad = normalizeFsPath(filePath)
          if (normBad) blockedAutoSavePathsRef.current.add(normBad)
          if (!opts?.silentToast) {
            showToast(
              language === 'zh-CN'
                ? '工程文件结构损坏，已拒绝加载并锁定自动保存以保护原文件'
                : 'Project file structure is corrupted — load aborted and auto-save blocked to protect original file',
              4200
            )
          }
          return false
        }
        const proj = normalizeLoadedProject(rawProj)
        const normTarget = normalizeFsPath(filePath)
        if (normTarget) blockedAutoSavePathsRef.current.delete(normTarget)

        // Deduplicate: if this file is already open in a tab, focus that tab instead of duplicating.
        if (normTarget) {
          const existing = tabsRef.current.find((t) => t.filePath && normalizeFsPath(t.filePath) === normTarget)
          if (existing) {
            switchTab(existing.id)
            return true
          }
        }

        const parts = filePath ? filePath.split(/[\\/]/) : []
        const title = opts?.title || parts[parts.length - 1] || 'Project.room'
        const isDirty = Boolean(opts?.dirty)

        if (!projectPathRef.current && !activeDirtyRef.current && tabsRef.current.length === 1) {
          undoStackRef.current = []
          redoStackRef.current = []
          playheadRef.current = 0
          timelineRef.current?.invalidateDynamic()
          localSyncSeqRef.current += 1
          setProject(proj)
          setProjectPath(filePath)
          setProjectTitle(title)
          setActiveDirty(isDirty)
          setLastSavedAt(filePath ? Date.now() : null)
          selectSingleClip(null)
          setActiveFolderId(null)
        } else {
          createNewTab({ id: opts?.tabId, title, filePath, project: proj, dirty: isDirty })
        }
        if (!opts?.silentToast) {
          showToast(`${ex.toastOpened} ${title}`, 2000)
        }
        return true
      } catch {
        const normBad = normalizeFsPath(filePath)
        if (normBad) blockedAutoSavePathsRef.current.add(normBad)
        if (!opts?.silentToast) {
          showToast(
            language === 'zh-CN'
              ? '工程 JSON 损坏或不可解析，已阻断自动保存保护原文件'
              : 'Project JSON is corrupted/unreadable — auto-save blocked to protect original file',
            4200
          )
        }
        return false
      }
    },
    [
      createNewTab,
      ex.toastOpened,
      language,
      localSyncSeqRef,
      playheadRef,
      redoStackRef,
      selectSingleClip,
      setActiveFolderId,
      setProject,
      showToast,
      switchTab,
      timelineRef,
      undoStackRef
    ]
  )

  const openExternalRoomFile = useCallback(
    async (filePath: string, silentToast = false): Promise<boolean> => {
      if (!filePath) return false
      const normTarget = normalizeFsPath(filePath)
      const existing = tabsRef.current.find((t) => t.filePath && normalizeFsPath(t.filePath) === normTarget)
      if (existing) {
        switchTab(existing.id)
        return true
      }
      const res = await window.directCut?.readRoomFile?.(filePath)
      if (!res || res.ok === false || !('content' in res) || !res.content) {
        const reason = res && 'reason' in res ? res.reason : 'missing'
        if (reason === 'unreadable') {
          if (normTarget) blockedAutoSavePathsRef.current.add(normTarget)
          if (!silentToast) {
            showToast(
              language === 'zh-CN'
                ? '工程文件损坏或不可读，已阻断自动保存以免覆盖原文件'
                : 'Project file is unreadable/corrupted — auto-save blocked to prevent overwrite',
              4200
            )
          }
        } else if (reason === 'missing' && !silentToast) {
          showToast(
            language === 'zh-CN' ? `工程文件不存在：${filePath}` : `Project file missing: ${filePath}`,
            3200
          )
        }
        return false
      }
      return openRoomFromContent(res.filePath, res.content, { silentToast })
    },
    [language, openRoomFromContent, showToast, switchTab]
  )

  const handleOpenRoom = useCallback(async () => {
    const res = await window.directCut?.openRoomDialog()
    if (!res) return
    if (res.ok === false || !('content' in res) || !res.content) {
      const reason = 'reason' in res ? res.reason : 'unreadable'
      const normBad = normalizeFsPath(res.filePath || '')
      if (reason === 'unreadable' && normBad) blockedAutoSavePathsRef.current.add(normBad)
      showToast(
        reason === 'missing'
          ? language === 'zh-CN'
            ? '选中的工程文件不存在'
            : 'Selected project file does not exist'
          : language === 'zh-CN'
            ? '工程文件不可读或已损坏，已阻止自动保存保护原文件'
            : 'Project file is unreadable or corrupted — auto-save blocked to protect original file',
        4200
      )
      return
    }
    openRoomFromContent(res.filePath, res.content)
  }, [language, openRoomFromContent, showToast])

  const saveTabById = useCallback(
    async (targetId: string, forceSaveAs = false): Promise<boolean> => {
      const isActive = targetId === activeTabIdRef.current
      const snap = isActive ? null : tabSnapshotsRef.current.get(targetId)
      const proj = isActive ? projectRef.current : snap?.project
      const curPath = isActive ? projectPathRef.current : (snap?.filePath ?? '')
      const curTitle = isActive ? projectTitleRef.current : (snap?.title ?? 'Untitled.room')
      if (!proj) return false

      const json = JSON.stringify({ version: 1, project: proj }, null, 2) + '\n'
      if (!forceSaveAs && curPath && window.directCut?.saveRoomSilent) {
        const res = await window.directCut.saveRoomSilent(curPath, json)
        if (res?.ok) {
          const normSaved = normalizeFsPath(curPath)
          if (normSaved) blockedAutoSavePathsRef.current.delete(normSaved)
          const savedAt = res.savedAt ?? Date.now()
          void window.directCut?.deleteRecoverySnapshot?.(targetId)
          if (isActive) {
            setActiveDirty(false)
            setLastSavedAt(savedAt)
          } else if (snap) {
            snap.dirty = false
            snap.lastSavedAt = savedAt
            setTabs((prev) => prev.map((t) => (t.id === targetId ? { ...t, dirty: false, lastSavedAt: savedAt } : t)))
          }
          showToast(`${ex.toastSaved} ${curTitle}`, 1800)
          return true
        }
      }

      // Save untitled/background tabs directly without stealing active tab focus.
      const saved = await window.directCut?.saveRoomDialog(json, curTitle)
      if (!saved) return false
      const normSavedAs = normalizeFsPath(saved)
      if (normSavedAs) blockedAutoSavePathsRef.current.delete(normSavedAs)
      const savedAt = Date.now()
      void window.directCut?.deleteRecoverySnapshot?.(targetId)
      const parts = saved.split(/[\\/]/)
      const nextTitle = parts[parts.length - 1] || curTitle
      if (targetId === activeTabIdRef.current) {
        localSyncSeqRef.current += 1
        projectPathRef.current = saved
        projectTitleRef.current = nextTitle
        activeDirtyRef.current = false
        setProjectPath(saved)
        setProjectTitle(nextTitle)
        setActiveDirty(false)
        setLastSavedAt(savedAt)
      } else {
        if (snap) {
          snap.filePath = saved
          snap.title = nextTitle
          snap.dirty = false
          snap.lastSavedAt = savedAt
        }
        const nextTabs = tabsRef.current.map((t) =>
          t.id === targetId ? { ...t, filePath: saved, title: nextTitle, dirty: false, lastSavedAt: savedAt } : t
        )
        tabsRef.current = nextTabs
        setTabs(nextTabs)
      }
      showToast(`${ex.toastSaved} ${nextTitle}`, 2000)
      return true
    },
    [ex.toastSaved, localSyncSeqRef, projectRef, showToast]
  )

  const handleSaveRoom = useCallback(
    async (forceSaveAs = false) => {
      await saveTabById(activeTabIdRef.current, forceSaveAs)
    },
    [saveTabById]
  )

  const requestCloseTab = useCallback(
    (targetId: string) => {
      if (tabSwitchLockedRef?.current) {
        showToast(language === 'zh-CN' ? 'Magic AI 运行期间无法关闭工程标签' : 'Cannot close tabs while Magic AI is running', 2200)
        return
      }
      const target = tabsRef.current.find((t) => t.id === targetId)
      if (!target) return
      if (target.dirty) {
        if (pendingCloseTab && pendingCloseTab.id !== target.id) {
          if (!pendingCloseQueueRef.current.some((q) => q.id === target.id)) {
            pendingCloseQueueRef.current.push(target)
          }
          return
        }
        setPendingCloseTab(target)
        return
      }
      closeTab(targetId)
    },
    [closeTab, language, pendingCloseTab, showToast, tabSwitchLockedRef]
  )

  const closeOtherTabs = useCallback(
    (keepId: string, force = false) => {
      if (tabSwitchLockedRef?.current) {
        showToast(language === 'zh-CN' ? 'Magic AI 运行期间无法关闭其他标签' : 'Cannot close tabs while Magic AI is running', 2200)
        return
      }
      const currentTabs = tabsRef.current
      const others = currentTabs.filter((t) => t.id !== keepId)
      if (others.length === 0) return
      if (activeTabIdRef.current !== keepId) {
        saveCurrentTabSnapshot()
        const keepSnap = tabSnapshotsRef.current.get(keepId)
        if (keepSnap) activateTabSnapshot(keepSnap)
      }

      const cleanIds = new Set<string>()
      const dirtyTabs: ProjectTabMeta[] = []
      for (const t of others) {
        if (t.dirty && !force) dirtyTabs.push(t)
        else cleanIds.add(t.id)
      }

      // Close all clean tabs atomically in one state update (prevents stale closure skipping).
      if (cleanIds.size > 0) {
        for (const cid of cleanIds) {
          void window.directCut?.deleteRecoverySnapshot?.(cid)
          tabSnapshotsRef.current.delete(cid)
        }
        const remaining = tabsRef.current.filter((t) => !cleanIds.has(t.id))
        tabsRef.current = remaining
        setTabs(remaining)
        window.setTimeout(() => onTabsPrunedRef.current?.(), 0)
      }

      // Enqueue all dirty tabs sequentially so every unsaved project gets its own confirmation prompt.
      if (dirtyTabs.length > 0) {
        const [first, ...rest] = dirtyTabs
        pendingCloseQueueRef.current = rest
        setPendingCloseTab(first)
      }
    },
    [activateTabSnapshot, language, saveCurrentTabSnapshot, showToast, tabSwitchLockedRef]
  )

  const confirmCloseTab = useCallback(
    async (decision: 'save' | 'discard' | 'cancel') => {
      const target = pendingCloseTab
      if (!target) return
      if (decision === 'cancel') {
        pendingCloseQueueRef.current = []
        setPendingCloseTab(null)
        return
      }
      if (decision === 'save') {
        const ok = await saveTabById(target.id, false)
        if (!ok) {
          pendingCloseQueueRef.current = []
          setPendingCloseTab(null)
          return
        }
      }
      closeTab(target.id)
      // Advance queued dirty close prompts (skip any already closed)
      let nextPending: ProjectTabMeta | null = null
      while (pendingCloseQueueRef.current.length > 0) {
        const cand = pendingCloseQueueRef.current.shift()!
        const live = tabsRef.current.find((t) => t.id === cand.id)
        if (live) {
          nextPending = live
          break
        }
      }
      setPendingCloseTab(nextPending)
    },
    [closeTab, pendingCloseTab, saveTabById]
  )

  // Listen for OS double-click .room/.cutplay launches & main-process save-all-before-quit requests
  useEffect(() => {
    const offExt = window.directCut?.onOpenExternalFile?.((filePath) => {
      void openExternalRoomFile(filePath, false)
    })
    const offQuitSave = window.directCut?.onRequestSaveAllBeforeQuit?.(() => {
      void (async () => {
        saveCurrentTabSnapshot()
        const dirtyList = tabsRef.current.filter((t) => t.dirty)
        for (const tab of dirtyList) {
          const ok = await saveTabById(tab.id, false)
          if (!ok) {
            void window.directCut?.respondSaveAllBeforeQuit?.(false)
            return
          }
        }
        void window.directCut?.respondSaveAllBeforeQuit?.(true)
      })()
    })
    return () => {
      offExt?.()
      offQuitSave?.()
    }
  }, [openExternalRoomFile, saveCurrentTabSnapshot, saveTabById])

  // Cold-boot restoration: persisted file-backed tabs + crash Recovery snapshots + startup external .room args
  useEffect(() => {
    if (bootRestoredRef.current) return
    bootRestoredRef.current = true

    void (async () => {
      let restoredRecovered = 0
      // 1. Restore previously open file-backed tabs from localStorage
      try {
        const raw = readBrandStorage(OPEN_TABS_STORAGE_KEY, 'openeditroom.openTabs.v1')
        if (raw) {
          const parsed = JSON.parse(raw) as PersistedTabSlots
          if (Array.isArray(parsed.filePaths)) {
            for (const fp of parsed.filePaths) {
              await openExternalRoomFile(fp, true)
            }
            if (parsed.activeFilePath) {
              const norm = normalizeFsPath(parsed.activeFilePath)
              const match = tabsRef.current.find((t) => t.filePath && normalizeFsPath(t.filePath) === norm)
              if (match) switchTab(match.id)
            }
          }
        }
      } catch {
        // ignore storage parse failure
      }

      // 2. Restore any uncleaned crash recovery snapshots for Untitled projects
      try {
        const recs = (await window.directCut?.listRecoverySnapshots?.()) ?? []
        for (const rec of recs) {
          if (openRoomFromContent('', rec.content, { title: rec.title, dirty: true, tabId: rec.tabId, silentToast: true })) {
            restoredRecovered += 1
          }
        }
      } catch {
        // ignore
      }

      // 3. Consume any .room / .cutplay files passed on command line or macOS open-file
      try {
        const pendingFiles = (await window.directCut?.consumePendingExternalFiles?.()) ?? []
        for (const fp of pendingFiles) {
          await openExternalRoomFile(fp, false)
        }
      } catch {
        // ignore
      }

      if (restoredRecovered > 0) {
        showToast(`${ex.toastRecoveredTabs} (${restoredRecovered})`, 3600)
      }
    })()
  }, [ex.toastRecoveredTabs, openExternalRoomFile, openRoomFromContent, showToast, switchTab])

  return {
    tabs,
    tabsRef,
    activeTabId,
    activeTabIdRef,
    projectTitle,
    projectPath,
    projectTitleRef,
    projectPathRef,
    activeDirty,
    lastSavedAt,
    pendingCloseTab,
    setProjectTitle,
    setProjectPath,
    markDirty,
    applyMcpProjectMeta,
    getAllActiveAssetIds,
    switchTab,
    createNewTab,
    closeTab,
    closeOtherTabs,
    requestCloseTab,
    confirmCloseTab,
    openExternalRoomFile,
    handleOpenRoom,
    handleSaveRoom
  }
}
