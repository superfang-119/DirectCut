import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BladeIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  SelectIcon,
  SparkIcon
} from './components/Icons'
import { CaseLibraryModal } from './components/CaseLibraryModal'
import { ColorWheel } from './components/ColorWheel'
import { ContextMenu, type ContextMenuItem } from './components/ContextMenu'
import { ExportModal } from './components/ExportModal'
import { HealthCheckModal } from './components/HealthCheckModal'
import { InspectorCaptions } from './components/InspectorCaptions'
import { InspectorEffects } from './components/InspectorEffects'
import { SolidInspectorSection, TextInspectorSection } from './components/InspectorTextSolid'
import { MagicBar } from './components/MagicBar'
import { MagicNotePopover } from './components/MagicNotePopover'
import { MagicShowOverlay } from './components/MagicShowOverlay'
import { MagicThinkingOverlay } from './components/MagicThinkingOverlay'
import { McpAgentsModal } from './components/McpAgentsModal'
import { SettingsModal } from './components/SettingsModal'
import { ShortcutsModal } from './components/ShortcutsModal'
import { TimelineCanvas } from './components/TimelineCanvas'
import { ViewerOverlay } from './components/ViewerOverlay'
import {
  getCaseLibraryBridge,
  pickLocalizedCaseText,
  type CaseLibraryItem
} from './types/caseLibrary'
import {
  agentColor,
  parseProjectSafe,
  prefersReducedMotion,
  synthesizeShowPlanFromProjects,
  type MagicGhostClip,
  type MagicMarks,
  type MagicNotePayload,
  type MagicShowPlan,
  type MagicStageEvent,
  type MagicStageState,
  type TimelineCanvasHandle
} from './types/magicAnim'
import {
  detectInitialLanguage,
  getTranslations,
  LANGUAGE_STORAGE_KEY,
  normalizeLanguage,
  type AppLanguage
} from './i18n'
import { getExtraTranslations } from './i18nExtra'
import {
  applyClipAttributesToProject,
  Clip,
  closeAllGaps,
  ColorGrade,
  computeScopesFromRgba,
  CopiedClipAttributes,
  defaultColorGrade,
  defaultTextStyle,
  dropAssetOntoTimeline,
  duplicateClipsInProject,
  extractClipAttributes,
  isTrackLocked,
  MagicHistoryEntry,
  makeDefaultProject,
  makeUuid,
  MediaAsset,
  MediaFolder,
  normalizeFolderAssetIds,
  Project,
  projectDuration,
  removeClipsFromProject,
  rippleTrimHead,
  rippleTrimTail,
  ScopeMode,
  splitProjectAt,
  Track,
  VideoScopesData
} from './types/project'
import type { EngineStatus, McpServerStatus } from '../../preload/index.d'

type ThemeMode = 'dark' | 'grey' | 'amber' | 'light' | 'system'
type ResolvedTheme = 'dark' | 'grey' | 'amber' | 'light'
type ShuttleRate = -4 | -2 | -1 | 0 | 1 | 2 | 4

interface ProjectTabMeta {
  id: string
  title: string
  filePath: string
  dirty: boolean
  lastSavedAt: number | null
}

interface TabSnapshot extends ProjectTabMeta {
  project: Project
  undoStack: Project[]
  redoStack: Project[]
  selectedClipId: string | null
  playhead: number
}

interface ActiveContextMenu {
  x: number
  y: number
  items: ContextMenuItem[]
}

const PREVIEW_MAX_EDGE = 854
const PREVIEW_MAX_PIXELS = 854 * 480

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

function formatClock(ts: number): string {
  const d = new Date(ts)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, '0')).join(':')
}

function rgbaToDataUrl(rgba: Uint8Array, w: number, h: number): string {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return ''
  const img = new ImageData(new Uint8ClampedArray(rgba), w, h)
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/jpeg', 0.82)
}

function findAvailableVideoTrack(p: Project, start: number, duration: number, preferOverlay = false): string {
  const tracks = p.videoTracks
  const startIdx = preferOverlay && tracks.length > 1 ? 1 : 0
  for (let i = startIdx; i < tracks.length; i++) {
    const tr = tracks[i]
    if (tr.locked) continue
    const busy = p.clips.some((c) => c.trackID === tr.id && c.start < start + duration - 1e-4 && c.start + c.duration > start + 1e-4)
    if (!busy) return tr.id
  }
  const fallback = tracks.find((t) => !t.locked) ?? tracks[0]
  return fallback.id
}

