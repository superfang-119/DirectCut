import React, { useEffect, useState } from 'react'
import {
  BUILTIN_LOOK_NAMES,
  FX_PRESETS,
  FX_PRESET_MAP,
  NAMED_LAYOUT_PRESETS,
  type NamedLayoutId,
  type Wave2FxKind
} from '../../../shared/wave2Catalog'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  clampTransformOffsets,
  hasClipFreeCropFreedom,
  clipSourceLength,
  makeUuid,
  normalizeMoveMode,
  type AxisMove,
  type ChromaKey,
  type Clip,
  type ClipBackgroundFill,
  type ClipFlexCrop,
  type ClipMask,
  type ClipTransform,
  type ColorGrade,
  type DropShadow,
  type FxEffectItem,
  type HueSaturation,
  type LevelsAdjust,
  type ScopeMode,
  type SpeedRamp,
  type VoiceIsolation
} from '../types/project'
import { CurveEditor, type CurveHandle } from './CurveEditor'
import { CollapsibleSection, ParamValueInput } from './InspectorPrimitives'
import { hexToRgba, rgbaToHex } from './InspectorTextSolid'
import { KeyframeEditor } from './KeyframeEditor'
import { VideoScopesPanel } from './VideoScopesPanel'

const BUILTIN_LOOKS: readonly string[] = BUILTIN_LOOK_NAMES

const HUE_RANGES = [
  { id: 'master', label: 'All' },
  { id: 'reds', label: 'R' },
  { id: 'yellows', label: 'Y' },
  { id: 'greens', label: 'G' },
  { id: 'cyans', label: 'C' },
  { id: 'blues', label: 'B' },
  { id: 'magentas', label: 'M' }
]

// 0.1x (10%) .. 50x (5000%) 对数滑杆映射
const SPEED_MIN = 0.1
const SPEED_MAX = 50
const SPEED_LOG_SPAN = Math.log(SPEED_MAX / SPEED_MIN)

function speedToLogSlider(speed: number): number {
  const clamped = Math.max(SPEED_MIN, Math.min(SPEED_MAX, speed))
  return Math.log(clamped / SPEED_MIN) / SPEED_LOG_SPAN
}

function logSliderToSpeed(t: number): number {
  const raw = SPEED_MIN * Math.exp(Math.max(0, Math.min(1, t)) * SPEED_LOG_SPAN)
  if (raw < 2) return Math.round(raw * 20) / 20
  if (raw < 10) return Math.round(raw * 10) / 10
  return Math.round(raw * 2) / 2
}

// Module-level per-section clipboard so copied effects persist across clip selection changes
const effectSectionClipboard: {
  look?: { look?: string; lookIntensity: number }
  levels?: LevelsAdjust
  hueSaturation?: HueSaturation
  greenScreen?: ChromaKey
  mask?: ClipMask
  dropShadow?: DropShadow
  transform?: ClipTransform
  speed?: { speed: number; ramp?: SpeedRamp; preservePitch?: boolean }
  voiceIsolation?: VoiceIsolation
} = {}

interface InspectorEffectsProps {
  clip: Clip
  grade: ColorGrade
  language: AppLanguage
  scopeMode: ScopeMode
  playheadRef?: React.MutableRefObject<number>
  onScopeModeChange: (mode: ScopeMode) => void
  onUpdateGrade: (patch: Partial<ColorGrade>) => void
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onRetimeClips?: (patch: { speed?: number; ramp?: SpeedRamp | undefined; preservePitch?: boolean }, live?: boolean) => void
  onCommit: () => void
  onToast?: (msg: string) => void
  onOpenGallery?: (tab: 'fx' | 'transitions' | 'looks' | 'layouts') => void
  onApplyNamedLayout?: (layoutId: NamedLayoutId) => void
  onRunAutoReframe?: () => void
  onRunObjectTrack?: () => void
}

