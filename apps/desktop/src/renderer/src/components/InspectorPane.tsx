// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense, useEffect, useMemo, useState } from 'react'
import { TRANSITION_PRESETS, type NamedLayoutId } from '../../../shared/wave2Catalog'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import { useStudioI18n } from '../i18nStudio'
import {
  BLEND_MODES,
  computeTransitionHandleRoom,
  defaultColorGrade,
  normalizeBlendMode,
  type BlendMode,
  type Clip,
  type ColorGrade,
  type FxPackageManifest,
  type Project,
  type ScopeMode,
  type SpeedRamp,
  type Transition,
  type TransitionHandleRoom
} from '../types/project'
import { ColorWheel } from './ColorWheel'
import { StudioIcon } from './Icons'
import { CollapsibleSection, ParamValueInput } from './InspectorPrimitives'
import { TextInspectorSection, SolidInspectorSection } from './InspectorTextSolid'
import { InspectorShapeSection } from './InspectorShape'
import { InspectorVideoSubTabs, type VideoSubTabId } from './InspectorVideoSubTabs'
import { summarizeEditSelection } from '../studio/editSelectionModel'
import type { TimelineGenerativeInit } from '../studio/components/TimelineGenerativeModal'

export const loadInspectorCaptions = () => import('./InspectorCaptions')
export const loadInspectorEffects = () => import('./InspectorEffects')
export const loadInspectorTransitionClip = () => import('./InspectorTransitionClip')
export const loadMotionPickerPanel = () => import('./MotionPickerPanel')

const InspectorCaptions = React.lazy(() =>
  loadInspectorCaptions().then((m) => ({ default: m.InspectorCaptions }))
)
const InspectorEffects = React.lazy(() =>
  loadInspectorEffects().then((m) => ({ default: m.InspectorEffects }))
)
const InspectorTransitionClipSection = React.lazy(() =>
  loadInspectorTransitionClip().then((m) => ({ default: m.InspectorTransitionClipSection }))
)
const MotionPickerPanel = React.lazy(() =>
  loadMotionPickerPanel().then((m) => ({ default: m.MotionPickerPanel }))
)

const SEQUENCE_PRESETS = [
  { id: '1920x1080', label: '1080p 16:9 (1920×1080)', w: 1920, h: 1080 },
  { id: '1080x1920', label: 'Vertical 9:16 (1080×1920)', w: 1080, h: 1920 },
  { id: '3840x2160', label: '4K UHD 16:9 (3840×2160)', w: 3840, h: 2160 },
  { id: '1080x1080', label: 'Square 1:1 (1080×1080)', w: 1080, h: 1080 },
  { id: '1080x1350', label: 'Portrait 4:5 (1080×1350)', w: 1080, h: 1350 }
]

const FPS_OPTIONS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]

type FadeCurve = 'linear' | 'easeIn' | 'easeOut' | 'smooth'

interface InspectorPaneProps {
  project: Project
  projectTitle: string
  language: AppLanguage
  totalDur: number
  selectedClip: Clip | null
  selectedClipCount: number
  selectedClipIds?: ReadonlySet<string>
  onOpenTimelineGenerative?: (init: TimelineGenerativeInit) => void
  grade: ColorGrade
  scopeMode: ScopeMode
  showInspectorCaptions: boolean
  playheadRef: React.MutableRefObject<number>
  onToggleInspectorCaptions: () => void
  onScopeModeChange: (mode: ScopeMode) => void
  onUpdateSelectedGrade: (patch: Partial<ColorGrade>, immediate?: boolean) => void
  onUpdateSelectedClip: (patch: Partial<Clip>) => void
  onUpdateSelectedClipLive: (patch: Partial<Clip>) => void
  onRetimeClips?: (patch: { speed?: number; ramp?: SpeedRamp | undefined; preservePitch?: boolean }, live?: boolean) => void
  onMutateProject: (fn: (prev: Project) => Project) => void
  onLiveProject: (fn: (prev: Project) => Project) => void
  onCommit: () => void
  onSeek: (t: number) => void
  onToast: (msg: string) => void
  onCopyClipAttrs?: () => void
  onPasteClipAttrs?: () => void
  onReverseClip?: () => void
  onRevealClipAsset?: () => void
  showSafeZones?: boolean
  onToggleSafeZones?: () => void
  onAvoidFaceSafeZone?: () => Promise<void> | void
  transcriptsByPath?: Record<string, Array<{ start: number; end: number; text: string }>>
  onOpenGallery?: (tab: 'fx' | 'transitions' | 'looks' | 'layouts' | 'text_anim' | 'motion' | 'shapes' | 'audio') => void
  onApplyNamedLayout?: (layoutId: NamedLayoutId) => void
  onRunAutoReframe?: () => void
  onRunObjectTrack?: () => void
  onCenterTransitionClipAtNearestCut?: (clipId: string) => void
  onApplyRoomJson?: (roomJson: string, toastMsg?: string) => void
  interactiveMattePickMode?: boolean
  interactiveMattePositive?: boolean
  onToggleInteractiveMattePickMode?: (next?: boolean) => void
  onInteractiveMattePositiveChange?: (positive: boolean) => void
  fxPackages?: FxPackageManifest[]
  outdatedStudioClipIds?: ReadonlySet<string>
  onBackToProduceShot?: (shotId: string) => void
  onUpdateStudioTake?: (clipId: string, shotId: string) => void
}

function isGradeModified(g: ColorGrade): boolean {
  return (
    Boolean(g.look) ||
    g.exposure !== 0 ||
    g.contrast !== 0 ||
    g.saturation !== 0 ||
    g.temperature !== 0 ||
    g.tint !== 0 ||
    g.shadows.x !== 0 ||
    g.shadows.y !== 0 ||
    g.midtones.x !== 0 ||
    g.midtones.y !== 0 ||
    g.highlights.x !== 0 ||
    g.highlights.y !== 0 ||
    g.shadowsLevel !== 0 ||
    g.midtonesLevel !== 0 ||
    g.highlightsLevel !== 0
  )
}

const TransitionHeadroomBar: React.FC<{
  room: TransitionHandleRoom
  language: AppLanguage
  onApplySafeMax: (safeSec: number) => void
}> = ({ room, language, onApplySafeMax }) => {
  const zh = language === 'zh-CN'
  const needHalf = Math.max(0.05, room.halfRequested)
  const prevPct = room.prevUnlimited ? 100 : Math.min(100, Math.round((room.prevTailSec / needHalf) * 100))
  const nextPct = room.nextUnlimited ? 100 : Math.min(100, Math.round((room.nextHeadSec / needHalf) * 100))
  const badgeText =
    room.status === 'ok'
      ? zh
        ? '余量充足'
        : 'Handles OK'
      : room.status === 'tight'
        ? zh
          ? '余量偏紧'
          : 'Tight'
        : zh
          ? '余量不足'
          : 'Short'
  const fmtSide = (sec: number, frames: number, unlimited: boolean): string =>
    unlimited ? '∞' : `${sec.toFixed(2)}s (${frames}f)`

  return (
    <div className={`trans-headroom-box is-${room.status}`}>
      <div className="trans-headroom-head">
        <span>{zh ? '可借帧余量' : 'Handle Room'}</span>
        <span className={`trans-headroom-badge is-${room.status}`}>{badgeText}</span>
      </div>
      <div className="trans-headroom-bars">
        <div className="trans-headroom-side">
          <div className="trans-headroom-meta mono">
            <span>{zh ? '前片尾' : 'Prev Tail'}</span>
            <span>{fmtSide(room.prevTailSec, room.prevTailFrames, room.prevUnlimited)}</span>
          </div>
          <div className="trans-headroom-track">
            <div className={`trans-headroom-fill is-${prevPct >= 100 ? 'ok' : prevPct >= 75 ? 'tight' : 'insufficient'}`} style={{ width: `${prevPct}%` }} />
          </div>
        </div>
        <div className="trans-headroom-side">
          <div className="trans-headroom-meta mono">
            <span>{zh ? '后片头' : 'Next Head'}</span>
            <span>{fmtSide(room.nextHeadSec, room.nextHeadFrames, room.nextUnlimited)}</span>
          </div>
          <div className="trans-headroom-track">
            <div className={`trans-headroom-fill is-${nextPct >= 100 ? 'ok' : nextPct >= 75 ? 'tight' : 'insufficient'}`} style={{ width: `${nextPct}%` }} />
          </div>
        </div>
      </div>
      {room.status === 'insufficient' && room.maxSafeDuration >= 0.08 && room.maxSafeDuration < room.requestedDuration - 0.01 && (
        <button
          type="button"
          className="tool-btn trans-headroom-fix-btn mono"
          onClick={() => onApplySafeMax(room.maxSafeDuration)}
        >
          {zh
            ? `设为最大安全时长 (${room.maxSafeDuration.toFixed(2)}s)`
            : `Clamp to Safe Max (${room.maxSafeDuration.toFixed(2)}s)`}
        </button>
      )}
    </div>
  )
}

