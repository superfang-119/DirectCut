// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  AudioTrackMeter,
  DiskFolderScanResult,
  EngineStatus,
  ExportQueueJob,
  McpServerStatus,
  ProjectImportReport,
  StartupActionPayload,
  TranscriptWordItem
} from '../../preload/index.d'
import { ContextMenu } from './components/ContextMenu'
import { AppModalsHost, MODAL_PREFETCH_LOADERS } from './components/AppModalsHost'
import type { ImportWarningLocation } from './components/capcutInterchangeModel'
import { MagicNotePopover } from './components/MagicNotePopover'
import type { FolderDraftMode } from './components/MediaLibraryPane'
import type { GeneratedTakeEntry } from './components/ResourceDockPane'
import type { AudioMeterReadings, SourcePreviewBadge } from './components/PreviewStagePane'
import type { StudioAuditReport } from './components/HealthCheckModal'
import type { SettingsTabId, TimeDisplayStyle } from './components/SettingsModal'
import type { TelaSettingsSubTab } from './components/TelaEngineSettingsTabs'
import { type ResolvedTheme, type ThemeMode } from './components/TopTitleBar'
import { AppShell, type ShellActionToast } from './shell/AppShell'
import type { CommandPaletteAction } from './shell/CommandPalette'
import type { NotificationLevel, ShellNotificationItem } from './shell/NotificationCenter'
import {
  SHELL_STAGES,
  getStageDef,
  getStageLabel,
  getStageOfSubMode,
  getSubModeLabel,
  getVisibleStages,
  getVisibleSubModes,
  isAiSubMode,
  loadStageSubModeMemory,
  loadStoredDefaultStartInEdit,
  loadStoredDensity,
  loadStoredEditOnlyMode,
  recallProjectStage,
  rememberProjectStage,
  resolveInitialLaunchRoute,
  saveStageSubModeMemory,
  saveStoredDefaultStartInEdit,
  saveStoredDensity,
  saveStoredEditOnlyMode,
  type ShellStageId,
  type ShellSubModeId,
  type UiDensity
} from './shell/stages'
import { useGlobalShortcuts } from './shell/useGlobalShortcuts'
import { useStudioWorkspace } from './stages/useStudioWorkspace'
import type { VideoPreviewTarget } from './stages/videoStageTypes'
import type { TelaShowcaseStudioRequest } from '../../shared/telaShowcaseCatalog'
import type { ProjectAuditReport } from './studio/studioTypes'
import type {
  TimelineGenerativeInit,
  TimelineGenerativeOpResult,
  TimelineGenerativeRunPayload
} from './studio/components/TimelineGenerativeModal'
import { normalizeFailureCardData } from './studio/components/FailureExplainCard'
import type { GalleryTab } from './components/VisualGalleryModal'
import type { ActiveCanvasCaption, SafeZoneRect, SlipPreviewState } from './components/ViewerOverlay'
import { useContextMenus } from './hooks/useContextMenus'
import { useEditorShortcuts } from './hooks/useEditorShortcuts'
import { useMagicChoreography } from './hooks/useMagicChoreography'
import { useMediaAssets } from './hooks/useMediaAssets'
import { useProjectTabs } from './hooks/useProjectTabs'
import { ProjectSyncCoordinator, registerNativeSyncFlusher } from '../../shared/projectSyncCoordinator'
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
  canMergeClipsInProject,
  closeMainTrackGaps,
  createTimelineInProject,
  defaultCaptionTrack,
  defaultColorGrade,
  defaultTextStyle,
  deleteTimelineInProject,
  effectiveFps,
  getProjectTimelines,
  isFrameQuantizeEnabled,
  isLinkageEnabled,
  isMagneticTimelineEnabled,
  makeDefaultProject,
  makeUuid,
  normalizeFolderAssetIds,
  normalizeLoadedProject,
  normalizeMagicHistory,
  normalizeMediaFolderDiskPath,
  projectDuration,
  renameTimelineInProject,
  resolveOverlapsInProject,
  serializeRoomDocument,
  setProjectFrameQuantize,
  setProjectLinkage,
  setProjectMagneticTimeline,
  snapToFrame,
  splitProjectAt,
  switchTimelineInProject,
  syncActiveTimelineIntoProject,
  type FxPackageManifest,
  type MagicHistoryEntry,
  type MediaAsset,
  type MediaFolder,
  type Project,
  type ScopeMode,
  type Track,
  type UndoAmendMeta
} from './types/project'
import { WebGL2PreviewPresenter, type PreviewRenderBackend } from './utils/webglPreview'
import { captionPresetStyle } from './components/captionLibraryModel'
import {
  getResolvedShortcuts,
  loadShortcutOverrides,
  rebindShortcut,
  resetAllShortcuts,
  resetOneShortcut,
  SHORTCUT_DEFS,
  type ShortcutActionId
} from './utils/shortcuts'
import type { CrewDeskSession, GpuLockSnapshot } from '../../shared/agentCrewTypes'
import { mapProviderToMagicEngine, resolveShortcutActionId } from '../../shared/mcpBridgeHelpers'
import { MCP_SSOT_TOOL_COUNT } from '../../shared/mcpGeneratedCatalog'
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
import { useCommandPaletteActions } from './hooks/useCommandPaletteActions'
import { useIdlePrefetch } from './hooks/useIdlePrefetch'

// Lightweight pure helpers inlined to avoid pulling PreviewStagePane / studioTypes / i18nStudio into the cold-start main bundle
function buildMediaUrl(filePath: string): string {
  if (!filePath) return ''
  return `studio-media://local?path=${encodeURIComponent(filePath)}`
}

const METER_SEGMENTS = 16
const METER_MIN_DB = -60

function linearToDbfs(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 1e-5) return -96
  return Math.max(-96, Math.min(6, 20 * Math.log10(linear)))
}

function drawLedAudioMeter(canvas: HTMLCanvasElement | null, r: AudioMeterReadings): void {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  ctx.clearRect(0, 0, w, h)

  const padX = 2
  const padY = 2
  const gapY = 3
  const rowH = Math.max(4, Math.floor((h - padY * 2 - gapY) / 2))
  const segGap = 1.5
  const segW = (w - padX * 2 - segGap * (METER_SEGMENTS - 1)) / METER_SEGMENTS

  const dbToNorm = (db: number): number => {
    if (!Number.isFinite(db) || db <= METER_MIN_DB) return 0
    return Math.max(0, Math.min(1, (db - METER_MIN_DB) / (0 - METER_MIN_DB)))
  }

  const channels = [
    { db: r.dbL, holdDb: r.peakHoldDbL, y: padY },
    { db: r.dbR, holdDb: r.peakHoldDbR, y: padY + rowH + gapY }
  ]

  for (const ch of channels) {
    const norm = dbToNorm(ch.db)
    const litCount = Math.round(norm * METER_SEGMENTS)
    const holdNorm = dbToNorm(ch.holdDb)
    const holdIdx = holdNorm > 0.01 ? Math.min(METER_SEGMENTS - 1, Math.floor(holdNorm * METER_SEGMENTS)) : -1

    for (let i = 0; i < METER_SEGMENTS; i++) {
      const segDb = METER_MIN_DB + ((i + 1) / METER_SEGMENTS) * (0 - METER_MIN_DB)
      const x = padX + i * (segW + segGap)
      const isLit = i < litCount
      const isHold = i === holdIdx

      let activeColor = '#2fd675'
      let dimColor = 'rgba(47, 214, 117, 0.14)'
      if (segDb > -3) {
        activeColor = '#ff3b30'
        dimColor = 'rgba(255, 59, 48, 0.16)'
      } else if (segDb > -12) {
        activeColor = '#f5c542'
        dimColor = 'rgba(245, 197, 66, 0.15)'
      }

      ctx.fillStyle = isLit ? activeColor : dimColor
      ctx.fillRect(x, ch.y, segW, rowH)

      if (isHold && !isLit) {
        ctx.fillStyle = segDb > -3 ? '#ff5449' : '#f2f2f5'
        ctx.fillRect(x, ch.y, segW, rowH)
      }
    }
  }
}

// Lazily bound bridges into EditStage modules so App.tsx never statically imports TimelineToolbarAndHeaders or VideoScopesPanel
let paintPerTrackLedMetersImpl: ((tracks?: Record<string, AudioTrackMeter> | null) => void) | null = null
let videoScopeBusImpl: { publishFrame: (rgba: Uint8Array, width: number, height: number) => void } | null = null

function paintPerTrackLedMeters(tracks?: Record<string, AudioTrackMeter> | null): void {
  paintPerTrackLedMetersImpl?.(tracks)
}

// Stage-level lazy loaders (each stage & heavy overlay split into dedicated on-demand async chunks)
let startStagePromise: Promise<typeof import('./stages/StartStage')> | null = null
const loadStartStage = () => (startStagePromise ??= import('./stages/StartStage'))
const loadAssetsStage = () => import('./stages/AssetsStage')
const loadComposeStage = () => import('./stages/ComposeStage')
const loadProduceStage = () => import('./stages/ProduceStage')
const loadDeliverStage = () => import('./stages/DeliverStage')
const loadMusicStage = () => import('./stages/music/MusicStage')
let editStagePromise: Promise<typeof import('./stages/EditStage')> | null = null
const loadEditStage = () =>
  (editStagePromise ??= Promise.all([
    import('./stages/EditStage'),
    import('./components/TimelineToolbarAndHeaders'),
    import('./components/VideoScopesPanel')
  ]).then(([stageMod, headersMod, scopesMod]) => {
    paintPerTrackLedMetersImpl = headersMod.paintPerTrackLedMeters
    videoScopeBusImpl = scopesMod.videoScopeBus
    return stageMod
  }))

function createEagerLazy<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>
): { Component: React.FC<React.ComponentProps<T>>; preload: () => Promise<void> } {
  let Resolved: T | null = null
  let pending: Promise<{ default: T }> | null = null
  const load = (): Promise<{ default: T }> => {
    if (!pending) {
      pending = loader().then((mod) => {
        Resolved = mod.default
        return mod
      })
    }
    return pending
  }
  const LazyComp = React.lazy(load)
  const Component: React.FC<React.ComponentProps<T>> = (props) => {
    const Comp = (Resolved ?? LazyComp) as React.ComponentType<React.ComponentProps<T>>
    return <Comp {...props} />
  }
  return {
    Component,
    preload: () => load().then(() => undefined)
  }
}

const loadCommandPalette = () => import('./shell/CommandPalette')
const loadAgentDownloadConfirmModal = () => import('./components/AgentDownloadConfirmModal')
const loadByoaDirectorDrawer = async () => {
  const [, i18nMod, drawerMod] = await Promise.all([
    // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
    import('./studio/styles/index.css'),
    import('./i18nStudio'),
    import('./studio/components/ByoaDirectorDrawer')
  ])
  const { StudioI18nProvider } = i18nMod
  const { ByoaDirectorDrawer: Drawer } = drawerMod
  const Wrapped: React.FC<React.ComponentProps<typeof Drawer>> = (props) => (
    <StudioI18nProvider lang={props.lang ?? 'zh-CN'}>
      <Drawer {...props} />
    </StudioI18nProvider>
  )
  return { default: Wrapped }
}
const loadUpscaleDrawer = async () => {
  const [, i18nMod, drawerMod] = await Promise.all([
    // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
    import('./studio/styles/index.css'),
    import('./i18nStudio'),
    import('./studio/components/UpscaleDrawer')
  ])
  const { StudioI18nProvider } = i18nMod
  const { UpscaleDrawer: Drawer } = drawerMod
  const Wrapped: React.FC<React.ComponentProps<typeof Drawer>> = (props) => (
    <StudioI18nProvider lang={props.lang ?? 'zh-CN'}>
      <Drawer {...props} />
    </StudioI18nProvider>
  )
  return { default: Wrapped }
}

const startStageLazy = createEagerLazy(() => loadStartStage().then((m) => ({ default: m.StartStage })))
const StartStage = startStageLazy.Component
const AssetsStage = React.lazy(() => loadAssetsStage().then((m) => ({ default: m.AssetsStage })))
const ComposeStage = React.lazy(() => loadComposeStage().then((m) => ({ default: m.ComposeStage })))
const ProduceStage = React.lazy(() => loadProduceStage().then((m) => ({ default: m.ProduceStage })))
const editStageLazy = createEagerLazy(() => loadEditStage().then((m) => ({ default: m.EditStage })))
const EditStage = editStageLazy.Component
const DeliverStage = React.lazy(() => loadDeliverStage().then((m) => ({ default: m.DeliverStage })))
const MusicStage = React.lazy(() => loadMusicStage().then((m) => ({ default: m.MusicStage })))
const VoiceCreatorStage = React.lazy(() => import('./stages/VoiceCreatorStage').then((m) => ({ default: m.VoiceCreatorStage })))
const ImageStage = React.lazy(() => import('./stages/ImageStage').then((m) => ({ default: m.ImageStage })))
const VideoStage = React.lazy(() => import('./stages/VideoStage').then((m) => ({ default: m.VideoStage })))
const CommandPalette = React.lazy(() => loadCommandPalette().then((m) => ({ default: m.CommandPalette })))
const AgentDownloadConfirmModal = React.lazy(() =>
  loadAgentDownloadConfirmModal().then((m) => ({ default: m.AgentDownloadConfirmModal }))
)
const loadDirectorAnnotateOverlay = async () => {
  const [, i18nMod, mod] = await Promise.all([
    // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
    import('./studio/styles/index.css'),
    import('./i18nStudio'),
    import('./studio/components/DirectorAnnotateOverlay')
  ])
  const { StudioI18nProvider } = i18nMod
  const { DirectorAnnotateOverlay: Overlay } = mod
  const Wrapped: React.FC<React.ComponentProps<typeof Overlay>> = (props) => (
    <StudioI18nProvider lang={props.lang ?? 'zh-CN'}>
      <Overlay {...props} />
    </StudioI18nProvider>
  )
  return { default: Wrapped }
}

const loadCrewInboxPopover = async () => {
  const [, i18nMod, mod] = await Promise.all([
    // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
    import('./studio/styles/index.css'),
    import('./i18nStudio'),
    import('./studio/components/CrewInboxPopover')
  ])
  const { StudioI18nProvider } = i18nMod
  const { CrewInboxPopover: Popover } = mod
  const Wrapped: React.FC<React.ComponentProps<typeof Popover>> = (props) => (
    <StudioI18nProvider lang={props.lang ?? 'zh-CN'}>
      <Popover {...props} />
    </StudioI18nProvider>
  )
  return { default: Wrapped }
}

const ByoaDirectorDrawer = React.lazy(loadByoaDirectorDrawer)
const TimelineGenerativeModal = React.lazy(() =>
  import('./studio/components/TimelineGenerativeModal').then((m) => ({ default: m.TimelineGenerativeModal }))
)
const DirectorAnnotateOverlay = React.lazy(loadDirectorAnnotateOverlay)
const CrewInboxPopover = React.lazy(loadCrewInboxPopover)
const UpscaleDrawer = React.lazy(loadUpscaleDrawer)

// Pre-warm ONLY the initial landing stage at module evaluation time so the landing stage chunk loads
// in parallel with initial boot (zero React.lazy post-render waterfall, zero Studio pollution in edit-only mode).
if (typeof window !== 'undefined') {
  const bootEditOnly = Boolean(window.directCut?.initialEditOnlyMode) || loadStoredEditOnlyMode()
  const bootRoute = resolveInitialLaunchRoute(bootEditOnly, loadStoredDefaultStartInEdit())
  if (bootRoute.stage === 'edit') {
    void editStageLazy.preload().catch(() => {})
  } else if (bootRoute.stage === 'start') {
    void startStageLazy.preload().catch(() => {})
    if (!bootEditOnly && bootRoute.subMode === 'mode-home') {
      void Promise.all([
        // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
        import('./studio/styles/index.css'),
        import('./i18nStudio'),
        import('./studio/components/HomeStudioView')
      ]).catch(() => {})
    }
  }
}

// Inspector sub-panel lazy loaders (declared directly so App.tsx does not statically import InspectorPane)
const loadInspectorCaptions = () => import('./components/InspectorCaptions')
const loadInspectorEffects = () => import('./components/InspectorEffects')
const loadMotionPickerPanel = () => import('./components/MotionPickerPanel')

// Lazy-loaded magic overlays (heavy modal chunks live in AppModalsHost)
const loadMagicThinkingOverlay = () => import('./components/MagicThinkingOverlay')
const loadMagicShowOverlay = () => import('./components/MagicShowOverlay')

// Edit-only idle prefetch strictly excludes ALL AI/Studio stage & drawer chunks
const IDLE_PREFETCH_EDIT_ONLY = [
  loadCommandPalette,
  loadInspectorEffects,
  loadMotionPickerPanel,
  loadInspectorCaptions,
  loadMagicThinkingOverlay,
  loadMagicShowOverlay,
  ...MODAL_PREFETCH_LOADERS
] as const

// Full 6-stage idle prefetch prioritizes EditStage, ProduceStage & CommandPalette so Ctrl+4/Ctrl+5/Ctrl+K open instantaneously
const IDLE_PREFETCH_FULL = [
  loadEditStage,
  loadProduceStage,
  loadCommandPalette,
  loadDeliverStage,
  loadInspectorEffects,
  loadMotionPickerPanel,
  loadInspectorCaptions,
  loadMagicThinkingOverlay,
  loadMagicShowOverlay,
  ...MODAL_PREFETCH_LOADERS
] as const

const STAGE_LOADING_FALLBACK = <div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />

const EditStageReadyNotifier: React.FC<{ onReady: () => void }> = ({ onReady }) => {
  const firedRef = useRef(false)
  useEffect(() => {
    if (!firedRef.current) {
      firedRef.current = true
      onReady()
    }
  }, [onReady])
  return null
}

const MagicThinkingOverlay = React.lazy(() =>
  loadMagicThinkingOverlay().then((m) => ({ default: m.MagicThinkingOverlay }))
)
const MagicShowOverlay = React.lazy(() => loadMagicShowOverlay().then((m) => ({ default: m.MagicShowOverlay }))
)

