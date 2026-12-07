import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EngineStatus, ExportQueueJob, McpServerStatus } from '../../preload/index.d'
import { ContextMenu } from './components/ContextMenu'
import { InspectorPane } from './components/InspectorPane'
import { MagicNotePopover } from './components/MagicNotePopover'
import { MagicShowOverlay } from './components/MagicShowOverlay'
import { MagicThinkingOverlay } from './components/MagicThinkingOverlay'
import { MediaLibraryPane, type FolderDraftMode } from './components/MediaLibraryPane'
import { PreviewStagePane } from './components/PreviewStagePane'
import { TimelineCanvas } from './components/TimelineCanvas'
import { TimelineToolbar, TrackHeaders } from './components/TimelineToolbarAndHeaders'
import { TopTitleBar, type ResolvedTheme, type ThemeMode } from './components/TopTitleBar'
import { videoScopeBus } from './components/VideoScopesPanel'
import { useContextMenus } from './hooks/useContextMenus'
import { useEditorShortcuts } from './hooks/useEditorShortcuts'
import { useMagicChoreography } from './hooks/useMagicChoreography'
import { useMediaAssets } from './hooks/useMediaAssets'
import { useProjectTabs } from './hooks/useProjectTabs'
import { useTimelineActions } from './hooks/useTimelineActions'
import {
  detectInitialLanguage,
  getTranslations,
  LANGUAGE_STORAGE_KEY,
  normalizeLanguage,
  type AppLanguage
} from './i18n'
import { getExtraTranslations } from './i18nExtra'
import type { TimelineCanvasHandle } from './types/magicAnim'
import {
  defaultColorGrade,
  makeDefaultProject,
  normalizeFolderAssetIds,
  normalizeLoadedProject,
  normalizeMagicHistory,
  projectDuration,
  splitProjectAt,
  type MagicHistoryEntry,
  type MediaAsset,
  type MediaFolder,
  type Project,
  type ScopeMode
} from './types/project'

// Lazy-loaded heavy modals & command bar (split into on-demand async chunks to slash startup JS)
const CaseLibraryModal = React.lazy(() => import('./components/CaseLibraryModal').then((m) => ({ default: m.CaseLibraryModal })))
const ExportModal = React.lazy(() => import('./components/ExportModal').then((m) => ({ default: m.ExportModal })))
const HealthCheckModal = React.lazy(() => import('./components/HealthCheckModal').then((m) => ({ default: m.HealthCheckModal })))
const MagicBar = React.lazy(() => import('./components/MagicBar').then((m) => ({ default: m.MagicBar })))
const McpAgentsModal = React.lazy(() => import('./components/McpAgentsModal').then((m) => ({ default: m.McpAgentsModal })))
const SettingsModal = React.lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })))
const ShortcutsModal = React.lazy(() => import('./components/ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })))

type ShuttleRate = -4 | -2 | -1 | 0 | 1 | 2 | 4

const PREVIEW_MAX_EDGE = 854
const PREVIEW_MAX_PIXELS = 854 * 480
const LIVE_SYNC_THROTTLE_MS = 33
const isWindowsPlatform = typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent)

function computeInitialLibWidth(): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1480
  return Math.round(Math.max(200, Math.min(284, vw * 0.19)))
}

function computeInitialTimelineHeight(): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 940
  return Math.round(Math.max(176, Math.min(340, vh * 0.34)))
}

function clampLibWidth(w: number, vw: number): number {
  const maxW = Math.max(184, Math.min(420, Math.floor(vw * 0.30)))
  return Math.round(Math.max(184, Math.min(maxW, w)))
}

function clampTimelineHeight(h: number, vh: number): number {
  const maxH = Math.max(164, Math.min(Math.floor(vh * 0.52), vh - 290))
  return Math.round(Math.max(164, Math.min(maxH, h)))
}

function computePreviewRenderSize(projW: number, projH: number): { w: number; h: number } {
  const sw = Math.max(2, projW || 1920)
  const sh = Math.max(2, projH || 1080)
  const scale = Math.min(
    PREVIEW_MAX_EDGE / Math.max(sw, sh),
    Math.sqrt(PREVIEW_MAX_PIXELS / (sw * sh))
  )
  const w = Math.max(2, Math.floor((sw * scale) / 2) * 2)
  const h = Math.max(2, Math.floor((sh * scale) / 2) * 2)
  return { w, h }
}

function formatTimecode(sec: number, fps = 30): string {
  const clamped = Math.max(0, sec)
  const totalFrames = Math.floor(clamped * fps)
  const f = totalFrames % Math.max(1, Math.round(fps))
  const totalSec = Math.floor(totalFrames / Math.max(1, Math.round(fps)))
  const s = totalSec % 60
  const m = Math.floor(totalSec / 60) % 60
  const h = Math.floor(totalSec / 3600)
  return [h, m, s, f].map((v) => String(v).padStart(2, '0')).join(':')
}