export const InspectorPane: React.FC<InspectorPaneProps> = React.memo(({
  project,
  projectTitle,
  language,
  totalDur,
  selectedClip,
  selectedClipCount,
  selectedClipIds,
  onOpenTimelineGenerative,
  grade,
  scopeMode,
  showInspectorCaptions,
  playheadRef,
  onToggleInspectorCaptions,
  onScopeModeChange,
  onUpdateSelectedGrade,
  onUpdateSelectedClip,
  onUpdateSelectedClipLive,
  onRetimeClips,
  onMutateProject,
  onLiveProject,
  onCommit,
  onSeek,
  onToast,
  onCopyClipAttrs,
  onPasteClipAttrs,
  onReverseClip,
  onRevealClipAsset,
  showSafeZones,
  onToggleSafeZones,
  onAvoidFaceSafeZone,
  transcriptsByPath,
  onOpenGallery,
  onApplyNamedLayout,
  onRunAutoReframe,
  onRunObjectTrack,
  onCenterTransitionClipAtNearestCut,
  onApplyRoomJson,
  interactiveMattePickMode = false,
  interactiveMattePositive = true,
  onToggleInteractiveMattePickMode,
  onInteractiveMattePositiveChange,
  fxPackages = [],
  outdatedStudioClipIds,
  onBackToProduceShot,
  onUpdateStudioTake
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const { t } = useStudioI18n(language)
  const zh = language === 'zh-CN'

  // Local section clipboard for per-section Copy / Paste (Color Grade)
  const [copiedGrade, setCopiedGrade] = useState<ColorGrade | null>(null)
  const [addEffectMenuOpen, setAddEffectMenuOpen] = useState(false)
  const [clipPropsMenuOpen, setClipPropsMenuOpen] = useState(false)
  type InspectorGroupTab = 'video' | 'audio' | 'speed' | 'motion' | 'adjust'
  const [inspectorTab, setInspectorTab] = useState<InspectorGroupTab>('video')
  const [videoSubTab, setVideoSubTab] = useState<VideoSubTabId>('all')
  useEffect(() => { setVideoSubTab('all') }, [selectedClip?.id])
  const [batchSpeedDraft, setBatchSpeedDraft] = useState('')

  const inspectorTabs = useMemo((): Array<{ id: InspectorGroupTab; label: string; modified: boolean }> => {
    if (!selectedClip || selectedClip.kind === 'transition') return []
    const kfModified = Boolean(selectedClip.keyframes && Object.keys(selectedClip.keyframes).length > 0)
    const vidModified = Boolean(
      (selectedClip.blendMode && selectedClip.blendMode !== 'normal') ||
        selectedClip.transform?.flipH ||
        selectedClip.transform?.flipV ||
        selectedClip.fxStack?.length ||
        selectedClip.mask?.on ||
        selectedClip.masks?.some((m) => m.enabled) ||
        selectedClip.greenScreen?.on ||
        selectedClip.portraitMatte?.on ||
        selectedClip.interactiveMatte?.enabled ||
        selectedClip.stabilize?.enabled ||
        selectedClip.enhance?.enabled ||
        selectedClip.dropShadow?.on ||
        selectedClip.transitionIn ||
        selectedClip.flexCrop ||
        selectedClip.backgroundFill?.mode ||
        selectedClip.ffmpegVf ||
        kfModified
    )
    const audModified = Boolean(
      selectedClip.gainDB !== 0 ||
        selectedClip.fadeIn > 0 ||
        selectedClip.fadeOut > 0 ||
        selectedClip.voiceIsolation?.on ||
        selectedClip.voiceFx?.enabled ||
        selectedClip.voiceFx?.oneClickClean ||
        selectedClip.ffmpegAf
    )
    const spdModified = Boolean(Math.abs(selectedClip.speed - 1) > 1e-4 || selectedClip.ramp)
    const motModified = Boolean(
      selectedClip.motion &&
        (selectedClip.motion.in?.kind || selectedClip.motion.out?.kind || selectedClip.motion.loop?.kind)
    )
    const adjModified = Boolean(isGradeModified(grade) || selectedClip.levels?.on || selectedClip.hueSaturation?.on)

    if (selectedClip.kind === 'audio') {
      return [
        { id: 'audio', label: zh ? '音频' : 'Audio', modified: audModified },
        { id: 'speed', label: zh ? '变速' : 'Speed', modified: spdModified }
      ]
    }
    if (selectedClip.kind === 'text') {
      return [
        { id: 'video', label: zh ? '文本' : 'Text', modified: vidModified },
        { id: 'motion', label: zh ? '动画' : 'Motion', modified: motModified }
      ]
    }
    if (selectedClip.kind === 'shape') {
      return [
        { id: 'video', label: zh ? '形状' : 'Shape', modified: vidModified },
        { id: 'motion', label: zh ? '动画' : 'Motion', modified: motModified },
        { id: 'adjust', label: zh ? '调节' : 'Adjust', modified: adjModified }
      ]
    }
    if (selectedClip.kind === 'image' || selectedClip.kind === 'solid') {
      return [
        { id: 'video', label: zh ? '画面' : 'Video', modified: vidModified },
        { id: 'motion', label: zh ? '动画' : 'Motion', modified: motModified },
        { id: 'adjust', label: zh ? '调节' : 'Adjust', modified: adjModified }
      ]
    }
    return [
      { id: 'video', label: zh ? '画面' : 'Video', modified: vidModified },
      { id: 'audio', label: zh ? '音频' : 'Audio', modified: audModified },
      { id: 'speed', label: zh ? '变速' : 'Speed', modified: spdModified },
      { id: 'motion', label: zh ? '动画' : 'Motion', modified: motModified },
      { id: 'adjust', label: zh ? '调节' : 'Adjust', modified: adjModified }
    ]
  }, [grade, selectedClip, zh])

  useEffect(() => {
    if (inspectorTabs.length > 0 && !inspectorTabs.some((t) => t.id === inspectorTab)) {
      setInspectorTab(inspectorTabs[0].id)
    }
  }, [inspectorTabs, inspectorTab])

  const activeTab: InspectorGroupTab =
    inspectorTabs.find((t) => t.id === inspectorTab)?.id ?? inspectorTabs[0]?.id ?? 'video'

  const selectionSummary = useMemo(
    () => summarizeEditSelection(project, selectedClipIds ?? new Set<string>()),
    [project, selectedClipIds]
  )
  useEffect(() => {
    setBatchSpeedDraft(selectionSummary.commonSpeed === null ? '' : String(selectionSummary.commonSpeed))
  }, [selectionSummary.commonSpeed, selectionSummary.count])
  const selectedClipLocked = selectedClip
    ? [...project.videoTracks, ...project.audioTracks].some((track) => track.id === selectedClip.trackID && track.locked)
    : false

  const headerTitle =
    selectedClipCount > 1
      ? `${selectedClipCount} ${ex.inspClipsSelected}`
      : selectedClip
        ? selectedClip.kind === 'text'
          ? ex.inspTitle
          : selectedClip.kind === 'solid'
            ? ex.inspSolid
            : selectedClip.kind === 'shape'
              ? `${zh ? '形状' : 'Shape'}: ${selectedClip.shape?.kind ?? 'rounded_rect'}`
              : selectedClip.kind === 'transition'
                ? `⇄ ${zh ? '转场' : 'Transition'}: ${selectedClip.transitionClip?.kind ?? 'dissolve'}`
                : project.assets.find((a) => a.id === selectedClip.assetID)?.name ?? ex.inspClip
        : tr.sequence

  const headerBadge = selectedClip
    ? selectedClip.kind === 'text'
      ? ex.inspTitleOverlay
      : selectedClip.kind === 'solid'
        ? ex.inspSolidColor
        : selectedClip.kind === 'shape'
          ? '2D SDF'
          : selectedClip.kind === 'transition'
            ? 'TRN CLIP'
            : '32³ WGSL LUT'
    : `${project.fps} fps`

  const captionStateLabel = project.captions
    ? project.captions.hidden
      ? `(${ex.inspStateHidden})`
      : `(${ex.inspStateOn})`
    : `(${ex.inspStateOff})`

  const currentSeqPreset = useMemo(() => {
    const found = SEQUENCE_PRESETS.find((p) => p.w === project.width && p.h === project.height)
    return found ? found.id : 'custom'
  }, [project.width, project.height])

  // Adjacent next clip on the same track for Out transition editing
  const assetMap = useMemo(() => new Map(project.assets.map((a) => [a.id, a])), [project.assets])

  const prevAdjacentClip = useMemo(() => {
    if (!selectedClip) return null
    return (
      project.clips.find(
        (c) =>
          c.id !== selectedClip.id &&
          c.trackID === selectedClip.trackID &&
          Math.abs(c.start + c.duration - selectedClip.start) < 0.06
      ) ?? null
    )
  }, [project.clips, selectedClip])

  const nextAdjacentClip = useMemo(() => {
    if (!selectedClip) return null
    const end = selectedClip.start + selectedClip.duration
    return (
      project.clips.find(
        (c) =>
          c.id !== selectedClip.id &&
          c.trackID === selectedClip.trackID &&
          Math.abs(c.start - end) < 0.06
      ) ?? null
    )
  }, [project.clips, selectedClip])

  const transitionInRoom = useMemo(() => {
    if (!selectedClip?.transitionIn) return null
    return computeTransitionHandleRoom(
      prevAdjacentClip,
      selectedClip,
      assetMap,
      selectedClip.transitionIn.duration,
      project.fps
    )
  }, [assetMap, prevAdjacentClip, project.fps, selectedClip])

  const transitionOutRoom = useMemo(() => {
    if (!selectedClip || !nextAdjacentClip?.transitionIn) return null
    return computeTransitionHandleRoom(
      selectedClip,
      nextAdjacentClip,
      assetMap,
      nextAdjacentClip.transitionIn.duration,
      project.fps
    )
  }, [assetMap, nextAdjacentClip, project.fps, selectedClip])

  const transitionPackageMap = useMemo(() => {
    const map = new Map<string, FxPackageManifest>()
    for (const pkg of fxPackages) {
      if (pkg?.id && pkg.kind === 'transition') map.set(pkg.id, pkg)
    }
    return map
  }, [fxPackages])

  const activeTransInPkg = selectedClip?.transitionIn?.packageId
    ? transitionPackageMap.get(selectedClip.transitionIn.packageId)
    : undefined

  const activeTransOutPkg = nextAdjacentClip?.transitionIn?.packageId
    ? transitionPackageMap.get(nextAdjacentClip.transitionIn.packageId)
    : undefined

  const updateTransition = (
    clipId: string,
    kind: Transition['kind'] | 'none',
    duration?: number,
    preservePackage = false
  ): void => {
    onMutateProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== clipId) return c
        if (kind === 'none') return { ...c, transitionIn: undefined }
        const maxDur = Math.max(0.1, Math.min(3.0, c.duration * 0.45))
        const nextDur = Math.max(0.1, Math.min(maxDur, duration ?? c.transitionIn?.duration ?? 0.5))
        return {
          ...c,
          transitionIn: {
            kind,
            duration: nextDur,
            ...(preservePackage && c.transitionIn?.packageId ? { packageId: c.transitionIn.packageId } : {}),
            ...(preservePackage && c.transitionIn?.packageId && c.transitionIn.params
              ? { params: { ...c.transitionIn.params } }
              : {})
          }
        }
      })
    }))
  }

  const clearTransitionPackage = (clipId: string): void => {
    onMutateProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== clipId || !c.transitionIn) return c
        return {
          ...c,
          transitionIn: {
            kind: c.transitionIn.kind,
            duration: c.transitionIn.duration
          }
        }
      })
    }))
  }

  const updateSequence = (patch: Partial<Pick<Project, 'width' | 'height' | 'fps' | 'hdr'>>): void => {
    onMutateProject((prev) => ({
      ...prev,
      ...patch,
      settingsLocked: true
    }))
  }

  const fadeCurves: Array<{ id: FadeCurve; label: string }> = [
    { id: 'linear', label: wb.curveLinear },
    { id: 'easeIn', label: wb.curveEaseIn },
    { id: 'easeOut', label: wb.curveEaseOut },
    { id: 'smooth', label: wb.curveSmooth }
  ]

  return (
    <aside
      className="inspector-pane"
      data-testid="inspector-pane"
      data-swarm-zone="inspector"
      data-magic-anchor="inspector"
      data-shortcut-surface="inspector"
    >
      <div className="pane-header" style={{ position: 'relative' }}>
        <span className="inspector-header-title" title={headerTitle}>
          {headerTitle}
        </span>
        {selectedClip ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className={`tool-btn ${addEffectMenuOpen ? 'active' : ''}`}
              style={{ height: 20, fontSize: 10, padding: '0 6px' }}
              onClick={() => {
                setClipPropsMenuOpen(false)
                setAddEffectMenuOpen((v) => !v)
              }}
              title={language === 'zh-CN' ? '快速添加效果' : 'Add Effect'}
            >
              + {language === 'zh-CN' ? '效果' : 'Effect'}
            </button>
            <button
              type="button"
              className={`tool-btn ${clipPropsMenuOpen ? 'active' : ''}`}
              style={{ height: 20, fontSize: 11, padding: '0 6px' }}
              onClick={() => {
                setAddEffectMenuOpen(false)
                setClipPropsMenuOpen((v) => !v)
              }}
              data-testid="btn-clip-props"
              title={language === 'zh-CN' ? '片段属性与快捷操作' : 'Clip Properties'}
            >
              ⋯
            </button>
          </div>
        ) : (
          <span className="mono" style={{ color: 'var(--text-faint)', fontSize: 10, flexShrink: 0 }}>
            {headerBadge}
          </span>
        )}

        {selectedClip && addEffectMenuOpen && (
          <div
            className="insp-sec-menu"
            style={{ position: 'absolute', top: 34, right: 8, zIndex: 90, minWidth: 164 }}
            onMouseLeave={() => setAddEffectMenuOpen(false)}
          >
            {(selectedClip.kind === 'video' || selectedClip.kind === 'image' || selectedClip.kind === 'solid') && (
              <>
                <button
                  type="button"
                  className="insp-sec-menu-item"
                  onClick={() => {
                    onUpdateSelectedClip({
                      levels: { ...(selectedClip.levels ?? { black: 0, white: 255, midtones: 1.0, midtonesGamma: true }), on: true }
                    })
                    setAddEffectMenuOpen(false)
                  }}
                >
                  + {ex.secScopesLevels}
                </button>
                <button
                  type="button"
                  className="insp-sec-menu-item"
                  onClick={() => {
                    onUpdateSelectedClip({
                      hueSaturation: { ...(selectedClip.hueSaturation ?? { shifts: {} }), on: true }
                    })
                    setAddEffectMenuOpen(false)
                  }}
                >
                  + {ex.secHueSat}
                </button>
                <button
                  type="button"
                  className="insp-sec-menu-item"
                  onClick={() => {
                    onUpdateSelectedClip({
                      greenScreen: { ...(selectedClip.greenScreen ?? { blue: false, threshold: 40, feather: 10 }), on: true }
                    })
                    setAddEffectMenuOpen(false)
                  }}
                >
                  + {ex.secChromaKey}
                </button>
                <button
                  type="button"
                  className="insp-sec-menu-item"
                  onClick={() => {
                    onUpdateSelectedClip({
                      mask: {
                        ...(selectedClip.mask ?? { x: 0.5, y: 0.5, width: 0.65, height: 0.65, feather: 12, corners: 16, shadow: 20, rotation: 0, keepOutside: false }),
                        on: true
                      }
                    })
                    setAddEffectMenuOpen(false)
                  }}
                >
                  + {ex.secMask}
                </button>
                <button
                  type="button"
                  className="insp-sec-menu-item"
                  onClick={() => {
                    onUpdateSelectedClip({
                      dropShadow: {
                        ...(selectedClip.dropShadow ?? { color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.65, blur: 20, offsetX: 0, offsetY: 8 }),
                        on: true
                      }
                    })
                    setAddEffectMenuOpen(false)
                  }}
                >
                  + {wb.secDropShadow}
                </button>
                {(selectedClip.kind === 'video' || selectedClip.kind === 'image') && (
                  <>
                    <button
                      type="button"
                      className="insp-sec-menu-item"
                      onClick={() => {
                        onUpdateSelectedClip({
                          interactiveMatte: {
                            ...(selectedClip.interactiveMatte ?? {
                              points: [],
                              feather: 8,
                              erode: 0,
                              invert: false
                            }),
                            enabled: true
                          }
                        })
                        onToggleInteractiveMattePickMode?.(true)
                        setAddEffectMenuOpen(false)
                      }}
                    >
                      + {zh ? '点选任意物体抠图 (SlimSAM)' : 'Interactive Object Matte'}
                    </button>
                    <button
                      type="button"
                      className="insp-sec-menu-item"
                      onClick={() => {
                        onUpdateSelectedClip({
                          enhance: { ...(selectedClip.enhance ?? { strength: 60, maxLongEdge: 2560, maxShortEdge: 1440, mode: 'auto' }), enabled: true }
                        })
                        setAddEffectMenuOpen(false)
                      }}
                    >
                      + {zh ? '画质增强 (2K)' : 'Quality Enhance (2K)'}
                    </button>
                  </>
                )}
                {selectedClip.kind === 'video' && (
                  <button
                    type="button"
                    className="insp-sec-menu-item"
                    onClick={() => {
                      onUpdateSelectedClip({
                        stabilize: { ...(selectedClip.stabilize ?? { smoothness: 55, maxZoom: 1.18, method: 'similarity' }), enabled: true }
                      })
                      setAddEffectMenuOpen(false)
                    }}
                  >
                    + {zh ? '视频防抖' : 'Video Stabilize'}
                  </button>
                )}
              </>
            )}
            {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') && (
              <button
                type="button"
                className="insp-sec-menu-item"
                onClick={() => {
                  onUpdateSelectedClip({
                    voiceIsolation: { ...(selectedClip.voiceIsolation ?? { amount: 85 }), on: true }
                  })
                  setAddEffectMenuOpen(false)
                }}
              >
                + {ex.secVoiceIso}
              </button>
            )}
          </div>
        )}

        {selectedClip && clipPropsMenuOpen && (
          <div
            className="insp-sec-menu"
            style={{ position: 'absolute', top: 34, right: 8, zIndex: 90, minWidth: 196 }}
            onMouseLeave={() => setClipPropsMenuOpen(false)}
          >
            <div className="mono" style={{ padding: '4px 8px', fontSize: 10, color: 'var(--text-faint)', borderBottom: '1px solid var(--stroke)', marginBottom: 3 }}>
              {selectedClip.start.toFixed(2)}s → {(selectedClip.start + selectedClip.duration).toFixed(2)}s ({selectedClip.duration.toFixed(2)}s · {Math.round(selectedClip.speed * 100)}%)
            </div>
            {onCopyClipAttrs && (
              <button
                type="button"
                className="insp-sec-menu-item"
                onClick={() => {
                  onCopyClipAttrs()
                  setClipPropsMenuOpen(false)
                }}
              >
                {language === 'zh-CN' ? '复制全部片段属性' : 'Copy All Clip Attributes'}
              </button>
            )}
            {onPasteClipAttrs && (
              <button
                type="button"
                className="insp-sec-menu-item"
                onClick={() => {
                  onPasteClipAttrs()
                  setClipPropsMenuOpen(false)
                }}
              >
                {language === 'zh-CN' ? '粘贴片段属性' : 'Paste Clip Attributes'}
              </button>
            )}
            {selectedClip.kind === 'video' && selectedClipCount <= 1 && onOpenTimelineGenerative && (
              <>
                <button
                  type="button"
                  className="insp-sec-menu-item"
                  data-testid="inspector-gen-extend"
                  disabled={selectedClipLocked}
                  onClick={() => {
                    onOpenTimelineGenerative({ action: 'extend_clip', clipId: selectedClip.id, trackId: selectedClip.trackID })
                    setClipPropsMenuOpen(false)
                  }}
                >
                  {zh ? 'AI 延长此片段（生成新 Take）' : 'Extend with AI (New Take)'}
                </button>
                <button
                  type="button"
                  className="insp-sec-menu-item"
                  data-testid="inspector-gen-retake"
                  disabled={selectedClipLocked}
                  onClick={() => {
                    onOpenTimelineGenerative({ action: 'dub_or_retake', clipId: selectedClip.id, trackId: selectedClip.trackID })
                    setClipPropsMenuOpen(false)
                  }}
                >
                  {zh ? '重配 / 重拍此片段（保留原版本）' : 'Dub / Retake (Keep Original)'}
                </button>
              </>
            )}
            {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') && onReverseClip && (
              <button
                type="button"
                className="insp-sec-menu-item"
                onClick={() => {
                  onReverseClip()
                  setClipPropsMenuOpen(false)
                }}
              >
                {selectedClip.reversed
                  ? language === 'zh-CN'
                    ? '✓ 取消倒放'
                    : '✓ Disable Reverse'
                  : language === 'zh-CN'
                    ? '倒放片段 (Shift+R)'
                    : 'Reverse Clip (Shift+R)'}
              </button>
            )}
            {selectedClip.assetID && onRevealClipAsset && (
              <button
                type="button"
                className="insp-sec-menu-item"
                onClick={() => {
                  onRevealClipAsset()
                  setClipPropsMenuOpen(false)
                }}
              >
                {wb.scRevealMedia}
              </button>
            )}
            <button
              type="button"
              className="insp-sec-menu-item"
              style={{ color: '#ff6b5b' }}
              onClick={() => {
                onUpdateSelectedGrade(defaultColorGrade(), true)
                onUpdateSelectedClip({
                  levels: undefined,
                  hueSaturation: undefined,
                  greenScreen: undefined,
                  mask: undefined,
                  masks: undefined,
                  portraitMatte: undefined,
                  interactiveMatte: undefined,
                  stabilize: undefined,
                  enhance: undefined,
                  dropShadow: undefined,
                  transform: { scale: 1, x: 0, y: 0 },
                  blendMode: undefined,
                  voiceIsolation: undefined,
                  voiceFx: undefined,
                  fxStack: undefined,
                  keyframes: undefined,
                  flexCrop: undefined,
                  backgroundFill: undefined,
                  ffmpegVf: undefined,
                  ffmpegAf: undefined
                })
                onToggleInteractiveMattePickMode?.(false)
                setClipPropsMenuOpen(false)
                onToast(language === 'zh-CN' ? '已重置片段全部效果' : 'Reset all clip effects')
              }}
            >
              {language === 'zh-CN' ? '重置全部效果' : 'Reset All Effects'}
            </button>
          </div>
        )}
      </div>

      {selectionSummary.count > 1 && (
        <section
          className="selection-context-panel"
          data-testid="selection-context-panel"
          data-selection-count={selectionSummary.count}
          data-can-retime={selectionSummary.canRetimeAll}
        >
          <div className="selection-context-title">{t('selectionMultiTitle', { count: selectionSummary.count })}</div>
          <div className="selection-context-meta">
            {t('selectionMultiBreakdown', {
              video: selectionSummary.videoCount,
              audio: selectionSummary.audioCount,
              other: selectionSummary.otherCount
            })}
          </div>
          <div className="selection-context-speed-row">
            <label htmlFor="selection-speed-input">{t('selectionCommonSpeed')}</label>
            <input
              id="selection-speed-input"
              data-testid="selection-speed-input"
              className="inspector-input mono"
              type="number"
              min={0.1}
              max={10}
              step={0.1}
              value={batchSpeedDraft}
              placeholder={selectionSummary.commonSpeed === null ? t('selectionMixedSpeed') : ''}
              disabled={!selectionSummary.canRetimeAll || !onRetimeClips}
              onChange={(event) => setBatchSpeedDraft(event.target.value)}
            />
            <button
              type="button"
              className="tool-btn"
              data-testid="selection-apply-speed"
              disabled={
                !selectionSummary.canRetimeAll ||
                !onRetimeClips ||
                !Number.isFinite(Number(batchSpeedDraft)) ||
                Number(batchSpeedDraft) <= 0
              }
              onClick={() => {
                const speed = Math.max(0.1, Math.min(10, Number(batchSpeedDraft)))
                onRetimeClips?.({ speed }, false)
                onToast(t('selectionSpeedApplied', { count: selectionSummary.count, speed }))
              }}
            >
              {t('selectionApplySpeed')}
            </button>
          </div>
          <div className="selection-context-note">
            {!selectionSummary.canRetimeAll
              ? t('selectionRetimeUnavailable')
              : selectionSummary.commonSpeed === null
                ? t('selectionMixedSpeed')
                : t('selectionMultiNote')}
          </div>
        </section>
      )}

      {selectedClip && selectedClip.studioShotId && (
        <div
          data-testid="inspector-studio-lineage"
          className={`inspector-studio-lineage${outdatedStudioClipIds?.has(selectedClip.id) ? ' is-outdated' : ''}`}
        >
          <div className="inspector-studio-lineage-top">
            <div className="inspector-studio-lineage-info">
              <StudioIcon
                name="clapper"
                size={12}
                style={{ color: outdatedStudioClipIds?.has(selectedClip.id) ? '#f97316' : 'var(--accent)' }}
              />
              <span className="inspector-studio-lineage-title">
                {zh ? '制片镜头来源' : 'Studio Shot'}
              </span>
              <span className="inspector-studio-lineage-code mono" title={selectedClip.studioShotId}>
                {selectedClip.studioShotId}
              </span>
              {selectedClip.studioTakeId && (
                <span className="inspector-studio-lineage-take mono" title={selectedClip.studioTakeId}>
                  {selectedClip.studioTakeId.length > 10
                    ? `${selectedClip.studioTakeId.slice(0, 8)}…`
                    : selectedClip.studioTakeId}
                </span>
              )}
            </div>
            {outdatedStudioClipIds?.has(selectedClip.id) && (
              <span className="inspector-lineage-badge is-outdated mono">
                {zh ? '新版本' : 'NEW'}
              </span>
            )}
          </div>

          {outdatedStudioClipIds?.has(selectedClip.id) && (
            <div className="inspector-studio-lineage-alert">
              <StudioIcon name="alert" size={11} style={{ flexShrink: 0 }} />
              <span>
                {zh
                  ? '制片台已产出更新的活跃 Take，可一键替换并保留入出点与调色特效。'
                  : 'Newer active take ready in Produce. Update while keeping in/out points & FX.'}
              </span>
            </div>
          )}

          <div className="inspector-studio-lineage-actions">
            <button
              type="button"
              data-testid="btn-back-to-produce-shot"
              className="tool-btn inspector-lineage-btn"
              disabled={!onBackToProduceShot}
              onClick={() => onBackToProduceShot?.(selectedClip.studioShotId!)}
            >
              <StudioIcon name="return" size={11} />
              <span>{zh ? '返回制片修改此镜头' : 'Edit Shot in Produce'}</span>
            </button>
            {outdatedStudioClipIds?.has(selectedClip.id) && (
              <button
                type="button"
                data-testid="btn-update-studio-take"
                className="pill-btn inspector-lineage-update-btn"
                disabled={!onUpdateStudioTake}
                onClick={() => onUpdateStudioTake?.(selectedClip.id, selectedClip.studioShotId!)}
              >
                <StudioIcon name="refresh" size={11} />
                <span>{zh ? '更新为最新 Take（保留入出点）' : 'Update to Latest Take (Keep In/Out)'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {selectedClip && inspectorTabs.length > 0 && (
        <div className="inspector-capcut-tabs" role="tablist" aria-label={zh ? '属性分类' : 'Inspector Tabs'}>
          {inspectorTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              data-testid={`inspector-tab-${tab.id}`}
              className={`inspector-capcut-tab${activeTab === tab.id ? ' active' : ''}`}
              onClick={() => setInspectorTab(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.modified && <span className="inspector-tab-dot" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}

      <div className={`inspector-body${selectedClip && activeTab === 'video' && videoSubTab !== 'all' ? ` dc-insp-filter-${videoSubTab}` : ''}`}>
        {!selectedClip ? (
          <>
            <div className="inspector-section" style={{ color: 'var(--text-dim)', lineHeight: 1.6 }}>
              <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
                <span style={{ color: 'var(--text-dim)' }}>{wb.seqPreset}</span>
                <select
                  className="search-box"
                  style={{ margin: 0, height: 24, fontSize: 11 }}
                  value={currentSeqPreset}
                  onChange={(e) => {
                    const p = SEQUENCE_PRESETS.find((x) => x.id === e.target.value)
                    if (p) updateSequence({ width: p.w, height: p.h })
                  }}
                >
                  {SEQUENCE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                  <option value="custom">{wb.seqCustom} ({project.width}×{project.height})</option>
                </select>
              </div>

              <div className="seq-dims-row">
                <span className="seq-dims-label">{zh ? '尺寸' : 'Size'}</span>
                <input
                  type="number"
                  aria-label={wb.seqWidth}
                  title={wb.seqWidth}
                  className="inspector-input mono"
                  min={160}
                  max={7680}
                  step={2}
                  value={project.width}
                  onChange={(e) => {
                    const w = Math.max(160, Math.min(7680, Math.round(Number(e.target.value) / 2) * 2 || 1920))
                    updateSequence({ width: w })
                  }}
                />
                <span className="mono seq-dims-x">×</span>
                <input
                  type="number"
                  aria-label={wb.seqHeight}
                  title={wb.seqHeight}
                  className="inspector-input mono"
                  min={160}
                  max={7680}
                  step={2}
                  value={project.height}
                  onChange={(e) => {
                    const h = Math.max(160, Math.min(7680, Math.round(Number(e.target.value) / 2) * 2 || 1080))
                    updateSequence({ height: h })
                  }}
                />
              </div>

              <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
                <span style={{ color: 'var(--text-dim)' }}>{wb.seqFps}</span>
                <select
                  className="search-box"
                  style={{ margin: 0, height: 24, fontSize: 11 }}
                  value={project.fps}
                  onChange={(e) => updateSequence({ fps: Number(e.target.value) || 30 })}
                >
                  {FPS_OPTIONS.map((f) => (
                    <option key={f} value={f}>{f} fps</option>
                  ))}
                </select>
              </div>

              <label className="inspector-check" style={{ marginTop: 4, marginBottom: 6 }}>
                <input
                  type="checkbox"
                  checked={Boolean(project.hdr)}
                  onChange={(e) => updateSequence({ hdr: e.target.checked })}
                />
                <span>{wb.seqHdr}</span>
              </label>

              <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                {ex.inspClips}: {project.clips.length}
                {(project.inPoint !== undefined || project.outPoint !== undefined) && (
                  <span style={{ color: 'var(--accent)', marginLeft: 8 }}>
                    {ex.inspRange}: {(project.inPoint ?? 0).toFixed(2)}s–{(project.outPoint ?? totalDur).toFixed(2)}s
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-faint)', marginTop: 6 }}>{tr.noClipHint}</div>
            </div>

            <Suspense fallback={null}>
              <InspectorCaptions
                project={project}
                projectName={projectTitle}
                language={language}
                playheadRef={playheadRef}
                onMutateProject={onMutateProject}
                onLiveProject={onLiveProject}
                onCommit={onCommit}
                onSeek={onSeek}
                onToast={onToast}
                showSafeZones={showSafeZones}
                onToggleSafeZones={onToggleSafeZones}
                onAvoidFaceSafeZone={onAvoidFaceSafeZone}
                transcriptsByPath={transcriptsByPath}
              />
            </Suspense>
          </>
        ) : (
          <>
            {activeTab === 'video' && (selectedClip.kind === 'video' || selectedClip.kind === 'image' || selectedClip.kind === 'solid' || selectedClip.kind === 'shape') && (
              <InspectorVideoSubTabs language={language} active={videoSubTab} onChange={setVideoSubTab} />
            )}
            {activeTab === 'video' && (videoSubTab === 'all' || videoSubTab === 'basic') && (
              <div>
                <button type="button" className="inspector-captions-toggle" onClick={onToggleInspectorCaptions}>
                  <span className="section-label" style={{ color: 'inherit' }}>{tr.captions} {captionStateLabel}</span>
                  <span className="mono" style={{ fontSize: 10 }}>{showInspectorCaptions ? '▾' : '▸'}</span>
                </button>
                {showInspectorCaptions && (
                  <div style={{ marginTop: 10 }}>
                    <Suspense fallback={null}>
                      <InspectorCaptions project={project} projectName={projectTitle} language={language} playheadRef={playheadRef} onMutateProject={onMutateProject} onLiveProject={onLiveProject} onCommit={onCommit} onSeek={onSeek} onToast={onToast} showSafeZones={showSafeZones} onToggleSafeZones={onToggleSafeZones} onAvoidFaceSafeZone={onAvoidFaceSafeZone} transcriptsByPath={transcriptsByPath} />
                    </Suspense>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'video' && selectedClip.kind === 'text' && (
              <Suspense fallback={null}>
                <TextInspectorSection
                  clip={selectedClip}
                  language={language}
                  projectWidth={project.width}
                  projectHeight={project.height}
                  onUpdateClipLive={onUpdateSelectedClipLive}
                  onCommit={onCommit}
                />
              </Suspense>
            )}

            {activeTab === 'video' && selectedClip.kind === 'solid' && (
              <Suspense fallback={null}>
                <SolidInspectorSection
                  clip={selectedClip}
                  language={language}
                  onUpdateClipLive={onUpdateSelectedClipLive}
                  onCommit={onCommit}
                />
              </Suspense>
            )}

            {activeTab === 'video' && selectedClip.kind === 'shape' && (
              <Suspense fallback={null}>
                <InspectorShapeSection
                  clip={selectedClip}
                  language={language}
                  onUpdateClipLive={onUpdateSelectedClipLive}
                  onCommit={onCommit}
                />
              </Suspense>
            )}

            {selectedClip.kind === 'transition' && (
              <Suspense fallback={null}>
                <InspectorTransitionClipSection
                  clip={selectedClip}
                  project={project}
                  language={language}
                  fxPackages={fxPackages}
                  onUpdateClip={onUpdateSelectedClip}
                  onUpdateClipLive={onUpdateSelectedClipLive}
                  onCommit={onCommit}
                  onOpenGallery={onOpenGallery}
                  onCenterAtNearestCut={onCenterTransitionClipAtNearestCut}
                />
              </Suspense>
            )}

            {activeTab === 'motion' && selectedClip.kind !== 'audio' && selectedClip.kind !== 'transition' && (
              <div className="inspector-section" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span className="section-label">
                    {zh ? '入场 / 出场 / 循环动画' : 'In / Out / Loop Motion'}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {onOpenGallery && (
                      <button
                        type="button"
                        className="tool-btn"
                        style={{ height: 20, fontSize: 10, padding: '0 6px' }}
                        onClick={() => onOpenGallery('motion')}
                      >
                        {zh ? '大图画廊' : 'Gallery'}
                      </button>
                    )}
                    {selectedClip.motion && (
                      <button
                        type="button"
                        className="tool-btn"
                        style={{ height: 20, fontSize: 10, padding: '0 6px' }}
                        onClick={() => onUpdateSelectedClip({ motion: undefined })}
                      >
                        {zh ? '重置' : 'Reset'}
                      </button>
                    )}
                  </div>
                </div>
                <Suspense fallback={null}>
                  <MotionPickerPanel
                    motion={selectedClip.motion}
                    language={language}
                    compact
                    onChangeMotion={(nextMotion, commit) => {
                      if (commit) onUpdateSelectedClip({ motion: nextMotion })
                      else onUpdateSelectedClipLive({ motion: nextMotion })
                    }}
                  />
                </Suspense>
              </div>
            )}

            {activeTab === 'adjust' && selectedClip.kind !== 'text' && selectedClip.kind !== 'audio' && selectedClip.kind !== 'transition' && (
              <CollapsibleSection
                id="color-grade"
                title={tr.gradeHeader}
                language={language}
                modified={isGradeModified(grade)}
                onCopySection={() => {
                  setCopiedGrade(JSON.parse(JSON.stringify(grade)) as ColorGrade)
                  onToast(wb.toastCopiedGrade)
                }}
                onPasteSection={() => {
                  if (!copiedGrade) return
                  onUpdateSelectedGrade(JSON.parse(JSON.stringify(copiedGrade)) as ColorGrade, true)
                  onToast(wb.toastPastedGrade)
                }}
                canPasteSection={Boolean(copiedGrade)}
                onResetSection={() => onUpdateSelectedGrade(defaultColorGrade(), true)}
                headerRight={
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
                    onClick={() => onUpdateSelectedGrade({ off: !grade.off }, true)}
                    title={tr.abBypass}
                  >
                    {grade.off ? `${tr.abBypass} ${ex.inspStateOff}` : tr.abBypass}
                  </button>
                }
              >
                <div className="wheels-row">
                  <ColorWheel
                    label={tr.shadows}
                    value={grade.shadows}
                    level={grade.shadowsLevel}
                    levelTitle={`${tr.shadows} ${wb.wheelLevel}`}
                    onChange={(pt) => onUpdateSelectedGrade({ shadows: pt })}
                    onLevelChange={(v) => onUpdateSelectedGrade({ shadowsLevel: v })}
                    onCommit={onCommit}
                  />
                  <ColorWheel
                    label={tr.midtones}
                    value={grade.midtones}
                    level={grade.midtonesLevel}
                    levelTitle={`${tr.midtones} ${wb.wheelLevel}`}
                    onChange={(pt) => onUpdateSelectedGrade({ midtones: pt })}
                    onLevelChange={(v) => onUpdateSelectedGrade({ midtonesLevel: v })}
                    onCommit={onCommit}
                  />
                  <ColorWheel
                    label={tr.highlights}
                    value={grade.highlights}
                    level={grade.highlightsLevel}
                    levelTitle={`${tr.highlights} ${wb.wheelLevel}`}
                    onChange={(pt) => onUpdateSelectedGrade({ highlights: pt })}
                    onLevelChange={(v) => onUpdateSelectedGrade({ highlightsLevel: v })}
                    onCommit={onCommit}
                  />
                </div>

                <div style={{ marginTop: 8 }}>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.exposure}</span>
                    <input
                      type="range"
                      min={-2}
                      max={2}
                      step={0.05}
                      value={grade.exposure}
                      onChange={(e) => onUpdateSelectedGrade({ exposure: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <ParamValueInput
                      value={grade.exposure}
                      min={-2}
                      max={2}
                      step={0.05}
                      display={grade.exposure >= 0 ? `+${grade.exposure.toFixed(2)}` : grade.exposure.toFixed(2)}
                      language={language}
                      onChange={(v) => onUpdateSelectedGrade({ exposure: v })}
                      onCommit={onCommit}
                    />
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.contrast}</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.contrast}
                      onChange={(e) => onUpdateSelectedGrade({ contrast: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <ParamValueInput
                      value={grade.contrast}
                      min={-50}
                      max={50}
                      step={1}
                      display={`${Math.round(grade.contrast)}`}
                      language={language}
                      onChange={(v) => onUpdateSelectedGrade({ contrast: Math.round(v) })}
                      onCommit={onCommit}
                    />
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.saturate}</span>
                    <input
                      type="range"
                      min={-100}
                      max={100}
                      step={1}
                      value={grade.saturation}
                      onChange={(e) => onUpdateSelectedGrade({ saturation: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <ParamValueInput
                      value={grade.saturation}
                      min={-100}
                      max={100}
                      step={1}
                      display={`${Math.round(grade.saturation)}`}
                      language={language}
                      onChange={(v) => onUpdateSelectedGrade({ saturation: Math.round(v) })}
                      onCommit={onCommit}
                    />
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.temp}</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.temperature}
                      onChange={(e) => onUpdateSelectedGrade({ temperature: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <ParamValueInput
                      value={grade.temperature}
                      min={-50}
                      max={50}
                      step={1}
                      display={`${Math.round(grade.temperature)}`}
                      language={language}
                      onChange={(v) => onUpdateSelectedGrade({ temperature: Math.round(v) })}
                      onCommit={onCommit}
                    />
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.tint}</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.tint}
                      onChange={(e) => onUpdateSelectedGrade({ tint: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <ParamValueInput
                      value={grade.tint}
                      min={-50}
                      max={50}
                      step={1}
                      display={`${Math.round(grade.tint)}`}
                      language={language}
                      onChange={(v) => onUpdateSelectedGrade({ tint: Math.round(v) })}
                      onCommit={onCommit}
                    />
                  </div>
                </div>
              </CollapsibleSection>
            )}

            {/* Dedicated Transitions (In / Out) section — 32 Cinematic Transitions */}
            {activeTab === 'video' && selectedClip.kind !== 'audio' && selectedClip.kind !== 'transition' && (
              <CollapsibleSection
                id="transitions"
                title={wb.secTransitions}
                language={language}
                modified={Boolean(selectedClip.transitionIn || nextAdjacentClip?.transitionIn)}
                onResetSection={() => {
                  updateTransition(selectedClip.id, 'none')
                  if (nextAdjacentClip) updateTransition(nextAdjacentClip.id, 'none')
                }}
                headerRight={
                  onOpenGallery ? (
                    <button
                      type="button"
                      className="tool-btn"
                      style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                      onClick={() => onOpenGallery('transitions')}
                    >
                      {zh ? '画廊 32' : 'Gallery 32'}
                    </button>
                  ) : undefined
                }
              >
                <div className="param-row" style={{ gridTemplateColumns: '52px 1fr' }}>
                  <span style={{ color: 'var(--text-dim)' }}>{wb.lblTransIn}</span>
                  <select
                    className="search-box"
                    style={{ margin: 0, height: 22, fontSize: 11 }}
                    value={selectedClip.transitionIn?.kind ?? 'none'}
                    onChange={(e) => updateTransition(selectedClip.id, e.target.value as Transition['kind'] | 'none')}
                  >
                    <option value="none">{wb.transNone}</option>
                    {TRANSITION_PRESETS.map((tp) => (
                      <option key={tp.id} value={tp.id}>
                        {zh ? tp.nameZh : tp.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
                {selectedClip.transitionIn && (
                  <>
                    <div className="param-row">
                      <span style={{ color: 'var(--text-dim)' }}>{wb.lblDuration}</span>
                      <input
                        type="range"
                        min={0.1}
                        max={Math.max(0.2, Math.min(3.0, selectedClip.duration * 0.45))}
                        step={0.05}
                        value={selectedClip.transitionIn.duration}
                        onChange={(e) =>
                          onUpdateSelectedClipLive({
                            transitionIn: { ...selectedClip.transitionIn!, duration: Number(e.target.value) }
                          })
                        }
                        onMouseUp={onCommit}
                      />
                      <ParamValueInput
                        value={selectedClip.transitionIn.duration}
                        min={0.1}
                        max={Math.max(0.2, Math.min(3.0, selectedClip.duration * 0.45))}
                        step={0.05}
                        display={`${selectedClip.transitionIn.duration.toFixed(2)}s`}
                        language={language}
                        onChange={(v) =>
                          onUpdateSelectedClip({ transitionIn: { ...selectedClip.transitionIn!, duration: v } })
                        }
                      />
                    </div>
                    {transitionInRoom && (
                      <TransitionHeadroomBar
                        room={transitionInRoom}
                        language={language}
                        onApplySafeMax={(safeSec) =>
                          onUpdateSelectedClip({
                            transitionIn: { ...selectedClip.transitionIn!, duration: safeSec }
                          })
                        }
                      />
                    )}
                    {activeTransInPkg && (
                      <div
                        className="fx-pkg-dynamic-params transition-pkg-params-box"
                        data-testid={`transition-pkg-params-${activeTransInPkg.id}`}
                      >
                        <div className="transition-pkg-params-head">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                            <span className="fx-pkg-kind-badge mono is-trans">WGSL TRANS</span>
                            <span className="transition-pkg-params-name" title={activeTransInPkg.id}>
                              {zh ? activeTransInPkg.nameZh || activeTransInPkg.name : activeTransInPkg.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ height: 18, fontSize: 9.5, padding: '0 5px', flexShrink: 0 }}
                            onClick={() => clearTransitionPackage(selectedClip.id)}
                            title={zh ? '移除扩展转场包，回退内置转场' : 'Clear transition package'}
                          >
                            ×
                          </button>
                        </div>
                        {activeTransInPkg.params.map((param) => {
                          const rawVal = selectedClip.transitionIn?.params?.[param.id]
                          const curVal =
                            typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : param.defaultValue
                          const pLabel = zh ? param.labelZh || param.label : param.label
                          const decimals = param.step >= 1 ? 0 : param.step >= 0.1 ? 1 : 2
                          return (
                            <div key={param.id} className="param-row" style={{ gridTemplateColumns: '64px 1fr 44px' }}>
                              <span style={{ color: 'var(--text-dim)', fontSize: 10 }}>{pLabel}</span>
                              <input
                                type="range"
                                data-testid={`transition-pkg-param-${activeTransInPkg.id}-${param.id}`}
                                min={param.minValue}
                                max={param.maxValue}
                                step={param.step > 0 ? param.step : 0.01}
                                value={curVal}
                                onChange={(e) => {
                                  const nextVal = Number(e.target.value)
                                  onUpdateSelectedClipLive({
                                    transitionIn: {
                                      ...selectedClip.transitionIn!,
                                      params: {
                                        ...(selectedClip.transitionIn!.params ?? {}),
                                        [param.id]: nextVal
                                      }
                                    }
                                  })
                                }}
                                onMouseUp={onCommit}
                              />
                              <span className="param-val mono" style={{ fontSize: 10 }}>
                                {curVal.toFixed(decimals)}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </>
                )}

                {nextAdjacentClip && (
                  <>
                    <div className="param-row" style={{ gridTemplateColumns: '52px 1fr', marginTop: 4 }}>
                      <span style={{ color: 'var(--text-dim)' }}>{wb.lblTransOut}</span>
                      <select
                        className="search-box"
                        style={{ margin: 0, height: 22, fontSize: 11 }}
                        value={nextAdjacentClip.transitionIn?.kind ?? 'none'}
                        onChange={(e) =>
                          updateTransition(nextAdjacentClip.id, e.target.value as Transition['kind'] | 'none')
                        }
                      >
                        <option value="none">{wb.transNone}</option>
                        {TRANSITION_PRESETS.map((tp) => (
                          <option key={tp.id} value={tp.id}>
                            {zh ? tp.nameZh : tp.nameEn}
                          </option>
                        ))}
                      </select>
                    </div>
                    {nextAdjacentClip.transitionIn && (
                      <>
                        <div className="param-row">
                          <span style={{ color: 'var(--text-dim)' }}>{wb.lblDuration}</span>
                          <input
                            type="range"
                            min={0.1}
                            max={Math.max(0.2, Math.min(3.0, nextAdjacentClip.duration * 0.45))}
                            step={0.05}
                            value={nextAdjacentClip.transitionIn.duration}
                            onChange={(e) => {
                              const dur = Number(e.target.value)
                              onLiveProject((prev) => ({
                                ...prev,
                                clips: prev.clips.map((c) =>
                                  c.id === nextAdjacentClip.id && c.transitionIn
                                    ? { ...c, transitionIn: { ...c.transitionIn, duration: dur } }
                                    : c
                                )
                              }))
                            }}
                            onMouseUp={onCommit}
                          />
                          <ParamValueInput
                            value={nextAdjacentClip.transitionIn.duration}
                            min={0.1}
                            max={Math.max(0.2, Math.min(3.0, nextAdjacentClip.duration * 0.45))}
                            step={0.05}
                            display={`${nextAdjacentClip.transitionIn.duration.toFixed(2)}s`}
                            language={language}
                            onChange={(v) => updateTransition(nextAdjacentClip.id, nextAdjacentClip.transitionIn!.kind, v, true)}
                          />
                        </div>
                        {transitionOutRoom && (
                          <TransitionHeadroomBar
                            room={transitionOutRoom}
                            language={language}
                            onApplySafeMax={(safeSec) =>
                              updateTransition(nextAdjacentClip.id, nextAdjacentClip.transitionIn!.kind, safeSec, true)
                            }
                          />
                        )}
                        {activeTransOutPkg && (
                          <div
                            className="fx-pkg-dynamic-params transition-pkg-params-box"
                            data-testid={`transition-out-pkg-params-${activeTransOutPkg.id}`}
                          >
                            <div className="transition-pkg-params-head">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                                <span className="fx-pkg-kind-badge mono is-trans">WGSL TRANS</span>
                                <span className="transition-pkg-params-name" title={activeTransOutPkg.id}>
                                  {zh ? activeTransOutPkg.nameZh || activeTransOutPkg.name : activeTransOutPkg.name}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="tool-btn"
                                style={{ height: 18, fontSize: 9.5, padding: '0 5px', flexShrink: 0 }}
                                onClick={() => clearTransitionPackage(nextAdjacentClip.id)}
                                title={zh ? '移除扩展转场包，回退内置转场' : 'Clear transition package'}
                              >
                                ×
                              </button>
                            </div>
                            {activeTransOutPkg.params.map((param) => {
                              const rawVal = nextAdjacentClip.transitionIn?.params?.[param.id]
                              const curVal =
                                typeof rawVal === 'number' && Number.isFinite(rawVal) ? rawVal : param.defaultValue
                              const pLabel = zh ? param.labelZh || param.label : param.label
                              const decimals = param.step >= 1 ? 0 : param.step >= 0.1 ? 1 : 2
                              return (
                                <div key={param.id} className="param-row" style={{ gridTemplateColumns: '64px 1fr 44px' }}>
                                  <span style={{ color: 'var(--text-dim)', fontSize: 10 }}>{pLabel}</span>
                                  <input
                                    type="range"
                                    min={param.minValue}
                                    max={param.maxValue}
                                    step={param.step > 0 ? param.step : 0.01}
                                    value={curVal}
                                    onChange={(e) => {
                                      const nextVal = Number(e.target.value)
                                      onLiveProject((prev) => ({
                                        ...prev,
                                        clips: prev.clips.map((c) =>
                                          c.id === nextAdjacentClip.id && c.transitionIn
                                            ? {
                                                ...c,
                                                transitionIn: {
                                                  ...c.transitionIn,
                                                  params: {
                                                    ...(c.transitionIn.params ?? {}),
                                                    [param.id]: nextVal
                                                  }
                                                }
                                              }
                                            : c
                                        )
                                      }))
                                    }}
                                    onMouseUp={onCommit}
                                  />
                                  <span className="param-val mono" style={{ fontSize: 10 }}>
                                    {curVal.toFixed(decimals)}
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
              </CollapsibleSection>
            )}

            {/* Fade In / Fade Out with 4 curve modes + Volume */}
            {selectedClip.kind !== 'transition' &&
              ((selectedClip.kind === 'video' || selectedClip.kind === 'audio')
                ? activeTab === 'audio'
                : activeTab === 'video') && (
              <CollapsibleSection
                id="fade-audio"
              title={tr.fadeAndTransition}
              language={language}
              modified={selectedClip.fadeIn > 0 || selectedClip.fadeOut > 0 || selectedClip.gainDB !== 0}
              onResetSection={() =>
                onUpdateSelectedClip({
                  fadeIn: 0,
                  fadeOut: 0,
                  fadeInCurve: 'linear',
                  fadeOutCurve: 'linear',
                  gainDB: 0
                })
              }
            >
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>{tr.fadeIn}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.05}
                  value={selectedClip.fadeIn}
                  onChange={(e) => onUpdateSelectedClipLive({ fadeIn: Number(e.target.value) })}
                  onMouseUp={onCommit}
                />
                <ParamValueInput
                  value={selectedClip.fadeIn}
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.05}
                  display={`${selectedClip.fadeIn.toFixed(2)}s`}
                  language={language}
                  onChange={(v) => onUpdateSelectedClip({ fadeIn: v })}
                />
              </div>
              {selectedClip.fadeIn > 0 && (
                <div className="curve-pill-row">
                  <span className="curve-pill-label">{wb.lblFadeCurve}</span>
                  {fadeCurves.map((fc) => (
                    <button
                      key={fc.id}
                      type="button"
                      className={`tool-btn ${(selectedClip.fadeInCurve ?? 'linear') === fc.id ? 'active' : ''}`}
                      style={{ flex: 1, height: 18, fontSize: 9.5, padding: '0 3px', justifyContent: 'center' }}
                      onClick={() => onUpdateSelectedClip({ fadeInCurve: fc.id })}
                    >
                      {fc.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>{tr.fadeOut}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.05}
                  value={selectedClip.fadeOut}
                  onChange={(e) => onUpdateSelectedClipLive({ fadeOut: Number(e.target.value) })}
                  onMouseUp={onCommit}
                />
                <ParamValueInput
                  value={selectedClip.fadeOut}
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.05}
                  display={`${selectedClip.fadeOut.toFixed(2)}s`}
                  language={language}
                  onChange={(v) => onUpdateSelectedClip({ fadeOut: v })}
                />
              </div>
              {selectedClip.fadeOut > 0 && (
                <div className="curve-pill-row">
                  <span className="curve-pill-label">{wb.lblFadeCurve}</span>
                  {fadeCurves.map((fc) => (
                    <button
                      key={fc.id}
                      type="button"
                      className={`tool-btn ${(selectedClip.fadeOutCurve ?? 'linear') === fc.id ? 'active' : ''}`}
                      style={{ flex: 1, height: 18, fontSize: 9.5, padding: '0 3px', justifyContent: 'center' }}
                      onClick={() => onUpdateSelectedClip({ fadeOutCurve: fc.id })}
                    >
                      {fc.label}
                    </button>
                  ))}
                </div>
              )}

              {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') && (
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{tr.volume}</span>
                  <input
                    type="range"
                    min={-60}
                    max={12}
                    step={0.5}
                    value={selectedClip.gainDB}
                    onChange={(e) => onUpdateSelectedClipLive({ gainDB: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={selectedClip.gainDB}
                    min={-60}
                    max={12}
                    step={0.5}
                    display={`${selectedClip.gainDB.toFixed(1)}dB`}
                    language={language}
                    onChange={(v) => onUpdateSelectedClip({ gainDB: v })}
                  />
                </div>
              )}
              </CollapsibleSection>
            )}

            {activeTab === 'video' && (videoSubTab === 'all' || videoSubTab === 'basic') && selectedClip.kind !== 'audio' && selectedClip.kind !== 'transition' && (
              <div className="inspector-section" style={{ paddingBottom: 6 }}>
                <div className="param-row" style={{ gridTemplateColumns: '68px 1fr' }}>
                  <span style={{ color: 'var(--text-dim)' }}>{wb.lblBlendMode}</span>
                  <select
                    className="search-box"
                    data-testid="select-blend-mode"
                    style={{ margin: 0, height: 24, fontSize: 11 }}
                    value={normalizeBlendMode(selectedClip.blendMode)}
                    onChange={(e) => {
                      const nextMode = normalizeBlendMode(e.target.value)
                      onUpdateSelectedClip({ blendMode: nextMode === 'normal' ? undefined : nextMode })
                    }}
                  >
                    {BLEND_MODES.map((m) => {
                      const labelMap: Record<BlendMode, string> = {
                        normal: wb.blendNormal,
                        multiply: wb.blendMultiply,
                        screen: wb.blendScreen,
                        add: wb.blendAdd,
                        lighten: wb.blendLighten,
                        darken: wb.blendDarken,
                        overlay: wb.blendOverlay,
                        soft_light: wb.blendSoftLight
                      }
                      return (
                        <option key={m} value={m}>
                          {labelMap[m]}
                        </option>
                      )
                    })}
                  </select>
                </div>
              </div>
            )}

            {selectedClip.kind !== 'transition' && activeTab !== 'motion' && (
              <Suspense fallback={null}>
                <InspectorEffects
                  clip={selectedClip}
                  grade={grade}
                  language={language}
                  scopeMode={scopeMode}
                  playheadRef={playheadRef}
                  sectionGroup={activeTab}
                  onScopeModeChange={onScopeModeChange}
                  onUpdateGrade={(patch) => onUpdateSelectedGrade(patch)}
                  onUpdateClipLive={onUpdateSelectedClipLive}
                  onRetimeClips={onRetimeClips}
                  onCommit={onCommit}
                  onToast={onToast}
                  onOpenGallery={onOpenGallery}
                  onApplyNamedLayout={onApplyNamedLayout}
                  onRunAutoReframe={onRunAutoReframe}
                  onRunObjectTrack={onRunObjectTrack}
                  onApplyRoomJson={onApplyRoomJson}
                  interactiveMattePickMode={interactiveMattePickMode}
                  interactiveMattePositive={interactiveMattePositive}
                  onToggleInteractiveMattePickMode={onToggleInteractiveMattePickMode}
                  onInteractiveMattePositiveChange={onInteractiveMattePositiveChange}
                  fxPackages={fxPackages}
                />
              </Suspense>
            )}

            {(selectedClip.kind === 'video' ||
              selectedClip.kind === 'image' ||
              selectedClip.kind === 'audio' ||
              selectedClip.kind === 'solid') &&
              (activeTab === 'video' || activeTab === 'audio') && (
              <CollapsibleSection
                id="ffmpeg-filter"
                title={zh ? 'FFmpeg 滤镜 (libavfilter)' : 'FFmpeg Filter (libavfilter)'}
                language={language}
                defaultOpen={false}
                modified={Boolean(
                  activeTab === 'video' ? selectedClip.ffmpegVf : selectedClip.ffmpegAf
                )}
                onResetSection={() =>
                  onUpdateSelectedClip(
                    activeTab === 'video'
                      ? { ffmpegVf: undefined }
                      : { ffmpegAf: undefined }
                  )
                }
              >
                {activeTab === 'video' && selectedClip.kind !== 'audio' && (
                  <>
                    <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
                      <span style={{ color: 'var(--text-dim)' }}>{zh ? '视频预设' : 'VF Preset'}</span>
                      <select
                        className="search-box"
                        style={{ margin: 0, height: 24, fontSize: 11 }}
                        value={selectedClip.ffmpegVf ?? ''}
                        onChange={(e) => {
                          const v = e.target.value.trim()
                          onUpdateSelectedClip({ ffmpegVf: v || undefined })
                        }}
                      >
                        <option value="">{zh ? '无 (直通)' : 'None (Bypass)'}</option>
                        <option value="cinema_sharpen">cinema_sharpen ({zh ? '电影轻微锐化' : 'Cinema Sharpen'})</option>
                        <option value="cinema_optics_subtle">cinema_optics_subtle ({zh ? '电影微反差光学' : 'Cinema Optics'})</option>
                        <option value="denoise_light">denoise_light ({zh ? '轻度时域降噪' : 'Light Denoise'})</option>
                        {selectedClip.ffmpegVf &&
                          !['', 'cinema_sharpen', 'cinema_optics_subtle', 'denoise_light'].includes(selectedClip.ffmpegVf) && (
                            <option value={selectedClip.ffmpegVf}>{zh ? '自定义表达式' : 'Custom Filter'}</option>
                          )}
                      </select>
                    </div>
                    <div className="param-row" style={{ gridTemplateColumns: '64px 1fr auto', gap: 6 }}>
                      <span style={{ color: 'var(--text-dim)' }}>VF</span>
                      <input
                        type="text"
                        className="search-box mono"
                        style={{ margin: 0, height: 24, fontSize: 10.5 }}
                        placeholder="unsharp=5:5:0.45:3:3:0.0"
                        value={selectedClip.ffmpegVf ?? ''}
                        onChange={(e) => onUpdateSelectedClipLive({ ffmpegVf: e.target.value || undefined })}
                        onBlur={onCommit}
                      />
                      {selectedClip.ffmpegVf && (
                        <button
                          type="button"
                          className="tool-btn"
                          style={{ height: 24, padding: '0 6px', fontSize: 10 }}
                          onClick={() => onUpdateSelectedClip({ ffmpegVf: undefined })}
                        >
                          {zh ? '清除' : 'Clear'}
                        </button>
                      )}
                    </div>
                  </>
                )}

                {activeTab === 'audio' && (selectedClip.kind === 'video' || selectedClip.kind === 'audio') && (
                  <>
                    <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
                      <span style={{ color: 'var(--text-dim)' }}>{zh ? '音频预设' : 'AF Preset'}</span>
                      <select
                        className="search-box"
                        style={{ margin: 0, height: 24, fontSize: 11 }}
                        value={selectedClip.ffmpegAf ?? ''}
                        onChange={(e) => {
                          const v = e.target.value.trim()
                          onUpdateSelectedClip({ ffmpegAf: v || undefined })
                        }}
                      >
                        <option value="">{zh ? '无 (直通)' : 'None (Bypass)'}</option>
                        <option value="broadcast_voice">broadcast_voice ({zh ? '广电播音压缩' : 'Broadcast Voice'})</option>
                        {selectedClip.ffmpegAf && !['', 'broadcast_voice'].includes(selectedClip.ffmpegAf) && (
                          <option value={selectedClip.ffmpegAf}>{zh ? '自定义表达式' : 'Custom Filter'}</option>
                        )}
                      </select>
                    </div>
                    <div className="param-row" style={{ gridTemplateColumns: '64px 1fr auto', gap: 6 }}>
                      <span style={{ color: 'var(--text-dim)' }}>AF</span>
                      <input
                        type="text"
                        className="search-box mono"
                        style={{ margin: 0, height: 24, fontSize: 10.5 }}
                        placeholder="highpass=f=80,acompressor=..."
                        value={selectedClip.ffmpegAf ?? ''}
                        onChange={(e) => onUpdateSelectedClipLive({ ffmpegAf: e.target.value || undefined })}
                        onBlur={onCommit}
                      />
                      {selectedClip.ffmpegAf && (
                        <button
                          type="button"
                          className="tool-btn"
                          style={{ height: 24, padding: '0 6px', fontSize: 10 }}
                          onClick={() => onUpdateSelectedClip({ ffmpegAf: undefined })}
                        >
                          {zh ? '清除' : 'Clear'}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </CollapsibleSection>
            )}
          </>
        )}
      </div>
    </aside>
  )
})

InspectorPane.displayName = 'InspectorPane'