type ShuttleRate = -4 | -2 | -1 | 0 | 1 | 2 | 4

const PREVIEW_MAX_EDGE = 1280
const PREVIEW_MAX_PIXELS = 1280 * 720
const LIVE_SYNC_THROTTLE_MS = 33
const LAYOUT_STORAGE_KEY = 'directcut.layout.v1'
const isWindowsPlatform = typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent)

function loadPersistedLayout(): { libWidth?: number; timelineHeight?: number } {
  try {
    const raw = readBrandStorage(LAYOUT_STORAGE_KEY)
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
  return Math.round(Math.max(240, Math.min(356, vw * 0.27)))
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

function convertProjectAuditToStudioHealthReport(
  audit: ProjectAuditReport | null,
  language: AppLanguage
): StudioAuditReport | null {
  if (!audit) return null
  const zh = language === 'zh-CN'
  const errors: string[] = []
  const warnings: string[] = []

  for (const iss of audit.projectIssues ?? []) {
    const line = `[${iss.code}] ${iss.message}`
    if (iss.severity === 'error') errors.push(line)
    else warnings.push(line)
  }
  for (const row of audit.shots ?? []) {
    for (const iss of row.issues ?? []) {
      const line = `${row.shotCode} [${iss.code}] ${iss.message}`
      if (iss.severity === 'error') errors.push(line)
      else warnings.push(line)
    }
  }

  const totalShots = audit.totalShots ?? 0
  const reusableShots = audit.reusableShots ?? 0
  const blockedShots = audit.blockedShots ?? 0
  const warningShots = audit.warningShots ?? 0
  const aspectRatios = Array.isArray(audit.aspectRatios) ? audit.aspectRatios : []

  const checks: NonNullable<StudioAuditReport['checks']> = [
    {
      name: zh ? '1. 分镜与剧本结构完整性' : '1. Storyboard Structure',
      pass: totalShots > 0,
      severity: totalShots > 0 ? 'info' : 'warning',
      detail: zh
        ? `当前共 ${totalShots} 个分镜镜头，总时长 ${(audit.totalDurationSec ?? 0).toFixed(1)}s`
        : `${totalShots} shot(s), total ${(audit.totalDurationSec ?? 0).toFixed(1)}s`
    },
    {
      name: zh ? '2. 提示词与静态门禁（发射前阻塞项）' : '2. Prompt & Preflight Blockers',
      pass: blockedShots === 0,
      severity: blockedShots === 0 ? 'info' : 'error',
      detail: zh
        ? blockedShots === 0
          ? '0 个阻塞分镜，可直接发起渲染'
          : `${blockedShots} 个分镜存在阻塞问题，需修复后再渲染`
        : blockedShots === 0
          ? 'Zero blocked shots'
          : `${blockedShots} shot(s) blocked before render`
    },
    {
      name: zh ? '3. 活跃 Take 就绪与增量复用率' : '3. Active Takes & Reuse Rate',
      pass: totalShots === 0 || reusableShots > 0,
      severity: totalShots === 0 || reusableShots > 0 ? 'info' : 'warning',
      detail: zh
        ? `已可复用 ${reusableShots}/${totalShots} 镜，就绪待渲 ${audit.readyShots ?? 0} 镜`
        : `${reusableShots}/${totalShots} reusable takes, ${audit.readyShots ?? 0} ready`
    },
    {
      name: zh ? '4. 画幅比例与输出规格一致性' : '4. Aspect Ratio Consistency',
      pass: aspectRatios.length <= 1,
      severity: aspectRatios.length <= 1 ? 'info' : 'warning',
      detail:
        aspectRatios.length <= 1
          ? zh
            ? `画幅统一 (${aspectRatios[0] || '默认'})`
            : `Uniform aspect (${aspectRatios[0] || 'default'})`
          : zh
            ? `存在多种画幅混用：${aspectRatios.join(', ')}`
            : `Mixed aspect ratios: ${aspectRatios.join(', ')}`
    },
    {
      name: zh ? '5. 镜头连戏与警告项巡检' : '5. Continuity & Warnings',
      pass: warningShots === 0 && warnings.length === 0,
      severity: warningShots === 0 && warnings.length === 0 ? 'info' : 'warning',
      detail: zh
        ? `${warningShots} 个分镜有建议优化项（共 ${warnings.length} 条警告）`
        : `${warningShots} shot(s) with warnings (${warnings.length} total)`
    }
  ]

  const penalty = errors.length * 18 + warnings.length * 6 + blockedShots * 12
  const score = Math.max(0, Math.min(100, 100 - penalty))

  return {
    ok: audit.ok && errors.length === 0 && blockedShots === 0,
    score,
    checks,
    warnings,
    errors
  }
}

export function App(): React.ReactElement {
  const [theme, setTheme] = useState<ThemeMode>('jianying')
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
  const isPlayingRef = useRef(false)
  isPlayingRef.current = isPlaying
  const [shuttleRate, setShuttleRate] = useState<ShuttleRate>(0)

  const [showExport, setShowExport] = useState(false)
  const [importReport, setImportReport] = useState<ProjectImportReport | null>(null)
  const importReportOwnerKeyRef = useRef<string | null>(null)
  const handleProjectImportReport = useCallback((report: ProjectImportReport) => {
    importReportOwnerKeyRef.current = `${activeTabIdRef.current}|${projectPathRef.current}`
    setImportReport(report)
  }, [])
  const [showMcpModal, setShowMcpModal] = useState(false)
  const [showMagicBar, setShowMagicBar] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [commandPaletteInitialQuery, setCommandPaletteInitialQuery] = useState('')
  const [commandPaletteInitialMagic, setCommandPaletteInitialMagic] = useState(false)
  const [byoaDrawerOpen, setByoaDrawerOpen] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [showHealthModal, setShowHealthModal] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('general')
  const [settingsInitialTelaSubTab, setSettingsInitialTelaSubTab] = useState<TelaSettingsSubTab>('versions')
  const [settingsInitialPackId, setSettingsInitialPackId] = useState<string | undefined>(undefined)
  const [actionToast, setActionToast] = useState<ShellActionToast | null>(null)
  const actionToastTimerRef = useRef<number | null>(null)
  const [showCases, setShowCases] = useState(false)
  const [showcasePreview, setShowcasePreview] = useState<VideoPreviewTarget | null>(null)
  const [showTranscriptPanel, setShowTranscriptPanel] = useState(false)
  const [showVersionsModal, setShowVersionsModal] = useState(false)
  const [showGalleryModal, setShowGalleryModal] = useState(false)
  const [galleryInitialTab, setGalleryInitialTab] = useState<GalleryTab>('fx')
  const [uiDensity, setUiDensity] = useState<UiDensity>(() => loadStoredDensity())
  const [editOnlyMode, setEditOnlyMode] = useState<boolean>(
    () => Boolean(window.directCut?.initialEditOnlyMode) || loadStoredEditOnlyMode()
  )
  const editOnlyModeRef = useRef<boolean>(editOnlyMode)
  editOnlyModeRef.current = editOnlyMode
  const [defaultStartInEdit, setDefaultStartInEdit] = useState<boolean>(() => loadStoredDefaultStartInEdit())
  const initialLaunchRoute = useMemo(
    () =>
      resolveInitialLaunchRoute(
        Boolean(window.directCut?.initialEditOnlyMode) || loadStoredEditOnlyMode(),
        loadStoredDefaultStartInEdit()
      ),
    []
  )
  const [activeSubMode, setActiveSubMode] = useState<ShellSubModeId>(initialLaunchRoute.subMode)
  const activeSubModeRef = useRef<ShellSubModeId>(activeSubMode)
  activeSubModeRef.current = activeSubMode
  const stageSubModeMemRef = useRef<Record<ShellStageId, ShellSubModeId>>(loadStageSubModeMemory())
  const activeStage: ShellStageId = getStageOfSubMode(activeSubMode)
  const activeStageRef = useRef<ShellStageId>(activeStage)
  activeStageRef.current = activeStage
  const [editStageMounted, setEditStageMounted] = useState<boolean>(() => initialLaunchRoute.stage === 'edit')
  const [editStageReadySeq, setEditStageReadySeq] = useState<number>(0)
  const [byoaEverOpened, setByoaEverOpened] = useState<boolean>(false)
  const [gpuLockState, setGpuLockState] = useState<GpuLockSnapshot | null>(null)
  const [crewDesks, setCrewDesks] = useState<CrewDeskSession[]>([])
  const [crewInboxCount, setCrewInboxCount] = useState(0)
  const [crewInboxOpen, setCrewInboxOpen] = useState(false)
  const [byoaFocusDeskId, setByoaFocusDeskId] = useState<string | undefined>(undefined)
  const [annotateOpen, setAnnotateOpen] = useState(false)
  const [annotateDeskId, setAnnotateDeskId] = useState<string | undefined>(undefined)
  const [timelineGenInit, setTimelineGenInit] = useState<TimelineGenerativeInit | null>(null)
  const [timelineGenBusy, setTimelineGenBusy] = useState(false)
  const [timelineGenEta, setTimelineGenEta] = useState<string>('')
  const [timelineGenResult, setTimelineGenResult] = useState<TimelineGenerativeOpResult | null>(null)
  const handleEditStageReady = useCallback(() => {
    setEditStageReadySeq((n) => n + 1)
  }, [])

  // Parallel warm StartStage's default HomeStudioView + Studio CSS/i18n only in full mode when landing on Start, eliminating nested Suspense waterfall while keeping edit-only cold start 100% Studio-free
  const homeParallelWarmedRef = useRef(false)
  if (!homeParallelWarmedRef.current && !editOnlyMode && activeStage === 'start' && activeSubMode === 'mode-home') {
    homeParallelWarmedRef.current = true
    void Promise.all([
      // @ts-expect-error Vite bundles dynamic CSS imports as on-demand stylesheet chunks
      import('./studio/styles/index.css'),
      import('./i18nStudio'),
      import('./studio/components/HomeStudioView')
    ]).catch(() => {})
  }

  useEffect(() => {
    if (activeStage === 'edit' && !editStageMounted) {
      setEditStageMounted(true)
    }
  }, [activeStage, editStageMounted])

  useEffect(() => {
    if (byoaDrawerOpen && !byoaEverOpened) {
      setByoaEverOpened(true)
    }
  }, [byoaDrawerOpen, byoaEverOpened])

  useEffect(() => {
    if (editOnlyMode || !window.directCutCrew) return
    const offGpu = window.directCutCrew.onGpuLockUpdated?.((snap) => setGpuLockState(snap))
    const offState = window.directCutCrew.onStateUpdated?.((snap) => {
      setGpuLockState(snap.gpuLock || null)
      setCrewDesks(snap.desks || [])
      if (typeof snap.inboxCount === 'number') setCrewInboxCount(snap.inboxCount)
    })
    void window.directCutCrew
      .getState?.()
      .then((snap) => {
        if (!snap) return
        setGpuLockState(snap.gpuLock || null)
        setCrewDesks(snap.desks || [])
        if (typeof snap.inboxCount === 'number') setCrewInboxCount(snap.inboxCount)
      })
      .catch(() => {})
    return () => {
      offGpu?.()
      offState?.()
    }
  }, [editOnlyMode])

  useEffect(() => {
    if (editOnlyMode) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return
      if (e.shiftKey && (e.key === 'C' || e.key === 'c')) {
        e.preventDefault()
        setAnnotateDeskId(undefined)
        setAnnotateOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editOnlyMode])
  const [recentFiles, setRecentFiles] = useState<string[]>([])
  const [notifications, setNotifications] = useState<ShellNotificationItem[]>([])
  const [activeShellToast, setActiveShellToast] = useState<ShellNotificationItem | null>(null)
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false)
  const [unreadAlertCount, setUnreadAlertCount] = useState(0)
  const [showMulticamModal, setShowMulticamModal] = useState(false)
  const [voiceoverOpen, setVoiceoverOpen] = useState(false)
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
    const saved = readBrandStorage('directcut.magicEffort.v1')
    return saved === 'low' || saved === 'high' ? saved : 'medium'
  })
  const [showGuides, setShowGuides] = useState(false)
  const [overlayEnabled, setOverlayEnabled] = useState(true)
  const [showInspectorCaptions, setShowInspectorCaptions] = useState(false)
  const [swarmEnabled, setSwarmEnabled] = useState(true)
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null)
  const [exportJobs, setExportJobs] = useState<ExportQueueJob[]>([])
  const [localModelQueue, setLocalModelQueue] = useState<import('../../shared/telaEngineTypes').DownloadQueueState | null>(null)
  const [creationCheckedShotIds, setCreationCheckedShotIds] = useState<string[]>([])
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
  const [interactiveMattePickMode, setInteractiveMattePickMode] = useState(false)
  const [interactiveMattePositive, setInteractiveMattePositive] = useState(true)
  const [fxPackages, setFxPackages] = useState<FxPackageManifest[]>([])
  const [fxPackagesLoading, setFxPackagesLoading] = useState(false)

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
  const completedSyncSeqRef = useRef(0)
  const projectSyncCoordinatorRef = useRef<ProjectSyncCoordinator | null>(null)
  if (!projectSyncCoordinatorRef.current) projectSyncCoordinatorRef.current = new ProjectSyncCoordinator()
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
  const hasPaintedPreviewRef = useRef<boolean>(false)
  const sourcePreviewBadgeRef = useRef<SourcePreviewBadge | null>(null)
  sourcePreviewBadgeRef.current = sourcePreviewBadge
  const [previewBackend, setPreviewBackend] = useState<PreviewRenderBackend>('2d')
  const [lastPreloadHit, setLastPreloadHit] = useState<boolean>(false)
  const [lastTransportMode, setLastTransportMode] = useState<string>('')
  const [lastComposeMs, setLastComposeMs] = useState<number | null>(null)
  const lastTelemetryUpdateRef = useRef<number>(0)
  const latestTelemetryRef = useRef<{ preloadHit: boolean; transportMode: string; composeMs: number | null }>({
    preloadHit: false,
    transportMode: '',
    composeMs: null
  })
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
  const editMediaUsage = useMemo(() => {
    const usage: Record<string, { count: number; timelines: string[] }> = {}
    const timelines = project.timelines?.length
      ? project.timelines
      : [{ id: 'active', name: language === 'zh-CN' ? '主时间线' : 'Main Timeline', clips: project.clips }]
    for (const timeline of timelines) {
      for (const clip of timeline.clips) {
        if (!clip.assetID) continue
        const entry = usage[clip.assetID] ?? { count: 0, timelines: [] }
        entry.count += 1
        if (!entry.timelines.includes(timeline.name)) entry.timelines.push(timeline.name)
        usage[clip.assetID] = entry
      }
    }
    return usage
  }, [language, project.clips, project.timelines])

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

  useLayoutEffect(() => {
    document.documentElement.setAttribute('data-density', uiDensity)
  }, [uiDensity])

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
  }, [project.width, project.height, fullscreenViewer, editStageReadySeq, activeStage])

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
    if (projectRef.current.clips.length === 0 && !sourcePreviewBadgeRef.current) {
      if (!hasPaintedPreviewRef.current) {
        return
      }
      hasPaintedPreviewRef.current = false
    }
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
        if (projectRef.current.clips.length > 0 || sourcePreviewBadgeRef.current) {
          hasPaintedPreviewRef.current = true
        }
        const hit = Boolean(frame.preloadHit)
        const tm = typeof frame.transportMode === 'string' && frame.transportMode ? frame.transportMode : latestTelemetryRef.current.transportMode
        const nextCompose =
          typeof frame.composeMs === 'number' && Number.isFinite(frame.composeMs)
            ? Math.round(frame.composeMs * 10) / 10
            : latestTelemetryRef.current.composeMs
        latestTelemetryRef.current = { preloadHit: hit, transportMode: tm, composeMs: nextCompose }
        // Strictly zero React root re-renders while actively playing (flush diagnostic badges when playback pauses).
        if (!isPlayingRef.current) {
          setPreviewBackend((prev) => (prev === backend ? prev : backend))
          setLastPreloadHit((prev) => (prev === hit ? prev : hit))
          if (tm) setLastTransportMode((prev) => (prev === tm ? prev : tm))
          if (nextCompose !== null) {
            const now = performance.now()
            if (now - lastTelemetryUpdateRef.current >= 180) {
              lastTelemetryUpdateRef.current = now
              setLastComposeMs((prev) => (prev === nextCompose ? prev : nextCompose))
            }
          }
        }
        videoScopeBusImpl?.publishFrame(frame.rgba, frame.width, frame.height)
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
        sourcePreviewBadgeRef.current = null
        setSourcePreviewBadge(null)
        void paintPreviewAt(playheadRef.current)
        return
      }
      const nextBadge: SourcePreviewBadge = { kind, label: label || `${asset.name} · ${timeSec.toFixed(2)}s` }
      sourcePreviewBadgeRef.current = nextBadge
      setSourcePreviewBadge(nextBadge)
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
        hasPaintedPreviewRef.current = true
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

  const pushNotification = useCallback((msg: string, level: NotificationLevel = 'info', ms = 3200) => {
    const clean = (msg || '').trim()
    if (!clean) return
    const item: ShellNotificationItem = {
      id: `n_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      message: clean,
      level,
      timestamp: new Date().toLocaleTimeString([], { hour12: false })
    }
    setStatusToast(clean)
    setActiveShellToast(item)
    setNotifications((prev) => [item, ...prev].slice(0, 60))
    if (level === 'error' || level === 'warn') {
      setUnreadAlertCount((c) => c + 1)
    }
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    if (level !== 'error') {
      toastTimerRef.current = window.setTimeout(() => {
        setStatusToast('')
        setActiveShellToast((cur) => (cur?.id === item.id ? null : cur))
        toastTimerRef.current = null
      }, ms)
    }
  }, [])

  const showToast = useCallback(
    (msg: string, ms = 3200) => {
      pushNotification(msg, 'info', ms)
    },
    [pushNotification]
  )

  const selectSubMode = useCallback(
    (nextMode: ShellSubModeId) => {
      const nextStage = getStageOfSubMode(nextMode)
      if (editOnlyMode && (getStageDef(nextStage).aiStage || isAiSubMode(nextMode))) return
      stageSubModeMemRef.current[nextStage] = nextMode
      saveStageSubModeMemory(stageSubModeMemRef.current)
      setActiveSubMode(nextMode)

      // Embedded edit & deliver sub-views replace legacy modal popups cleanly
      setShowMulticamModal(false)
      setShowTranscriptPanel(false)
      setShowGalleryModal(false)

      const memKey = projectPathRef.current || projectTitleRef.current
      if (memKey && nextStage !== 'start') {
        rememberProjectStage(memKey, nextStage, nextMode)
      }
    },
    [editOnlyMode]
  )
  const selectSubModeRef = useRef(selectSubMode)
  selectSubModeRef.current = selectSubMode

  const selectStage = useCallback(
    (nextStage: ShellStageId) => {
      if (editOnlyMode && getStageDef(nextStage).aiStage) return
      const visible = getVisibleSubModes(nextStage, editOnlyMode).filter(
        (mode) => nextStage !== 'assets' || mode.id !== 'mode-voice'
      )
      const remembered = stageSubModeMemRef.current[nextStage]
      const target =
        remembered && visible.some((m) => m.id === remembered)
          ? remembered
          : visible[0]?.id || getStageDef(nextStage).defaultMode
      selectSubMode(target)
    },
    [editOnlyMode, selectSubMode]
  )

  const handleChangeUiDensity = useCallback((next: UiDensity) => {
    setUiDensity(next)
    saveStoredDensity(next)
  }, [])

  const handleToggleEditOnlyMode = useCallback(
    (next: boolean) => {
      setEditOnlyMode(next)
      editOnlyModeRef.current = next
      saveStoredEditOnlyMode(next)
      void window.directCut?.setAppPrefs?.({ editOnlyMode: next })
      void window.directCut?.setMcpEditOnlyMode?.(next).then((st) => {
        if (st) setMcpStatus(st)
      })
      if (next) {
        setByoaDrawerOpen(false)
        if (getStageDef(activeStageRef.current).aiStage || isAiSubMode(activeSubModeRef.current)) {
          setActiveSubMode('mode-edit-timeline')
        }
      }
    },
    []
  )

  const handleToggleDefaultStartInEdit = useCallback((next: boolean) => {
    setDefaultStartInEdit(next)
    saveStoredDefaultStartInEdit(next)
  }, [])

  const openCommandPalette = useCallback((magicMode = false, initialQuery = '') => {
    setMagicNote(null)
    setCommandPaletteInitialMagic(magicMode)
    setCommandPaletteInitialQuery(initialQuery)
    setCommandPaletteOpen(true)
    setShowMagicBar(false)
  }, [])

  const studio = useStudioWorkspace({
    language,
    activeStage,
    activeSubMode,
    editOnlyMode,
    onNotify: (msg, level) => pushNotification(msg, level ?? 'info'),
    onNavigateSubMode: selectSubMode
  })
  const studioRef = useRef(studio)
  studioRef.current = studio

  const importShowcase = useCallback(async (request: TelaShowcaseStudioRequest): Promise<string | null> => {
    const imported = await studio.runAction<{ assetId?: string }>('import_asset', {
      path: request.filePath,
      kind: 'scene',
      name: request.name,
      prompt: request.prompt,
      tags: request.tags
    }, undefined, false)
    if (!imported?.assetId) return ex.casesLoadFailed
    await studio.runAction('set_studio_ui', { selectedAssetId: imported.assetId }, undefined, false)
    if (request.targetSubMode === 'mode-upscale') studio.setUpscalePreselectAssetId(imported.assetId)
    setShowcasePreview(request.kind === 'video' ? {
      shotId: '',
      takeId: '',
      outputPath: request.filePath,
      name: request.name,
      prompt: request.prompt,
      wallSec: 0,
      width: request.width,
      height: request.height,
      durationSec: request.durationSec,
      hasAudio: request.hasAudio
    } : null)
    return null
  }, [ex.casesLoadFailed, studio])

  useEffect(() => {
    const off = window.directCut?.onModelQueue?.((q) => {
      if (q) setLocalModelQueue(q)
    })
    return () => off?.()
  }, [])

  const mergedDownloadQueue = useMemo<import('../../shared/telaEngineTypes').DownloadQueueState | null>(() => {
    const tq = editOnlyMode ? null : studio.telaQueue
    const lq = localModelQueue
    if (!tq && !lq) return null
    if (!lq) return tq
    if (!tq) return lq
    const tasks = [...tq.tasks, ...lq.tasks]
    return {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      activeCount: (tq.activeCount ?? 0) + (lq.activeCount ?? 0),
      queuedCount: (tq.queuedCount ?? 0) + (lq.queuedCount ?? 0),
      pausedCount: (tq.pausedCount ?? 0) + (lq.pausedCount ?? 0),
      failedCount: (tq.failedCount ?? 0) + (lq.failedCount ?? 0),
      completedCount: (tq.completedCount ?? 0) + (lq.completedCount ?? 0),
      totalBytes: (tq.totalBytes ?? 0) + (lq.totalBytes ?? 0),
      downloadedBytes: (tq.downloadedBytes ?? 0) + (lq.downloadedBytes ?? 0),
      aggregateSpeedBytesPerSec: (tq.aggregateSpeedBytesPerSec ?? 0) + (lq.aggregateSpeedBytesPerSec ?? 0),
      tasks
    }
  }, [editOnlyMode, localModelQueue, studio.telaQueue])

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
    const order: ThemeMode[] = ['jianying', 'dark', 'grey', 'amber', 'light', 'system']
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
  }, [project.fps, timeStyle, editStageReadySeq])

  const resetMeterClip = useCallback(() => {
    meterHoldRef.current = { holdL: -96, holdR: -96, holdTsL: 0, holdTsR: 0, clipLatched: false }
    updateReadout(playheadRef.current, 0, 0, { dbL: -96, dbR: -96, peakHoldDbL: -96, peakHoldDbR: -96, clipped: false })
  }, [updateReadout])

  // Draw initial idle LED meter cleanly on mount (and once lazy EditStage attaches canvas DOM)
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
  }, [editStageReadySeq])

  // Repaint preview canvas once lazy EditStage finishes mounting if clips or source preview exist
  useEffect(() => {
    if (editStageReadySeq === 0) return
    if (projectRef.current.clips.length > 0 || sourcePreviewBadgeRef.current) {
      void paintPreviewAt(playheadRef.current)
    }
  }, [editStageReadySeq, paintPreviewAt])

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
    autoSaveEnabled,
    onImportReport: handleProjectImportReport,
    onProjectContextChange: () => setImportReport(null),
    onAutoSaveError: ({ kind, filePath, message }) => {
      const target = kind === 'recovery' ? (language === 'zh-CN' ? '恢复快照' : 'Recovery snapshot') : (language === 'zh-CN' ? '自动保存' : 'Auto-save')
      pushNotification(
        language === 'zh-CN'
          ? `${target}失败：${message}。请检查磁盘空间或另存工程（${filePath}）。`
          : `${target} failed: ${message}. Check free disk space or save the project elsewhere (${filePath}).`,
        'error',
        8000
      )
    }
  })

  const importReportContextKey = `${activeTabId}|${projectPath}`
  useEffect(() => {
    if (!importReport) return
    if (importReportOwnerKeyRef.current !== importReportContextKey) {
      setImportReport(null)
      importReportOwnerKeyRef.current = null
    }
  }, [importReport, importReportContextKey])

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

  useIdlePrefetch(editOnlyMode ? IDLE_PREFETCH_EDIT_ONLY : IDLE_PREFETCH_FULL, 650)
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
    onNavigateSubMode: selectSubMode,
    onImportShowcase: importShowcase,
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
      if (patch.theme === 'jianying' || patch.theme === 'dark' || patch.theme === 'grey' || patch.theme === 'amber' || patch.theme === 'light' || patch.theme === 'system') {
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
      if (typeof patch.edit_only === 'boolean') {
        pendingMcpUiRef.current.set('edit_only', patch.edit_only)
        setEditOnlyMode(patch.edit_only)
        editOnlyModeRef.current = patch.edit_only
        saveStoredEditOnlyMode(patch.edit_only)
        void window.directCut?.setMcpEditOnlyMode?.(patch.edit_only).then((st) => {
          if (st) setMcpStatus(st)
        })
        if (patch.edit_only) {
          setByoaDrawerOpen(false)
          if (getStageDef(activeStageRef.current).aiStage || isAiSubMode(activeSubModeRef.current)) {
            setActiveSubMode('mode-edit-timeline')
          }
        }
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
        if (patch.modal === 'magic') setCommandPaletteOpen(false)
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
      if (
        patch.stage === 'start' ||
        patch.stage === 'assets' ||
        patch.stage === 'compose' ||
        patch.stage === 'produce' ||
        patch.stage === 'edit' ||
        patch.stage === 'deliver' ||
        patch.stage === 'image' ||
        patch.stage === 'video' ||
        typeof patch.subview === 'string'
      ) {
        const st =
          patch.stage === 'start' ||
          patch.stage === 'assets' ||
          patch.stage === 'compose' ||
          patch.stage === 'produce' ||
          patch.stage === 'edit' ||
          patch.stage === 'deliver' ||
          patch.stage === 'image' ||
          patch.stage === 'video'
            ? patch.stage
            : activeStageRef.current
        const sv = typeof patch.subview === 'string' ? patch.subview : ''
        let targetMode: ShellSubModeId | null = null
        if (st === 'start') targetMode = sv === 'adapt' ? 'mode-adapt' : 'mode-home'
        else if (st === 'image') targetMode = sv === 'library' ? 'mode-image-library' : sv === 'history' || sv === 'image_history' ? 'mode-image-history' : 'mode-image'
        else if (st === 'video') targetMode = sv === 'swap' ? 'mode-video-swap' : sv === 'library' ? 'mode-video-library' : sv === 'history' || sv === 'video_history' ? 'mode-video-history' : 'mode-video-create'
        else if (st === 'assets') {
          targetMode =
            sv === 'image'
              ? 'mode-image'
              : sv === 'upscale'
                ? 'mode-upscale'
                : sv === 'voice'
                  ? 'mode-voice'
                  : sv === 'extras'
                    ? 'mode-extras'
                    : 'mode-assets'
        } else if (st === 'compose') {
          targetMode =
            sv === 'stage3d' || sv === 'sculta'
              ? 'mode-director3d'
              : sv === 'interactive'
                ? 'mode-interactive'
                : 'mode-canvas'
        } else if (st === 'produce') targetMode = 'mode-video'
        else if (st === 'edit') targetMode = 'mode-edit-timeline'
        else if (st === 'deliver') targetMode = sv === 'localize' ? 'mode-localization' : 'mode-export'

        if (targetMode && !(editOnlyModeRef.current && (getStageDef(st).aiStage || isAiSubMode(targetMode)))) {
          pendingMcpUiRef.current.set('stage', st)
          selectSubModeRef.current(targetMode)
          if (st === 'assets' || st === 'compose' || st === 'produce' || st === 'image' || st === 'video') {
            void studioRef.current.ensureStudioLoaded().then(() => {
              void studioRef.current.refreshState()
              if (targetMode === 'mode-canvas') void studioRef.current.refreshCanvasGraph(false)
            })
          }
        }
      }
      if (patch.showcase_preview && typeof patch.showcase_preview === 'object') {
        const preview = patch.showcase_preview as Partial<VideoPreviewTarget>
        if (typeof preview.outputPath === 'string' && preview.outputPath) {
          setShowcasePreview({
            shotId: '',
            takeId: '',
            outputPath: preview.outputPath,
            name: typeof preview.name === 'string' ? preview.name : 'Tela Showcase',
            prompt: typeof preview.prompt === 'string' ? preview.prompt : '',
            wallSec: 0,
            width: Number(preview.width) || 0,
            height: Number(preview.height) || 0,
            durationSec: Number(preview.durationSec) || 0,
            hasAudio: preview.hasAudio === true
          })
        }
      }
      if (typeof patch.selected_shot_id === 'string' && patch.selected_shot_id) {
        const sid = patch.selected_shot_id
        void studioRef.current.ensureStudioLoaded().then(() => {
          void studioRef.current.handleSelectShotById?.(sid)
        })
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
    if (editOnlyModeRef.current) {
      void window.directCut.setMcpEditOnlyMode?.(true).then((st) => {
        if (st) setMcpStatus(st)
      })
    }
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
      if (!pendingMcpUiRef.current.has('theme') && (prefs.theme === 'jianying' || prefs.theme === 'dark' || prefs.theme === 'grey' || prefs.theme === 'amber' || prefs.theme === 'light' || prefs.theme === 'system')) {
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
      if (!pendingMcpUiRef.current.has('edit_only')) {
        const shouldEnableEditOnly = Boolean(prefs.editOnlyForcedByEnv || prefs.editOnlyMode)
        if (shouldEnableEditOnly && !editOnlyModeRef.current) {
          setEditOnlyMode(true)
          editOnlyModeRef.current = true
          setByoaDrawerOpen(false)
          if (getStageDef(activeStageRef.current).aiStage || isAiSubMode(activeSubModeRef.current)) {
            setActiveSubMode('mode-edit-timeline')
          }
          void window.directCut?.setMcpEditOnlyMode?.(true).then((st) => {
            if (st) setMcpStatus(st)
          })
        }
      }
      if (Array.isArray(prefs.recentFiles)) {
        setRecentFiles(prefs.recentFiles.filter((x): x is string => typeof x === 'string'))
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
      magic_effort: magicEffort,
      edit_only: editOnlyMode,
      stage: activeStage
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
    magicEffort,
    editOnlyMode,
    activeStage
  ])

  const flushSyncProjectToNative = useCallback(async (): Promise<void> => {
    if (syncThrottleTimerRef.current !== null) {
      window.clearTimeout(syncThrottleTimerRef.current)
      syncThrottleTimerRef.current = null
    }
    if (!window.directCut) return
    const coord = projectSyncCoordinatorRef.current!
    await coord.flush(
      () => localSyncSeqRef.current,
      () => ({
        json: serializeRoomDocument(projectRef.current),
        title: projectTitleRef.current,
        filePath: projectPathRef.current
      }),
      (json, title, filePath) => window.directCut!.syncProject(json, title, filePath),
      (seq) => {
        completedSyncSeqRef.current = Math.max(completedSyncSeqRef.current, seq)
        syncedSeqRef.current = Math.max(syncedSeqRef.current, seq)
      }
    )
    void paintPreviewAt(playheadRef.current)
  }, [paintPreviewAt, projectPathRef, projectTitleRef])

  useEffect(() => {
    registerNativeSyncFlusher(flushSyncProjectToNative)
    return () => registerNativeSyncFlusher(null)
  }, [flushSyncProjectToNative])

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

  const initialPristineSyncRef = useRef(false)
  const lastPaintedPreviewKeyRef = useRef<{ project: typeof project; playhead: number; seq: number } | null>(null)

  // Sync local edits to C++20 engine (throttled 33ms during continuous slider drags; immediate for discrete edits)
  useEffect(() => {
    if (!window.directCut) return
    if (localSyncSeqRef.current === syncedSeqRef.current) {
      if (!initialPristineSyncRef.current && localSyncSeqRef.current === 0) {
        initialPristineSyncRef.current = true
        void projectSyncCoordinatorRef.current!
          .syncPristine(
            () => localSyncSeqRef.current,
            () => ({
              json: serializeRoomDocument(projectRef.current),
              title: projectTitleRef.current,
              filePath: projectPathRef.current
            }),
            (json, title, filePath, pristine) => window.directCut!.syncProject(json, title, filePath, pristine)
          )
          .then(() => {
            completedSyncSeqRef.current = Math.max(completedSyncSeqRef.current, localSyncSeqRef.current)
            if (!isPlayingRef.current) {
              const t = playheadRef.current
              lastPaintedPreviewKeyRef.current = { project: projectRef.current, playhead: t, seq: localSyncSeqRef.current }
              void paintPreviewAt(t)
            }
          })
          .catch(() => undefined)
        return
      }
      if (isPlayingRef.current) return
      const curT = playheadRef.current
      const curSeq = localSyncSeqRef.current
      const prevKey = lastPaintedPreviewKeyRef.current
      if (prevKey && prevKey.project === project && prevKey.playhead === curT && prevKey.seq === curSeq) {
        return
      }
      lastPaintedPreviewKeyRef.current = { project, playhead: curT, seq: curSeq }
      void paintPreviewAt(curT)
      return
    }
    if (isLiveDraggingRef.current) {
      if (syncThrottleTimerRef.current === null) {
        syncThrottleTimerRef.current = window.setTimeout(() => {
          syncThrottleTimerRef.current = null
          void flushSyncProjectToNative().catch(() => undefined)
        }, LIVE_SYNC_THROTTLE_MS)
      }
      return
    }
    void flushSyncProjectToNative().catch(() => undefined)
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

  const seekPlaybackPosition = useCallback(
    (timeSec: number, opts?: { scrubAudio?: boolean; clampToDuration?: boolean }): number => {
      const scrubAudio = Boolean(opts?.scrubAudio)
      const rawTime = Number.isFinite(timeSec) ? timeSec : 0
      const target =
        opts?.clampToDuration === false
          ? Math.max(0, rawTime)
          : Math.max(0, Math.min(Math.max(0.1, projectDuration(projectRef.current)), rawTime))
      playheadRef.current = target
      setUiPlayhead(target)
      timelineRef.current?.invalidateDynamic()
      updateReadout(target, 0, 0)
      revealTimelineTarget({
        timeSec: target,
        mode: scrubAudio ? 'page' : 'center',
        forceVertical: !scrubAudio
      })
      void window.directCut?.audioControl('seek', target)
      if (scrubAudio && audioScrubOnRef.current && !isPlaying) {
        void window.directCut?.audioControl('scrub', target).then((snap) => {
          if (snap) paintPerTrackLedMeters(snap.tracks)
        })
      } else if (!isPlaying) {
        paintPerTrackLedMeters(null)
      }
      void paintPreviewAt(target)
      return target
    },
    [isPlaying, paintPreviewAt, revealTimelineTarget, updateReadout]
  )

  const seekTo = useCallback(
    (timeSec: number, scrubAudio = false) => {
      seekPlaybackPosition(timeSec, { scrubAudio })
    },
    [seekPlaybackPosition]
  )

  const handleLocateImportWarning = useCallback(
    async (location: ImportWarningLocation): Promise<boolean> => {
      try {
        selectSubMode('mode-edit-timeline')
        if (location.kind === 'clip') {
          selectSingleClip(location.clipId)
        }
        const target = seekPlaybackPosition(location.timeSec, { clampToDuration: false })
        const api = window.directStudio
        if (!api?.callTool) return false
        const res = await api.callTool('playback', { action: 'seek', time: target })
        return Boolean(res && res.ok === true)
      } catch {
        return false
      }
    },
    [seekPlaybackPosition, selectSingleClip, selectSubMode]
  )

  const mutateProject = useCallback(
    (fn: (prev: Project) => Project, amendTag?: string) => {
      isLiveDraggingRef.current = false
      localSyncSeqRef.current += 1
      markDirty()
      setMilestoneRev((v) => v + 1)
      setProject((prev) => {
        const rawNext = fn(prev)
        if (rawNext === prev) return prev
        const next = syncActiveTimelineIntoProject(rawNext)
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
      return syncActiveTimelineIntoProject(fn(prev))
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

  // Flush deferred diagnostic telemetry once playback stops (0 root React re-renders during playback).
  useEffect(() => {
    if (isPlaying) return
    const snap = latestTelemetryRef.current
    setLastPreloadHit((prev) => (prev === snap.preloadHit ? prev : snap.preloadHit))
    if (snap.transportMode) {
      setLastTransportMode((prev) => (prev === snap.transportMode ? prev : snap.transportMode))
    }
    if (snap.composeMs !== null) {
      setLastComposeMs((prev) => (prev === snap.composeMs ? prev : snap.composeMs))
    }
  }, [isPlaying])

  // Audio-master clock (1x) + high-speed/reverse shuttle loop (zero React re-renders, zero fake audio meters!)
  useEffect(() => {
    if (!isPlaying) return
    let alive = true
    let lastTs = performance.now()
    let raf = 0
    let lastPaintedFrameIdx = -1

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
      // Pace video frame rendering to the sequence's native frame grid so 60Hz/144Hz monitors
      // do not flood IPC with redundant identical frames on 24fps/30fps projects while playhead/meters stay 60Hz smooth.
      const seqFps = Math.max(1, projectRef.current.fps || 30)
      const curFrameIdx = Math.floor(playheadRef.current * seqFps + 1e-4)
      if (curFrameIdx !== lastPaintedFrameIdx) {
        lastPaintedFrameIdx = curFrameIdx
        void paintPreviewAt(playheadRef.current)
      }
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
    handleAddTitlePreset,
    handleAddSolid,
    handleAddShape,
    handleAddTransitionClip,
    handleCenterTransitionClipAtNearestCut,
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
    handleMergeClips,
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

  const importAudioToTimeline = useCallback(async (filePath: string): Promise<void> => {
    const imported = await importFiles([filePath])
    if (imported.length > 0) {
      appendAssetToTimeline(imported[0])
      selectSubMode('mode-edit-timeline')
    }
  }, [appendAssetToTimeline, importFiles, selectSubMode])

  const openTimelineGenerative = useCallback((init: TimelineGenerativeInit): void => {
    setTimelineGenResult(null)
    setTimelineGenInit(init)
    const estimate = window.directCut?.estimateRenderEta
    if (!estimate) {
      setTimelineGenEta('')
      return
    }
    void estimate({
      kind: 'video',
      mode: init.action === 'bridge_gap' ? 'fl2va' : init.action === 'extend_clip' ? 'i2va' : 'ref2va',
      frames: 73,
      takes: 1,
      steps: 4
    })
      .then((res) => {
        if (res && typeof res.estimatedSec === 'number' && res.estimatedSec > 0) {
          setTimelineGenEta(`~${Math.round(res.estimatedSec)}s`)
        }
      })
      .catch(() => setTimelineGenEta(''))
  }, [])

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
    handleMergeClips,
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
    showToast,
    editOnlyMode,
    onOpenTimelineGenerative: openTimelineGenerative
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

  const canMergeClips = useMemo(() => {
    const targets =
      selectedClipIds.size > 0 ? selectedClipIds : selectedClipId ? new Set([selectedClipId]) : new Set<string>()
    return canMergeClipsInProject(project, targets)
  }, [project, selectedClipIds, selectedClipId])

  const frameQuantizeOn = isFrameQuantizeEnabled(project)
  const magneticTimelineOn = isMagneticTimelineEnabled(project)
  const linkageOn = isLinkageEnabled(project)

  const handleToggleFrameQuantize = useCallback(() => {
    mutateProject((prev) => setProjectFrameQuantize(prev, !isFrameQuantizeEnabled(prev)))
  }, [mutateProject])

  const handleToggleMagneticTimeline = useCallback(() => {
    mutateProject((prev) => {
      const nextEnabled = !isMagneticTimelineEnabled(prev)
      const updated = setProjectMagneticTimeline(prev, nextEnabled)
      return nextEnabled ? closeMainTrackGaps(updated).project : updated
    })
  }, [mutateProject])

  const handleToggleLinkage = useCallback(() => {
    mutateProject((prev) => setProjectLinkage(prev, !isLinkageEnabled(prev)))
  }, [mutateProject])

  const { timelines: projectTimelines, activeTimelineId } = useMemo(() => getProjectTimelines(project), [project])

  const handleSwitchTimeline = useCallback(
    (targetId: string) => {
      void stopPlayback()
      mutateProject((prev) => switchTimelineInProject(prev, targetId).project)
      updateSelection(new Set(), null)
      seekTo(0)
    },
    [mutateProject, seekTo, stopPlayback, updateSelection]
  )

  const handleCreateTimeline = useCallback(() => {
    void stopPlayback()
    mutateProject((prev) => createTimelineInProject(prev, { switchToNew: true }).project)
    updateSelection(new Set(), null)
    seekTo(0)
    showToast(wb.toastTimelineCreated, 1800)
  }, [mutateProject, seekTo, showToast, stopPlayback, updateSelection, wb.toastTimelineCreated])

  const handleDuplicateTimeline = useCallback(
    (vertical = false) => {
      void stopPlayback()
      mutateProject((prev) => {
        const { timelines, activeTimelineId: curId } = getProjectTimelines(prev)
        const activeName = timelines.find((t) => t.id === curId)?.name || 'Timeline'
        return createTimelineInProject(prev, {
          duplicateActive: true,
          width: vertical ? 1080 : prev.width,
          height: vertical ? 1920 : prev.height,
          name: vertical ? `${activeName} (9:16)` : `${activeName} Copy`,
          switchToNew: true
        }).project
      })
      updateSelection(new Set(), null)
      seekTo(0)
      showToast(wb.toastTimelineCreated, 1800)
    },
    [mutateProject, seekTo, showToast, stopPlayback, updateSelection, wb.toastTimelineCreated]
  )

  const handleRenameTimeline = useCallback(
    (timelineId: string, nextName: string) => {
      mutateProject((prev) => renameTimelineInProject(prev, timelineId, nextName))
    },
    [mutateProject]
  )

  const handleDeleteTimeline = useCallback(
    (timelineId: string) => {
      void stopPlayback()
      mutateProject((prev) => deleteTimelineInProject(prev, timelineId).project)
      updateSelection(new Set(), null)
      seekTo(0)
      showToast(wb.toastTimelineDeleted, 1800)
    },
    [mutateProject, seekTo, showToast, stopPlayback, updateSelection, wb.toastTimelineDeleted]
  )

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

  // Re-measure canvases when entering Edit timeline & pause playback when leaving Edit timeline
  useEffect(() => {
    if (activeStage === 'edit' && activeSubMode === 'mode-edit-timeline') {
      const raf = window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'))
        void paintPreviewAt(playheadRef.current)
      })
      return () => window.cancelAnimationFrame(raf)
    }
    if (isPlaying) {
      void stopPlayback()
    }
    return undefined
  }, [activeStage, activeSubMode, isPlaying, paintPreviewAt, stopPlayback])

  // If current timeline already has Studio-linked clips, silently pull Studio shots (zero Tela probing)
  const hasStudioLinkedClips = useMemo(
    () => project.clips.some((c) => Boolean(c.studioShotId)),
    [project.clips]
  )
  const creationTimelineShotCount = useMemo(
    () => new Set(project.clips.filter((clip) => clip.studioShotId).map((clip) => clip.studioShotId)).size,
    [project.clips]
  )
  useEffect(() => {
    if (hasStudioLinkedClips && !editOnlyMode && studio.shots.length === 0) {
      void studio.refreshState()
    }
  }, [editOnlyMode, hasStudioLinkedClips, studio])

  // U3: Track outdated studio takes on timeline & build ResourceDock 8th tab entries
  const outdatedStudioClipIds = useMemo<ReadonlySet<string>>(() => {
    const out = new Set<string>()
    if (studio.shots.length === 0) return out
    const activeTakeByShot = new Map<string, string>()
    for (const s of studio.shots) {
      const tk = s.takes.find((t) => t.id === s.activeTakeId) || s.takes[s.takes.length - 1]
      if (tk?.id) activeTakeByShot.set(s.id, tk.id)
    }
    for (const clip of project.clips) {
      if (!clip.studioShotId) continue
      const latestTakeId = activeTakeByShot.get(clip.studioShotId)
      if (latestTakeId && clip.studioTakeId && clip.studioTakeId !== latestTakeId) {
        out.add(clip.id)
      }
    }
    return out
  }, [project.clips, studio.shots])

  const generatedTakes = useMemo<GeneratedTakeEntry[]>(() => {
    const out: GeneratedTakeEntry[] = []
    for (const shot of studio.shots) {
      if (!shot.takes || shot.takes.length === 0) continue
      const activeTake =
        shot.takes.find((t) => t.id === shot.activeTakeId) || shot.takes[shot.takes.length - 1]
      if (!activeTake || !activeTake.outputPath) continue
      const linkedClips = project.clips.filter(
        (c) => c.studioShotId === shot.id && c.kind !== 'audio'
      )
      const isOutdated = linkedClips.some(
        (c) => Boolean(c.studioTakeId) && c.studioTakeId !== activeTake.id
      )
      const takeIdx = shot.takes.findIndex((t) => t.id === activeTake.id)
      const takeLabel = `T${takeIdx >= 0 ? takeIdx + 1 : shot.takes.length}${activeTake.tier ? ` · ${activeTake.tier}` : ''}`
      const previewUrl = window.directStudio?.mediaUrl
        ? window.directStudio.mediaUrl(activeTake.outputPath)
        : buildMediaUrl(activeTake.outputPath)
      const fallbackDur =
        shot.frames > 0 && shot.fps > 0 ? shot.frames / shot.fps : undefined
      out.push({
        shotId: shot.id,
        shotCode: shot.code || shot.id,
        shotTitle: shot.title || shot.code || shot.id,
        takeId: activeTake.id,
        takeLabel,
        outputPath: activeTake.outputPath,
        previewUrl,
        durationSec: activeTake.durationSec > 0 ? activeTake.durationSec : fallbackDur,
        width: activeTake.width || shot.width,
        height: activeTake.height || shot.height,
        isOutdatedOnTimeline: isOutdated,
        onTimelineCount: linkedClips.length
      })
    }
    return out
  }, [project.clips, studio.shots])

  const showActionToast = useCallback(
    (message: string, actionLabel: string, onAction: () => void, actionTestId = 'btn-toast-go-edit', ms = 6000) => {
      if (actionToastTimerRef.current !== null) {
        window.clearTimeout(actionToastTimerRef.current)
        actionToastTimerRef.current = null
      }
      const id = `at_${Date.now()}`
      setActionToast({
        id,
        message,
        actionLabel,
        actionTestId,
        onAction,
        onDismiss: () => setActionToast((cur) => (cur?.id === id ? null : cur))
      })
      actionToastTimerRef.current = window.setTimeout(() => {
        setActionToast((cur) => (cur?.id === id ? null : cur))
        actionToastTimerRef.current = null
      }, ms)
    },
    []
  )

  const handlePushStudioShotsToTimeline = useCallback(
    async (opts: {
      action?: 'append' | 'insert'
      shotIds?: string[]
      insertAt?: number
      videoTrack?: string
      silentGoEditToast?: boolean
    }) => {
      await flushSyncProjectToNative()
      const data = await studio.handleSendShotsToTimeline({
        action: opts.action ?? 'append',
        shotIds: opts.shotIds,
        insertAt: opts.insertAt,
        videoTrack: opts.videoTrack,
        addMarkers: true
      })
      if (!data) return
      const count = typeof data.placed_shots === 'number' ? data.placed_shots : (opts.shotIds?.length ?? 1)
      const msg =
        language === 'zh-CN'
          ? `已将 ${count} 个制片镜头推送到剪辑时间线（已关联镜头/Take 血缘与标记）`
          : `Sent ${count} studio shot(s) to editing timeline with lineage & markers`
      pushNotification(msg, 'info', 2600)
      if (!opts.silentGoEditToast) {
        showActionToast(
          msg,
          language === 'zh-CN' ? '前往剪辑 →' : 'Go to Edit →',
          () => selectSubMode('mode-edit-timeline'),
          'btn-toast-go-edit'
        )
      }
    },
    [flushSyncProjectToNative, language, pushNotification, selectSubMode, showActionToast, studio]
  )

  const handleDropStudioTakeAt = useCallback(
    (shotId: string, _takeId: string, startSec: number, trackId?: string) => {
      const vIdx = trackId ? projectRef.current.videoTracks.findIndex((t) => t.id === trackId) : -1
      const videoTrack = vIdx >= 0 ? `V${vIdx + 1}` : 'V1'
      void handlePushStudioShotsToTimeline({
        action: 'insert',
        shotIds: [shotId],
        insertAt: Math.max(0, startSec),
        videoTrack,
        silentGoEditToast: true
      })
    },
    [handlePushStudioShotsToTimeline]
  )

  const handleUpdateStudioTake = useCallback(
    async (_clipId: string, shotId: string) => {
      await flushSyncProjectToNative()
      const data = await studio.handleSendShotsToTimeline({
        action: 'replace_outdated',
        shotIds: [shotId],
        preserveInOut: true
      })
      if (!data) return
      const replaced = typeof data.replaced_count === 'number' ? data.replaced_count : 1
      showToast(
        language === 'zh-CN'
          ? `已更新 ${replaced} 个片段为最新 Take（已保留入出点与调色特效）`
          : `Updated ${replaced} clip(s) to latest Take (in/out & FX preserved)`,
        3000
      )
    },
    [flushSyncProjectToNative, language, showToast, studio]
  )

  const handleBackToProduceShot = useCallback(
    async (shotId: string) => {
      selectSubMode('mode-video')
      await studio.ensureStudioLoaded()
      await studio.handleSelectShotById(shotId)
    },
    [selectSubMode, studio]
  )

  const openUnifiedHealthCheck = useCallback(() => {
    setShowHealthModal(true)
    if (!editOnlyMode) {
      void studio.ensureStudioLoaded().then(() => studio.handleRunAudit('draft'))
    }
  }, [editOnlyMode, studio])

  const studioHealthReport = useMemo(
    () => convertProjectAuditToStudioHealthReport(studio.auditReport, language),
    [studio.auditReport, language]
  )

  const handleExportProjectVariant = useCallback(
    async (ext: 'room' | 'dcut') => {
      if (!window.directCut?.saveRoomDialog) return
      const base = projectTitleRef.current.replace(/\.(room|dcut|cutplay)$/i, '').trim() || 'Untitled'
      const suggested = `${base}.${ext}`
      const json = serializeRoomDocument(projectRef.current, true)
      const saved = await window.directCut.saveRoomDialog(json, suggested)
      if (saved) {
        showToast(
          language === 'zh-CN' ? `已导出 ${ext.toUpperCase()} 工程：${saved}` : `Exported .${ext} project: ${saved}`,
          2800
        )
      }
    },
    [language, projectTitleRef, showToast]
  )

  const openTelaSettings = useCallback(() => {
    setSettingsInitialTab(editOnlyModeRef.current ? 'general' : 'tela')
    setSettingsInitialTelaSubTab('versions')
    setSettingsInitialPackId(undefined)
    setShowSettings(true)
  }, [])

  const openModelDownload = useCallback((packId?: string) => {
    setSettingsInitialTab(editOnlyModeRef.current ? 'general' : 'tela')
    setSettingsInitialTelaSubTab('models')
    setSettingsInitialPackId(packId || undefined)
    setShowSettings(true)
  }, [])

  const openTelaSettingsSubTab = useCallback((subTab: TelaSettingsSubTab) => {
    setSettingsInitialTab(editOnlyModeRef.current ? 'general' : 'tela')
    setSettingsInitialTelaSubTab(subTab)
    setSettingsInitialPackId(undefined)
    setShowSettings(true)
  }, [])

  const handleStagePrimaryAction = useCallback(
    (stage: ShellStageId) => {
      if (editOnlyMode && getStageDef(stage).aiStage) return
      if (stage === 'start') {
        createNewTab()
        selectSubMode('mode-edit-timeline')
      } else if (stage === 'assets') {
        if (activeSubMode === 'mode-assets') {
          void studio.handleImportAsset('character')
        } else {
          void window.directCut?.openImportDialog().then(importFiles)
        }
      } else if (stage === 'compose') {
        if (activeSubMode !== 'mode-canvas') selectSubMode('mode-canvas')
        void studio.ensureStudioLoaded().then(() => studio.refreshCanvasGraph(true))
      } else if (stage === 'produce') {
        void studio.ensureStudioLoaded().then(() => studio.handleBatchDraft())
      } else if (stage === 'edit') {
        selectSubMode('mode-export')
      } else if (stage === 'deliver') {
        if (activeSubMode !== 'mode-export') {
          selectSubMode('mode-export')
        } else {
          const btn = document.querySelector<HTMLButtonElement>('[data-testid="btn-export-start"]')
          if (btn && !btn.disabled) btn.click()
        }
      } else if (stage === 'music') {
        const btn = document.querySelector<HTMLButtonElement>('[data-testid="music-foot-timeline-btn"]')
        if (btn && !btn.disabled) btn.click()
      } else if (stage === 'voice') {
        const btn = document.querySelector<HTMLButtonElement>('[data-testid="btn-voice-create-preview"]')
        if (btn && !btn.disabled) btn.click()
      } else if (stage === 'image') {
        if (activeSubMode !== 'mode-image') selectSubMode('mode-image')
        const deadline = Date.now() + 8000
        const tryGenerate = () => {
          const btn = document.querySelector<HTMLButtonElement>('[data-testid="btn-image-studio-generate"]')
          if (btn && !btn.disabled) {
            btn.click()
            return
          }
          if (Date.now() < deadline) window.setTimeout(tryGenerate, 200)
        }
        window.setTimeout(tryGenerate, activeSubMode === 'mode-image' ? 0 : 200)
      } else if (stage === 'video') {
        const swapMode = activeSubMode === 'mode-video-swap'
        if (!swapMode && activeSubMode !== 'mode-video-create') selectSubMode('mode-video-create')
        const deadline = Date.now() + 8000
        const buttonTestId = swapMode ? 'btn-video-swap-generate' : 'btn-video-generate'
        const tryGenerateVideo = () => {
          const btn = document.querySelector<HTMLButtonElement>(`[data-testid="${buttonTestId}"]`)
          if (btn && !btn.disabled) {
            btn.click()
            return
          }
          if (Date.now() < deadline) window.setTimeout(tryGenerateVideo, 200)
        }
        window.setTimeout(tryGenerateVideo, swapMode || activeSubMode === 'mode-video-create' ? 0 : 200)
      }
    },
    [activeSubMode, createNewTab, editOnlyMode, importFiles, selectSubMode, studio]
  )

  const hasAnyModalOpen =
    commandPaletteOpen ||
    showMagicBar ||
    showSettings ||
    showShortcuts ||
    showExport ||
    showMcpModal ||
    showHealthModal ||
    showCases ||
    showVersionsModal ||
    Boolean(pendingCloseTab) ||
    Boolean(pendingDeleteMedia) ||
    studio.showGenModal

  // Global & Produce-stage scoped shortcuts (Decision D6)
  useGlobalShortcuts({
    activeStage,
    editOnlyMode,
    hasModalOpen: hasAnyModalOpen,
    onSelectStage: selectStage,
    onToggleCommandPalette: () => {
      if (commandPaletteOpen) {
        setCommandPaletteOpen(false)
      } else {
        openCommandPalette(false, '')
      }
    },
    onOpenCrewSwitcher: () => {
      openCommandPalette(false, 'crew ')
    },
    onOpenSettings: () => {
      setSettingsInitialTab('general')
      setShowSettings((v) => !v)
    },
    onSave: (forceSaveAs) => {
      if (activeStage === 'produce' || activeStage === 'compose' || activeStage === 'assets') {
        void studio.runAction('save_studio_project', {}, language === 'zh-CN' ? '制片工程已保存' : 'Studio project saved', false)
      } else {
        void handleSaveRoom(forceSaveAs)
      }
    },
    onOpenProject: () => void handleOpenRoom(),
    onUndo: () => {
      if (activeStage === 'produce' || activeStage === 'compose' || activeStage === 'assets') {
        void studio
          .runAction('history', { action: 'undo', scope: 'studio' }, language === 'zh-CN' ? '已撤销' : 'Undo', false)
          .then(() => {
            if (activeStage === 'compose') void studio.refreshCanvasGraph(false)
          })
      } else {
        doUndo()
      }
    },
    onRedo: () => {
      if (activeStage === 'produce' || activeStage === 'compose' || activeStage === 'assets') {
        void studio
          .runAction('history', { action: 'redo', scope: 'studio' }, language === 'zh-CN' ? '已重做' : 'Redo', false)
          .then(() => {
            if (activeStage === 'compose') void studio.refreshCanvasGraph(false)
          })
      } else {
        doRedo()
      }
    },
    onCycleTab: cycleTab,
    onEscape: () => {
      if (commandPaletteOpen) {
        setCommandPaletteOpen(false)
        return true
      }
      if (notificationPanelOpen) {
        setNotificationPanelOpen(false)
        return true
      }
      if (byoaDrawerOpen) {
        setByoaDrawerOpen(false)
        return true
      }
      if (studio.upscaleDrawerTarget) {
        studio.setUpscaleDrawerTarget(null)
        return true
      }
      if (studio.auditReport) {
        studio.setAuditReport(null)
        return true
      }
      if (studio.showGenModal) {
        studio.setShowGenModal(false)
        return true
      }
      return false
    },
    onProduceRenderDraft: studio.handleRenderCurrentShot,
    onProduceBatchDraft: studio.handleBatchDraft,
    onProducePrevShot: () => studio.handleStepShot(-1),
    onProduceNextShot: () => studio.handleStepShot(1),
    onProducePrevTake: () => studio.handleStepTake(-1),
    onProduceNextTake: () => studio.handleStepTake(1)
  })

  // Edit-stage scoped guard so DC single-key NLE shortcuts only execute inside Edit stage
  const editOnlyGuard = useCallback(
    <T extends unknown[]>(fn: (...args: T) => unknown) =>
      (...args: T): void => {
        if (activeStageRef.current !== 'edit') return
        void fn(...args)
      },
    []
  )

  useEditorShortcuts({
    projectRef,
    playheadRef,
    selectedClipIdRef,
    selectedClipIdsRef,
    fullscreenViewerRef,
    togglePlayback: editOnlyGuard(togglePlayback),
    toggleLoop: editOnlyGuard(toggleLoop),
    stepShuttle: editOnlyGuard(stepShuttle),
    stopPlayback: editOnlyGuard(stopPlayback),
    seekTo: editOnlyGuard(seekTo),
    jumpToAdjacentEdit: editOnlyGuard(jumpToAdjacentEdit),
    doUndo: editOnlyGuard(doUndo),
    doRedo: editOnlyGuard(doRedo),
    handleSaveRoom,
    handleOpenRoom,
    importFiles,
    createNewTab,
    closeActiveTab: () => requestCloseTab(activeTabId),
    cycleTab,
    handleCopyClips: editOnlyGuard(handleCopyClips),
    handleCutClips: editOnlyGuard(handleCutClips),
    handlePasteClips: editOnlyGuard(handlePasteClips),
    handleDuplicateClips: editOnlyGuard(handleDuplicateClips),
    handleCopyAttributes: editOnlyGuard(handleCopyAttributes),
    handlePasteAttributes: editOnlyGuard(handlePasteAttributes),
    handleCopyGrade: editOnlyGuard(handleCopyColorGrade),
    handlePasteGrade: editOnlyGuard(handlePasteColorGrade),
    handleAddDissolve: editOnlyGuard(handleAddDissolveToSelected),
    handleDetachAudio: editOnlyGuard(handleDetachAudioSelected),
    handleFreezeFrame: editOnlyGuard(handleFreezeFrameSelected),
    handleReverse: editOnlyGuard(handleReverseSelected),
    handleAddText: editOnlyGuard(handleAddTitle),
    handleToggleMuteClips: editOnlyGuard(handleToggleMuteClips),
    handleDeleteClips: editOnlyGuard(handleDeleteClips),
    handleRippleTrim: editOnlyGuard(handleRippleTrim),
    onRevealSelectedInMedia: editOnlyGuard(handleRevealSelectedInMedia),
    mutateProject: editOnlyGuard(mutateProject),
    onToggleFullscreen: editOnlyGuard(toggleFullscreenViewer),
    onExitFullscreen: () => applyFullscreenViewer(false),
    onToggleAudioScrubbing: editOnlyGuard(toggleAudioScrubbing),
    onOpenExport: () => {
      selectSubMode('mode-export')
    },
    onToggleMagicBar: () => openCommandPalette(false),
    onToggleSettings: () => {
      setSettingsInitialTab('general')
      setShowSettings((v) => !v)
    },
    onToggleShortcuts: () => setShowShortcuts((v) => !v),
    onZoomIn: editOnlyGuard(() => setTimelinePps((p) => Math.min(600, Math.round(p * 1.25)))),
    onZoomOut: editOnlyGuard(() => setTimelinePps((p) => Math.max(12, Math.round(p / 1.25)))),
    onZoomFit: editOnlyGuard(() => setFitSignal((v) => v + 1)),
    onSetTool: editOnlyGuard(setTool),
    onToggleSnap: editOnlyGuard(() => setSnapOn((v) => !v)),
    onToggleMagnetic: editOnlyGuard(handleToggleMagneticTimeline),
    onToggleSticky: editOnlyGuard(() => setStickyOn((v) => !v)),
    onToggleSkim: editOnlyGuard(() => setSkimOn((v) => !v)),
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
    if (!interactiveMattePickMode) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setInteractiveMattePickMode(false)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [interactiveMattePickMode])

  useEffect(() => {
    if (!interactiveMattePickMode) return
    if (!selectedClip || (selectedClip.kind !== 'video' && selectedClip.kind !== 'image')) {
      setInteractiveMattePickMode(false)
    }
  }, [interactiveMattePickMode, selectedClip])

  const loadFxPackages = useCallback(async (forceReload = false): Promise<void> => {
    const fn = forceReload ? window.directCut?.reloadFxPackages : window.directCut?.listFxPackages
    if (!fn) return
    setFxPackagesLoading(true)
    try {
      const res = await fn()
      if (res && Array.isArray(res.packages)) {
        setFxPackages(res.packages)
        if (forceReload) {
          showToast(
            language === 'zh-CN'
              ? `已重载 ${res.packages.length} 个声明式特效包`
              : `Reloaded ${res.packages.length} declarative FX packages`,
            2200
          )
        }
      }
    } catch {
      // ignore optional fx package bridge error
    } finally {
      setFxPackagesLoading(false)
    }
  }, [language, showToast])

  useEffect(() => {
    void loadFxPackages(false)
  }, [loadFxPackages])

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
        const captions = prev.captions ?? defaultCaptionTrack()
        return {
          ...prev,
          captions: {
            ...captions,
            hidden: false,
            style: {
              ...captions.style,
              ...captionPresetStyle(preset)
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

  const handleApplyFxPackage = useCallback(
    (pkg: FxPackageManifest): void => {
      const sid = selectedClipIdRef.current
      const curClip = sid ? projectRef.current.clips.find((c) => c.id === sid) : undefined
      const isAudioPkg = pkg.kind === 'audio'
      if (!curClip) {
        showToast(
          language === 'zh-CN'
            ? isAudioPkg
              ? '请先选中时间轴音频或视频片段'
              : '请先选中时间轴视频/图片片段'
            : isAudioPkg
              ? 'Select an audio or video clip first'
              : 'Select a video or image clip first',
          2200
        )
        return
      }
      if (isAudioPkg && curClip.kind !== 'audio' && curClip.kind !== 'video') {
        showToast(
          language === 'zh-CN' ? '音频扩展包只能添加到音频或视频片段' : 'Audio FX packages require an audio or video clip',
          2200
        )
        return
      }
      if (!isAudioPkg && curClip.kind === 'audio') {
        showToast(
          language === 'zh-CN' ? '视觉扩展包只能添加到视频/图片片段' : 'Video FX packages require a video or image clip',
          2200
        )
        return
      }
      const defaultParams: Record<string, number> = {}
      for (const p of pkg.params ?? []) {
        defaultParams[p.id] = p.defaultValue
      }
      mutateProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== curClip.id) return c
          return {
            ...c,
            fxStack: [
              ...(c.fxStack ?? []),
              {
                id: makeUuid(),
                kind: pkg.id,
                enabled: true,
                intensity: 1.0,
                ...(Object.keys(defaultParams).length > 0 ? { params: defaultParams } : {})
              }
            ]
          }
        })
      }))
      const pkgLabel = language === 'zh-CN' ? pkg.nameZh || pkg.name : pkg.name
      showToast(
        language === 'zh-CN' ? `已添加扩展特效包：${pkgLabel}` : `Applied FX Package: ${pkgLabel}`,
        2000
      )
    },
    [language, mutateProject, showToast]
  )

  const handleApplyTransitionPackage = useCallback(
    (pkg: FxPackageManifest): void => {
      const sid = selectedClipIdRef.current
      const curClip = sid ? projectRef.current.clips.find((c) => c.id === sid) : undefined
      if (!curClip) {
        showToast(
          language === 'zh-CN'
            ? '请先选中视频片段或独立转场片段再应用扩展转场包'
            : 'Select a video clip or transition clip first to apply a transition package',
          2200
        )
        return
      }
      if (curClip.kind === 'audio') {
        showToast(
          language === 'zh-CN'
            ? '声明式转场包仅适用于视频/图片/形状或独立转场片段'
            : 'Transition packages apply to visual clips or transition clips only',
          2200
        )
        return
      }
      const defaultParams: Record<string, number> = {}
      for (const p of pkg.params ?? []) {
        defaultParams[p.id] = p.defaultValue
      }
      const hasParams = Object.keys(defaultParams).length > 0
      mutateProject((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== curClip.id) return c
          if (c.kind === 'transition') {
            return {
              ...c,
              transitionClip: {
                kind: c.transitionClip?.kind ?? 'dissolve',
                intensity: c.transitionClip?.intensity ?? 1.0,
                ...(c.transitionClip?.targetTrackID ? { targetTrackID: c.transitionClip.targetTrackID } : {}),
                packageId: pkg.id,
                ...(hasParams ? { params: defaultParams } : {})
              }
            }
          }
          const maxDur = Math.max(0.1, Math.min(3.0, c.duration * 0.45))
          const nextDur = Math.min(maxDur, Math.max(0.1, c.transitionIn?.duration ?? 0.6))
          return {
            ...c,
            transitionIn: {
              kind: c.transitionIn?.kind ?? 'dissolve',
              duration: nextDur,
              packageId: pkg.id,
              ...(hasParams ? { params: defaultParams } : {})
            }
          }
        })
      }))
      const pkgLabel = language === 'zh-CN' ? pkg.nameZh || pkg.name : pkg.name
      showToast(
        language === 'zh-CN' ? `✨ 已应用扩展转场包：${pkgLabel}` : `✨ Applied Transition Package: ${pkgLabel}`,
        2200
      )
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

  const handleInsertSoundAsset = useCallback(
    async (item: {
      id: string
      name: string
      absPath: string
      category: string
      duration: number
    }): Promise<void> => {
      const existingAsset = projectRef.current.assets.find(
        (a) => a.path.toLowerCase() === item.absPath.toLowerCase()
      )
      let resolvedAsset: MediaAsset | undefined = existingAsset
      if (!resolvedAsset) {
        const probeRes = await window.directCut?.probeMedia?.(item.absPath)
        if (!probeRes?.ok) {
          showToast(
            probeRes?.error ||
              (language === 'zh-CN' ? `无法导入音频资产：${item.name}` : `Failed to load audio: ${item.name}`),
            2600
          )
          return
        }
        resolvedAsset = {
          id: probeRes.id || makeUuid(),
          path: probeRes.path || item.absPath,
          name: item.name || probeRes.name || item.id,
          kind: probeRes.kind || 'audio',
          duration: probeRes.duration && probeRes.duration > 0 ? probeRes.duration : item.duration || 1.0,
          width: probeRes.width || 0,
          height: probeRes.height || 0,
          fps: probeRes.fps || 30,
          hasAudio: probeRes.hasAudio ?? true,
          ...(probeRes.sourceColor ? { sourceColor: probeRes.sourceColor } : {})
        }
      }
      const assetToInsert: MediaAsset = resolvedAsset

      const start = Math.max(0, playheadRef.current)
      const clipDuration = Math.max(0.05, assetToInsert.duration > 0 ? assetToInsert.duration : item.duration || 1.0)
      const isBed = item.category === 'bgm' || item.category === 'ambience'
      const gainDB = isBed ? -14 : -3
      const fadeIn = isBed ? Math.min(0.35, clipDuration * 0.2) : Math.min(0.005, clipDuration * 0.05)
      const fadeOut = isBed ? Math.min(0.6, clipDuration * 0.3) : Math.min(0.02, clipDuration * 0.15)
      const newId = makeUuid()

      mutateProject((prev) => {
        const hasAsset = prev.assets.some((a) => a.id === assetToInsert.id)
        const nextAssets: MediaAsset[] = hasAsset ? prev.assets : [...prev.assets, assetToInsert]
        let targetTrackId = ''
        for (const tr of prev.audioTracks) {
          if (tr.locked) continue
          const busy = prev.clips.some(
            (c) =>
              c.trackID === tr.id &&
              c.start < start + clipDuration - 1e-4 &&
              c.start + c.duration > start + 1e-4
          )
          if (!busy) {
            targetTrackId = tr.id
            break
          }
        }
        let nextAudioTracks = prev.audioTracks
        if (!targetTrackId) {
          const newTrack: Track = {
            id: makeUuid(),
            kind: 'audio',
            hidden: false,
            muted: false,
            gainDB: 0,
            solo: false,
            locked: false,
            duckDB: -10
          }
          targetTrackId = newTrack.id
          nextAudioTracks = [...prev.audioTracks, newTrack]
        }

        return resolveOverlapsInProject(
          {
            ...prev,
            assets: nextAssets,
            audioTracks: nextAudioTracks,
            clips: [
              ...prev.clips,
              {
                id: newId,
                trackID: targetTrackId,
                kind: 'audio',
                assetID: assetToInsert.id,
                start,
                duration: clipDuration,
                sourceStart: 0,
                speed: 1,
                fadeIn,
                fadeOut,
                gainDB,
                color: { r: 0, g: 0, b: 0, a: 0 },
                text: defaultTextStyle('')
              }
            ]
          },
          new Set([newId])
        )
      })
      selectSingleClip(newId)
      showToast(
        language === 'zh-CN' ? `已插入音轨：${item.name}` : `Inserted sound: ${item.name}`,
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

  const handleToggleProxy = useCallback(async (): Promise<void> => {
    const nextEnabled = !projectRef.current.proxyEnabled
    mutateProject((prev) => ({
      ...prev,
      proxyEnabled: nextEnabled ? true : undefined
    }))
    await flushSyncProjectToNative()
    const res = await window.directCut?.callMcpTool?.('manage_proxies', {
      action: 'set_enabled',
      enabled: nextEnabled
    })
    if (res?.ok && res.updatedRoomJson) {
      applyReturnedRoomJson(res.updatedRoomJson)
    }
    if (nextEnabled) {
      void window.directCut?.callMcpTool?.('manage_proxies', { action: 'build', async: true })
    }
    showToast(
      nextEnabled
        ? language === 'zh-CN'
          ? '已开启媒体代理 (4K 流畅拖动)'
          : 'Media Proxy enabled (smooth 4K scrubbing)'
        : language === 'zh-CN'
          ? '已关闭媒体代理'
          : 'Media Proxy disabled',
      2200
    )
  }, [applyReturnedRoomJson, flushSyncProjectToNative, language, mutateProject, showToast])

  const handleOneClickAutoCaptions = useCallback(async (): Promise<void> => {
    if (!window.directCut?.transcribeMedia) return
    const preset = projectRef.current.captions?.style?.preset || 'bold_pop'
    showToast(language === 'zh-CN' ? '正在自动识别并生成样式字幕…' : 'Generating one-click styled captions…', 3000)
    const roomJson = serializeRoomDocument(projectRef.current)
    const res = await window.directCut.transcribeMedia(roomJson, {
      language: 'auto',
      vadFallback: true,
      applyToCaptions: true,
      replaceExisting: true,
      oneClickStyled: true,
      preset
    })
    if (res?.ok && res.roomJson) {
      applyReturnedRoomJson(
        res.roomJson,
        language === 'zh-CN'
          ? `一键智能字幕完成：${res.cueCount ?? 0} 条`
          : `Auto captions ready: ${res.cueCount ?? 0} cues`
      )
      return
    }
    showToast(
      res?.error || res?.note || (language === 'zh-CN' ? '未检测到语音内容' : 'No speech detected'),
      2600
    )
  }, [applyReturnedRoomJson, language, showToast])

  const commandActions: CommandPaletteAction[] = useCommandPaletteActions({
    language,
    editOnlyMode,
    proxyEnabled: Boolean(project.proxyEnabled),
    resolvedTheme,
    uiDensity,
    selectStage,
    selectSubMode,
    ensureStudioLoaded: studio.ensureStudioLoaded,
    onStudioAddShot: studio.handleAddShot,
    onStudioRenderCurrentShot: studio.handleRenderCurrentShot,
    onStudioBatchDraft: studio.handleBatchDraft,
    onPushStudioShotsToTimeline: useCallback(
      () => handlePushStudioShotsToTimeline({ action: 'append' }),
      [handlePushStudioShotsToTimeline]
    ),
    onOpenByoaDrawer: useCallback(() => setByoaDrawerOpen(true), []),
    crewDesks,
    onSelectCrewDesk: useCallback((deskId: string) => {
      setByoaFocusDeskId(deskId)
      setByoaDrawerOpen(true)
    }, []),
    onSpawnCrewPreset3Desk: useCallback(() => {
      if (!window.directCutCrew?.spawnPreset) return
      void window.directCutCrew.spawnPreset('h3_3desk_studio').then((res) => {
        if (res.desks?.[0]) setByoaFocusDeskId(res.desks[0].deskId)
        setByoaDrawerOpen(true)
        showToast(
          language === 'zh-CN'
            ? `已一键拉起 ${res.desks?.length || 0} 个小剧组工位`
            : `Spawned ${res.desks?.length || 0} mini-crew desks`,
          2600
        )
      })
    }, [language, showToast]),
    onOpenCrewInbox: useCallback(() => setCrewInboxOpen(true), []),
    onOpenTelaSettings: openTelaSettings,
    onCreateNewTab: createNewTab,
    onOpenRoom: useCallback(() => void handleOpenRoom(), [handleOpenRoom]),
    onSaveRoom: useCallback(() => void handleSaveRoom(false), [handleSaveRoom]),
    onOpenImport: handleOpenImport,
    onAutoEdit: useCallback(() => void handleAutoEdit(), [handleAutoEdit]),
    onOneClickAutoCaptions: useCallback(() => void handleOneClickAutoCaptions(), [handleOneClickAutoCaptions]),
    onToggleProxy: useCallback(() => void handleToggleProxy(), [handleToggleProxy]),
    onOpenUnifiedHealthCheck: openUnifiedHealthCheck,
    onOpenGeneralSettings: useCallback(() => {
      setSettingsInitialTab('general')
      setShowSettings(true)
    }, []),
    onOpenShortcuts: useCallback(() => setShowShortcuts(true), []),
    onCycleTheme: handleCycleTheme,
    onChangeUiDensity: handleChangeUiDensity,
    onChangeLanguage: useCallback((lang) => handleChangeLanguage(lang, false), [handleChangeLanguage]),
    onOpenMcpModal: useCallback(() => setShowMcpModal(true), [])
  })

  return (
    <>
      <div data-ui-playhead={uiPlayhead} style={{ display: 'contents' }}>
      <AppShell
        actionToast={actionToast}
        onDragOver={(e) => {
          if (
            draggingAssetRef.current ||
            e.dataTransfer.types.includes('application/x-directcut-asset') ||
            e.dataTransfer.types.includes('application/x-directcut-studio-take')
          ) {
            return
          }
          e.preventDefault()
          setDragHover(true)
        }}
        onDragLeave={() => setDragHover(false)}
        onDrop={(e) => {
          if (
            draggingAssetRef.current ||
            e.dataTransfer.types.includes('application/x-directcut-asset') ||
            e.dataTransfer.types.includes('application/x-directcut-studio-take')
          ) {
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
            for (const rp of roomPaths) {
              void openExternalRoomFile(rp, false).then(() => {
                const recalled = recallProjectStage(rp, 'edit')
                selectSubMode(recalled.subMode)
              })
            }
            if (cubePaths.length > 0) handleDropCubeOnClip(selectedClipIdRef.current, cubePaths[0])
            if (mediaPaths.length > 0) void importPathsWithFolders(mediaPaths)
          }
        }}
        titleBar={{
          isWindowsPlatform,
          language,
          tabs,
          activeTabId,
          recentFiles,
          activeStage,
          activeSubMode,
          editOnlyMode,
          busy: studio.busy || autoEditBusy,
          magicStage,
          magicWorker,
          magicColor,
          onSwitchTab: switchTab,
          onCloseTab: requestCloseTab,
          onCloseOtherTabs: closeOtherTabs,
          onCreateNewTab: () => {
            createNewTab()
            selectSubMode('mode-edit-timeline')
          },
          onOpenProject: () => {
            void handleOpenRoom().then(() => {
              const recalled = recallProjectStage(projectPathRef.current || projectTitleRef.current, 'edit')
              selectSubMode(editOnlyMode && isAiSubMode(recalled.subMode) ? 'mode-edit-timeline' : recalled.subMode)
            })
          },
          onOpenRecentFile: (fp) => {
            void openExternalRoomFile(fp, false).then(() => {
              const recalled = recallProjectStage(fp, 'edit')
              selectSubMode(editOnlyMode && isAiSubMode(recalled.subMode) ? 'mode-edit-timeline' : recalled.subMode)
            })
          },
          onSaveProject: (forceAs) => void handleSaveRoom(Boolean(forceAs)),
          onExportBundle: () => {
            if (editOnlyMode) return
            void studio.ensureStudioLoaded().then(() => studio.handleExportBundle())
          },
          onOpenTemplates: () => selectSubMode('mode-home'),
          onSelectSubMode: selectSubMode,
          onOpenCommandPalette: (magicMode) => openCommandPalette(Boolean(magicMode)),
          onAbortMagic: handleAbortMagic,
          onStagePrimaryAction: handleStagePrimaryAction,
          onGoHome: () => selectSubMode('mode-home')
        }}
        stageRail={{
          language,
          activeStage,
          activeSubMode,
          editOnlyMode,
          showSettings,
          showShortcuts,
          onSelectStage: selectStage,
          onOpenSettings: () => {
            setSettingsInitialTab('general')
            setShowSettings((v) => !v)
          },
          onOpenShortcuts: () => setShowShortcuts((v) => !v)
        }}
        statusBar={{
          language,
          theme,
          resolvedTheme,
          editOnlyMode,
          engineStatus,
          mcpStatus,
          hwStatus: studio.hwStatus,
          telaStatus: studio.telaStatus,
          telaQueue: mergedDownloadQueue,
          renderJobs: studio.jobs,
          exportJobs,
          gpuLock: gpuLockState,
          byoaReadyCount: studio.byoaAgents.filter((a) => a.installed).length,
          byoaDrawerOpen,
          crewInboxCount,
          crewInboxOpen,
          notifBadgeCount: unreadAlertCount,
          notificationPanelOpen,
          onOpenTelaSettings: openTelaSettings,
          onOpenMcpModal: () => setShowMcpModal(true),
          onToggleByoaDrawer: () => {
            setByoaDrawerOpen((v) => !v)
            if (!studio.studioLoaded) void studio.ensureStudioLoaded()
          },
          onToggleCrewInbox: () => setCrewInboxOpen((v) => !v),
          onChangeLanguage: (lang) => handleChangeLanguage(lang, false),
          onChangeTheme: handleChangeTheme,
          onToggleNotifications: () => {
            setNotificationPanelOpen((v) => !v)
            setUnreadAlertCount(0)
          },
          onCancelRenderJob: (jid) =>
            void studio.runAction('cancel_job', { jobId: jid }, language === 'zh-CN' ? '已取消渲染任务' : 'Cancelled job', false),
          onCancelExportJob: (jid) => void window.directCut?.cancelExportJob?.(jid),
          onShowExportInFolder: (fp) => void window.directCut?.showExportInFolder?.(fp),
          onClearFinishedExports: () => {
            void window.directCut?.clearFinishedExports?.().then((next) => {
              if (Array.isArray(next)) setExportJobs(next)
            })
          },
          onClearFinishedDownloads: () => {
            if (!editOnlyMode && studio.telaQueue && studio.telaQueue.tasks.length > 0) {
              void window.directCut?.tela?.clearFinishedDownloads?.()
            }
            if (localModelQueue && localModelQueue.tasks.length > 0) {
              void window.directCut?.clearFinishedModelDownloads?.().then((res) => {
                if (res?.snapshot?.queue) setLocalModelQueue(res.snapshot.queue)
              })
            }
          },
          onPauseDownload: (id) => {
            if (id.startsWith('local_model:')) {
              void window.directCut?.pauseModelDownload?.(id).then((res) => {
                if (res?.snapshot?.queue) setLocalModelQueue(res.snapshot.queue)
              })
            } else if (!editOnlyMode) {
              void window.directCut?.tela?.pauseDownload?.(id)
            }
          },
          onResumeDownload: (id) => {
            if (id.startsWith('local_model:')) {
              void window.directCut?.resumeModelDownload?.(id).then((res) => {
                if (res?.snapshot?.queue) setLocalModelQueue(res.snapshot.queue)
              })
            } else if (!editOnlyMode) {
              void window.directCut?.tela?.resumeDownload?.(id)
            }
          },
          onCancelDownload: (id) => {
            if (id.startsWith('local_model:')) {
              void window.directCut?.cancelModelDownload?.(id)
            } else if (!editOnlyMode) {
              void window.directCut?.tela?.cancelDownload?.(id)
            }
          },
          onPauseAllDownloads: () => {
            if (!editOnlyMode && studio.telaQueue && studio.telaQueue.tasks.length > 0) {
              void window.directCut?.tela?.pauseDownload?.()
            }
            if (localModelQueue && localModelQueue.tasks.length > 0) {
              void window.directCut?.pauseModelDownload?.().then((res) => {
                if (res?.snapshot?.queue) setLocalModelQueue(res.snapshot.queue)
              })
            }
          },
          onResumeAllDownloads: () => {
            if (!editOnlyMode && studio.telaQueue && studio.telaQueue.tasks.length > 0) {
              void window.directCut?.tela?.resumeDownload?.()
            }
            if (localModelQueue && localModelQueue.tasks.length > 0) {
              void window.directCut?.resumeModelDownload?.().then((res) => {
                if (res?.snapshot?.queue) setLocalModelQueue(res.snapshot.queue)
              })
            }
          },
          onLocateTask: (item) => {
            if (item.kind === 'render') {
              if (item.job.shotId) void handleBackToProduceShot(item.job.shotId)
              return
            }
            if (item.kind === 'export') {
              selectSubMode('mode-export')
              return
            }
            const task = item.job
            if (task.kind === 'local_ai_model' || task.id.startsWith('local_model:')) {
              openSettingsAtTab('models')
            } else if (task.kind === 'tela' || task.kind === 'tela_w4a4') {
              openTelaSettings()
            } else {
              openModelDownload(task.packIds?.[0] || task.modelId)
            }
          },
          onOpenTaskSettings: (item, target) => {
            if (item.kind === 'download' && (item.job.kind === 'local_ai_model' || item.job.id.startsWith('local_model:'))) {
              openSettingsAtTab('models')
              return
            }
            if (target === 'model') {
              openModelDownload(item.kind === 'download' ? item.job.packIds?.[0] || item.job.modelId : undefined)
            } else if (target === 'engine') {
              openTelaSettings()
            } else {
              openTelaSettingsSubTab(target)
            }
          }
        }}
        notificationCenter={{
          language,
          activeToast: activeShellToast,
          history: notifications,
          panelOpen: notificationPanelOpen,
          onDismissToast: () => setActiveShellToast(null),
          onClosePanel: () => setNotificationPanelOpen(false),
          onClearHistory: () => {
            setNotifications([])
            setUnreadAlertCount(0)
          },
          onCopyText: (txt) => {
            void window.directCut?.copyText?.(txt)
            pushNotification(language === 'zh-CN' ? '已复制通知内容' : 'Notification copied', 'info', 1800)
          }
        }}
      >
        {/* Stage 1: Start */}
        {activeStage === 'start' && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <StartStage
              language={language}
              subMode={activeSubMode}
              editOnlyMode={editOnlyMode}
              mcpStatus={mcpStatus}
              studio={studio}
              caseLoadingId={caseLoadingId}
              caseLoadingMode={caseLoadingMode}
              onLoadCase={(item, mode) => {
                if (item.source !== 'tela') selectSubMode('mode-edit-timeline')
                void handleLoadCase(item, mode)
              }}
              onImportDemoPack={() => {
                selectSubMode('mode-edit-timeline')
                void handleLoadSamples()
              }}
              onNewEditProject={() => {
                createNewTab()
                selectSubMode('mode-edit-timeline')
              }}
              onOpenProjectFile={() => {
                void handleOpenRoom().then(() => {
                  const recalled = recallProjectStage(projectPathRef.current || projectTitleRef.current, 'edit')
                  selectSubMode(editOnlyMode && isAiSubMode(recalled.subMode) ? 'mode-edit-timeline' : recalled.subMode)
                })
              }}
              onOpenRecentProjectFile={(fp) => {
                void openExternalRoomFile(fp, false).then(() => {
                  const recalled = recallProjectStage(fp, 'edit')
                  selectSubMode(editOnlyMode && isAiSubMode(recalled.subMode) ? 'mode-edit-timeline' : recalled.subMode)
                })
              }}
              onNavigateSubMode={selectSubMode}
              onOpenTelaSettings={openTelaSettings}
              onImportAudioToTimeline={importAudioToTimeline}
              onApplyRoomJson={applyReturnedRoomJson}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            />
          </Suspense>
        )}

        {/* Stage 2: Assets */}
        {activeStage === 'assets' && !editOnlyMode && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <AssetsStage
              language={language}
              subMode={activeSubMode}
              studio={studio}
              editMediaAssets={project.assets}
              editMediaThumbs={thumbs}
              editMediaOfflinePaths={offlinePaths}
              editMediaUsage={editMediaUsage}
              onOpenImportEditMedia={handleOpenImport}
              onAppendEditAssetToTimeline={appendAssetToTimeline}
              onNavigateSubMode={selectSubMode}
              onOpenTelaSettings={openTelaSettings}
              onOpenModelDownload={openModelDownload}
              onImportAudioToTimeline={importAudioToTimeline}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            />
          </Suspense>
        )}

        {/* Stage 3: Compose */}
        {activeStage === 'compose' && !editOnlyMode && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <ComposeStage
              language={language}
              subMode={activeSubMode}
              studio={studio}
              onNavigateSubMode={selectSubMode}
              onOpenMusicStudio={() => {
                selectSubMode('mode-music')
              }}
              onOpenTelaSettings={openTelaSettings}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            />
          </Suspense>
        )}

        {/* Stage 4: Produce */}
        {activeStage === 'produce' && !editOnlyMode && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <ProduceStage
              language={language}
              studio={studio}
              onNavigateSubMode={selectSubMode}
              onOpenTelaSettings={openTelaSettings}
              onOpenModelDownload={openModelDownload}
              onOpenHealthCheck={openUnifiedHealthCheck}
              timelineShotCount={creationTimelineShotCount}
              checkedShotIds={creationCheckedShotIds}
              onCheckedShotIdsChange={setCreationCheckedShotIds}
              onPushShotsToTimeline={async ({ shotIds }) => {
                await handlePushStudioShotsToTimeline({ action: 'append', shotIds })
              }}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            />
          </Suspense>
        )}

        {/* Stage 6: Deliver */}
        {activeStage === 'deliver' && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <DeliverStage
              language={language}
              subMode={activeSubMode}
              editOnlyMode={editOnlyMode}
              project={project}
              projectPath={projectPath}
              projectTitle={projectTitle}
              playheadSec={playheadRef.current}
              studio={studio}
              exportJobs={exportJobs}
              onSeekTo={(timeSec) => {
                selectSubMode('mode-edit-timeline')
                seekTo(timeSec)
              }}
              onOpenHealthCheck={openUnifiedHealthCheck}
              onExportRoom={() => void handleExportProjectVariant('room')}
              onExportDcut={() => void handleExportProjectVariant('dcut')}
              onExportEnqueued={(filename) => showToast(`${ex.exportEnqueuedToast}: ${filename}`, 2800)}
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
              onNavigateSubMode={selectSubMode}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            />
          </Suspense>
        )}

        {/* Stage 7: Dedicated Music Production Studio (zero Tela probe on entry) */}
        {activeStage === 'music' && !editOnlyMode && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <MusicStage
              language={language}
              assets={studio.assets}
              shots={studio.shots}
              editOnlyMode={editOnlyMode}
              onOpenSettings={openTelaSettings}
              onRefreshState={studio.refreshState}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
              onApplyRoomJson={(roomJson, label) => {
                try {
                  const parsed = JSON.parse(roomJson) as { project?: Project }
                  const raw = (parsed.project ?? parsed) as Project
                  if (raw && Array.isArray(raw.clips)) {
                    mutateProject(() => normalizeLoadedProject(raw))
                    if (label) showToast(label, 3000)
                  }
                } catch {
                  // ignore malformed room json
                }
              }}
              onOpenVoiceStudio={() => selectSubMode('mode-voice')}
              onImportAudioToTimeline={importAudioToTimeline}
            />
          </Suspense>
        )}

        {/* Stage: Dedicated Image Generation, Editing & Image Library */}
        {activeStage === 'image' && !editOnlyMode && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <ImageStage
              language={language}
              subMode={activeSubMode}
              studio={studio}
              onNavigateSubMode={selectSubMode}
              onOpenTelaSettings={openTelaSettings}
              onOpenModelDownload={openModelDownload}
              onImportImageToTimeline={importAudioToTimeline}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            />
          </Suspense>
        )}

        {/* Stage: Dedicated Video Generation, Library & History */}
        {activeStage === 'video' && !editOnlyMode && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <VideoStage
              language={language}
              subMode={activeSubMode}
              studio={studio}
              showcasePreview={showcasePreview}
              onNavigateSubMode={selectSubMode}
              onOpenTelaSettings={openTelaSettings}
              onOpenModelDownload={openModelDownload}
              onSendVideoToTimeline={importAudioToTimeline}
              onOpenProduceWorkbench={() => selectSubMode('mode-video')}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            />
          </Suspense>
        )}

        {/* Stage 8: Dedicated Voice Creator & Personal Voice Library */}
        {activeStage === 'voice' && !editOnlyMode && (
          <Suspense fallback={STAGE_LOADING_FALLBACK}>
            <VoiceCreatorStage
              language={language}
              assets={studio.assets}
              shots={studio.shots}
              onOpenSettings={() => openTelaSettingsSubTab('storage')}
              onRefreshState={studio.refreshState}
              onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
              onImportAudioToTimeline={importAudioToTimeline}
            />
          </Suspense>
        )}

        {/* Stage 5: Edit (Mounted lazily on first entry, then kept alive to preserve WebGL2 context) */}
        {(editStageMounted || activeStage === 'edit') && (
          <Suspense fallback={activeStage === 'edit' ? STAGE_LOADING_FALLBACK : null}>
            <EditStage
          visible={activeStage === 'edit'}
          activeSubMode={activeSubMode}
          magicEditingLock={magicEditingLock}
          libWidth={libWidth}
          timelineHeight={timelineHeight}
          clampLibWidth={clampLibWidth}
          clampTimelineHeight={clampTimelineHeight}
          onLibWidthChange={setLibWidth}
          onTimelineHeightChange={setTimelineHeight}
          timelineRef={timelineRef}
          timelineBodyRef={timelineBodyRef}
          timelineAutoScrolledRef={timelineAutoScrolledRef}
          voiceoverOpen={voiceoverOpen}
          resourceDockProps={{
            language,
            libWidth,
            dragHover,
            selectedClip,
            activeLookId: grade.look,
            playheadSec: playheadRef.current,
            onApplyRoomJson: applyReturnedRoomJson,
            onOneClickAutoCaptions: () => void handleOneClickAutoCaptions(),
            onToast: showToast,
            onApplyFx: handleApplyGalleryFx,
            fxPackages,
            fxPackagesLoading,
            onReloadFxPackages: () => loadFxPackages(true),
            onApplyFxPackage: handleApplyFxPackage,
            onApplyTransitionPackage: handleApplyTransitionPackage,
            onOpenModelManager: () => {
              setSettingsInitialTab('models')
              setShowSettings(true)
            },
            onApplyTransition: handleApplyGalleryTransition,
            onAddTransitionClip: (kind, dur) => handleAddTransitionClip(kind, dur),
            onApplyLook: handleApplyGalleryLook,
            onApplyTextAnimation: handleApplyGalleryTextAnimation,
            onAddShape: (shapeKind) => handleAddShape(shapeKind),
            onAddPlainTitle: handleAddTitle,
            onAddTitlePreset: handleAddTitlePreset,
            onInsertSoundAsset: handleInsertSoundAsset,
            onOpenGallery: (tab) => {
              setGalleryInitialTab(tab)
              selectSubMode('mode-edit-gallery')
            },
            generatedTakes,
            onPushGeneratedTake: (shotId) =>
              void handlePushStudioShotsToTimeline({
                action: 'append',
                shotIds: [shotId],
                silentGoEditToast: true
              }),
            onRefreshGeneratedTakes: () => void studio.refreshState(),
            onOpenProduceStage: () => selectSubMode('mode-video'),
            totalAssetsCount: project.assets.length,
            allAssets: project.assets,
            filteredAssets,
            folders,
            hiddenSet,
            offlinePaths,
            thumbs,
            filmstrips,
            assetBpm,
            aiSearchSnippets,
            searchQuery,
            mediaFilter,
            activeFolderId,
            activeDiskDir,
            showHiddenMedia,
            showCases,
            folderDraftMode,
            folderDraftName,
            revealTarget,
            draggingAssetRef,
            draggingAssetsRef,
            onSearchQueryChange: setSearchQuery,
            onMediaFilterChange: setMediaFilter,
            onActiveFolderChange: setActiveFolderId,
            onActiveDiskDirChange: setActiveDiskDir,
            onMountWatchFolder: () => void handleMountWatchFolder(),
            onSyncDiskFolders: () => void handleSyncDiskFolders(),
            diskSyncBusy,
            onPruneFolders: handlePruneFolders,
            onToggleShowHidden: () => setShowHiddenMedia((v) => !v),
            onFolderDraftModeChange: setFolderDraftMode,
            onFolderDraftNameChange: setFolderDraftName,
            onCommitFolderDraft: handleCommitFolderDraft,
            onOpenCases: () => setShowCases(true),
            onLoadSamples: () => void handleLoadSamples(),
            onOpenImport: handleOpenImport,
            onAppendAsset: appendAssetToTimeline,
            onAppendAssets: appendAssetsToTimeline,
            onEnsureFilmstrip: (asset) => void loadFilmstripForAsset(asset, 8),
            onHoverSourcePreview: (asset, t) => void paintSourcePreviewFrame(asset, t, 'source'),
            onOpenMediaContextMenu: openMediaContextMenu,
            onOpenFolderContextMenu: openFolderContextMenu
          }}
          previewStageProps={{
            language,
            projectWidth: project.width,
            projectHeight: project.height,
            projectFps: project.fps,
            onChangeAspect: (w, h) => { mutateProject((prev) => ({ ...prev, width: w, height: h })); showToast(`${w}×${h}`, 1600) },
            totalDurationFormatted,
            renderWidth: previewRenderDims.w,
            renderHeight: previewRenderDims.h,
            viewerCssSize,
            selectedClip,
            showGuides,
            showSafeZones,
            safeZones,
            slipPreview,
            activeCaption: activeCanvasCaption,
            interactiveMattePickMode,
            interactiveMattePositive,
            playheadRef,
            playheadSec: uiPlayhead,
            onInteractiveMattePositiveChange: setInteractiveMattePositive,
            onExitInteractiveMattePickMode: () => setInteractiveMattePickMode(false),
            overlayEnabled,
            isPlaying,
            isLooping,
            fullscreenViewer,
            isTimelineEmpty: project.clips.length === 0 && !activeShowPlan && magicStage !== 'editing',
            sourcePreviewBadge,
            shuttleRate,
            renderBackend: previewBackend,
            preloadHit: lastPreloadHit,
            transportMode: lastTransportMode,
            composeMs: lastComposeMs,
            viewerStageRef,
            previewCanvasRef,
            tcDomRef,
            meterCanvasRef,
            meterDbRef,
            meterClipRef,
            onResetMeterClip: resetMeterClip,
            onToggleGuides: () => setShowGuides((v) => !v),
            onToggleSafeZones: handleToggleSafeZones,
            onPlaceTextInSafeZone: () => void handlePlaceTextInSafeZone(),
            onQuickUpdateCaptionText: handleQuickUpdateCaptionText,
            onQuickSelectCaptionPreset: handleQuickSelectCaptionPreset,
            onAvoidFaceSafeZone: () => void handleAvoidFaceSafeZone(),
            onToggleOverlay: () => setOverlayEnabled((v) => !v),
            onToggleFullscreen: toggleFullscreenViewer,
            onToggleLoop: toggleLoop,
            onTogglePlayback: () => void togglePlayback(),
            onPrevEdit: () => jumpToAdjacentEdit('prev'),
            onNextEdit: () => jumpToAdjacentEdit('next'),
            onStepFrame: (deltaFrames) => {
              void stopPlayback()
              const ef = effectiveFps(project.fps)
              const nextT = Math.max(0, playheadRef.current + deltaFrames / ef)
              seekTo(isFrameQuantizeEnabled(project) ? snapToFrame(nextT, project.fps) : nextT)
            },
            onSeek: (sec) => {
              void stopPlayback()
              seekTo(sec)
            },
            onOpenImport: handleOpenImport,
            onOpenCases: () => setShowCases(true),
            onUpdateClipLive: updateSelectedClipLive,
            onCommit: handleCommitInspectorEdit
          }}
          inspectorProps={{
            project,
            projectTitle,
            language,
            totalDur,
            selectedClip,
            selectedClipCount: selectedClipIds.size,
            selectedClipIds,
            onOpenTimelineGenerative: editOnlyMode ? undefined : openTimelineGenerative,
            grade,
            scopeMode,
            showInspectorCaptions,
            playheadRef,
            onToggleInspectorCaptions: () => setShowInspectorCaptions((v) => !v),
            onScopeModeChange: setScopeMode,
            onUpdateSelectedGrade: updateSelectedGrade,
            onUpdateSelectedClip: updateSelectedClip,
            onUpdateSelectedClipLive: updateSelectedClipLive,
            onRetimeClips: retimeSelectedClips,
            onMutateProject: mutateProject,
            onLiveProject: liveProject,
            onApplyRoomJson: applyReturnedRoomJson,
            onCommit: handleCommitInspectorEdit,
            onSeek: (t) => seekTo(t),
            onToast: (msg) => showToast(msg, 2600),
            onCopyClipAttrs: handleCopyAttributes,
            onPasteClipAttrs: handlePasteAttributes,
            onReverseClip: handleReverseSelected,
            onRevealClipAsset: handleRevealSelectedInMedia,
            showSafeZones,
            onToggleSafeZones: handleToggleSafeZones,
            onAvoidFaceSafeZone: handleAvoidFaceSafeZone,
            transcriptsByPath,
            onOpenGallery: (tab) => {
              setGalleryInitialTab(tab)
              selectSubMode('mode-edit-gallery')
            },
            onApplyNamedLayout: (layoutId) => void handleApplyNamedLayout(layoutId),
            onRunAutoReframe: () => void handleRunAutoReframe(),
            onRunObjectTrack: () => void handleRunObjectTrack(),
            onCenterTransitionClipAtNearestCut: handleCenterTransitionClipAtNearestCut,
            interactiveMattePickMode,
            interactiveMattePositive,
            onToggleInteractiveMattePickMode: (next) =>
              setInteractiveMattePickMode((cur) => (typeof next === 'boolean' ? next : !cur)),
            onInteractiveMattePositiveChange: setInteractiveMattePositive,
            fxPackages,
            outdatedStudioClipIds,
            onBackToProduceShot: (shotId) => void handleBackToProduceShot(shotId),
            onUpdateStudioTake: (clipId, shotId) => void handleUpdateStudioTake(clipId, shotId)
          }}
          timelineTabsProps={{
            language,
            timelines: projectTimelines,
            activeTimelineId,
            onSwitchTimeline: handleSwitchTimeline,
            onCreateTimeline: handleCreateTimeline,
            onDuplicateTimeline: handleDuplicateTimeline,
            onRenameTimeline: handleRenameTimeline,
            onDeleteTimeline: handleDeleteTimeline
          }}
          timelineToolbarProps={{
            language,
            tool,
            hasSelection: selectedClipIds.size > 0 || Boolean(selectedClipId),
            canMergeClips,
            silenceCutBusy,
            timelinePps,
            stripMode,
            snapOn,
            stickyOn,
            carryOverlays,
            frameQuantizeOn,
            magneticTimelineOn,
            linkageOn,
            skimOn,
            audioScrubOn,
            showSafeZones,
            inPoint: project.inPoint,
            outPoint: project.outPoint,
            totalDuration: totalDur,
            onSelectTool: setTool,
            onSplit: handleTimelineSplit,
            onRippleTrimHead: () => handleRippleTrim('head'),
            onRippleTrimTail: () => handleRippleTrim('tail'),
            onFreezeFrame: handleFreezeFrameSelected,
            onReverseClip: handleReverseSelected,
            onMirrorClip: () => { if (!selectedClip || selectedClip.kind === 'audio') return; const tr = selectedClip.transform ?? { scale: 1, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, flipH: false, flipV: false }; updateSelectedClip({ transform: { ...tr, flipH: !tr.flipH } }) },
            onRotateClip90: () => { if (!selectedClip || selectedClip.kind === 'audio') return; const tr = selectedClip.transform ?? { scale: 1, x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, flipH: false, flipV: false }; updateSelectedClip({ transform: { ...tr, rotation: ((tr.rotation ?? 0) + 90) % 360 } }) },
            onMergeClips: () => handleMergeClips(),
            onDelete: handleTimelineDelete,
            onUndo: doUndo,
            onRedo: doRedo,
            onAddTitle: handleAddTitle,
            onAddSolid: handleAddSolid,
            onAddTrack: handleAddTrack,
            onCloseGaps: handleCloseGaps,
            onCutSilences: () => void handleRemoveSilences(selectedClipId ?? undefined),
            onPpsChange: setTimelinePps,
            onZoomFit: () => setFitSignal((v) => v + 1),
            onToggleStrip: () => setStripMode((v) => !v),
            onToggleSnap: () => setSnapOn((v) => !v),
            onToggleSticky: () => setStickyOn((v) => !v),
            onToggleCarryOverlays: () => setCarryOverlays((v) => !v),
            onToggleFrameQuantize: handleToggleFrameQuantize,
            onToggleMagneticTimeline: handleToggleMagneticTimeline,
            onToggleLinkage: handleToggleLinkage,
            onToggleSkim: () => setSkimOn((v) => !v),
            onToggleAudioScrub: toggleAudioScrubbing,
            onToggleSafeZones: handleToggleSafeZones,
            onSeekTo: (sec) => seekTo(sec),
            voiceoverOpen,
            onToggleVoiceover: () => setVoiceoverOpen((v) => !v),
            onClearInOut: () => {
              mutateProject((prev) => ({ ...prev, inPoint: undefined, outPoint: undefined }))
              showToast(ex.scInOutClear, 1600)
            },
            onOpenMagicAi: hideMagic ? undefined : () => openCommandPalette(true),
            onAutoEdit: hideMagic ? undefined : () => void handleAutoEdit(),
            onAutoCaptions: () => void handleOneClickAutoCaptions(),
            onToggleProxy: () => void handleToggleProxy(),
            proxyEnabled: Boolean(project.proxyEnabled),
            onOpenHealthCheck: openUnifiedHealthCheck
          }}
          voiceoverProps={{
            language,
            playheadSec: playheadRef.current,
            onApplyRoomJson: applyReturnedRoomJson,
            onToast: showToast,
            onClose: () => setVoiceoverOpen(false)
          }}
          trackHeadersProps={{
            language,
            orderedTrackLabels,
            clips: project.clips,
            rowHeight: timelineRowHeight,
            showCaptionRow,
            onOpenCaptionInspector: () => setShowInspectorCaptions(true),
            onToggleCaptionHidden: () =>
              mutateProject((prev) =>
                prev.captions ? { ...prev, captions: { ...prev.captions, hidden: !prev.captions.hidden } } : prev
              ),
            onMutateProject: mutateProject,
            onLiveProject: liveProject,
            onCommitLive: commitLive,
            onDeleteTrack: handleDeleteTrack,
            onDropToTrackHeader: handleDropToTrackHeader
          }}
          timelineCanvasProps={{
            language,
            project,
            thumbs,
            filmstrips,
            gradedFilmstrips,
            waveforms,
            selectedClipId,
            selectedClipIds,
            tool,
            stripMode,
            snapOn,
            stickyOn,
            carryOverlays,
            skimOn,
            audioScrubOn,
            isPlaying,
            themeKey: resolvedTheme,
            pps: timelinePps,
            rowHeight: timelineRowHeight,
            scrollX: timelineScrollX,
            transcriptsByPath,
            onScrollXChange: setTimelineScrollX,
            onViewportWidthChange: setTimelineViewportW,
            onPpsChange: setTimelinePps,
            fitSignal,
            draggingAssetRef,
            draggingAssetsRef,
            playheadRef,
            magicMarksRef,
            onSeek: (t, scrubAudio) => seekTo(t, Boolean(scrubAudio)),
            onSelectionChange: updateSelection,
            onSplitAt: (t, clipId) =>
              mutateProject((prev) =>
                splitProjectAt(
                  prev,
                  isFrameQuantizeEnabled(prev) ? snapToFrame(t, prev.fps) : t,
                  clipId ? new Set([clipId]) : undefined
                )
              ),
            onMoveOrTrimClip: handleTimelineMoveOrTrim,
            onTrimClips: handleTimelineTrimClips,
            onMoveClips: handleTimelineMoveClips,
            onFadeClip: handleTimelineFadeClip,
            onSetClipGainLive: handleSetClipGainLive,
            onSetClipTransitionDurationLive: handleSetClipTransitionDurationLive,
            onAltCloneMove: handleAltCloneMove,
            onMutateProject: mutateProject,
            onLiveProject: liveProject,
            onDropAssetAt: handleDropAssetAt,
            onDropAssetsAt: handleDropAssetsAt,
            onDropGeneratorAt: handleDropGeneratorAt,
            onDropCubeOnClip: handleDropCubeOnClip,
            onDropExternalFilesAt: (paths, startSec, trackId) => void handleDropExternalFilesAt(paths, startSec, trackId),
            onOpenExternalRoomFile: (path) => void openExternalRoomFile(path, false),
            onSkimPreview: handleSkimPreview,
            onTrimSourcePreview: (asset, srcSec, label) => void paintSourcePreviewFrame(asset, srcSec, 'trim', label),
            onSlipPreviewChange: setSlipPreview,
            onCommitEdit: handleCommitTimelineEdit,
            onClipContextMenu: openClipContextMenu,
            onTrackGapContextMenu: openTrackGapContextMenu,
            outdatedStudioClipIds,
            onDropStudioTakeAt: handleDropStudioTakeAt
          }}
          rowScaleProps={{
            rowHeight: timelineRowHeight,
            title: wb.rowHeightHint,
            onChange: setTimelineRowHeight
          }}
          zoomScrollProps={{
            totalDuration: totalDur,
            pps: timelinePps,
            scrollX: timelineScrollX,
            viewportWidth: timelineViewportW,
            onPpsChange: setTimelinePps,
            onScrollXChange: setTimelineScrollX
          }}
          multicamProps={{
            language,
            project,
            playhead: uiPlayhead,
            thumbs,
            onApplyProject: (nextProj) => mutateProject(() => normalizeLoadedProject(nextProj)),
            onMutateProject: mutateProject,
            onToast: (msg) => showToast(msg, 2600)
          }}
          transcriptProps={{
            language,
            project,
            playhead: playheadRef.current,
            onSeek: (t) => seekTo(t),
            onApplyRoomJson: (roomJson, toastMsg) => {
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
            },
            onToast: (msg, ms) => showToast(msg, ms ?? 2600),
            onClose: () => selectSubMode('mode-edit-timeline')
          }}
          galleryProps={{
            language,
            project,
            playhead: uiPlayhead,
            selectedClip,
            initialTab: galleryInitialTab,
            onApplyFx: handleApplyGalleryFx,
            onApplyTransition: handleApplyGalleryTransition,
            onApplyLook: handleApplyGalleryLook,
            onApplyLayout: (layoutId) => void handleApplyNamedLayout(layoutId),
            onApplyCaptionPreset: handleQuickSelectCaptionPreset,
            onApplyTextAnimation: handleApplyGalleryTextAnimation,
            onApplyMotion: (motion) => updateSelectedClip({ motion }),
            onAddShape: (shapeKind) => handleAddShape(shapeKind),
            onAddTransitionClip: (kind, dur) => handleAddTransitionClip(kind, dur),
            onInsertSoundAsset: handleInsertSoundAsset
          }}
            />
            <EditStageReadyNotifier onReady={handleEditStageReady} />
          </Suspense>
        )}
      </AppShell>
      </div>

      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            initialMagicMode={commandPaletteInitialMagic}
            initialQuery={commandPaletteInitialQuery}
            language={language}
            actions={commandActions}
            project={project}
            playheadRef={playheadRef}
            selectedClipId={selectedClipId}
            swarmEnabled={swarmEnabled}
            onClose={() => setCommandPaletteOpen(false)}
            onEnterEditStage={() => {
              if (activeStage !== 'edit') selectSubMode('mode-edit-timeline')
            }}
            onOpenMagicSettings={() => {
              setSettingsInitialTab('ai')
              setShowSettings(true)
            }}
            onAutoEdit={() => void handleAutoEdit()}
            onRecordHistory={recordMagicHistory}
            onToast={(msg, ms) => showToast(msg, ms ?? 3200)}
            onMagicStageChange={handleMagicStageEvent}
            onStartShowPlan={(plan) => triggerShowPlan(plan)}
            onMagicNote={(note) => scheduleMagicNote(note, 350)}
          />
        </Suspense>
      )}

      {!editOnlyMode && (byoaDrawerOpen || byoaEverOpened) && (
        <Suspense fallback={null}>
          <ByoaDirectorDrawer
            lang={language}
            open={byoaDrawerOpen}
            projectSummary={`${projectTitle} · ${project.assets.length} media · ${studio.shots.length} shots`}
            initialDeskId={byoaFocusDeskId}
            onClose={() => setByoaDrawerOpen(false)}
            onRefreshWorkspace={async () => {
              await studio.refreshState()
              await studio.refreshCanvasGraph(false)
            }}
            onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
            onOpenAnnotate={(deskId) => {
              setAnnotateDeskId(deskId)
              setAnnotateOpen(true)
            }}
            onOpenInbox={() => setCrewInboxOpen((v) => !v)}
            onJumpToTimecode={(sec) => {
              playheadRef.current = Math.max(0, sec)
              setUiPlayhead(Math.max(0, sec))
              if (activeStage !== 'edit') setActiveSubMode('mode-edit-timeline')
            }}
            onPreviewGhostClips={(worker, color, ghostClips) => {
              handleMagicStageEvent({
                state: 'thinking',
                worker,
                color,
                activity: `${worker} draft preview`,
                ghostClips: ghostClips as any
              })
            }}
          />
        </Suspense>
      )}

      {!editOnlyMode && crewInboxOpen && (
        <Suspense fallback={null}>
          <CrewInboxPopover
            lang={language}
            open={crewInboxOpen}
            desks={crewDesks}
            projectSummary={`${projectTitle} · ${project.assets.length} media · ${studio.shots.length} shots`}
            onClose={() => setCrewInboxOpen(false)}
            onOpenDesk={(deskId) => {
              setByoaFocusDeskId(deskId)
              setByoaDrawerOpen(true)
              if (!studio.studioLoaded) void studio.ensureStudioLoaded()
            }}
            onJumpToTimecode={(sec) => {
              playheadRef.current = Math.max(0, sec)
              setUiPlayhead(Math.max(0, sec))
              if (activeStage !== 'edit') setActiveSubMode('mode-edit-timeline')
            }}
            onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
          />
        </Suspense>
      )}

      {!editOnlyMode && annotateOpen && (
        <Suspense fallback={null}>
          <DirectorAnnotateOverlay
            lang={language}
            open={annotateOpen}
            context={{
              anchorKind: activeStage === 'edit' ? 'timeline_frame' : 'shot_card',
              stage: activeStage,
              ...(activeStage === 'edit'
                ? { timecodeSec: playheadRef.current, ...(selectedClipId ? { clipId: selectedClipId } : {}) }
                : studio.selectedShot?.id
                  ? { shotId: studio.selectedShot.id }
                  : {}),
              ...(annotateDeskId ? { deskId: annotateDeskId } : {})
            }}
            desks={crewDesks}
            captureFrame={async () => {
              try {
                const canvas = document.querySelector<HTMLCanvasElement>('.preview-canvas, [data-testid="program-canvas"] canvas')
                if (canvas && canvas.width > 0 && canvas.height > 0) {
                  return canvas.toDataURL('image/png')
                }
              } catch {
                // fallback to main process get_frame
              }
              if (window.directCutCrew?.captureFrame) {
                const res = await window.directCutCrew.captureFrame(playheadRef.current)
                if (res?.ok && res.dataUrl) return res.dataUrl
              }
              return null
            }}
            onClose={() => setAnnotateOpen(false)}
            onSaved={() => {
              if (!byoaDrawerOpen) setByoaDrawerOpen(true)
            }}
            onNotify={(msg, err) => pushNotification(msg, err ? 'error' : 'info')}
          />
        </Suspense>
      )}

      {!editOnlyMode && timelineGenInit && (
        <Suspense fallback={null}>
          <TimelineGenerativeModal
            open={Boolean(timelineGenInit)}
            lang={language}
            init={timelineGenInit}
            etaSummary={timelineGenEta}
            busy={timelineGenBusy}
            result={timelineGenResult}
            onClose={() => {
              setTimelineGenInit(null)
              setTimelineGenResult(null)
            }}
            onActionChange={(action, durationSec, candidates) => {
              const fn = window.directCut?.estimateRenderEta
              if (!fn) return
              void fn({
                kind: 'video',
                mode: action === 'bridge_gap' ? 'fl2va' : action === 'extend_clip' ? 'i2va' : 'ref2va',
                frames: Math.max(17, Math.round(durationSec * 24)),
                takes: candidates,
                steps: 4
              })
                .then((res) => {
                  if (res && typeof res.estimatedSec === 'number' && res.estimatedSec > 0) {
                    setTimelineGenEta(`~${Math.round(res.estimatedSec)}s`)
                  }
                })
                .catch(() => {})
            }}
            onRun={async (payload: TimelineGenerativeRunPayload) => {
              setTimelineGenBusy(true)
              try {
                const res = await window.directStudio.callTool<Record<string, unknown>>(
                  'timeline_generative_edit',
                  {
                    action: payload.action,
                    clip_id: payload.clipId,
                    track: payload.trackId,
                    gap_time: payload.gapTimeSec,
                    duration_sec: payload.durationSec,
                    extend_sec: payload.action === 'extend_clip' ? payload.durationSec : undefined,
                    retake_mode: payload.retakeMode,
                    prompt: payload.prompt,
                    dialogue: payload.dialogue,
                    candidates: payload.candidates,
                    ripple: payload.ripple,
                    dry_run: payload.dryRun
                  }
                )
                if (!res?.ok) {
                  const errMsg = res?.error || String(res?.data?.message || 'Timeline generative edit failed')
                  const explained = await window.directCut?.explainRenderFailure?.(
                    errMsg,
                    language.startsWith('en') ? 'en' : 'zh'
                  )
                  setTimelineGenResult({ ok: false, error: errMsg, failure: explained ? normalizeFailureCardData(explained) : undefined })
                  return
                }
                const d = (res.data || {}) as Record<string, unknown>
                setTimelineGenResult({
                  ok: true,
                  shotId: typeof d.shotId === 'string' ? d.shotId : undefined,
                  opId: typeof d.opId === 'string' ? d.opId : undefined,
                  status: typeof d.status === 'string' ? d.status : undefined,
                  takes: Array.isArray(d.takes) ? (d.takes as TimelineGenerativeOpResult['takes']) : undefined
                })
                await studio.refreshState()
              } finally {
                setTimelineGenBusy(false)
              }
            }}
            onApplyTake={async (shotId, takeId) => {
              setTimelineGenBusy(true)
              try {
                const res = await window.directStudio.callTool<Record<string, unknown>>(
                  'timeline_generative_edit',
                  { action: 'apply_take', shot_id: shotId, take_id: takeId }
                )
                if (!res?.ok) {
                  const errMsg = res?.error || 'Failed to apply take'
                  const explained = await window.directCut?.explainRenderFailure?.(
                    errMsg,
                    language.startsWith('en') ? 'en' : 'zh'
                  )
                  setTimelineGenResult({ ok: false, error: errMsg, failure: explained ? normalizeFailureCardData(explained) : undefined })
                  return
                }
                await studio.refreshState()
                showToast('Applied generated take to timeline')
                setTimelineGenInit(null)
                setTimelineGenResult(null)
              } finally {
                setTimelineGenBusy(false)
              }
            }}
          />
        </Suspense>
      )}

      {!editOnlyMode && Boolean(studio.upscaleDrawerTarget) && (
        <Suspense fallback={null}>
          <UpscaleDrawer
            lang={language}
            open={Boolean(studio.upscaleDrawerTarget)}
            target={studio.upscaleDrawerTarget}
            hwStatus={studio.hwStatus}
            previewConfig={studio.studioState?.previewConfig || null}
            busy={studio.busy}
            onClose={() => studio.setUpscaleDrawerTarget(null)}
            onUpdatePreviewConfig={async (patch) => {
              await studio.runAction('set_studio_ui', patch, undefined, false)
            }}
            onRunUpscale={studio.handleRunUpscale}
            onOpenFolder={(p) => void window.directStudio?.openPath?.(p)}
            onOpenFullUpscalePage={() => {
              if (studio.upscaleDrawerTarget?.assetId) {
                studio.setUpscalePreselectAssetId(studio.upscaleDrawerTarget.assetId)
              }
              studio.setUpscaleDrawerTarget(null)
              selectSubMode('mode-upscale')
            }}
          />
        </Suspense>
      )}

      {!editOnlyMode && (
        <Suspense fallback={null}>
          <AgentDownloadConfirmModal
            language={language}
            onToast={(msg, ms) => showToast(msg, ms ?? 2800)}
            onResolved={() => {
              void studio.refreshTelaStatus()
            }}
          />
        </Suspense>
      )}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={closeContextMenu}
        />
      )}

      <AppModalsHost
        language={language}
        project={project}
        projectPath={projectPath}
        projectTitle={projectTitle}
        selectedClipId={selectedClipId}
        selectedClip={selectedClip}
        playheadRef={playheadRef}
        uiPlayhead={uiPlayhead}
        thumbs={thumbs}
        activeSubMode={activeSubMode}
        selectSubMode={selectSubMode}
        theme={theme}
        resolvedTheme={resolvedTheme}
        timeStyle={timeStyle}
        uiDensity={uiDensity}
        editOnlyMode={editOnlyMode}
        exportJobs={exportJobs}
        defaultStartInEdit={defaultStartInEdit}
        autoSaveEnabled={autoSaveEnabled}
        hideMagic={hideMagic}
        swarmEnabled={swarmEnabled}
        setSwarmEnabled={setSwarmEnabled}
        showShortcuts={showShortcuts}
        setShowShortcuts={setShowShortcuts}
        showSettings={showSettings}
        setShowSettings={setShowSettings}
        settingsInitialTab={settingsInitialTab}
        setSettingsInitialTab={setSettingsInitialTab}
        settingsInitialTelaSubTab={settingsInitialTelaSubTab}
        settingsInitialPackId={settingsInitialPackId}
        showCases={showCases}
        setShowCases={setShowCases}
        caseLoadingId={caseLoadingId}
        caseLoadingMode={caseLoadingMode}
        showHealthModal={showHealthModal}
        setShowHealthModal={setShowHealthModal}
        studioHealthReport={studioHealthReport}
        showExport={showExport}
        setShowExport={setShowExport}
        importReport={importReport}
        onCloseImportReport={() => setImportReport(null)}
        onLocateImportWarning={handleLocateImportWarning}
        showMcpModal={showMcpModal}
        setShowMcpModal={setShowMcpModal}
        mcpStatus={mcpStatus}
        setMcpStatus={setMcpStatus}
        showMagicBar={showMagicBar}
        setShowMagicBar={setShowMagicBar}
        showTranscriptPanel={showTranscriptPanel}
        setShowTranscriptPanel={setShowTranscriptPanel}
        showVersionsModal={showVersionsModal}
        setShowVersionsModal={setShowVersionsModal}
        showGalleryModal={showGalleryModal}
        setShowGalleryModal={setShowGalleryModal}
        galleryInitialTab={galleryInitialTab}
        showMulticamModal={showMulticamModal}
        setShowMulticamModal={setShowMulticamModal}
        pendingCloseTab={pendingCloseTab}
        confirmCloseTab={confirmCloseTab}
        pendingDeleteMedia={pendingDeleteMedia}
        setPendingDeleteMedia={setPendingDeleteMedia}
        onDeleteMediaAssets={handleDeleteMediaAssets}
        showToast={showToast}
        mutateProject={mutateProject}
        seekTo={seekTo}
        onChangeLanguage={(lang) => handleChangeLanguage(lang, false)}
        onChangeTheme={handleChangeTheme}
        onChangeTimeStyle={handleChangeTimeStyle}
        onChangeUiDensity={handleChangeUiDensity}
        onToggleEditOnlyMode={handleToggleEditOnlyMode}
        onToggleDefaultStartInEdit={handleToggleDefaultStartInEdit}
        onToggleAutoSave={handleToggleAutoSave}
        onToggleHideMagic={handleToggleHideMagic}
        onToggleProxy={() => void handleToggleProxy()}
        onTelaStatusChange={(st) => studio.setTelaStatus(st)}
        onLoadCase={(item, mode) => void handleLoadCase(item, mode)}
        onLoadSamples={() => void handleLoadSamples()}
        onRefreshStudioAudit={
          editOnlyMode
            ? undefined
            : () => {
                void studio.ensureStudioLoaded().then(() => studio.handleRunAudit('draft'))
              }
        }
        onAutoEdit={() => void handleAutoEdit()}
        onRecordMagicHistory={recordMagicHistory}
        onMagicStageChange={handleMagicStageEvent}
        onStartShowPlan={(plan) => triggerShowPlan(plan)}
        onMagicNote={(note) => scheduleMagicNote(note, 350)}
        onApplyGalleryFx={handleApplyGalleryFx}
        onApplyGalleryTransition={handleApplyGalleryTransition}
        onApplyGalleryLook={handleApplyGalleryLook}
        onApplyNamedLayout={(layoutId) => void handleApplyNamedLayout(layoutId)}
        onApplyGalleryTextAnimation={handleApplyGalleryTextAnimation}
        onUpdateSelectedClipMotion={(motion) => updateSelectedClip({ motion })}
        onAddShape={(shapeKind) => handleAddShape(shapeKind)}
        onAddTransitionClip={(kind, dur) => handleAddTransitionClip(kind, dur)}
        onInsertSoundAsset={handleInsertSoundAsset}
      />

      {(magicStage !== 'idle' || magicGhostClips.length > 0) && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {activeShowPlan !== null && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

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
    </>
  )
}