export const InspectorEffects: React.FC<InspectorEffectsProps> = React.memo(({
  clip,
  grade,
  language,
  scopeMode,
  playheadRef,
  onScopeModeChange,
  onUpdateGrade,
  onUpdateClipLive,
  onRetimeClips,
  onCommit,
  onToast,
  onOpenGallery,
  onApplyNamedLayout,
  onRunAutoReframe,
  onRunObjectTrack
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'
  const [hueRange, setHueRange] = useState<string>('master')
  const [fxToAdd, setFxToAdd] = useState<Wave2FxKind>('glow')
  const [layoutToApply, setLayoutToApply] = useState<NamedLayoutId>('split_2h')
  const [, setClipVer] = useState(0)
  const [enhanceProg, setEnhanceProg] = useState<{ active: boolean; progress: number; stage?: string } | null>(null)
  const isVisual = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'solid'
  const hasAudio = clip.kind === 'video' || clip.kind === 'audio'

  const isLegacyFaded = grade.look === 'Faded'
  const isCustomCube = Boolean(grade.look && !BUILTIN_LOOKS.includes(grade.look) && !isLegacyFaded)
  const levels: LevelsAdjust = clip.levels ?? { on: false, black: 0, white: 255, midtones: 1.0, midtonesGamma: true }
  const hueSat: HueSaturation = clip.hueSaturation ?? { on: false, shifts: {} }
  const activeShift = hueSat.shifts[hueRange] ?? { hue: 0, saturation: 0, lightness: 0 }
  const chroma: ChromaKey = clip.greenScreen ?? { on: false, blue: false, threshold: 40, feather: 10 }
  const mask: ClipMask = clip.mask ?? {
    on: false,
    x: 0.5,
    y: 0.5,
    width: 0.65,
    height: 0.65,
    feather: 12,
    corners: 16,
    shadow: 20,
    rotation: 0,
    keepOutside: false
  }
  const dropShadow: DropShadow = {
    on: clip.dropShadow?.on ?? false,
    color: clip.dropShadow?.color ?? { r: 0, g: 0, b: 0, a: 1 },
    opacity: clip.dropShadow?.opacity ?? 0.65,
    blur: clip.dropShadow?.blur ?? 20,
    offsetX: clip.dropShadow?.offsetX ?? 0,
    offsetY: clip.dropShadow?.offsetY ?? (clip.dropShadow?.distance ?? 8)
  }
  const tf: ClipTransform = clip.transform ?? { scale: 1, x: 0, y: 0 }
  const voiceIso: VoiceIsolation = clip.voiceIsolation ?? { on: false, amount: 85 }
  const fxStack: FxEffectItem[] = clip.fxStack ?? []
  const flexCrop: ClipFlexCrop = clip.flexCrop ?? { top: 0, bottom: 0, left: 0, right: 0, cornerRadius: 0 }
  const hasFreeCropFreedom = hasClipFreeCropFreedom({ mask, flexCrop })
  const bgFill: ClipBackgroundFill = clip.backgroundFill ?? {
    mode: 'none',
    blurRadius: 24,
    dim: 0.35,
    color: { r: 0.06, g: 0.07, b: 0.1, a: 1 }
  }

  // Poll Voice Isolation enhancement progress when enabled on this clip
  useEffect(() => {
    if (!voiceIso.on || !window.directCut?.getEnhanceProgress) {
      setEnhanceProg(null)
      return
    }
    let alive = true
    const poll = async (): Promise<void> => {
      try {
        const res = await window.directCut?.getEnhanceProgress?.(clip.assetID)
        if (!alive || !res) return
        const item = clip.assetID ? res.items?.[clip.assetID] : undefined
        const active = Boolean(item?.active ?? res.active)
        const progress = typeof item?.progress === 'number' ? item.progress : res.progress
        const stage = item?.stage ?? res.stage
        setEnhanceProg(active ? { active, progress: Math.max(0, Math.min(1, progress)), stage } : null)
      } catch {
        // ignore
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 450)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [voiceIso.on, clip.assetID])

  const copySection = <K extends keyof typeof effectSectionClipboard>(
    key: K,
    value: (typeof effectSectionClipboard)[K],
    label: string
  ): void => {
    effectSectionClipboard[key] = JSON.parse(JSON.stringify(value))
    setClipVer((v) => v + 1)
    onToast?.(language === 'zh-CN' ? `已复制 ${label}` : `Copied ${label}`)
  }

  const updateHueShift = (patch: Partial<{ hue: number; saturation: number; lightness: number }>): void => {
    const nextShift = { ...activeShift, ...patch }
    const nextShifts = { ...hueSat.shifts, [hueRange]: nextShift }
    onUpdateClipLive({ hueSaturation: { on: true, shifts: nextShifts } })
  }

  const updateLevels = (patch: Partial<LevelsAdjust>): void => {
    const next: LevelsAdjust = { ...levels, ...patch, midtonesGamma: true }
    if (next.white <= next.black) next.white = Math.min(255, next.black + 1)
    onUpdateClipLive({ levels: next })
  }

  const updateMask = (patch: Partial<ClipMask>): void => {
    onUpdateClipLive({ mask: { ...mask, ...patch } })
  }

  const updateDropShadow = (patch: Partial<DropShadow>): void => {
    const next: DropShadow = {
      on: dropShadow.on,
      color: dropShadow.color,
      opacity: dropShadow.opacity,
      blur: dropShadow.blur,
      offsetX: dropShadow.offsetX ?? 0,
      offsetY: dropShadow.offsetY ?? 8,
      ...patch
    }
    onUpdateClipLive({ dropShadow: next })
  }

  const updateChroma = (patch: Partial<ChromaKey>): void => {
    onUpdateClipLive({ greenScreen: { ...chroma, ...patch } })
  }

  const updateTransform = (patch: Partial<ClipTransform>): void => {
    const merged: ClipTransform = clampTransformOffsets({ ...tf, ...patch }, hasFreeCropFreedom)
    if (merged.rotation !== undefined && Math.abs(merged.rotation) < 1e-4) delete merged.rotation
    if (merged.scaleX !== undefined && Math.abs(merged.scaleX - 1) < 1e-4) delete merged.scaleX
    if (merged.scaleY !== undefined && Math.abs(merged.scaleY - 1) < 1e-4) delete merged.scaleY
    onUpdateClipLive({ transform: merged })
  }

  const applyRetime = (
    patch: { speed?: number; ramp?: SpeedRamp | undefined; preservePitch?: boolean },
    live = true
  ): void => {
    if (onRetimeClips) {
      onRetimeClips(patch, live)
    } else {
      onUpdateClipLive(patch)
      if (!live) onCommit()
    }
  }

  const hasActiveCurve = Boolean(
    tf.zoom || tf.xMove || tf.yMove || clip.ramp || (clip.keyframes && Object.keys(clip.keyframes).length > 0)
  )
  const [playheadSec, setPlayheadSec] = useState<number>(() => playheadRef?.current ?? 0)
  useEffect(() => {
    if (!hasActiveCurve || !playheadRef) return
    let last = playheadRef.current
    setPlayheadSec(last)
    const timer = window.setInterval(() => {
      const cur = playheadRef.current
      if (Math.abs(cur - last) > 1e-3) {
        last = cur
        setPlayheadSec(cur)
      }
    }, 66)
    return () => window.clearInterval(timer)
  }, [hasActiveCurve, playheadRef])

  const clipPlayheadNorm: number | null =
    playheadSec >= clip.start && playheadSec <= clip.start + clip.duration
      ? (playheadSec - clip.start) / Math.max(0.05, clip.duration)
      : null

  const handlePickCube = async (): Promise<void> => {
    const path = await window.directCut?.openCubeDialog()
    if (path) {
      onUpdateGrade({ look: path, lookIntensity: grade.lookIntensity || 1 })
      onCommit()
    }
  }

  // ZoomMove 76pt curve handles (vertical axis maps 0.5x .. 4.0x)
  const zoomToNorm = (sc: number): number => Math.max(0, Math.min(1, (sc - 0.5) / 3.5))
  const normToZoom = (ny: number): number => Math.round((0.5 + Math.max(0, Math.min(1, ny)) * 3.5) * 50) / 50
  const zoom = tf.zoom
  const zoomFromVal = zoom?.from ?? 1.0
  const zoomScaleVal = tf.scale || 1.0
  const zoomHandles: CurveHandle[] = zoom
    ? [
        {
          id: 'p1',
          x: zoom.p1 / Math.max(0.05, clip.duration),
          y: normalizeMoveMode(zoom.mode) === 'out' ? zoomToNorm(zoomScaleVal) : zoomToNorm(zoomFromVal)
        },
        { id: 'p2', x: zoom.p2 / Math.max(0.05, clip.duration), y: zoomToNorm(zoomScaleVal) },
        { id: 'p3', x: zoom.p3 / Math.max(0.05, clip.duration), y: zoomToNorm(zoomScaleVal) },
        {
          id: 'p4',
          x: zoom.p4 / Math.max(0.05, clip.duration),
          y: normalizeMoveMode(zoom.mode) === 'in' ? zoomToNorm(zoomScaleVal) : zoomToNorm(zoomFromVal)
        }
      ]
    : []

  const axisToNorm = (v: number): number => Math.max(0, Math.min(1, (v + 1) * 0.5))
  const normToAxis = (ny: number): number => Math.round((Math.max(0, Math.min(1, ny)) * 2 - 1) * 100) / 100
  const buildAxisHandles = (axis: AxisMove | undefined, targetVal: number): CurveHandle[] => {
    if (!axis) return []
    const dur = Math.max(0.05, clip.duration)
    const mode = normalizeMoveMode(axis.mode)
    return [
      { id: 'p1', x: axis.p1 / dur, y: mode === 'out' ? axisToNorm(targetVal) : axisToNorm(axis.from) },
      { id: 'p2', x: axis.p2 / dur, y: axisToNorm(targetVal) },
      { id: 'p3', x: axis.p3 / dur, y: axisToNorm(targetVal) },
      { id: 'p4', x: axis.p4 / dur, y: mode === 'in' ? axisToNorm(targetVal) : axisToNorm(axis.from) }
    ]
  }

  const renderAxisGraph = (axisKey: 'xMove' | 'yMove', label: string, targetVal: number): React.ReactNode => {
    const axis = tf[axisKey]
    const activeMode = axis ? normalizeMoveMode(axis.mode) : 'off'
    return (
      <div className="axis-move-block">
        <div className="axis-move-head">
          <span className="axis-move-label">{label}</span>
          <div style={{ display: 'flex', gap: 3, flex: 1 }}>
            {(['off', 'in', 'inOut', 'out'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`tool-btn ${activeMode === m ? 'active' : ''}`}
                style={{ flex: 1, height: 19, fontSize: 10, padding: 0 }}
                onClick={() => {
                  if (m === 'off') {
                    updateTransform({ [axisKey]: undefined })
                  } else {
                    const d = Math.max(0.2, clip.duration)
                    const span = Math.min(d * 0.3, 1.5)
                    const nextAxis: AxisMove = {
                      mode: m,
                      from: axis?.from ?? (axisKey === 'xMove' ? -0.18 : 0.18),
                      p1: 0,
                      p2: m === 'out' ? 0 : span,
                      p3: m === 'in' ? d : Math.max(span, d - span),
                      p4: d,
                      smooth: axis?.smooth ?? true
                    }
                    updateTransform({ [axisKey]: nextAxis })
                  }
                  onCommit()
                }}
              >
                {m === 'inOut' ? 'In/Out' : m.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        {axis && (
          <>
            <div className="param-row" style={{ gridTemplateColumns: '64px 1fr 48px' }}>
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblFrom}</span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.01}
                value={axis.from}
                onChange={(e) => updateTransform({ [axisKey]: { ...axis, from: Number(e.target.value) } })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={axis.from}
                min={-1}
                max={1}
                step={0.01}
                display={axis.from.toFixed(2)}
                language={language}
                onChange={(v) => updateTransform({ [axisKey]: { ...axis, from: v } })}
                onCommit={onCommit}
              />
            </div>
            <div className="inspector-subrow" style={{ marginBottom: 4 }}>
              <label className="inspector-check">
                <input
                  type="checkbox"
                  checked={axis.smooth}
                  onChange={(e) => {
                    updateTransform({ [axisKey]: { ...axis, smooth: e.target.checked } })
                    onCommit()
                  }}
                />
                <span>{ex.lblSmoothEase}</span>
              </label>
            </div>
            <CurveEditor
              height={76}
              handles={buildAxisHandles(axis, targetVal)}
              smooth={axis.smooth}
              baselineY={0.5}
              yLabels={['+1.00', '−1.00']}
              playheadNorm={clipPlayheadNorm}
              onChange={(id, nx, ny) => {
                const t = nx * clip.duration
                const val = normToAxis(ny)
                const mode = normalizeMoveMode(axis.mode)
                const next = { ...axis }
                const targetProp = axisKey === 'xMove' ? 'x' : 'y'
                const patch: Partial<ClipTransform> = {}
                if (id === 'p1') {
                  next.p1 = Math.min(t, next.p2)
                  if (mode === 'out') patch[targetProp] = val
                  else next.from = val
                } else if (id === 'p2') {
                  next.p2 = Math.max(next.p1, Math.min(t, next.p3))
                  patch[targetProp] = val
                } else if (id === 'p3') {
                  next.p3 = Math.max(next.p2, Math.min(t, next.p4))
                  patch[targetProp] = val
                } else if (id === 'p4') {
                  next.p4 = Math.max(next.p3, t)
                  if (mode === 'in') patch[targetProp] = val
                  else next.from = val
                }
                updateTransform({ ...patch, [axisKey]: next })
              }}
              onCommit={onCommit}
            />
          </>
        )}
      </div>
    )
  }

  // SpeedRamp 76pt curve handles (normalized against 0.25x .. 4.0x; exact integral source span)
  const ramp = clip.ramp
  const speedToNorm = (sp: number): number => Math.max(0, Math.min(1, (sp - 0.25) / 3.75))
  const normToSpeed = (ny: number): number => Math.round((0.25 + ny * 3.75) * 20) / 20
  const rampSpan = Math.max(0.1, clipSourceLength(clip))
  const rampHandles: CurveHandle[] = ramp
    ? [
        { id: 'inFrom', x: Math.min(1, Math.max(0, (ramp.inFrom - clip.sourceStart) / rampSpan)), y: speedToNorm(ramp.startSpeed) },
        { id: 'inTo', x: Math.min(1, Math.max(0, (ramp.inTo - clip.sourceStart) / rampSpan)), y: speedToNorm(clip.speed) },
        { id: 'outFrom', x: Math.min(1, Math.max(0, (ramp.outFrom - clip.sourceStart) / rampSpan)), y: speedToNorm(clip.speed) },
        { id: 'outTo', x: Math.min(1, Math.max(0, (ramp.outTo - clip.sourceStart) / rampSpan)), y: speedToNorm(ramp.endSpeed) }
      ]
    : []

  const hueSatModified = hueSat.on && Object.values(hueSat.shifts).some((s) => s.hue !== 0 || s.saturation !== 0 || s.lightness !== 0)
  const tfModified =
    Math.abs(tf.scale - 1) > 1e-3 ||
    Math.abs(tf.x) > 1e-3 ||
    Math.abs(tf.y) > 1e-3 ||
    Math.abs(tf.rotation ?? 0) > 1e-3 ||
    Math.abs((tf.scaleX ?? 1) - 1) > 1e-3 ||
    Math.abs((tf.scaleY ?? 1) - 1) > 1e-3 ||
    Boolean(tf.zoom || tf.xMove || tf.yMove)
  const flexCropModified =
    flexCrop.top > 1e-3 ||
    flexCrop.bottom > 1e-3 ||
    flexCrop.left > 1e-3 ||
    flexCrop.right > 1e-3 ||
    (flexCrop.cornerRadius ?? 0) > 1e-3 ||
    bgFill.mode !== 'none'
  const speedModified = Math.abs(clip.speed - 1) > 1e-3 || Boolean(ramp)
  const keyframeCountTotal = Object.values(clip.keyframes ?? {}).reduce(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  )

  const addFxItem = (kind: Wave2FxKind): void => {
    const def = FX_PRESET_MAP[kind]
    const nextItem: FxEffectItem = {
      id: makeUuid(),
      kind,
      enabled: true,
      intensity: def?.defaultIntensity ?? 0.5,
      ...(def?.defaultParams ? { params: { ...def.defaultParams } } : {})
    }
    onUpdateClipLive({ fxStack: [...fxStack, nextItem] })
    onCommit()
  }

  const updateFxItem = (id: string, patch: Partial<FxEffectItem>, commitNow = false): void => {
    const next = fxStack.map((item) => (item.id === id ? { ...item, ...patch } : item))
    onUpdateClipLive({ fxStack: next })
    if (commitNow) onCommit()
  }

  const moveFxItem = (idx: number, dir: -1 | 1): void => {
    const targetIdx = idx + dir
    if (targetIdx < 0 || targetIdx >= fxStack.length) return
    const next = [...fxStack]
    const [picked] = next.splice(idx, 1)
    next.splice(targetIdx, 0, picked)
    onUpdateClipLive({ fxStack: next })
    onCommit()
  }

  const removeFxItem = (id: string): void => {
    const next = fxStack.filter((item) => item.id !== id)
    onUpdateClipLive({ fxStack: next.length > 0 ? next : undefined })
    onCommit()
  }

  const updateFlexCrop = (patch: Partial<ClipFlexCrop>): void => {
    const top = Math.max(0, Math.min(0.49, patch.top ?? flexCrop.top))
    const bottom = Math.max(0, Math.min(0.49, patch.bottom ?? flexCrop.bottom))
    const left = Math.max(0, Math.min(0.49, patch.left ?? flexCrop.left))
    const right = Math.max(0, Math.min(0.49, patch.right ?? flexCrop.right))
    const cornerRadius = Math.max(0, Math.min(0.5, patch.cornerRadius ?? flexCrop.cornerRadius ?? 0))
    if (top < 1e-4 && bottom < 1e-4 && left < 1e-4 && right < 1e-4 && cornerRadius < 1e-4) {
      onUpdateClipLive({ flexCrop: undefined })
      return
    }
    const merged: ClipFlexCrop = {
      top,
      bottom,
      left,
      right,
      ...(cornerRadius >= 1e-4 ? { cornerRadius } : {})
    }
    onUpdateClipLive({ flexCrop: merged })
  }

  const updateBgFill = (patch: Partial<ClipBackgroundFill>, commitNow = false): void => {
    const merged: ClipBackgroundFill = { ...bgFill, ...patch }
    if (merged.mode === 'none') {
      onUpdateClipLive({ backgroundFill: undefined })
    } else if (merged.mode === 'blur') {
      onUpdateClipLive({
        backgroundFill: {
          mode: 'blur',
          blurRadius: merged.blurRadius ?? 24,
          dim: merged.dim ?? 0.35
        }
      })
    } else {
      onUpdateClipLive({
        backgroundFill: {
          mode: 'solid',
          color: merged.color ?? { r: 0.06, g: 0.07, b: 0.1, a: 1 }
        }
      })
    }
    if (commitNow) onCommit()
  }

  return (
    <>
      {isVisual && (
        <>
          {/* Look & .cube 3D LUT */}
          <CollapsibleSection
            id="look"
            title={ex.secLookLut}
            language={language}
            modified={Boolean(grade.look)}
            onCopySection={() => copySection('look', { look: grade.look, lookIntensity: grade.lookIntensity }, ex.secLookLut)}
            onPasteSection={() => {
              if (!effectSectionClipboard.look) return
              onUpdateGrade({ ...effectSectionClipboard.look })
              onCommit()
              onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secLookLut}` : `Pasted ${ex.secLookLut}`)
            }}
            canPasteSection={Boolean(effectSectionClipboard.look)}
            onResetSection={() => {
              onUpdateGrade({ look: undefined, lookIntensity: 1 })
              onCommit()
            }}
            headerRight={
              <div style={{ display: 'flex', gap: 3 }}>
                {grade.look && (
                  <button
                    type="button"
                    className="tool-btn"
                    style={{ height: 18, fontSize: 10, padding: '0 6px', color: '#ff6b5b' }}
                    onClick={() => {
                      onUpdateGrade({ look: undefined })
                      onCommit()
                    }}
                    title="Clear active Look / .cube LUT"
                  >
                    ×
                  </button>
                )}
                <button type="button" className="tool-btn" style={{ height: 18, fontSize: 10, padding: '0 6px' }} onClick={() => void handlePickCube()}>
                  +.cube
                </button>
                {onOpenGallery && (
                  <button
                    type="button"
                    className="tool-btn"
                    style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                    onClick={() => onOpenGallery('looks')}
                    title={zh ? '在可视化画廊预览全部 14 套胶片 Look' : 'Browse all 14 Film Looks in Gallery'}
                  >
                    {zh ? '画廊' : 'Gallery'}
                  </button>
                )}
              </div>
            }
          >
            <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblLook}</span>
              <select
                className="search-box"
                style={{ margin: 0, height: 24, fontSize: 11 }}
                value={isCustomCube ? '__cube__' : (grade.look ?? '')}
                onChange={(e) => {
                  const val = e.target.value
                  if (val === '__cube__') return
                  onUpdateGrade({ look: val || undefined })
                  onCommit()
                }}
              >
                <option value="">{ex.lblNoneRec709}</option>
                {BUILTIN_LOOKS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
                {isLegacyFaded && <option value="Faded">Faded (Legacy)</option>}
                {isCustomCube && (
                  <option value="__cube__">
                    LUT: {grade.look?.split(/[\\/]/).pop()}
                  </option>
                )}
              </select>
            </div>
            {grade.look && (
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>{ex.lblIntensity}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={grade.lookIntensity}
                  onChange={(e) => onUpdateGrade({ lookIntensity: Number(e.target.value) })}
                  onMouseUp={onCommit}
                />
                <ParamValueInput
                  value={Math.round(grade.lookIntensity * 100)}
                  min={0}
                  max={100}
                  step={1}
                  display={`${Math.round(grade.lookIntensity * 100)}%`}
                  language={language}
                  onChange={(v) => onUpdateGrade({ lookIntensity: v / 100 })}
                  onCommit={onCommit}
                />
              </div>
            )}
          </CollapsibleSection>

          {/* Levels + 3-in-1 Live Video Scopes */}
          <CollapsibleSection
            id="levels"
            title={ex.secScopesLevels}
            language={language}
            modified={levels.on}
            onCopySection={() => copySection('levels', levels, ex.secScopesLevels)}
            onPasteSection={() => {
              if (!effectSectionClipboard.levels) return
              onUpdateClipLive({ levels: { ...effectSectionClipboard.levels } })
              onCommit()
              onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secScopesLevels}` : `Pasted ${ex.secScopesLevels}`)
            }}
            canPasteSection={Boolean(effectSectionClipboard.levels)}
            onResetSection={() => {
              onUpdateClipLive({ levels: { on: false, black: 0, white: 255, midtones: 1.0, midtonesGamma: true } })
              onCommit()
            }}
            headerRight={
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <div className="scope-mode-tabs">
                  {(
                    [
                      ['histogram', ex.tabHist],
                      ['waveform', ex.tabWave],
                      ['parade', ex.tabParade]
                    ] as const
                  ).map(([modeId, label]) => (
                    <button
                      key={modeId}
                      type="button"
                      className={`scope-tab-btn ${scopeMode === modeId ? 'active' : ''}`}
                      onClick={() => onScopeModeChange(modeId)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={levels.on}
                    onChange={(e) => {
                      updateLevels({ on: e.target.checked })
                      onCommit()
                    }}
                  />
                  Lv
                </label>
              </div>
            }
          >
            <VideoScopesPanel
              scopeMode={scopeMode}
              levelsOn={levels.on}
              levelsBlack={levels.black}
              levelsMidtones={levels.midtones}
              levelsWhite={levels.white}
              onDragLevels={(patch) => updateLevels({ on: true, ...patch })}
              onCommitLevels={onCommit}
            />
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblBlack}</span>
              <input
                type="range"
                min={0}
                max={240}
                step={1}
                value={levels.black}
                onChange={(e) => updateLevels({ on: true, black: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Math.round(levels.black)}
                min={0}
                max={240}
                step={1}
                display={`${Math.round(levels.black)}`}
                language={language}
                onChange={(v) => updateLevels({ on: true, black: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{tr.midtones}</span>
              <input
                type="range"
                min={0.1}
                max={4.0}
                step={0.02}
                value={levels.midtones}
                onChange={(e) => updateLevels({ on: true, midtones: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={levels.midtones}
                min={0.1}
                max={4.0}
                step={0.02}
                display={levels.midtones.toFixed(2)}
                language={language}
                onChange={(v) => updateLevels({ on: true, midtones: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblWhite}</span>
              <input
                type="range"
                min={15}
                max={255}
                step={1}
                value={levels.white}
                onChange={(e) => updateLevels({ on: true, white: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Math.round(levels.white)}
                min={15}
                max={255}
                step={1}
                display={`${Math.round(levels.white)}`}
                language={language}
                onChange={(v) => updateLevels({ on: true, white: v })}
                onCommit={onCommit}
              />
            </div>
          </CollapsibleSection>

          {/* 7-Range Hue / Saturation */}
          <CollapsibleSection
            id="huesat"
            title={ex.secHueSat}
            language={language}
            modified={hueSatModified}
            defaultOpen={false}
            onCopySection={() => copySection('hueSaturation', hueSat, ex.secHueSat)}
            onPasteSection={() => {
              if (!effectSectionClipboard.hueSaturation) return
              onUpdateClipLive({ hueSaturation: JSON.parse(JSON.stringify(effectSectionClipboard.hueSaturation)) })
              onCommit()
              onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secHueSat}` : `Pasted ${ex.secHueSat}`)
            }}
            canPasteSection={Boolean(effectSectionClipboard.hueSaturation)}
            onResetSection={() => {
              onUpdateClipLive({ hueSaturation: { on: false, shifts: {} } })
              onCommit()
            }}
            headerRight={
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={hueSat.on}
                  onChange={(e) => {
                    onUpdateClipLive({ hueSaturation: { ...hueSat, on: e.target.checked } })
                    onCommit()
                  }}
                />
                {ex.lblOn}
              </label>
            }
          >
            <div style={{ display: 'flex', gap: 3, marginBottom: 6 }}>
              {HUE_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`tool-btn ${hueRange === r.id ? 'active' : ''}`}
                  style={{ flex: 1, height: 20, fontSize: 10, padding: 0 }}
                  onClick={() => setHueRange(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblHue}</span>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={activeShift.hue}
                onChange={(e) => updateHueShift({ hue: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Math.round(activeShift.hue)}
                min={-180}
                max={180}
                step={1}
                display={`${Math.round(activeShift.hue)}°`}
                language={language}
                onChange={(v) => updateHueShift({ hue: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblSat}</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={activeShift.saturation}
                onChange={(e) => updateHueShift({ saturation: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Math.round(activeShift.saturation)}
                min={-100}
                max={100}
                step={1}
                display={`${Math.round(activeShift.saturation)}`}
                language={language}
                onChange={(v) => updateHueShift({ saturation: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblLight}</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={activeShift.lightness}
                onChange={(e) => updateHueShift({ lightness: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Math.round(activeShift.lightness)}
                min={-100}
                max={100}
                step={1}
                display={`${Math.round(activeShift.lightness)}`}
                language={language}
                onChange={(v) => updateHueShift({ lightness: v })}
                onCommit={onCommit}
              />
            </div>
          </CollapsibleSection>

          {/* Green / Blue Screen Chroma Key */}
          <CollapsibleSection
            id="chroma"
            title={ex.secChromaKey}
            language={language}
            modified={chroma.on}
            defaultOpen={false}
            onCopySection={() => copySection('greenScreen', chroma, ex.secChromaKey)}
            onPasteSection={() => {
              if (!effectSectionClipboard.greenScreen) return
              onUpdateClipLive({ greenScreen: { ...effectSectionClipboard.greenScreen } })
              onCommit()
              onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secChromaKey}` : `Pasted ${ex.secChromaKey}`)
            }}
            canPasteSection={Boolean(effectSectionClipboard.greenScreen)}
            onResetSection={() => {
              onUpdateClipLive({ greenScreen: { on: false, blue: false, threshold: 40, feather: 10 } })
              onCommit()
            }}
            headerRight={
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={chroma.on}
                  onChange={(e) => {
                    updateChroma({ on: e.target.checked })
                    onCommit()
                  }}
                />
                {ex.lblOn}
              </label>
            }
          >
            {chroma.on && (
              <>
                <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
                  <button
                    type="button"
                    className={`tool-btn ${!chroma.blue ? 'active' : ''}`}
                    style={{ flex: 1, height: 22, fontSize: 11 }}
                    onClick={() => {
                      updateChroma({ blue: false })
                      onCommit()
                    }}
                  >
                    {ex.lblGreenScreen}
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${chroma.blue ? 'active' : ''}`}
                    style={{ flex: 1, height: 22, fontSize: 11 }}
                    onClick={() => {
                      updateChroma({ blue: true })
                      onCommit()
                    }}
                  >
                    {ex.lblBlueScreen}
                  </button>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblThreshold}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={chroma.threshold}
                    onChange={(e) => updateChroma({ threshold: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={Math.round(chroma.threshold)}
                    min={0}
                    max={100}
                    step={1}
                    display={`${Math.round(chroma.threshold)}`}
                    language={language}
                    onChange={(v) => updateChroma({ threshold: v })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblFeather}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={chroma.feather}
                    onChange={(e) => updateChroma({ feather: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={Math.round(chroma.feather)}
                    min={0}
                    max={100}
                    step={1}
                    display={`${Math.round(chroma.feather)}`}
                    language={language}
                    onChange={(v) => updateChroma({ feather: v })}
                    onCommit={onCommit}
                  />
                </div>
              </>
            )}
          </CollapsibleSection>

          {/* Rounded Feather Mask (with Rotation + Keep Outside Invert) */}
          <CollapsibleSection
            id="mask"
            title={ex.secMask}
            language={language}
            modified={mask.on}
            defaultOpen={false}
            onCopySection={() => copySection('mask', mask, ex.secMask)}
            onPasteSection={() => {
              if (!effectSectionClipboard.mask) return
              onUpdateClipLive({ mask: { ...effectSectionClipboard.mask } })
              onCommit()
              onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secMask}` : `Pasted ${ex.secMask}`)
            }}
            canPasteSection={Boolean(effectSectionClipboard.mask)}
            onResetSection={() => {
              onUpdateClipLive({
                mask: {
                  on: false,
                  x: 0.5,
                  y: 0.5,
                  width: 0.65,
                  height: 0.65,
                  feather: 12,
                  corners: 16,
                  shadow: 20,
                  rotation: 0,
                  keepOutside: false
                }
              })
              onCommit()
            }}
            headerRight={
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={mask.on}
                  onChange={(e) => {
                    updateMask({ on: e.target.checked })
                    onCommit()
                  }}
                />
                {ex.lblOn}
              </label>
            }
          >
            {mask.on && (
              <>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblWidth}</span>
                  <input type="range" min={0.05} max={1.5} step={0.01} value={mask.width} onChange={(e) => updateMask({ width: Number(e.target.value) })} onMouseUp={onCommit} />
                  <ParamValueInput
                    value={Math.round(mask.width * 100)}
                    min={5}
                    max={150}
                    step={1}
                    display={`${Math.round(mask.width * 100)}%`}
                    language={language}
                    onChange={(v) => updateMask({ width: v / 100 })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblHeight}</span>
                  <input type="range" min={0.05} max={1.5} step={0.01} value={mask.height} onChange={(e) => updateMask({ height: Number(e.target.value) })} onMouseUp={onCommit} />
                  <ParamValueInput
                    value={Math.round(mask.height * 100)}
                    min={5}
                    max={150}
                    step={1}
                    display={`${Math.round(mask.height * 100)}%`}
                    language={language}
                    onChange={(v) => updateMask({ height: v / 100 })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblCorners}</span>
                  <input type="range" min={0} max={100} step={1} value={mask.corners} onChange={(e) => updateMask({ corners: Number(e.target.value) })} onMouseUp={onCommit} />
                  <ParamValueInput
                    value={Math.round(mask.corners)}
                    min={0}
                    max={100}
                    step={1}
                    display={`${Math.round(mask.corners)}%`}
                    language={language}
                    onChange={(v) => updateMask({ corners: v })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblFeather}</span>
                  <input type="range" min={0} max={150} step={1} value={mask.feather} onChange={(e) => updateMask({ feather: Number(e.target.value) })} onMouseUp={onCommit} />
                  <ParamValueInput
                    value={Math.round(mask.feather)}
                    min={0}
                    max={150}
                    step={1}
                    display={`${Math.round(mask.feather)}`}
                    language={language}
                    onChange={(v) => updateMask({ feather: v })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{wb.lblRotation}</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    value={mask.rotation ?? 0}
                    onChange={(e) => updateMask({ rotation: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={Math.round(mask.rotation ?? 0)}
                    min={-180}
                    max={180}
                    step={1}
                    display={`${Math.round(mask.rotation ?? 0)}°`}
                    language={language}
                    onChange={(v) => updateMask({ rotation: v })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblShadow}</span>
                  <input type="range" min={0} max={100} step={1} value={mask.shadow} onChange={(e) => updateMask({ shadow: Number(e.target.value) })} onMouseUp={onCommit} />
                  <ParamValueInput
                    value={Math.round(mask.shadow)}
                    min={0}
                    max={100}
                    step={1}
                    display={`${Math.round(mask.shadow)}`}
                    language={language}
                    onChange={(v) => updateMask({ shadow: v })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="inspector-subrow" style={{ marginTop: 4 }}>
                  <label className="inspector-check">
                    <input
                      type="checkbox"
                      checked={Boolean(mask.keepOutside)}
                      onChange={(e) => {
                        updateMask({ keepOutside: e.target.checked })
                        onCommit()
                      }}
                    />
                    <span>{wb.lblInvertMask}</span>
                  </label>
                </div>
              </>
            )}
          </CollapsibleSection>

          {/* Standalone Drop Shadow (shared contract Clip.dropShadow) */}
          <CollapsibleSection
            id="dropShadow"
            title={wb.secDropShadow}
            language={language}
            modified={dropShadow.on}
            defaultOpen={false}
            onCopySection={() => copySection('dropShadow', dropShadow, wb.secDropShadow)}
            onPasteSection={() => {
              if (!effectSectionClipboard.dropShadow) return
              onUpdateClipLive({ dropShadow: JSON.parse(JSON.stringify(effectSectionClipboard.dropShadow)) })
              onCommit()
              onToast?.(language === 'zh-CN' ? `已粘贴 ${wb.secDropShadow}` : `Pasted ${wb.secDropShadow}`)
            }}
            canPasteSection={Boolean(effectSectionClipboard.dropShadow)}
            onResetSection={() => {
              onUpdateClipLive({
                dropShadow: { on: false, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.65, blur: 20, offsetX: 0, offsetY: 8 }
              })
              onCommit()
            }}
            headerRight={
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={dropShadow.on}
                  onChange={(e) => {
                    updateDropShadow({ on: e.target.checked })
                    onCommit()
                  }}
                />
                {ex.lblOn}
              </label>
            }
          >
            {dropShadow.on && (
              <>
                <div className="param-row" style={{ gridTemplateColumns: '64px 1fr 48px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblColor}</span>
                  <input
                    type="color"
                    className="color-input-swatch"
                    value={rgbaToHex(dropShadow.color)}
                    onChange={(e) => {
                      updateDropShadow({ color: hexToRgba(e.target.value, 1) })
                      onCommit()
                    }}
                  />
                  <span className="param-val mono">{rgbaToHex(dropShadow.color)}</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblOpacity}</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={dropShadow.opacity}
                    onChange={(e) => updateDropShadow({ opacity: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={Math.round(dropShadow.opacity * 100)}
                    min={0}
                    max={100}
                    step={1}
                    display={`${Math.round(dropShadow.opacity * 100)}%`}
                    language={language}
                    onChange={(v) => updateDropShadow({ opacity: v / 100 })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblBlur}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={dropShadow.blur}
                    onChange={(e) => updateDropShadow({ blur: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={Math.round(dropShadow.blur)}
                    min={0}
                    max={100}
                    step={1}
                    display={`${Math.round(dropShadow.blur)}`}
                    language={language}
                    onChange={(v) => updateDropShadow({ blur: v })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{wb.lblOffsetX}</span>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={dropShadow.offsetX ?? 0}
                    onChange={(e) => updateDropShadow({ offsetX: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={Math.round(dropShadow.offsetX ?? 0)}
                    min={-100}
                    max={100}
                    step={1}
                    display={`${Math.round(dropShadow.offsetX ?? 0)}`}
                    language={language}
                    onChange={(v) => updateDropShadow({ offsetX: v })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{wb.lblOffsetY}</span>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={dropShadow.offsetY ?? 8}
                    onChange={(e) => updateDropShadow({ offsetY: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={Math.round(dropShadow.offsetY ?? 8)}
                    min={-100}
                    max={100}
                    step={1}
                    display={`${Math.round(dropShadow.offsetY ?? 8)}`}
                    language={language}
                    onChange={(v) => updateDropShadow({ offsetY: v })}
                    onCommit={onCommit}
                  />
                </div>
              </>
            )}
          </CollapsibleSection>

          {/* Transform + 76pt Zoom Curve + X/Y AxisMove Curves */}
          <CollapsibleSection
            id="transform"
            title={ex.secTransformZoom}
            language={language}
            modified={tfModified}
            onCopySection={() => copySection('transform', tf, ex.secTransformZoom)}
            onPasteSection={() => {
              if (!effectSectionClipboard.transform) return
              onUpdateClipLive({ transform: clampTransformOffsets(JSON.parse(JSON.stringify(effectSectionClipboard.transform)), hasFreeCropFreedom) })
              onCommit()
              onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secTransformZoom}` : `Pasted ${ex.secTransformZoom}`)
            }}
            canPasteSection={Boolean(effectSectionClipboard.transform)}
            onResetSection={() => {
              onUpdateClipLive({ transform: { scale: 1, x: 0, y: 0 } })
              onCommit()
            }}
          >
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblScale}</span>
              <input type="range" min={0.1} max={4} step={0.02} value={tf.scale} onChange={(e) => updateTransform({ scale: Number(e.target.value) })} onMouseUp={onCommit} />
              <ParamValueInput
                value={tf.scale}
                min={0.1}
                max={4}
                step={0.02}
                display={`${tf.scale.toFixed(2)}×`}
                language={language}
                onChange={(v) => updateTransform({ scale: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosX}</span>
              <input type="range" min={-1} max={1} step={0.01} value={tf.x} onChange={(e) => updateTransform({ x: Number(e.target.value) })} onMouseUp={onCommit} />
              <ParamValueInput
                value={tf.x}
                min={-1}
                max={1}
                step={0.01}
                display={tf.x.toFixed(2)}
                language={language}
                onChange={(v) => updateTransform({ x: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosY}</span>
              <input type="range" min={-1} max={1} step={0.01} value={tf.y} onChange={(e) => updateTransform({ y: Number(e.target.value) })} onMouseUp={onCommit} />
              <ParamValueInput
                value={tf.y}
                min={-1}
                max={1}
                step={0.01}
                display={tf.y.toFixed(2)}
                language={language}
                onChange={(v) => updateTransform({ y: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{zh ? '旋转角度' : 'Rotation'}</span>
              <input
                type="range"
                min={-360}
                max={360}
                step={1}
                value={tf.rotation ?? 0}
                onChange={(e) => updateTransform({ rotation: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Math.round(tf.rotation ?? 0)}
                min={-360}
                max={360}
                step={1}
                display={`${Math.round(tf.rotation ?? 0)}°`}
                language={language}
                onChange={(v) => updateTransform({ rotation: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{zh ? '水平缩放' : 'Scale X'}</span>
              <input
                type="range"
                min={0.1}
                max={4}
                step={0.02}
                value={tf.scaleX ?? 1}
                onChange={(e) => updateTransform({ scaleX: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={tf.scaleX ?? 1}
                min={0.1}
                max={4}
                step={0.02}
                display={`${(tf.scaleX ?? 1).toFixed(2)}×`}
                language={language}
                onChange={(v) => updateTransform({ scaleX: v })}
                onCommit={onCommit}
              />
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{zh ? '垂直缩放' : 'Scale Y'}</span>
              <input
                type="range"
                min={0.1}
                max={4}
                step={0.02}
                value={tf.scaleY ?? 1}
                onChange={(e) => updateTransform({ scaleY: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={tf.scaleY ?? 1}
                min={0.1}
                max={4}
                step={0.02}
                display={`${(tf.scaleY ?? 1).toFixed(2)}×`}
                language={language}
                onChange={(v) => updateTransform({ scaleY: v })}
                onCommit={onCommit}
              />
            </div>
            <div style={{ display: 'flex', gap: 3, margin: '6px 0' }}>
              {(['off', 'in', 'inOut', 'out'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`tool-btn ${(zoom ? normalizeMoveMode(zoom.mode) : 'off') === m ? 'active' : ''}`}
                  style={{ flex: 1, height: 20, fontSize: 10, padding: 0 }}
                  onClick={() => {
                    if (m === 'off') {
                      updateTransform({ zoom: undefined })
                    } else {
                      const d = Math.max(0.2, clip.duration)
                      const span = Math.min(d * 0.3, 1.5)
                      updateTransform({
                        scale: tf.scale <= 1.01 ? 1.35 : tf.scale,
                        zoom: {
                          mode: m,
                          from: 1.0,
                          p1: 0,
                          p2: m === 'out' ? 0 : span,
                          p3: m === 'in' ? d : Math.max(span, d - span),
                          p4: d,
                          smooth: true
                        }
                      })
                    }
                    onCommit()
                  }}
                >
                  {m === 'inOut' ? 'In/Out' : m.toUpperCase()}
                </button>
              ))}
            </div>
            {zoom && (
              <>
                <div className="param-row" style={{ gridTemplateColumns: '64px 1fr 48px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblFrom}</span>
                  <input
                    type="range"
                    min={0.5}
                    max={2.5}
                    step={0.02}
                    value={zoom.from ?? 1.0}
                    onChange={(e) => updateTransform({ zoom: { ...zoom, from: Number(e.target.value) } })}
                    onMouseUp={onCommit}
                  />
                  <ParamValueInput
                    value={zoom.from ?? 1.0}
                    min={0.5}
                    max={2.5}
                    step={0.02}
                    display={`${(zoom.from ?? 1.0).toFixed(2)}×`}
                    language={language}
                    onChange={(v) => updateTransform({ zoom: { ...zoom, from: v } })}
                    onCommit={onCommit}
                  />
                </div>
                <div className="inspector-subrow" style={{ marginBottom: 4 }}>
                  <label className="inspector-check">
                    <input
                      type="checkbox"
                      checked={zoom.smooth}
                      onChange={(e) => {
                        updateTransform({ zoom: { ...zoom, smooth: e.target.checked } })
                        onCommit()
                      }}
                    />
                    <span>{ex.lblSmoothEase}</span>
                  </label>
                </div>
                <CurveEditor
                  height={76}
                  handles={zoomHandles}
                  smooth={zoom.smooth}
                  baselineY={zoomToNorm(1.0)}
                  yLabels={['4.0×', '0.5×']}
                  playheadNorm={clipPlayheadNorm}
                  onChange={(id, nx, ny) => {
                    const t = nx * clip.duration
                    const scVal = normToZoom(ny)
                    const mode = normalizeMoveMode(zoom.mode)
                    const next = { ...zoom }
                    let nextScale: number | undefined
                    if (id === 'p1') {
                      next.p1 = Math.min(t, next.p2)
                      if (mode === 'out') nextScale = scVal
                      else next.from = Math.max(0.5, Math.min(2.5, scVal))
                    } else if (id === 'p2') {
                      next.p2 = Math.max(next.p1, Math.min(t, next.p3))
                      nextScale = scVal
                    } else if (id === 'p3') {
                      next.p3 = Math.max(next.p2, Math.min(t, next.p4))
                      nextScale = scVal
                    } else if (id === 'p4') {
                      next.p4 = Math.max(next.p3, t)
                      if (mode === 'in') nextScale = scVal
                      else next.from = Math.max(0.5, Math.min(2.5, scVal))
                    }
                    updateTransform(nextScale !== undefined ? { scale: nextScale, zoom: next } : { zoom: next })
                  }}
                  onCommit={onCommit}
                />
              </>
            )}

            {/* X / Y AxisMove Motion Curves */}
            <div className="axis-move-section">
              <div className="axis-move-title">{wb.secAxisMove}</div>
              {renderAxisGraph('xMove', wb.lblAxisX, tf.x)}
              {renderAxisGraph('yMove', wb.lblAxisY, tf.y)}
            </div>
          </CollapsibleSection>

          {/* Wave 2: WGSL FX Stack (18 Clean-Room Shaders) */}
          <CollapsibleSection
            id="fx-stack"
            title={zh ? `WGSL 特效栈 (${fxStack.length})` : `WGSL FX Stack (${fxStack.length})`}
            language={language}
            modified={fxStack.some((f) => f.enabled !== false)}
            defaultOpen={fxStack.length > 0}
            onResetSection={() => {
              onUpdateClipLive({ fxStack: undefined })
              onCommit()
            }}
            headerRight={
              onOpenGallery ? (
                <button
                  type="button"
                  className="tool-btn"
                  style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                  onClick={() => onOpenGallery('fx')}
                >
                  {zh ? '画廊 18' : 'Gallery 18'}
                </button>
              ) : undefined
            }
          >
            <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
              <select
                className="search-box"
                style={{ margin: 0, height: 22, fontSize: 10.5, flex: 1, padding: '0 5px' }}
                value={fxToAdd}
                onChange={(e) => setFxToAdd(e.target.value as Wave2FxKind)}
              >
                {FX_PRESETS.map((fx) => (
                  <option key={fx.id} value={fx.id}>
                    {zh ? `${fx.nameZh} (${fx.id})` : fx.nameEn}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="tool-btn active"
                style={{ height: 22, fontSize: 10.5, padding: '0 8px' }}
                onClick={() => addFxItem(fxToAdd)}
              >
                + {zh ? '添加' : 'Add'}
              </button>
            </div>
            {fxStack.length === 0 ? (
              <div style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                {zh ? '未添加特效，可从上方选择或打开可视化画廊预览。' : 'No active FX. Pick above or open the Visual Gallery.'}
              </div>
            ) : (
              <div className="fx-stack-list" data-testid="fx-stack-list">
                {fxStack.map((item, idx) => {
                  const meta = FX_PRESET_MAP[item.kind]
                  const enabled = item.enabled !== false
                  const intensity = item.intensity ?? meta?.defaultIntensity ?? 0.5
                  return (
                    <div key={item.id} className={`fx-stack-row${enabled ? '' : ' muted'}`}>
                      <div className="fx-stack-row-head">
                        <label className="inspector-check" style={{ gap: 5, flex: 1 }}>
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(e) => updateFxItem(item.id, { enabled: e.target.checked }, true)}
                          />
                          <span style={{ fontWeight: 500, fontSize: 11 }}>
                            {meta ? (zh ? meta.nameZh : meta.nameEn) : item.kind}
                          </span>
                        </label>
                        <div style={{ display: 'flex', gap: 2 }}>
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ height: 17, fontSize: 9.5, padding: '0 4px' }}
                            disabled={idx === 0}
                            onClick={() => moveFxItem(idx, -1)}
                            title={zh ? '上移' : 'Move up'}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ height: 17, fontSize: 9.5, padding: '0 4px' }}
                            disabled={idx === fxStack.length - 1}
                            onClick={() => moveFxItem(idx, 1)}
                            title={zh ? '下移' : 'Move down'}
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            className="tool-btn"
                            style={{ height: 17, fontSize: 10, padding: '0 4px', color: '#ff6b5b' }}
                            onClick={() => removeFxItem(item.id)}
                            title={zh ? '移除特效' : 'Remove FX'}
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      <div className="param-row" style={{ marginTop: 2 }}>
                        <span style={{ color: 'var(--text-dim)', fontSize: 10 }}>{zh ? '强度' : 'Intensity'}</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.02}
                          value={intensity}
                          onChange={(e) => updateFxItem(item.id, { intensity: Number(e.target.value) })}
                          onMouseUp={onCommit}
                        />
                        <span className="param-val mono">{Math.round(intensity * 100)}%</span>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </CollapsibleSection>

          {/* Wave 2: FlexCrop, Background Fill, Named Layouts & Reframe/Track */}
          <CollapsibleSection
            id="flex-crop-fill"
            title={zh ? '四边裁切 · 背景填充 · 智能构图' : 'FlexCrop · Fill · Reframe'}
            language={language}
            modified={flexCropModified}
            defaultOpen={false}
            onResetSection={() => {
              onUpdateClipLive({ flexCrop: undefined, backgroundFill: undefined })
              onCommit()
            }}
          >
            {(
              [
                ['top', zh ? '上裁切' : 'Top'],
                ['bottom', zh ? '下裁切' : 'Bottom'],
                ['left', zh ? '左裁切' : 'Left'],
                ['right', zh ? '右裁切' : 'Right']
              ] as const
            ).map(([edge, label]) => (
              <div key={edge} className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>{label}</span>
                <input
                  type="range"
                  min={0}
                  max={0.49}
                  step={0.01}
                  value={flexCrop[edge]}
                  onChange={(e) => updateFlexCrop({ [edge]: Number(e.target.value) })}
                  onMouseUp={onCommit}
                />
                <span className="param-val mono">{Math.round(flexCrop[edge] * 100)}%</span>
              </div>
            ))}
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{zh ? '圆角半径' : 'Corner R'}</span>
              <input
                type="range"
                min={0}
                max={0.5}
                step={0.01}
                value={Math.max(0, Math.min(0.5, flexCrop.cornerRadius ?? 0))}
                onChange={(e) => updateFlexCrop({ cornerRadius: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{Math.round(Math.max(0, Math.min(0.5, flexCrop.cornerRadius ?? 0)) * 100)}%</span>
            </div>

            <div className="param-row" style={{ gridTemplateColumns: '64px 1fr', marginTop: 6 }}>
              <span style={{ color: 'var(--text-dim)' }}>{zh ? '背景填充' : 'BG Fill'}</span>
              <select
                className="search-box"
                style={{ margin: 0, height: 22, fontSize: 10.5, padding: '0 5px' }}
                value={bgFill.mode}
                onChange={(e) =>
                  updateBgFill({ mode: e.target.value as ClipBackgroundFill['mode'] }, true)
                }
              >
                <option value="none">{zh ? '无填充 (黑边)' : 'None (Black)'}</option>
                <option value="blur">{zh ? '高斯模糊背景' : 'Gaussian Blur Fill'}</option>
                <option value="solid">{zh ? '纯色背景' : 'Solid Color Fill'}</option>
              </select>
            </div>
            {bgFill.mode === 'blur' && (
              <>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{zh ? '模糊半径' : 'Blur R'}</span>
                  <input
                    type="range"
                    min={2}
                    max={64}
                    step={1}
                    value={bgFill.blurRadius ?? 24}
                    onChange={(e) => updateBgFill({ blurRadius: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <span className="param-val mono">{Math.round(bgFill.blurRadius ?? 24)}px</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{zh ? '压暗程度' : 'Dim'}</span>
                  <input
                    type="range"
                    min={0}
                    max={0.9}
                    step={0.02}
                    value={bgFill.dim ?? 0.35}
                    onChange={(e) => updateBgFill({ dim: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <span className="param-val mono">{Math.round((bgFill.dim ?? 0.35) * 100)}%</span>
                </div>
              </>
            )}
            {bgFill.mode === 'solid' && (
              <div className="param-row" style={{ gridTemplateColumns: '64px 32px 1fr' }}>
                <span style={{ color: 'var(--text-dim)' }}>{zh ? '填充色' : 'Fill Color'}</span>
                <input
                  type="color"
                  className="color-picker-input"
                  value={rgbaToHex(bgFill.color ?? { r: 0.06, g: 0.07, b: 0.1, a: 1 })}
                  onChange={(e) => updateBgFill({ color: hexToRgba(e.target.value, 1) })}
                  onBlur={onCommit}
                />
                <span className="param-val mono">
                  {rgbaToHex(bgFill.color ?? { r: 0.06, g: 0.07, b: 0.1, a: 1 }).toUpperCase()}
                </span>
              </div>
            )}

            <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
              <select
                className="search-box"
                style={{ margin: 0, height: 22, fontSize: 10.5, flex: 1, padding: '0 4px' }}
                value={layoutToApply}
                onChange={(e) => setLayoutToApply(e.target.value as NamedLayoutId)}
              >
                {NAMED_LAYOUT_PRESETS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {zh ? l.nameZh : l.nameEn}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="tool-btn"
                style={{ height: 22, fontSize: 10, padding: '0 6px' }}
                onClick={() => onApplyNamedLayout?.(layoutToApply)}
              >
                {zh ? '套用布局' : 'Layout'}
              </button>
            </div>
            <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
              {onRunAutoReframe && (
                <button
                  type="button"
                  className="tool-btn"
                  style={{ flex: 1, height: 22, fontSize: 10, justifyContent: 'center' }}
                  onClick={onRunAutoReframe}
                >
                  {zh ? '自动竖屏构图' : 'Auto-Reframe'}
                </button>
              )}
              {onRunObjectTrack && (
                <button
                  type="button"
                  className="tool-btn"
                  style={{ flex: 1, height: 22, fontSize: 10, justifyContent: 'center' }}
                  onClick={onRunObjectTrack}
                >
                  {zh ? 'NCC 目标追踪' : 'Track Object'}
                </button>
              )}
            </div>
          </CollapsibleSection>
        </>
      )}

      {/* Wave 2: Universal Cubic Bezier Keyframe Curve Editor (9 properties) */}
      <CollapsibleSection
        id="keyframes"
        title={zh ? `贝塞尔关键帧 (${keyframeCountTotal})` : `Bezier Keyframes (${keyframeCountTotal})`}
        language={language}
        modified={keyframeCountTotal > 0}
        defaultOpen={keyframeCountTotal > 0}
        onResetSection={() => {
          onUpdateClipLive({ keyframes: undefined })
          onCommit()
        }}
      >
        <KeyframeEditor
          clip={clip}
          language={language}
          playheadSec={playheadSec}
          onUpdateKeyframesLive={(next) => onUpdateClipLive({ keyframes: next })}
          onCommit={onCommit}
        />
      </CollapsibleSection>

      {/* Speed (10% - 5000% log slider) & 76pt SpeedRamp Curve + WSOLA Pitch Preservation */}
      {(clip.kind === 'video' || clip.kind === 'audio') && (
        <CollapsibleSection
          id="speed"
          title={ex.secSpeedRamp}
          language={language}
          modified={speedModified}
          onCopySection={() =>
            copySection('speed', { speed: clip.speed, ramp: clip.ramp, preservePitch: clip.preservePitch }, ex.secSpeedRamp)
          }
          onPasteSection={() => {
            if (!effectSectionClipboard.speed) return
            applyRetime(JSON.parse(JSON.stringify(effectSectionClipboard.speed)), false)
            onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secSpeedRamp}` : `Pasted ${ex.secSpeedRamp}`)
          }}
          canPasteSection={Boolean(effectSectionClipboard.speed)}
          onResetSection={() => {
            applyRetime({ speed: 1, ramp: undefined, preservePitch: true }, false)
          }}
          headerRight={
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(ramp)}
                onChange={(e) => {
                  if (e.target.checked) {
                    const s0 = clip.sourceStart
                    const sr: SpeedRamp = {
                      inFrom: s0,
                      inTo: s0 + rampSpan * 0.25,
                      outFrom: s0 + rampSpan * 0.75,
                      outTo: s0 + rampSpan,
                      startSpeed: 1.0,
                      endSpeed: 1.0
                    }
                    applyRetime({ ramp: sr }, false)
                  } else {
                    applyRetime({ ramp: undefined }, false)
                  }
                }}
              />
              {ex.lblRamp}
            </label>
          }
        >
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.lblSpeed}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={speedToLogSlider(clip.speed)}
              onChange={(e) => applyRetime({ speed: logSliderToSpeed(Number(e.target.value)) }, true)}
              onMouseUp={onCommit}
            />
            <ParamValueInput
              value={Math.round(clip.speed * 100)}
              min={10}
              max={5000}
              step={5}
              display={`${Math.round(clip.speed * 100)}%`}
              language={language}
              parseDisplay={(raw) => {
                const s = raw.trim().toLowerCase()
                if (s.endsWith('x') || s.endsWith('×')) {
                  const n = Number(s.slice(0, -1))
                  return Number.isFinite(n) ? n * 100 : null
                }
                const n = Number(s.replace(/%$/, ''))
                return Number.isFinite(n) ? n : null
              }}
              onChange={(pct) => applyRetime({ speed: Math.max(SPEED_MIN, Math.min(SPEED_MAX, pct / 100)) }, true)}
              onCommit={onCommit}
            />
          </div>
          <div className="inspector-subrow" style={{ marginTop: 4, marginBottom: 4 }}>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={clip.preservePitch !== false}
                onChange={(e) => {
                  applyRetime({ preservePitch: e.target.checked }, false)
                }}
              />
              <span>{ex.lblPreservePitch}</span>
            </label>
          </div>
          {ramp && (
            <CurveEditor
              height={76}
              handles={rampHandles}
              smooth
              baselineY={speedToNorm(1.0)}
              yLabels={['4.0×', '0.25×']}
              playheadNorm={clipPlayheadNorm}
              onChange={(id, nx, ny) => {
                const srcT = clip.sourceStart + nx * rampSpan
                const sp = normToSpeed(ny)
                const next: SpeedRamp = { ...ramp }
                if (id === 'inFrom') {
                  next.inFrom = Math.min(srcT, next.inTo)
                  next.startSpeed = sp
                } else if (id === 'inTo') {
                  next.inTo = Math.max(next.inFrom, Math.min(srcT, next.outFrom))
                  applyRetime({ speed: sp, ramp: next }, true)
                  return
                } else if (id === 'outFrom') {
                  next.outFrom = Math.max(next.inTo, Math.min(srcT, next.outTo))
                  applyRetime({ speed: sp, ramp: next }, true)
                  return
                } else if (id === 'outTo') {
                  next.outTo = Math.max(next.outFrom, srcT)
                  next.endSpeed = sp
                }
                applyRetime({ ramp: next }, true)
              }}
              onCommit={onCommit}
            />
          )}
        </CollapsibleSection>
      )}

      {/* Voice Isolation (Ephraim-Malah MMSE-LSA + DeepFilterNet3 Hook) */}
      {hasAudio && (
        <CollapsibleSection
          id="voiceIso"
          title={ex.secVoiceIso}
          language={language}
          modified={voiceIso.on}
          defaultOpen={false}
          onCopySection={() => copySection('voiceIsolation', voiceIso, ex.secVoiceIso)}
          onPasteSection={() => {
            if (!effectSectionClipboard.voiceIsolation) return
            onUpdateClipLive({ voiceIsolation: { ...effectSectionClipboard.voiceIsolation } })
            onCommit()
            onToast?.(language === 'zh-CN' ? `已粘贴 ${ex.secVoiceIso}` : `Pasted ${ex.secVoiceIso}`)
          }}
          canPasteSection={Boolean(effectSectionClipboard.voiceIsolation)}
          onResetSection={() => {
            onUpdateClipLive({ voiceIsolation: { on: false, amount: 85 } })
            onCommit()
          }}
          headerRight={
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={voiceIso.on}
                onChange={(e) => {
                  onUpdateClipLive({ voiceIsolation: { ...voiceIso, on: e.target.checked } })
                  onCommit()
                }}
              />
              {ex.lblOn}
            </label>
          }
        >
          {voiceIso.on && (
            <>
              {enhanceProg && enhanceProg.active && (
                <div style={{ marginBottom: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-dim)', marginBottom: 2 }}>
                    <span>{enhanceProg.stage || (language === 'zh-CN' ? '语音分离处理中…' : 'Enhancing voice…')}</span>
                    <span className="mono">{Math.round(enhanceProg.progress * 100)}%</span>
                  </div>
                  <div style={{ height: 4, borderRadius: 2, background: 'var(--stroke)', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.max(4, Math.round(enhanceProg.progress * 100))}%`,
                        background: 'var(--accent)',
                        transition: 'width 120ms linear'
                      }}
                    />
                  </div>
                </div>
              )}
              <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblAmount}</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={voiceIso.amount}
                onChange={(e) => onUpdateClipLive({ voiceIsolation: { on: true, amount: Number(e.target.value) } })}
                onMouseUp={onCommit}
              />
              <ParamValueInput
                value={Math.round(voiceIso.amount)}
                min={0}
                max={100}
                step={1}
                display={`${Math.round(voiceIso.amount)}%`}
                language={language}
                onChange={(v) => onUpdateClipLive({ voiceIsolation: { on: true, amount: v } })}
                onCommit={onCommit}
              />
            </div>
            </>
          )}
        </CollapsibleSection>
      )}
    </>
  )
})

InspectorEffects.displayName = 'InspectorEffects'
