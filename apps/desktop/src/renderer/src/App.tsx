import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  DiskFolderScanResult,
  EngineStatus,
  ExportQueueJob,
  McpServerStatus,
  StartupActionPayload,
  TranscriptWordItem
} from '../../preload/index.d'
import { ContextMenu } from './components/ContextMenu'
import { InspectorPane } from './components/InspectorPane'
import { MagicNotePopover } from './components/MagicNotePopover'
import { MagicShowOverlay } from './components/MagicShowOverlay'
import { MagicThinkingOverlay } from './components/MagicThinkingOverlay'
import { MediaLibraryPane, type FolderDraftMode } from './components/MediaLibraryPane'
import {
  drawLedAudioMeter,
  linearToDbfs,
  PreviewStagePane,
  type AudioMeterReadings,
  type SourcePreviewBadge
} from './components/PreviewStagePane'
import type { SettingsTabId, TimeDisplayStyle } from './components/SettingsModal'
import { TimelineCanvas } from './components/TimelineCanvas'
import { RowScaleBar, ZoomScrollBar } from './components/TimelineScrollBars'
import { paintPerTrackLedMeters, TimelineToolbar, TrackHeaders } from './components/TimelineToolbarAndHeaders'
import { TopTitleBar, type ResolvedTheme, type ThemeMode } from './components/TopTitleBar'
import type { GalleryTab } from './components/VisualGalleryModal'
import type { ActiveCanvasCaption, SafeZoneRect, SlipPreviewState } from './components/ViewerOverlay'
import { videoScopeBus } from './components/VideoScopesPanel'
import { useContextMenus } from './hooks/useContextMenus'
import { useEditorShortcuts } from './hooks/useEditorShortcuts'
import { useMagicChoreography } from './hooks/useMagicChoreography'
import { useMediaAssets } from './hooks/useMediaAssets'
import { useProjectTabs } from './hooks/useProjectTabs'
import { findAvailableVideoTrack, useTimelineActions, type SharedClipClipboard } from './hooks/useTimelineActions'
import {
  detectInitialLanguage,
  getTranslations,
  LANGUAGE_STORAGE_KEY,
  normalizeLanguage,
  type AppLanguage
} from './i18n'
import { getExtraTranslations } from './i18nExtra'
import { getWaveBTranslations } from './i18nWaveB'
import type { TimelineCanvasHandle } from './types/magicAnim'
import {
  amendUndoStep,
  defaultColorGrade,
  defaultTextStyle,
  makeDefaultProject,
  makeUuid,
  normalizeFolderAssetIds,
  normalizeLoadedProject,
  normalizeMagicHistory,
  normalizeMediaFolderDiskPath,
  projectDuration,
  resolveOverlapsInProject,
  splitProjectAt,
  type MagicHistoryEntry,
  type MediaAsset,
  type MediaFolder,
  type Project,
  type ScopeMode,
  type UndoAmendMeta
} from './types/project'
import { WebGL2PreviewPresenter, type PreviewRenderBackend } from './utils/webglPreview'
import {
  getResolvedShortcuts,
  loadShortcutOverrides,
  rebindShortcut,
  resetAllShortcuts,
  resetOneShortcut,
  SHORTCUT_DEFS,
  type ShortcutActionId
} from './utils/shortcuts'
import { mapProviderToMagicEngine, resolveShortcutActionId } from '../../shared/mcpBridgeHelpers'
import {
  computeFollowScrollX,
  computeFollowTrackScrollTop,
  pickActiveVisualTrackIdAtTime
} from './utils/timelineLayout'
import {
  CAPTION_STYLE_PRESETS,
  FX_PRESET_MAP,
  NAMED_LAYOUT_PRESETS,
  TEXT_ANIMATION_PRESET_MAP,
  type NamedLayoutId,
  type TextAnimationId,
  type Wave2FxKind,
  type Wave2TransitionKind
} from '../../shared/wave2Catalog'
import { readBrandStorage, writeBrandStorage } from '../../shared/brand'
import { useAutoMilestones } from './hooks/useAutoMilestones'
import { useIdlePrefetch } from './hooks/useIdlePrefetch'

// Lazy-loaded heavy modals & command bar (split into on-demand async chunks + idle-prefetched after first paint)
const loadCaseLibraryModal = () => import('./components/CaseLibraryModal')
const loadExportModal = () => import('./components/ExportModal')
const loadHealthCheckModal = () => import('./components/HealthCheckModal')
const loadMagicBar = () => import('./components/MagicBar')
const loadMcpAgentsModal = () => import('./components/McpAgentsModal')
const loadSettingsModal = () => import('./components/SettingsModal')
const loadShortcutsModal = () => import('./components/ShortcutsModal')
const loadTranscriptEditorPanel = () => import('./components/TranscriptEditorPanel')
const loadVersionHistoryModal = () => import('./components/VersionHistoryModal')
const loadVisualGalleryModal = () => import('./components/VisualGalleryModal')
const loadMulticamModal = () => import('./components/MulticamModal')

const IDLE_PREFETCH_TASKS = [
  loadMagicBar,
  loadExportModal,
  loadSettingsModal,
  loadTranscriptEditorPanel,
  loadVersionHistoryModal,
  loadVisualGalleryModal,
  loadMulticamModal,
  loadMcpAgentsModal,
  loadHealthCheckModal,
  loadShortcutsModal,
  loadCaseLibraryModal
] as const

const CaseLibraryModal = React.lazy(() => loadCaseLibraryModal().then((m) => ({ default: m.CaseLibraryModal })))
const ExportModal = React.lazy(() => loadExportModal().then((m) => ({ default: m.ExportModal })))
const HealthCheckModal = React.lazy(() => loadHealthCheckModal().then((m) => ({ default: m.HealthCheckModal })))
const MagicBar = React.lazy(() => loadMagicBar().then((m) => ({ default: m.MagicBar })))
const McpAgentsModal = React.lazy(() => loadMcpAgentsModal().then((m) => ({ default: m.McpAgentsModal })))
const SettingsModal = React.lazy(() => loadSettingsModal().then((m) => ({ default: m.SettingsModal })))
const ShortcutsModal = React.lazy(() => loadShortcutsModal().then((m) => ({ default: m.ShortcutsModal })))
const TranscriptEditorPanel = React.lazy(() =>
  loadTranscriptEditorPanel().then((m) => ({ default: m.TranscriptEditorPanel }))
)
const VersionHistoryModal = React.lazy(() =>
  loadVersionHistoryModal().then((m) => ({ default: m.VersionHistoryModal }))
)
const VisualGalleryModal = React.lazy(() =>
  loadVisualGalleryModal().then((m) => ({ default: m.VisualGalleryModal }))
)
const MulticamModal = React.lazy(() => loadMulticamModal().then((m) => ({ default: m.MulticamModal })))

type ShuttleRate = -4 | -2 | -1 | 0 | 1 | 2 | 4

const PREVIEW_MAX_EDGE = 1280
const PREVIEW_MAX_PIXELS = 1280 * 720
const LIVE_SYNC_THROTTLE_MS = 33
const LAYOUT_STORAGE_KEY = 'directcut.layout.v1'
const isWindowsPlatform = typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent)

function loadPersistedLayout(): { libWidth?: number; timelineHeight?: number } {
  try {
    const raw = readBrandStorage(LAYOUT_STORAGE_KEY, 'openeditroom.layout.v1')
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const out: { libWidth?: number; timelineHeight?: number } = {}
    if (typeof parsed.libWidth === 'number' && Number.isFinite(parsed.libWidth)) out.libWidth = parsed.libWidth
    if (typeof parsed.timelineHeight === 'number' && Number.isFinite(parsed.timelineHeight)) {
      out.timelineHeight = parsed.timelineHeight
    }
    return out
  } catch {
    return {}
  }
}

function computeInitialLibWidth(): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1480
  const saved = typeof window !== 'undefined' ? loadPersistedLayout().libWidth : undefined
  if (typeof saved === 'number') return clampLibWidth(saved, vw)
  return Math.round(Math.max(200, Math.min(284, vw * 0.19)))
}