export const App: React.FC = () => {
  const initialTabIdRef = useRef<string>(makeUuid())

  const [theme, setTheme] = useState<ThemeMode>('dark')
  const [language, setLanguage] = useState<AppLanguage>(() => detectInitialLanguage())
  const [systemLight, setSystemLight] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)').matches : false
  )

  const [tabs, setTabs] = useState<ProjectTabMeta[]>(() => [
    {
      id: initialTabIdRef.current,
      title: 'Untitled.room',
      filePath: '',
      dirty: false,
      lastSavedAt: null
    }
  ])
  const [activeTabId, setActiveTabId] = useState<string>(initialTabIdRef.current)
  const [project, setProject] = useState<Project>(() => makeDefaultProject())
  const [projectTitle, setProjectTitle] = useState('Untitled.room')
  const [projectPath, setProjectPath] = useState<string>('')
  const [activeDirty, setActiveDirty] = useState(false)
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null)
  const [autoSaveTick, setAutoSaveTick] = useState(0)

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(() => new Set())
  const [tool, setTool] = useState<'select' | 'blade'>('select')
  const [stripMode, setStripMode] = useState(true)
  const [snapOn, setSnapOn] = useState(true)
  const [stickyOn, setStickyOn] = useState(true)
  const [timelinePps, setTimelinePps] = useState(72)
  const [fitSignal, setFitSignal] = useState(0)
  const [scopeMode, setScopeMode] = useState<ScopeMode>('histogram')
  const [videoScopes, setVideoScopes] = useState<VideoScopesData | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [shuttleRate, setShuttleRate] = useState<ShuttleRate>(0)

  const [showExport, setShowExport] = useState(false)
  const [showMcpModal, setShowMcpModal] = useState(false)
  const [showMagicBar, setShowMagicBar] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showHealthModal, setShowHealthModal] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showCases, setShowCases] = useState(false)
  const [caseLoadingId, setCaseLoadingId] = useState<string | null>(null)
  const [caseLoadingMode, setCaseLoadingMode] = useState<'direct' | 'animated' | null>(null)
  const caseAnimTimerRef = useRef<number | null>(null)
  const [showGuides, setShowGuides] = useState(false)
  const [overlayEnabled, setOverlayEnabled] = useState(true)
  const [showInspectorCaptions, setShowInspectorCaptions] = useState(false)
  const [swarmEnabled, setSwarmEnabled] = useState(true)
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null)
  const [autoEditBusy, setAutoEditBusy] = useState(false)
  const [silenceCutBusy, setSilenceCutBusy] = useState(false)
  const [copiedAttrs, setCopiedAttrs] = useState<CopiedClipAttributes | null>(null)
  const [statusToast, setStatusToast] = useState<string>('')
  const [assetBpm, setAssetBpm] = useState<Record<string, number>>({})
  const [aiSearchIds, setAiSearchIds] = useState<Set<string> | null>(null)
  const [libWidth, setLibWidth] = useState<number>(() => computeInitialLibWidth())
  const [timelineHeight, setTimelineHeight] = useState<number>(() => computeInitialTimelineHeight())
  const [searchQuery, setSearchQuery] = useState('')
  const [mediaFilter, setMediaFilter] = useState<'all' | 'video' | 'image' | 'audio'>('all')
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null)
  const [showHiddenMedia, setShowHiddenMedia] = useState(false)
  const [folderDraftMode, setFolderDraftMode] = useState<{ kind: 'create'; moveAssetId?: string } | { kind: 'rename'; folderId: string } | null>(null)
  const [folderDraftName, setFolderDraftName] = useState('')
  const [contextMenu, setContextMenu] = useState<ActiveContextMenu | null>(null)

  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [waveforms, setWaveforms] = useState<Record<string, ArrayLike<number>>>({})
  const [histogram64, setHistogram64] = useState<number[]>([])
  const [dragHover, setDragHover] = useState(false)

  // 200-step value-snapshot Undo/Redo stacks for active tab + snapshots for inactive tabs.
  const undoStackRef = useRef<Project[]>([])
  const redoStackRef = useRef<Project[]>([])
  const liveBaseRef = useRef<Project | null>(null)
  const tabSnapshotsRef = useRef<Map<string, TabSnapshot>>(new Map())
  const tabCounterRef = useRef(1)
  const mutedGainRestoreRef = useRef<Map<string, number>>(new Map())

  // Monotonic local-edit version guard: only UI-originated edits sync back to C++ McpEngine.
  // Start at 0==0 so initial Electron renderer mount NEVER overwrites an in-flight MCP session with an empty project.
  const localSyncSeqRef = useRef(0)
  const syncedSeqRef = useRef(0)
  const editVersionRef = useRef(0)
  // Per-field MCP UI echo guard: prevents stale React renders from echoing old modal/theme/scope values back into C++.
  const pendingMcpUiRef = useRef<Map<string, unknown>>(new Map())
  const prevRenderedUiRef = useRef<Record<string, unknown> | null>(null)

  const tabsRef = useRef<ProjectTabMeta[]>(tabs)
  tabsRef.current = tabs
  const projectRef = useRef<Project>(project)
  projectRef.current = project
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
  const selectedClipIdRef = useRef<string | null>(selectedClipId)
  selectedClipIdRef.current = selectedClipId
  const selectedClipIdsRef = useRef<Set<string>>(selectedClipIds)
  selectedClipIdsRef.current = selectedClipIds
  const copiedAttrsRef = useRef<CopiedClipAttributes | null>(copiedAttrs)
  copiedAttrsRef.current = copiedAttrs
  const draggingAssetRef = useRef<MediaAsset | null>(null)
  const shuttleRateRef = useRef<ShuttleRate>(shuttleRate)
  shuttleRateRef.current = shuttleRate
  const assetsRef = useRef<MediaAsset[]>(project.assets)
  assetsRef.current = project.assets

  const thumbRequestedRef = useRef<Set<string>>(new Set())
  const thumbUrlsRef = useRef<string[]>([])
  const waveformRequestedRef = useRef<Set<string>>(new Set())
  const toastTimerRef = useRef<number | null>(null)

  const playheadRef = useRef(0)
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

  // Editroom 1:1 AI Choreography state (MagicThinking + MagicShow + Live Topbar + MagicNote)
  const timelineRef = useRef<TimelineCanvasHandle | null>(null)
  const magicMarksRef = useRef<MagicMarks | null>(null)
  const landedClipIdsRef = useRef<Set<string>>(new Set())
  const pendingNoteTimerRef = useRef<number | null>(null)
  const lastShowPlanIdRef = useRef<string>('')
  const pendingFinalProjectRef = useRef<Project | null>(null)
  const [magicStage, setMagicStage] = useState<MagicStageState>('idle')
  const [magicWorker, setMagicWorker] = useState<string>('Magic AI')
  const [magicColor, setMagicColor] = useState<string>('#FF5B2E')
  const [magicActivity, setMagicActivity] = useState<string>('')
  const [magicFocusAssetId, setMagicFocusAssetId] = useState<string | undefined>(undefined)
  const [magicGhostClips, setMagicGhostClips] = useState<MagicGhostClip[]>([])
  const [activeShowPlan, setActiveShowPlan] = useState<MagicShowPlan | null>(null)
  const [showTriggerSeq, setShowTriggerSeq] = useState(0)
  const [abortSeq, setAbortSeq] = useState(0)
  const [magicNote, setMagicNote] = useState<MagicNotePayload | null>(null)
  const [magicBtnHover, setMagicBtnHover] = useState(false)
  const swarmEnabledRef = useRef(swarmEnabled)
  swarmEnabledRef.current = swarmEnabled
  const activeShowPlanRef = useRef<MagicShowPlan | null>(activeShowPlan)
  activeShowPlanRef.current = activeShowPlan
  const handleMagicStageEventRef = useRef<(ev: MagicStageEvent) => void>(() => {})

  const resolvedTheme: ResolvedTheme = theme === 'system' ? (systemLight ? 'light' : 'dark') : theme
  const tr = useMemo(() => getTranslations(language), [language])
  const ex = useMemo(() => getExtraTranslations(language), [language])
  const totalDur = projectDuration(project)
  const selectedClip = project.clips.find((c) => c.id === selectedClipId) ?? null
  const folders: MediaFolder[] = project.folders ?? []
  const hiddenSet = useMemo(() => new Set<string>(project.hiddenMedia ?? []), [project.hiddenMedia])

  // Follow OS prefers-color-scheme when theme === 'system'.
  useEffect(() => {
    if (!window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = (ev: MediaQueryListEvent): void => setSystemLight(ev.matches)
    setSystemLight(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme)
  }, [resolvedTheme])

  useEffect(() => {
    document.documentElement.lang = language
  }, [language])

  // Clamp side library width & timeline height smoothly whenever the window resizes across displays/DPIs.
  useEffect(() => {
    const onResize = (): void => {
      const vw = window.innerWidth
      const vh = window.innerHeight
      setLibWidth((cur) => clampLibWidth(cur, vw))
      setTimelineHeight((cur) => clampTimelineHeight(cur, vh))
    }
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Keep active tab metadata synced in the top tab strip.
  useEffect(() => {
    setTabs((prev) =>
      prev.map((t) =>
        t.id === activeTabId
          ? { ...t, title: projectTitle, filePath: projectPath, dirty: activeDirty, lastSavedAt }
          : t
      )
    )
  }, [activeTabId, projectTitle, projectPath, activeDirty, lastSavedAt])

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

  const markDirty = useCallback(() => {
    editVersionRef.current += 1
    setActiveDirty(true)
    setAutoSaveTick((v) => v + 1)
  }, [])

  // Keep preview canvas display box strictly locked to project aspect ratio with black stage letterboxing.
  useEffect(() => {
    const stage = viewerStageRef.current
    if (!stage) return
    const updateSize = (): void => {
      const availW = Math.max(64, stage.clientWidth - 32)
      const availH = Math.max(64, stage.clientHeight - 32)
      const aspect = Math.max(0.1, (project.width || 1920) / Math.max(1, project.height || 1080))
      let w: number
      let h: number
      if (availW / availH >= aspect) {
        h = availH
        w = Math.round(availH * aspect)
      } else {
        w = availW
        h = Math.round(availW / aspect)
      }
      setViewerCssSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    updateSize()
    const ro = new ResizeObserver(updateSize)
    ro.observe(stage)
    return () => ro.disconnect()
  }, [project.width, project.height])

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
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height)
          ctx.putImageData(img, 0, 0)
        }
        // Compute 3-in-1 real-time Video Scopes (64-bin Histogram + 128x64 Luma Waveform + RGB Parade) from GPU frame (zero extra IPC).
        const computedScopes = computeScopesFromRgba(frame.rgba, frame.width, frame.height)
        setHistogram64(computedScopes.histogram64)
        setVideoScopes(computedScopes)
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
        // ignore storage errors
      }
      void window.openEditroom?.setAppPrefs?.({ language: nextLang })
      if (!fromMcp) {
        showToast(getTranslations(nextLang).languageSwitched, 2200)
      }
    },
    [showToast]
  )

  const handleChangeTheme = useCallback((nextTheme: ThemeMode) => {
    setTheme(nextTheme)
    void window.openEditroom?.setAppPrefs?.({ theme: nextTheme })
  }, [])

  useEffect(() => {
    if (!window.openEditroom) return
    void window.openEditroom.getEngineStatus().then(setEngineStatus)
    void window.openEditroom.getMcpStatus().then(setMcpStatus)

    const offProj = window.openEditroom.onMcpProjectUpdated((roomJson) => {
      try {
        const parsed = JSON.parse(roomJson)
        const nextProj = (parsed.project ?? parsed) as Project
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
      // CRITICAL: Never increment localSyncSeqRef on MCP-originated metadata updates!
      syncedSeqRef.current = localSyncSeqRef.current
      if (title) setProjectTitle(title)
      setProjectPath(filePath || '')
      setActiveDirty(false)
      if (filePath) setLastSavedAt(Date.now())
    })
    const offMagicStage = window.openEditroom.onMagicStage?.((ev) => {
      handleMagicStageEventRef.current(ev)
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
    }
  }, [paintPreviewAt, markDirty, showToast, selectSingleClip, handleChangeLanguage])

  // Mirror local desktop UI changes back to C++ McpEngine incrementally, never echoing stale MCP-driven frames.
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
        if (pendingMcpUiRef.current.get(k) === v) {
          pendingMcpUiRef.current.delete(k)
        }
        // Still catching up to MCP-originated update; never echo back to C++.
        continue
      }
      if (!prev || prev[k] !== v) {
        delta[k] = v
      }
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

  // Sync project JSON to C++20 engine ONLY when local UI edits advanced localSyncSeqRef.
  useEffect(() => {
    if (!window.openEditroom) return
    if (localSyncSeqRef.current === syncedSeqRef.current) {
      void paintPreviewAt(playheadRef.current)
      return
    }
    syncedSeqRef.current = localSyncSeqRef.current
    const json = JSON.stringify({ version: 1, project })
    void window.openEditroom.syncProject(json, projectTitle, projectPath).then(() => paintPreviewAt(playheadRef.current))
  }, [project, projectTitle, projectPath, paintPreviewAt])

  // 2-second debounced atomic auto-save when current tab has a filePath and unsaved edits.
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
          if (editVersionRef.current === versionAtSchedule) {
            setActiveDirty(false)
          }
        }
      })
    }, 2000)

    return () => window.clearTimeout(timer)
  }, [autoSaveTick, projectPath, activeDirty, activeTabId])

  // Debounced semantic & quoted-speech media search via C++20 native/ai engine.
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

  const updateReadout = useCallback((sec: number, peakL: number, peakR: number) => {
    if (tcDomRef.current) tcDomRef.current.textContent = formatTimecode(sec, project.fps)
    if (meterLRef.current && meterRRef.current) {
      meterLRef.current.style.height = `${Math.min(100, peakL * 100)}%`
      meterRRef.current.style.height = `${Math.min(100, peakR * 100)}%`
    }
  }, [project.fps])

  const seekTo = useCallback((timeSec: number, scrubAudio = false) => {
    const clamped = Math.max(0, Math.min(Math.max(0.1, projectDuration(projectRef.current)), timeSec))
    playheadRef.current = clamped
    updateReadout(clamped, 0, 0)
    void window.openEditroom?.audioControl('seek', clamped)
    if (scrubAudio && !isPlaying) void window.openEditroom?.audioControl('scrub', clamped)
    void paintPreviewAt(clamped)
  }, [isPlaying, paintPreviewAt, updateReadout])

  const mutateProject = useCallback((fn: (prev: Project) => Project) => {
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
  }, [markDirty])

  const liveProject = useCallback((fn: (prev: Project) => Project) => {
    localSyncSeqRef.current += 1
    setProject((prev) => {
      if (!liveBaseRef.current) liveBaseRef.current = prev
      return fn(prev)
    })
  }, [])

  const commitLive = useCallback(() => {
    if (!liveBaseRef.current) return
    const base = liveBaseRef.current
    liveBaseRef.current = null
    undoStackRef.current.push(base)
    if (undoStackRef.current.length > 200) undoStackRef.current.shift()
    redoStackRef.current = []
    markDirty()
  }, [markDirty])

  const doUndo = useCallback(() => {
    liveBaseRef.current = null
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
    const next = redoStackRef.current.pop()
    if (!next) return
    localSyncSeqRef.current += 1
    setProject((cur) => {
      undoStackRef.current.push(cur)
      return { ...next, assets: cur.assets }
    })
    markDirty()
  }, [markDirty])

  const stopPlayback = useCallback(async () => {
    setShuttleRate(0)
    setIsPlaying(false)
    await window.openEditroom?.audioControl('pause')
    updateReadout(playheadRef.current, 0, 0)
  }, [updateReadout])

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

  const stepShuttle = useCallback(async (direction: 'reverse' | 'stop' | 'forward') => {
    if (!window.openEditroom) return
    if (direction === 'stop') {
      await stopPlayback()
      return
    }
    const cur = shuttleRateRef.current
    let next: ShuttleRate = 0
    if (direction === 'forward') {
      next = cur <= 0 ? 1 : cur === 1 ? 2 : 4
    } else {
      next = cur >= 0 ? -1 : cur === -1 ? -2 : -4
    }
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
  }, [project.inPoint, project.outPoint, totalDur, stopPlayback])

  // Audio-master clock (1x) + high-speed/reverse shuttle loop (J/K/L, zero React re-renders).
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

  // Multi-tab snapshot helpers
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
  }, [])

  const activateTabSnapshot = useCallback((snap: TabSnapshot) => {
    void stopPlayback()
    liveBaseRef.current = null
    undoStackRef.current = [...snap.undoStack]
    redoStackRef.current = [...snap.redoStack]
    playheadRef.current = snap.playhead
    updateReadout(snap.playhead, 0, 0)
    void window.openEditroom?.audioControl('seek', snap.playhead)
    // CRITICAL: Tab switch is a local UI project switch -> increment localSyncSeqRef to push to C++ engine.
    localSyncSeqRef.current += 1
    setActiveTabId(snap.id)
    setProject(snap.project)
    setProjectTitle(snap.title)
    setProjectPath(snap.filePath)
    setActiveDirty(snap.dirty)
    setLastSavedAt(snap.lastSavedAt)
    setSelectedClipId(snap.selectedClipId)
    setSelectedClipIds(snap.selectedClipId ? new Set([snap.selectedClipId]) : new Set())
    setActiveFolderId(null)
    setContextMenu(null)
  }, [stopPlayback, updateReadout])

  const switchTab = useCallback((targetId: string) => {
    if (targetId === activeTabIdRef.current) return
    saveCurrentTabSnapshot()
    const snap = tabSnapshotsRef.current.get(targetId)
    if (!snap) return
    activateTabSnapshot(snap)
  }, [saveCurrentTabSnapshot, activateTabSnapshot])

  const createNewTab = useCallback((opts?: { title?: string; filePath?: string; project?: Project; dirty?: boolean }) => {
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
      {
        id: newId,
        title: nextSnap.title,
        filePath: nextSnap.filePath,
        dirty: nextSnap.dirty,
        lastSavedAt: nextSnap.lastSavedAt
      }
    ])
    activateTabSnapshot(nextSnap)
  }, [saveCurrentTabSnapshot, activateTabSnapshot])

  const closeTab = useCallback((targetId: string) => {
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
      return
    }

    const idx = prevTabs.findIndex((t) => t.id === targetId)
    if (idx < 0) return
    const remaining = prevTabs.filter((t) => t.id !== targetId)
    tabSnapshotsRef.current.delete(targetId)
    setTabs(remaining)

    if (targetId === activeTabIdRef.current) {
      const nextMeta = remaining[Math.max(0, idx - 1)]
      const nextSnap = tabSnapshotsRef.current.get(nextMeta.id)
      if (nextSnap) {
        activateTabSnapshot(nextSnap)
      }
    }
  }, [activateTabSnapshot])

  // Revoke generated thumbnail ObjectURLs on unmount.
  useEffect(() => {
    return () => {
      for (const u of thumbUrlsRef.current) URL.revokeObjectURL(u)
      thumbUrlsRef.current = []
    }
  }, [])

  // Concurrent streaming thumbnail loader (4 parallel C++ JPEG workers + micro-batched state flush).
  const loadThumbnailsForAssets = useCallback(async (assets: MediaAsset[]) => {
    const api = window.openEditroom
    if (!api) return
    const queue = assets.filter((a) => a.kind !== 'audio' && !thumbRequestedRef.current.has(a.id))
    if (queue.length === 0) return
    for (const a of queue) thumbRequestedRef.current.add(a.id)

    let pendingBatch: Record<string, string> = {}
    let flushTimer: number | null = null
    const flush = (): void => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer)
        flushTimer = null
      }
      const keys = Object.keys(pendingBatch)
      if (keys.length === 0) return
      const batch = pendingBatch
      pendingBatch = {}
      setThumbs((prev) => ({ ...prev, ...batch }))
    }

    let nextIdx = 0
    const concurrency = Math.min(4, queue.length)
    const runWorker = async (): Promise<void> => {
      while (nextIdx < queue.length) {
        const asset = queue[nextIdx++]
        const sampleSec = asset.kind === 'image' ? 0 : Math.min(0.5, Math.max(0, asset.duration * 0.25))
        try {
          let url = ''
          const jpeg = await api.renderThumbnailJpeg?.(asset.path, sampleSec, 240)
          if (jpeg && jpeg.byteLength > 0) {
            url = URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }))
            thumbUrlsRef.current.push(url)
          } else {
            const th = await api.renderThumbnail(asset.path, sampleSec, 240)
            if (th) url = rgbaToDataUrl(th.rgba, th.width, th.height)
          }
          if (url) {
            pendingBatch[asset.id] = url
            if (Object.keys(pendingBatch).length >= 4) {
              flush()
            } else if (flushTimer === null) {
              flushTimer = window.setTimeout(flush, 40)
            }
          }
        } catch {
          // ignore unreadable thumbnail for corrupt media
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => runWorker()))
    flush()
  }, [])

  // Auto-populate thumbnails for assets loaded via .room files or MCP import_media.
  useEffect(() => {
    if (project.assets.length > 0) {
      void loadThumbnailsForAssets(project.assets)
    }
  }, [project.assets, loadThumbnailsForAssets])

  // Lazy on-demand waveform extraction ONLY for audio clips actually placed on the timeline.
  useEffect(() => {
    const api = window.openEditroom
    if (!api?.extractWaveform || project.clips.length === 0) return
    const assetById = new Map(project.assets.map((a) => [a.id, a]))
    const needed: MediaAsset[] = []
    for (const c of project.clips) {
      if (c.kind !== 'audio' || !c.assetID) continue
      if (waveformRequestedRef.current.has(c.assetID)) continue
      const asset = assetById.get(c.assetID)
      if (!asset) continue
      waveformRequestedRef.current.add(asset.id)
      needed.push(asset)
    }
    if (needed.length === 0) return
    for (const asset of needed) {
      void api.extractWaveform(asset.path, 50).then((res) => {
        if (res?.waveformRms && res.waveformRms.length > 0) {
          setWaveforms((prev) => ({ ...prev, [asset.id]: res.waveformRms }))
        }
      })
    }
  }, [project.clips, project.assets])

  const importFiles = useCallback(async (paths: string[]) => {
    const api = window.openEditroom
    if (!api || paths.length === 0) return

    const existingPaths = new Set(assetsRef.current.map((a) => a.path.toLowerCase()))
    const seen = new Set<string>()
    const uniquePaths: string[] = []
    for (const p of paths) {
      if (!p) continue
      const key = p.toLowerCase()
      if (existingPaths.has(key) || seen.has(key)) continue
      seen.add(key)
      uniquePaths.push(p)
    }
    if (uniquePaths.length === 0) {
      showToast('Selected media already in library', 2200)
      return
    }

    const t0 = performance.now()
    const probedList = api.probeMediaBatch
      ? await api.probeMediaBatch(uniquePaths)
      : await Promise.all(uniquePaths.map((p) => api.probeMedia(p)))

    const newAssets: MediaAsset[] = []
    for (let i = 0; i < probedList.length; i++) {
      const probed = probedList[i]
      if (!probed?.ok || !probed.id || !probed.name || !probed.kind) continue
      newAssets.push({
        id: probed.id,
        path: uniquePaths[i],
        name: probed.name,
        kind: probed.kind,
        duration: probed.duration || 5.0,
        width: probed.width || 0,
        height: probed.height || 0,
        fps: probed.fps || 30,
        hasAudio: Boolean(probed.hasAudio)
      })
    }
    if (newAssets.length === 0) return

    localSyncSeqRef.current += 1
    setProject((prev) => {
      const next = { ...prev, assets: [...prev.assets, ...newAssets] }
      if (!prev.settingsLocked) {
        const firstVid = newAssets.find((a) => a.kind === 'video' && a.width > 0)
        if (firstVid) {
          next.width = firstVid.width
          next.height = firstVid.height
          next.fps = Math.round(firstVid.fps * 1000) / 1000
          next.settingsLocked = true
        }
      }
      return next
    })
    markDirty()

    const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2)
    showToast(`Imported ${newAssets.length} ${newAssets.length === 1 ? 'file' : 'files'} in ${elapsedSec}s`, 2600)

    void loadThumbnailsForAssets(newAssets)

    const audioAssets = newAssets.filter((a) => a.kind === 'audio')
    if (audioAssets.length > 0) {
      void (async () => {
        for (const a of audioAssets) {
          try {
            const ana = await api.analyzeMedia(a.path, 'audio')
            if (ana?.ok && ana.kind === 'audio' && typeof ana.bpm === 'number') {
              setAssetBpm((prev) => ({ ...prev, [a.id]: Math.round(ana.bpm!) }))
            }
          } catch {
            // ignore
          }
        }
      })()
    }
  }, [loadThumbnailsForAssets, showToast, markDirty])

  const handleLoadSamples = useCallback(async () => {
    const paths = await window.openEditroom?.getSampleMediaPaths?.()
    if (!paths || paths.length === 0) {
      showToast('No built-in sample media found in samples/media', 2800)
      return
    }
    await importFiles(paths)
  }, [importFiles, showToast])

  const appendAssetToTimeline = useCallback((asset: MediaAsset) => {
    const primaryClipId = makeUuid()
    mutateProject((prev) => {
      const start = projectDuration(prev) > 0.11 ? prev.clips.reduce((acc, c) => Math.max(acc, c.start + c.duration), 0) : 0
      const v1 = (prev.videoTracks.find((t) => !t.locked) ?? prev.videoTracks[0]).id
      const a1 = (prev.audioTracks.find((t) => !t.locked) ?? prev.audioTracks[0]).id
      const linkId = asset.kind === 'video' && asset.hasAudio ? makeUuid() : undefined
      const added: Clip[] = []

      if (asset.kind === 'audio') {
        added.push({
          id: primaryClipId,
          trackID: a1,
          kind: 'audio',
          assetID: asset.id,
          start,
          duration: asset.duration,
          sourceStart: 0,
          speed: 1,
          fadeIn: 0,
          fadeOut: 0,
          gainDB: 0,
          color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
          text: defaultTextStyle('Text')
        })
      } else {
        added.push({
          id: primaryClipId,
          trackID: v1,
          kind: asset.kind,
          assetID: asset.id,
          start,
          duration: asset.duration,
          sourceStart: 0,
          speed: 1,
          fadeIn: 0,
          fadeOut: 0,
          gainDB: 0,
          linkID: linkId,
          color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
          text: defaultTextStyle('Text'),
          grade: defaultColorGrade()
        })
        if (linkId) {
          added.push({
            id: makeUuid(),
            trackID: a1,
            kind: 'audio',
            assetID: asset.id,
            start,
            duration: asset.duration,
            sourceStart: 0,
            speed: 1,
            fadeIn: 0,
            fadeOut: 0,
            gainDB: 0,
            linkID: linkId,
            color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
            text: defaultTextStyle('Text')
          })
        }
      }
      return { ...prev, clips: [...prev.clips, ...added] }
    })
    selectSingleClip(primaryClipId)
  }, [mutateProject, selectSingleClip])

  const handleDropAssetAt = useCallback((assetId: string, startSec: number, trackId?: string) => {
    const asset = projectRef.current.assets.find((a) => a.id === assetId)
    if (!asset) return
    const res = dropAssetOntoTimeline(projectRef.current, asset, startSec, trackId)
    if (!res.primaryClipId) {
      showToast('Target track is locked', 2000)
      return
    }
    mutateProject(() => res.project)
    selectSingleClip(res.primaryClipId)
  }, [mutateProject, selectSingleClip, showToast])

  const handleAddTitle = useCallback(() => {
    const start = Math.max(0, playheadRef.current)
    const duration = 3.0
    const newId = makeUuid()
    mutateProject((prev) => {
      const trackID = findAvailableVideoTrack(prev, start, duration, true)
      const clip: Clip = {
        id: newId,
        trackID,
        kind: 'text',
        start,
        duration,
        sourceStart: 0,
        speed: 1,
        fadeIn: 0.2,
        fadeOut: 0.2,
        gainDB: 0,
        color: { r: 0, g: 0, b: 0, a: 0 },
        text: defaultTextStyle('New Title')
      }
      return { ...prev, clips: [...prev.clips, clip] }
    })
    selectSingleClip(newId)
  }, [mutateProject, selectSingleClip])

  const handleAddSolid = useCallback(() => {
    const start = Math.max(0, playheadRef.current)
    const duration = 3.0
    const newId = makeUuid()
    mutateProject((prev) => {
      const trackID = findAvailableVideoTrack(prev, start, duration, false)
      const clip: Clip = {
        id: newId,
        trackID,
        kind: 'solid',
        start,
        duration,
        sourceStart: 0,
        speed: 1,
        fadeIn: 0.2,
        fadeOut: 0.2,
        gainDB: 0,
        color: { r: 0.16, g: 0.28, b: 0.42, a: 1 },
        text: defaultTextStyle('Text'),
        grade: defaultColorGrade()
      }
      return { ...prev, clips: [...prev.clips, clip] }
    })
    selectSingleClip(newId)
  }, [mutateProject, selectSingleClip])

  const handleAddTrack = useCallback((kind: 'video' | 'audio') => {
    const tr: Track = {
      id: makeUuid(),
      kind,
      hidden: false,
      muted: false,
      gainDB: 0,
      solo: false,
      locked: false,
      duckDB: -12
    }
    mutateProject((prev) =>
      kind === 'video'
        ? { ...prev, videoTracks: [...prev.videoTracks, tr] }
        : { ...prev, audioTracks: [...prev.audioTracks, tr] }
    )
    showToast(`Added ${kind === 'video' ? 'video' : 'audio'} track`, 1800)
  }, [mutateProject, showToast])

  const handleDeleteTrack = useCallback((track: Track) => {
    mutateProject((prev) => {
      const list = track.kind === 'video' ? prev.videoTracks : prev.audioTracks
      if (list.length <= 1 || list[0].id === track.id) return prev
      const nextClips = prev.clips.filter((c) => c.trackID !== track.id)
      if (track.kind === 'video') {
        return { ...prev, videoTracks: prev.videoTracks.filter((t) => t.id !== track.id), clips: nextClips }
      }
      return {
        ...prev,
        audioTracks: prev.audioTracks
          .filter((t) => t.id !== track.id)
          .map((t) => (t.duckUnder === track.id ? { ...t, duckUnder: undefined } : t)),
        clips: nextClips
      }
    })
  }, [mutateProject])

  const handleCloseGaps = useCallback(() => {
    const res = closeAllGaps(projectRef.current)
    if (!res.changed) {
      showToast('No gaps to close', 2000)
      return
    }
    mutateProject(() => res.project)
    showToast('Closed all timeline gaps', 2000)
  }, [mutateProject, showToast])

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
    } catch {
      showToast('Invalid .room JSON file', 2800)
    }
  }, [createNewTab, selectSingleClip, showToast])

  const handleSaveRoom = useCallback(async (forceSaveAs = false) => {
    const json = JSON.stringify({ version: 1, project: projectRef.current }, null, 2) + '\n'
    const existingPath = projectPathRef.current
    if (!forceSaveAs && existingPath && window.openEditroom?.saveRoomSilent) {
      const res = await window.openEditroom.saveRoomSilent(existingPath, json)
      if (res?.ok) {
        setActiveDirty(false)
        setLastSavedAt(res.savedAt ?? Date.now())
        showToast(`Saved ${projectTitleRef.current}`, 1800)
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
      showToast(`Saved ${nextTitle}`, 2000)
    }
  }, [showToast])

  const clearPendingNoteTimer = useCallback(() => {
    if (pendingNoteTimerRef.current !== null) {
      window.clearTimeout(pendingNoteTimerRef.current)
      pendingNoteTimerRef.current = null
    }
  }, [])

  const scheduleMagicNote = useCallback(
    (note: MagicNotePayload, delayMs = 350) => {
      clearPendingNoteTimer()
      pendingNoteTimerRef.current = window.setTimeout(() => {
        pendingNoteTimerRef.current = null
        setMagicNote(note)
      }, delayMs)
    },
    [clearPendingNoteTimer]
  )

  const applyShowFinalProject = useCallback(
    (nextProj: Project, resetPlayhead = false) => {
      // CRITICAL: C++ engine already holds this committed state; keep syncedSeqRef aligned without incrementing localSyncSeqRef.
      syncedSeqRef.current = localSyncSeqRef.current
      setProject((prev) => {
        undoStackRef.current.push(prev)
        if (undoStackRef.current.length > 200) undoStackRef.current.shift()
        redoStackRef.current = []
        return nextProj
      })
      markDirty()
      if (resetPlayhead) {
        playheadRef.current = 0
      }
      void paintPreviewAt(playheadRef.current)
    },
    [markDirty, paintPreviewAt]
  )

  const triggerShowPlan = useCallback(
    (plan: MagicShowPlan, pendingFinalProj?: Project | null) => {
      if (plan.id && lastShowPlanIdRef.current === plan.id) {
        if (pendingFinalProj) pendingFinalProjectRef.current = pendingFinalProj
        return
      }
      if (plan.id) lastShowPlanIdRef.current = plan.id
      clearPendingNoteTimer()
      setMagicNote(null)
      const worker = plan.agent || plan.worker || 'Magic AI'
      const color = plan.color || agentColor(worker)
      setMagicWorker(worker)
      setMagicColor(color)
      setMagicActivity(plan.summary || ex.magicStatusEditing)
      setMagicStage('editing')
      if (plan.ghostClips && plan.ghostClips.length > 0) {
        setMagicGhostClips(plan.ghostClips)
      }
      landedClipIdsRef.current.clear()
      pendingFinalProjectRef.current = pendingFinalProj ?? null
      setActiveShowPlan(plan)
      setShowTriggerSeq((n) => n + 1)
    },
    [clearPendingNoteTimer, ex.magicStatusEditing]
  )

  const handleShowComplete = useCallback(
    (plan: MagicShowPlan) => {
      magicMarksRef.current = null
      setActiveShowPlan(null)
      setMagicStage('idle')
      setMagicActivity('')
      setMagicGhostClips([])
      setMagicFocusAssetId(undefined)
      setMagicBtnHover(false)

      const pendingFinal = pendingFinalProjectRef.current
      pendingFinalProjectRef.current = null
      const finalProj = pendingFinal ?? parseProjectSafe(plan.finalRoomJson)
      const isResetPlan =
        plan.source === 'auto_edit' ||
        plan.agent === 'Case Library' ||
        Boolean(plan.id?.startsWith('case-'))
      if (finalProj) {
        applyShowFinalProject(finalProj, isResetPlan)
        if (isResetPlan) setFitSignal((n) => n + 1)
      } else {
        void paintPreviewAt(playheadRef.current)
      }

      const summary = (plan.summary || '').trim()
      if (summary || plan.detail) {
        const worker = plan.agent || plan.worker || 'Magic AI'
        scheduleMagicNote(
          {
            agent: worker,
            text: summary || ex.magicStatusEditing,
            detail: plan.detail,
            changed: plan.changed ?? true,
            color: plan.color || agentColor(worker)
          },
          350
        )
      }
    },
    [applyShowFinalProject, ex.magicStatusEditing, paintPreviewAt, scheduleMagicNote]
  )

  const handleMagicStageEvent = useCallback(
    (ev: MagicStageEvent) => {
      const worker = ev.worker || 'Magic AI'
      const color = ev.color || agentColor(worker)
      setMagicWorker(worker)
      setMagicColor(color)
      if (ev.activity !== undefined) setMagicActivity(ev.activity)
      if (ev.focusAssetId !== undefined) setMagicFocusAssetId(ev.focusAssetId)
      if (ev.ghostClips !== undefined) setMagicGhostClips(ev.ghostClips)

      if (ev.state === 'editing' && ev.showPlan) {
        // When external MCP triggers case_library(animate:true), stage the media-loaded empty base project first
        // so library cards and thumbnails exist on screen before the swarm drags them onto the timeline.
        const stageBase = parseProjectSafe(ev.showPlan.baseRoomJson)
        if (stageBase && stageBase.assets.length > 0) {
          const curAssetIds = new Set(projectRef.current.assets.map((a) => a.id))
          const missingBaseAssets = stageBase.assets.some((a) => !curAssetIds.has(a.id))
          if (missingBaseAssets) {
            syncedSeqRef.current = localSyncSeqRef.current
            setProject(stageBase)
            selectSingleClip(null)
            void loadThumbnailsForAssets(stageBase.assets)
          }
        }
        triggerShowPlan(ev.showPlan)
        return
      }

      if (ev.state === 'looking' || ev.state === 'analyzing' || ev.state === 'thinking') {
        clearPendingNoteTimer()
        setMagicNote(null)
        setMagicStage(ev.state)
        return
      }

      if (ev.state === 'done') {
        if (!activeShowPlanRef.current) {
          setMagicStage('idle')
          setMagicActivity('')
          setMagicFocusAssetId(undefined)
          if (ev.note) {
            scheduleMagicNote({ ...ev.note, color: ev.note.color || color }, 350)
          }
        }
        return
      }

      if (ev.state === 'aborted' || ev.state === 'idle') {
        magicMarksRef.current = null
        pendingFinalProjectRef.current = null
        setActiveShowPlan(null)
        setMagicStage(ev.state === 'aborted' ? 'aborted' : 'idle')
        setMagicActivity('')
        setMagicGhostClips([])
        setMagicFocusAssetId(undefined)
        setMagicBtnHover(false)
        if (ev.state === 'aborted') {
          window.setTimeout(() => setMagicStage((cur) => (cur === 'aborted' ? 'idle' : cur)), 240)
        }
        return
      }

      setMagicStage(ev.state)
    },
    [clearPendingNoteTimer, loadThumbnailsForAssets, scheduleMagicNote, selectSingleClip, triggerShowPlan]
  )
  handleMagicStageEventRef.current = handleMagicStageEvent

  const clearCaseAnimTimer = useCallback(() => {
    if (caseAnimTimerRef.current !== null) {
      window.clearTimeout(caseAnimTimerRef.current)
      caseAnimTimerRef.current = null
    }
  }, [])

  const handleAbortMagic = useCallback(() => {
    void window.openEditroom?.abortMagic?.()
    clearPendingNoteTimer()
    clearCaseAnimTimer()
    magicMarksRef.current = null
    landedClipIdsRef.current.clear()
    const inFlightPlan = activeShowPlanRef.current
    const committedFinal =
      pendingFinalProjectRef.current ??
      (inFlightPlan &&
      (inFlightPlan.source === 'draft' ||
        inFlightPlan.source === 'mcp' ||
        inFlightPlan.source === 'auto_edit' ||
        inFlightPlan.agent === 'Case Library')
        ? parseProjectSafe(inFlightPlan.finalRoomJson)
        : null)
    pendingFinalProjectRef.current = null
    if (committedFinal) {
      const shouldReset = inFlightPlan?.source === 'auto_edit' || inFlightPlan?.agent === 'Case Library'
      applyShowFinalProject(committedFinal, shouldReset)
      if (shouldReset) setFitSignal((n) => n + 1)
    }
    setAbortSeq((n) => n + 1)
    setActiveShowPlan(null)
    setMagicStage('aborted')
    setMagicActivity('')
    setMagicGhostClips([])
    setMagicFocusAssetId(undefined)
    setMagicBtnHover(false)
    showToast(`${ex.magicStop} Magic AI`, 2000)
    window.setTimeout(() => setMagicStage((cur) => (cur === 'aborted' ? 'idle' : cur)), 240)
  }, [applyShowFinalProject, clearCaseAnimTimer, clearPendingNoteTimer, ex.magicStop, showToast])

  useEffect(() => {
    return () => {
      clearPendingNoteTimer()
      clearCaseAnimTimer()
    }
  }, [clearCaseAnimTimer, clearPendingNoteTimer])

  const handleLoadCase = useCallback(
    async (item: CaseLibraryItem, requestedMode: 'direct' | 'animated') => {
      if (caseLoadingId) return
      const bridge = getCaseLibraryBridge()
      if (!bridge?.loadCaseTemplate) {
        showToast(ex.casesLoadFailed, 3200)
        return
      }
      const effectiveMode: 'direct' | 'animated' =
        requestedMode === 'animated' && swarmEnabledRef.current && !prefersReducedMotion()
          ? 'animated'
          : 'direct'
      const localizedTitle = pickLocalizedCaseText(item.title, language, item.id)

      setCaseLoadingId(item.id)
      setCaseLoadingMode(effectiveMode)
      clearPendingNoteTimer()
      clearCaseAnimTimer()
      setMagicNote(null)

      try {
        const res = await bridge.loadCaseTemplate(item.id, effectiveMode)
        if (!res?.ok) {
          showToast(res?.error || ex.casesLoadFailed, 3400)
          return
        }

        setShowCases(false)
        setProjectTitle(localizedTitle)
        setProjectPath('')
        selectSingleClip(null)

        const finalProj = parseProjectSafe(res.roomJson) ?? parseProjectSafe(res.showPlan?.finalRoomJson)
        const summary = res.summary || `${ex.casesLoadedToast}: ${localizedTitle}`

        if (effectiveMode === 'direct') {
          if (finalProj) {
            applyShowFinalProject(finalProj, true)
            setFitSignal((n) => n + 1)
          }
          showToast(`${ex.casesLoadedToast}: ${localizedTitle}`, 3200)
          return
        }

        // Animated Magic Show replay: stage media-only base project first, scan briefly, then run swarm choreography
        const baseProj = parseProjectSafe(res.baseRoomJson) ?? parseProjectSafe(res.showPlan?.baseRoomJson)
        if (baseProj) {
          // CRITICAL: Never increment localSyncSeqRef — C++ already holds the committed template.
          syncedSeqRef.current = localSyncSeqRef.current
          setProject(baseProj)
          void loadThumbnailsForAssets(baseProj.assets)
        }

        let plan: MagicShowPlan | null = res.showPlan ?? null
        if ((!plan || !plan.ops || plan.ops.length === 0) && baseProj && finalProj) {
          plan = synthesizeShowPlanFromProjects(baseProj, finalProj, {
            worker: 'Magic AI',
            color: agentColor('Magic AI'),
            summary,
            detail: item.highlights?.length ? `${item.author} · ${item.highlights.join(' · ')}` : item.prompt
          })
          plan.id = `case-${item.id}-${Date.now()}`
          plan.source = 'magic'
        }

        if (!plan || !plan.ops || plan.ops.length === 0) {
          if (finalProj) {
            applyShowFinalProject(finalProj, true)
            setFitSignal((n) => n + 1)
          }
          showToast(summary, 3200)
          return
        }

        const enrichedPlan: MagicShowPlan = {
          ...plan,
          summary: plan.summary || summary,
          detail:
            plan.detail ||
            (item.highlights?.length ? `${item.author} · ${item.highlights.join(' · ')}` : item.prompt)
        }

        if (enrichedPlan.id && lastShowPlanIdRef.current === enrichedPlan.id) {
          // Backend onMagicStage already launched this exact show plan; stash finalProj for seamless landing
          if (finalProj) pendingFinalProjectRef.current = finalProj
          return
        }

        // Brief 650ms MagicThinking scan + marching-ant ghost preview before handing over to Swarm MagicShow
        const worker = enrichedPlan.agent || enrichedPlan.worker || 'Magic AI'
        const color = enrichedPlan.color || agentColor(worker)
        setMagicWorker(worker)
        setMagicColor(color)
        setMagicActivity(ex.magicStatusLooking)
        setMagicGhostClips(enrichedPlan.ghostClips ?? [])
        setMagicStage('thinking')
        if (finalProj) {
          pendingFinalProjectRef.current = finalProj
        }

        caseAnimTimerRef.current = window.setTimeout(() => {
          caseAnimTimerRef.current = null
          triggerShowPlan(enrichedPlan, finalProj)
        }, 650)
      } catch (err) {
        setMagicStage('idle')
        setMagicActivity('')
        setMagicGhostClips([])
        showToast(err instanceof Error ? err.message : ex.casesLoadFailed, 3400)
      } finally {
        setCaseLoadingId(null)
        setCaseLoadingMode(null)
      }
    },
    [
      applyShowFinalProject,
      caseLoadingId,
      clearCaseAnimTimer,
      clearPendingNoteTimer,
      ex.casesLoadedToast,
      ex.casesLoadFailed,
      ex.magicStatusLooking,
      language,
      loadThumbnailsForAssets,
      selectSingleClip,
      showToast,
      triggerShowPlan
    ]
  )

  const handleAutoEdit = useCallback(async () => {
    if (!window.openEditroom || autoEditBusy) return
    const baseProjSnapshot = projectRef.current
    setAutoEditBusy(true)
    setStatusToast('')
    clearPendingNoteTimer()
    setMagicNote(null)
    setMagicWorker('Magic AI')
    setMagicColor(agentColor('Magic AI'))
    setMagicActivity(ex.magicStatusAnalyzing)
    setMagicStage('analyzing')
    try {
      const res = await window.openEditroom.autoEdit()
      if (res.ok && res.roomJson) {
        const parsed = JSON.parse(res.roomJson)
        const nextProj = (parsed.project ?? parsed) as Project
        const summary = res.summary || 'Auto Edit completed (Ctrl+Z to undo)'
        const useShow = swarmEnabledRef.current && !prefersReducedMotion()
        if (useShow) {
          let plan: MagicShowPlan | null = res.showPlan ?? null
          if (!plan || !plan.ops || plan.ops.length === 0) {
            const baseParsed = parseProjectSafe(res.baseRoomJson) ?? baseProjSnapshot
            plan = synthesizeShowPlanFromProjects(baseParsed, nextProj, {
              worker: 'Magic AI',
              color: agentColor('Magic AI'),
              summary
            })
            if (res.showOps && res.showOps.length > 0) plan.ops = res.showOps
            if (res.ghostClips && res.ghostClips.length > 0) plan.ghostClips = res.ghostClips
          }
          triggerShowPlan(plan, nextProj)
        } else {
          setMagicStage('idle')
          setMagicActivity('')
          setMagicGhostClips([])
          applyShowFinalProject(nextProj, true)
          scheduleMagicNote(
            {
              agent: 'Magic AI',
              text: summary,
              changed: true,
              color: agentColor('Magic AI')
            },
            200
          )
        }
        showToast(summary, 3600)
      } else {
        setMagicStage('idle')
        setMagicActivity('')
        setMagicGhostClips([])
        showToast(res.error || 'Import videos/photos first to run Auto Edit', 3200)
      }
    } catch {
      setMagicStage('idle')
      setMagicActivity('')
      setMagicGhostClips([])
    } finally {
      setAutoEditBusy(false)
    }
  }, [
    applyShowFinalProject,
    autoEditBusy,
    clearPendingNoteTimer,
    ex.magicStatusAnalyzing,
    scheduleMagicNote,
    showToast,
    triggerShowPlan
  ])

  // Clip actions shared by keyboard shortcuts & timeline right-click context menu (multi-select aware)
  const handleDuplicateClips = useCallback((clipIds?: Set<string>) => {
    const targets = clipIds && clipIds.size > 0
      ? clipIds
      : selectedClipIdsRef.current.size > 0
        ? selectedClipIdsRef.current
        : selectedClipIdRef.current
          ? new Set([selectedClipIdRef.current])
          : new Set<string>()
    if (targets.size === 0) return
    const res = duplicateClipsInProject(projectRef.current, targets)
    if (res.newClipIds.length === 0) return
    mutateProject(() => res.project)
    updateSelection(new Set(res.newClipIds), res.primaryNewId)
  }, [mutateProject, updateSelection])

  const handleToggleMuteClips = useCallback((clipIds?: Set<string>) => {
    const targets = clipIds && clipIds.size > 0
      ? clipIds
      : selectedClipIdsRef.current.size > 0
        ? selectedClipIdsRef.current
        : selectedClipIdRef.current
          ? new Set([selectedClipIdRef.current])
          : new Set<string>()
    if (targets.size === 0) return
    mutateProject((prev) => {
      const groupIds = new Set<string>()
      let primaryClip: Clip | undefined
      for (const c of prev.clips) {
        if (!targets.has(c.id) || isTrackLocked(prev, c.trackID)) continue
        if (!primaryClip) primaryClip = c
        groupIds.add(c.id)
        if (c.linkID) {
          for (const other of prev.clips) {
            if (other.linkID === c.linkID && !isTrackLocked(prev, other.trackID)) groupIds.add(other.id)
          }
        }
      }
      if (!primaryClip || groupIds.size === 0) return prev
      const isMuted = primaryClip.gainDB <= -59.5
      return {
        ...prev,
        clips: prev.clips.map((c) => {
          if (!groupIds.has(c.id)) return c
          if (isMuted) {
            const restored = mutedGainRestoreRef.current.get(c.id) ?? 0
            return { ...c, gainDB: restored }
          }
          mutedGainRestoreRef.current.set(c.id, c.gainDB)
          return { ...c, gainDB: -60 }
        })
      }
    })
  }, [mutateProject])

  const handleDeleteClips = useCallback((clipIds: Set<string>, ripple: boolean) => {
    if (clipIds.size === 0) return
    mutateProject((prev) => {
      const ids = new Set<string>()
      for (const c of prev.clips) {
        if (!clipIds.has(c.id)) continue
        ids.add(c.id)
        if (c.linkID) {
          prev.clips.filter((o) => o.linkID === c.linkID).forEach((o) => ids.add(o.id))
        }
      }
      return removeClipsFromProject(prev, ids, ripple)
    })
    updateSelection(new Set(), null)
  }, [mutateProject, updateSelection])

  const handleCopyAttributes = useCallback((clipId?: string) => {
    const id = clipId ?? selectedClipIdRef.current
    if (!id) return
    const clip = projectRef.current.clips.find((c) => c.id === id)
    if (!clip) return
    const name =
      clip.kind === 'text'
        ? clip.text.string || 'Title'
        : clip.kind === 'solid'
          ? 'Solid'
          : projectRef.current.assets.find((a) => a.id === clip.assetID)?.name ?? 'Clip'
    const extracted = extractClipAttributes(clip, name)
    setCopiedAttrs(extracted)
    showToast(`Copied attributes from ${name}`, 2000)
  }, [showToast])

  const handlePasteAttributes = useCallback((targetIds?: Set<string>) => {
    const copied = copiedAttrsRef.current
    if (!copied) {
      showToast('Copy clip attributes first (Ctrl+Shift+C)', 2200)
      return
    }
    const ids = targetIds && targetIds.size > 0
      ? targetIds
      : selectedClipIdsRef.current.size > 0
        ? selectedClipIdsRef.current
        : selectedClipIdRef.current
          ? new Set([selectedClipIdRef.current])
          : new Set<string>()
    if (ids.size === 0) return
    const res = applyClipAttributesToProject(projectRef.current, ids, copied)
    if (res.updatedCount === 0) {
      showToast('No compatible unlocked clips to paste attributes', 2200)
      return
    }
    mutateProject(() => res.project)
    showToast(`Pasted attributes to ${res.updatedCount} ${res.updatedCount === 1 ? 'clip' : 'clips'}`, 2200)
  }, [mutateProject, showToast])

  const handleRemoveSilences = useCallback(async (clipId?: string) => {
    if (!window.openEditroom?.removeSilences || silenceCutBusy) return
    setSilenceCutBusy(true)
    try {
      const res = await window.openEditroom.removeSilences({
        clipId,
        thresholdDb: -36,
        minSilenceSec: 0.45,
        paddingSec: 0.08,
        dryRun: false
      })
      if (!res.ok) {
        showToast(res.error || 'Silence removal failed', 3200)
        return
      }
      const removedCount = res.report?.segments_removed ?? 0
      const removedSec = res.report?.removed_seconds ?? 0
      if (res.roomJson && removedCount > 0) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        mutateProject(() => nextProj)
        showToast(`Cut ${removedCount} silences (−${removedSec.toFixed(2)}s · Ctrl+Z to undo)`, 3600)
      } else {
        showToast('No silences above 0.45s detected', 2600)
      }
    } catch (err) {
      showToast(`Cut silences error: ${err instanceof Error ? err.message : String(err)}`, 3200)
    } finally {
      setSilenceCutBusy(false)
    }
  }, [silenceCutBusy, mutateProject, showToast])

  const handleRippleTrim = useCallback((side: 'head' | 'tail') => {
    const t = playheadRef.current
    const curProj = projectRef.current
    const minDur = 1 / Math.max(1, curProj.fps)
    let target = selectedClipIdRef.current ? curProj.clips.find((c) => c.id === selectedClipIdRef.current) : undefined
    if (!target || t <= target.start + minDur || t >= target.start + target.duration - minDur) {
      target = curProj.clips.find(
        (c) => !isTrackLocked(curProj, c.trackID) && t > c.start + minDur && t < c.start + c.duration - minDur
      )
    }
    if (!target) return
    if (side === 'head') {
      const res = rippleTrimHead(curProj, target.id, t)
      if (!res.trimmed) return
      mutateProject(() => res.project)
      seekTo(res.newPlayhead)
    } else {
      const res = rippleTrimTail(curProj, target.id, t)
      if (!res.trimmed) return
      mutateProject(() => res.project)
    }
  }, [mutateProject, seekTo])

  // Media folder & hidden media helpers
  const handleMoveAssetToFolder = useCallback((assetId: string, folderId: string | null) => {
    mutateProject((prev) => {
      const nextFolders = (prev.folders ?? []).map((f) => {
        const ids = normalizeFolderAssetIds(f).filter((id) => id !== assetId)
        if (folderId && f.id === folderId) ids.push(assetId)
        return { ...f, assetIDs: ids }
      })
      return { ...prev, folders: nextFolders }
    })
  }, [mutateProject])

  const handleToggleHideAsset = useCallback((assetId: string) => {
    mutateProject((prev) => {
      const cur = new Set(prev.hiddenMedia ?? [])
      if (cur.has(assetId)) cur.delete(assetId)
      else cur.add(assetId)
      const list = Array.from(cur)
      return { ...prev, hiddenMedia: list.length > 0 ? list : undefined }
    })
  }, [mutateProject])

  const handleCommitFolderDraft = useCallback(() => {
    const name = folderDraftName.trim()
    const mode = folderDraftMode
    setFolderDraftMode(null)
    setFolderDraftName('')
    if (!name || !mode) return

    if (mode.kind === 'create') {
      const newFolderId = makeUuid()
      mutateProject((prev) => {
        const cleaned = (prev.folders ?? []).map((f) =>
          mode.moveAssetId
            ? { ...f, assetIDs: normalizeFolderAssetIds(f).filter((id) => id !== mode.moveAssetId) }
            : f
        )
        const nextFolder: MediaFolder = {
          id: newFolderId,
          name,
          assetIDs: mode.moveAssetId ? [mode.moveAssetId] : []
        }
        return { ...prev, folders: [...cleaned, nextFolder] }
      })
      setActiveFolderId(newFolderId)
    } else if (mode.kind === 'rename') {
      mutateProject((prev) => ({
        ...prev,
        folders: (prev.folders ?? []).map((f) => (f.id === mode.folderId ? { ...f, name } : f))
      }))
    }
  }, [folderDraftMode, folderDraftName, mutateProject])

  const handleDeleteFolder = useCallback((folderId: string) => {
    mutateProject((prev) => {
      const next = (prev.folders ?? []).filter((f) => f.id !== folderId)
      return { ...prev, folders: next.length > 0 ? next : undefined }
    })
    if (activeFolderId === folderId) setActiveFolderId(null)
  }, [mutateProject, activeFolderId])

  const openClipContextMenu = useCallback((clip: Clip, clientX: number, clientY: number) => {
    const locked = isTrackLocked(projectRef.current, clip.trackID)
    const ph = playheadRef.current
    const minDur = 1 / Math.max(1, projectRef.current.fps)
    const canSplit = !locked && ph > clip.start + minDur && ph < clip.start + clip.duration - minDur
    const isVisual = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'solid'
    const isMuted = clip.gainDB <= -59.5
    const hasDissolve = Boolean(clip.transitionIn && clip.transitionIn.duration > 0)
    const activeSet = selectedClipIdsRef.current.has(clip.id) && selectedClipIdsRef.current.size > 1
      ? selectedClipIdsRef.current
      : new Set([clip.id])
    const countSuffix = activeSet.size > 1 ? ` (${activeSet.size})` : ''

    const cleanCtx = (s: string): string => s.replace(/\s*\([^)]*\)\s*$/, '')
    const items: ContextMenuItem[] = [
      {
        label: cleanCtx(tr.ctxSplitAtPlayhead),
        shortcut: 'B',
        disabled: !canSplit,
        onSelect: () => mutateProject((prev) => splitProjectAt(prev, playheadRef.current, activeSet))
      },
      {
        label: `${cleanCtx(tr.ctxDuplicate)}${countSuffix}`,
        shortcut: 'Ctrl+D',
        disabled: locked,
        onSelect: () => handleDuplicateClips(activeSet)
      },
      {
        label: tr.ctxDetachAudio,
        disabled: locked || !clip.linkID,
        onSelect: () => {
          const link = clip.linkID
          if (!link) return
          mutateProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) => (c.linkID === link ? { ...c, linkID: undefined } : c))
          }))
          showToast('Detached linked audio & video', 1800)
        }
      },
      { type: 'separator' },
      {
        label: cleanCtx(tr.ctxCopyAttributes),
        shortcut: 'Ctrl+Shift+C',
        onSelect: () => handleCopyAttributes(clip.id)
      },
      {
        label: `${cleanCtx(tr.ctxPasteAttributes)}${countSuffix}`,
        shortcut: 'Ctrl+Shift+V',
        disabled: locked || !copiedAttrsRef.current,
        onSelect: () => handlePasteAttributes(activeSet)
      },
      {
        label: tr.ctxCutSilences,
        disabled: locked || (clip.kind !== 'video' && clip.kind !== 'audio') || silenceCutBusy,
        onSelect: () => void handleRemoveSilences(clip.id)
      },
      { type: 'separator' },
      {
        label: tr.ctxToggleReverse,
        checked: Boolean(clip.reversed),
        disabled: locked || (clip.kind !== 'video' && clip.kind !== 'audio'),
        onSelect: () =>
          mutateProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, reversed: !c.reversed } : c))
          }))
      },
      {
        label: tr.ctxInsertFreeze,
        checked: Boolean(clip.freeze),
        disabled: locked || clip.kind !== 'video',
        onSelect: () =>
          mutateProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) => (c.id === clip.id ? { ...c, freeze: !c.freeze } : c))
          }))
      },
      {
        label: `${cleanCtx(tr.ctxToggleMute)}${countSuffix}`,
        shortcut: 'D',
        checked: isMuted,
        disabled: locked || (clip.kind !== 'video' && clip.kind !== 'audio'),
        onSelect: () => handleToggleMuteClips(activeSet)
      },
      { type: 'separator' },
      {
        label: tr.ctxToggleDissolve,
        checked: hasDissolve,
        disabled: locked || !isVisual,
        onSelect: () =>
          mutateProject((prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              c.id === clip.id
                ? { ...c, transitionIn: hasDissolve ? undefined : { kind: 'dissolve', duration: Math.min(0.5, c.duration * 0.4) } }
                : c
            )
          }))
      },
      { type: 'separator' },
      {
        label: `${cleanCtx(tr.ctxDelete)}${countSuffix}`,
        shortcut: 'Del',
        danger: true,
        disabled: locked,
        onSelect: () => handleDeleteClips(activeSet, false)
      },
      {
        label: `${cleanCtx(tr.ctxRippleDelete)}${countSuffix}`,
        shortcut: 'Shift+Del',
        danger: true,
        disabled: locked,
        onSelect: () => handleDeleteClips(activeSet, true)
      }
    ]
    setContextMenu({ x: clientX, y: clientY, items })
  }, [
    mutateProject,
    handleDuplicateClips,
    handleCopyAttributes,
    handlePasteAttributes,
    handleRemoveSilences,
    silenceCutBusy,
    handleToggleMuteClips,
    handleDeleteClips,
    showToast,
    tr
  ])

  const handleRelinkMediaFile = useCallback(async (assetId: string) => {
    if (!window.openEditroom?.relinkMediaFileDialog) return
    const res = await window.openEditroom.relinkMediaFileDialog(assetId)
    if (res.canceled) return
    if (!res.ok) {
      showToast(res.error || 'Relink failed', 3000)
      return
    }
    if (res.roomJson) {
      const parsed = JSON.parse(res.roomJson) as { project?: Project }
      const nextProj = (parsed.project ?? parsed) as Project
      mutateProject(() => nextProj)
      showToast(`${ex.relinkFile}: ${res.newPath?.split(/[\\/]/).pop() ?? 'OK'}`, 2600)
    }
  }, [ex.relinkFile, mutateProject, showToast])

  const openMediaContextMenu = useCallback((asset: MediaAsset, clientX: number, clientY: number) => {
    const curFolders = projectRef.current.folders ?? []
    const isHidden = (projectRef.current.hiddenMedia ?? []).includes(asset.id)
    const currentFolder = curFolders.find((f) => normalizeFolderAssetIds(f).includes(asset.id))

    const items: ContextMenuItem[] = [
      {
        label: ex.ctxAddToTimeline,
        onSelect: () => appendAssetToTimeline(asset)
      },
      {
        label: ex.ctxRelinkMedia,
        onSelect: () => void handleRelinkMediaFile(asset.id)
      },
      { type: 'separator' },
      ...(currentFolder
        ? [
            {
              label: ex.ctxMoveToRoot,
              onSelect: () => handleMoveAssetToFolder(asset.id, null)
            } as ContextMenuItem
          ]
        : []),
      ...curFolders.map(
        (f): ContextMenuItem => ({
          label: `${ex.ctxMoveToFolder} "${f.name}"`,
          checked: currentFolder?.id === f.id,
          onSelect: () => handleMoveAssetToFolder(asset.id, f.id)
        })
      ),
      {
        label: ex.ctxNewFolderWithMedia,
        onSelect: () => {
          setFolderDraftMode({ kind: 'create', moveAssetId: asset.id })
          setFolderDraftName('')
        }
      },
      { type: 'separator' },
      {
        label: isHidden ? ex.ctxUnhideMedia : ex.ctxHideMedia,
        onSelect: () => handleToggleHideAsset(asset.id)
      }
    ]
    setContextMenu({ x: clientX, y: clientY, items })
  }, [appendAssetToTimeline, ex, handleMoveAssetToFolder, handleRelinkMediaFile, handleToggleHideAsset])

  const openFolderContextMenu = useCallback((folder: MediaFolder, clientX: number, clientY: number) => {
    const items: ContextMenuItem[] = [
      {
        label: ex.ctxRenameFolder,
        onSelect: () => {
          setFolderDraftMode({ kind: 'rename', folderId: folder.id })
          setFolderDraftName(folder.name)
        }
      },
      {
        label: ex.ctxDeleteFolder,
        danger: true,
        onSelect: () => handleDeleteFolder(folder.id)
      }
    ]
    setContextMenu({ x: clientX, y: clientY, items })
  }, [ex, handleDeleteFolder])

  const updateSelectedGrade = (patch: Partial<ColorGrade>, commit = false): void => {
    const targets = selectedClipIdsRef.current.size > 0
      ? selectedClipIdsRef.current
      : selectedClipId
        ? new Set([selectedClipId])
        : new Set<string>()
    if (targets.size === 0) return
    const updater = (prev: Project): Project => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (!targets.has(c.id) || isTrackLocked(prev, c.trackID)) return c
        if (c.kind === 'audio' || c.kind === 'text') return c
        return { ...c, grade: { ...(c.grade ?? defaultColorGrade()), ...patch } }
      })
    })
    if (commit) {
      liveProject(updater)
      commitLive()
    } else {
      liveProject(updater)
    }
  }

  const updateSelectedClip = (patch: Partial<Clip>): void => {
    if (!selectedClipId) return
    mutateProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c))
    }))
  }

  const updateSelectedClipLive = (patch: Partial<Clip>): void => {
    if (!selectedClipId) return
    liveProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c))
    }))
  }

  // Global keyboard shortcuts (strictly isolated from text inputs & CJK IME composition).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return

      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setShowMagicBar((v) => !v)
        return
      }
      if (mod && (e.key === ',' || e.code === 'Comma')) {
        e.preventDefault()
        setShowSettings((v) => !v)
        return
      }

      const targetEl = e.target as HTMLElement | null
      const tag = targetEl?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) return

      const keyLower = e.key.toLowerCase()

      if (mod && keyLower === 'z') {
        e.preventDefault()
        if (e.shiftKey) doRedo()
        else doUndo()
        return
      }
      if (mod && keyLower === 's') {
        e.preventDefault()
        void handleSaveRoom(e.shiftKey)
        return
      }
      if (mod && keyLower === 'o') {
        e.preventDefault()
        void handleOpenRoom()
        return
      }
      if (mod && keyLower === 'i') {
        e.preventDefault()
        void window.openEditroom?.openImportDialog().then(importFiles)
        return
      }
      if (mod && keyLower === 'n') {
        e.preventDefault()
        createNewTab()
        return
      }
      if (mod && keyLower === 'd') {
        e.preventDefault()
        handleDuplicateClips()
        return
      }
      if (mod && e.shiftKey && keyLower === 'c') {
        e.preventDefault()
        handleCopyAttributes()
        return
      }
      if (mod && e.shiftKey && keyLower === 'v') {
        e.preventDefault()
        handlePasteAttributes()
        return
      }

      // Skip remaining bare-key bindings if Ctrl/Meta/Alt are held.
      if (mod || e.altKey) return

      if (e.key === '?') {
        e.preventDefault()
        setShowShortcuts((v) => !v)
      } else if (e.code === 'Space') {
        e.preventDefault()
        void togglePlayback()
      } else if (keyLower === 'z') {
        e.preventDefault()
        setFitSignal((v) => v + 1)
      } else if (keyLower === 'j') {
        e.preventDefault()
        void stepShuttle('reverse')
      } else if (keyLower === 'k') {
        e.preventDefault()
        void stepShuttle('stop')
      } else if (keyLower === 'l') {
        e.preventDefault()
        void stepShuttle('forward')
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        void stopPlayback()
        const delta = e.shiftKey ? 1.0 : 1 / Math.max(1, projectRef.current.fps || 30)
        seekTo(playheadRef.current - delta)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        void stopPlayback()
        const delta = e.shiftKey ? 1.0 : 1 / Math.max(1, projectRef.current.fps || 30)
        seekTo(playheadRef.current + delta)
      } else if (e.key === 'Home') {
        e.preventDefault()
        void stopPlayback()
        seekTo(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        void stopPlayback()
        seekTo(projectDuration(projectRef.current))
      } else if (keyLower === 'q') {
        e.preventDefault()
        handleRippleTrim('head')
      } else if (keyLower === 'w') {
        e.preventDefault()
        handleRippleTrim('tail')
      } else if (keyLower === 'd') {
        if (selectedClipIdsRef.current.size > 0 || selectedClipId) {
          e.preventDefault()
          handleToggleMuteClips()
        }
      } else if (keyLower === 'x') {
        e.preventDefault()
        mutateProject((prev) => ({ ...prev, inPoint: undefined, outPoint: undefined }))
        showToast('Cleared In / Out points', 1600)
      } else if (keyLower === 'v') {
        setTool('select')
      } else if (keyLower === 'c') {
        setTool('blade')
      } else if (keyLower === 's') {
        setSnapOn((v) => !v)
      } else if (keyLower === 'r') {
        setStickyOn((v) => !v)
      } else if (keyLower === 'b') {
        const targets = selectedClipIdsRef.current.size > 0
          ? selectedClipIdsRef.current
          : selectedClipId
            ? new Set([selectedClipId])
            : undefined
        mutateProject((prev) => splitProjectAt(prev, playheadRef.current, targets))
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const targets = selectedClipIdsRef.current.size > 0
          ? selectedClipIdsRef.current
          : selectedClipId
            ? new Set([selectedClipId])
            : new Set<string>()
        if (targets.size > 0) {
          e.preventDefault()
          handleDeleteClips(targets, e.shiftKey)
        }
      } else if (keyLower === 'm') {
        mutateProject((prev) => ({
          ...prev,
          markers: [
            ...(prev.markers ?? []),
            { id: makeUuid(), time: playheadRef.current, name: `Marker ${(prev.markers?.length ?? 0) + 1}`, tint: 'yellow' }
          ]
        }))
      } else if (keyLower === 'i') {
        mutateProject((prev) => ({ ...prev, inPoint: playheadRef.current }))
      } else if (keyLower === 'o') {
        mutateProject((prev) => ({ ...prev, outPoint: playheadRef.current }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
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
    selectedClipId,
    showToast
  ])

  const activeFolder = activeFolderId ? folders.find((f) => f.id === activeFolderId) ?? null : null
  const activeFolderAssetSet = useMemo(
    () => (activeFolder ? new Set(normalizeFolderAssetIds(activeFolder)) : null),
    [activeFolder]
  )

  const filteredAssets = project.assets.filter((a) => {
    const isHidden = hiddenSet.has(a.id)
    if (isHidden && !showHiddenMedia) return false
    if (activeFolderAssetSet && !activeFolderAssetSet.has(a.id)) return false
    if (mediaFilter !== 'all' && a.kind !== mediaFilter) return false
    const q = searchQuery.trim().toLowerCase()
    if (!q) return true
    if (a.name.toLowerCase().includes(q.replace(/"/g, ''))) return true
    if (aiSearchIds && aiSearchIds.has(a.id)) return true
    return false
  })

  const grade = selectedClip?.grade ?? defaultColorGrade()

  const orderedTrackLabels = [
    ...project.videoTracks.map((t, i) => ({ track: t, label: `V${i + 1}`, index: i })).reverse(),
    ...project.audioTracks.map((t, i) => ({ track: t, label: `A${i + 1}`, index: i }))
  ]

  const a1TrackId = project.audioTracks[0]?.id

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
        if (paths.length > 0) void importFiles(paths)
      }}
    >
      <header
        className={`titlebar ${isWindowsPlatform ? '' : 'titlebar-no-win-overlay'} ${
          magicStage === 'looking' ||
          magicStage === 'analyzing' ||
          magicStage === 'thinking' ||
          magicStage === 'editing'
            ? 'magic-working'
            : ''
        }`}
        data-swarm-zone="topbar"
      >
        <div className="tab-strip">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                className={`tab-pill ${isActive ? 'active' : ''}`}
                onClick={() => switchTab(tab.id)}
                title={tab.filePath || `${tab.title} (unsaved)`}
              >
                <FolderOpenIcon size={12} />
                <span className="tab-title">{tab.title}</span>
                {tab.dirty && <span className="tab-dirty-dot" title="Unsaved changes" />}
                <button
                  type="button"
                  className="tab-close"
                  onClick={(e) => {
                    e.stopPropagation()
                    closeTab(tab.id)
                  }}
                  title="Close tab"
                >
                  ×
                </button>
              </div>
            )
          })}
          <button
            type="button"
            className="tab-add-btn"
            onClick={() => createNewTab()}
            title="New project tab (Ctrl+N)"
          >
            +
          </button>
          <button className="tool-btn" onClick={() => void handleOpenRoom()} title={`${tr.open} .room (Ctrl+O)`}>
            {tr.open}
          </button>
          <button className="tool-btn" onClick={() => void handleSaveRoom(false)} title={`${tr.save} .room (Ctrl+S)`}>
            {tr.save}
          </button>
          {projectPath && (
            <span className="autosave-indicator mono" title={projectPath}>
              {activeDirty ? tr.autoSaving : lastSavedAt ? `${tr.savedAt} ${formatClock(lastSavedAt)}` : tr.synced}
            </span>
          )}
        </div>

        <div className="titlebar-actions">
          <div
            className="gpu-badge mono"
            title={
              engineStatus?.addonLoaded
                ? `${engineStatus.deviceName} [${engineStatus.backendName}]${engineStatus.audioAvailable ? ' · WASAPI' : ''}`
                : engineStatus?.gpuError || 'wgpu-native WGSL + FFmpeg 9.1 LGPL + WASAPI'
            }
          >
            <span className={`gpu-dot ${engineStatus?.addonLoaded && engineStatus?.gpuAvailable ? '' : 'warn'}`} />
            <span className="gpu-badge-full">
              {engineStatus?.addonLoaded
                ? `${engineStatus.deviceName} [${engineStatus.backendName}]${engineStatus.audioAvailable ? ' · WASAPI' : ''}`
                : 'Loading native engine...'}
            </span>
            <span className="gpu-badge-short">GPU</span>
          </div>

          <button
            className="pill-btn titlebar-theme-btn"
            onClick={() => {
              const order: ThemeMode[] = ['dark', 'grey', 'amber', 'light', 'system']
              handleChangeTheme(order[(order.indexOf(theme) + 1) % order.length])
            }}
            title="Cycle 5 themes (dark / grey / amber / light / system)"
          >
            <span className="titlebar-theme-prefix">{tr.themeLabel}: </span>
            {theme === 'dark'
              ? tr.themeDark
              : theme === 'grey'
                ? tr.themeGrey
                : theme === 'amber'
                  ? tr.themeAmber
                  : theme === 'light'
                    ? tr.themeLight
                    : `${tr.themeSystem} (${resolvedTheme})`}
          </button>

          <button
            className="pill-btn mono"
            onClick={() => setShowMcpModal(true)}
            title={`Configure local ${mcpStatus?.toolCount ?? 65}-tool full-software MCP Server (:${mcpStatus?.port || 47920})`}
          >
            <span className={`gpu-dot ${mcpStatus?.running ? '' : 'warn'}`} />
            <span>
              MCP {mcpStatus?.toolCount ?? 65}
              <span className="titlebar-mcp-port"> · :{mcpStatus?.port || 47920}</span>
              {mcpStatus && mcpStatus.clients.length > 0 ? ` (${mcpStatus.clients.length})` : ''}
            </span>
          </button>

          <button
            className={`pill-btn ${showHealthModal ? 'active' : ''}`}
            onClick={() => setShowHealthModal(true)}
            title="Run 7-point Project Health Check & one-click safe auto-fix"
          >
            <span>{tr.health}</span>
          </button>

          {(() => {
            const isWorking =
              magicStage === 'looking' ||
              magicStage === 'analyzing' ||
              magicStage === 'thinking' ||
              magicStage === 'editing'
            const stageFallback =
              magicStage === 'looking'
                ? ex.magicStatusLooking
                : magicStage === 'analyzing'
                  ? ex.magicStatusAnalyzing
                  : magicStage === 'thinking'
                    ? ex.magicStatusThinking
                    : magicStage === 'editing'
                      ? ex.magicStatusEditing
                      : ''
            const liveVerb = magicActivity || stageFallback
            return (
              <div className="magic-btn-wrap">
                <span className={`magic-activity-stream ${isWorking && liveVerb ? 'visible' : ''}`} title={liveVerb}>
                  {liveVerb}
                </span>
                <button
                  data-magic-anchor="magic-button"
                  className={`pill-btn magic-live-btn ${showMagicBar ? 'active' : ''} ${isWorking ? 'is-working' : ''} ${isWorking && magicBtnHover ? 'is-stop' : ''}`}
                  style={{ '--magic-accent': magicColor } as React.CSSProperties}
                  onMouseEnter={() => {
                    if (isWorking) setMagicBtnHover(true)
                  }}
                  onMouseLeave={() => setMagicBtnHover(false)}
                  onClick={() => {
                    if (isWorking) {
                      handleAbortMagic()
                    } else {
                      setMagicNote(null)
                      setShowMagicBar((v) => !v)
                    }
                  }}
                  title={
                    isWorking
                      ? `${ex.magicStop} ${magicWorker} (Esc)`
                      : 'Open Magic AI Command Bar with @mentions, Draft Diff & Magic Show (Ctrl+K)'
                  }
                >
                  {isWorking ? (
                    magicBtnHover ? (
                      <>
                        <span className="magic-stop-dot" />
                        <span>{ex.magicStop}</span>
                      </>
                    ) : (
                      <>
                        <span className="magic-spinner" />
                        <span className="magic-worker-label">{magicWorker}</span>
                      </>
                    )
                  ) : (
                    <>
                      <SparkIcon />
                      <span>{tr.magicAi}</span>
                      <span className="mono titlebar-kbd-hint" style={{ opacity: 0.65, fontSize: 10 }}>Ctrl+K</span>
                    </>
                  )}
                </button>
              </div>
            )
          })()}

          <button
            className="pill-btn"
            disabled={autoEditBusy}
            onClick={() => void handleAutoEdit()}
            title="Build an automatic beat-synced cut from library media (local STFT + 7-dim quality)"
          >
            <SparkIcon />
            <span>{autoEditBusy ? tr.cutting : tr.autoEdit}</span>
          </button>

          <button
            className={`tool-btn titlebar-settings-btn ${showSettings ? 'active' : ''}`}
            onClick={() => setShowSettings((v) => !v)}
            title={`${tr.settings} (Ctrl+,)`}
          >
            <span>⚙</span>
            <span className="titlebar-settings-label">{tr.settings}</span>
          </button>

          <button
            className="tool-btn mono"
            style={{ padding: '0 7px' }}
            onClick={() => setShowShortcuts(true)}
            title={`${tr.shortcuts} (?)`}
          >
            ?
          </button>

          <button className="pill-btn prominent" onClick={() => setShowExport(true)}>
            {tr.exportBtn}
          </button>
        </div>
      </header>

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
        <aside
          className="library-pane"
          data-swarm-zone="media"
          data-magic-anchor="library"
          style={{
            width: libWidth,
            outline: dragHover ? '2px solid var(--accent)' : 'none',
            outlineOffset: -2
          }}
        >
          <div className="pane-header">
            <span className="section-label">
              {tr.mediaHeader}{project.assets.length > 0 ? ` (${filteredAssets.length}/${project.assets.length})` : ''}
            </span>
            <div className="library-header-actions">
              <button
                type="button"
                className={`tool-btn library-cases-btn ${showCases ? 'active' : ''}`}
                onClick={() => setShowCases(true)}
                title={tr.browseCasesCta}
              >
                {tr.casesBtn}
              </button>
              <button
                type="button"
                className="tool-btn"
                onClick={() => void handleLoadSamples()}
                title="Load built-in MiniMax H3 & H3-Image demo media"
              >
                {tr.demo}
              </button>
              <button
                type="button"
                className="tool-btn active"
                onClick={() => void window.openEditroom?.openImportDialog().then(importFiles)}
                title={`${tr.importBtn} (Ctrl+I)`}
              >
                {tr.importBtn}
              </button>
            </div>
          </div>

          <input
            className="search-box"
            placeholder={tr.searchPlaceholder}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />

          {project.assets.length > 0 && (
            <div className="media-filter-bar">
              {(
                [
                  ['all', tr.filterAll],
                  ['video', tr.filterVideo],
                  ['image', tr.filterImage],
                  ['audio', tr.filterAudio]
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  className={`media-filter-pill ${mediaFilter === k ? 'active' : ''}`}
                  onClick={() => setMediaFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* Media folders & hidden toggle bar */}
          <div className="media-folder-bar">
            <button
              type="button"
              className={`media-folder-pill ${activeFolderId === null ? 'active' : ''}`}
              onClick={() => setActiveFolderId(null)}
            >
              {tr.allItems}
            </button>
            {folders.map((f) => {
              const count = normalizeFolderAssetIds(f).length
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`media-folder-pill ${activeFolderId === f.id ? 'active' : ''}`}
                  onClick={() => setActiveFolderId(activeFolderId === f.id ? null : f.id)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    openFolderContextMenu(f, e.clientX, e.clientY)
                  }}
                  title={`${f.name} (${count}) — Right-click to rename or delete`}
                >
                  <span>{f.name}</span>
                  <span className="mono" style={{ opacity: 0.65 }}>{count}</span>
                </button>
              )
            })}
            <button
              type="button"
              className="media-folder-pill"
              onClick={() => {
                setFolderDraftMode({ kind: 'create' })
                setFolderDraftName('')
              }}
              title="Create new media folder"
            >
              {tr.newFolder}
            </button>
            {hiddenSet.size > 0 && (
              <button
                type="button"
                className={`media-folder-pill hidden-toggle ${showHiddenMedia ? 'active' : ''}`}
                onClick={() => setShowHiddenMedia((v) => !v)}
                title="Show / hide hidden media items"
              >
                {tr.hiddenItems} ({hiddenSet.size})
              </button>
            )}
          </div>

          {folderDraftMode && (
            <div className="media-folder-input-row">
              <input
                type="text"
                autoFocus
                className="inspector-input"
                style={{ flex: 1, minWidth: 0 }}
                placeholder={folderDraftMode.kind === 'rename' ? 'Rename folder...' : 'New folder name...'}
                value={folderDraftName}
                onChange={(e) => setFolderDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    handleCommitFolderDraft()
                  } else if (e.key === 'Escape') {
                    setFolderDraftMode(null)
                    setFolderDraftName('')
                  }
                }}
              />
              <button type="button" className="tool-btn active" style={{ height: 24, padding: '0 7px' }} onClick={handleCommitFolderDraft}>
                OK
              </button>
              <button
                type="button"
                className="tool-btn"
                style={{ height: 24, padding: '0 6px' }}
                onClick={() => {
                  setFolderDraftMode(null)
                  setFolderDraftName('')
                }}
              >
                ✕
              </button>
            </div>
          )}

          <div className="media-grid" data-magic-anchor="library-list">
            {filteredAssets.length === 0 ? (
              <div style={{ gridColumn: '1 / -1', color: 'var(--text-faint)', padding: '24px 8px', textAlign: 'center', lineHeight: 1.6 }}>
                {project.assets.length === 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <div>{tr.dropMediaHint}</div>
                    <div className="empty-cta-stack">
                      <button
                        type="button"
                        className="pill-btn prominent"
                        onClick={() => setShowCases(true)}
                        title={ex.casesModalSubtitle}
                      >
                        <SparkIcon />
                        <span>{tr.browseCasesCta}</span>
                      </button>
                      <button
                        type="button"
                        className="pill-btn"
                        onClick={() => void handleLoadSamples()}
                        title="Load built-in MiniMax H3 & H3-Image sample media pack"
                      >
                        {tr.loadDemoMedia}
                      </button>
                    </div>
                  </div>
                ) : (
                  tr.noMatchingMedia
                )}
              </div>
            ) : (
              filteredAssets.map((a) => {
                const durSec = Math.max(0, Math.floor(a.duration || 0))
                const durLabel = `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}`
                const isHidden = hiddenSet.has(a.id)
                const metaTitle =
                  a.kind === 'image'
                    ? `${a.name} (${a.width}×${a.height}) — Double-click to add, Right-click to organize`
                    : `${a.name} (${durLabel}${a.width ? ` · ${a.width}×${a.height}` : ''}) — Double-click to add, Right-click to organize`
                return (
                  <div
                    key={a.id}
                    data-magic-asset-id={a.id}
                    draggable
                    onDragStart={(e) => {
                      draggingAssetRef.current = a
                      e.dataTransfer.setData('application/x-openeditroom-asset', a.id)
                      e.dataTransfer.effectAllowed = 'copy'
                    }}
                    onDragEnd={() => {
                      draggingAssetRef.current = null
                    }}
                    className={`media-card ${isHidden ? 'is-hidden' : ''}`}
                    onDoubleClick={() => appendAssetToTimeline(a)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      openMediaContextMenu(a, e.clientX, e.clientY)
                    }}
                    title={metaTitle}
                  >
                    <div
                      className="media-thumb"
                      style={
                        thumbs[a.id]
                          ? undefined
                          : {
                              background:
                                a.kind === 'audio'
                                  ? 'linear-gradient(135deg,#244d35,#132319)'
                                  : 'linear-gradient(135deg,#2b3a4a,#141920)'
                            }
                      }
                    >
                      {thumbs[a.id] && <img className="media-thumb-img" src={thumbs[a.id]} alt={a.name} draggable={false} />}
                      {isHidden ? (
                        <span className="media-badge-tl mono">HIDDEN</span>
                      ) : assetBpm[a.id] ? (
                        <span className="media-badge-tl bpm mono">{assetBpm[a.id]} BPM</span>
                      ) : a.kind === 'image' ? (
                        <span className="media-badge-tl mono">IMG</span>
                      ) : a.kind === 'audio' ? (
                        <span className="media-badge-tl mono">AUD</span>
                      ) : null}
                      <button
                        className="media-add-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          appendAssetToTimeline(a)
                        }}
                        title="Add to timeline"
                      >
                        +
                      </button>
                      {a.kind !== 'image' && <span className="media-duration mono">{durLabel}</span>}
                    </div>
                    <span className="media-name">{a.name}</span>
                  </div>
                )
              })
            )}
          </div>
        </aside>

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

        <main className="preview-pane" data-swarm-zone="preview">
          <div ref={viewerStageRef} className="viewer-stage">
            <div className="viewer-stage-controls">
              <button
                type="button"
                className={`tool-btn ${showGuides ? 'active' : ''}`}
                style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                onClick={() => setShowGuides((v) => !v)}
                title={ex.guidesBtn}
              >
                ⊞ {ex.guidesBtn}
              </button>
              <button
                type="button"
                className={`tool-btn ${overlayEnabled ? 'active' : ''}`}
                style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                onClick={() => setOverlayEnabled((v) => !v)}
                title={ex.overlayBtn}
              >
                ✥ {ex.overlayBtn}
              </button>
            </div>
            <div
              className="viewer-canvas-wrap"
              data-magic-anchor="viewer"
              style={{ width: viewerCssSize.w, height: viewerCssSize.h }}
            >
              <canvas
                ref={previewCanvasRef}
                width={computePreviewRenderSize(project.width, project.height).w}
                height={computePreviewRenderSize(project.width, project.height).h}
                className="viewer-frame"
                style={{ width: viewerCssSize.w, height: viewerCssSize.h }}
              />
              <ViewerOverlay
                width={viewerCssSize.w}
                height={viewerCssSize.h}
                selectedClip={selectedClip}
                showGuides={showGuides}
                overlayEnabled={overlayEnabled}
                onUpdateClipLive={updateSelectedClipLive}
                onCommit={commitLive}
                labels={{
                  guides: ex.guidesBtn,
                  overlay: ex.overlayBtn,
                  maskMode: ex.overlayMask,
                  transformMode: ex.overlayTransform,
                  resetHint: tr.reset
                }}
              />
            </div>
          </div>

          <div className="transport-bar">
            <div className="transport-tc-group">
              <span ref={tcDomRef} className="timecode-main mono">
                00:00:00:00
              </span>
              <span className="timecode-total mono">/ {formatTimecode(totalDur, project.fps)}</span>
              {shuttleRate !== 0 && shuttleRate !== 1 && (
                <span className="shuttle-badge mono">{shuttleRate > 0 ? `${shuttleRate}×` : `${shuttleRate}×`}</span>
              )}
            </div>

            <button className="play-btn" onClick={() => void togglePlayback()} title="Play / Pause (Space, J/K/L Shuttle)">
              {isPlaying ? <PauseIcon /> : <PlayIcon />}
            </button>

            <div className="transport-right-group">
              <div className="meter-wrap" title="Master L/R Peak Meter (WASAPI 48kHz)">
                <div className="meter-bar">
                  <div ref={meterLRef} className="meter-fill" style={{ height: '0%' }} />
                </div>
                <div className="meter-bar">
                  <div ref={meterRRef} className="meter-fill" style={{ height: '0%' }} />
                </div>
              </div>
              <span className="tool-btn active mono transport-res-badge">
                {project.width}×{project.height}
              </span>
            </div>
          </div>
        </main>

        <aside className="inspector-pane" data-swarm-zone="inspector" data-magic-anchor="inspector">
          <div className="pane-header">
            <span
              className="inspector-header-title"
              title={
                selectedClipIds.size > 1
                  ? `${selectedClipIds.size} Clips Selected`
                  : selectedClip
                    ? selectedClip.kind === 'text'
                      ? 'Title'
                      : selectedClip.kind === 'solid'
                        ? 'Solid'
                        : project.assets.find((a) => a.id === selectedClip.assetID)?.name ?? 'Clip'
                    : tr.sequence
              }
            >
              {selectedClipIds.size > 1
                ? `${selectedClipIds.size} Clips Selected`
                : selectedClip
                  ? selectedClip.kind === 'text'
                    ? 'Title'
                    : selectedClip.kind === 'solid'
                      ? 'Solid'
                      : project.assets.find((a) => a.id === selectedClip.assetID)?.name ?? 'Clip'
                  : tr.sequence}
            </span>
            <span className="mono" style={{ color: 'var(--text-faint)', fontSize: 10, flexShrink: 0 }}>
              {selectedClip
                ? selectedClip.kind === 'text'
                  ? 'Title Overlay'
                  : selectedClip.kind === 'solid'
                    ? 'Solid Color'
                    : '32³ WGSL LUT'
                : `${project.fps} fps`}
            </span>
          </div>

          <div className="inspector-body">
            {!selectedClip ? (
              <>
                <div className="inspector-section" style={{ color: 'var(--text-dim)', lineHeight: 1.7 }}>
                  <div className="section-label" style={{ marginBottom: 6 }}>{tr.sequence}</div>
                  <div className="mono" style={{ fontSize: 11 }}>Frame: {project.width} × {project.height}</div>
                  <div className="mono" style={{ fontSize: 11 }}>Rate: {project.fps} fps</div>
                  <div className="mono" style={{ fontSize: 11 }}>Clips: {project.clips.length}</div>
                  {(project.inPoint !== undefined || project.outPoint !== undefined) && (
                    <div className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>
                      Range: {(project.inPoint ?? 0).toFixed(2)}s – {(project.outPoint ?? totalDur).toFixed(2)}s
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: 'var(--text-faint)', marginTop: 6 }}>{tr.noClipHint}</div>
                </div>

                <InspectorCaptions
                  project={project}
                  projectName={projectTitle}
                  language={language}
                  playheadRef={playheadRef}
                  onMutateProject={mutateProject}
                  onLiveProject={liveProject}
                  onCommit={commitLive}
                  onSeek={(t) => seekTo(t)}
                  onToast={(msg) => showToast(msg, 2600)}
                />
              </>
            ) : (
              <>
                {/* Collapsible Captions quick access at top of Inspector */}
                <div>
                  <button
                    type="button"
                    className="inspector-captions-toggle"
                    onClick={() => setShowInspectorCaptions((v) => !v)}
                  >
                    <span className="section-label" style={{ color: 'inherit' }}>
                      {tr.captions} {project.captions ? (project.captions.hidden ? '(Hidden)' : '(On)') : '(Off)'}
                    </span>
                    <span className="mono" style={{ fontSize: 10 }}>{showInspectorCaptions ? '▾' : '▸'}</span>
                  </button>
                  {showInspectorCaptions && (
                    <div style={{ marginTop: 10 }}>
                      <InspectorCaptions
                        project={project}
                        projectName={projectTitle}
                        language={language}
                        playheadRef={playheadRef}
                        onMutateProject={mutateProject}
                        onLiveProject={liveProject}
                        onCommit={commitLive}
                        onSeek={(t) => seekTo(t)}
                        onToast={(msg) => showToast(msg, 2600)}
                      />
                    </div>
                  )}
                </div>

                {selectedClip.kind === 'text' && (
                  <TextInspectorSection
                    clip={selectedClip}
                    language={language}
                    onUpdateClipLive={updateSelectedClipLive}
                    onCommit={commitLive}
                  />
                )}

                {selectedClip.kind === 'solid' && (
                  <SolidInspectorSection
                    clip={selectedClip}
                    language={language}
                    onUpdateClipLive={updateSelectedClipLive}
                    onCommit={commitLive}
                  />
                )}

                {selectedClip.kind !== 'text' && selectedClip.kind !== 'audio' && (
                  <>
                    <div>
                      <div
                        className="section-label"
                        style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                      >
                        <span>{tr.gradeHeader}</span>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className={`tool-btn ${grade.off ? 'active' : ''}`}
                            style={{
                              height: 18,
                              fontSize: 10,
                              padding: '0 6px',
                              borderColor: grade.off ? 'var(--accent)' : undefined,
                              color: grade.off ? 'var(--accent)' : undefined
                            }}
                            onClick={() => updateSelectedGrade({ off: !grade.off }, true)}
                            title="A/B Bypass color grade comparison"
                          >
                            {grade.off ? `${tr.abBypass} Off` : tr.abBypass}
                          </button>
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                            onClick={() => updateSelectedGrade(defaultColorGrade(), true)}
                            title="Reset color grade to neutral"
                          >
                            {tr.reset}
                          </button>
                        </div>
                      </div>
                      <div className="wheels-row">
                        <ColorWheel
                          label={tr.shadows}
                          value={grade.shadows}
                          onChange={(pt) => updateSelectedGrade({ shadows: pt })}
                          onCommit={commitLive}
                        />
                        <ColorWheel
                          label={tr.midtones}
                          value={grade.midtones}
                          onChange={(pt) => updateSelectedGrade({ midtones: pt })}
                          onCommit={commitLive}
                        />
                        <ColorWheel
                          label={tr.highlights}
                          value={grade.highlights}
                          onChange={(pt) => updateSelectedGrade({ highlights: pt })}
                          onCommit={commitLive}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="param-row">
                        <span style={{ color: 'var(--text-dim)' }}>{tr.exposure}</span>
                        <input
                          type="range"
                          min={-2}
                          max={2}
                          step={0.05}
                          value={grade.exposure}
                          onChange={(e) => updateSelectedGrade({ exposure: Number(e.target.value) })}
                          onMouseUp={commitLive}
                        />
                        <span className="param-val mono">
                          {grade.exposure >= 0 ? `+${grade.exposure.toFixed(2)}` : grade.exposure.toFixed(2)}
                        </span>
                      </div>
                      <div className="param-row">
                        <span style={{ color: 'var(--text-dim)' }}>{tr.contrast}</span>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={1}
                          value={grade.contrast}
                          onChange={(e) => updateSelectedGrade({ contrast: Number(e.target.value) })}
                          onMouseUp={commitLive}
                        />
                        <span className="param-val mono">{grade.contrast}</span>
                      </div>
                      <div className="param-row">
                        <span style={{ color: 'var(--text-dim)' }}>{tr.saturate}</span>
                        <input
                          type="range"
                          min={-100}
                          max={100}
                          step={1}
                          value={grade.saturation}
                          onChange={(e) => updateSelectedGrade({ saturation: Number(e.target.value) })}
                          onMouseUp={commitLive}
                        />
                        <span className="param-val mono">{grade.saturation}</span>
                      </div>
                      <div className="param-row">
                        <span style={{ color: 'var(--text-dim)' }}>{tr.temp}</span>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={1}
                          value={grade.temperature}
                          onChange={(e) => updateSelectedGrade({ temperature: Number(e.target.value) })}
                          onMouseUp={commitLive}
                        />
                        <span className="param-val mono">{grade.temperature}</span>
                      </div>
                      <div className="param-row">
                        <span style={{ color: 'var(--text-dim)' }}>{tr.tint}</span>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={1}
                          value={grade.tint}
                          onChange={(e) => updateSelectedGrade({ tint: Number(e.target.value) })}
                          onMouseUp={commitLive}
                        />
                        <span className="param-val mono">{grade.tint}</span>
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <div className="section-label" style={{ marginBottom: 8 }}>{tr.fadeAndTransition}</div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.fadeIn}</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.min(5, selectedClip.duration)}
                      step={0.05}
                      value={selectedClip.fadeIn}
                      onChange={(e) => updateSelectedClip({ fadeIn: Number(e.target.value) })}
                    />
                    <span className="param-val mono">{selectedClip.fadeIn.toFixed(2)}s</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.fadeOut}</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.min(5, selectedClip.duration)}
                      step={0.05}
                      value={selectedClip.fadeOut}
                      onChange={(e) => updateSelectedClip({ fadeOut: Number(e.target.value) })}
                    />
                    <span className="param-val mono">{selectedClip.fadeOut.toFixed(2)}s</span>
                  </div>
                  {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') && (
                    <div className="param-row">
                      <span style={{ color: 'var(--text-dim)' }}>{tr.volume}</span>
                      <input
                        type="range"
                        min={-60}
                        max={12}
                        step={0.5}
                        value={selectedClip.gainDB}
                        onChange={(e) => updateSelectedClip({ gainDB: Number(e.target.value) })}
                      />
                      <span className="param-val mono">{selectedClip.gainDB.toFixed(1)}dB</span>
                    </div>
                  )}
                </div>

                <InspectorEffects
                  clip={selectedClip}
                  grade={grade}
                  language={language}
                  histogram64={histogram64}
                  scopes={videoScopes}
                  scopeMode={scopeMode}
                  onScopeModeChange={setScopeMode}
                  onUpdateGrade={(patch) => updateSelectedGrade(patch)}
                  onUpdateClipLive={updateSelectedClipLive}
                  onCommit={commitLive}
                />
              </>
            )}
          </div>
        </aside>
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
        <div className="timeline-toolbar">
          <div className="tool-group">
            <button className={`tool-btn ${tool === 'select' ? 'active' : ''}`} onClick={() => setTool('select')} title="Select (V)">
              <SelectIcon />
            </button>
            <button className={`tool-btn ${tool === 'blade' ? 'active' : ''}`} onClick={() => setTool('blade')} title="Blade (C)">
              <BladeIcon />
            </button>
            <button
              className="tool-btn"
              onClick={() =>
                mutateProject((prev) =>
                  splitProjectAt(
                    prev,
                    playheadRef.current,
                    selectedClipIds.size > 0 ? selectedClipIds : selectedClipId ? new Set([selectedClipId]) : undefined
                  )
                )
              }
              title="Split at playhead (B)"
            >
              {tr.split}
            </button>
            <button
              className="tool-btn"
              disabled={selectedClipIds.size === 0 && !selectedClipId}
              onClick={() => {
                const targets = selectedClipIds.size > 0 ? selectedClipIds : selectedClipId ? new Set([selectedClipId]) : new Set<string>()
                if (targets.size === 0) return
                handleDeleteClips(targets, false)
              }}
              title="Delete (Del / Shift+Del for Ripple)"
            >
              {tr.deleteBtn}
            </button>
            <button className="tool-btn" onClick={doUndo} title="Undo (Ctrl+Z)">{tr.undo}</button>
            <button className="tool-btn" onClick={doRedo} title="Redo (Ctrl+Shift+Z)">{tr.redo}</button>

            <span className="tool-sep" />

            <button className="tool-btn" data-magic-anchor="add-title" onClick={handleAddTitle} title="Add text title at playhead">
              {tr.addTitle}
            </button>
            <button className="tool-btn" data-magic-anchor="add-solid" onClick={handleAddSolid} title="Add solid color clip at playhead">
              {tr.addSolid}
            </button>
            <button className="tool-btn mono" onClick={() => handleAddTrack('video')} title="Add new video track">
              + V
            </button>
            <button className="tool-btn mono" onClick={() => handleAddTrack('audio')} title="Add new audio track">
              + A
            </button>
            <button className="tool-btn" onClick={handleCloseGaps} title="Close all empty gaps on unlocked tracks">
              {tr.closeGaps}
            </button>
            <button
              className="tool-btn"
              disabled={silenceCutBusy}
              onClick={() => void handleRemoveSilences(selectedClipId ?? undefined)}
              title="Detect & ripple-cut audio silences (-36dB, >=0.45s)"
            >
              {silenceCutBusy ? tr.cutting : tr.cutSilences}
            </button>
          </div>

          <div className="tool-group">
            <div className="timeline-zoom-group" title="Timeline zoom (Ctrl+Wheel or Z to Fit)">
              <button
                type="button"
                className="tool-btn mono"
                style={{ padding: '0 6px' }}
                onClick={() => setTimelinePps((p) => Math.max(12, Math.round(p / 1.35)))}
                title="Zoom Out"
              >
                −
              </button>
              <input
                type="range"
                className="timeline-zoom-slider"
                min={12}
                max={360}
                step={2}
                value={Math.min(360, Math.round(timelinePps))}
                onChange={(e) => setTimelinePps(Number(e.target.value))}
              />
              <button
                type="button"
                className="tool-btn mono"
                style={{ padding: '0 6px' }}
                onClick={() => setTimelinePps((p) => Math.min(600, Math.round(p * 1.35)))}
                title="Zoom In"
              >
                +
              </button>
              <button
                type="button"
                className="tool-btn"
                onClick={() => setFitSignal((v) => v + 1)}
                title="Zoom to Fit full timeline (Z)"
              >
                {tr.fit}
              </button>
            </div>
            <span className="tool-sep" />
            <button className={`tool-btn ${stripMode ? 'active' : ''}`} onClick={() => setStripMode((v) => !v)}>{tr.strip}</button>
            <button className={`tool-btn ${snapOn ? 'active' : ''}`} onClick={() => setSnapOn((v) => !v)} title="Toggle Snapping (S)">{tr.snap}</button>
            <button className={`tool-btn ${stickyOn ? 'active' : ''}`} onClick={() => setStickyOn((v) => !v)} title="Toggle Sticky Edges (R)">{tr.sticky}</button>
          </div>
        </div>

        <div className="timeline-body">
          <div className="track-headers">
            {orderedTrackLabels.map(({ track, label, index }) => {
              const isEmpty = !project.clips.some((c) => c.trackID === track.id)
              const canDelete = index > 0 && (isEmpty || index >= 2)
              const isDucked = Boolean(track.duckUnder)

              return (
                <div key={track.id} className={`track-header-row ${track.locked ? 'locked' : ''}`}>
                  <span className="mono" style={{ fontWeight: 600, color: track.locked ? 'var(--accent)' : 'var(--text-dim)', fontSize: 11 }}>
                    {label}
                  </span>
                  <div className="track-controls">
                    {track.kind === 'audio' ? (
                      <>
                        <button
                          type="button"
                          className={`track-btn ${track.muted ? 'active' : ''}`}
                          onClick={() =>
                            mutateProject((prev) => ({
                              ...prev,
                              audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, muted: !t.muted } : t))
                            }))
                          }
                          title="Mute track"
                        >
                          M
                        </button>
                        <button
                          type="button"
                          className={`track-btn ${track.solo ? 'active' : ''}`}
                          onClick={() =>
                            mutateProject((prev) => ({
                              ...prev,
                              audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, solo: !t.solo } : t))
                            }))
                          }
                          title="Solo track"
                        >
                          S
                        </button>
                        {index > 0 && a1TrackId && (
                          <button
                            type="button"
                            className={`track-btn ${isDucked ? 'duck-on' : ''}`}
                            onClick={() =>
                              mutateProject((prev) => ({
                                ...prev,
                                audioTracks: prev.audioTracks.map((t) =>
                                  t.id === track.id
                                    ? { ...t, duckUnder: t.duckUnder ? undefined : a1TrackId, duckDB: t.duckDB || -12 }
                                    : t
                                )
                              }))
                            }
                            title={isDucked ? `Ducking under A1 (${track.duckDB}dB) — click to turn off` : 'Auto-duck this track under A1'}
                          >
                            Duck
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        className={`track-btn ${track.hidden ? 'active' : ''}`}
                        onClick={() =>
                          mutateProject((prev) => ({
                            ...prev,
                            videoTracks: prev.videoTracks.map((t) => (t.id === track.id ? { ...t, hidden: !t.hidden } : t))
                          }))
                        }
                        title={track.hidden ? 'Show track' : 'Hide track'}
                      >
                        {track.hidden ? 'Off' : 'Eye'}
                      </button>
                    )}

                    <button
                      type="button"
                      className={`track-btn ${track.locked ? 'locked-on' : ''}`}
                      onClick={() =>
                        mutateProject((prev) =>
                          track.kind === 'video'
                            ? { ...prev, videoTracks: prev.videoTracks.map((t) => (t.id === track.id ? { ...t, locked: !t.locked } : t)) }
                            : { ...prev, audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, locked: !t.locked } : t)) }
                        )
                      }
                      title={track.locked ? 'Unlock track' : 'Lock track'}
                    >
                      L
                    </button>

                    {index > 0 && (
                      <button
                        type="button"
                        className="track-btn danger-hover"
                        disabled={!canDelete}
                        onClick={() => handleDeleteTrack(track)}
                        title={canDelete ? `Delete track ${label}` : 'Empty track first to delete V2/A2'}
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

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
            onMoveOrTrimClip={(clipId, nextStart, nextDuration, nextSourceStart, nextTrackID, stickyDelta) => {
              liveProject((prev) => {
                const orig = prev.clips.find((c) => c.id === clipId)
                if (!orig || isTrackLocked(prev, orig.trackID)) return prev
                const oldEnd = orig.start + orig.duration
                const delta = stickyDelta !== undefined ? (nextStart + nextDuration) - oldEnd : 0
                return {
                  ...prev,
                  clips: prev.clips.map((c) => {
                    if (c.id === clipId) {
                      return {
                        ...c,
                        start: nextStart,
                        duration: nextDuration,
                        sourceStart: nextSourceStart >= 0 ? nextSourceStart : c.sourceStart,
                        trackID: nextTrackID || c.trackID
                      }
                    }
                    if (stickyDelta !== undefined && c.trackID === orig.trackID && !isTrackLocked(prev, c.trackID) && c.start >= oldEnd - 0.02) {
                      return { ...c, start: Math.max(0, c.start + delta) }
                    }
                    return c
                  })
                }
              })
            }}
            onMoveClips={(moves) => {
              const map = new Map(moves.map((m) => [m.clipId, m]))
              liveProject((prev) => ({
                ...prev,
                clips: prev.clips.map((c) => {
                  const mv = map.get(c.id)
                  if (!mv || isTrackLocked(prev, c.trackID)) return c
                  return { ...c, start: Math.max(0, mv.start), trackID: mv.trackID || c.trackID }
                })
              }))
            }}
            onFadeClip={(clipId, side, nextFadeSec) => {
              liveProject((prev) => ({
                ...prev,
                clips: prev.clips.map((c) => {
                  if (c.id !== clipId || isTrackLocked(prev, c.trackID)) return c
                  return side === 'in'
                    ? { ...c, fadeIn: Math.max(0, Math.min(c.duration - c.fadeOut, nextFadeSec)) }
                    : { ...c, fadeOut: Math.max(0, Math.min(c.duration - c.fadeIn, nextFadeSec)) }
                })
              }))
            }}
            onDropAssetAt={handleDropAssetAt}
            onCommitEdit={commitLive}
            onClipContextMenu={openClipContextMenu}
          />
        </div>
      </section>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}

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
            magicHistory: [entry, ...(prev.magicHistory || [])].slice(0, 20)
          }))
          markDirty()
        }}
        onToast={(msg) => showToast(msg, 3200)}
        onMagicStageChange={handleMagicStageEvent}
        onStartShowPlan={(plan) => triggerShowPlan(plan)}
        onMagicNote={(note) => scheduleMagicNote(note, 350)}
      />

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