export function App(): React.ReactElement {
  const [theme, setTheme] = useState<ThemeMode>('dark')
  const [systemLight, setSystemLight] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)').matches : false
  )
  const [language, setLanguage] = useState<AppLanguage>(() => detectInitialLanguage())
  const [project, setProject] = useState<Project>(() => makeDefaultProject())

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(() => new Set())
  const [tool, setTool] = useState<'select' | 'blade'>('select')
  const [stripMode, setStripMode] = useState(true)
  const [snapOn, setSnapOn] = useState(true)
  const [stickyOn, setStickyOn] = useState(true)
  const [timelinePps, setTimelinePps] = useState(72)
  const [fitSignal, setFitSignal] = useState(0)
  const [scopeMode, setScopeMode] = useState<ScopeMode>('histogram')
  const [isPlaying, setIsPlaying] = useState(false)
  const [shuttleRate, setShuttleRate] = useState<ShuttleRate>(0)

  const [showExport, setShowExport] = useState(false)
  const [showMcpModal, setShowMcpModal] = useState(false)
  const [showMagicBar, setShowMagicBar] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showHealthModal, setShowHealthModal] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showCases, setShowCases] = useState(false)

  const [showGuides, setShowGuides] = useState(false)
  const [overlayEnabled, setOverlayEnabled] = useState(true)
  const [showInspectorCaptions, setShowInspectorCaptions] = useState(false)
  const [swarmEnabled, setSwarmEnabled] = useState(true)
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null)
  const [exportJobs, setExportJobs] = useState<ExportQueueJob[]>([])
  const [statusToast, setStatusToast] = useState<string>('')
  const [aiSearchIds, setAiSearchIds] = useState<Set<string> | null>(null)
  const [libWidth, setLibWidth] = useState<number>(() => computeInitialLibWidth())
  const [timelineHeight, setTimelineHeight] = useState<number>(() => computeInitialTimelineHeight())
  const [searchQuery, setSearchQuery] = useState('')
  const [mediaFilter, setMediaFilter] = useState<'all' | 'video' | 'image' | 'audio'>('all')
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null)
  const [showHiddenMedia, setShowHiddenMedia] = useState(false)
  const [folderDraftMode, setFolderDraftMode] = useState<FolderDraftMode>(null)
  const [folderDraftName, setFolderDraftName] = useState('')
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null)
  const [dragHover, setDragHover] = useState(false)

  // Undo/Redo & live-drag throttle refs
  const undoStackRef = useRef<Project[]>([])
  const redoStackRef = useRef<Project[]>([])
  const liveBaseRef = useRef<Project | null>(null)
  const isLiveDraggingRef = useRef(false)
  const syncThrottleTimerRef = useRef<number | null>(null)

  // Monotonic local-edit version guard: strictly prevents stale Renderer snapshots from overwriting C++ McpEngine.
  const localSyncSeqRef = useRef(0)
  const syncedSeqRef = useRef(0)
  const pendingMcpUiRef = useRef<Map<string, unknown>>(new Map())
  const prevRenderedUiRef = useRef<Record<string, unknown> | null>(null)

  const projectRef = useRef<Project>(project)
  projectRef.current = project
  const selectedClipIdRef = useRef<string | null>(selectedClipId)
  selectedClipIdRef.current = selectedClipId
  const selectedClipIdsRef = useRef<Set<string>>(selectedClipIds)
  selectedClipIdsRef.current = selectedClipIds
  const draggingAssetRef = useRef<MediaAsset | null>(null)
  const shuttleRateRef = useRef<ShuttleRate>(shuttleRate)
  shuttleRateRef.current = shuttleRate
  const toastTimerRef = useRef<number | null>(null)
  const pruneUnusedAssetCachesRef = useRef<() => void>(() => {})

  const playheadRef = useRef(0)
  const timelineRef = useRef<TimelineCanvasHandle | null>(null)
  const tcDomRef = useRef<HTMLSpanElement>(null)
  const meterLRef = useRef<HTMLDivElement>(null)
  const meterRRef = useRef<HTMLDivElement>(null)
  const viewerStageRef = useRef<HTMLDivElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const renderInFlightRef = useRef(false)
  const pendingRenderTimeRef = useRef<number | null>(null)
  const projectDimsRef = useRef({ width: project.width, height: project.height })
  projectDimsRef.current = { width: project.width, height: project.height }
  const [viewerCssSize, setViewerCssSize] = useState<{ w: number; h: number }>({ w: 640, h: 360 })

  const resolvedTheme: ResolvedTheme = theme === 'system' ? (systemLight ? 'light' : 'dark') : theme
  const ex = useMemo(() => getExtraTranslations(language), [language])
  const totalDur = projectDuration(project)
  const selectedClip = useMemo(() => project.clips.find((c) => c.id === selectedClipId) ?? null, [project.clips, selectedClipId])
  const folders: MediaFolder[] = project.folders ?? []
  const hiddenSet = useMemo(() => new Set<string>(project.hiddenMedia ?? []), [project.hiddenMedia])

  useEffect(() => {
    if (!window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (ev: MediaQueryListEvent): void => setSystemLight(ev.matches)
    setSystemLight(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme)
  }, [resolvedTheme])

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  useEffect(() => {
    const onResize = (): void => {
      setLibWidth((cur) => clampLibWidth(cur, window.innerWidth))
      setTimelineHeight((cur) => clampTimelineHeight(cur, window.innerHeight))
    }
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const updateSelection = useCallback((ids: Set<string>, primaryId: string | null) => {
    const clean = new Set(ids)
    const primary = primaryId && clean.has(primaryId) ? primaryId : (Array.from(clean)[0] ?? null)
    setSelectedClipIds(clean)
    setSelectedClipId(primary)
  }, [])

  const selectSingleClip = useCallback((id: string | null) => {
    setSelectedClipId(id)
    setSelectedClipIds(id ? new Set([id]) : new Set())
  }, [])

  // Keep preview canvas aspect locked to sequence aspect
  useEffect(() => {
    const stage = viewerStageRef.current
    if (!stage) return
    const updateSize = (): void => {
      const availW = Math.max(64, stage.clientWidth - 32)
      const availH = Math.max(64, stage.clientHeight - 32)
      const aspect = Math.max(0.1, (project.width || 1920) / Math.max(1, project.height || 1080))
      const w = availW / availH >= aspect ? Math.round(availH * aspect) : availW
      const h = availW / availH >= aspect ? availH : Math.round(availW / aspect)
      setViewerCssSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    updateSize()
    const ro = new ResizeObserver(updateSize)
    ro.observe(stage)
    return () => ro.disconnect()
  }, [project.width, project.height])

  // Zero-React-re-render preview painter: zero-copy RGBA view + out-of-band throttled scope bus!
  const paintPreviewAt = useCallback(async (timeSec: number) => {
    if (!window.openEditroom) return
    if (renderInFlightRef.current) {
      pendingRenderTimeRef.current = timeSec
      return
    }
    renderInFlightRef.current = true
    try {
      const { w: reqW, h: reqH } = computePreviewRenderSize(projectDimsRef.current.width, projectDimsRef.current.height)
      const frame = await window.openEditroom.renderFrame(timeSec, reqW, reqH)
      const canvas = previewCanvasRef.current
      if (frame && canvas) {
        if (canvas.width !== frame.width || canvas.height !== frame.height) {
          canvas.width = frame.width
          canvas.height = frame.height
        }
        const ctx = canvas.getContext('2d')
        const clamped = new Uint8ClampedArray(
          frame.rgba.buffer as ArrayBuffer,
          frame.rgba.byteOffset,
          frame.rgba.byteLength
        )
        if (ctx) {
          ctx.putImageData(new ImageData(clamped, frame.width, frame.height), 0, 0)
        }
        videoScopeBus.publishFrame(frame.rgba, frame.width, frame.height)
      }
    } finally {
      renderInFlightRef.current = false
      if (pendingRenderTimeRef.current !== null) {
        const nextT = pendingRenderTimeRef.current
        pendingRenderTimeRef.current = null
        void paintPreviewAt(nextT)
      }
    }
  }, [])

  const showToast = useCallback((msg: string, ms = 3200) => {
    setStatusToast(msg)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      setStatusToast('')
      toastTimerRef.current = null
    }, ms)
  }, [])

  const handleChangeLanguage = useCallback(
    (nextLang: AppLanguage, fromMcp = false) => {
      setLanguage(nextLang)
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLang)
      } catch {
        // ignore
      }
      void window.openEditroom?.setAppPrefs?.({ language: nextLang })
      if (!fromMcp) showToast(getTranslations(nextLang).languageSwitched, 2200)
    },
    [showToast]
  )

  const handleChangeTheme = useCallback((nextTheme: ThemeMode) => {
    setTheme(nextTheme)
    void window.openEditroom?.setAppPrefs?.({ theme: nextTheme })
  }, [])

  const handleCycleTheme = useCallback(() => {
    const order: ThemeMode[] = ['dark', 'grey', 'amber', 'light', 'system']
    handleChangeTheme(order[(order.indexOf(theme) + 1) % order.length])
  }, [handleChangeTheme, theme])

  const updateReadout = useCallback(
    (sec: number, peakL: number, peakR: number) => {
      if (tcDomRef.current) tcDomRef.current.textContent = formatTimecode(sec, project.fps)
      if (meterLRef.current && meterRRef.current) {
        meterLRef.current.style.height = `${Math.min(100, peakL * 100)}%`
        meterRRef.current.style.height = `${Math.min(100, peakR * 100)}%`
      }
    },
    [project.fps]
  )
  const updateReadoutRef = useRef(updateReadout)
  updateReadoutRef.current = updateReadout

  const stopPlayback = useCallback(async () => {
    setShuttleRate(0)
    setIsPlaying(false)
    await window.openEditroom?.audioControl('pause')
    updateReadout(playheadRef.current, 0, 0)
  }, [updateReadout])

  // Multi-tab state, .room file open/save, and 2s atomic auto-save
  const {
    tabs,
    activeTabId,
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
    requestCloseTab,
    confirmCloseTab,
    openExternalRoomFile,
    handleOpenRoom,
    handleSaveRoom
  } = useProjectTabs({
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
    onTabsPruned: () => pruneUnusedAssetCachesRef.current()
  })

  // Media assets hook with automatic ObjectURL / waveform GC across all open tabs
  const { thumbs, waveforms, assetBpm, loadThumbnailsForAssets, importFiles, pruneUnusedAssetCaches } = useMediaAssets({
    project,
    getAllActiveAssetIds,
    onAssetsImported: useCallback(
      (addedAssets: MediaAsset[]) => {
        localSyncSeqRef.current += 1
        setProject((prev) => ({ ...prev, assets: [...prev.assets, ...addedAssets] }))
        markDirty()
      },
      [markDirty]
    ),
    onToast: showToast,
    importedLabel: ex.toastImportedCount
  })
  pruneUnusedAssetCachesRef.current = pruneUnusedAssetCaches

  // Editroom 1:1 AI Choreography, Auto-Edit & Case Library runner
  const {
    magicMarksRef,
    landedClipIdsRef,
    magicStage,
    magicWorker,
    magicColor,
    magicActivity,
    magicFocusAssetId,
    magicGhostClips,
    activeShowPlan,
    showTriggerSeq,
    abortSeq,
    magicNote,
    setMagicNote,
    magicBtnHover,
    setMagicBtnHover,
    autoEditBusy,
    caseLoadingId,
    caseLoadingMode,
    handleMagicStageEventRef,
    handleMagicStageEvent,
    triggerShowPlan,
    scheduleMagicNote,
    handleShowComplete,
    handleAbortMagic,
    handleLoadCase,
    handleAutoEdit
  } = useMagicChoreography({
    language,
    swarmEnabled,
    projectRef,
    projectTitleRef,
    projectPathRef,
    playheadRef,
    localSyncSeqRef,
    syncedSeqRef,
    undoStackRef,
    redoStackRef,
    timelineRef,
    setProject,
    setProjectTitle,
    setProjectPath,
    setShowCases,
    setFitSignal,
    setStatusToast,
    selectSingleClip,
    loadThumbnailsForAssets,
    markDirty,
    paintPreviewAt,
    showToast
  })

  // Native engine & MCP IPC subscriptions
  useEffect(() => {
    if (!window.openEditroom) return
    void window.openEditroom.getEngineStatus().then(setEngineStatus)
    void window.openEditroom.getMcpStatus().then(setMcpStatus)
    void window.openEditroom.getExportQueue?.().then((jobs) => {
      if (Array.isArray(jobs)) setExportJobs(jobs)
    })

    const offProj = window.openEditroom.onMcpProjectUpdated((roomJson) => {
      try {
        const parsed = JSON.parse(roomJson)
        const nextProj = normalizeLoadedProject((parsed.project ?? parsed) as Project)
        // CRITICAL: Never increment localSyncSeqRef on MCP-originated updates!
        syncedSeqRef.current = localSyncSeqRef.current
        setProject((prev) => {
          undoStackRef.current.push(prev)
          if (undoStackRef.current.length > 200) undoStackRef.current.shift()
          redoStackRef.current = []
          return nextProj
        })
        markDirty()
        void paintPreviewAt(playheadRef.current)
      } catch {
        // ignore
      }
    })
    const offPlay = window.openEditroom.onMcpPlayback(({ action, time }) => {
      if (action === 'seek') {
        playheadRef.current = time
        timelineRef.current?.invalidateDynamic()
        updateReadoutRef.current(time, 0, 0)
        void window.openEditroom.audioControl('seek', time)
        void paintPreviewAt(time)
      } else if (action === 'play') {
        void window.openEditroom.audioControl('play')
        setShuttleRate(1)
        setIsPlaying(true)
      } else if (action === 'pause') {
        void window.openEditroom.audioControl('pause')
        setShuttleRate(0)
        setIsPlaying(false)
        updateReadoutRef.current(playheadRef.current, 0, 0)
      }
    })
    const offStatus = window.openEditroom.onMcpStatusChanged(setMcpStatus)
    const offUi = window.openEditroom.onMcpUiPatched?.((patch) => {
      if ('selected_clip_id' in patch) {
        const sid = typeof patch.selected_clip_id === 'string' ? patch.selected_clip_id : null
        pendingMcpUiRef.current.set('selected_clip_id', sid)
        selectSingleClip(sid)
      }
      if (patch.tool === 'select' || patch.tool === 'blade') {
        pendingMcpUiRef.current.set('tool', patch.tool)
        setTool(patch.tool)
      }
      if (
        patch.theme === 'dark' ||
        patch.theme === 'grey' ||
        patch.theme === 'amber' ||
        patch.theme === 'light' ||
        patch.theme === 'system'
      ) {
        pendingMcpUiRef.current.set('theme', patch.theme)
        setTheme(patch.theme)
        void window.openEditroom?.setAppPrefs?.({ theme: patch.theme })
      }
      if (typeof patch.language === 'string') {
        const normLang = normalizeLanguage(patch.language)
        if (normLang) {
          pendingMcpUiRef.current.set('language', normLang)
          handleChangeLanguage(normLang, true)
        }
      }
      if (patch.scope_mode === 'histogram' || patch.scope_mode === 'waveform' || patch.scope_mode === 'parade') {
        pendingMcpUiRef.current.set('scope_mode', patch.scope_mode)
        setScopeMode(patch.scope_mode)
      }
      if (typeof patch.strip_mode === 'boolean') {
        pendingMcpUiRef.current.set('strip_mode', patch.strip_mode)
        setStripMode(patch.strip_mode)
      }
      if (typeof patch.snap === 'boolean') {
        pendingMcpUiRef.current.set('snap', patch.snap)
        setSnapOn(patch.snap)
      }
      if (typeof patch.sticky === 'boolean') {
        pendingMcpUiRef.current.set('sticky', patch.sticky)
        setStickyOn(patch.sticky)
      }
      if (patch.media_filter === 'all' || patch.media_filter === 'video' || patch.media_filter === 'image' || patch.media_filter === 'audio') {
        pendingMcpUiRef.current.set('media_filter', patch.media_filter)
        setMediaFilter(patch.media_filter)
      }
      if (typeof patch.search_query === 'string') {
        pendingMcpUiRef.current.set('search_query', patch.search_query)
        setSearchQuery(patch.search_query)
      }
      if ('active_folder' in patch) {
        const af = typeof patch.active_folder === 'string' && patch.active_folder ? patch.active_folder : null
        pendingMcpUiRef.current.set('active_folder', af)
        setActiveFolderId(af)
      }
      if (typeof patch.show_hidden_media === 'boolean') {
        pendingMcpUiRef.current.set('show_hidden_media', patch.show_hidden_media)
        setShowHiddenMedia(patch.show_hidden_media)
      }
      if (typeof patch.show_guides === 'boolean') {
        pendingMcpUiRef.current.set('show_guides', patch.show_guides)
        setShowGuides(patch.show_guides)
      }
      if (
        patch.modal === 'none' ||
        patch.modal === 'export' ||
        patch.modal === 'mcp' ||
        patch.modal === 'magic' ||
        patch.modal === 'shortcuts' ||
        patch.modal === 'health' ||
        patch.modal === 'settings' ||
        patch.modal === 'cases'
      ) {
        pendingMcpUiRef.current.set('modal', patch.modal)
        setShowExport(patch.modal === 'export')
        setShowMcpModal(patch.modal === 'mcp')
        setShowMagicBar(patch.modal === 'magic')
        setShowShortcuts(patch.modal === 'shortcuts')
        setShowHealthModal(patch.modal === 'health')
        setShowSettings(patch.modal === 'settings')
        setShowCases(patch.modal === 'cases')
      }
      if (typeof patch.toast === 'string' && patch.toast.length > 0) {
        showToast(patch.toast, 3600)
      }
    })
    const offMeta = window.openEditroom.onMcpProjectMeta?.(({ title, filePath }) => {
      applyMcpProjectMeta(title, filePath)
    })
    const offMagicStage = window.openEditroom.onMagicStage?.((ev) => {
      handleMagicStageEventRef.current(ev)
    })
    const offExportQueue = window.openEditroom.onExportQueueUpdated?.((jobs) => {
      if (Array.isArray(jobs)) setExportJobs(jobs)
    })
    void window.openEditroom.getMagicConfig?.().then((cfg) => {
      if (cfg && typeof cfg.swarmEnabled === 'boolean') setSwarmEnabled(cfg.swarmEnabled)
    })
    void window.openEditroom.getAppPrefs?.().then((prefs) => {
      if (!prefs) return
      const savedLang = normalizeLanguage(prefs.language)
      if (savedLang && !pendingMcpUiRef.current.has('language')) {
        setLanguage(savedLang)
        try {
          window.localStorage.setItem(LANGUAGE_STORAGE_KEY, savedLang)
        } catch {
          // ignore
        }
      }
      if (
        !pendingMcpUiRef.current.has('theme') &&
        (prefs.theme === 'dark' ||
          prefs.theme === 'grey' ||
          prefs.theme === 'amber' ||
          prefs.theme === 'light' ||
          prefs.theme === 'system')
      ) {
        setTheme(prefs.theme)
      }
    })
    return () => {
      offProj()
      offPlay()
      offStatus()
      offUi?.()
      offMeta?.()
      offMagicStage?.()
      offExportQueue?.()
    }
  }, [applyMcpProjectMeta, handleChangeLanguage, handleMagicStageEventRef, markDirty, paintPreviewAt, selectSingleClip, showToast])

  // Mirror local UI state deltas incrementally back to C++ McpEngine
  useEffect(() => {
    const activeModal = showExport
      ? 'export'
      : showMcpModal
        ? 'mcp'
        : showMagicBar
          ? 'magic'
          : showShortcuts
            ? 'shortcuts'
            : showHealthModal
              ? 'health'
              : showSettings
                ? 'settings'
                : showCases
                  ? 'cases'
                  : 'none'
    const currentUi: Record<string, unknown> = {
      theme,
      language,
      tool,
      strip_mode: stripMode,
      snap: snapOn,
      sticky: stickyOn,
      media_filter: mediaFilter,
      search_query: searchQuery,
      modal: activeModal,
      scope_mode: scopeMode,
      selected_clip_id: selectedClipId,
      active_folder: activeFolderId,
      show_hidden_media: showHiddenMedia,
      show_guides: showGuides
    }
    const prev = prevRenderedUiRef.current
    const delta: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(currentUi)) {
      if (pendingMcpUiRef.current.has(k)) {
        if (pendingMcpUiRef.current.get(k) === v) pendingMcpUiRef.current.delete(k)
        continue
      }
      if (!prev || prev[k] !== v) delta[k] = v
    }
    prevRenderedUiRef.current = currentUi
    if (Object.keys(delta).length > 0) {
      void window.openEditroom?.syncUiState?.(delta)
    }
  }, [
    theme,
    language,
    tool,
    stripMode,
    snapOn,
    stickyOn,
    mediaFilter,
    searchQuery,
    showExport,
    showMcpModal,
    showMagicBar,
    showShortcuts,
    showHealthModal,
    showSettings,
    showCases,
    scopeMode,
    selectedClipId,
    activeFolderId,
    showHiddenMedia,
    showGuides
  ])

  const flushSyncProjectToNative = useCallback(() => {
    if (syncThrottleTimerRef.current !== null) {
      window.clearTimeout(syncThrottleTimerRef.current)
      syncThrottleTimerRef.current = null
    }
    if (!window.openEditroom) return
    if (localSyncSeqRef.current === syncedSeqRef.current) return
    syncedSeqRef.current = localSyncSeqRef.current
    const json = JSON.stringify({ version: 1, project: projectRef.current })
    void window.openEditroom
      .syncProject(json, projectTitleRef.current, projectPathRef.current)
      .then(() => paintPreviewAt(playheadRef.current))
  }, [paintPreviewAt, projectPathRef, projectTitleRef])

  // Sync local edits to C++20 engine (throttled 33ms during continuous slider drags; immediate for discrete edits)
  useEffect(() => {
    if (!window.openEditroom) return
    if (localSyncSeqRef.current === syncedSeqRef.current) {
      void paintPreviewAt(playheadRef.current)
      return
    }
    if (isLiveDraggingRef.current) {
      if (syncThrottleTimerRef.current === null) {
        syncThrottleTimerRef.current = window.setTimeout(() => {
          syncThrottleTimerRef.current = null
          flushSyncProjectToNative()
        }, LIVE_SYNC_THROTTLE_MS)
      }
      return
    }
    flushSyncProjectToNative()
  }, [project, projectTitle, projectPath, paintPreviewAt, flushSyncProjectToNative])

  useEffect(() => {
    return () => {
      if (syncThrottleTimerRef.current !== null) window.clearTimeout(syncThrottleTimerRef.current)
    }
  }, [])

  // Semantic & quoted-speech media search
  useEffect(() => {
    const q = searchQuery.trim()
    if (!q || !window.openEditroom || project.assets.length === 0) {
      setAiSearchIds(null)
      return
    }
    const timer = window.setTimeout(() => {
      const quoted = q.match(/"([^"]+)"/)
      const said = quoted ? quoted[1] : ''
      const shows = quoted ? q.replace(quoted[0], '').trim() : q
      void window.openEditroom.searchMedia(shows, said).then((res) => {
        if (res && Array.isArray(res.found)) {
          setAiSearchIds(new Set(res.found.map((f) => f.asset_id)))
        }
      })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [searchQuery, project.assets.length])

  const seekTo = useCallback(
    (timeSec: number, scrubAudio = false) => {
      const clamped = Math.max(0, Math.min(Math.max(0.1, projectDuration(projectRef.current)), timeSec))
      playheadRef.current = clamped
      timelineRef.current?.invalidateDynamic()
      updateReadout(clamped, 0, 0)
      void window.openEditroom?.audioControl('seek', clamped)
      if (scrubAudio && !isPlaying) void window.openEditroom?.audioControl('scrub', clamped)
      void paintPreviewAt(clamped)
    },
    [isPlaying, paintPreviewAt, updateReadout]
  )

  const mutateProject = useCallback(
    (fn: (prev: Project) => Project) => {
      isLiveDraggingRef.current = false
      localSyncSeqRef.current += 1
      markDirty()
      setProject((prev) => {
        const next = fn(prev)
        if (next === prev) return prev
        undoStackRef.current.push(prev)
        if (undoStackRef.current.length > 200) undoStackRef.current.shift()
        redoStackRef.current = []
        return next
      })
    },
    [markDirty]
  )

  const liveProject = useCallback((fn: (prev: Project) => Project) => {
    isLiveDraggingRef.current = true
    localSyncSeqRef.current += 1
    setProject((prev) => {
      if (!liveBaseRef.current) liveBaseRef.current = prev
      return fn(prev)
    })
  }, [])

  const commitLive = useCallback(() => {
    isLiveDraggingRef.current = false
    flushSyncProjectToNative()
    if (!liveBaseRef.current) return
    const base = liveBaseRef.current
    liveBaseRef.current = null
    undoStackRef.current.push(base)
    if (undoStackRef.current.length > 200) undoStackRef.current.shift()
    redoStackRef.current = []
    markDirty()
  }, [flushSyncProjectToNative, markDirty])

  const doUndo = useCallback(() => {
    liveBaseRef.current = null
    isLiveDraggingRef.current = false
    const prev = undoStackRef.current.pop()
    if (!prev) return
    localSyncSeqRef.current += 1
    setProject((cur) => {
      redoStackRef.current.push(cur)
      return { ...prev, assets: cur.assets }
    })
    markDirty()
  }, [markDirty])

  const doRedo = useCallback(() => {
    liveBaseRef.current = null
    isLiveDraggingRef.current = false
    const next = redoStackRef.current.pop()
    if (!next) return
    localSyncSeqRef.current += 1
    setProject((cur) => {
      undoStackRef.current.push(cur)
      return { ...next, assets: cur.assets }
    })
    markDirty()
  }, [markDirty])

  const togglePlayback = useCallback(async () => {
    if (!window.openEditroom) return
    if (isPlaying || shuttleRateRef.current !== 0) {
      await stopPlayback()
    } else {
      await window.openEditroom.audioControl('seek', playheadRef.current)
      await window.openEditroom.audioControl('loop', true, project.inPoint ?? 0, project.outPoint ?? totalDur)
      await window.openEditroom.audioControl('play')
      setShuttleRate(1)
      setIsPlaying(true)
    }
  }, [isPlaying, project.inPoint, project.outPoint, totalDur, stopPlayback])

  const stepShuttle = useCallback(
    async (direction: 'reverse' | 'stop' | 'forward') => {
      if (!window.openEditroom) return
      if (direction === 'stop') {
        await stopPlayback()
        return
      }
      const cur = shuttleRateRef.current
      const next: ShuttleRate =
        direction === 'forward'
          ? cur <= 0
            ? 1
            : cur === 1
              ? 2
              : 4
          : cur >= 0
            ? -1
            : cur === -1
              ? -2
              : -4
      setShuttleRate(next)
      if (next === 1) {
        await window.openEditroom.audioControl('seek', playheadRef.current)
        await window.openEditroom.audioControl('loop', true, project.inPoint ?? 0, project.outPoint ?? totalDur)
        await window.openEditroom.audioControl('play')
        setIsPlaying(true)
      } else {
        await window.openEditroom.audioControl('pause')
        setIsPlaying(true)
      }
    },
    [project.inPoint, project.outPoint, totalDur, stopPlayback]
  )

  // Audio-master clock (1x) + high-speed/reverse shuttle loop (J/K/L, zero React re-renders)
  useEffect(() => {
    if (!isPlaying) return
    let alive = true
    let lastTs = performance.now()
    let raf = 0

    const loop = async (): Promise<void> => {
      if (!alive) return
      const now = performance.now()
      const dt = Math.min(0.1, (now - lastTs) / 1000)
      lastTs = now
      const rate = shuttleRateRef.current || 1
      const maxT = Math.max(0.1, totalDur)

      if (rate === 1 && window.openEditroom && engineStatus?.audioAvailable) {
        const snap = await window.openEditroom.audioControl('poll')
        playheadRef.current = snap.timelineSec % maxT
        updateReadout(playheadRef.current, snap.peakL, snap.peakR)
      } else {
        const nextT = playheadRef.current + dt * rate
        if (rate < 0 && nextT <= 0) {
          playheadRef.current = 0
          updateReadout(0, 0, 0)
          void paintPreviewAt(0)
          setShuttleRate(0)
          setIsPlaying(false)
          return
        }
        if (rate > 1 && nextT >= maxT) {
          playheadRef.current = maxT
          updateReadout(maxT, 0, 0)
          void paintPreviewAt(maxT)
          setShuttleRate(0)
          setIsPlaying(false)
          return
        }
        playheadRef.current = ((nextT % maxT) + maxT) % maxT
        updateReadout(playheadRef.current, rate === 1 ? 0.35 : 0, rate === 1 ? 0.32 : 0)
      }
      void paintPreviewAt(playheadRef.current)
      if (alive) raf = requestAnimationFrame(() => void loop())
    }
    raf = requestAnimationFrame(() => void loop())
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [isPlaying, engineStatus?.audioAvailable, totalDur, updateReadout, paintPreviewAt])

  const handleLoadSamples = useCallback(async () => {
    const paths = await window.openEditroom?.getSampleMediaPaths?.()
    if (!paths || paths.length === 0) {
      showToast(ex.toastNoDemoMedia, 2800)
      return
    }
    await importFiles(paths)
  }, [ex.toastNoDemoMedia, importFiles, showToast])

  // Timeline, track, clip, folder & inspector editing actions
  const {
    silenceCutBusy,
    copiedAttrsRef,
    appendAssetToTimeline,
    handleDropAssetAt,
    handleAddTitle,
    handleAddSolid,
    handleAddTrack,
    handleDeleteTrack,
    handleCloseGaps,
    handleDuplicateClips,
    handleToggleMuteClips,
    handleDeleteClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleRemoveSilences,
    handleRippleTrim,
    handleMoveAssetToFolder,
    handleToggleHideAsset,
    handleCommitFolderDraft,
    handleDeleteFolder,
    updateSelectedGrade,
    updateSelectedClip,
    updateSelectedClipLive,
    handleTimelineSplit,
    handleTimelineDelete,
    handleTimelineMoveOrTrim,
    handleTimelineMoveClips,
    handleCommitTimelineEdit,
    handleTimelineFadeClip
  } = useTimelineActions({
    language,
    projectRef,
    playheadRef,
    selectedClipIdRef,
    selectedClipIdsRef,
    activeFolderId,
    folderDraftMode,
    folderDraftName,
    setActiveFolderId,
    setFolderDraftMode,
    setFolderDraftName,
    mutateProject,
    liveProject,
    commitLive,
    selectSingleClip,
    updateSelection,
    seekTo,
    showToast
  })

  const {
    contextMenu,
    closeContextMenu,
    openClipContextMenu,
    openMediaContextMenu,
    openFolderContextMenu
  } = useContextMenus({
    language,
    projectRef,
    playheadRef,
    selectedClipIdsRef,
    copiedAttrsRef,
    silenceCutBusy,
    mutateProject,
    handleDuplicateClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleRemoveSilences,
    handleToggleMuteClips,
    handleDeleteClips,
    appendAssetToTimeline,
    handleMoveAssetToFolder,
    handleToggleHideAsset,
    handleDeleteFolder,
    setFolderDraftMode,
    setFolderDraftName,
    selectSingleClip,
    showToast
  })

  useEditorShortcuts({
    projectRef,
    playheadRef,
    selectedClipIdRef,
    selectedClipIdsRef,
    togglePlayback,
    stepShuttle,
    stopPlayback,
    seekTo,
    doUndo,
    doRedo,
    handleSaveRoom,
    handleOpenRoom,
    importFiles,
    createNewTab,
    handleDuplicateClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleToggleMuteClips,
    handleDeleteClips,
    handleRippleTrim,
    mutateProject,
    onToggleMagicBar: () => setShowMagicBar((v) => !v),
    onToggleSettings: () => setShowSettings((v) => !v),
    onToggleShortcuts: () => setShowShortcuts((v) => !v),
    onZoomFit: () => setFitSignal((v) => v + 1),
    onSetTool: setTool,
    onToggleSnap: () => setSnapOn((v) => !v),
    onToggleSticky: () => setStickyOn((v) => !v),
    onClearedInOutToast: () => showToast(ex.scInOutClear, 1600)
  })

  const activeFolder = activeFolderId ? folders.find((f) => f.id === activeFolderId) ?? null : null
  const activeFolderAssetSet = useMemo(
    () => (activeFolder ? new Set(normalizeFolderAssetIds(activeFolder)) : null),
    [activeFolder]
  )

  const filteredAssets = useMemo(
    () =>
      project.assets.filter((a) => {
        const isHidden = hiddenSet.has(a.id)
        if (isHidden && !showHiddenMedia) return false
        if (activeFolderAssetSet && !activeFolderAssetSet.has(a.id)) return false
        if (mediaFilter !== 'all' && a.kind !== mediaFilter) return false
        const q = searchQuery.trim().toLowerCase()
        if (!q) return true
        if (a.name.toLowerCase().includes(q.replace(/"/g, ''))) return true
        if (aiSearchIds && aiSearchIds.has(a.id)) return true
        return false
      }),
    [project.assets, hiddenSet, showHiddenMedia, activeFolderAssetSet, mediaFilter, searchQuery, aiSearchIds]
  )

  const grade = selectedClip?.grade ?? defaultColorGrade()
  const orderedTrackLabels = useMemo(
    () => [
      ...project.videoTracks.map((t, i) => ({ track: t, label: `V${i + 1}`, index: i })).reverse(),
      ...project.audioTracks.map((t, i) => ({ track: t, label: `A${i + 1}`, index: i }))
    ],
    [project.videoTracks, project.audioTracks]
  )
  const a1TrackId = project.audioTracks[0]?.id
  const previewRenderDims = useMemo(
    () => computePreviewRenderSize(project.width, project.height),
    [project.width, project.height]
  )
  const totalDurationFormatted = useMemo(() => formatTimecode(totalDur, project.fps), [totalDur, project.fps])

  const handleOpenImport = useCallback(() => {
    void window.openEditroom?.openImportDialog().then(importFiles)
  }, [importFiles])

  useEffect(() => {
    if (!pendingCloseTab) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        void confirmCloseTab('cancel')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmCloseTab, pendingCloseTab])

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        if (draggingAssetRef.current || e.dataTransfer.types.includes('application/x-openeditroom-asset')) return
        e.preventDefault()
        setDragHover(true)
      }}
      onDragLeave={() => setDragHover(false)}
      onDrop={(e) => {
        if (draggingAssetRef.current || e.dataTransfer.types.includes('application/x-openeditroom-asset')) {
          draggingAssetRef.current = null
          setDragHover(false)
          return
        }
        e.preventDefault()
        setDragHover(false)
        const files = Array.from(e.dataTransfer.files)
        const paths = files.map((f) => window.openEditroom?.getPathForFile(f)).filter(Boolean)
        if (paths.length > 0) {
          const roomPaths = paths.filter((p) => /\.(room|cutplay)$/i.test(p))
          const mediaPaths = paths.filter((p) => !/\.(room|cutplay)$/i.test(p))
          for (const rp of roomPaths) void openExternalRoomFile(rp, false)
          if (mediaPaths.length > 0) void importFiles(mediaPaths)
        }
      }}
    >
      <TopTitleBar
        isWindowsPlatform={isWindowsPlatform}
        language={language}
        theme={theme}
        resolvedTheme={resolvedTheme}
        tabs={tabs}
        activeTabId={activeTabId}
        projectPath={projectPath}
        activeDirty={activeDirty}
        lastSavedAt={lastSavedAt}
        engineStatus={engineStatus}
        mcpStatus={mcpStatus}
        showHealthModal={showHealthModal}
        showMagicBar={showMagicBar}
        showSettings={showSettings}
        autoEditBusy={autoEditBusy}
        magicStage={magicStage}
        magicWorker={magicWorker}
        magicColor={magicColor}
        magicActivity={magicActivity}
        magicBtnHover={magicBtnHover}
        onMagicBtnHoverChange={setMagicBtnHover}
        onSwitchTab={switchTab}
        onCloseTab={requestCloseTab}
        onCreateNewTab={() => createNewTab()}
        onOpenRoom={() => void handleOpenRoom()}
        onSaveRoom={() => void handleSaveRoom(false)}
        onCycleTheme={handleCycleTheme}
        onOpenMcpModal={() => setShowMcpModal(true)}
        onOpenHealthModal={() => setShowHealthModal(true)}
        onToggleMagicBar={() => {
          setMagicNote(null)
          setShowMagicBar((v) => !v)
        }}
        onAbortMagic={handleAbortMagic}
        onAutoEdit={() => void handleAutoEdit()}
        onToggleSettings={() => setShowSettings((v) => !v)}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenExport={() => setShowExport(true)}
        exportJobs={exportJobs}
        onCancelExportJob={(jobId) => {
          void window.openEditroom?.cancelExportJob?.(jobId)
        }}
        onShowExportInFolder={(filePath) => {
          void window.openEditroom?.showExportInFolder?.(filePath)
        }}
        onClearFinishedExports={() => {
          void window.openEditroom?.clearFinishedExports?.().then((next) => {
            if (Array.isArray(next)) setExportJobs(next)
          })
        }}
      />

      {statusToast && (
        <div
          className="mono"
          style={{
            position: 'fixed',
            top: 48,
            right: 16,
            zIndex: 90,
            padding: '6px 12px',
            borderRadius: 6,
            fontSize: 11,
            background: 'var(--raised)',
            border: '1px solid var(--accent)',
            color: 'var(--text)'
          }}
        >
          {statusToast}
        </div>
      )}

      <div className="workspace-top">
        <MediaLibraryPane
          language={language}
          libWidth={libWidth}
          dragHover={dragHover}
          totalAssetsCount={project.assets.length}
          filteredAssets={filteredAssets}
          folders={folders}
          hiddenSet={hiddenSet}
          thumbs={thumbs}
          assetBpm={assetBpm}
          searchQuery={searchQuery}
          mediaFilter={mediaFilter}
          activeFolderId={activeFolderId}
          showHiddenMedia={showHiddenMedia}
          showCases={showCases}
          folderDraftMode={folderDraftMode}
          folderDraftName={folderDraftName}
          draggingAssetRef={draggingAssetRef}
          onSearchQueryChange={setSearchQuery}
          onMediaFilterChange={setMediaFilter}
          onActiveFolderChange={setActiveFolderId}
          onToggleShowHidden={() => setShowHiddenMedia((v) => !v)}
          onFolderDraftModeChange={setFolderDraftMode}
          onFolderDraftNameChange={setFolderDraftName}
          onCommitFolderDraft={handleCommitFolderDraft}
          onOpenCases={() => setShowCases(true)}
          onLoadSamples={() => void handleLoadSamples()}
          onOpenImport={handleOpenImport}
          onAppendAsset={appendAssetToTimeline}
          onOpenMediaContextMenu={openMediaContextMenu}
          onOpenFolderContextMenu={openFolderContextMenu}
        />

        <div
          className="splitter-v"
          onMouseDown={(e) => {
            const startX = e.clientX
            const startW = libWidth
            const onMove = (ev: MouseEvent): void => setLibWidth(clampLibWidth(startW + (ev.clientX - startX), window.innerWidth))
            const onUp = (): void => {
              window.removeEventListener('mousemove', onMove)
              window.removeEventListener('mouseup', onUp)
            }
            window.addEventListener('mousemove', onMove)
            window.addEventListener('mouseup', onUp)
          }}
        />

        <PreviewStagePane
          language={language}
          projectWidth={project.width}
          projectHeight={project.height}
          projectFps={project.fps}
          totalDurationFormatted={totalDurationFormatted}
          renderWidth={previewRenderDims.w}
          renderHeight={previewRenderDims.h}
          viewerCssSize={viewerCssSize}
          selectedClip={selectedClip}
          showGuides={showGuides}
          overlayEnabled={overlayEnabled}
          isPlaying={isPlaying}
          shuttleRate={shuttleRate}
          viewerStageRef={viewerStageRef}
          previewCanvasRef={previewCanvasRef}
          tcDomRef={tcDomRef}
          meterLRef={meterLRef}
          meterRRef={meterRRef}
          onToggleGuides={() => setShowGuides((v) => !v)}
          onToggleOverlay={() => setOverlayEnabled((v) => !v)}
          onTogglePlayback={() => void togglePlayback()}
          onUpdateClipLive={updateSelectedClipLive}
          onCommit={commitLive}
        />

        <InspectorPane
          project={project}
          projectTitle={projectTitle}
          language={language}
          totalDur={totalDur}
          selectedClip={selectedClip}
          selectedClipCount={selectedClipIds.size}
          grade={grade}
          scopeMode={scopeMode}
          showInspectorCaptions={showInspectorCaptions}
          playheadRef={playheadRef}
          onToggleInspectorCaptions={() => setShowInspectorCaptions((v) => !v)}
          onScopeModeChange={setScopeMode}
          onUpdateSelectedGrade={updateSelectedGrade}
          onUpdateSelectedClip={updateSelectedClip}
          onUpdateSelectedClipLive={updateSelectedClipLive}
          onMutateProject={mutateProject}
          onLiveProject={liveProject}
          onCommit={commitLive}
          onSeek={(t) => seekTo(t)}
          onToast={(msg) => showToast(msg, 2600)}
        />
      </div>

      <div
        className="splitter-h"
        onMouseDown={(e) => {
          const startY = e.clientY
          const startH = timelineHeight
          const onMove = (ev: MouseEvent): void => {
            setTimelineHeight(clampTimelineHeight(startH - (ev.clientY - startY), window.innerHeight))
          }
          const onUp = (): void => {
            window.removeEventListener('mousemove', onMove)
            window.removeEventListener('mouseup', onUp)
          }
          window.addEventListener('mousemove', onMove)
          window.addEventListener('mouseup', onUp)
        }}
      />

      <section className="timeline-pane" data-swarm-zone="timeline" style={{ height: timelineHeight }}>
        <TimelineToolbar
          language={language}
          tool={tool}
          hasSelection={selectedClipIds.size > 0 || Boolean(selectedClipId)}
          silenceCutBusy={silenceCutBusy}
          timelinePps={timelinePps}
          stripMode={stripMode}
          snapOn={snapOn}
          stickyOn={stickyOn}
          onSelectTool={setTool}
          onSplit={handleTimelineSplit}
          onDelete={handleTimelineDelete}
          onUndo={doUndo}
          onRedo={doRedo}
          onAddTitle={handleAddTitle}
          onAddSolid={handleAddSolid}
          onAddTrack={handleAddTrack}
          onCloseGaps={handleCloseGaps}
          onCutSilences={() => void handleRemoveSilences(selectedClipId ?? undefined)}
          onPpsChange={setTimelinePps}
          onZoomFit={() => setFitSignal((v) => v + 1)}
          onToggleStrip={() => setStripMode((v) => !v)}
          onToggleSnap={() => setSnapOn((v) => !v)}
          onToggleSticky={() => setStickyOn((v) => !v)}
        />

        <div className="timeline-body">
          <TrackHeaders
            orderedTrackLabels={orderedTrackLabels}
            clips={project.clips}
            a1TrackId={a1TrackId}
            onMutateProject={mutateProject}
            onDeleteTrack={handleDeleteTrack}
          />

          <TimelineCanvas
            ref={timelineRef}
            project={project}
            thumbs={thumbs}
            waveforms={waveforms}
            selectedClipId={selectedClipId}
            selectedClipIds={selectedClipIds}
            tool={tool}
            stripMode={stripMode}
            snapOn={snapOn}
            stickyOn={stickyOn}
            isPlaying={isPlaying}
            themeKey={resolvedTheme}
            pps={timelinePps}
            onPpsChange={setTimelinePps}
            fitSignal={fitSignal}
            draggingAssetRef={draggingAssetRef}
            playheadRef={playheadRef}
            magicMarksRef={magicMarksRef}
            onSeek={(t, scrubAudio) => seekTo(t, Boolean(scrubAudio))}
            onSelectionChange={updateSelection}
            onSplitAt={(t, clipId) =>
              mutateProject((prev) => splitProjectAt(prev, t, clipId ? new Set([clipId]) : undefined))
            }
            onMoveOrTrimClip={handleTimelineMoveOrTrim}
            onMoveClips={handleTimelineMoveClips}
            onFadeClip={handleTimelineFadeClip}
            onDropAssetAt={handleDropAssetAt}
            onCommitEdit={handleCommitTimelineEdit}
            onClipContextMenu={openClipContextMenu}
          />
        </div>
      </section>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={closeContextMenu}
        />
      )}

      <Suspense fallback={null}>
        {showShortcuts && <ShortcutsModal language={language} onClose={() => setShowShortcuts(false)} />}

        {showSettings && (
          <SettingsModal
            language={language}
            theme={theme}
            resolvedTheme={resolvedTheme}
            swarmEnabled={swarmEnabled}
            mcpPort={mcpStatus?.port || 47920}
            mcpToolCount={mcpStatus?.toolCount ?? 65}
            onChangeLanguage={(lang) => handleChangeLanguage(lang, false)}
            onChangeTheme={handleChangeTheme}
            onToggleSwarm={(next) => {
              setSwarmEnabled(next)
              void window.openEditroom?.setMagicConfig?.({ swarmEnabled: next })
            }}
            onOpenMcp={() => setShowMcpModal(true)}
            onOpenShortcuts={() => setShowShortcuts(true)}
            onClose={() => setShowSettings(false)}
          />
        )}

        {showCases && (
          <CaseLibraryModal
            language={language}
            loadingCaseId={caseLoadingId}
            loadingMode={caseLoadingMode}
            onLoadCase={(item, mode) => void handleLoadCase(item, mode)}
            onImportDemoPack={() => void handleLoadSamples()}
            onClose={() => setShowCases(false)}
          />
        )}

        {showHealthModal && (
          <HealthCheckModal
            project={project}
            language={language}
            onApplyFixedProject={(nextProj, summaryMsg) => {
              mutateProject(() => nextProj)
              showToast(summaryMsg, 3200)
            }}
            onClose={() => setShowHealthModal(false)}
          />
        )}

        {showExport && (
          <ExportModal
            project={project}
            projectName={projectTitle}
            language={language}
            onClose={() => setShowExport(false)}
            onExportEnqueued={(filename) => showToast(`${ex.exportEnqueuedToast}: ${filename}`, 2800)}
          />
        )}

        {showMcpModal && (
          <McpAgentsModal
            status={mcpStatus}
            language={language}
            onStatusChange={setMcpStatus}
            onClose={() => setShowMcpModal(false)}
          />
        )}

        {showMagicBar && (
          <MagicBar
            open={showMagicBar}
            project={project}
            language={language}
            playheadRef={playheadRef}
            selectedClipId={selectedClipId}
            swarmEnabled={swarmEnabled}
            onSwarmEnabledChange={setSwarmEnabled}
            onClose={() => setShowMagicBar(false)}
            onRecordHistory={(entry: MagicHistoryEntry) => {
              localSyncSeqRef.current += 1
              setProject((prev) => ({
                ...prev,
                magicHistory: normalizeMagicHistory([entry, ...(prev.magicHistory || [])])
              }))
              markDirty()
            }}
            onToast={(msg) => showToast(msg, 3200)}
            onMagicStageChange={handleMagicStageEvent}
            onStartShowPlan={(plan) => triggerShowPlan(plan)}
            onMagicNote={(note) => scheduleMagicNote(note, 350)}
          />
        )}
      </Suspense>

      {pendingCloseTab && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) void confirmCloseTab('cancel')
          }}
        >
          <div
            className="modal-sheet unsaved-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-label={ex.unsavedCloseTitle}
            onKeyDown={(e) => {
              if (e.key === 'Escape') void confirmCloseTab('cancel')
            }}
          >
            <div className="unsaved-confirm-title">{ex.unsavedCloseTitle}</div>
            <div className="unsaved-confirm-body">
              {ex.unsavedCloseBody}
              <div className="unsaved-confirm-name mono">{pendingCloseTab.title}</div>
            </div>
            <div className="unsaved-confirm-actions">
              <button type="button" className="pill-btn" onClick={() => void confirmCloseTab('cancel')}>
                {ex.unsavedCancel}
              </button>
              <button type="button" className="pill-btn danger" onClick={() => void confirmCloseTab('discard')}>
                {ex.unsavedDiscardClose}
              </button>
              <button type="button" autoFocus className="pill-btn prominent" onClick={() => void confirmCloseTab('save')}>
                {ex.unsavedSaveAndClose}
              </button>
            </div>
          </div>
        </div>
      )}

      <MagicThinkingOverlay
        stage={magicStage}
        worker={magicWorker}
        color={magicColor}
        focusAssetId={magicFocusAssetId}
        ghostClips={magicGhostClips}
        landedClipIdsRef={landedClipIdsRef}
        project={project}
        timelineRef={timelineRef}
        resolvedTheme={resolvedTheme}
        enabled={swarmEnabled}
        cancelHintText={ex.magicEscCancel}
        onAbort={handleAbortMagic}
        onTogglePlay={() => void togglePlayback()}
      />

      <MagicShowOverlay
        enabled={swarmEnabled}
        project={project}
        thumbs={thumbs}
        resolvedTheme={resolvedTheme}
        timelineRef={timelineRef}
        magicMarksRef={magicMarksRef}
        landedClipIdsRef={landedClipIdsRef}
        activeShowPlan={activeShowPlan}
        showTriggerSeq={showTriggerSeq}
        abortSeq={abortSeq}
        onShowComplete={handleShowComplete}
        onPreviewFlash={(t) => {
          void paintPreviewAt(t)
        }}
      />

      <MagicNotePopover
        note={magicNote}
        doneLabel={ex.magicNoteDone}
        undoLabel={ex.magicNoteUndo}
        spaceHint={ex.magicNoteSpaceHint}
        onUndo={() => {
          setMagicNote(null)
          doUndo()
        }}
        onDone={() => setMagicNote(null)}
      />
    </div>
  )
}