function computeInitialTimelineHeight(): number {
  const vh = typeof window !== 'undefined' ? window.innerHeight : 940
  const saved = typeof window !== 'undefined' ? loadPersistedLayout().timelineHeight : undefined
  if (typeof saved === 'number') return clampTimelineHeight(saved, vh)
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

function computePreviewRenderSize(
  projW: number,
  projH: number,
  viewerCssSize?: { w: number; h: number }
): { w: number; h: number } {
  const sw = Math.max(2, projW || 1920)
  const sh = Math.max(2, projH || 1080)
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  const targetEdge = viewerCssSize
    ? Math.max(480, Math.min(PREVIEW_MAX_EDGE, Math.round(Math.max(viewerCssSize.w, viewerCssSize.h) * dpr)))
    : PREVIEW_MAX_EDGE
  const scale = Math.min(
    1,
    targetEdge / Math.max(sw, sh),
    Math.sqrt(PREVIEW_MAX_PIXELS / (sw * sh))
  )
  const w = Math.max(2, Math.floor((sw * scale) / 2) * 2)
  const h = Math.max(2, Math.floor((sh * scale) / 2) * 2)
  return { w, h }
}

function formatTimecode(sec: number, fps = 30, style: TimeDisplayStyle = 'timecode'): string {
  const clamped = Math.max(0, sec)
  if (style === 'seconds') {
    if (clamped < 60) return `${clamped.toFixed(1)}s`
    const m = Math.floor(clamped / 60)
    const r = clamped - m * 60
    return `${m}:${r.toFixed(1).padStart(4, '0')}`
  }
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
  const [tool, setTool] = useState<'select' | 'blade' | 'slip'>('select')
  const [stripMode, setStripMode] = useState(true)
  const [snapOn, setSnapOn] = useState(true)
  const [stickyOn, setStickyOn] = useState(true)
  const [carryOverlays, setCarryOverlays] = useState(false)
  const [skimOn, setSkimOn] = useState(false)
  const [isLooping, setIsLooping] = useState(true)
  const [fullscreenViewer, setFullscreenViewer] = useState(false)
  const [sourcePreviewBadge, setSourcePreviewBadge] = useState<SourcePreviewBadge | null>(null)
  const [timelinePps, setTimelinePps] = useState(72)
  const [timelineRowHeight, setTimelineRowHeight] = useState(56)
  const [timelineScrollX, setTimelineScrollX] = useState(0)
  const [timelineViewportW, setTimelineViewportW] = useState(800)
  const timelinePpsRef = useRef(timelinePps)
  timelinePpsRef.current = timelinePps
  const timelineRowHeightRef = useRef(timelineRowHeight)
  timelineRowHeightRef.current = timelineRowHeight
  const timelineScrollXRef = useRef(timelineScrollX)
  timelineScrollXRef.current = timelineScrollX
  const timelineViewportWRef = useRef(timelineViewportW)
  timelineViewportWRef.current = timelineViewportW
  const [revealTarget, setRevealTarget] = useState<{ assetId: string; seq: number } | null>(null)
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
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('general')
  const [showCases, setShowCases] = useState(false)
  const [showTranscriptPanel, setShowTranscriptPanel] = useState(false)
  const [showVersionsModal, setShowVersionsModal] = useState(false)
  const [showGalleryModal, setShowGalleryModal] = useState(false)
  const [galleryInitialTab, setGalleryInitialTab] = useState<GalleryTab>('fx')
  const [showMulticamModal, setShowMulticamModal] = useState(false)
  const [showSafeZones, setShowSafeZones] = useState(false)
  const [safeZones, setSafeZones] = useState<SafeZoneRect[]>([])
  const [slipPreview, setSlipPreview] = useState<SlipPreviewState | null>(null)
  const [uiPlayhead, setUiPlayhead] = useState(0)
  const [milestoneRev, setMilestoneRev] = useState(0)

  const [timeStyle, setTimeStyle] = useState<TimeDisplayStyle>('timecode')
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(true)
  const [hideMagic, setHideMagic] = useState(false)
  const [magicEngine, setMagicEngine] = useState<'local' | 'cli' | 'api'>('local')
  const [magicEffort, setMagicEffort] = useState<'low' | 'medium' | 'high'>(() => {
    const saved = readBrandStorage('directcut.magicEffort.v1', 'openeditroom.magicEffort.v1')
    return saved === 'low' || saved === 'high' ? saved : 'medium'
  })
  const [showGuides, setShowGuides] = useState(false)
  const [overlayEnabled, setOverlayEnabled] = useState(true)
  const [showInspectorCaptions, setShowInspectorCaptions] = useState(false)
  const [swarmEnabled, setSwarmEnabled] = useState(true)
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null)
  const [exportJobs, setExportJobs] = useState<ExportQueueJob[]>([])
  const [statusToast, setStatusToast] = useState<string>('')
  const [aiSearchIds, setAiSearchIds] = useState<Set<string> | null>(null)
  const [aiSearchSnippets, setAiSearchSnippets] = useState<Record<string, string>>({})
  const [transcriptsByPath, setTranscriptsByPath] = useState<Record<string, TranscriptWordItem[]>>({})
  const [transcriptRefreshSeq, setTranscriptRefreshSeq] = useState(0)
  const [libWidth, setLibWidth] = useState<number>(() => computeInitialLibWidth())
  const [timelineHeight, setTimelineHeight] = useState<number>(() => computeInitialTimelineHeight())
  const [searchQuery, setSearchQuery] = useState('')
  const [mediaFilter, setMediaFilter] = useState<'all' | 'video' | 'image' | 'audio'>('all')
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null)
  const [activeDiskDir, setActiveDiskDir] = useState<string | null>(null)
  const [showHiddenMedia, setShowHiddenMedia] = useState(false)
  const [folderDraftMode, setFolderDraftMode] = useState<FolderDraftMode>(null)
  const [folderDraftName, setFolderDraftName] = useState('')
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null)
  const [dragHover, setDragHover] = useState(false)
  const [audioScrubOn, setAudioScrubOn] = useState(true)
  const [pendingDeleteMedia, setPendingDeleteMedia] = useState<{
    assetIds: string[]
    assetNames: string[]
    clipCount: number
  } | null>(null)

  // Undo/Redo & live-drag throttle refs (with 1.2s amendLastStep coalescing)
  const undoStackRef = useRef<Project[]>([])
  const redoStackRef = useRef<Project[]>([])
  const undoAmendMetaRef = useRef<UndoAmendMeta | null>(null)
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
  const draggingAssetsRef = useRef<MediaAsset[]>([])
  const clipClipboardRef = useRef<SharedClipClipboard | null>(null)
  const fullscreenViewerRef = useRef<boolean>(fullscreenViewer)
  fullscreenViewerRef.current = fullscreenViewer
  const audioScrubOnRef = useRef<boolean>(audioScrubOn)
  audioScrubOnRef.current = audioScrubOn
  const tabSwitchLockedRef = useRef<boolean>(false)
  const isLoopingRef = useRef<boolean>(isLooping)
  isLoopingRef.current = isLooping
  const shuttleRateRef = useRef<ShuttleRate>(shuttleRate)
  shuttleRateRef.current = shuttleRate
  const toastTimerRef = useRef<number | null>(null)
  const pruneUnusedAssetCachesRef = useRef<() => void>(() => {})

  const playheadRef = useRef(0)
  const timelineRef = useRef<TimelineCanvasHandle | null>(null)
  const timelineBodyRef = useRef<HTMLDivElement | null>(null)
  const timelineAutoScrolledRef = useRef<boolean>(false)
  const prevClipIdsRef = useRef<Set<string>>(new Set())

  const revealTimelineTarget = useCallback(
    (opts: {
      timeSec?: number
      trackID?: string | null
      mode?: 'center' | 'page'
      forceVertical?: boolean
      projectOverride?: Project
    }) => {
      const proj = opts.projectOverride ?? projectRef.current
      const targetTime =
        typeof opts.timeSec === 'number' && Number.isFinite(opts.timeSec)
          ? Math.max(0, opts.timeSec)
          : playheadRef.current
      const nextX = computeFollowScrollX(
        targetTime,
        timelinePpsRef.current,
        timelineScrollXRef.current,
        timelineViewportWRef.current,
        opts.mode ?? 'center'
      )
      if (nextX !== null && Math.abs(nextX - timelineScrollXRef.current) >= 1) {
        timelineScrollXRef.current = nextX
        setTimelineScrollX(nextX)
      }
      const el = timelineBodyRef.current
      if (el && (opts.forceVertical || !timelineAutoScrolledRef.current)) {
        const resolvedTrackId = opts.trackID ?? pickActiveVisualTrackIdAtTime(proj, targetTime)
        const nextTop = computeFollowTrackScrollTop(
          resolvedTrackId,
          proj,
          timelineRowHeightRef.current,
          el.scrollTop,
          el.clientHeight
        )
        if (nextTop !== null) {
          const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
          el.scrollTop = Math.min(maxScroll, nextTop)
        }
      }
    },
    []
  )
  const tcDomRef = useRef<HTMLSpanElement>(null)
  const meterCanvasRef = useRef<HTMLCanvasElement>(null)
  const meterDbRef = useRef<HTMLSpanElement>(null)
  const meterClipRef = useRef<HTMLSpanElement>(null)
  const meterHoldRef = useRef<{ holdL: number; holdR: number; holdTsL: number; holdTsR: number; clipLatched: boolean }>({
    holdL: -96,
    holdR: -96,
    holdTsL: 0,
    holdTsR: 0,
    clipLatched: false
  })
  const viewerStageRef = useRef<HTMLDivElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const webglPresenterRef = useRef<WebGL2PreviewPresenter | null>(null)
  const [previewBackend, setPreviewBackend] = useState<PreviewRenderBackend>('2d')
  const [lastPreloadHit, setLastPreloadHit] = useState<boolean>(false)
  const [lastTransportMode, setLastTransportMode] = useState<string>('')
  const [lastComposeMs, setLastComposeMs] = useState<number | null>(null)
  const lastTelemetryUpdateRef = useRef<number>(0)
  const [diskSyncBusy, setDiskSyncBusy] = useState<boolean>(false)
  const renderInFlightRef = useRef(false)
  const pendingRenderTimeRef = useRef<number | null>(null)
  const previewFlashBusyRef = useRef(false)
  const sourcePreviewSeqRef = useRef(0)
  const projectDimsRef = useRef({ width: project.width, height: project.height })
  projectDimsRef.current = { width: project.width, height: project.height }
  const [viewerCssSize, setViewerCssSize] = useState<{ w: number; h: number }>({ w: 640, h: 360 })
  const viewerCssSizeRef = useRef<{ w: number; h: number }>(viewerCssSize)
  viewerCssSizeRef.current = viewerCssSize

  const resolvedTheme: ResolvedTheme = theme === 'system' ? (systemLight ? 'light' : 'dark') : theme
  const ex = useMemo(() => getExtraTranslations(language), [language])
  const wb = useMemo(() => getWaveBTranslations(language), [language])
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

  // Persist splitter layout dimensions (debounced) across launches
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({ libWidth, timelineHeight }))
      } catch {
        // ignore storage quota errors
      }
    }, 200)
    return () => window.clearTimeout(timer)
  }, [libWidth, timelineHeight])

  const applyFullscreenViewer = useCallback((next: boolean) => {
    setFullscreenViewer(next)
    void window.directCut?.setWindowFullscreen?.(next)
  }, [])

  const toggleFullscreenViewer = useCallback(() => {
    applyFullscreenViewer(!fullscreenViewerRef.current)
  }, [applyFullscreenViewer])

  const updateSelection = useCallback((ids: Set<string>, primaryId: string | null) => {
    const clean = new Set(ids)
    const primary = primaryId && clean.has(primaryId) ? primaryId : (Array.from(clean)[0] ?? null)
    setSelectedClipIds(clean)
    setSelectedClipId(primary)
  }, [])

  const selectSingleClip = useCallback(
    (id: string | null) => {
      setSelectedClipId(id)
      setSelectedClipIds(id ? new Set([id]) : new Set())
      if (id) {
        const clip = projectRef.current.clips.find((c) => c.id === id)
        if (clip) {
          revealTimelineTarget({
            timeSec: clip.start,
            trackID: clip.trackID,
            mode: 'center',
            forceVertical: true
          })
        }
      }
    },
    [revealTimelineTarget]
  )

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
  }, [project.width, project.height, fullscreenViewer])

  useEffect(() => {
    void window.directCut?.reportPreviewBackend?.(previewBackend)
  }, [previewBackend])

  useEffect(() => {
    return () => {
      webglPresenterRef.current?.dispose()
      webglPresenterRef.current = null
    }
  }, [])

  // Zero-React-re-render preview painter: WebGL2 texSubImage2D GPU direct upload (with 2D fallback) + scope bus!
  const paintPreviewAt = useCallback(async (timeSec: number) => {
    if (!window.directCut) return
    if (renderInFlightRef.current) {
      pendingRenderTimeRef.current = timeSec
      return
    }
    renderInFlightRef.current = true
    try {
      const { w: reqW, h: reqH } = computePreviewRenderSize(
        projectDimsRef.current.width,
        projectDimsRef.current.height,
        viewerCssSizeRef.current
      )
      const frame = await window.directCut.renderFrame(timeSec, reqW, reqH)
      const canvas = previewCanvasRef.current
      if (frame && canvas) {
        if (!webglPresenterRef.current) {
          webglPresenterRef.current = new WebGL2PreviewPresenter()
        }
        const backend = webglPresenterRef.current.present(canvas, frame.rgba, frame.width, frame.height)
        setPreviewBackend((prev) => (prev === backend ? prev : backend))
        const hit = Boolean(frame.preloadHit)
        setLastPreloadHit((prev) => (prev === hit ? prev : hit))
        if (typeof frame.transportMode === 'string' && frame.transportMode) {
          const tm = frame.transportMode
          setLastTransportMode((prev) => (prev === tm ? prev : tm))
        }
        if (typeof frame.composeMs === 'number' && Number.isFinite(frame.composeMs)) {
          const now = performance.now()
          if (now - lastTelemetryUpdateRef.current >= 180) {
            lastTelemetryUpdateRef.current = now
            const rounded = Math.round(frame.composeMs * 10) / 10
            setLastComposeMs((prev) => (prev === rounded ? prev : rounded))
          }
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

  // Source asset frame preview (used for MediaLibrary hover scrubbing & Timeline trim in/out source frames)
  const paintSourcePreviewFrame = useCallback(
    async (asset: MediaAsset | null, timeSec: number, kind: 'source' | 'trim', label?: string) => {
      const seq = ++sourcePreviewSeqRef.current
      if (!asset) {
        setSourcePreviewBadge(null)
        void paintPreviewAt(playheadRef.current)
        return
      }
      setSourcePreviewBadge({ kind, label: label || `${asset.name} · ${timeSec.toFixed(2)}s` })
      const api = window.directCut
      if (!api?.renderAssetFrame) return
      try {
        const { w: reqW, h: reqH } = computePreviewRenderSize(
          asset.width || projectDimsRef.current.width,
          asset.height || projectDimsRef.current.height,
          viewerCssSizeRef.current
        )
        const frame = await api.renderAssetFrame(asset.path, Math.max(0, timeSec), reqW, reqH)
        if (seq !== sourcePreviewSeqRef.current || !frame) return
        const canvas = previewCanvasRef.current
        if (!canvas) return
        if (!webglPresenterRef.current) {
          webglPresenterRef.current = new WebGL2PreviewPresenter()
        }
        const backend = webglPresenterRef.current.present(canvas, frame.rgba, frame.width, frame.height)
        setPreviewBackend((prev) => (prev === backend ? prev : backend))
        setLastPreloadHit((prev) => (prev ? false : prev))
        setLastComposeMs((prev) => (prev !== null ? null : prev))
      } catch {
        // ignore unreadable source frame
      }
    },
    [paintPreviewAt]
  )

  const handleSkimPreview = useCallback(
    (timeSec: number | null, scrubAudio = false) => {
      if (timeSec === null) {
        paintPerTrackLedMeters(null)
        void paintPreviewAt(playheadRef.current)
      } else {
        void paintPreviewAt(timeSec)
        if (scrubAudio && audioScrubOnRef.current && !isPlaying) {
          void window.directCut?.audioControl('scrub', timeSec).then((snap) => {
            if (snap) paintPerTrackLedMeters(snap.tracks)
          })
        }
      }
    },
    [isPlaying, paintPreviewAt]
  )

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
      void window.directCut?.setAppPrefs?.({ language: nextLang })
      if (!fromMcp) showToast(getTranslations(nextLang).languageSwitched, 2200)
    },
    [showToast]
  )

  const handleChangeTheme = useCallback((nextTheme: ThemeMode) => {
    setTheme(nextTheme)
    void window.directCut?.setAppPrefs?.({ theme: nextTheme })
  }, [])

  const handleCycleTheme = useCallback(() => {
    const order: ThemeMode[] = ['dark', 'grey', 'amber', 'light', 'system']
    handleChangeTheme(order[(order.indexOf(theme) + 1) % order.length])
  }, [handleChangeTheme, theme])

  const handleChangeTimeStyle = useCallback((nextStyle: TimeDisplayStyle) => {
    setTimeStyle(nextStyle)
    void window.directCut?.setAppPrefs?.({ timeStyle: nextStyle })
  }, [])

  const handleToggleAutoSave = useCallback((next: boolean) => {
    setAutoSaveEnabled(next)
    void window.directCut?.setAppPrefs?.({ autoSave: next })
  }, [])

  const handleToggleHideMagic = useCallback((next: boolean) => {
    setHideMagic(next)
    void window.directCut?.setAppPrefs?.({ hideMagic: next })
  }, [])

  const updateReadout = useCallback(
    (
      sec: number,
      peakL: number,
      peakR: number,
      extra?: { dbL?: number; dbR?: number; peakHoldDbL?: number; peakHoldDbR?: number; clipped?: boolean }
    ) => {
      if (tcDomRef.current) tcDomRef.current.textContent = formatTimecode(sec, project.fps, timeStyle)
      const dbL = typeof extra?.dbL === 'number' && Number.isFinite(extra.dbL) ? extra.dbL : linearToDbfs(peakL)
      const dbR = typeof extra?.dbR === 'number' && Number.isFinite(extra.dbR) ? extra.dbR : linearToDbfs(peakR)
      const now = performance.now()
      const hold = meterHoldRef.current
      const incomingHoldL = typeof extra?.peakHoldDbL === 'number' ? extra.peakHoldDbL : dbL
      const incomingHoldR = typeof extra?.peakHoldDbR === 'number' ? extra.peakHoldDbR : dbR
      if (incomingHoldL >= hold.holdL || now - hold.holdTsL > 1200) {
        hold.holdL = incomingHoldL
        hold.holdTsL = now
      }
      if (incomingHoldR >= hold.holdR || now - hold.holdTsR > 1200) {
        hold.holdR = incomingHoldR
        hold.holdTsR = now
      }
      if (extra?.clipped || dbL >= -0.1 || dbR >= -0.1) {
        hold.clipLatched = true
      }

      const readings: AudioMeterReadings = {
        peakL,
        peakR,
        dbL,
        dbR,
        peakHoldDbL: hold.holdL,
        peakHoldDbR: hold.holdR,
        clipped: hold.clipLatched
      }
      drawLedAudioMeter(meterCanvasRef.current, readings)
      const maxDb = Math.max(dbL, dbR)
      if (meterDbRef.current) {
        meterDbRef.current.textContent = maxDb <= -60 ? '-∞' : `${maxDb >= 0 ? '+' : ''}${maxDb.toFixed(0)}dB`
      }
      if (meterClipRef.current) {
        meterClipRef.current.setAttribute('data-clipped', hold.clipLatched ? '1' : '0')
      }
    },
    [project.fps, timeStyle]
  )
  const updateReadoutRef = useRef(updateReadout)
  updateReadoutRef.current = updateReadout

  useEffect(() => {
    if (tcDomRef.current) {
      tcDomRef.current.textContent = formatTimecode(playheadRef.current, project.fps, timeStyle)
    }
  }, [project.fps, timeStyle])

  const resetMeterClip = useCallback(() => {
    meterHoldRef.current = { holdL: -96, holdR: -96, holdTsL: 0, holdTsR: 0, clipLatched: false }
    updateReadout(playheadRef.current, 0, 0, { dbL: -96, dbR: -96, peakHoldDbL: -96, peakHoldDbR: -96, clipped: false })
  }, [updateReadout])

  // Draw initial idle LED meter cleanly on mount
  useEffect(() => {
    drawLedAudioMeter(meterCanvasRef.current, {
      peakL: 0,
      peakR: 0,
      dbL: -96,
      dbR: -96,
      peakHoldDbL: -96,
      peakHoldDbR: -96,
      clipped: false
    })
  }, [])

  const stopPlayback = useCallback(async () => {
    setShuttleRate(0)
    setIsPlaying(false)
    await window.directCut?.audioControl('pause')
    paintPerTrackLedMeters(null)
    updateReadout(playheadRef.current, 0, 0)
  }, [updateReadout])

  // Multi-tab state, .room file open/save, and 2s atomic auto-save
  const {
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
    requestCloseTab,
    closeOtherTabs,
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
    onTabsPruned: () => pruneUnusedAssetCachesRef.current(),
    tabSwitchLockedRef,
    autoSaveEnabled
  })

  const recordMagicHistory = useCallback(
    (entry: MagicHistoryEntry) => {
      localSyncSeqRef.current += 1
      setProject((prev) => ({
        ...prev,
        magicHistory: normalizeMagicHistory([entry, ...(prev.magicHistory || [])])
      }))
      markDirty()
    },
    [markDirty]
  )

  useIdlePrefetch(IDLE_PREFETCH_TASKS, 2200)
  useAutoMilestones({
    projectRef,
    projectPath,
    projectTitle,
    editRevision: milestoneRev,
    enabled: autoSaveEnabled
  })

  // Media assets hook with automatic ObjectURL / filmstrip / LUT-graded LRU / waveform GC & background prewarm
  const {
    thumbs,
    filmstrips,
    gradedFilmstrips,
    waveforms,
    assetBpm,
    offlinePaths,
    loadThumbnailsForAssets,
    loadFilmstripForAsset,
    reloadAssetFromDisk,
    importFiles,
    pruneUnusedAssetCaches
  } = useMediaAssets({
    project,
    isPlaying,
    getAllActiveAssetIds,
    onAssetsImported: useCallback(
      (addedAssets: MediaAsset[]) => {
        localSyncSeqRef.current += 1
        setProject((prev) => ({ ...prev, assets: [...prev.assets, ...addedAssets] }))
        markDirty()
      },
      [markDirty]
    ),
    onAssetReloaded: useCallback(
      (updated: MediaAsset) => {
        localSyncSeqRef.current += 1
        setProject((prev) => ({
          ...prev,
          assets: prev.assets.map((a) => (a.id === updated.id ? updated : a))
        }))
        markDirty()
      },
      [markDirty]
    ),
    onToast: showToast,
    importedLabel: ex.toastImportedCount
  })
  const waveformsRef = useRef<Record<string, ArrayLike<number>>>(waveforms)
  waveformsRef.current = waveforms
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
    showToast,
    onRecordHistory: recordMagicHistory
  })

  const magicEditingLock = magicStage === 'editing' || activeShowPlan !== null
  tabSwitchLockedRef.current = magicStage !== 'idle' || activeShowPlan !== null

  // Native engine & MCP IPC subscriptions
  useEffect(() => {
    if (!window.directCut) return
    void window.directCut.getEngineStatus().then(setEngineStatus)
    void window.directCut.getMcpStatus().then(setMcpStatus)
    void window.directCut.getExportQueue?.().then((jobs) => {
      if (Array.isArray(jobs)) setExportJobs(jobs)
    })

    const offProj = window.directCut.onMcpProjectUpdated((roomJson) => {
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
        setMilestoneRev((v) => v + 1)
        setTranscriptRefreshSeq((n) => n + 1)
        void paintPreviewAt(playheadRef.current)
      } catch {
        // ignore
      }
    })
    const offPlay = window.directCut.onMcpPlayback(({ action, time }) => {
      if (action === 'seek') {
        playheadRef.current = time
        timelineRef.current?.invalidateDynamic()
        updateReadoutRef.current(time, 0, 0)
        revealTimelineTarget({ timeSec: time, mode: 'center', forceVertical: true })
        void window.directCut.audioControl('seek', time)
        void paintPreviewAt(time)
      } else if (action === 'play') {
        void window.directCut.audioControl('play')
        setShuttleRate(1)
        setIsPlaying(true)
      } else if (action === 'pause') {
        void window.directCut.audioControl('pause')
        setShuttleRate(0)
        setIsPlaying(false)
        updateReadoutRef.current(playheadRef.current, 0, 0)
      }
    })
    const offStatus = window.directCut.onMcpStatusChanged(setMcpStatus)
    const offUi = window.directCut.onMcpUiPatched?.((patch) => {
      if ('selected_clip_id' in patch) {
        const sid = typeof patch.selected_clip_id === 'string' ? patch.selected_clip_id : null
        pendingMcpUiRef.current.set('selected_clip_id', sid)
        selectSingleClip(sid)
      }
      const rawTool = patch.active_tool ?? patch.tool
      if (rawTool === 'select' || rawTool === 'blade' || rawTool === 'razor' || rawTool === 'slip') {
        const mappedTool: 'select' | 'blade' | 'slip' = rawTool === 'razor' ? 'blade' : rawTool
        pendingMcpUiRef.current.set('tool', mappedTool)
        pendingMcpUiRef.current.set('active_tool', mappedTool === 'blade' ? 'razor' : mappedTool)
        setTool(mappedTool)
      }
      if (typeof patch.show_safe_zones === 'boolean') {
        pendingMcpUiRef.current.set('show_safe_zones', patch.show_safe_zones)
        setShowSafeZones(patch.show_safe_zones)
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
        void window.directCut?.setAppPrefs?.({ theme: patch.theme })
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
      if (patch.time_style === 'timecode' || patch.time_style === 'seconds') {
        pendingMcpUiRef.current.set('time_style', patch.time_style)
        setTimeStyle(patch.time_style)
        void window.directCut?.setAppPrefs?.({ timeStyle: patch.time_style })
      }
      if (typeof patch.auto_save === 'boolean') {
        pendingMcpUiRef.current.set('auto_save', patch.auto_save)
        setAutoSaveEnabled(patch.auto_save)
        void window.directCut?.setAppPrefs?.({ autoSave: patch.auto_save })
      }
      if (typeof patch.hide_magic === 'boolean') {
        pendingMcpUiRef.current.set('hide_magic', patch.hide_magic)
        setHideMagic(patch.hide_magic)
        void window.directCut?.setAppPrefs?.({ hideMagic: patch.hide_magic })
      }
      if (typeof patch.audio_scrub === 'boolean') {
        pendingMcpUiRef.current.set('audio_scrub', patch.audio_scrub)
        setAudioScrubOn(patch.audio_scrub)
      }
      if (typeof patch.carry_overlays === 'boolean') {
        pendingMcpUiRef.current.set('carry_overlays', patch.carry_overlays)
        setCarryOverlays(patch.carry_overlays)
      }
      if (typeof patch.fullscreen === 'boolean') {
        pendingMcpUiRef.current.set('fullscreen', patch.fullscreen)
        applyFullscreenViewer(patch.fullscreen)
      }
      if (patch.magic_engine === 'local' || patch.magic_engine === 'cli' || patch.magic_engine === 'api') {
        pendingMcpUiRef.current.set('magic_engine', patch.magic_engine)
        setMagicEngine(patch.magic_engine)
        window.dispatchEvent(new CustomEvent('directcut:magic-config-sync', { detail: { engine: patch.magic_engine } }))
      }
      if (patch.magic_effort === 'low' || patch.magic_effort === 'medium' || patch.magic_effort === 'high') {
        pendingMcpUiRef.current.set('magic_effort', patch.magic_effort)
        setMagicEffort(patch.magic_effort)
        writeBrandStorage('directcut.magicEffort.v1', patch.magic_effort)
        window.dispatchEvent(new CustomEvent('directcut:magic-config-sync', { detail: { effort: patch.magic_effort } }))
      }
      if (
        patch.modal === 'none' ||
        patch.modal === 'export' ||
        patch.modal === 'mcp' ||
        patch.modal === 'magic' ||
        patch.modal === 'shortcuts' ||
        patch.modal === 'health' ||
        patch.modal === 'settings' ||
        patch.modal === 'models' ||
        patch.modal === 'cases' ||
        patch.modal === 'versions' ||
        patch.modal === 'transcript' ||
        patch.modal === 'gallery' ||
        patch.modal === 'multicam'
      ) {
        pendingMcpUiRef.current.set('modal', patch.modal)
        setShowExport(patch.modal === 'export')
        setShowMcpModal(patch.modal === 'mcp')
        setShowMagicBar(patch.modal === 'magic')
        setShowShortcuts(patch.modal === 'shortcuts')
        setShowHealthModal(patch.modal === 'health')
        if (patch.modal === 'models') {
          setSettingsInitialTab('models')
          setShowSettings(true)
        } else if (patch.modal === 'settings') {
          setSettingsInitialTab('general')
          setShowSettings(true)
        } else {
          setShowSettings(false)
        }
        setShowCases(patch.modal === 'cases')
        setShowVersionsModal(patch.modal === 'versions')
        setShowTranscriptPanel(patch.modal === 'transcript')
        setShowGalleryModal(patch.modal === 'gallery')
        setShowMulticamModal(patch.modal === 'multicam')
      }
      if (typeof patch.toast === 'string' && patch.toast.length > 0) {
        showToast(patch.toast, 3600)
      }
    })
    const offMeta = window.directCut.onMcpProjectMeta?.(({ title, filePath }) => {
      applyMcpProjectMeta(title, filePath)
    })
    const offMagicStage = window.directCut.onMagicStage?.((ev) => {
      handleMagicStageEventRef.current(ev)
    })
    const offExportQueue = window.directCut.onExportQueueUpdated?.((jobs) => {
      if (Array.isArray(jobs)) setExportJobs(jobs)
    })
    const offFullscreen = window.directCut.onWindowFullscreenChanged?.((flag) => {
      setFullscreenViewer(flag)
    })
    void window.directCut.getMagicConfig?.().then((cfg) => {
      if (!cfg) return
      if (typeof cfg.swarmEnabled === 'boolean') setSwarmEnabled(cfg.swarmEnabled)
      if (!pendingMcpUiRef.current.has('magic_engine')) {
        setMagicEngine(mapProviderToMagicEngine(cfg.provider))
      }
      if (
        !pendingMcpUiRef.current.has('magic_effort') &&
        (cfg.effort === 'low' || cfg.effort === 'medium' || cfg.effort === 'high')
      ) {
        setMagicEffort(cfg.effort)
      }
    })
    void window.directCut.getAppPrefs?.().then((prefs) => {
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
      if (prefs.timeStyle === 'timecode' || prefs.timeStyle === 'seconds') {
        setTimeStyle(prefs.timeStyle)
      }
      if (typeof prefs.autoSave === 'boolean') {
        setAutoSaveEnabled(prefs.autoSave)
      }
      if (typeof prefs.hideMagic === 'boolean') {
        setHideMagic(prefs.hideMagic)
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
      offFullscreen?.()
    }
  }, [applyFullscreenViewer, applyMcpProjectMeta, handleChangeLanguage, handleMagicStageEventRef, markDirty, paintPreviewAt, selectSingleClip, showToast])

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
                ? settingsInitialTab === 'models'
                  ? 'models'
                  : 'settings'
                : showCases
                  ? 'cases'
                  : showVersionsModal
                    ? 'versions'
                    : showTranscriptPanel
                      ? 'transcript'
                      : showGalleryModal
                        ? 'gallery'
                        : showMulticamModal
                          ? 'multicam'
                          : 'none'
    const currentUi: Record<string, unknown> = {
      theme,
      language,
      tool,
      active_tool: tool === 'blade' ? 'razor' : tool,
      show_safe_zones: showSafeZones,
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
      show_guides: showGuides,
      time_style: timeStyle,
      auto_save: autoSaveEnabled,
      hide_magic: hideMagic,
      audio_scrub: audioScrubOn,
      carry_overlays: carryOverlays,
      fullscreen: fullscreenViewer,
      magic_engine: magicEngine,
      magic_effort: magicEffort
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
      void window.directCut?.syncUiState?.(delta)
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
    settingsInitialTab,
    showCases,
    showVersionsModal,
    showTranscriptPanel,
    showGalleryModal,
    showMulticamModal,
    showSafeZones,
    scopeMode,
    selectedClipId,
    activeFolderId,
    showHiddenMedia,
    showGuides,
    timeStyle,
    autoSaveEnabled,
    hideMagic,
    audioScrubOn,
    carryOverlays,
    fullscreenViewer,
    magicEngine,
    magicEffort
  ])

  const flushSyncProjectToNative = useCallback(async (): Promise<void> => {
    if (syncThrottleTimerRef.current !== null) {
      window.clearTimeout(syncThrottleTimerRef.current)
      syncThrottleTimerRef.current = null
    }
    if (!window.directCut) return
    if (localSyncSeqRef.current === syncedSeqRef.current) return
    syncedSeqRef.current = localSyncSeqRef.current
    const json = JSON.stringify({ version: 1, project: projectRef.current })
    await window.directCut.syncProject(json, projectTitleRef.current, projectPathRef.current)
    void paintPreviewAt(playheadRef.current)
  }, [paintPreviewAt, projectPathRef, projectTitleRef])

  // Bidirectional Desktop MCP RPC handler for multi-tab management (#68) & 60-shortcut registry (#71)
  useEffect(() => {
    const api = window.directCut
    if (!api?.onMcpDesktopRequest || !api.respondMcpDesktopRequest) return
    const serializeTabs = (): Array<Record<string, unknown>> =>
      tabsRef.current.map((t, index) => ({
        id: t.id,
        index,
        title: t.title,
        file_path: t.filePath,
        dirty: t.dirty,
        active: t.id === activeTabIdRef.current
      }))

    const off = api.onMcpDesktopRequest((req) => {
      const reply = (ok: boolean, data?: Record<string, unknown>, error?: string): void => {
        void api.respondMcpDesktopRequest?.({ requestId: req.requestId, ok, data, error })
      }
      void (async () => {
        try {
          if (req.kind === 'manage_tabs') {
            const args = req.payload || {}
            const action = typeof args.action === 'string' ? args.action : 'list'
            const hasExplicitTarget =
              (args.tab_id !== undefined && args.tab_id !== null && String(args.tab_id).trim() !== '') ||
              (args.index !== undefined && args.index !== null)
            const findTabId = (): string | null => {
              if (typeof args.tab_id === 'string' && args.tab_id.trim()) {
                const found = tabsRef.current.find((t) => t.id === args.tab_id)
                return found ? found.id : null
              }
              if (typeof args.index === 'number' && Number.isInteger(args.index)) {
                const found = tabsRef.current[args.index]
                return found ? found.id : null
              }
              return null
            }

            if (action === 'list') {
              reply(true, {
                ok: true,
                action: 'list',
                mode: 'desktop',
                active_tab_id: activeTabIdRef.current,
                count: tabsRef.current.length,
                tab_count: tabsRef.current.length,
                tabs: serializeTabs()
              })
              return
            }
            if (action === 'new') {
              const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : undefined
              createNewTab(title ? { title } : undefined)
              await flushSyncProjectToNative()
              reply(true, {
                ok: true,
                action: 'new',
                mode: 'desktop',
                active_tab_id: activeTabIdRef.current,
                count: tabsRef.current.length,
                tab_count: tabsRef.current.length,
                tabs: serializeTabs()
              })
              return
            }
            if (action === 'switch') {
              const tid = findTabId()
              if (!tid) {
                reply(false, { ok: false, action: 'switch', error: 'Target tab not found' }, 'Target tab not found')
                return
              }
              switchTab(tid)
              await flushSyncProjectToNative()
              reply(true, {
                ok: true,
                action: 'switch',
                mode: 'desktop',
                active_tab_id: activeTabIdRef.current,
                count: tabsRef.current.length,
                tab_count: tabsRef.current.length,
                tabs: serializeTabs()
              })
              return
            }
            if (action === 'close') {
              const resolvedId = findTabId()
              if (hasExplicitTarget && !resolvedId) {
                reply(false, { ok: false, action: 'close', error: 'Target tab not found' }, 'Target tab not found')
                return
              }
              const tid = resolvedId ?? activeTabIdRef.current
              const force = args.force !== false
              if (force) {
                closeTab(tid)
                await flushSyncProjectToNative()
              } else {
                requestCloseTab(tid)
                if (localSyncSeqRef.current !== syncedSeqRef.current) {
                  await flushSyncProjectToNative()
                }
              }
              reply(true, {
                ok: true,
                action: 'close',
                mode: 'desktop',
                closed_tab_id: tid,
                active_tab_id: activeTabIdRef.current,
                count: tabsRef.current.length,
                tab_count: tabsRef.current.length,
                tabs: serializeTabs()
              })
              return
            }
            if (action === 'close_others') {
              const resolvedId = findTabId()
              if (hasExplicitTarget && !resolvedId) {
                reply(false, { ok: false, action: 'close_others', error: 'Target tab not found' }, 'Target tab not found')
                return
              }
              const keepId = resolvedId ?? activeTabIdRef.current
              const force = args.force !== false
              closeOtherTabs(keepId, force)
              if (localSyncSeqRef.current !== syncedSeqRef.current) {
                await flushSyncProjectToNative()
              }
              reply(true, {
                ok: true,
                action: 'close_others',
                mode: 'desktop',
                active_tab_id: activeTabIdRef.current,
                count: tabsRef.current.length,
                tab_count: tabsRef.current.length,
                tabs: serializeTabs()
              })
              return
            }
            reply(false, { ok: false, action, error: `Unsupported manage_tabs action: ${action}` })
            return
          }

          if (req.kind === 'manage_shortcuts') {
            const args = req.payload || {}
            const action = typeof args.action === 'string' ? args.action : 'list'
            const validIds = new Set<string>(SHORTCUT_DEFS.map((d) => d.id))

            if (action === 'list') {
              const resolved = getResolvedShortcuts()
              const overrides = loadShortcutOverrides()
              reply(true, {
                ok: true,
                action: 'list',
                mode: 'desktop',
                count: SHORTCUT_DEFS.length,
                shortcuts: resolved,
                overrides
              })
              return
            }
            if (action === 'set') {
              const rawActionId = typeof args.action_id === 'string' ? args.action_id.trim() : ''
              const resolvedId = resolveShortcutActionId(rawActionId, validIds)
              const combo = typeof args.shortcut === 'string' ? args.shortcut.trim() : ''
              if (!resolvedId) {
                reply(false, { ok: false, action: 'set', error: `Unknown shortcut action_id: ${rawActionId}` })
                return
              }
              const res = rebindShortcut(resolvedId as ShortcutActionId, combo)
              reply(true, {
                ok: true,
                action: 'set',
                mode: 'desktop',
                action_id: resolvedId,
                requested_action_id: rawActionId,
                shortcut: combo,
                conflict_action_id: res.conflictActionId,
                reassigned_conflicts: res.conflictActionId ? [res.conflictActionId] : [],
                shortcuts: getResolvedShortcuts(),
                overrides: loadShortcutOverrides()
              })
              return
            }
            if (action === 'reset') {
              const resetAll = Boolean(args.all) || !args.action_id
              if (resetAll) {
                resetAllShortcuts()
                reply(true, {
                  ok: true,
                  action: 'reset',
                  mode: 'desktop',
                  all: true,
                  reset_all: true,
                  count: SHORTCUT_DEFS.length,
                  shortcuts: getResolvedShortcuts(),
                  overrides: loadShortcutOverrides()
                })
                return
              }
              const rawActionId = typeof args.action_id === 'string' ? args.action_id.trim() : ''
              const resolvedId = resolveShortcutActionId(rawActionId, validIds)
              if (!resolvedId) {
                reply(false, { ok: false, action: 'reset', error: `Unknown shortcut action_id: ${rawActionId}` })
                return
              }
              resetOneShortcut(resolvedId as ShortcutActionId)
              reply(true, {
                ok: true,
                action: 'reset',
                mode: 'desktop',
                reset_all: false,
                action_id: resolvedId,
                requested_action_id: rawActionId,
                shortcuts: getResolvedShortcuts(),
                overrides: loadShortcutOverrides()
              })
              return
            }
            reply(false, { ok: false, action, error: `Unsupported manage_shortcuts action: ${action}` })
            return
          }

          reply(false, { ok: false, error: `Unsupported desktop MCP request: ${String(req.kind)}` })
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          reply(false, { ok: false, error: msg }, msg)
        }
      })()
    })
    return () => off()
  }, [activeTabIdRef, closeOtherTabs, closeTab, createNewTab, flushSyncProjectToNative, requestCloseTab, switchTab, tabsRef])

  // Sync local MagicBar effort/engine selections back into App UI state for get_workspace_state
  useEffect(() => {
    const onMagicUiSync = (ev: Event): void => {
      const detail = (ev as CustomEvent<{ engine?: string; effort?: string; fromLocal?: boolean }>).detail
      if (!detail?.fromLocal) return
      if (detail.engine === 'local' || detail.engine === 'cli' || detail.engine === 'api') {
        setMagicEngine(detail.engine)
      }
      if (detail.effort === 'low' || detail.effort === 'medium' || detail.effort === 'high') {
        setMagicEffort(detail.effort)
      }
    }
    window.addEventListener('directcut:magic-config-sync', onMagicUiSync)
    return () => window.removeEventListener('directcut:magic-config-sync', onMagicUiSync)
  }, [])

  // Sync local edits to C++20 engine (throttled 33ms during continuous slider drags; immediate for discrete edits)
  useEffect(() => {
    if (!window.directCut) return
    if (localSyncSeqRef.current === syncedSeqRef.current) {
      void paintPreviewAt(playheadRef.current)
      return
    }
    if (isLiveDraggingRef.current) {
      if (syncThrottleTimerRef.current === null) {
        syncThrottleTimerRef.current = window.setTimeout(() => {
          syncThrottleTimerRef.current = null
          void flushSyncProjectToNative()
        }, LIVE_SYNC_THROTTLE_MS)
      }
      return
    }
    void flushSyncProjectToNative()
  }, [project, projectTitle, projectPath, paintPreviewAt, flushSyncProjectToNative])

  useEffect(() => {
    return () => {
      if (syncThrottleTimerRef.current !== null) window.clearTimeout(syncThrottleTimerRef.current)
    }
  }, [])

  // Semantic & quoted-speech media search (also extracts spoken snippet lines for MediaLibrary cards)
  useEffect(() => {
    const q = searchQuery.trim()
    if (!q || !window.directCut || project.assets.length === 0) {
      setAiSearchIds(null)
      setAiSearchSnippets({})
      return
    }
    const timer = window.setTimeout(() => {
      const quoted = q.match(/"([^"]+)"/)
      const said = quoted ? quoted[1] : ''
      const shows = quoted ? q.replace(quoted[0], '').trim() : q
      void window.directCut.searchMedia(shows, said).then((res) => {
        if (res && Array.isArray(res.found)) {
          setAiSearchIds(new Set(res.found.map((f) => f.asset_id)))
          const snippets: Record<string, string> = {}
          for (const f of res.found) {
            const firstSaid = f.said?.find((s) => s.words && s.words.trim().length > 0)
            if (firstSaid) snippets[f.asset_id] = firstSaid.words.trim()
          }
          setAiSearchSnippets(snippets)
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
      revealTimelineTarget({
        timeSec: clamped,
        mode: scrubAudio ? 'page' : 'center',
        forceVertical: !scrubAudio
      })
      void window.directCut?.audioControl('seek', clamped)
      if (scrubAudio && audioScrubOnRef.current && !isPlaying) {
        void window.directCut?.audioControl('scrub', clamped).then((snap) => {
          if (snap) paintPerTrackLedMeters(snap.tracks)
        })
      } else if (!isPlaying) {
        paintPerTrackLedMeters(null)
      }
      void paintPreviewAt(clamped)
    },
    [isPlaying, paintPreviewAt, revealTimelineTarget, updateReadout]
  )

  const mutateProject = useCallback(
    (fn: (prev: Project) => Project, amendTag?: string) => {
      isLiveDraggingRef.current = false
      localSyncSeqRef.current += 1
      markDirty()
      setMilestoneRev((v) => v + 1)
      setProject((prev) => {
        const next = fn(prev)
        if (next === prev) return prev
        if (amendTag) {
          const res = amendUndoStep(undoStackRef.current, prev, undoAmendMetaRef.current, amendTag, Date.now(), 1200, 200)
          undoAmendMetaRef.current = res.nextMeta
        } else {
          undoAmendMetaRef.current = null
          undoStackRef.current.push(prev)
          if (undoStackRef.current.length > 200) undoStackRef.current.shift()
        }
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
    undoAmendMetaRef.current = null
    undoStackRef.current.push(base)
    if (undoStackRef.current.length > 200) undoStackRef.current.shift()
    redoStackRef.current = []
    markDirty()
  }, [flushSyncProjectToNative, markDirty])

  const doUndo = useCallback(() => {
    liveBaseRef.current = null
    isLiveDraggingRef.current = false
    undoAmendMetaRef.current = null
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
    undoAmendMetaRef.current = null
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
    if (!window.directCut) return
    if (isPlaying || shuttleRateRef.current !== 0) {
      await stopPlayback()
    } else {
      await window.directCut.audioControl('seek', playheadRef.current)
      await window.directCut.audioControl('loop', isLoopingRef.current, project.inPoint ?? 0, project.outPoint ?? totalDur)
      await window.directCut.audioControl('play')
      setShuttleRate(1)
      setIsPlaying(true)
    }
  }, [isPlaying, project.inPoint, project.outPoint, totalDur, stopPlayback])

  const toggleLoop = useCallback(() => {
    setIsLooping((prev) => {
      const next = !prev
      isLoopingRef.current = next
      void window.directCut?.audioControl('loop', next, projectRef.current.inPoint ?? 0, projectRef.current.outPoint ?? projectDuration(projectRef.current))
      return next
    })
  }, [])

  const stepShuttle = useCallback(
    async (direction: 'reverse' | 'stop' | 'forward') => {
      if (!window.directCut) return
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
        await window.directCut.audioControl('seek', playheadRef.current)
        await window.directCut.audioControl('loop', isLoopingRef.current, project.inPoint ?? 0, project.outPoint ?? totalDur)
        await window.directCut.audioControl('play')
        setIsPlaying(true)
      } else {
        await window.directCut.audioControl('pause')
        setIsPlaying(true)
      }
    },
    [project.inPoint, project.outPoint, totalDur, stopPlayback]
  )

  // Audio-master clock (1x) + high-speed/reverse shuttle loop (zero React re-renders, zero fake audio meters!)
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
      const rangeStart = projectRef.current.inPoint ?? 0
      const rangeEnd = projectRef.current.outPoint ?? maxT

      if (rate === 1 && window.directCut && engineStatus?.audioAvailable) {
        const snap = await window.directCut.audioControl('poll')
        if (!isLoopingRef.current && snap.timelineSec >= rangeEnd - 0.02) {
          playheadRef.current = rangeEnd
          paintPerTrackLedMeters(null)
          updateReadout(rangeEnd, 0, 0, { dbL: -96, dbR: -96, peakHoldDbL: -96, peakHoldDbR: -96, clipped: false })
          void paintPreviewAt(rangeEnd)
          await window.directCut.audioControl('pause')
          setShuttleRate(0)
          setIsPlaying(false)
          return
        }
        playheadRef.current = isLoopingRef.current ? snap.timelineSec % maxT : Math.min(maxT, snap.timelineSec)
        paintPerTrackLedMeters(snap.tracks)
        updateReadout(playheadRef.current, snap.peakL, snap.peakR, {
          dbL: snap.dbL,
          dbR: snap.dbR,
          peakHoldDbL: snap.peakHoldDbL,
          peakHoldDbR: snap.peakHoldDbR,
          clipped: snap.clipped
        })
      } else {
        const nextT = playheadRef.current + dt * rate
        if (rate < 0 && nextT <= 0) {
          playheadRef.current = 0
          paintPerTrackLedMeters(null)
          updateReadout(0, 0, 0, { dbL: -96, dbR: -96, peakHoldDbL: -96, peakHoldDbR: -96, clipped: false })
          void paintPreviewAt(0)
          setShuttleRate(0)
          setIsPlaying(false)
          return
        }
        if (rate > 0 && nextT >= rangeEnd) {
          if (!isLoopingRef.current || rate > 1) {
            playheadRef.current = rangeEnd
            paintPerTrackLedMeters(null)
            updateReadout(rangeEnd, 0, 0, { dbL: -96, dbR: -96, peakHoldDbL: -96, peakHoldDbR: -96, clipped: false })
            void paintPreviewAt(rangeEnd)
            setShuttleRate(0)
            setIsPlaying(false)
            return
          }
          playheadRef.current = rangeStart
        } else {
          playheadRef.current = Math.max(0, nextT)
        }
        paintPerTrackLedMeters(null)
        // Strictly report silence (0 / -96 dB) when audio engine is unavailable or shuttling off-1x
        updateReadout(playheadRef.current, 0, 0, { dbL: -96, dbR: -96, peakHoldDbL: -96, peakHoldDbR: -96, clipped: false })
      }
      revealTimelineTarget({ timeSec: playheadRef.current, mode: 'page' })
      void paintPreviewAt(playheadRef.current)
      if (alive) raf = requestAnimationFrame(() => void loop())
    }
    raf = requestAnimationFrame(() => void loop())
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [isPlaying, engineStatus?.audioAvailable, totalDur, updateReadout, paintPreviewAt, revealTimelineTarget])

  const jumpToAdjacentEdit = useCallback(
    (dir: 'prev' | 'next') => {
      void stopPlayback()
      const cur = playheadRef.current
      const p = projectRef.current
      const points = new Set<number>([0, projectDuration(p)])
      for (const c of p.clips) {
        points.add(c.start)
        points.add(c.start + c.duration)
      }
      for (const m of p.markers ?? []) points.add(m.time)
      if (p.inPoint !== undefined) points.add(p.inPoint)
      if (p.outPoint !== undefined) points.add(p.outPoint)
      const sorted = Array.from(points).sort((a, b) => a - b)
      const eps = 0.015
      if (dir === 'prev') {
        const target = [...sorted].reverse().find((t) => t < cur - eps) ?? 0
        seekTo(target)
      } else {
        const target = sorted.find((t) => t > cur + eps) ?? projectDuration(p)
        seekTo(target)
      }
    },
    [seekTo, stopPlayback]
  )

  const handleRevealAssetInMedia = useCallback((assetId: string) => {
    setActiveFolderId(null)
    setMediaFilter('all')
    setSearchQuery('')
    if (projectRef.current.hiddenMedia?.includes(assetId)) {
      setShowHiddenMedia(true)
    }
    setRevealTarget((prev) => ({ assetId, seq: (prev?.seq ?? 0) + 1 }))
  }, [])

  const handleRevealSelectedInMedia = useCallback(() => {
    const sid = selectedClipIdRef.current
    if (!sid) return
    const clip = projectRef.current.clips.find((c) => c.id === sid)
    if (clip?.assetID) handleRevealAssetInMedia(clip.assetID)
  }, [handleRevealAssetInMedia])

  const cycleTab = useCallback(
    (delta: 1 | -1) => {
      if (tabs.length <= 1) return
      const idx = tabs.findIndex((t) => t.id === activeTabId)
      if (idx < 0) return
      const nextIdx = (idx + delta + tabs.length) % tabs.length
      switchTab(tabs[nextIdx].id)
    },
    [tabs, activeTabId, switchTab]
  )

  const handleLoadSamples = useCallback(async () => {
    const paths = await window.directCut?.getSampleMediaPaths?.()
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
    copiedGradeRef,
    appendAssetToTimeline,
    appendAssetsToTimeline,
    handleDropAssetAt,
    handleDropAssetsAt,
    handleDropGeneratorAt,
    handleDropCubeOnClip,
    handleDeleteMediaAssets,
    handleMatchSequenceToAsset,
    handleAddTitle,
    handleAddSolid,
    handleAddTrack,
    handleDeleteTrack,
    handleCloseGaps,
    handleDeleteGapAt,
    handleCloseTrackGaps,
    handleDuplicateClips,
    handleToggleMuteClips,
    handleDeleteClips,
    handleCopyClips,
    handleCutClips,
    handlePasteClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleCopyColorGrade,
    handlePasteColorGrade,
    handleEvenOutAudioLevels,
    handleRemoveSilences,
    handleRippleTrim,
    handleMoveAssetToFolder,
    handleToggleHideAsset,
    handleCommitFolderDraft,
    handleDeleteFolder,
    updateSelectedGrade,
    updateSelectedClip,
    updateSelectedClipLive,
    retimeSelectedClips,
    handleCommitInspectorEdit,
    handleTimelineSplit,
    handleTimelineDelete,
    handleTimelineMoveOrTrim,
    handleTimelineTrimClips,
    handleTimelineMoveClips,
    handleCommitTimelineEdit,
    handleTimelineFadeClip,
    handleSetClipGainLive,
    handleSetClipTransitionDurationLive,
    handleAltCloneMove,
    handleAddDissolveToSelected,
    handleDetachAudioSelected,
    handleFreezeFrameSelected,
    handleReverseSelected
  } = useTimelineActions({
    language,
    projectRef,
    playheadRef,
    selectedClipIdRef,
    selectedClipIdsRef,
    clipClipboardRef,
    waveformsRef,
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
    showToast,
    carryOverlays
  })

  const handlePruneFolders = useCallback(() => {
    const cur = projectRef.current
    const validIds = new Set(cur.assets.filter((a) => !offlinePaths.has(a.path)).map((a) => a.id))
    let removedFolders = 0
    let removedRefs = 0
    const nextFolders: MediaFolder[] = []
    for (const f of cur.folders ?? []) {
      const curIds = normalizeFolderAssetIds(f)
      const keptIds = curIds.filter((id) => validIds.has(id))
      removedRefs += curIds.length - keptIds.length
      if (keptIds.length > 0) {
        nextFolders.push({ ...f, assetIDs: keptIds })
      } else {
        removedFolders += 1
      }
    }
    if (removedFolders === 0 && removedRefs === 0) {
      showToast(language === 'zh-CN' ? '所有目录均有效，无需清理' : 'All folders are clean', 2400)
      return
    }
    mutateProject((prev) => ({ ...prev, folders: nextFolders }))
    if (activeFolderId && !nextFolders.some((f) => f.id === activeFolderId)) {
      setActiveFolderId(null)
    }
    showToast(
      language === 'zh-CN'
        ? `已清理 ${removedFolders} 个空目录与 ${removedRefs} 条失效引用`
        : `Pruned ${removedFolders} empty folder(s) and ${removedRefs} stale ref(s)`,
      2400
    )
  }, [activeFolderId, language, mutateProject, offlinePaths, showToast])

  // Apply bidirectional disk scan results for one or more watched `MediaFolder.diskPath` folders
  const applyDiskFolderScanResults = useCallback(
    async (results: DiskFolderScanResult[], silent = false) => {
      if (results.length === 0) return
      const normPathKey = (p: string): string => {
        const n = (p || '').replace(/\\/g, '/')
        return isWindowsPlatform ? n.toLowerCase() : n
      }

      const allNewPaths: string[] = []
      const existingPathSet = new Set(projectRef.current.assets.map((a) => normPathKey(a.path)))
      for (const r of results) {
        if (!r.exists) continue
        for (const fp of r.files) {
          if (!existingPathSet.has(normPathKey(fp))) {
            allNewPaths.push(fp)
            existingPathSet.add(normPathKey(fp))
          }
        }
      }

      const importedAssets = allNewPaths.length > 0 ? await importFiles(allNewPaths) : []
      const assetIdByPath = new Map<string, string>()
      for (const a of projectRef.current.assets) assetIdByPath.set(normPathKey(a.path), a.id)
      for (const a of importedAssets) assetIdByPath.set(normPathKey(a.path), a.id)

      const cur = projectRef.current
      const scanByFolderId = new Map(results.map((r) => [r.folderId, r]))
      let addedCount = 0
      let removedCount = 0
      let prunedFolders = 0
      let changed = false
      const nextFolders: MediaFolder[] = []

      for (const f of cur.folders ?? []) {
        const scan = scanByFolderId.get(f.id)
        if (!scan) {
          nextFolders.push(f)
          continue
        }
        if (!scan.exists) {
          // Mounted disk directory was removed on OS — prune folder cleanly
          removedCount += normalizeFolderAssetIds(f).length
          prunedFolders += 1
          changed = true
          continue
        }
        const prevIds = normalizeFolderAssetIds(f)
        const prevSet = new Set(prevIds)
        const desiredIds: string[] = []
        const seen = new Set<string>()
        for (const fp of scan.files) {
          const aid = assetIdByPath.get(normPathKey(fp))
          if (aid && !seen.has(aid)) {
            seen.add(aid)
            desiredIds.push(aid)
          }
        }
        const desiredSet = new Set(desiredIds)
        for (const id of desiredIds) {
          if (!prevSet.has(id)) addedCount += 1
        }
        for (const id of prevIds) {
          if (!desiredSet.has(id)) removedCount += 1
        }
        const same = desiredIds.length === prevIds.length && desiredIds.every((id, idx) => id === prevIds[idx])
        if (!same) changed = true
        nextFolders.push({ ...f, assetIDs: desiredIds })
      }

      if (changed) {
        mutateProject((prev) => ({ ...prev, folders: nextFolders }))
        if (activeFolderId && !nextFolders.some((f) => f.id === activeFolderId)) {
          setActiveFolderId(null)
        }
      }
      if (!silent || addedCount > 0 || removedCount > 0 || prunedFolders > 0) {
        showToast(
          language === 'zh-CN'
            ? addedCount > 0 || removedCount > 0 || prunedFolders > 0
              ? `磁盘目录同步：+${addedCount} 新增，-${removedCount} 移除${prunedFolders > 0 ? `，清理 ${prunedFolders} 个失效目录` : ''}`
              : '磁盘目录已是最新状态'
            : addedCount > 0 || removedCount > 0 || prunedFolders > 0
              ? `Disk sync: +${addedCount} added, -${removedCount} removed${prunedFolders > 0 ? `, ${prunedFolders} pruned` : ''}`
              : 'Mounted disk folders are up to date',
          2600
        )
      }
    },
    [activeFolderId, importFiles, language, mutateProject, showToast]
  )

  const handleMountWatchFolder = useCallback(async () => {
    const api = window.directCut
    if (!api?.pickWatchFolder) return
    const res = await api.pickWatchFolder()
    if (!res || res.canceled) return
    const normDisk = normalizeMediaFolderDiskPath(res.diskPath)
    if (!normDisk) return
    const normPathKey = (p: string): string => {
      const n = (p || '').replace(/\\/g, '/')
      return isWindowsPlatform ? n.toLowerCase() : n
    }
    setDiskSyncBusy(true)
    try {
      const existingByKey = new Map(projectRef.current.assets.map((a) => [normPathKey(a.path), a.id]))
      const pathsToImport = res.files.filter((fp) => !existingByKey.has(normPathKey(fp)))
      const newlyImported = pathsToImport.length > 0 ? await importFiles(pathsToImport) : []
      for (const a of newlyImported) existingByKey.set(normPathKey(a.path), a.id)
      const ids: string[] = []
      const seen = new Set<string>()
      for (const fp of res.files) {
        const aid = existingByKey.get(normPathKey(fp))
        if (aid && !seen.has(aid)) {
          seen.add(aid)
          ids.push(aid)
        }
      }
      const existing = (projectRef.current.folders ?? []).find(
        (f) => f.diskPath && normalizeMediaFolderDiskPath(f.diskPath)?.toLowerCase() === normDisk.toLowerCase()
      )
      const targetId = existing?.id ?? makeUuid()
      mutateProject((prev) => {
        const prevFolders = prev.folders ?? []
        if (existing) {
          return {
            ...prev,
            folders: prevFolders.map((f) =>
              f.id === existing.id ? { ...f, name: f.name || res.name, diskPath: normDisk, assetIDs: ids } : f
            )
          }
        }
        return {
          ...prev,
          folders: [...prevFolders, { id: targetId, name: res.name, diskPath: normDisk, assetIDs: ids }]
        }
      })
      setActiveFolderId(targetId)
      showToast(
        language === 'zh-CN'
          ? `已挂载本地目录「${res.name}」（${ids.length} 个媒体，实时双向监听已开启）`
          : `Mounted watch folder "${res.name}" (${ids.length} media, live watch active)`,
        3000
      )
    } finally {
      setDiskSyncBusy(false)
    }
  }, [importFiles, language, mutateProject, showToast])

  const handleSyncDiskFolders = useCallback(async () => {
    const api = window.directCut
    if (!api?.syncDiskFolders) return
    const entries = (projectRef.current.folders ?? [])
      .filter((f): f is MediaFolder & { diskPath: string } => Boolean(f.diskPath))
      .map((f) => ({ id: f.id, name: f.name, diskPath: f.diskPath }))
    if (entries.length === 0) return
    setDiskSyncBusy(true)
    try {
      const results = await api.syncDiskFolders(entries)
      await applyDiskFolderScanResults(results, false)
    } finally {
      setDiskSyncBusy(false)
    }
  }, [applyDiskFolderScanResults])

  // Keep OS FSWatchers synchronized with the active project's mounted diskPath folders (100% teardown on switch/unmount)
  const watchedFoldersSignature = useMemo(
    () =>
      (project.folders ?? [])
        .filter((f) => Boolean(f.diskPath))
        .map((f) => `${f.id}|${f.name}|${f.diskPath}`)
        .sort()
        .join(';;'),
    [project.folders]
  )
  useEffect(() => {
    const api = window.directCut
    if (!api?.watchFolders) return
    const entries = (projectRef.current.folders ?? [])
      .filter((f): f is MediaFolder & { diskPath: string } => Boolean(f.diskPath))
      .map((f) => ({ id: f.id, name: f.name, diskPath: f.diskPath }))
    void api.watchFolders(entries)
  }, [watchedFoldersSignature, activeTabId])

  useEffect(() => {
    return () => {
      void window.directCut?.unwatchFolders?.()
    }
  }, [])

  useEffect(() => {
    const off = window.directCut?.onDiskFolderChanged?.((ev) => {
      void applyDiskFolderScanResults([ev], true)
    })
    return () => off?.()
  }, [applyDiskFolderScanResults])

  // Startup CLI arguments (--open <room|media>, --seek <sec>, --scrub-test) & OS double-click media launch
  const handleStartupActionPayload = useCallback(
    async (payload: StartupActionPayload) => {
      if (!payload) return

      // If `--open <file.room>` is being loaded asynchronously by `useProjectTabs`, wait for that tab to finish loading
      // before running `--seek` or `--scrub-test` so we never seek/exit against an empty placeholder project.
      if (Array.isArray(payload.pendingRoomPaths) && payload.pendingRoomPaths.length > 0) {
        const normPath = (p: string): string => {
          const n = (p || '').replace(/\\/g, '/')
          return isWindowsPlatform ? n.toLowerCase() : n
        }
        const targetRoom = normPath(payload.pendingRoomPaths[payload.pendingRoomPaths.length - 1])
        const deadline = Date.now() + 3500
        while (Date.now() < deadline) {
          if (projectPathRef.current && normPath(projectPathRef.current) === targetRoom) {
            break
          }
          await new Promise<void>((r) => window.setTimeout(r, 50))
        }
        // Allow one frame for project:sync to land in the C++ native engine
        await new Promise<void>((r) => window.setTimeout(r, 100))
      }

      if (Array.isArray(payload.mediaFiles) && payload.mediaFiles.length > 0) {
        const cur = projectRef.current
        if (cur.assets.length > 0 || cur.clips.length > 0) {
          createNewTab()
          await new Promise<void>((r) => window.setTimeout(r, 40))
        }
        const imported = await importFiles(payload.mediaFiles)
        if (imported.length > 0) {
          appendAssetsToTimeline(imported)
          showToast(
            language === 'zh-CN'
              ? `已自动导入 ${imported.length} 个媒体至时间轴`
              : `Auto-imported ${imported.length} media file(s) to timeline`,
            2600
          )
        }
      }

      if (typeof payload.seekSec === 'number' && Number.isFinite(payload.seekSec) && payload.seekSec >= 0) {
        await new Promise<void>((r) => window.setTimeout(r, 60))
        seekTo(payload.seekSec)
      }

      if (payload.scrubTest && window.directCut?.reportScrubTest) {
        await new Promise<void>((r) => window.setTimeout(r, 120))
        const dur = Math.max(1, projectDuration(projectRef.current))
        const steps = 8
        let framesRendered = 0
        let preloadHits = 0
        const t0 = performance.now()
        try {
          for (let i = 0; i < steps; i++) {
            const t = (dur * i) / Math.max(1, steps - 1)
            const frame = await window.directCut.renderFrame(t, 640, 360)
            if (frame) {
              framesRendered += 1
              if (frame.preloadHit) preloadHits += 1
              const canvas = previewCanvasRef.current
              if (canvas) {
                if (!webglPresenterRef.current) webglPresenterRef.current = new WebGL2PreviewPresenter()
                webglPresenterRef.current.present(canvas, frame.rgba, frame.width, frame.height)
              }
            }
          }
          const elapsed = Math.max(1, performance.now() - t0)
          await window.directCut.reportScrubTest({
            ok: framesRendered > 0,
            backend: webglPresenterRef.current?.getBackend() ?? '2d',
            framesRendered,
            avgFrameMs: Number((elapsed / Math.max(1, framesRendered)).toFixed(2)),
            preloadHits,
            durationSec: Number(dur.toFixed(3))
          })
        } catch (err) {
          await window.directCut.reportScrubTest({
            ok: false,
            backend: webglPresenterRef.current?.getBackend() ?? '2d',
            framesRendered,
            avgFrameMs: 0,
            preloadHits,
            durationSec: Number(dur.toFixed(3)),
            error: err instanceof Error ? err.message : String(err)
          })
        }
      }
    },
    [appendAssetsToTimeline, createNewTab, importFiles, language, projectPathRef, seekTo, showToast]
  )

  const startupActionsConsumedRef = useRef(false)
  useEffect(() => {
    const off = window.directCut?.onStartupAction?.((payload) => {
      void handleStartupActionPayload(payload)
    })
    if (!startupActionsConsumedRef.current) {
      startupActionsConsumedRef.current = true
      void window.directCut?.consumeStartupActions?.().then((payload) => {
        if (payload && (payload.mediaFiles.length > 0 || payload.seekSec !== null || payload.scrubTest)) {
          void handleStartupActionPayload(payload)
        }
      })
    }
    return () => off?.()
  }, [handleStartupActionPayload])

  // Confirm before deleting media assets currently referenced by timeline clips
  const requestDeleteMediaAssets = useCallback(
    (assetIds: string[]) => {
      const idSet = new Set(assetIds)
      if (idSet.size === 0) return
      const p = projectRef.current
      const clipCount = p.clips.filter((c) => c.assetID && idSet.has(c.assetID)).length
      if (clipCount > 0) {
        const assetNames = p.assets.filter((a) => idSet.has(a.id)).map((a) => a.name)
        setPendingDeleteMedia({ assetIds: Array.from(idSet), assetNames, clipCount })
        return
      }
      handleDeleteMediaAssets(assetIds)
    },
    [handleDeleteMediaAssets]
  )

  // Import files & directories recursively; automatically groups dropped folders into MediaFolders
  const importPathsWithFolders = useCallback(
    async (rawPaths: string[]): Promise<MediaAsset[]> => {
      if (rawPaths.length === 0) return []
      const scanned = await window.directCut?.scanMediaPaths?.(rawPaths)
      const filesToImport = scanned ? scanned.files : rawPaths
      if (filesToImport.length === 0) return []
      const imported = await importFiles(filesToImport)
      if (scanned && scanned.folderGroups.length > 0 && imported && imported.length > 0) {
        const pathToId = new Map<string, string>()
        for (const a of imported) {
          pathToId.set(a.path.replace(/\\/g, '/').toLowerCase(), a.id)
        }
        mutateProject((prev) => {
          const nextFolders = [...(prev.folders ?? [])]
          let changed = false
          for (const grp of scanned.folderGroups) {
            const matchedIds = grp.files
              .map((fp) => pathToId.get(fp.replace(/\\/g, '/').toLowerCase()))
              .filter((id): id is string => Boolean(id))
            if (matchedIds.length === 0) continue
            const existingIdx = nextFolders.findIndex((f) => f.name.toLowerCase() === grp.name.toLowerCase())
            if (existingIdx >= 0) {
              const curIds = normalizeFolderAssetIds(nextFolders[existingIdx])
              const merged = Array.from(new Set([...curIds, ...matchedIds]))
              nextFolders[existingIdx] = { ...nextFolders[existingIdx], assetIDs: merged }
            } else {
              nextFolders.push({ id: makeUuid(), name: grp.name, assetIDs: matchedIds })
            }
            changed = true
          }
          return changed ? { ...prev, folders: nextFolders } : prev
        })
      }
      return imported ?? []
    },
    [importFiles, mutateProject]
  )

  const handleDropExternalFilesAt = useCallback(
    async (paths: string[], startSec: number, trackId?: string) => {
      const cubePath = paths.find((p) => /\.cube$/i.test(p))
      const mediaCandidates = paths.filter((p) => !/\.cube$/i.test(p))
      if (cubePath && mediaCandidates.length === 0) {
        handleDropCubeOnClip(selectedClipIdRef.current, cubePath)
        return
      }
      const imported = await importPathsWithFolders(mediaCandidates)
      if (!imported || imported.length === 0) return
      // Allow React state ref to settle with new assets before dropping onto timeline
      window.setTimeout(() => {
        handleDropAssetsAt(
          imported.map((a) => a.id),
          startSec,
          trackId
        )
      }, 20)
    },
    [importPathsWithFolders, handleDropAssetsAt, handleDropCubeOnClip]
  )

  const handleDropToTrackHeader = useCallback(
    (trackId: string, _kind: 'video' | 'audio', dt: DataTransfer) => {
      // Find end of existing clips on that track, or place at playhead
      const existingOnTrack = projectRef.current.clips.filter((c) => c.trackID === trackId)
      const trackEnd = existingOnTrack.reduce((m, c) => Math.max(m, c.start + c.duration), 0)
      const dropStart = existingOnTrack.length > 0 ? trackEnd : playheadRef.current

      const genKind = dt.getData('application/x-directcut-generator')
      if (genKind === 'text' || genKind === 'solid') {
        handleDropGeneratorAt(genKind, dropStart, trackId)
        return
      }
      const multiRaw = dt.getData('application/x-directcut-assets')
      if (multiRaw) {
        try {
          const ids = JSON.parse(multiRaw) as string[]
          if (Array.isArray(ids) && ids.length > 0) {
            handleDropAssetsAt(ids, dropStart, trackId)
            return
          }
        } catch {
          // ignore
        }
      }
      const assetId = dt.getData('application/x-directcut-asset') || draggingAssetRef.current?.id
      if (assetId) {
        handleDropAssetAt(assetId, dropStart, trackId)
        return
      }
      const files = Array.from(dt.files)
      const paths = files.map((f) => window.directCut?.getPathForFile(f)).filter(Boolean)
      if (paths.length > 0) {
        void handleDropExternalFilesAt(paths, dropStart, trackId)
      }
    },
    [handleDropAssetAt, handleDropAssetsAt, handleDropExternalFilesAt, handleDropGeneratorAt]
  )

  const {
    contextMenu,
    closeContextMenu,
    openClipContextMenu,
    openTrackGapContextMenu,
    openMediaContextMenu,
    openFolderContextMenu
  } = useContextMenus({
    language,
    projectRef,
    playheadRef,
    selectedClipIdsRef,
    copiedAttrsRef,
    copiedGradeRef,
    clipClipboardRef,
    silenceCutBusy,
    mutateProject,
    handleDuplicateClips,
    handleCopyClips,
    handleCutClips,
    handlePasteClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleCopyColorGrade,
    handlePasteColorGrade,
    handleEvenOutAudioLevels,
    handleRemoveSilences,
    handleToggleMuteClips,
    handleDeleteClips,
    handleDeleteGapAt,
    handleCloseTrackGaps,
    handleAddTrack,
    appendAssetToTimeline,
    appendAssetsToTimeline,
    handleDeleteMediaAssets: requestDeleteMediaAssets,
    handleMatchSequenceToAsset,
    onReloadAssetFromDisk: reloadAssetFromDisk,
    onRevealAssetInMedia: handleRevealAssetInMedia,
    handleMoveAssetToFolder,
    handleToggleHideAsset,
    handleDeleteFolder,
    setFolderDraftMode,
    setFolderDraftName,
    selectSingleClip,
    showToast
  })

  const toggleAudioScrubbing = useCallback(() => {
    setAudioScrubOn((prev) => {
      const next = !prev
      audioScrubOnRef.current = next
      showToast(
        language === 'zh-CN'
          ? next
            ? '音频擦洗：已开启'
            : '音频擦洗：已关闭'
          : next
            ? 'Audio Scrubbing: On'
            : 'Audio Scrubbing: Off',
        1500
      )
      return next
    })
  }, [language, showToast])

  const openSettingsAtTab = useCallback((tab: SettingsTabId = 'general') => {
    setSettingsInitialTab(tab)
    setShowSettings(true)
  }, [])

  // Subscribe to native macOS / Windows / Linux application menu actions
  const menuActionRef = useRef<(action: string, payload?: unknown) => void>(() => {})
  menuActionRef.current = (action: string, payload?: unknown) => {
    const activeEl = document.activeElement as HTMLElement | null
    const inTextInput = Boolean(
      activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable)
    )
    switch (action) {
      case 'newTab':
        createNewTab()
        break
      case 'openProject':
        void handleOpenRoom()
        break
      case 'openRecent':
        if (typeof payload === 'string' && payload) void openExternalRoomFile(payload, false)
        break
      case 'saveProject':
        void handleSaveRoom(false)
        break
      case 'saveProjectAs':
        void handleSaveRoom(true)
        break
      case 'importMedia':
        void window.directCut?.openImportDialog().then(importFiles)
        break
      case 'openExport':
        setShowExport(true)
        break
      case 'settings':
        openSettingsAtTab('general')
        break
      case 'checkUpdates':
        openSettingsAtTab('updates')
        void window.directCut?.checkForUpdates?.()
        break
      case 'undo':
        if (!inTextInput) doUndo()
        break
      case 'redo':
        if (!inTextInput) doRedo()
        break
      case 'cutClips':
        if (!inTextInput) handleCutClips()
        break
      case 'copyClips':
        if (!inTextInput) handleCopyClips()
        break
      case 'pasteClips':
        if (!inTextInput) handlePasteClips()
        break
      case 'duplicateClips':
        if (!inTextInput) handleDuplicateClips()
        break
      case 'deleteClips':
        if (!inTextInput && selectedClipIdsRef.current.size > 0) handleDeleteClips(selectedClipIdsRef.current, false)
        break
      case 'rippleDeleteClips':
        if (!inTextInput && selectedClipIdsRef.current.size > 0) handleDeleteClips(selectedClipIdsRef.current, true)
        break
      case 'split':
        handleTimelineSplit()
        break
      case 'rippleTrimHead':
        handleRippleTrim('head')
        break
      case 'rippleTrimTail':
        handleRippleTrim('tail')
        break
      case 'addTitle':
        handleAddTitle()
        break
      case 'addSolid':
        handleAddSolid()
        break
      case 'closeGaps':
        handleCloseGaps()
        break
      case 'zoomIn':
        setTimelinePps((p) => Math.min(600, Math.round(p * 1.25)))
        break
      case 'zoomOut':
        setTimelinePps((p) => Math.max(12, Math.round(p / 1.25)))
        break
      case 'zoomFit':
        setFitSignal((v) => v + 1)
        break
      case 'toggleFullscreen':
        toggleFullscreenViewer()
        break
      case 'toggleGuides':
        setShowGuides((v) => !v)
        break
      case 'toggleAudioScrub':
        toggleAudioScrubbing()
        break
      case 'shortcuts':
        setShowShortcuts(true)
        break
      default:
        break
    }
  }

  useEffect(() => {
    const off = window.directCut?.onMenuAction?.(({ action, payload }) => {
      menuActionRef.current(action, payload)
    })
    return () => off?.()
  }, [])

  useEditorShortcuts({
    projectRef,
    playheadRef,
    selectedClipIdRef,
    selectedClipIdsRef,
    fullscreenViewerRef,
    togglePlayback,
    toggleLoop,
    stepShuttle,
    stopPlayback,
    seekTo,
    jumpToAdjacentEdit,
    doUndo,
    doRedo,
    handleSaveRoom,
    handleOpenRoom,
    importFiles,
    createNewTab,
    closeActiveTab: () => requestCloseTab(activeTabId),
    cycleTab,
    handleCopyClips,
    handleCutClips,
    handlePasteClips,
    handleDuplicateClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleCopyGrade: handleCopyColorGrade,
    handlePasteGrade: handlePasteColorGrade,
    handleAddDissolve: handleAddDissolveToSelected,
    handleDetachAudio: handleDetachAudioSelected,
    handleFreezeFrame: handleFreezeFrameSelected,
    handleReverse: handleReverseSelected,
    handleAddText: handleAddTitle,
    handleToggleMuteClips,
    handleDeleteClips,
    handleRippleTrim,
    onRevealSelectedInMedia: handleRevealSelectedInMedia,
    mutateProject,
    onToggleFullscreen: toggleFullscreenViewer,
    onExitFullscreen: () => applyFullscreenViewer(false),
    onToggleAudioScrubbing: toggleAudioScrubbing,
    onOpenExport: () => setShowExport(true),
    onToggleMagicBar: () => setShowMagicBar((v) => !v),
    onToggleSettings: () => {
      setSettingsInitialTab('general')
      setShowSettings((v) => !v)
    },
    onToggleShortcuts: () => setShowShortcuts((v) => !v),
    onZoomIn: () => setTimelinePps((p) => Math.min(600, Math.round(p * 1.25))),
    onZoomOut: () => setTimelinePps((p) => Math.max(12, Math.round(p / 1.25))),
    onZoomFit: () => setFitSignal((v) => v + 1),
    onSetTool: setTool,
    onToggleSnap: () => setSnapOn((v) => !v),
    onToggleSticky: () => setStickyOn((v) => !v),
    onToggleSkim: () => setSkimOn((v) => !v),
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
        if (activeDiskDir) {
          const normAssetDir = a.path.replace(/\\/g, '/')
          const prefix = activeDiskDir.replace(/\/+$/, '') + '/'
          if (!normAssetDir.toLowerCase().startsWith(prefix.toLowerCase())) return false
        }
        if (mediaFilter !== 'all' && a.kind !== mediaFilter) return false
        const q = searchQuery.trim().toLowerCase()
        if (!q) return true
        if (a.name.toLowerCase().includes(q.replace(/"/g, ''))) return true
        if (aiSearchIds && aiSearchIds.has(a.id)) return true
        return false
      }),
    [project.assets, hiddenSet, showHiddenMedia, activeFolderAssetSet, activeDiskDir, mediaFilter, searchQuery, aiSearchIds]
  )

  const grade = selectedClip?.grade ?? defaultColorGrade()
  const orderedTrackLabels = useMemo(
    () => [
      ...project.videoTracks.map((t, i) => ({ track: t, label: `V${i + 1}`, index: i })).reverse(),
      ...project.audioTracks.map((t, i) => ({ track: t, label: `A${i + 1}`, index: i }))
    ],
    [project.videoTracks, project.audioTracks]
  )
  const previewRenderDims = useMemo(
    () => computePreviewRenderSize(project.width, project.height, viewerCssSize),
    [project.width, project.height, viewerCssSize]
  )
  const showCaptionRow = Boolean(project.captions && !project.captions.hidden)

  useEffect(() => {
    timelineAutoScrolledRef.current = false
  }, [activeTabId])

  useEffect(() => {
    const el = timelineBodyRef.current
    if (!el || timelineAutoScrolledRef.current) return
    if (project.videoTracks.length < 4 && project.audioTracks.length < 3) return
    const raf = requestAnimationFrame(() => {
      if (!timelineBodyRef.current || timelineAutoScrolledRef.current) return
      const targetTrackId = pickActiveVisualTrackIdAtTime(project, playheadRef.current)
      const nextTop = computeFollowTrackScrollTop(
        targetTrackId,
        project,
        timelineRowHeight,
        el.scrollTop,
        el.clientHeight
      )
      if (nextTop !== null) {
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
        el.scrollTop = Math.min(maxScroll, nextTop)
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [activeTabId, project, timelineRowHeight])

  // 当时间轴新增/加载视频片段时（媒体库导入添加、拖放、打开工程/案例、MCP 编排落盘），自动将时间轴定位到视频处
  useEffect(() => {
    if (isLiveDraggingRef.current || activeShowPlan !== null) return
    const prevIds = prevClipIdsRef.current
    const addedClips = project.clips.filter((c) => !prevIds.has(c.id))
    prevClipIdsRef.current = new Set(project.clips.map((c) => c.id))
    if (addedClips.length === 0) return

    const isWholeProjectLoad = addedClips.length === project.clips.length && addedClips.length > 1
    let focusTime = playheadRef.current
    let focusTrackId: string | null = null

    if (isWholeProjectLoad) {
      const trackAtPlayhead = pickActiveVisualTrackIdAtTime(project, playheadRef.current)
      const visualAtPlayhead = project.clips.find(
        (c) =>
          (c.kind === 'video' || c.kind === 'image') &&
          c.start <= playheadRef.current + 1e-4 &&
          c.start + c.duration >= playheadRef.current - 1e-4
      )
      const firstVisual = [...project.clips]
        .filter((c) => c.kind === 'video' || c.kind === 'image')
        .sort((a, b) => a.start - b.start)[0]
      if (visualAtPlayhead) {
        focusTime = playheadRef.current
        focusTrackId = visualAtPlayhead.trackID
      } else if (firstVisual) {
        focusTime = firstVisual.start
        focusTrackId = firstVisual.trackID
      } else {
        focusTrackId = trackAtPlayhead
      }
    } else {
      const sortedVisual = [...addedClips]
        .filter((c) => c.kind === 'video' || c.kind === 'image')
        .sort((a, b) => a.start - b.start)
      const target = sortedVisual[0] ?? [...addedClips].sort((a, b) => a.start - b.start)[0]
      if (target) {
        focusTime = target.start
        focusTrackId = target.trackID
      }
    }

    const raf = requestAnimationFrame(() => {
      revealTimelineTarget({
        timeSec: focusTime,
        trackID: focusTrackId,
        mode: 'center',
        forceVertical: true,
        projectOverride: project
      })
    })
    return () => cancelAnimationFrame(raf)
  }, [activeShowPlan, activeTabId, project, revealTimelineTarget])

  // Load word-level transcript JSONs for C1 dynamic caption flow when caption track is active or refreshed
  const assetPathsKey = useMemo(
    () => project.assets.filter((a) => a.kind === 'video' || a.kind === 'audio').map((a) => a.path).join('\n'),
    [project.assets]
  )
  const captionOverridesCount = project.captions?.overrides?.length ?? 0
  useEffect(() => {
    if (!showCaptionRow || !assetPathsKey || !window.directCut?.readTranscripts) return
    let cancelled = false
    const paths = assetPathsKey.split('\n').filter(Boolean)
    void window.directCut.readTranscripts(paths, projectPath || undefined).then((map) => {
      if (!cancelled && map && typeof map === 'object') {
        setTranscriptsByPath(map)
      }
    })
    return () => {
      cancelled = true
    }
  }, [showCaptionRow, assetPathsKey, projectPath, transcriptRefreshSeq, captionOverridesCount])

  // Repaint preview canvas immediately whenever DOM canvas resolution or fullscreen state changes
  // (HTMLCanvasElement clears its bitmap whenever width/height attributes mutate).
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      void paintPreviewAt(playheadRef.current)
    })
    return () => cancelAnimationFrame(raf)
  }, [previewRenderDims.w, previewRenderDims.h, fullscreenViewer, paintPreviewAt])
  const totalDurationFormatted = useMemo(
    () => formatTimecode(totalDur, project.fps, timeStyle),
    [totalDur, project.fps, timeStyle]
  )

  const handleOpenImport = useCallback(() => {
    void window.directCut?.openImportDialog().then(importFiles)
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

  useEffect(() => {
    if (!pendingDeleteMedia) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        setPendingDeleteMedia(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pendingDeleteMedia])

  const captionsVisibleOnCanvas = Boolean(project.captions && !project.captions.hidden && (project.captions.overrides?.length ?? 0) > 0)
  const needsReactivePlayhead = showGalleryModal || showMulticamModal || captionsVisibleOnCanvas

  useEffect(() => {
    if (!needsReactivePlayhead) return
    let last = playheadRef.current
    setUiPlayhead(last)
    const timer = window.setInterval(() => {
      const cur = playheadRef.current
      if (Math.abs(cur - last) > 0.015) {
        last = cur
        setUiPlayhead(cur)
      }
    }, 120)
    return () => window.clearInterval(timer)
  }, [needsReactivePlayhead])

  const activeCanvasCaption: ActiveCanvasCaption | null = useMemo(() => {
    const cap = project.captions
    if (!cap || cap.hidden || !cap.overrides || cap.overrides.length === 0) return null
    const sorted = [...cap.overrides].sort((a, b) => a.time - b.time)
    for (let i = 0; i < sorted.length; i++) {
      const ov = sorted[i]
      const next = sorted[i + 1]
      const end = ov.time + Math.min(3.0, next ? Math.max(0.25, next.time - ov.time - 0.05) : 2.4)
      if (uiPlayhead >= ov.time - 0.05 && uiPlayhead <= end + 0.05) {
        return { time: ov.time, text: ov.text, preset: cap.style.preset, y: cap.style.y }
      }
    }
    return null
  }, [project.captions, uiPlayhead])

  const handleQuickUpdateCaptionText = useCallback(
    (timeSec: number, nextText: string, commit = false): void => {
      liveProject((prev) => {
        if (!prev.captions) return prev
        const nextOverrides = (prev.captions.overrides ?? []).map((ov) =>
          Math.abs(ov.time - timeSec) < 0.05 ? { ...ov, text: nextText } : ov
        )
        return {
          ...prev,
          captions: { ...prev.captions, overrides: nextOverrides }
        }
      })
      if (commit) handleCommitInspectorEdit()
    },
    [handleCommitInspectorEdit, liveProject]
  )

  const handleQuickSelectCaptionPreset = useCallback(
    (presetId: string): void => {
      const preset = CAPTION_STYLE_PRESETS.find((p) => p.id === presetId)
      if (!preset) return
      mutateProject((prev) => {
        if (!prev.captions) return prev
        return {
          ...prev,
          captions: {
            ...prev.captions,
            style: {
              ...prev.captions.style,
              preset: preset.id,
              size: preset.size,
              y: preset.y,
              highlight: preset.highlight,
              textColor: { ...preset.textColor },
              highlightColor: { ...preset.highlightColor },
              outline: preset.outline,
              outlineWidth: preset.outlineWidth,
              outlineColor: { ...preset.outlineColor },
              ...(preset.pillBg
                ? { pillBg: true, pillColor: { ...preset.pillColor }, pillRadius: preset.pillRadius }
                : { pillBg: undefined, pillColor: undefined, pillRadius: undefined }),
              motion: preset.motion === 'none' ? undefined : preset.motion,
              anchor: preset.anchor
            }
          }
        }
      })
      showToast(
        language === 'zh-CN' ? `已切换字幕模板：${preset.nameZh}` : `Caption preset: ${preset.nameEn}`,
        1800
      )
    },
    [language, mutateProject, showToast]
  )

  const refreshSafeZones = useCallback(async (atTime: number): Promise<void> => {
    if (!window.directCut?.callMcpTool) return
    try {
      const res = await window.directCut.callMcpTool('track_and_safe_zones', {
        action: 'analyze_safe_zones',
        time: atTime
      })
      const rawZones =
        (res?.data?.safe_zones as Array<Record<string, unknown>> | undefined) ??
        (res?.data?.zones as Array<Record<string, unknown>> | undefined) ??
        (res?.data?.rects as Array<Record<string, unknown>> | undefined)
      if (Array.isArray(rawZones) && rawZones.length > 0) {
        const parsed: SafeZoneRect[] = rawZones
          .filter((z) => z && typeof z === 'object')
          .map((z, idx) => ({
            x: Number(z.x ?? 0.1),
            y: Number(z.y ?? 0.75),
            w: Number(z.w ?? z.width ?? 0.8),
            h: Number(z.h ?? z.height ?? 0.15),
            score: typeof z.score === 'number' ? z.score : undefined,
            label: typeof z.label === 'string' ? z.label : `#${idx + 1} SAFE`
          }))
        setSafeZones(parsed)
      }
    } catch {
      // Keep default fallback safe zones cleanly
    }
  }, [])

  const handleToggleSafeZones = useCallback((): void => {
    setShowSafeZones((prev) => {
      const next = !prev
      if (next) void refreshSafeZones(playheadRef.current)
      return next
    })
  }, [refreshSafeZones])

  const applyReturnedRoomJson = useCallback(
    (roomJson: string | undefined, toastMsg?: string): boolean => {
      if (!roomJson) return false
      try {
        const parsed = JSON.parse(roomJson) as { project?: Project }
        const raw = (parsed.project ?? parsed) as Project
        if (raw && Array.isArray(raw.clips)) {
          mutateProject(() => normalizeLoadedProject(raw))
          if (toastMsg) showToast(toastMsg, 2600)
          return true
        }
      } catch {
        // fallback to caller
      }
      return false
    },
    [mutateProject, showToast]
  )

  const handleApplyGalleryFx = useCallback(
    (fxKind: Wave2FxKind): void => {
      const sid = selectedClipIdRef.current
      if (!sid) {
        showToast(language === 'zh-CN' ? '请先选中时间轴视频/图片片段' : 'Select a video or image clip first', 2200)
        return
      }
      const def = FX_PRESET_MAP[fxKind]
      mutateProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== sid || c.kind === 'audio') return c
          return {
            ...c,
            fxStack: [
              ...(c.fxStack ?? []),
              {
                id: makeUuid(),
                kind: fxKind,
                enabled: true,
                intensity: def?.defaultIntensity ?? 0.5,
                ...(def?.defaultParams ? { params: { ...def.defaultParams } } : {})
              }
            ]
          }
        })
      }))
    },
    [language, mutateProject, showToast]
  )

  const handleApplyGalleryTransition = useCallback(
    (kind: Wave2TransitionKind, duration: number): void => {
      const sid = selectedClipIdRef.current
      if (!sid) {
        showToast(language === 'zh-CN' ? '请先选中片段再套用转场' : 'Select a clip first to apply a transition', 2200)
        return
      }
      mutateProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== sid || c.kind === 'audio') return c
          const maxDur = Math.max(0.1, Math.min(3.0, c.duration * 0.45))
          return { ...c, transitionIn: { kind, duration: Math.min(maxDur, Math.max(0.1, duration)) } }
        })
      }))
    },
    [language, mutateProject, showToast]
  )

  const handleApplyGalleryLook = useCallback(
    (lookId: string): void => {
      const sid = selectedClipIdRef.current
      if (!sid) {
        showToast(language === 'zh-CN' ? '请先选中片段再套用胶片 Look' : 'Select a clip first to apply a Look', 2200)
        return
      }
      updateSelectedGrade({ look: lookId, lookIntensity: 1 }, true)
    },
    [language, showToast, updateSelectedGrade]
  )

  const handleApplyGalleryTextAnimation = useCallback(
    (animId: Exclude<TextAnimationId, 'none'>, sampleText: string, secondarySample?: string): void => {
      const def = TEXT_ANIMATION_PRESET_MAP[animId]
      const dur = def?.defaultDuration ?? 0.75
      const sid = selectedClipIdRef.current
      const existingTextClip = sid ? projectRef.current.clips.find((c) => c.id === sid && c.kind === 'text') : undefined

      if (existingTextClip) {
        mutateProject((prev) => ({
          ...prev,
          clips: prev.clips.map((c) => {
            if (c.id !== existingTextClip.id) return c
            return {
              ...c,
              text: {
                ...c.text,
                animation: animId,
                animationDuration: dur,
                ...(def?.accentRgba && !c.text.animationAccent ? { animationAccent: def.accentRgba } : {}),
                ...(animId === 'cross_slide' && !c.text.secondaryText && secondarySample
                  ? { secondaryText: secondarySample }
                  : {})
              }
            }
          })
        }))
        showToast(
          language === 'zh-CN' ? `已套用文字动效：${def?.nameZh ?? animId}` : `Applied text animation: ${def?.nameEn ?? animId}`,
          2200
        )
        return
      }

      const start = Math.max(0, playheadRef.current)
      const clipDuration = 3.0
      const newId = makeUuid()
      const baseStyle = defaultTextStyle(sampleText || 'TITLE')
      mutateProject((prev) =>
        resolveOverlapsInProject(
          {
            ...prev,
            clips: [
              ...prev.clips,
              {
                id: newId,
                trackID: findAvailableVideoTrack(prev, start, clipDuration, true),
                kind: 'text',
                start,
                duration: clipDuration,
                sourceStart: 0,
                speed: 1,
                fadeIn: 0,
                fadeOut: 0.2,
                gainDB: 0,
                color: { r: 0, g: 0, b: 0, a: 0 },
                text: {
                  ...baseStyle,
                  animation: animId,
                  animationDuration: dur,
                  ...(def?.accentRgba ? { animationAccent: def.accentRgba } : {}),
                  ...(animId === 'cross_slide' && secondarySample ? { secondaryText: secondarySample } : {})
                }
              }
            ]
          },
          new Set([newId])
        )
      )
      selectSingleClip(newId)
      showToast(
        language === 'zh-CN' ? `已插入动效标题：${def?.nameZh ?? animId}` : `Inserted animated title: ${def?.nameEn ?? animId}`,
        2200
      )
    },
    [language, mutateProject, selectSingleClip, showToast]
  )

  const handleApplyNamedLayout = useCallback(
    async (layoutId: NamedLayoutId): Promise<void> => {
      const def = NAMED_LAYOUT_PRESETS.find((l) => l.id === layoutId)
      try {
        const res = await window.directCut?.callMcpTool?.('apply_layout_and_reframe', {
          action: 'apply_named_layout',
          layout: layoutId,
          time: playheadRef.current
        })
        if (
          res?.ok &&
          applyReturnedRoomJson(
            res.updatedRoomJson,
            language === 'zh-CN' ? `已套用布局：${def?.nameZh ?? layoutId}` : `Applied layout: ${def?.nameEn ?? layoutId}`
          )
        ) {
          return
        }
      } catch {
        // fall through to deterministic local slot placement
      }
      if (!def) return
      const t = playheadRef.current
      mutateProject((prev) => {
        const activeVisual = prev.clips
          .filter((c) => c.kind !== 'audio' && c.kind !== 'text' && t >= c.start - 0.05 && t <= c.start + c.duration + 0.05)
          .slice(0, def.slots.length)
        if (activeVisual.length === 0) return prev
        const slotByClip = new Map(activeVisual.map((c, idx) => [c.id, def.slots[idx]]))
        return {
          ...prev,
          clips: prev.clips.map((c) => {
            const sl = slotByClip.get(c.id)
            if (!sl) return c
            const cx = sl.x + sl.w * 0.5 - 0.5
            const cy = sl.y + sl.h * 0.5 - 0.5
            const sc = Math.max(0.15, Math.min(sl.w, sl.h))
            return {
              ...c,
              transform: {
                ...(c.transform ?? { scale: 1, x: 0, y: 0 }),
                scale: Number(sc.toFixed(3)),
                x: Number(cx.toFixed(4)),
                y: Number(cy.toFixed(4))
              }
            }
          })
        }
      })
      showToast(
        language === 'zh-CN' ? `已套用布局：${def.nameZh}` : `Applied layout: ${def.nameEn}`,
        2400
      )
    },
    [applyReturnedRoomJson, language, mutateProject, showToast]
  )

  const handleAvoidFaceSafeZone = useCallback(async (): Promise<void> => {
    const res = await window.directCut?.callMcpTool?.('track_and_safe_zones', {
      action: 'apply_caption_avoidance',
      time: playheadRef.current
    })
    setShowSafeZones(true)
    void refreshSafeZones(playheadRef.current)
    if (
      res?.ok &&
      applyReturnedRoomJson(
        res.updatedRoomJson,
        language === 'zh-CN' ? '字幕已完成人脸安全区避让落位' : 'Captions positioned inside face-safe zone'
      )
    ) {
      return
    }
    showToast(res?.error || (language === 'zh-CN' ? '已分析当前帧安全区' : 'Analyzed current frame safe zones'), 2400)
  }, [applyReturnedRoomJson, language, refreshSafeZones, showToast])

  const handlePlaceTextInSafeZone = useCallback(async (): Promise<void> => {
    const sid = selectedClipIdRef.current
    if (!sid) return
    const res = await window.directCut?.callMcpTool?.('track_and_safe_zones', {
      action: 'place_in_safe_zone',
      clip_id: sid,
      time: playheadRef.current
    })
    setShowSafeZones(true)
    if (
      res?.ok &&
      applyReturnedRoomJson(
        res.updatedRoomJson,
        language === 'zh-CN' ? '标题已自动落入人脸安全区' : 'Title placed inside face-safe zone'
      )
    ) {
      return
    }
    const targetZone = safeZones[0] ?? { x: 0.1, y: 0.76, w: 0.8, h: 0.16 }
    mutateProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) =>
        c.id === sid && c.kind === 'text'
          ? {
              ...c,
              text: {
                ...c.text,
                x: Number((targetZone.x + targetZone.w * 0.5).toFixed(4)),
                y: Number((targetZone.y + targetZone.h * 0.5).toFixed(4))
              }
            }
          : c
      )
    }))
    showToast(language === 'zh-CN' ? '标题已移至首选安全区' : 'Title moved to top safe zone', 2200)
  }, [applyReturnedRoomJson, language, mutateProject, safeZones, showToast])

  const handleRunAutoReframe = useCallback(async (): Promise<void> => {
    const sid = selectedClipIdRef.current
    if (!sid) return
    const res = await window.directCut?.callMcpTool?.('apply_layout_and_reframe', {
      action: 'auto_reframe',
      clip_id: sid
    })
    if (
      res?.ok &&
      applyReturnedRoomJson(
        res.updatedRoomJson,
        language === 'zh-CN' ? '自动智能构图 (Auto-Reframe) 完成' : 'Auto-Reframe complete'
      )
    ) {
      return
    }
    showToast(res?.error || (language === 'zh-CN' ? 'Auto-Reframe 已检查' : 'Auto-Reframe checked'), 2400)
  }, [applyReturnedRoomJson, language, showToast])

  const handleRunObjectTrack = useCallback(async (): Promise<void> => {
    const sid = selectedClipIdRef.current
    if (!sid) return
    const res = await window.directCut?.callMcpTool?.('track_and_safe_zones', {
      action: 'track_object',
      clip_id: sid,
      time: playheadRef.current
    })
    if (
      res?.ok &&
      applyReturnedRoomJson(
        res.updatedRoomJson,
        language === 'zh-CN' ? 'NCC 目标追踪关键帧已生成' : 'NCC object tracking keyframes generated'
      )
    ) {
      return
    }
    showToast(res?.error || (language === 'zh-CN' ? '目标追踪未检测到足够运动目标' : 'Object tracker finished'), 2400)
  }, [applyReturnedRoomJson, language, showToast])

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        if (draggingAssetRef.current || e.dataTransfer.types.includes('application/x-directcut-asset')) return
        e.preventDefault()
        setDragHover(true)
      }}
      onDragLeave={() => setDragHover(false)}
      onDrop={(e) => {
        if (draggingAssetRef.current || e.dataTransfer.types.includes('application/x-directcut-asset')) {
          draggingAssetRef.current = null
          setDragHover(false)
          return
        }
        e.preventDefault()
        setDragHover(false)
        const files = Array.from(e.dataTransfer.files)
        const paths = files.map((f) => window.directCut?.getPathForFile(f)).filter(Boolean)
        if (paths.length > 0) {
          const roomPaths = paths.filter((p) => /\.(room|dcut|cutplay)$/i.test(p))
          const cubePaths = paths.filter((p) => /\.cube$/i.test(p))
          const mediaPaths = paths.filter((p) => !/\.(room|dcut|cutplay|cube)$/i.test(p))
          for (const rp of roomPaths) void openExternalRoomFile(rp, false)
          if (cubePaths.length > 0) handleDropCubeOnClip(selectedClipIdRef.current, cubePaths[0])
          if (mediaPaths.length > 0) void importPathsWithFolders(mediaPaths)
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
        showTranscriptPanel={showTranscriptPanel}
        showVersionsModal={showVersionsModal}
        showGalleryModal={showGalleryModal}
        showMulticamModal={showMulticamModal}
        magicHistory={project.magicHistory}
        autoEditBusy={autoEditBusy}
        magicStage={magicStage}
        magicWorker={magicWorker}
        magicColor={magicColor}
        magicActivity={magicActivity}
        magicBtnHover={magicBtnHover}
        onMagicBtnHoverChange={setMagicBtnHover}
        onSwitchTab={switchTab}
        onCloseTab={requestCloseTab}
        onCloseOtherTabs={closeOtherTabs}
        onCreateNewTab={() => createNewTab()}
        onOpenRoom={() => void handleOpenRoom()}
        onSaveRoom={() => void handleSaveRoom(false)}
        onCycleTheme={handleCycleTheme}
        onOpenMcpModal={() => setShowMcpModal(true)}
        onOpenHealthModal={() => setShowHealthModal(true)}
        onOpenTranscriptPanel={() => setShowTranscriptPanel((v) => !v)}
        onOpenVersionsModal={() => setShowVersionsModal((v) => !v)}
        onOpenGalleryModal={() => {
          setGalleryInitialTab('fx')
          setShowGalleryModal((v) => !v)
        }}
        onOpenMulticamModal={() => setShowMulticamModal((v) => !v)}
        onRollbackMagicSession={(entry) => {
          if (!entry.beforeRoomJson) return
          try {
            const parsed = JSON.parse(entry.beforeRoomJson) as { project?: Project }
            const raw = (parsed.project ?? parsed) as Project
            if (raw && Array.isArray(raw.clips)) {
              const restored = normalizeLoadedProject(raw)
              mutateProject((prev) => ({
                ...restored,
                magicHistory: prev.magicHistory
              }))
              showToast(
                language === 'zh-CN'
                  ? `已整会话回滚「${entry.prompt.slice(0, 28)}」前的工程状态`
                  : `Rolled back session "${entry.prompt.slice(0, 28)}"`,
                3200
              )
            }
          } catch {
            showToast(language === 'zh-CN' ? '会话快照解析失败' : 'Failed to parse session snapshot', 2600)
          }
        }}
        onToggleMagicBar={() => {
          setMagicNote(null)
          setShowMagicBar((v) => !v)
        }}
        onAbortMagic={handleAbortMagic}
        onAutoEdit={() => void handleAutoEdit()}
        onToggleSettings={() => {
          setSettingsInitialTab('general')
          setShowSettings((v) => !v)
        }}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenExport={() => setShowExport(true)}
        exportJobs={exportJobs}
        onCancelExportJob={(jobId) => {
          void window.directCut?.cancelExportJob?.(jobId)
        }}
        onShowExportInFolder={(filePath) => {
          void window.directCut?.showExportInFolder?.(filePath)
        }}
        onClearFinishedExports={() => {
          void window.directCut?.clearFinishedExports?.().then((next) => {
            if (Array.isArray(next)) setExportJobs(next)
          })
        }}
        hideMagic={hideMagic}
        autoSaveEnabled={autoSaveEnabled}
      />

      {statusToast && (
        <div className="status-toast-pill mono" title={statusToast}>
          {statusToast}
        </div>
      )}

      <div className={`workspace-top${magicEditingLock ? ' magic-editing-lock' : ''}`}>
        <MediaLibraryPane
          language={language}
          libWidth={libWidth}
          dragHover={dragHover}
          totalAssetsCount={project.assets.length}
          allAssets={project.assets}
          filteredAssets={filteredAssets}
          folders={folders}
          hiddenSet={hiddenSet}
          offlinePaths={offlinePaths}
          thumbs={thumbs}
          filmstrips={filmstrips}
          assetBpm={assetBpm}
          aiSearchSnippets={aiSearchSnippets}
          searchQuery={searchQuery}
          mediaFilter={mediaFilter}
          activeFolderId={activeFolderId}
          activeDiskDir={activeDiskDir}
          showHiddenMedia={showHiddenMedia}
          showCases={showCases}
          folderDraftMode={folderDraftMode}
          folderDraftName={folderDraftName}
          revealTarget={revealTarget}
          draggingAssetRef={draggingAssetRef}
          draggingAssetsRef={draggingAssetsRef}
          onSearchQueryChange={setSearchQuery}
          onMediaFilterChange={setMediaFilter}
          onActiveFolderChange={setActiveFolderId}
          onActiveDiskDirChange={setActiveDiskDir}
          onMountWatchFolder={() => void handleMountWatchFolder()}
          onSyncDiskFolders={() => void handleSyncDiskFolders()}
          diskSyncBusy={diskSyncBusy}
          onPruneFolders={handlePruneFolders}
          onToggleShowHidden={() => setShowHiddenMedia((v) => !v)}
          onFolderDraftModeChange={setFolderDraftMode}
          onFolderDraftNameChange={setFolderDraftName}
          onCommitFolderDraft={handleCommitFolderDraft}
          onOpenCases={() => setShowCases(true)}
          onLoadSamples={() => void handleLoadSamples()}
          onOpenImport={handleOpenImport}
          onAppendAsset={appendAssetToTimeline}
          onAppendAssets={appendAssetsToTimeline}
          onEnsureFilmstrip={(asset) => void loadFilmstripForAsset(asset, 8)}
          onHoverSourcePreview={(asset, t) => void paintSourcePreviewFrame(asset, t, 'source')}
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
          showSafeZones={showSafeZones}
          safeZones={safeZones}
          slipPreview={slipPreview}
          activeCaption={activeCanvasCaption}
          overlayEnabled={overlayEnabled}
          isPlaying={isPlaying}
          isLooping={isLooping}
          fullscreenViewer={fullscreenViewer}
          isTimelineEmpty={project.clips.length === 0 && !activeShowPlan && magicStage !== 'editing'}
          sourcePreviewBadge={sourcePreviewBadge}
          shuttleRate={shuttleRate}
          renderBackend={previewBackend}
          preloadHit={lastPreloadHit}
          transportMode={lastTransportMode}
          composeMs={lastComposeMs}
          viewerStageRef={viewerStageRef}
          previewCanvasRef={previewCanvasRef}
          tcDomRef={tcDomRef}
          meterCanvasRef={meterCanvasRef}
          meterDbRef={meterDbRef}
          meterClipRef={meterClipRef}
          onResetMeterClip={resetMeterClip}
          onToggleGuides={() => setShowGuides((v) => !v)}
          onToggleSafeZones={handleToggleSafeZones}
          onPlaceTextInSafeZone={() => void handlePlaceTextInSafeZone()}
          onQuickUpdateCaptionText={handleQuickUpdateCaptionText}
          onQuickSelectCaptionPreset={handleQuickSelectCaptionPreset}
          onAvoidFaceSafeZone={() => void handleAvoidFaceSafeZone()}
          onToggleOverlay={() => setOverlayEnabled((v) => !v)}
          onToggleFullscreen={toggleFullscreenViewer}
          onToggleLoop={toggleLoop}
          onTogglePlayback={() => void togglePlayback()}
          onPrevEdit={() => jumpToAdjacentEdit('prev')}
          onNextEdit={() => jumpToAdjacentEdit('next')}
          onStepFrame={(deltaFrames) => {
            void stopPlayback()
            const dt = deltaFrames / Math.max(1, project.fps || 30)
            seekTo(playheadRef.current + dt)
          }}
          onSeek={(sec) => {
            void stopPlayback()
            seekTo(sec)
          }}
          onOpenImport={handleOpenImport}
          onOpenCases={() => setShowCases(true)}
          onUpdateClipLive={updateSelectedClipLive}
          onCommit={handleCommitInspectorEdit}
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
          onRetimeClips={retimeSelectedClips}
          onMutateProject={mutateProject}
          onLiveProject={liveProject}
          onCommit={handleCommitInspectorEdit}
          onSeek={(t) => seekTo(t)}
          onToast={(msg) => showToast(msg, 2600)}
          onCopyClipAttrs={handleCopyAttributes}
          onPasteClipAttrs={handlePasteAttributes}
          onReverseClip={handleReverseSelected}
          onRevealClipAsset={handleRevealSelectedInMedia}
          showSafeZones={showSafeZones}
          onToggleSafeZones={handleToggleSafeZones}
          onAvoidFaceSafeZone={handleAvoidFaceSafeZone}
          transcriptsByPath={transcriptsByPath}
          onOpenGallery={(tab) => {
            setGalleryInitialTab(tab)
            setShowGalleryModal(true)
          }}
          onApplyNamedLayout={(layoutId) => void handleApplyNamedLayout(layoutId)}
          onRunAutoReframe={() => void handleRunAutoReframe()}
          onRunObjectTrack={() => void handleRunObjectTrack()}
        />
      </div>

      <div
        className={`splitter-h${magicEditingLock ? ' magic-editing-lock' : ''}`}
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

      <section
        className={`timeline-pane${magicEditingLock ? ' magic-editing-lock' : ''}`}
        data-swarm-zone="timeline"
        data-shortcut-surface="timeline"
        style={{ height: timelineHeight }}
      >
        <TimelineToolbar
          language={language}
          tool={tool}
          hasSelection={selectedClipIds.size > 0 || Boolean(selectedClipId)}
          silenceCutBusy={silenceCutBusy}
          timelinePps={timelinePps}
          stripMode={stripMode}
          snapOn={snapOn}
          stickyOn={stickyOn}
          carryOverlays={carryOverlays}
          skimOn={skimOn}
          audioScrubOn={audioScrubOn}
          showSafeZones={showSafeZones}
          inPoint={project.inPoint}
          outPoint={project.outPoint}
          totalDuration={totalDur}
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
          onToggleCarryOverlays={() => setCarryOverlays((v) => !v)}
          onToggleSkim={() => setSkimOn((v) => !v)}
          onToggleAudioScrub={toggleAudioScrubbing}
          onToggleSafeZones={handleToggleSafeZones}
          onSeekTo={(sec) => seekTo(sec)}
          onClearInOut={() => {
            mutateProject((prev) => ({ ...prev, inPoint: undefined, outPoint: undefined }))
            showToast(ex.scInOutClear, 1600)
          }}
        />

        <div
          ref={timelineBodyRef}
          className="timeline-body"
          onWheel={() => {
            timelineAutoScrolledRef.current = true
          }}
        >
          <TrackHeaders
            language={language}
            orderedTrackLabels={orderedTrackLabels}
            clips={project.clips}
            rowHeight={timelineRowHeight}
            showCaptionRow={showCaptionRow}
            onOpenCaptionInspector={() => setShowInspectorCaptions(true)}
            onToggleCaptionHidden={() =>
              mutateProject((prev) =>
                prev.captions ? { ...prev, captions: { ...prev.captions, hidden: !prev.captions.hidden } } : prev
              )
            }
            onMutateProject={mutateProject}
            onLiveProject={liveProject}
            onCommitLive={commitLive}
            onDeleteTrack={handleDeleteTrack}
            onDropToTrackHeader={handleDropToTrackHeader}
          />

          <TimelineCanvas
            ref={timelineRef}
            language={language}
            project={project}
            thumbs={thumbs}
            filmstrips={filmstrips}
            gradedFilmstrips={gradedFilmstrips}
            waveforms={waveforms}
            selectedClipId={selectedClipId}
            selectedClipIds={selectedClipIds}
            tool={tool}
            stripMode={stripMode}
            snapOn={snapOn}
            stickyOn={stickyOn}
            carryOverlays={carryOverlays}
            skimOn={skimOn}
            audioScrubOn={audioScrubOn}
            isPlaying={isPlaying}
            themeKey={resolvedTheme}
            pps={timelinePps}
            rowHeight={timelineRowHeight}
            scrollX={timelineScrollX}
            transcriptsByPath={transcriptsByPath}
            onScrollXChange={setTimelineScrollX}
            onViewportWidthChange={setTimelineViewportW}
            onPpsChange={setTimelinePps}
            fitSignal={fitSignal}
            draggingAssetRef={draggingAssetRef}
            draggingAssetsRef={draggingAssetsRef}
            playheadRef={playheadRef}
            magicMarksRef={magicMarksRef}
            onSeek={(t, scrubAudio) => seekTo(t, Boolean(scrubAudio))}
            onSelectionChange={updateSelection}
            onSplitAt={(t, clipId) =>
              mutateProject((prev) => splitProjectAt(prev, t, clipId ? new Set([clipId]) : undefined))
            }
            onMoveOrTrimClip={handleTimelineMoveOrTrim}
            onTrimClips={handleTimelineTrimClips}
            onMoveClips={handleTimelineMoveClips}
            onFadeClip={handleTimelineFadeClip}
            onSetClipGainLive={handleSetClipGainLive}
            onSetClipTransitionDurationLive={handleSetClipTransitionDurationLive}
            onAltCloneMove={handleAltCloneMove}
            onMutateProject={mutateProject}
            onLiveProject={liveProject}
            onDropAssetAt={handleDropAssetAt}
            onDropAssetsAt={handleDropAssetsAt}
            onDropGeneratorAt={handleDropGeneratorAt}
            onDropCubeOnClip={handleDropCubeOnClip}
            onDropExternalFilesAt={(paths, startSec, trackId) => void handleDropExternalFilesAt(paths, startSec, trackId)}
            onOpenExternalRoomFile={(path) => void openExternalRoomFile(path, false)}
            onSkimPreview={handleSkimPreview}
            onTrimSourcePreview={(asset, srcSec, label) => void paintSourcePreviewFrame(asset, srcSec, 'trim', label)}
            onSlipPreviewChange={setSlipPreview}
            onCommitEdit={handleCommitTimelineEdit}
            onClipContextMenu={openClipContextMenu}
            onTrackGapContextMenu={openTrackGapContextMenu}
          />

          <RowScaleBar
            rowHeight={timelineRowHeight}
            title={wb.rowHeightHint}
            onChange={setTimelineRowHeight}
          />
        </div>

        <ZoomScrollBar
          totalDuration={totalDur}
          pps={timelinePps}
          scrollX={timelineScrollX}
          viewportWidth={timelineViewportW}
          onPpsChange={setTimelinePps}
          onScrollXChange={setTimelineScrollX}
        />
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
        {showShortcuts && (
          <ShortcutsModal
            language={language}
            onClose={() => setShowShortcuts(false)}
            onToast={showToast}
          />
        )}

        {showSettings && (
          <SettingsModal
            language={language}
            theme={theme}
            resolvedTheme={resolvedTheme}
            initialTab={settingsInitialTab}
            onActiveTabChange={setSettingsInitialTab}
            timeStyle={timeStyle}
            autoSaveEnabled={autoSaveEnabled}
            hideMagic={hideMagic}
            swarmEnabled={swarmEnabled}
            mcpPort={mcpStatus?.port || 47920}
            mcpToolCount={mcpStatus?.toolCount ?? 82}
            onChangeLanguage={(lang) => handleChangeLanguage(lang, false)}
            onChangeTheme={handleChangeTheme}
            onChangeTimeStyle={handleChangeTimeStyle}
            onToggleAutoSave={handleToggleAutoSave}
            onToggleHideMagic={handleToggleHideMagic}
            onToggleSwarm={(next) => {
              setSwarmEnabled(next)
              void window.directCut?.setMagicConfig?.({ swarmEnabled: next })
            }}
            onOpenMcp={() => setShowMcpModal(true)}
            onOpenShortcuts={() => setShowShortcuts(true)}
            onToast={showToast}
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
            initialTimeSec={playheadRef.current}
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
            onAutoEdit={() => void handleAutoEdit()}
            onRecordHistory={recordMagicHistory}
            onToast={(msg) => showToast(msg, 3200)}
            onMagicStageChange={handleMagicStageEvent}
            onStartShowPlan={(plan) => triggerShowPlan(plan)}
            onMagicNote={(note) => scheduleMagicNote(note, 350)}
            onApplyPartialProject={(roomJson) => {
              try {
                const parsed = JSON.parse(roomJson) as { project?: Project }
                const raw = (parsed.project ?? parsed) as Project
                if (raw && Array.isArray(raw.clips)) {
                  mutateProject(() => normalizeLoadedProject(raw))
                }
              } catch {
                // ignore malformed partial project
              }
            }}
          />
        )}

        {showTranscriptPanel && (
          <TranscriptEditorPanel
            open={showTranscriptPanel}
            language={language}
            project={project}
            playhead={playheadRef.current}
            onSeek={(t) => seekTo(t)}
            onApplyRoomJson={(roomJson, toastMsg) => {
              try {
                const parsed = JSON.parse(roomJson) as { project?: Project }
                const raw = (parsed.project ?? parsed) as Project
                if (raw && Array.isArray(raw.clips)) {
                  mutateProject(() => normalizeLoadedProject(raw))
                  if (toastMsg) showToast(toastMsg, 2600)
                }
              } catch {
                showToast(language === 'zh-CN' ? '应用脚本变更失败' : 'Failed to apply transcript edit', 2600)
              }
            }}
            onToast={(msg, ms) => showToast(msg, ms ?? 2600)}
            onClose={() => setShowTranscriptPanel(false)}
          />
        )}

        {showVersionsModal && (
          <VersionHistoryModal
            open={showVersionsModal}
            language={language}
            project={project}
            projectPath={projectPath}
            projectTitle={projectTitle}
            onRestoreRoomJson={(roomJson, label) => {
              try {
                const parsed = JSON.parse(roomJson) as { project?: Project }
                const raw = (parsed.project ?? parsed) as Project
                if (raw && Array.isArray(raw.clips)) {
                  mutateProject(() => normalizeLoadedProject(raw))
                  showToast(label, 3000)
                }
              } catch {
                showToast(language === 'zh-CN' ? '恢复快照失败' : 'Failed to parse snapshot', 2600)
              }
            }}
            onToast={(msg, ms) => showToast(msg, ms ?? 2600)}
            onClose={() => setShowVersionsModal(false)}
          />
        )}

        {showGalleryModal && (
          <VisualGalleryModal
            open={showGalleryModal}
            language={language}
            project={project}
            playhead={uiPlayhead}
            selectedClip={selectedClip}
            initialTab={galleryInitialTab}
            onClose={() => setShowGalleryModal(false)}
            onApplyFx={handleApplyGalleryFx}
            onApplyTransition={handleApplyGalleryTransition}
            onApplyLook={handleApplyGalleryLook}
            onApplyLayout={(layoutId) => void handleApplyNamedLayout(layoutId)}
            onApplyTextAnimation={handleApplyGalleryTextAnimation}
          />
        )}

        {showMulticamModal && (
          <MulticamModal
            open={showMulticamModal}
            language={language}
            project={project}
            playhead={uiPlayhead}
            thumbs={thumbs}
            onClose={() => setShowMulticamModal(false)}
            onApplyProject={(nextProj) => mutateProject(() => normalizeLoadedProject(nextProj))}
            onMutateProject={mutateProject}
            onToast={(msg) => showToast(msg, 2600)}
          />
        )}
      </Suspense>

      {pendingCloseTab && (
        <div
          className="modal-backdrop"
          data-shortcut-surface="modal"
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

      {pendingDeleteMedia && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingDeleteMedia(null)
          }}
        >
          <div
            className="modal-sheet unsaved-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-label={language === 'zh-CN' ? '删除正在使用的素材？' : 'Delete media in use?'}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setPendingDeleteMedia(null)
            }}
          >
            <div className="unsaved-confirm-title">
              {language === 'zh-CN' ? '确认删除正在使用的素材？' : 'Delete media used on timeline?'}
            </div>
            <div className="unsaved-confirm-body">
              {language === 'zh-CN'
                ? `所选素材正在时间轴中被 ${pendingDeleteMedia.clipCount} 个片段使用。删除素材将同时移除这些片段（可撤销）。`
                : `This media is referenced by ${pendingDeleteMedia.clipCount} clip(s) on the timeline. Removing it will also delete those clips (undoable).`}
              <div className="unsaved-confirm-name mono">
                {pendingDeleteMedia.assetNames.slice(0, 3).join(', ')}
                {pendingDeleteMedia.assetNames.length > 3 ? ` (+${pendingDeleteMedia.assetNames.length - 3})` : ''}
              </div>
            </div>
            <div className="unsaved-confirm-actions">
              <button type="button" className="pill-btn" onClick={() => setPendingDeleteMedia(null)}>
                {ex.unsavedCancel}
              </button>
              <button
                type="button"
                autoFocus
                className="pill-btn danger"
                onClick={() => {
                  const ids = pendingDeleteMedia.assetIds
                  setPendingDeleteMedia(null)
                  handleDeleteMediaAssets(ids)
                }}
              >
                {language === 'zh-CN' ? '删除素材及关联片段' : 'Delete Media & Clips'}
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
        onPrepareViewport={({ timeSec, trackId }) => {
          revealTimelineTarget({ timeSec, trackID: trackId, mode: 'center', forceVertical: true })
        }}
        onPreviewFlash={(t) => {
          if (previewFlashBusyRef.current) return
          previewFlashBusyRef.current = true
          void paintPreviewAt(t).finally(() => {
            previewFlashBusyRef.current = false
          })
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
