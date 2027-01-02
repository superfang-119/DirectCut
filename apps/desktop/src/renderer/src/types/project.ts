// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

// 100% schema-compatible TypeScript model for DirectCut (.room / .dcut) & Editroom .room v1 JSON.
import type { TextAnimationId } from '../../../shared/wave2Catalog'
import type { ClipMotion, MotionSlot, ShapeKind } from '../../../shared/clipMotion'

export type { ClipMotion, MotionSlot, ShapeKind }

export interface RGBA {
  r: number
  g: number
  b: number
  a: number
}

export interface WheelPoint {
  x: number
  y: number
}

export interface ColorGrade {
  look?: string
  lookIntensity: number
  exposure: number
  contrast: number
  saturation: number
  temperature: number
  tint: number
  shadows: WheelPoint
  midtones: WheelPoint
  highlights: WheelPoint
  shadowsLevel: number
  midtonesLevel: number
  highlightsLevel: number
  off: boolean
}

export type MoveMode = 'in' | 'out' | 'inOut' | 'in_out'

export function normalizeMoveMode(mode: unknown): 'in' | 'out' | 'inOut' {
  if (mode === 'out') return 'out'
  if (mode === 'inOut' || mode === 'in_out') return 'inOut'
  return 'in'
}

export interface ZoomMove {
  mode: MoveMode
  from?: number
  p1: number
  p2: number
  p3: number
  p4: number
  smooth: boolean
}

export interface AxisMove {
  mode: MoveMode
  from: number
  p1: number
  p2: number
  p3: number
  p4: number
  smooth: boolean
}

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'add'
  | 'lighten'
  | 'darken'
  | 'overlay'
  | 'soft_light'

export const BLEND_MODES: readonly BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'add',
  'lighten',
  'darken',
  'overlay',
  'soft_light'
] as const

export function normalizeBlendMode(raw: unknown): BlendMode {
  const key = String(raw || '').trim().toLowerCase().replace(/-/g, '_')
  if (key === 'softlight') return 'soft_light'
  if (BLEND_MODES.includes(key as BlendMode)) return key as BlendMode
  return 'normal'
}

export interface ClipTransform {
  scale: number
  x: number
  y: number
  rotation?: number
  scaleX?: number
  scaleY?: number
  flipH?: boolean
  flipV?: boolean
  zoom?: ZoomMove
  xMove?: AxisMove
  yMove?: AxisMove
}

export interface FxEffectItem {
  id: string
  kind: string
  enabled?: boolean
  intensity?: number
  params?: Record<string, number>
}

export type KeyframeEasing = 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'bezier'

export interface KeyframePoint {
  time: number
  value: number
  easing?: KeyframeEasing
  handleOut?: [number, number]
  handleIn?: [number, number]
}

export interface ClipFlexCrop {
  top: number
  bottom: number
  left: number
  right: number
  /** Normalized corner radius in [0.0, 0.5] (0.06 = 6%, 0.5 = full capsule/circle) */
  cornerRadius?: number
}

export interface ClipBackgroundFill {
  mode: 'none' | 'blur' | 'solid'
  blurRadius?: number
  dim?: number
  color?: RGBA
}

export interface MulticamAngle {
  angleIndex: number
  assetId: string
  name: string
  offsetSec: number
  confidence: number
  muted?: boolean
}

export interface MulticamGroup {
  id: string
  name: string
  syncMethod: string
  angles: MulticamAngle[]
}

export interface SpeedCurvePoint {
  timeNorm: number
  speed: number
  smooth: boolean
}

export interface SpeedRamp {
  inFrom: number
  inTo: number
  outFrom: number
  outTo: number
  startSpeed: number
  endSpeed: number
  curvePoints?: SpeedCurvePoint[]
  preset?: string
}

export interface HueSatShift {
  hue: number
  saturation: number
  lightness: number
}

export interface HueSaturation {
  on: boolean
  shifts: Record<string, HueSatShift>
}

export interface LevelsAdjust {
  on: boolean
  black: number
  white: number
  midtones: number
  midtonesGamma?: boolean
}

export interface ClipMask {
  on: boolean
  x: number
  y: number
  width: number
  height: number
  feather: number
  corners: number
  shadow: number
  rotation?: number
  keepOutside?: boolean
}

export type MaskShape = 'rectangle' | 'circle' | 'linear' | 'mirror' | 'heart' | 'star'
export type MaskBlendMode = 'add' | 'subtract' | 'intersect'

export interface ClipMaskItem {
  id: string
  enabled: boolean
  shape: MaskShape
  mode: MaskBlendMode
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  feather: number
  corners: number
  erode?: number
  keepOutside?: boolean
  shadow?: number
}

export interface DropShadow {
  on: boolean
  color: RGBA
  opacity: number
  blur: number
  offsetX?: number
  offsetY?: number
  distance?: number
}

export interface ChromaKey {
  on: boolean
  blue: boolean
  threshold: number
  feather: number
  autoPick?: boolean
  keyColor?: RGBA
  spill?: number
  clipBlack?: number
  clipWhite?: number
  shadows?: number
  restore?: number
  viewMatte?: boolean
}

export interface PortraitMatte {
  on: boolean
  mode: 'cutout' | 'text_behind'
  threshold: number
  feather: number
  erode: number
  subjectType?: 'person' | 'object'
}

export interface MattePointPrompt {
  x: number
  y: number
  positive: boolean
}

export interface MatteTrackKeyframe {
  time: number
  x: number
  y: number
}

export interface InteractiveMattePointTrack {
  positive: boolean
  keyframes: MatteTrackKeyframe[]
}

export type InteractiveMatteEngine = 'auto' | 'slimsam' | 'geodesic'

export interface InteractiveMatteConfig {
  enabled: boolean
  points: MattePointPrompt[]
  pointTracks?: InteractiveMattePointTrack[]
  feather: number
  erode: number
  invert: boolean
  engine?: InteractiveMatteEngine
}

export interface OnnxRuntimeEpStatus {
  ok: boolean
  available: boolean
  path: string
  apiVersion: number
  versionString: string
  executionProvider: string
  epPreference: string
  dmlAvailable: boolean
  cudaAvailable: boolean
  availableProviders: string[]
  lastSessionEp: string
}

export function normalizeMattePointTracks(raw: unknown): InteractiveMattePointTrack[] {
  if (!Array.isArray(raw)) return []
  const tracks: InteractiveMattePointTrack[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const rawKfs = Array.isArray(rec.keyframes) ? rec.keyframes : []
    const kfs: MatteTrackKeyframe[] = []
    for (const kf of rawKfs) {
      if (!kf || typeof kf !== 'object') continue
      const krec = kf as Record<string, unknown>
      const tVal = Number(krec.time)
      const xVal = Number(krec.x)
      const yVal = Number(krec.y)
      kfs.push({
        time: Number.isFinite(tVal) ? Math.max(0, tVal) : 0,
        x: Math.max(0, Math.min(1, Number.isFinite(xVal) ? xVal : 0.5)),
        y: Math.max(0, Math.min(1, Number.isFinite(yVal) ? yVal : 0.5))
      })
    }
    if (kfs.length === 0) continue
    kfs.sort((a, b) => a.time - b.time)
    tracks.push({
      positive: rec.positive !== false,
      keyframes: kfs
    })
  }
  return tracks
}

/**
 * Evaluates interactive matte point prompts at a given clip-local timestamp (seconds),
 * matching C++ `InteractiveMatteConfig::evaluate_points_at` 1:1 (binary search + linear interpolation + endpoint clamping).
 */
export function evaluateInteractiveMattePointsAt(
  cfg: InteractiveMatteConfig | undefined,
  clipLocalSec: number
): MattePointPrompt[] {
  if (!cfg) return []
  const tracks = Array.isArray(cfg.pointTracks) ? cfg.pointTracks : []
  const hasTracks = tracks.some((tr) => Array.isArray(tr?.keyframes) && tr.keyframes.length > 0)
  if (!hasTracks) {
    return Array.isArray(cfg.points) ? cfg.points : []
  }

  const t = Number.isFinite(clipLocalSec) ? clipLocalSec : 0
  const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5)
  const out: MattePointPrompt[] = []

  for (const tr of tracks) {
    if (!tr || !Array.isArray(tr.keyframes) || tr.keyframes.length === 0) continue
    let sorted = true
    for (let i = 1; i < tr.keyframes.length; i++) {
      if (tr.keyframes[i].time < tr.keyframes[i - 1].time) {
        sorted = false
        break
      }
    }
    const kfs = sorted ? tr.keyframes : [...tr.keyframes].sort((a, b) => a.time - b.time)
    const positive = tr.positive !== false

    if (kfs.length === 1 || t <= kfs[0].time) {
      out.push({ x: clamp01(kfs[0].x), y: clamp01(kfs[0].y), positive })
      continue
    }
    const last = kfs[kfs.length - 1]
    if (t >= last.time) {
      out.push({ x: clamp01(last.x), y: clamp01(last.y), positive })
      continue
    }

    // Binary search for first keyframe with time >= t (lower_bound)
    let lo = 0
    let hi = kfs.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (kfs[mid].time < t) lo = mid + 1
      else hi = mid
    }
    if (lo <= 0) {
      out.push({ x: clamp01(kfs[0].x), y: clamp01(kfs[0].y), positive })
      continue
    }
    if (lo >= kfs.length) {
      out.push({ x: clamp01(last.x), y: clamp01(last.y), positive })
      continue
    }
    const prev = kfs[lo - 1]
    const curr = kfs[lo]
    const dt = curr.time - prev.time
    if (dt <= 1e-12) {
      out.push({ x: clamp01(curr.x), y: clamp01(curr.y), positive })
      continue
    }
    const alpha = Math.max(0, Math.min(1, (t - prev.time) / dt))
    const x0 = clamp01(prev.x)
    const y0 = clamp01(prev.y)
    const x1 = clamp01(curr.x)
    const y1 = clamp01(curr.y)
    out.push({
      x: clamp01(x0 + (x1 - x0) * alpha),
      y: clamp01(y0 + (y1 - y0) * alpha),
      positive
    })
  }
  return out
}

const VALID_PACKAGE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export function normalizePackageId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || !VALID_PACKAGE_ID_RE.test(trimmed)) return undefined
  return trimmed
}

export function normalizeNumericParams(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, number> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim()
    const num = Number(v)
    if (key && Number.isFinite(num)) {
      out[key] = num
      count += 1
    }
  }
  return count > 0 ? out : undefined
}

export interface FxPackageParamSpec {
  id: string
  label: string
  labelZh?: string
  type: 'float' | 'int' | 'bool' | string
  defaultValue: number
  minValue: number
  maxValue: number
  step: number
  slot: number
}

export interface FxPackageManifest {
  id: string
  name: string
  nameZh?: string
  version: string
  author: string
  license: string
  category: string
  kind: 'video' | 'audio' | 'transition' | string
  format: number
  description: string
  descriptionZh?: string
  packageDir: string
  fixtureCount: number
  params: FxPackageParamSpec[]
  valid?: boolean
  validationError?: string
}

export interface FxPackageListResult {
  ok: boolean
  generation: number
  searchDirs: string[]
  packages: FxPackageManifest[]
  invalidPackages: FxPackageManifest[]
  loadedCount?: number
  fallback?: boolean
  error?: string
}

export interface FxPackageFixtureCaseResult {
  fixtureName: string
  passed: boolean
  meanAbsDiff: number
  maxAbsDiff: number
  detail: string
}

export interface FxPackageFixtureRunReport {
  packageId: string
  kind: string
  ok: boolean
  passedCount: number
  totalCount: number
  error: string
  cases: FxPackageFixtureCaseResult[]
}

export interface FxPackageFixtureBatchResult {
  ok: boolean
  allPassed: boolean
  reports: FxPackageFixtureRunReport[]
  error?: string
}

export interface StabilizeConfig {
  enabled: boolean
  smoothness: number
  maxZoom: number
  method?: string
  cacheKey?: string
}

export interface EnhanceConfig {
  enabled: boolean
  strength: number
  maxLongEdge?: number
  maxShortEdge?: number
  mode?: string
}

export type StemEngineKind = 'auto' | 'bsroformer' | 'htdemucs_6stems' | 'spleeter' | 'dsp'

export interface VoiceIsolation {
  on: boolean
  amount: number
  vocalGain?: number
  backgroundGain?: number
  sepMode?: 'vocals_only' | 'remove_vocals' | 'custom'
  stemEngine?: StemEngineKind
}

export type VoiceFxPreset =
  | 'none'
  | 'chipmunk'
  | 'robot'
  | 'telephone'
  | 'radio'
  | 'megaphone'
  | 'deep'
  | 'echo'
  | 'cathedral'

export interface VoiceFxConfig {
  enabled: boolean
  preset: VoiceFxPreset
  intensity: number
  pitchSemitones?: number
  oneClickClean?: boolean
}

export type TransitionKind =
  | 'dissolve'
  | 'dipToBlack'
  | 'wipe'
  | 'whipPanLeft'
  | 'whipPanRight'
  | 'anticipationZoom'
  | 'impactShake'
  | 'rackFocus'
  | 'burnDissolve'
  | 'pageCurl'
  | 'glitchCut'
  | 'flashWhite'
  | 'zoomBlur'
  | 'slideLeft'
  | 'slideUp'
  | 'irisCircle'
  | 'wipeRight'
  | 'wipeUp'
  | 'wipeDown'
  | 'diagonalWipe'
  | 'slideRight'
  | 'slideDown'
  | 'zoomOut'
  | 'spinBlur'
  | 'crossZoom'
  | 'lightLeakCut'
  | 'lumaFade'
  | 'pixelateCut'
  | 'splitHorizontal'
  | 'splitVertical'
  | 'diamondIris'
  | 'rgbGlitchCut'

export interface Transition {
  kind: TransitionKind
  duration: number
  packageId?: string
  params?: Record<string, number>
}

export interface TransitionClipStyle {
  kind: TransitionKind
  targetTrackID?: string
  intensity: number
  packageId?: string
  params?: Record<string, number>
}

export interface TextOutline {
  on: boolean
  color: RGBA
  width: number
}

export interface TextShadow {
  on: boolean
  color: RGBA
  opacity: number
  blur: number
  distance: number
}

export interface TextBackground {
  on: boolean
  color: RGBA
  opacity: number
  paddingX: number
  paddingY: number
  radius: number
}

export type TitleWritingDirection = 'ltr' | 'rtl'

export interface TextStyle {
  string: string
  fontName: string
  bold: boolean
  size: number
  color: RGBA
  x: number
  y: number
  outline?: TextOutline
  shadow?: TextShadow
  animation?: TextAnimationId
  animationDuration?: number
  animationLoop?: boolean
  animationAccent?: RGBA
  secondaryText?: string
  /** Wave 4 Phase 3 sparse optional backdrop, preset ID & writing direction */
  background?: TextBackground
  preset?: string
  writingDirection?: TitleWritingDirection
}

export interface CaptionStyle {
  size: number
  y: number
  highlight: boolean
  textColor?: RGBA
  highlightColor?: RGBA
  /** Original Editroom .room schema stores boolean `outline`, paired with extended `outlineWidth` */
  outline?: boolean | number
  outlineWidth?: number
  outlineColor?: RGBA
  /** Wave 2 (v2.0.0) optional caption styling & bilingual fields (omitted when default for .room parity) */
  preset?: string
  motion?: 'none' | 'color_only' | 'fade_up' | 'pop' | 'word_pop' | 'karaoke_pulse'
  anchor?:
    | 'top_left'
    | 'top_center'
    | 'top_right'
    | 'middle_left'
    | 'center'
    | 'middle_right'
    | 'bottom_left'
    | 'bottom_center'
    | 'bottom_right'
  pillBg?: boolean
  pillColor?: RGBA
  pillRadius?: number
  fontName?: string
  fontWeight?: number
  letterSpacing?: number
  bilingualEnabled?: boolean
  bilingualLines?: Record<string, string>
  translationFingerprint?: string
  maxCharsPerLine?: number
  shadow?: TextShadow
  bilingualScale?: number
  extra_fields?: Record<string, unknown>
}

export interface CaptionWord {
  start: number
  end: number
  text: string
  color?: string
  fontWeight?: number
  fontScale?: number
}

export interface CaptionStyleRange {
  start: number
  end: number
  color?: RGBA | string
  fontWeight?: number
  fontScale?: number
  fontName?: string
}

export interface CaptionOverride {
  id?: string
  time: number
  end?: number
  text: string
  words?: CaptionWord[]
  style?: CaptionStyle
  styleRanges?: CaptionStyleRange[]
  style_ranges?: CaptionStyleRange[]
  /**
   * Input-tolerant bag only. On wire (get_project / set_captions responses and .room overrides), C++ extra_fields
   * entries are flattened onto the override object itself (e.g. override.customTag), never wrapped under an
   * `extra_fields` key in outputs. Pass custom fields as flat top-level keys or `extra_fields` on input; read flat on output.
   */
  extra_fields?: Record<string, unknown>
  segmentId?: string
  [extra: string]: unknown
}

export function withCaptionOverrideTime(override: CaptionOverride, time: number): CaptionOverride {
  const delta = time - override.time
  return {
    ...override,
    time,
    ...(override.end !== undefined ? { end: override.end + delta } : {}),
    ...(override.words
      ? { words: override.words.map((word) => ({ ...word, start: word.start + delta, end: word.end + delta })) }
      : {})
  }
}

export interface CaptionTrack {
  hidden: boolean
  style: CaptionStyle
  overrides?: CaptionOverride[]
  capcutSegments?: Array<Record<string, unknown>>
  extra_fields?: Record<string, unknown>
  [extra: string]: unknown
}

export interface MediaFolder {
  id: string
  name: string
  assetIDs: string[]
  /** Optional real disk directory linked for bidirectional Watch Folder sync */
  diskPath?: string
}

export interface Track {
  id: string
  kind: 'video' | 'audio'
  hidden: boolean
  muted: boolean
  gainDB: number
  solo: boolean
  locked: boolean
  duckUnder?: string
  duckDB: number
}

export interface MediaAsset {
  id: string
  path: string
  relativePath?: string
  name: string
  kind: 'video' | 'audio' | 'image'
  duration: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
  sourceColor?: string
  proxyPath?: string
}

export interface Clip {
  id: string
  trackID: string
  kind: 'video' | 'audio' | 'image' | 'solid' | 'text' | 'shape' | 'transition'
  assetID?: string
  start: number
  duration: number
  sourceStart: number
  speed: number
  preservePitch?: boolean
  fadeIn: number
  fadeOut: number
  fadeInCurve?: 'linear' | 'easeIn' | 'easeOut' | 'smooth'
  fadeOutCurve?: 'linear' | 'easeIn' | 'easeOut' | 'smooth'
  gainDB: number
  linkID?: string
  color: RGBA
  text: TextStyle
  /** Wave 3 Phase A optional fields (omitted when unset to keep legacy .room byte-clean) */
  shape?: ShapeStyle
  motion?: ClipMotion
  /** Wave 3 Phase B optional movable/trimmable transition clip overlay style */
  transitionClip?: TransitionClipStyle
  grade?: ColorGrade
  transform?: ClipTransform
  transitionIn?: Transition
  freeze?: boolean
  reversed?: boolean
  /** Optional source clip id recorded when created via clipReversedFrom */
  reversedFrom?: string
  ramp?: SpeedRamp
  captioned?: boolean
  mask?: ClipMask
  masks?: ClipMaskItem[]
  hueSaturation?: HueSaturation
  levels?: LevelsAdjust
  dropShadow?: DropShadow
  greenScreen?: ChromaKey
  portraitMatte?: PortraitMatte
  interactiveMatte?: InteractiveMatteConfig
  stabilize?: StabilizeConfig
  enhance?: EnhanceConfig
  voiceIsolation?: VoiceIsolation
  voiceFx?: VoiceFxConfig
  /** Wave 2 (v2.0.0) optional fields (omitted when unset to keep legacy .room byte-clean) */
  fxStack?: FxEffectItem[]
  keyframes?: Record<string, KeyframePoint[]>
  flexCrop?: ClipFlexCrop
  backgroundFill?: ClipBackgroundFill
  multicamGroupId?: string
  multicamAngleIndex?: number
  /** Wave 4 Phase 2 optional GPU blend mode (omitted when 'normal' for sparse .room parity) */
  blendMode?: BlendMode
  /** Per-clip native FFmpeg libavfilter video/audio filtergraph or preset */
  ffmpegVf?: string
  ffmpegAf?: string
  /** v2.0.0 optional studio shot & take lineage metadata (omitted when unset) */
  studioShotId?: string
  studioTakeId?: string
}

export interface TimelineSequence {
  id: string
  name: string
  width: number
  height: number
  fps: number
  hdr?: boolean
  frameQuantize?: boolean
  magneticTimeline?: boolean
  linkage?: boolean
  videoTracks: Track[]
  audioTracks: Track[]
  clips: Clip[]
  markers?: Marker[]
  inPoint?: number
  outPoint?: number
  captions?: CaptionTrack
}

export type MarkerNamedTint = 'white' | 'yellow' | 'green' | 'blue' | 'purple' | 'red'

export interface Marker {
  id: string
  time: number
  name: string
  tint: MarkerNamedTint | (string & {})
}

export interface CaptionFixItem {
  start?: number
  end?: number
  text?: string
  [extra: string]: unknown
}

export interface MagicHistoryEntry {
  id: string
  time: number
  prompt: string
  mode: string
  summary: string
  /** Optional pre-session snapshot JSON so top-bar AI Audit Log can roll back an entire AI session in 1 click */
  beforeRoomJson?: string
  changedCount?: number
  // Original Editroom fields preserved for bidirectional .room compatibility
  text?: string
  tab?: string
  date?: number | string
}

export interface Project {
  width: number
  height: number
  fps: number
  hdr?: boolean
  settingsLocked: boolean
  /** Frame-exact quantization (effective default: true; serialized only when false) */
  frameQuantize?: boolean
  /** Main-track V1 magnetic auto-ripple (effective default: false; serialized only when true) */
  magneticTimeline?: boolean
  /** Carry unlocked overlays & caption overrides on V1 magnetic/ripple edits (effective default: true; serialized only when false) */
  linkage?: boolean
  videoTracks: Track[]
  audioTracks: Track[]
  clips: Clip[]
  assets: MediaAsset[]
  markers?: Marker[]
  inPoint?: number
  outPoint?: number
  captions?: CaptionTrack
  captionFixes?: Record<string, string | CaptionFixItem[]>
  folders?: MediaFolder[]
  hiddenMedia?: string[]
  magicHistory?: MagicHistoryEntry[]
  /** Optional Wave 2 multi-camera angle groups */
  multicamGroups?: MulticamGroup[]
  /** Master FFmpeg video/audio filtergraphs & subtitle engine ('native' | 'ffmpeg_ass') */
  masterFfmpegVf?: string
  masterFfmpegAf?: string
  subtitleRenderEngine?: 'native' | 'ffmpeg_ass'
  /** Wave 5 optional preview proxy toggle (serialized only when true) */
  proxyEnabled?: boolean
  /** Optional source range recorded when cropped via cropProjectToRange */
  croppedTo?: [number, number]
  /** Optional multi-timeline sequences (serialized only when timelines.length >= 2) */
  timelines?: TimelineSequence[]
  activeTimelineId?: string
  /** v2.0.0 optional relative path to sibling .dstudio production project */
  studioProjectPath?: string
  [extra: string]: unknown
}

export interface SavedDocument {
  version: number
  project: Project
}

export function makeUuid(): string {
  return crypto.randomUUID().toUpperCase()
}

export function defaultColorGrade(): ColorGrade {
  return {
    lookIntensity: 1,
    exposure: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    shadows: { x: 0, y: 0 },
    midtones: { x: 0, y: 0 },
    highlights: { x: 0, y: 0 },
    shadowsLevel: 0,
    midtonesLevel: 0,
    highlightsLevel: 0,
    off: false
  }
}

export interface ShapeStyle {
  kind: ShapeKind
  x: number
  y: number
  width: number
  height: number
  cornerRadius: number
  points: number
  innerRatio: number
  fill: RGBA
  gradient: boolean
  fillEnd: RGBA
  gradientAngle: number
  stroke: boolean
  strokeColor: RGBA
  strokeWidth: number
  shadow: boolean
  shadowColor: RGBA
  shadowOpacity: number
  shadowBlur: number
  shadowDistance: number
}

const SHAPE_DEFAULTS: Readonly<Record<ShapeKind, { w: number; h: number; r: number; p: number }>> = {
  rounded_rect: { w: 0.30, h: 0.24, r: 0.18, p: 5 },
  rectangle: { w: 0.30, h: 0.24, r: 0.0, p: 5 },
  circle: { w: 0.26, h: 0.26, r: 0.0, p: 5 },
  ellipse: { w: 0.34, h: 0.22, r: 0.0, p: 5 },
  triangle: { w: 0.26, h: 0.24, r: 0.0, p: 3 },
  star: { w: 0.26, h: 0.26, r: 0.0, p: 5 },
  arrow: { w: 0.32, h: 0.20, r: 0.0, p: 5 },
  capsule: { w: 0.38, h: 0.12, r: 0.50, p: 5 }
}

export function defaultShapeStyle(kind: ShapeKind = 'rounded_rect'): ShapeStyle {
  const def = SHAPE_DEFAULTS[kind] ?? SHAPE_DEFAULTS.rounded_rect
  return {
    kind,
    x: 0.5,
    y: 0.5,
    width: def.w,
    height: def.h,
    cornerRadius: def.r,
    points: def.p,
    innerRatio: 0.45,
    fill: { r: 0.18, g: 0.56, b: 1, a: 1 },
    gradient: false,
    fillEnd: { r: 0.58, g: 0.26, b: 0.98, a: 1 },
    gradientAngle: 45,
    stroke: false,
    strokeColor: { r: 1, g: 1, b: 1, a: 1 },
    strokeWidth: 6,
    shadow: false,
    shadowColor: { r: 0, g: 0, b: 0, a: 1 },
    shadowOpacity: 0.45,
    shadowBlur: 18,
    shadowDistance: 8
  }
}

export function defaultTextBackground(): TextBackground {
  return {
    on: false,
    color: { r: 0.06, g: 0.08, b: 0.14, a: 1 },
    opacity: 0.85,
    paddingX: 28,
    paddingY: 14,
    radius: 14
  }
}

export type TitleLanguagePresetId =
  | 'arabic'
  | 'chinese'
  | 'chinese_traditional'
  | 'hindi'
  | 'thai'
  | 'japanese'
  | 'korean'
  | 'hebrew'
  | 'persian'
  | 'urdu'
  | 'bengali'
  | 'vietnamese'
  | 'russian'
  | 'ukrainian'
  | 'greek'

export interface TitleLanguagePreset {
  id: TitleLanguagePresetId
  nativeName: string
  englishName: string
  direction: TitleWritingDirection
  sampleText: string
  fontName: string
  textColor: RGBA
  backdropColor: RGBA
}

export const TITLE_LANGUAGE_PRESETS: readonly TitleLanguagePreset[] = [
  { id: 'arabic', nativeName: 'العربية', englishName: 'Arabic', direction: 'rtl', sampleText: 'مرحباً بالعالم ✨', fontName: 'Segoe UI', textColor: { r: 1, g: 0.96, b: 0.86, a: 1 }, backdropColor: { r: 0.10, g: 0.16, b: 0.24, a: 1 } },
  { id: 'chinese', nativeName: '简体中文', englishName: 'Chinese (Simplified)', direction: 'ltr', sampleText: '你好，世界 🎬', fontName: 'Microsoft YaHei', textColor: { r: 1, g: 1, b: 1, a: 1 }, backdropColor: { r: 0.12, g: 0.12, b: 0.16, a: 1 } },
  { id: 'chinese_traditional', nativeName: '繁體中文', englishName: 'Chinese (Traditional)', direction: 'ltr', sampleText: '你好，世界 ✨', fontName: 'Microsoft JhengHei', textColor: { r: 1, g: 0.95, b: 0.78, a: 1 }, backdropColor: { r: 0.16, g: 0.10, b: 0.12, a: 1 } },
  { id: 'hindi', nativeName: 'हिन्दी', englishName: 'Hindi', direction: 'ltr', sampleText: 'नमस्ते दुनिया 🔥', fontName: 'Nirmala UI', textColor: { r: 1, g: 0.94, b: 0.84, a: 1 }, backdropColor: { r: 0.22, g: 0.12, b: 0.08, a: 1 } },
  { id: 'thai', nativeName: 'ไทย', englishName: 'Thai', direction: 'ltr', sampleText: 'สวัสดีชาวโลก 🎬', fontName: 'Leelawadee UI', textColor: { r: 0.96, g: 0.98, b: 1, a: 1 }, backdropColor: { r: 0.08, g: 0.18, b: 0.24, a: 1 } },
  { id: 'japanese', nativeName: '日本語', englishName: 'Japanese', direction: 'ltr', sampleText: 'こんにちは世界 ✨', fontName: 'Yu Gothic UI', textColor: { r: 1, g: 1, b: 1, a: 1 }, backdropColor: { r: 0.14, g: 0.12, b: 0.22, a: 1 } },
  { id: 'korean', nativeName: '한국어', englishName: 'Korean', direction: 'ltr', sampleText: '안녕하세요 세계 🔥', fontName: 'Malgun Gothic', textColor: { r: 1, g: 1, b: 1, a: 1 }, backdropColor: { r: 0.10, g: 0.14, b: 0.24, a: 1 } },
  { id: 'hebrew', nativeName: 'עברית', englishName: 'Hebrew', direction: 'rtl', sampleText: 'שלום עולם ✨', fontName: 'Segoe UI', textColor: { r: 0.95, g: 0.98, b: 1, a: 1 }, backdropColor: { r: 0.10, g: 0.18, b: 0.30, a: 1 } },
  { id: 'persian', nativeName: 'فارسی', englishName: 'Persian', direction: 'rtl', sampleText: 'سلام دنیا 🎬', fontName: 'Segoe UI', textColor: { r: 1, g: 0.95, b: 0.85, a: 1 }, backdropColor: { r: 0.14, g: 0.20, b: 0.18, a: 1 } },
  { id: 'urdu', nativeName: 'اردو', englishName: 'Urdu', direction: 'rtl', sampleText: 'سلام دنیا ✨', fontName: 'Segoe UI', textColor: { r: 0.96, g: 1, b: 0.94, a: 1 }, backdropColor: { r: 0.10, g: 0.22, b: 0.16, a: 1 } },
  { id: 'bengali', nativeName: 'বাংলা', englishName: 'Bengali', direction: 'ltr', sampleText: 'হ্যালো বিশ্ব 🔥', fontName: 'Nirmala UI', textColor: { r: 1, g: 0.97, b: 0.90, a: 1 }, backdropColor: { r: 0.18, g: 0.10, b: 0.16, a: 1 } },
  { id: 'vietnamese', nativeName: 'Tiếng Việt', englishName: 'Vietnamese', direction: 'ltr', sampleText: 'Xin chào thế giới 🎬', fontName: 'Segoe UI', textColor: { r: 1, g: 1, b: 1, a: 1 }, backdropColor: { r: 0.16, g: 0.12, b: 0.10, a: 1 } },
  { id: 'russian', nativeName: 'Русский', englishName: 'Russian', direction: 'ltr', sampleText: 'Привет, мир ✨', fontName: 'Segoe UI', textColor: { r: 0.96, g: 0.98, b: 1, a: 1 }, backdropColor: { r: 0.12, g: 0.15, b: 0.24, a: 1 } },
  { id: 'ukrainian', nativeName: 'Українська', englishName: 'Ukrainian', direction: 'ltr', sampleText: 'Привіт, світе 🔥', fontName: 'Segoe UI', textColor: { r: 1, g: 0.96, b: 0.80, a: 1 }, backdropColor: { r: 0.10, g: 0.18, b: 0.32, a: 1 } },
  { id: 'greek', nativeName: 'Ελληνικά', englishName: 'Greek', direction: 'ltr', sampleText: 'Γεια σου κόσμε 🎬', fontName: 'Segoe UI', textColor: { r: 0.95, g: 0.98, b: 1, a: 1 }, backdropColor: { r: 0.10, g: 0.18, b: 0.26, a: 1 } }
] as const

export function findTitleLanguagePreset(presetId: string): TitleLanguagePreset | undefined {
  return TITLE_LANGUAGE_PRESETS.find((p) => p.id === presetId)
}

export function applyTitleLanguagePreset(
  base: TextStyle,
  presetId: string,
  replaceText = true
): TextStyle {
  const found = findTitleLanguagePreset(presetId)
  if (!found) {
    const out: TextStyle = { ...base }
    delete out.preset
    return out
  }
  return {
    ...base,
    string: replaceText ? found.sampleText : base.string,
    fontName: found.fontName,
    color: { ...found.textColor },
    preset: found.id,
    writingDirection: found.direction,
    background: {
      on: true,
      color: { ...found.backdropColor },
      opacity: base.background?.opacity ?? 0.88,
      paddingX: base.background?.paddingX ?? 28,
      paddingY: base.background?.paddingY ?? 14,
      radius: base.background?.radius ?? 14
    }
  }
}

export function defaultTextStyle(text = 'Title'): TextStyle {
  return {
    string: text,
    fontName: 'Helvetica',
    bold: true,
    size: 110,
    color: { r: 1, g: 1, b: 1, a: 1 },
    x: 0.5,
    y: 0.5,
    outline: { on: false, color: { r: 0, g: 0, b: 0, a: 1 }, width: 6 },
    shadow: { on: true, color: { r: 0, g: 0, b: 0, a: 1 }, opacity: 0.6, blur: 14, distance: 5 }
  }
}

export function defaultCaptionTrack(): CaptionTrack {
  return {
    hidden: false,
    style: {
      size: 64,
      y: 0.78,
      highlight: true,
      outline: true,
      outlineWidth: 5
    },
    overrides: []
  }
}

export function resolveCaptionOutline(style: CaptionStyle | undefined): { enabled: boolean; width: number } {
  if (!style) return { enabled: true, width: 5 }
  const rawOutline = style.outline
  const rawWidth = typeof style.outlineWidth === 'number' && Number.isFinite(style.outlineWidth) ? Math.max(0, style.outlineWidth) : undefined
  if (typeof rawOutline === 'boolean') {
    if (!rawOutline) return { enabled: false, width: 0 }
    return { enabled: true, width: rawWidth !== undefined && rawWidth > 0 ? rawWidth : 5 }
  }
  if (typeof rawOutline === 'number' && Number.isFinite(rawOutline)) {
    const w = Math.max(0, rawOutline)
    return { enabled: w > 0, width: w }
  }
  if (rawWidth !== undefined) {
    return { enabled: rawWidth > 0, width: rawWidth }
  }
  return { enabled: true, width: 5 }
}

export function normalizeCaptionStyle(raw: CaptionStyle): CaptionStyle {
  const { enabled, width } = resolveCaptionOutline(raw)
  const out: CaptionStyle = {
    ...raw,
    outline: enabled,
    outlineWidth: enabled ? width : 0
  }
  // Omit default/empty Wave 2 caption fields so legacy .room files stay clean
  if (out.pillBg === false) {
    delete out.pillBg
    delete out.pillColor
    delete out.pillRadius
  } else if (typeof out.pillRadius === 'number' && Number.isFinite(out.pillRadius)) {
    out.pillRadius = Math.max(0, Math.min(64, out.pillRadius))
  }
  if (out.bilingualEnabled === false) {
    delete out.bilingualEnabled
    delete out.translationFingerprint
  }
  if (out.bilingualLines) {
    const cleanedLines: Record<string, string> = {}
    for (const [k, v] of Object.entries(out.bilingualLines)) {
      if (typeof v === 'string' && v.trim().length > 0) cleanedLines[k] = v
    }
    if (Object.keys(cleanedLines).length > 0) out.bilingualLines = cleanedLines
    else delete out.bilingualLines
  }
  if (out.motion === 'none') delete out.motion
  return out
}

export function normalizeFolderAssetIds(folder: MediaFolder): string[] {
  if (Array.isArray(folder.assetIDs)) return folder.assetIDs
  const legacy = (folder as unknown as { assetIds?: string[] }).assetIds
  return Array.isArray(legacy) ? legacy : []
}

export function makeDefaultProject(): Project {
  const v1: Track = { id: makeUuid(), kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
  const v2: Track = { id: makeUuid(), kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
  const a1: Track = { id: makeUuid(), kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
  const a2: Track = { id: makeUuid(), kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }

  // Seed two solid cards so GPU WGSL rendering works visibly on first launch before importing media.
  const solid1: Clip = {
    id: makeUuid(),
    trackID: v1.id,
    kind: 'solid',
    start: 0,
    duration: 4.0,
    sourceStart: 0,
    speed: 1,
    // 首段不带淡入：保证新建工程在 0s 预览/交付首帧即可看到色块，而非淡入起点的纯黑帧
    fadeIn: 0,
    fadeOut: 0,
    gainDB: 0,
    color: { r: 0.16, g: 0.28, b: 0.42, a: 1 },
    text: { string: 'Text', fontName: 'Helvetica', bold: true, size: 110, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 },
    grade: defaultColorGrade()
  }
  const solid2: Clip = {
    id: makeUuid(),
    trackID: v1.id,
    kind: 'solid',
    start: 4.0,
    duration: 4.0,
    sourceStart: 0,
    speed: 1,
    fadeIn: 0,
    fadeOut: 0.4,
    gainDB: 0,
    color: { r: 0.54, g: 0.34, b: 0.19, a: 1 },
    text: { string: 'Text', fontName: 'Helvetica', bold: true, size: 110, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 },
    grade: defaultColorGrade(),
    transitionIn: { kind: 'dissolve', duration: 0.8 }
  }

  return {
    width: 1920,
    height: 1080,
    fps: 30,
    settingsLocked: false,
    videoTracks: [v1, v2],
    audioTracks: [a1, a2],
    clips: [solid1, solid2],
    assets: [],
    markers: [{ id: makeUuid(), time: 4.0, name: 'Dissolve cut', tint: 'green' }]
  }
}

export function projectDuration(p: Project): number {
  let maxEnd = 0
  for (const c of p.clips) maxEnd = Math.max(maxEnd, c.start + c.duration)
  return Math.max(maxEnd, 0.1)
}

// ---------- Frame-Exact Quantization & Magnetic/Linkage Flag Helpers ----------

/** Maps nominal frame rates (including NTSC 23.976 / 29.97 / 59.94 / 119.88) to exact rational fps. */
export function effectiveFps(fps: number): number {
  const f = Number.isFinite(fps) && fps > 0 ? fps : 30
  if (Math.abs(f - 23.976) < 0.02 || Math.abs(f - 24000 / 1001) < 1e-4) return 24000 / 1001
  if (Math.abs(f - 29.97) < 0.02 || Math.abs(f - 30000 / 1001) < 1e-4) return 30000 / 1001
  if (Math.abs(f - 59.94) < 0.02 || Math.abs(f - 60000 / 1001) < 1e-4) return 60000 / 1001
  if (Math.abs(f - 119.88) < 0.03 || Math.abs(f - 120000 / 1001) < 1e-4) return 120000 / 1001
  return Math.max(1, Math.min(240, f))
}

export function timeToFrameIndex(sec: number, fps: number): number {
  const ef = effectiveFps(fps)
  const clamped = Number.isFinite(sec) ? Math.max(0, sec) : 0
  return Math.max(0, Math.round(clamped * ef))
}

export function minFrameDuration(fps: number): number {
  return 1 / effectiveFps(fps)
}

export function snapToFrame(sec: number, fps: number): number {
  const ef = effectiveFps(fps)
  const clamped = Number.isFinite(sec) ? Math.max(0, sec) : 0
  return Math.round(clamped * ef) / ef
}

export function isFrameQuantizeEnabled(p: Pick<Project, 'frameQuantize'>): boolean {
  return p.frameQuantize !== false
}

export function isMagneticTimelineEnabled(p: Pick<Project, 'magneticTimeline'>): boolean {
  return p.magneticTimeline === true
}

export function isLinkageEnabled(p: Pick<Project, 'linkage'>): boolean {
  return p.linkage !== false
}

export function setProjectFrameQuantize(p: Project, enabled: boolean): Project {
  const next: Project = { ...p }
  if (enabled) delete next.frameQuantize
  else next.frameQuantize = false
  return next
}

export function setProjectMagneticTimeline(p: Project, enabled: boolean): Project {
  const next: Project = { ...p }
  if (enabled) next.magneticTimeline = true
  else delete next.magneticTimeline
  return next
}

export function setProjectLinkage(p: Project, enabled: boolean): Project {
  const next: Project = { ...p }
  if (enabled) delete next.linkage
  else next.linkage = false
  return next
}

function cleanTextStyleForSerialization(t: TextStyle): TextStyle {
  let out = t
  let changed = false
  const hasOffBg = t.background !== undefined && t.background.on !== true
  const hasEmptyPreset = t.preset !== undefined && (t.preset.trim() === '' || t.preset.trim().toLowerCase() === 'none')
  const hasAutoDir = t.writingDirection !== undefined && t.writingDirection !== 'ltr' && t.writingDirection !== 'rtl'
  const rawRec = t as unknown as Record<string, unknown>
  const hasSnakeDir = 'writing_direction' in rawRec
  if (hasOffBg || hasEmptyPreset || hasAutoDir || hasSnakeDir) {
    out = { ...t }
    const outRec = out as unknown as Record<string, unknown>
    if (hasOffBg) delete out.background
    if (hasEmptyPreset) delete out.preset
    if (hasAutoDir) delete out.writingDirection
    if (hasSnakeDir) delete outRec.writing_direction
    changed = true
  }
  return changed ? out : t
}

function cleanClipForSerialization(c: Clip): Clip {
  let nextClip = c
  let changed = false
  const cleanedText = cleanTextStyleForSerialization(c.text)
  if (cleanedText !== c.text) {
    nextClip = { ...nextClip, text: cleanedText }
    changed = true
  }
  if (c.blendMode !== undefined && normalizeBlendMode(c.blendMode) === 'normal') {
    nextClip = { ...nextClip }
    delete nextClip.blendMode
    changed = true
  }
  if (c.transform) {
    const dropFlipH = c.transform.flipH !== true && 'flipH' in c.transform
    const dropFlipV = c.transform.flipV !== true && 'flipV' in c.transform
    const dropRot = c.transform.rotation !== undefined && Math.abs(c.transform.rotation) < 1e-4
    const dropSx = c.transform.scaleX !== undefined && Math.abs(c.transform.scaleX - 1) < 1e-4
    const dropSy = c.transform.scaleY !== undefined && Math.abs(c.transform.scaleY - 1) < 1e-4
    if (dropFlipH || dropFlipV || dropRot || dropSx || dropSy) {
      const nextTf = { ...c.transform }
      if (dropFlipH) delete nextTf.flipH
      if (dropFlipV) delete nextTf.flipV
      if (dropRot) delete nextTf.rotation
      if (dropSx) delete nextTf.scaleX
      if (dropSy) delete nextTf.scaleY
      nextClip = { ...nextClip, transform: nextTf }
      changed = true
    }
  }
  if (Array.isArray(c.masks) && c.masks.length === 0) {
    nextClip = { ...nextClip }
    delete nextClip.masks
    changed = true
  }
  if (c.portraitMatte && c.portraitMatte.subjectType === 'person') {
    nextClip = { ...nextClip, portraitMatte: { ...c.portraitMatte } }
    delete nextClip.portraitMatte!.subjectType
    changed = true
  }
  if (c.interactiveMatte) {
    const pts = Array.isArray(c.interactiveMatte.points) ? c.interactiveMatte.points : []
    const tracks = normalizeMattePointTracks(c.interactiveMatte.pointTracks)
    if (!c.interactiveMatte.enabled && pts.length === 0 && tracks.length === 0) {
      nextClip = { ...nextClip }
      delete nextClip.interactiveMatte
      changed = true
    } else {
      const cleanedIm: InteractiveMatteConfig = {
        ...c.interactiveMatte,
        points: pts.map((pt) => ({ ...pt })),
        ...(tracks.length > 0 ? { pointTracks: tracks } : {})
      }
      if (tracks.length === 0) delete cleanedIm.pointTracks
      if (cleanedIm.engine === 'auto') delete cleanedIm.engine
      if (JSON.stringify(cleanedIm) !== JSON.stringify(c.interactiveMatte)) {
        nextClip = { ...nextClip, interactiveMatte: cleanedIm }
        changed = true
      }
    }
  }
  if (c.transitionIn) {
    const pkgId = normalizePackageId(c.transitionIn.packageId)
    const params = pkgId ? normalizeNumericParams(c.transitionIn.params) : undefined
    const cleanedTr: Transition = {
      kind: c.transitionIn.kind,
      duration: c.transitionIn.duration,
      ...(pkgId ? { packageId: pkgId } : {}),
      ...(params ? { params } : {})
    }
    if (JSON.stringify(cleanedTr) !== JSON.stringify(c.transitionIn)) {
      nextClip = { ...nextClip, transitionIn: cleanedTr }
      changed = true
    }
  }
  if (c.transitionClip) {
    const pkgId = normalizePackageId(c.transitionClip.packageId)
    const params = pkgId ? normalizeNumericParams(c.transitionClip.params) : undefined
    const cleanedTc: TransitionClipStyle = {
      kind: c.transitionClip.kind,
      intensity: c.transitionClip.intensity,
      ...(c.transitionClip.targetTrackID ? { targetTrackID: c.transitionClip.targetTrackID } : {}),
      ...(pkgId ? { packageId: pkgId } : {}),
      ...(params ? { params } : {})
    }
    if (JSON.stringify(cleanedTc) !== JSON.stringify(c.transitionClip)) {
      nextClip = { ...nextClip, transitionClip: cleanedTc }
      changed = true
    }
  }
  if (c.stabilize && !c.stabilize.enabled && !c.stabilize.cacheKey) {
    nextClip = { ...nextClip }
    delete nextClip.stabilize
    changed = true
  }
  if (c.enhance && !c.enhance.enabled) {
    nextClip = { ...nextClip }
    delete nextClip.enhance
    changed = true
  }
  if (c.voiceFx && !c.voiceFx.enabled && !c.voiceFx.oneClickClean && c.voiceFx.preset === 'none') {
    nextClip = { ...nextClip }
    delete nextClip.voiceFx
    changed = true
  }
  if (c.voiceIsolation) {
    const dropSepMode =
      c.voiceIsolation.sepMode === 'custom' &&
      c.voiceIsolation.vocalGain === undefined &&
      c.voiceIsolation.backgroundGain === undefined
    const dropAutoStem = c.voiceIsolation.stemEngine === 'auto'
    if (dropSepMode || dropAutoStem) {
      nextClip = { ...nextClip, voiceIsolation: { ...c.voiceIsolation } }
      if (dropSepMode) delete nextClip.voiceIsolation!.sepMode
      if (dropAutoStem) delete nextClip.voiceIsolation!.stemEngine
      changed = true
    }
  }
  return changed ? nextClip : c
}

function cleanSequenceForSerialization(seq: TimelineSequence): TimelineSequence {
  const out: TimelineSequence = {
    ...seq,
    clips: seq.clips.map(cleanClipForSerialization)
  }
  if (out.hdr !== true) delete out.hdr
  if (out.frameQuantize !== false) delete out.frameQuantize
  if (out.magneticTimeline !== true) delete out.magneticTimeline
  if (out.linkage !== false) delete out.linkage
  if (out.markers && out.markers.length === 0) delete out.markers
  if (out.inPoint === undefined) delete out.inPoint
  if (out.outPoint === undefined) delete out.outPoint
  if (!out.captions) delete out.captions
  return out
}

function cloneTrackDeep(t: Track): Track {
  return { ...t }
}

function cloneMarkerDeep(m: Marker): Marker {
  return { ...m }
}

function cloneCaptionTrackDeep(cap: CaptionTrack): CaptionTrack {
  return {
    ...cap,
    style: {
      ...cap.style,
      ...(cap.style.textColor ? { textColor: { ...cap.style.textColor } } : {}),
      ...(cap.style.highlightColor ? { highlightColor: { ...cap.style.highlightColor } } : {}),
      ...(cap.style.outlineColor ? { outlineColor: { ...cap.style.outlineColor } } : {}),
      ...(cap.style.pillColor ? { pillColor: { ...cap.style.pillColor } } : {}),
      ...(cap.style.bilingualLines ? { bilingualLines: { ...cap.style.bilingualLines } } : {})
    },
    ...(cap.overrides
      ? {
          overrides: cap.overrides.map((o) => ({
            ...o,
            ...(o.style
              ? {
                  style: {
                    ...o.style,
                    ...(o.style.shadow
                      ? { shadow: { ...o.style.shadow, color: { ...o.style.shadow.color } } }
                      : {})
                  }
                }
              : {}),
            ...(o.styleRanges
              ? {
                  styleRanges: o.styleRanges.map((r) => ({
                    ...r,
                    ...(r.color && typeof r.color === 'object' ? { color: { ...r.color } } : {})
                  }))
                }
              : {}),
            ...(o.words ? { words: o.words.map((word) => ({ ...word })) } : {})
          }))
        }
      : {})
  }
}

function extractActiveSequenceFromProject(p: Project, id?: string, name = 'Timeline 1'): TimelineSequence {
  return cleanSequenceForSerialization({
    id: id || p.activeTimelineId || makeUuid(),
    name,
    width: p.width,
    height: p.height,
    fps: p.fps,
    ...(p.hdr === true ? { hdr: true } : {}),
    ...(p.frameQuantize === false ? { frameQuantize: false } : {}),
    ...(p.magneticTimeline === true ? { magneticTimeline: true } : {}),
    ...(p.linkage === false ? { linkage: false } : {}),
    videoTracks: p.videoTracks.map(cloneTrackDeep),
    audioTracks: p.audioTracks.map(cloneTrackDeep),
    clips: p.clips.map(cloneClipDeep),
    ...(p.markers && p.markers.length > 0 ? { markers: p.markers.map(cloneMarkerDeep) } : {}),
    ...(p.inPoint !== undefined ? { inPoint: p.inPoint } : {}),
    ...(p.outPoint !== undefined ? { outPoint: p.outPoint } : {}),
    ...(p.captions ? { captions: cloneCaptionTrackDeep(p.captions) } : {})
  })
}

function applySequenceToTopLevel(p: Project, seq: TimelineSequence): Project {
  const next: Project = {
    ...p,
    width: seq.width,
    height: seq.height,
    fps: seq.fps,
    videoTracks: seq.videoTracks.map(cloneTrackDeep),
    audioTracks: seq.audioTracks.map(cloneTrackDeep),
    clips: seq.clips.map(cloneClipDeep)
  }
  if (seq.hdr === true) next.hdr = true
  else delete next.hdr
  if (seq.frameQuantize === false) next.frameQuantize = false
  else delete next.frameQuantize
  if (seq.magneticTimeline === true) next.magneticTimeline = true
  else delete next.magneticTimeline
  if (seq.linkage === false) next.linkage = false
  else delete next.linkage
  if (seq.markers && seq.markers.length > 0) next.markers = seq.markers.map(cloneMarkerDeep)
  else delete next.markers
  if (seq.inPoint !== undefined) next.inPoint = seq.inPoint
  else delete next.inPoint
  if (seq.outPoint !== undefined) next.outPoint = seq.outPoint
  else delete next.outPoint
  if (seq.captions) next.captions = cloneCaptionTrackDeep(seq.captions)
  else delete next.captions
  return next
}

/** Keeps the active TimelineSequence entry synchronized with top-level project fields whenever 2+ timelines exist. */
export function syncActiveTimelineIntoProject(p: Project): Project {
  if (!Array.isArray(p.timelines) || p.timelines.length < 2) return p
  const activeId = p.activeTimelineId && p.timelines.some((t) => t.id === p.activeTimelineId)
    ? p.activeTimelineId
    : p.timelines[0].id
  const activeIdx = p.timelines.findIndex((t) => t.id === activeId)
  if (activeIdx < 0) return p
  const curName = p.timelines[activeIdx].name || 'Timeline 1'
  const syncedSeq = extractActiveSequenceFromProject(p, activeId, curName)
  const nextTimelines = p.timelines.map((t, i) => (i === activeIdx ? syncedSeq : t))
  return { ...p, activeTimelineId: activeId, timelines: nextTimelines }
}

/** Returns displayable timeline list + active ID even for single-timeline projects where `timelines` is omitted from JSON. */
export function getProjectTimelines(p: Project): { timelines: TimelineSequence[]; activeTimelineId: string } {
  if (Array.isArray(p.timelines) && p.timelines.length >= 2) {
    const activeId = p.activeTimelineId && p.timelines.some((t) => t.id === p.activeTimelineId)
      ? p.activeTimelineId
      : p.timelines[0].id
    return { timelines: p.timelines, activeTimelineId: activeId }
  }
  const single = extractActiveSequenceFromProject(p, p.activeTimelineId || 'MAIN-TIMELINE', 'Timeline 1')
  return { timelines: [single], activeTimelineId: single.id }
}

export function createTimelineInProject(
  p: Project,
  opts?: {
    name?: string
    width?: number
    height?: number
    fps?: number
    duplicateActive?: boolean
    switchToNew?: boolean
  }
): { project: Project; timelineId: string } {
  const baseSynced = syncActiveTimelineIntoProject(p)
  const existing = Array.isArray(baseSynced.timelines) && baseSynced.timelines.length >= 2
    ? baseSynced.timelines
    : [extractActiveSequenceFromProject(baseSynced, baseSynced.activeTimelineId || makeUuid(), 'Timeline 1')]
  const curActiveId =
    baseSynced.activeTimelineId && existing.some((t) => t.id === baseSynced.activeTimelineId)
      ? baseSynced.activeTimelineId
      : existing[0].id
  const activeSeq = existing.find((t) => t.id === curActiveId) ?? existing[0]

  const newId = makeUuid()
  const nextIdx = existing.length + 1
  const w = opts?.width ?? activeSeq.width
  const h = opts?.height ?? activeSeq.height
  const fps = opts?.fps ?? activeSeq.fps
  const defaultName = opts?.name?.trim() || `Timeline ${nextIdx}`

  let createdSeq: TimelineSequence
  if (opts?.duplicateActive) {
    const vTrackMap = new Map<string, string>()
    const aTrackMap = new Map<string, string>()
    const videoTracks = activeSeq.videoTracks.map((t) => {
      const nid = makeUuid()
      vTrackMap.set(t.id, nid)
      return { ...t, id: nid }
    })
    const audioTracks = activeSeq.audioTracks.map((t) => {
      const nid = makeUuid()
      aTrackMap.set(t.id, nid)
      return { ...t, id: nid }
    })
    const linkMap = new Map<string, string>()
    const clips = activeSeq.clips.map((c) => {
      const copy = cloneClipDeep(c)
      copy.id = makeUuid()
      copy.trackID = vTrackMap.get(c.trackID) ?? aTrackMap.get(c.trackID) ?? videoTracks[0]?.id ?? c.trackID
      if (c.linkID) {
        if (!linkMap.has(c.linkID)) linkMap.set(c.linkID, makeUuid())
        copy.linkID = linkMap.get(c.linkID)
      }
      return copy
    })
    createdSeq = cleanSequenceForSerialization({
      ...activeSeq,
      id: newId,
      name: defaultName,
      width: w,
      height: h,
      fps,
      videoTracks,
      audioTracks,
      clips,
      ...(activeSeq.markers ? { markers: activeSeq.markers.map((m) => ({ ...m, id: makeUuid() })) } : {}),
      ...(activeSeq.captions ? { captions: cloneCaptionTrackDeep(activeSeq.captions) } : {})
    })
  } else {
    const v1: Track = { id: makeUuid(), kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
    const v2: Track = { id: makeUuid(), kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
    const a1: Track = { id: makeUuid(), kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
    const a2: Track = { id: makeUuid(), kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
    createdSeq = cleanSequenceForSerialization({
      id: newId,
      name: defaultName,
      width: w,
      height: h,
      fps,
      ...(activeSeq.hdr === true ? { hdr: true } : {}),
      ...(activeSeq.frameQuantize === false ? { frameQuantize: false } : {}),
      ...(activeSeq.magneticTimeline === true ? { magneticTimeline: true } : {}),
      ...(activeSeq.linkage === false ? { linkage: false } : {}),
      videoTracks: [v1, v2],
      audioTracks: [a1, a2],
      clips: []
    })
  }

  const nextTimelines = [...existing, createdSeq]
  const switchToNew = opts?.switchToNew !== false
  const targetSeq = switchToNew ? createdSeq : activeSeq
  const nextActiveId = targetSeq.id
  const withTop = applySequenceToTopLevel(baseSynced, targetSeq)
  return {
    project: {
      ...withTop,
      timelines: nextTimelines,
      activeTimelineId: nextActiveId
    },
    timelineId: newId
  }
}

export function switchTimelineInProject(
  p: Project,
  targetTimelineId: string
): { project: Project; switched: boolean } {
  const synced = syncActiveTimelineIntoProject(p)
  if (!Array.isArray(synced.timelines) || synced.timelines.length < 2) {
    return { project: synced, switched: false }
  }
  const target = synced.timelines.find((t) => t.id === targetTimelineId)
  if (!target) return { project: synced, switched: false }
  if (synced.activeTimelineId === target.id) return { project: synced, switched: false }
  const withTop = applySequenceToTopLevel(synced, target)
  return {
    project: {
      ...withTop,
      timelines: synced.timelines,
      activeTimelineId: target.id
    },
    switched: true
  }
}

export function renameTimelineInProject(p: Project, timelineId: string, nextName: string): Project {
  const trimmed = nextName.trim()
  if (!trimmed) return p
  if (!Array.isArray(p.timelines) || p.timelines.length < 2) return p
  const synced = syncActiveTimelineIntoProject(p)
  return {
    ...synced,
    timelines: synced.timelines!.map((t) => (t.id === timelineId ? { ...t, name: trimmed } : t))
  }
}

export function deleteTimelineInProject(
  p: Project,
  timelineId: string
): { project: Project; deleted: boolean; nextActiveId?: string } {
  const synced = syncActiveTimelineIntoProject(p)
  if (!Array.isArray(synced.timelines) || synced.timelines.length < 2) {
    return { project: synced, deleted: false }
  }
  const idx = synced.timelines.findIndex((t) => t.id === timelineId)
  if (idx < 0) return { project: synced, deleted: false }
  const remaining = synced.timelines.filter((t) => t.id !== timelineId)
  const wasActive = synced.activeTimelineId === timelineId
  const nextActive = wasActive
    ? remaining[Math.min(idx, remaining.length - 1)]
    : (remaining.find((t) => t.id === synced.activeTimelineId) ?? remaining[0])

  const withTop = applySequenceToTopLevel(synced, nextActive)
  if (remaining.length < 2) {
    delete withTop.timelines
    delete withTop.activeTimelineId
    return { project: withTop, deleted: true, nextActiveId: nextActive.id }
  }
  return {
    project: {
      ...withTop,
      timelines: remaining,
      activeTimelineId: nextActive.id
    },
    deleted: true,
    nextActiveId: nextActive.id
  }
}

/** Strips default-valued sparse Phase 1 & Phase 2 fields so `.room` JSON stays 100% lossless and byte-clean. */
export function cleanProjectForSerialization(p: Project): Project {
  const synced = syncActiveTimelineIntoProject(p)
  const out: Project = {
    ...synced,
    clips: synced.clips.map(cleanClipForSerialization)
  }
  if (out.hdr !== true) delete out.hdr
  if (out.frameQuantize !== false) delete out.frameQuantize
  if (out.magneticTimeline !== true) delete out.magneticTimeline
  if (out.linkage !== false) delete out.linkage
  if (out.proxyEnabled !== true) delete out.proxyEnabled
  if (Array.isArray(out.assets) && out.assets.some((a) => a.proxyPath !== undefined && !a.proxyPath.trim())) {
    out.assets = out.assets.map((a) => {
      if (a.proxyPath !== undefined && !a.proxyPath.trim()) {
        const copy = { ...a }
        delete copy.proxyPath
        return copy
      }
      return a
    })
  }
  if (Array.isArray(out.timelines) && out.timelines.length >= 2) {
    out.timelines = out.timelines.map(cleanSequenceForSerialization)
    if (!out.activeTimelineId || !out.timelines.some((t) => t.id === out.activeTimelineId)) {
      out.activeTimelineId = out.timelines[0].id
    }
  } else {
    delete out.timelines
    delete out.activeTimelineId
  }
  return out
}

export function serializeRoomDocument(p: Project, pretty = false): string {
  const clean = cleanProjectForSerialization(p)
  return pretty ? JSON.stringify({ version: 1, project: clean }, null, 2) + '\n' : JSON.stringify({ version: 1, project: clean })
}

function quantizeTimeForProject(p: Pick<Project, 'fps' | 'frameQuantize'>, sec: number): number {
  const clamped = Number.isFinite(sec) ? Math.max(0, sec) : 0
  return isFrameQuantizeEnabled(p) ? snapToFrame(clamped, p.fps) : clamped
}

export function isTrackLocked(p: Project, trackID: string): boolean {
  const vt = p.videoTracks.find((t) => t.id === trackID)
  if (vt) return vt.locked
  const at = p.audioTracks.find((t) => t.id === trackID)
  if (at) return at.locked
  return false
}

export function clampClipFades(c: Clip): Clip {
  const fadeIn = Math.min(Math.max(0, c.fadeIn), c.duration)
  const fadeOut = Math.min(Math.max(0, c.fadeOut), Math.max(0, c.duration - fadeIn))
  return { ...c, fadeIn, fadeOut }
}

// ---------- Exact Editroom SpeedRamp math (24-segment Simpson + 40-step bisection) ----------

function safeSpeed(v: number): number {
  return Number.isFinite(v) && v > 0.01 ? v : 0.01
}

function logSmoothBlend(a: number, b: number, u: number): number {
  const clamped = Math.max(0, Math.min(1, u))
  const e = clamped * clamped * (3 - 2 * clamped)
  const sa = safeSpeed(a)
  const sb = safeSpeed(b)
  return Math.exp(Math.log(sa) + (Math.log(sb) - Math.log(sa)) * e)
}

export function speedRampHasCurve(ramp: SpeedRamp | undefined): boolean {
  return Boolean(ramp && Array.isArray(ramp.curvePoints) && ramp.curvePoints.length >= 2)
}

export function speedRampCurveDomain(ramp: SpeedRamp): { s0: number; span: number } {
  const s0 = Number.isFinite(ramp.inFrom) ? ramp.inFrom : 0
  const s1 = Number.isFinite(ramp.outTo) ? ramp.outTo : s0 + 1
  return { s0, span: Math.max(1e-4, s1 - s0) }
}

const BUILTIN_SPEED_CURVE_PRESETS: Readonly<Record<string, ReadonlyArray<SpeedCurvePoint>>> = {
  montage: [
    { timeNorm: 0.0, speed: 0.6, smooth: true },
    { timeNorm: 0.28, speed: 2.8, smooth: true },
    { timeNorm: 0.72, speed: 2.8, smooth: true },
    { timeNorm: 1.0, speed: 0.6, smooth: true }
  ],
  hero: [
    { timeNorm: 0.0, speed: 2.5, smooth: true },
    { timeNorm: 0.35, speed: 0.4, smooth: true },
    { timeNorm: 0.65, speed: 0.4, smooth: true },
    { timeNorm: 1.0, speed: 2.5, smooth: true }
  ],
  bullet: [
    { timeNorm: 0.0, speed: 3.5, smooth: true },
    { timeNorm: 0.25, speed: 0.25, smooth: true },
    { timeNorm: 0.75, speed: 0.25, smooth: true },
    { timeNorm: 1.0, speed: 3.5, smooth: true }
  ],
  jump_cut: [
    { timeNorm: 0.0, speed: 1.0, smooth: false },
    { timeNorm: 0.33, speed: 3.0, smooth: false },
    { timeNorm: 0.66, speed: 0.5, smooth: false },
    { timeNorm: 1.0, speed: 2.0, smooth: false }
  ],
  flash_in: [
    { timeNorm: 0.0, speed: 4.0, smooth: true },
    { timeNorm: 0.35, speed: 1.0, smooth: true },
    { timeNorm: 1.0, speed: 1.0, smooth: true }
  ],
  flash_out: [
    { timeNorm: 0.0, speed: 1.0, smooth: true },
    { timeNorm: 0.65, speed: 1.0, smooth: true },
    { timeNorm: 1.0, speed: 4.0, smooth: true }
  ]
}

export function buildSpeedRampFromPreset(
  preset: string,
  sourceStart = 0,
  sourceSpan = 1.0
): SpeedRamp {
  const pts = BUILTIN_SPEED_CURVE_PRESETS[preset] ?? BUILTIN_SPEED_CURVE_PRESETS.montage
  const span = Math.max(0.1, sourceSpan)
  return {
    inFrom: sourceStart,
    inTo: sourceStart + span * 0.25,
    outFrom: sourceStart + span * 0.75,
    outTo: sourceStart + span,
    startSpeed: pts[0].speed,
    endSpeed: pts[pts.length - 1].speed,
    preset: preset in BUILTIN_SPEED_CURVE_PRESETS ? preset : 'montage',
    curvePoints: pts.map((p) => ({ ...p }))
  }
}

export function speedRampSpeedAt(ramp: SpeedRamp, s: number, mid: number): number {
  if (speedRampHasCurve(ramp)) {
    const pts = [...ramp.curvePoints!].sort((a, b) => a.timeNorm - b.timeNorm)
    const { s0, span } = speedRampCurveDomain(ramp)
    const u = Math.max(0, Math.min(1, (s - s0) / span))
    if (u <= pts[0].timeNorm) return safeSpeed(pts[0].speed)
    if (u >= pts[pts.length - 1].timeNorm) return safeSpeed(pts[pts.length - 1].speed)
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]
      const b = pts[i + 1]
      if (u <= b.timeNorm + 1e-12) {
        const dt = b.timeNorm - a.timeNorm
        if (dt <= 1e-9) return safeSpeed(b.speed)
        const frac = Math.max(0, Math.min(1, (u - a.timeNorm) / dt))
        if (a.smooth || b.smooth) {
          return logSmoothBlend(a.speed, b.speed, frac)
        }
        return safeSpeed(a.speed + (b.speed - a.speed) * frac)
      }
    }
    return safeSpeed(pts[pts.length - 1].speed)
  }
  const m = safeSpeed(mid)
  if (s < ramp.inTo) {
    if (s <= ramp.inFrom) return safeSpeed(ramp.startSpeed)
    const denom = ramp.inTo - ramp.inFrom
    if (denom <= 1e-9) return m
    return logSmoothBlend(ramp.startSpeed, m, (s - ramp.inFrom) / denom)
  }
  if (s > ramp.outFrom) {
    if (s >= ramp.outTo) return safeSpeed(ramp.endSpeed)
    const denom = ramp.outTo - ramp.outFrom
    if (denom <= 1e-9) return safeSpeed(ramp.endSpeed)
    return logSmoothBlend(m, ramp.endSpeed, (s - ramp.outFrom) / denom)
  }
  return m
}

function speedRampPiece(ramp: SpeedRamp, a: number, b: number, mid: number): number {
  if (b <= a) return 0
  const epsIn = Math.min(1e-9, (b - a) * 1e-4)
  const va = speedRampSpeedAt(ramp, a + epsIn, mid)
  const vb = speedRampSpeedAt(ramp, b - epsIn, mid)
  const vm = speedRampSpeedAt(ramp, (a + b) * 0.5, mid)
  if (Math.abs(va - vb) < 1e-12 && Math.abs(va - vm) < 1e-12) {
    return (b - a) / va
  }
  const n = 24
  const h = (b - a) / n
  let sum = 1 / va + 1 / vb
  for (let i = 1; i < n; i++) {
    sum += (i % 2 === 0 ? 2 : 4) / speedRampSpeedAt(ramp, a + i * h, mid)
  }
  return (sum * h) / 3
}

function speedRampMarks(ramp: SpeedRamp): number[] {
  if (speedRampHasCurve(ramp)) {
    const { s0, span } = speedRampCurveDomain(ramp)
    return [...ramp.curvePoints!]
      .sort((a, b) => a.timeNorm - b.timeNorm)
      .map((p) => s0 + Math.max(0, Math.min(1, p.timeNorm)) * span)
  }
  return [ramp.inFrom, ramp.inTo, ramp.outFrom, ramp.outTo]
}

export function speedRampSpan(ramp: SpeedRamp, s0: number, s1: number, mid: number): number {
  if (s1 < s0) return -speedRampSpan(ramp, s1, s0, mid)
  const marks = [...speedRampMarks(ramp), s1].sort((x, y) => x - y)
  let total = 0
  let a = s0
  for (const m of marks) {
    if (m <= a) continue
    const b = Math.min(m, s1)
    total += speedRampPiece(ramp, a, b, mid)
    a = b
    if (a >= s1) break
  }
  return total
}

function speedRampSolve(ramp: SpeedRamp, a: number, b: number, time: number, mid: number): number {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) * 0.5
    if (Math.abs(speedRampSpan(ramp, a, a + (b - a) * m, mid)) < time) lo = m
    else hi = m
  }
  return a + (b - a) * ((lo + hi) * 0.5)
}

export function speedRampSourceAt(ramp: SpeedRamp, s0: number, dt: number, mid: number): number {
  if (Math.abs(dt) < 1e-12) return s0
  const forward = dt > 0
  let left = Math.abs(dt)
  let a = s0
  const rawMarks = speedRampMarks(ramp)
  const stops = forward
    ? rawMarks.filter((m) => m > s0).sort((x, y) => x - y)
    : rawMarks.filter((m) => m < s0).sort((x, y) => y - x)

  for (const m of stops) {
    const t = Math.abs(speedRampSpan(ramp, a, m, mid))
    if (t >= left) return speedRampSolve(ramp, a, m, left, mid)
    left -= t
    a = m
  }
  const v = speedRampSpeedAt(ramp, forward ? a + 1e-9 : a - 1e-9, mid)
  return a + (forward ? 1 : -1) * left * v
}

export function speedRampMirrored(ramp: SpeedRamp, assetLength: number): SpeedRamp {
  return {
    inFrom: assetLength - ramp.outTo,
    inTo: assetLength - ramp.outFrom,
    outFrom: assetLength - ramp.inTo,
    outTo: assetLength - ramp.inFrom,
    startSpeed: ramp.endSpeed,
    endSpeed: ramp.startSpeed,
    ...(ramp.preset ? { preset: ramp.preset } : {}),
    ...(ramp.curvePoints
      ? {
          curvePoints: [...ramp.curvePoints]
            .map((p) => ({ ...p, timeNorm: Number(Math.max(0, Math.min(1, 1 - p.timeNorm)).toFixed(6)) }))
            .sort((a, b) => a.timeNorm - b.timeNorm)
        }
      : {})
  }
}

export function clipPlaysSource(c: Clip): boolean {
  return (c.kind === 'video' || c.kind === 'audio') && !c.freeze
}

export function clipSourceTimeAt(c: Clip, timelineSec: number): number {
  if (!clipPlaysSource(c)) return c.sourceStart
  const dt = timelineSec - c.start
  if (c.ramp) return speedRampSourceAt(c.ramp, c.sourceStart, dt, safeSpeed(c.speed))
  return c.sourceStart + dt * safeSpeed(c.speed)
}

export function clipSourceLength(c: Clip): number {
  if (!clipPlaysSource(c)) return c.duration * safeSpeed(c.speed)
  if (c.ramp) return Math.max(0, clipSourceTimeAt(c, c.start + c.duration) - c.sourceStart)
  return Math.max(0, c.duration * safeSpeed(c.speed))
}

export function clipDisplaySourceTimeAt(
  c: Clip,
  assetDuration: number | undefined,
  timelineSec: number
): number {
  const src = clipSourceTimeAt(c, timelineSec)
  if (c.reversed && assetDuration && assetDuration > 0) {
    return Math.max(0, Math.min(assetDuration, assetDuration - src))
  }
  return Math.max(0, src)
}

export function retimeClipDuration(
  c: Clip,
  nextSpeed: number,
  nextRamp: SpeedRamp | undefined,
  fps: number
): number {
  const minDur = 1 / Math.max(1, fps || 30)
  if (!clipPlaysSource(c)) return Math.max(minDur, c.duration)
  const srcLen = Math.max(1e-4, clipSourceLength(c))
  const sp = Math.max(0.05, Math.min(100, nextSpeed))
  const rawDur = nextRamp
    ? speedRampSpan(nextRamp, c.sourceStart, c.sourceStart + srcLen, sp)
    : srcLen / sp
  return Math.max(minDur, Number.isFinite(rawDur) ? rawDur : c.duration)
}

export function expandLinkedClipIds(
  p: Project,
  ids: Iterable<string>,
  includeLocked = false
): Set<string> {
  const seed = new Set(ids)
  const out = new Set<string>()
  const linkIds = new Set<string>()
  for (const c of p.clips) {
    if (!seed.has(c.id)) continue
    if (!includeLocked && isTrackLocked(p, c.trackID)) continue
    out.add(c.id)
    if (c.linkID) linkIds.add(c.linkID)
  }
  if (linkIds.size > 0) {
    for (const c of p.clips) {
      if (c.linkID && linkIds.has(c.linkID)) {
        if (!includeLocked && isTrackLocked(p, c.trackID)) continue
        out.add(c.id)
      }
    }
  }
  return out
}

export function ensureUnlockedTrack(
  p: Project,
  kind: 'video' | 'audio',
  preferredTrackId?: string
): { project: Project; trackId: string } {
  const list = kind === 'video' ? p.videoTracks : p.audioTracks
  if (preferredTrackId) {
    const pref = list.find((t) => t.id === preferredTrackId && !t.locked)
    if (pref) return { project: p, trackId: pref.id }
  }
  const existing = list.find((t) => !t.locked)
  if (existing) return { project: p, trackId: existing.id }
  const created: Track = {
    id: makeUuid(),
    kind,
    hidden: false,
    muted: false,
    gainDB: 0,
    solo: false,
    locked: false,
    duckDB: -12
  }
  const nextProj: Project =
    kind === 'video'
      ? { ...p, videoTracks: [...p.videoTracks, created] }
      : { ...p, audioTracks: [...p.audioTracks, created] }
  return { project: nextProj, trackId: created.id }
}

export function hasClipFreeCropFreedom(c: Pick<Clip, 'mask' | 'masks' | 'flexCrop'>): boolean {
  if (c.mask?.on) return true
  if (c.masks?.some((m) => m.enabled)) return true
  const fc = c.flexCrop
  if (!fc) return false
  return fc.top > 1e-4 || fc.bottom > 1e-4 || fc.left > 1e-4 || fc.right > 1e-4 || (fc.cornerRadius ?? 0) > 1e-4
}

export function clampTransformOffsets(tf: ClipTransform, hasMask = false): ClipTransform {
  const scale = Math.max(0.1, tf.scale || 1)
  if (hasMask || scale <= 1.0001) {
    const clampFull = (v: number): number => Number(Math.max(-1, Math.min(1, v)).toFixed(4))
    const next: ClipTransform = {
      ...tf,
      scale,
      x: clampFull(tf.x || 0),
      y: clampFull(tf.y || 0)
    }
    if (next.flipH !== true) delete next.flipH
    if (next.flipV !== true) delete next.flipV
    if (tf.xMove) next.xMove = { ...tf.xMove, from: clampFull(tf.xMove.from) }
    if (tf.yMove) next.yMove = { ...tf.yMove, from: clampFull(tf.yMove.from) }
    return next
  }
  const maxOff = (scale - 1) * 0.5
  const clampVal = (v: number): number => Math.max(-maxOff, Math.min(maxOff, v))
  const next: ClipTransform = {
    ...tf,
    scale,
    x: Number(clampVal(tf.x || 0).toFixed(4)),
    y: Number(clampVal(tf.y || 0).toFixed(4))
  }
  if (next.flipH !== true) delete next.flipH
  if (next.flipV !== true) delete next.flipV
  if (tf.xMove) next.xMove = { ...tf.xMove, from: Number(clampVal(tf.xMove.from).toFixed(4)) }
  if (tf.yMove) next.yMove = { ...tf.yMove, from: Number(clampVal(tf.yMove.from).toFixed(4)) }
  return next
}

// ---------- ZoomMove / AxisMove keyframe fit & shift on trim/split ----------

function fitCurveMove<T extends ZoomMove | AxisMove>(mv: T, length: number): T {
  const L = Math.max(0, length)
  const clamp = (v: number): number => Math.min(Math.max(v, 0), L)
  const p1 = clamp(mv.p1)
  const p2 = Math.max(p1, clamp(mv.p2))
  const p3 = Math.max(p2, clamp(mv.p3))
  const p4 = Math.max(p3, clamp(mv.p4))
  return { ...mv, mode: normalizeMoveMode(mv.mode), p1, p2, p3, p4 }
}

function shiftCurveMove<T extends ZoomMove | AxisMove>(mv: T, delta: number, length: number): T {
  return fitCurveMove(
    { ...mv, p1: mv.p1 - delta, p2: mv.p2 - delta, p3: mv.p3 - delta, p4: mv.p4 - delta },
    length
  )
}

export function fitClipTransform(tf: ClipTransform | undefined, length: number): ClipTransform | undefined {
  if (!tf) return undefined
  if (!tf.zoom && !tf.xMove && !tf.yMove) return { ...tf }
  return {
    ...tf,
    zoom: tf.zoom ? fitCurveMove(tf.zoom, length) : undefined,
    xMove: tf.xMove ? fitCurveMove(tf.xMove, length) : undefined,
    yMove: tf.yMove ? fitCurveMove(tf.yMove, length) : undefined
  }
}

export function shiftClipTransform(
  tf: ClipTransform | undefined,
  delta: number,
  length: number
): ClipTransform | undefined {
  if (!tf) return undefined
  if (!tf.zoom && !tf.xMove && !tf.yMove) return { ...tf }
  return {
    ...tf,
    zoom: tf.zoom ? shiftCurveMove(tf.zoom, delta, length) : undefined,
    xMove: tf.xMove ? shiftCurveMove(tf.xMove, delta, length) : undefined,
    yMove: tf.yMove ? shiftCurveMove(tf.yMove, delta, length) : undefined
  }
}

// ---------- Wave 2 Cubic Bezier Keyframe de Casteljau Splitting & Normalization (self-contained for Node 22 strip-types) ----------

const PROJECT_TRANSITION_ALIASES: Readonly<Record<string, TransitionKind>> = {
  dissolve: 'dissolve',
  diptoblack: 'dipToBlack',
  dip_to_black: 'dipToBlack',
  wipe: 'wipe',
  whippanleft: 'whipPanLeft',
  whip_pan_left: 'whipPanLeft',
  whippanright: 'whipPanRight',
  whip_pan_right: 'whipPanRight',
  anticipationzoom: 'anticipationZoom',
  anticipation_zoom: 'anticipationZoom',
  impactshake: 'impactShake',
  impact_shake: 'impactShake',
  rackfocus: 'rackFocus',
  rack_focus: 'rackFocus',
  burndissolve: 'burnDissolve',
  burn_dissolve: 'burnDissolve',
  pagecurl: 'pageCurl',
  page_curl: 'pageCurl',
  glitchcut: 'glitchCut',
  glitch_cut: 'glitchCut',
  flashwhite: 'flashWhite',
  flash_white: 'flashWhite',
  zoomblur: 'zoomBlur',
  zoom_blur: 'zoomBlur',
  slideleft: 'slideLeft',
  slide_left: 'slideLeft',
  slideup: 'slideUp',
  slide_up: 'slideUp',
  iriscircle: 'irisCircle',
  iris_circle: 'irisCircle',
  wiperight: 'wipeRight',
  wipe_right: 'wipeRight',
  wipeup: 'wipeUp',
  wipe_up: 'wipeUp',
  wipedown: 'wipeDown',
  wipe_down: 'wipeDown',
  diagonalwipe: 'diagonalWipe',
  diagonal_wipe: 'diagonalWipe',
  slideright: 'slideRight',
  slide_right: 'slideRight',
  slidedown: 'slideDown',
  slide_down: 'slideDown',
  zoomout: 'zoomOut',
  zoom_out: 'zoomOut',
  spinblur: 'spinBlur',
  spin_blur: 'spinBlur',
  crosszoom: 'crossZoom',
  cross_zoom: 'crossZoom',
  lightleakcut: 'lightLeakCut',
  light_leak_cut: 'lightLeakCut',
  lumafade: 'lumaFade',
  luma_fade: 'lumaFade',
  pixelatecut: 'pixelateCut',
  pixelate_cut: 'pixelateCut',
  splithorizontal: 'splitHorizontal',
  split_horizontal: 'splitHorizontal',
  splitvertical: 'splitVertical',
  split_vertical: 'splitVertical',
  diamondiris: 'diamondIris',
  diamond_iris: 'diamondIris',
  rgbglitchcut: 'rgbGlitchCut',
  rgb_glitch_cut: 'rgbGlitchCut'
}

export function normalizeProjectTransitionKind(raw: unknown): TransitionKind {
  const key = String(raw || '').trim().toLowerCase()
  return PROJECT_TRANSITION_ALIASES[key] ?? 'dissolve'
}

function kfCubicAt(p0: number, p1: number, p2: number, p3: number, s: number): number {
  const mt = 1 - s
  return mt * mt * mt * p0 + 3 * mt * mt * s * p1 + 3 * mt * s * s * p2 + s * s * s * p3
}

function kfCubicDeriv(p0: number, p1: number, p2: number, p3: number, s: number): number {
  const mt = 1 - s
  return 3 * mt * mt * (p1 - p0) + 6 * mt * s * (p2 - p1) + 3 * s * s * (p3 - p2)
}

function kfSegmentHandles(a: KeyframePoint, b: KeyframePoint): { p1: [number, number]; p2: [number, number] } {
  switch (a.easing ?? 'linear') {
    case 'ease_in':
      return { p1: [0.42, 0], p2: [1, 1] }
    case 'ease_out':
      return { p1: [0, 0], p2: [0.58, 1] }
    case 'ease_in_out':
      return { p1: [0.42, 0], p2: [0.58, 1] }
    case 'bezier':
      return {
        p1: a.handleOut ? [Math.max(0, Math.min(1, a.handleOut[0])), a.handleOut[1]] : [0.33, 0.33],
        p2: b.handleIn ? [Math.max(0, Math.min(1, b.handleIn[0])), b.handleIn[1]] : [0.67, 0.67]
      }
    case 'linear':
    default:
      return { p1: [1 / 3, 1 / 3], p2: [2 / 3, 2 / 3] }
  }
}

function kfSolveParamForX(x1: number, x2: number, targetX: number): number {
  if (targetX <= 0) return 0
  if (targetX >= 1) return 1
  let s = targetX
  for (let i = 0; i < 8; i++) {
    const err = kfCubicAt(0, x1, x2, 1, s) - targetX
    if (Math.abs(err) < 1e-11) return s
    const dx = kfCubicDeriv(0, x1, x2, 1, s)
    if (Math.abs(dx) < 1e-11) break
    const next = s - err / dx
    if (next < 0 || next > 1) break
    s = next
  }
  let lo = 0
  let hi = 1
  for (let i = 0; i < 52; i++) {
    const mid = (lo + hi) * 0.5
    const x = kfCubicAt(0, x1, x2, 1, mid)
    if (Math.abs(x - targetX) < 1e-12) return mid
    if (x < targetX) lo = mid
    else hi = mid
  }
  return (lo + hi) * 0.5
}

function splitClipKeyframeTrack(
  points: readonly KeyframePoint[],
  splitLocalTime: number
): { left: KeyframePoint[]; right: KeyframePoint[] } {
  if (points.length === 0) return { left: [], right: [] }
  const sorted = [...points].sort((a, b) => a.time - b.time)
  const eps = 1e-7
  if (splitLocalTime <= sorted[0].time + eps) {
    return {
      left: [{ ...sorted[0], time: Math.min(splitLocalTime, sorted[0].time), handleIn: undefined, handleOut: undefined }],
      right: sorted.map((p) => ({ ...p, time: Math.max(0, p.time - splitLocalTime) }))
    }
  }
  if (splitLocalTime >= sorted[sorted.length - 1].time - eps) {
    const last = sorted[sorted.length - 1]
    return {
      left: sorted.map((p) => ({ ...p })),
      right: [{ ...last, time: 0, handleIn: undefined, handleOut: undefined }]
    }
  }
  const left: KeyframePoint[] = []
  const right: KeyframePoint[] = []
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]
    if (Math.abs(cur.time - splitLocalTime) <= eps) {
      left.push({ ...cur, time: splitLocalTime, handleOut: undefined })
      right.push({ ...cur, time: 0, handleIn: undefined })
      for (let j = i + 1; j < sorted.length; j++) {
        right.push({ ...sorted[j], time: Math.max(0, sorted[j].time - splitLocalTime) })
      }
      return { left, right }
    }
    if (cur.time < splitLocalTime) {
      const next = sorted[i + 1]
      if (next && next.time > splitLocalTime + eps) {
        const dt = next.time - cur.time
        const dv = next.value - cur.value
        const u = dt > 1e-12 ? Math.max(0, Math.min(1, (splitLocalTime - cur.time) / dt)) : 0.5
        const { p1, p2 } = kfSegmentHandles(cur, next)
        const s = kfSolveParamForX(p1[0], p2[0], u)
        const lerp2 = (p: [number, number], q: [number, number], t: number): [number, number] => [
          p[0] + (q[0] - p[0]) * t,
          p[1] + (q[1] - p[1]) * t
        ]
        const Q0 = lerp2([0, 0], p1, s)
        const Q1 = lerp2(p1, p2, s)
        const Q2 = lerp2(p2, [1, 1], s)
        const R0 = lerp2(Q0, Q1, s)
        const R1 = lerp2(Q1, Q2, s)
        const S0 = lerp2(R0, R1, s)
        const splitVal = cur.value + S0[1] * dv
        const isLinear = (cur.easing ?? 'linear') === 'linear' && !cur.handleOut && !next.handleIn
        if (isLinear || Math.abs(dv) < 1e-12) {
          left.push({ ...cur, easing: 'linear', handleOut: undefined }, { time: splitLocalTime, value: splitVal, easing: 'linear' })
          right.push({ time: 0, value: splitVal, easing: 'linear' }, { ...next, time: next.time - splitLocalTime, handleIn: undefined })
        } else {
          const lx = Math.max(1e-12, S0[0])
          const rx = Math.max(1e-12, 1 - S0[0])
          const ly = S0[1]
          const ry = 1 - S0[1]
          const leftOvershoot = Math.abs(ly) <= 1e-6 && (Math.abs(Q0[1]) > 1e-6 || Math.abs(R0[1]) > 1e-6)
          const rightOvershoot = Math.abs(ry) <= 1e-6 && (Math.abs(R1[1] - S0[1]) > 1e-6 || Math.abs(Q2[1] - S0[1]) > 1e-6)
          const clampH = (v: number): number => Math.max(-50, Math.min(50, v))
          const safeLy = Math.abs(ly) > 1e-6 ? ly : leftOvershoot ? (Q0[1] >= 0 ? 1e-4 : -1e-4) : 0
          const safeRy = Math.abs(ry) > 1e-6 ? ry : rightOvershoot ? (Q2[1] - S0[1] >= 0 ? 1e-4 : -1e-4) : 0
          const adjLeftSplitVal = leftOvershoot ? cur.value + safeLy * dv : splitVal
          const adjRightSplitVal = rightOvershoot ? next.value - safeRy * dv : splitVal
          const leftOut: [number, number] = safeLy !== 0 ? [Q0[0] / lx, clampH(Q0[1] / safeLy)] : [1 / 3, 1 / 3]
          const leftIn: [number, number] = safeLy !== 0 ? [R0[0] / lx, clampH(R0[1] / safeLy)] : [2 / 3, 2 / 3]
          const rightOut: [number, number] =
            safeRy !== 0 ? [(R1[0] - S0[0]) / rx, clampH((R1[1] - (rightOvershoot ? 1 - safeRy : S0[1])) / safeRy)] : [1 / 3, 1 / 3]
          const rightIn: [number, number] =
            safeRy !== 0 ? [(Q2[0] - S0[0]) / rx, clampH((Q2[1] - (rightOvershoot ? 1 - safeRy : S0[1])) / safeRy)] : [2 / 3, 2 / 3]
          left.push(
            { ...cur, easing: 'bezier', handleOut: leftOut },
            { time: splitLocalTime, value: adjLeftSplitVal, easing: 'linear', handleIn: leftIn, handleOut: undefined }
          )
          right.push(
            { time: 0, value: adjRightSplitVal, easing: 'bezier', handleIn: undefined, handleOut: rightOut },
            { ...next, time: next.time - splitLocalTime, handleIn: rightIn }
          )
        }
        for (let j = i + 2; j < sorted.length; j++) {
          right.push({ ...sorted[j], time: Math.max(0, sorted[j].time - splitLocalTime) })
        }
        return { left, right }
      }
      left.push({ ...cur })
    }
  }
  return { left, right }
}

export function shiftClipKeyframesHead(
  keyframes: Record<string, KeyframePoint[]> | undefined,
  deltaSec: number
): Record<string, KeyframePoint[]> | undefined {
  if (!keyframes || Math.abs(deltaSec) <= 1e-7) return keyframes
  if (deltaSec < 0) {
    // Extended head earlier: shift all existing keyframes right by |deltaSec|
    const out: Record<string, KeyframePoint[]> = {}
    for (const [k, pts] of Object.entries(keyframes)) {
      if (Array.isArray(pts) && pts.length > 0) {
        out[k] = pts.map((p) => ({ ...p, time: Math.max(0, p.time - deltaSec) }))
      }
    }
    return Object.keys(out).length > 0 ? out : undefined
  }
  const out: Record<string, KeyframePoint[]> = {}
  for (const [k, pts] of Object.entries(keyframes)) {
    if (!Array.isArray(pts) || pts.length === 0) continue
    const res = splitClipKeyframeTrack(pts, deltaSec)
    if (res.right.length > 0) out[k] = res.right
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function fitClipKeyframesTail(
  keyframes: Record<string, KeyframePoint[]> | undefined,
  newDuration: number
): Record<string, KeyframePoint[]> | undefined {
  if (!keyframes) return undefined
  const out: Record<string, KeyframePoint[]> = {}
  for (const [k, pts] of Object.entries(keyframes)) {
    if (!Array.isArray(pts) || pts.length === 0) continue
    const res = splitClipKeyframeTrack(pts, newDuration)
    if (res.left.length > 0) out[k] = res.left
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function trimClipHeadTo(c: Clip, newStart: number): Clip {
  const oldEnd = c.start + c.duration
  const clampedStart = Math.max(0, Math.min(oldEnd - 1e-4, newStart))
  const delta = clampedStart - c.start
  const nextDur = Math.max(1e-4, oldEnd - clampedStart)
  const nextSource = clipPlaysSource(c) ? Math.max(0, clipSourceTimeAt(c, clampedStart)) : c.sourceStart
  const nextKeyframes = c.keyframes ? shiftClipKeyframesHead(c.keyframes, delta) : undefined
  return clampClipFades({
    ...c,
    start: clampedStart,
    duration: nextDur,
    sourceStart: nextSource,
    transform: shiftClipTransform(c.transform, delta, nextDur),
    ...(c.keyframes ? { keyframes: nextKeyframes } : {})
  })
}

export function trimClipTailTo(c: Clip, newEnd: number): Clip {
  const nextDur = Math.max(1e-4, newEnd - c.start)
  const nextKeyframes = c.keyframes ? fitClipKeyframesTail(c.keyframes, nextDur) : undefined
  return clampClipFades({
    ...c,
    duration: nextDur,
    transform: fitClipTransform(c.transform, nextDur),
    ...(c.keyframes ? { keyframes: nextKeyframes } : {})
  })
}

export function normalizeMediaFolderDiskPath(diskPath?: string): string | undefined {
  if (typeof diskPath !== 'string') return undefined
  const trimmed = diskPath.trim().replace(/\\/g, '/')
  if (!trimmed) return undefined
  if (trimmed === '/' || /^[A-Za-z]:\/?$/.test(trimmed)) {
    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
  }
  return trimmed.replace(/\/+$/, '')
}

/**
 * Creates a reversed twin of `clip` (1:1 Editroom `Clip.reversedFrom` / C++ `Clip::reversed_from`),
 * mirroring `sourceStart` and absolute-second `SpeedRamp` anchors against `assetDuration` when provided,
 * swapping fade-in/out & curves, and clearing `linkID` to avoid accidental partner drift.
 */
export function clipReversedFrom(clip: Clip, assetDuration?: number, newId?: string): Clip {
  const copy = cloneClipDeep(clip)
  copy.id = newId || makeUuid()
  copy.reversed = !clip.reversed
  copy.reversedFrom = clip.id
  copy.linkID = undefined

  // Swap fade in/out durations and curves so visual/audio envelope reverses symmetrically
  const prevFadeIn = copy.fadeIn
  const prevFadeInCurve = copy.fadeInCurve
  copy.fadeIn = copy.fadeOut
  copy.fadeOut = prevFadeIn
  copy.fadeInCurve = copy.fadeOutCurve
  copy.fadeOutCurve = prevFadeInCurve

  if (clipPlaysSource(clip) && typeof assetDuration === 'number' && Number.isFinite(assetDuration) && assetDuration > 0) {
    const srcLen = clipSourceLength(clip)
    const mirroredStart = assetDuration - (clip.sourceStart + srcLen)
    copy.sourceStart = Math.max(0, Math.min(assetDuration, mirroredStart))
    if (copy.ramp) {
      copy.ramp = speedRampMirrored(copy.ramp, assetDuration)
    }
  } else if (copy.ramp) {
    // Without assetDuration we cannot mirror absolute source-second anchors; preserve anchors and swap endpoint speeds
    copy.ramp = {
      ...copy.ramp,
      startSpeed: copy.ramp.endSpeed,
      endSpeed: copy.ramp.startSpeed
    }
  }
  return clampClipFades(copy)
}

/**
 * Crops a project timeline to `[startSec, endSec]` (1:1 Editroom `Project.croppedTo` / C++ `Project::cropped_to`),
 * trimming intersecting clips while preserving absolute-second `SpeedRamp` anchors & `ZoomMove`/`AxisMove` keyframes,
 * shifting all clips/markers/captions to start at `t = 0`, and cleaning orphaned `linkID`s.
 */
export function cropProjectToRange(project: Project, startSec: number, endSec: number): Project {
  const lo = Math.max(0, Number.isFinite(startSec) ? startSec : 0)
  const hi = Number.isFinite(endSec) ? endSec : lo
  const eps = 1e-5
  if (hi <= lo + eps) return project

  const keptClips: Clip[] = []
  for (const orig of project.clips) {
    const cStart = orig.start
    const cEnd = orig.start + orig.duration
    if (cEnd <= lo + eps || cStart >= hi - eps) continue
    let c = cloneClipDeep(orig)
    const cutHead = cStart < lo - eps
    const cutTail = cEnd > hi + eps

    // trimClipHeadTo / trimClipTailTo update sourceStart, duration, fades, and ZoomMove/AxisMove;
    // SpeedRamp anchors live in absolute source-media seconds and must be preserved verbatim (matching C++ Project::cropped_to).
    if (cutHead) {
      c = trimClipHeadTo(c, lo)
      c.transitionIn = undefined
    }
    if (cutTail) {
      c = trimClipTailTo(c, hi)
    }

    c.start = Math.max(0, c.start - lo)
    keptClips.push(c)
  }

  // Drop orphaned linkIDs when a linked partner fell outside the cropped range
  const linkCounts = new Map<string, number>()
  for (const c of keptClips) {
    if (c.linkID) linkCounts.set(c.linkID, (linkCounts.get(c.linkID) ?? 0) + 1)
  }
  const finalClips = keptClips.map((c) =>
    c.linkID && (linkCounts.get(c.linkID) ?? 0) <= 1 ? { ...c, linkID: undefined } : c
  )

  const nextMarkers = project.markers
    ? project.markers
        .filter((m) => m.time >= lo - eps && m.time <= hi + eps)
        .map((m) => ({ ...m, time: Math.max(0, m.time - lo) }))
    : undefined

  const nextCaptions = project.captions
    ? {
        ...project.captions,
        overrides: project.captions.overrides
          ? project.captions.overrides
              .filter((o) => o.time >= lo - eps && o.time <= hi + eps)
              .map((o) => withCaptionOverrideTime(o, Math.max(0, o.time - lo)))
          : undefined
      }
    : undefined

  return {
    ...project,
    clips: finalClips,
    inPoint: undefined,
    outPoint: undefined,
    croppedTo: [lo, hi],
    ...(nextMarkers ? { markers: nextMarkers } : {}),
    ...(nextCaptions ? { captions: nextCaptions } : {})
  }
}

export type LocalBrainSlotIntent =
  | 'auto_edit'
  | 'choreograph'
  | 'beat_sync'
  | 'keep_only'
  | 'take_out'
  | 'reorder'
  | 'grade'
  | 'captions'
  | 'title'
  | 'zoom'
  | 'ramp'
  | 'sfx'
  | 'unknown'

export interface ValidatedLocalBrainSlots {
  intent: LocalBrainSlotIntent
  targets?: string[]
  exclude?: string[]
  range?: [number, number]
  look?: string
  target_duration?: number
  direction?: string
  effort?: 'low' | 'medium' | 'high'
}

const LOCAL_BRAIN_VALID_INTENTS = new Set<LocalBrainSlotIntent>([
  'auto_edit',
  'choreograph',
  'beat_sync',
  'keep_only',
  'take_out',
  'reorder',
  'grade',
  'captions',
  'title',
  'zoom',
  'ramp',
  'sfx',
  'unknown'
])

export function validateLocalBrainSlots(
  raw: unknown
): { ok: true; slots: ValidatedLocalBrainSlots } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Slots payload must be a JSON object' }
  }
  const obj = raw as Record<string, unknown>
  const intentRaw = typeof obj.intent === 'string' ? obj.intent.trim().toLowerCase() : ''
  if (!LOCAL_BRAIN_VALID_INTENTS.has(intentRaw as LocalBrainSlotIntent)) {
    return { ok: false, error: `Unsupported intent: ${intentRaw || '(empty)'}` }
  }
  const slots: ValidatedLocalBrainSlots = {
    intent: intentRaw as LocalBrainSlotIntent
  }
  if (obj.targets !== undefined) {
    if (!Array.isArray(obj.targets)) return { ok: false, error: 'targets must be string[]' }
    const clean = obj.targets.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    if (clean.length > 0) slots.targets = clean
  }
  if (obj.exclude !== undefined) {
    if (!Array.isArray(obj.exclude)) return { ok: false, error: 'exclude must be string[]' }
    const clean = obj.exclude.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    if (clean.length > 0) slots.exclude = clean
  }
  if (obj.range !== undefined) {
    if (!Array.isArray(obj.range) || obj.range.length !== 2) {
      return { ok: false, error: 'range must be [start, end]' }
    }
    const a = Number(obj.range[0])
    const b = Number(obj.range[1])
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b <= a) {
      return { ok: false, error: 'range must satisfy 0 <= start < end' }
    }
    slots.range = [a, b]
  }
  if (typeof obj.look === 'string' && obj.look.trim()) slots.look = obj.look.trim()
  if (obj.target_duration !== undefined) {
    const d = Number(obj.target_duration)
    if (!Number.isFinite(d) || d <= 0) return { ok: false, error: 'target_duration must be > 0' }
    slots.target_duration = d
  }
  if (typeof obj.direction === 'string' && obj.direction.trim()) slots.direction = obj.direction.trim()
  if (obj.effort !== undefined) {
    if (obj.effort !== 'low' && obj.effort !== 'medium' && obj.effort !== 'high') {
      return { ok: false, error: 'effort must be low | medium | high' }
    }
    slots.effort = obj.effort
  }
  return { ok: true, slots }
}

export function cloneClipDeep(c: Clip): Clip {
  return {
    ...c,
    color: { ...c.color },
    text: {
      ...c.text,
      color: { ...c.text.color },
      outline: c.text.outline ? { ...c.text.outline, color: { ...c.text.outline.color } } : undefined,
      shadow: c.text.shadow ? { ...c.text.shadow, color: { ...c.text.shadow.color } } : undefined,
      ...(c.text.animationAccent ? { animationAccent: { ...c.text.animationAccent } } : {}),
      ...(c.text.background ? { background: { ...c.text.background, color: { ...c.text.background.color } } } : {})
    },
    grade: c.grade
      ? {
          ...c.grade,
          shadows: { ...c.grade.shadows },
          midtones: { ...c.grade.midtones },
          highlights: { ...c.grade.highlights }
        }
      : undefined,
    transform: c.transform
      ? {
          ...c.transform,
          zoom: c.transform.zoom ? { ...c.transform.zoom, mode: normalizeMoveMode(c.transform.zoom.mode) } : undefined,
          xMove: c.transform.xMove ? { ...c.transform.xMove, mode: normalizeMoveMode(c.transform.xMove.mode) } : undefined,
          yMove: c.transform.yMove ? { ...c.transform.yMove, mode: normalizeMoveMode(c.transform.yMove.mode) } : undefined
        }
      : undefined,
    transitionIn: c.transitionIn
      ? {
          ...c.transitionIn,
          ...(c.transitionIn.params ? { params: { ...c.transitionIn.params } } : {})
        }
      : undefined,
    ramp: c.ramp
      ? {
          ...c.ramp,
          ...(c.ramp.curvePoints ? { curvePoints: c.ramp.curvePoints.map((pt) => ({ ...pt })) } : {})
        }
      : undefined,
    mask: c.mask ? { ...c.mask } : undefined,
    ...(c.masks ? { masks: c.masks.map((m) => ({ ...m })) } : {}),
    hueSaturation: c.hueSaturation
      ? {
          on: c.hueSaturation.on,
          shifts: Object.fromEntries(
            Object.entries(c.hueSaturation.shifts || {}).map(([k, v]) => [k, { ...v }])
          )
        }
      : undefined,
    levels: c.levels ? { ...c.levels } : undefined,
    dropShadow: c.dropShadow ? { ...c.dropShadow, color: { ...c.dropShadow.color } } : undefined,
    greenScreen: c.greenScreen
      ? {
          ...c.greenScreen,
          ...(c.greenScreen.keyColor ? { keyColor: { ...c.greenScreen.keyColor } } : {})
        }
      : undefined,
    portraitMatte: c.portraitMatte ? { ...c.portraitMatte } : undefined,
    ...(c.interactiveMatte
      ? {
          interactiveMatte: {
            ...c.interactiveMatte,
            points: (c.interactiveMatte.points ?? []).map((pt) => ({ ...pt })),
            ...(c.interactiveMatte.pointTracks && c.interactiveMatte.pointTracks.length > 0
              ? {
                  pointTracks: c.interactiveMatte.pointTracks.map((tr) => ({
                    positive: tr.positive !== false,
                    keyframes: (tr.keyframes ?? []).map((kf) => ({ ...kf }))
                  }))
                }
              : {})
          }
        }
      : {}),
    ...(c.stabilize ? { stabilize: { ...c.stabilize } } : {}),
    ...(c.enhance ? { enhance: { ...c.enhance } } : {}),
    voiceIsolation: c.voiceIsolation ? { ...c.voiceIsolation } : undefined,
    ...(c.voiceFx ? { voiceFx: { ...c.voiceFx } } : {}),
    ...(c.fxStack
      ? {
          fxStack: c.fxStack.map((fx) => ({
            ...fx,
            ...(fx.params ? { params: { ...fx.params } } : {})
          }))
        }
      : {}),
    ...(c.keyframes
      ? {
          keyframes: Object.fromEntries(
            Object.entries(c.keyframes).map(([k, pts]) => [
              k,
              pts.map((pt) => ({
                ...pt,
                ...(pt.handleOut ? { handleOut: [pt.handleOut[0], pt.handleOut[1]] as [number, number] } : {}),
                ...(pt.handleIn ? { handleIn: [pt.handleIn[0], pt.handleIn[1]] as [number, number] } : {})
              }))
            ])
          )
        }
      : {}),
    ...(c.flexCrop ? { flexCrop: { ...c.flexCrop } } : {}),
    ...(c.backgroundFill
      ? {
          backgroundFill: {
            ...c.backgroundFill,
            ...(c.backgroundFill.color ? { color: { ...c.backgroundFill.color } } : {})
          }
        }
      : {}),
    ...(c.ffmpegVf ? { ffmpegVf: c.ffmpegVf } : {}),
    ...(c.ffmpegAf ? { ffmpegAf: c.ffmpegAf } : {}),
    ...(c.shape
      ? {
          shape: {
            ...c.shape,
            fill: { ...c.shape.fill },
            fillEnd: { ...c.shape.fillEnd },
            strokeColor: { ...c.shape.strokeColor },
            shadowColor: { ...c.shape.shadowColor }
          }
        }
      : {}),
    ...(c.motion
      ? {
          motion: {
            ...(c.motion.in ? { in: { ...c.motion.in } } : {}),
            ...(c.motion.out ? { out: { ...c.motion.out } } : {}),
            ...(c.motion.loop ? { loop: { ...c.motion.loop } } : {})
          }
        }
      : {}),
    ...(c.transitionClip
      ? {
          transitionClip: {
            ...c.transitionClip,
            ...(c.transitionClip.params ? { params: { ...c.transitionClip.params } } : {})
          }
        }
      : {})
  }
}

// ---------- Bidirectional .room Schema Normalization ----------

export function normalizeMagicHistory(raw: unknown): MagicHistoryEntry[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const seen = new Set<string>()
  const normalized: MagicHistoryEntry[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown> | null
    if (!item || typeof item !== 'object') continue
    const promptText =
      typeof item.prompt === 'string' && item.prompt.trim()
        ? item.prompt.trim()
        : typeof item.text === 'string' && item.text.trim()
          ? item.text.trim()
          : ''
    if (!promptText) continue
    const dedupKey = promptText.toLowerCase()
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)
    let timeMs = Date.now()
    if (typeof item.time === 'number' && Number.isFinite(item.time)) {
      timeMs = item.time
    } else if (typeof item.date === 'number' && Number.isFinite(item.date)) {
      // Apple Reference Date (2001-01-01) or Unix epoch seconds/ms
      if (item.date > 1e12) timeMs = item.date
      else if (item.date > 1e9) timeMs = item.date * 1000
      else timeMs = (item.date + 978307200) * 1000
    } else if (typeof item.date === 'string') {
      const parsed = Date.parse(item.date)
      if (!Number.isNaN(parsed)) timeMs = parsed
    }
    const mode =
      typeof item.mode === 'string' && item.mode
        ? item.mode
        : typeof item.tab === 'string' && item.tab
          ? item.tab
          : 'magic'
    const summary = typeof item.summary === 'string' ? item.summary : promptText
    const id = typeof item.id === 'string' && item.id ? item.id : `mh-${Math.round(timeMs)}-${i}`
    let safeBeforeRoomJson: string | undefined
    if (normalized.length < 5 && typeof item.beforeRoomJson === 'string' && item.beforeRoomJson) {
      // Guard against recursive O(2^N) nesting: strip any embedded `magicHistory` inside `beforeRoomJson`
      if (item.beforeRoomJson.includes('"magicHistory"')) {
        try {
          const parsedSnap = JSON.parse(item.beforeRoomJson) as { project?: Record<string, unknown> } & Record<string, unknown>
          const inner = parsedSnap.project && typeof parsedSnap.project === 'object' ? parsedSnap.project : parsedSnap
          const { magicHistory: _drop, ...cleanProj } = inner
          safeBeforeRoomJson = JSON.stringify({ version: 1, project: cleanProj })
        } catch {
          safeBeforeRoomJson = undefined
        }
      } else {
        safeBeforeRoomJson = item.beforeRoomJson
      }
    }
    normalized.push({
      id,
      time: timeMs,
      prompt: promptText,
      mode,
      summary,
      ...(safeBeforeRoomJson ? { beforeRoomJson: safeBeforeRoomJson } : {}),
      ...(typeof item.changedCount === 'number' && Number.isFinite(item.changedCount)
        ? { changedCount: item.changedCount }
        : {}),
      ...(typeof item.text === 'string' ? { text: item.text } : {}),
      ...(typeof item.tab === 'string' ? { tab: item.tab } : {}),
      ...(item.date !== undefined ? { date: item.date as number | string } : {})
    })
  }
  return normalized.length > 0 ? normalized.slice(0, 20) : undefined
}

export interface DynamicCaptionBlock {
  id: string
  start: number
  end: number
  text: string
  source: 'override' | 'transcript'
  origTime?: number
  assetId?: string
  rawWords?: string
}

export function hasCustomColorGrade(g: ColorGrade | undefined): boolean {
  if (!g || g.off) return false
  return (
    Boolean(g.look) ||
    Math.abs(g.exposure) > 1e-3 ||
    Math.abs(g.contrast) > 1e-3 ||
    Math.abs(g.saturation) > 1e-3 ||
    Math.abs(g.temperature) > 1e-3 ||
    Math.abs(g.tint) > 1e-3 ||
    Math.abs(g.shadows.x) > 1e-3 ||
    Math.abs(g.shadows.y) > 1e-3 ||
    Math.abs(g.midtones.x) > 1e-3 ||
    Math.abs(g.midtones.y) > 1e-3 ||
    Math.abs(g.highlights.x) > 1e-3 ||
    Math.abs(g.highlights.y) > 1e-3 ||
    Math.abs(g.shadowsLevel) > 1e-3 ||
    Math.abs(g.midtonesLevel) > 1e-3 ||
    Math.abs(g.highlightsLevel) > 1e-3
  )
}

/**
 * Ensures enough duration & neighbor clearance on the same track so a centered transition
 * of `desiredDuration` can sit cleanly across the cut boundary.
 */
export interface TransitionHandleRoom {
  prevTailSec: number
  prevTailFrames: number
  prevUnlimited: boolean
  nextHeadSec: number
  nextHeadFrames: number
  nextUnlimited: boolean
  requestedDuration: number
  halfRequested: number
  maxSafeDuration: number
  status: 'ok' | 'tight' | 'insufficient'
}

/**
 * Computes symmetric transition handle headroom (seconds & frames) for two adjacent clips,
 * accurately handling normal playback, reversed clips, constant speed, SpeedRamp, and infinite generators.
 */
export function computeTransitionHandleRoom(
  prevClip: Clip | null | undefined,
  nextClip: Clip | null | undefined,
  assetMap: Map<string, MediaAsset> | Record<string, MediaAsset>,
  requestedDuration: number,
  fps = 30
): TransitionHandleRoom {
  const safeFps = Math.max(1, Number.isFinite(fps) ? fps : 30)
  const req = Math.max(0, Number.isFinite(requestedDuration) ? requestedDuration : 0)
  const halfReq = req * 0.5
  const lookupAsset = (id?: string): MediaAsset | undefined => {
    if (!id) return undefined
    return assetMap instanceof Map ? assetMap.get(id) : assetMap[id]
  }

  const calcSide = (clip: Clip | null | undefined, side: 'tail' | 'head'): { sec: number; unlimited: boolean } => {
    if (!clip) return { sec: 0, unlimited: false }
    if (!clipPlaysSource(clip)) {
      // Generators (solid/text), still images, and frozen frames have unlimited media handles
      return { sec: Math.max(0, clip.duration), unlimited: true }
    }
    const asset = lookupAsset(clip.assetID)
    if (!asset || !Number.isFinite(asset.duration) || asset.duration <= 0) {
      return { sec: Math.max(0, clip.duration * 0.5), unlimited: false }
    }
    const baseSpeed = Math.max(0.05, Math.abs(clip.speed || 1))
    const srcLen = clipSourceLength(clip)
    if (side === 'head') {
      // Both forward & reversed clips use sourceStart as their true head handle before clip.start
      const headSrcRoom = Math.max(0, clip.sourceStart)
      const boundarySpeed = clip.ramp
        ? Math.max(0.05, speedRampSpeedAt(clip.ramp, clip.sourceStart, baseSpeed))
        : baseSpeed
      return { sec: headSrcRoom / boundarySpeed, unlimited: false }
    }
    const tailSrcRoom = Math.max(0, asset.duration - (clip.sourceStart + srcLen))
    const boundarySpeed = clip.ramp
      ? Math.max(0.05, speedRampSpeedAt(clip.ramp, clip.sourceStart + srcLen, baseSpeed))
      : baseSpeed
    return { sec: tailSrcRoom / boundarySpeed, unlimited: false }
  }

  const prevInfo = calcSide(prevClip, 'tail')
  const nextInfo = calcSide(nextClip, 'head')

  const clipDurCap = Math.min(
    prevClip ? prevClip.duration * 0.9 : 4.0,
    nextClip ? nextClip.duration * 0.9 : 4.0,
    4.0
  )
  const handleSymCap =
    prevClip && nextClip
      ? Math.min(
          prevInfo.unlimited ? clipDurCap : prevInfo.sec * 2,
          nextInfo.unlimited ? clipDurCap : nextInfo.sec * 2
        )
      : nextClip
        ? nextInfo.unlimited
          ? clipDurCap
          : nextInfo.sec * 2
        : 0
  const maxSafeDuration = Math.max(0, Math.round(Math.min(clipDurCap, handleSymCap) * 100) / 100)

  const prevOk = !prevClip || prevInfo.unlimited || prevInfo.sec >= halfReq - 1e-4
  const nextOk = !nextClip || nextInfo.unlimited || nextInfo.sec >= halfReq - 1e-4
  let status: TransitionHandleRoom['status'] = 'ok'
  if (!prevOk || !nextOk) {
    status = 'insufficient'
  } else if (
    (prevClip && !prevInfo.unlimited && prevInfo.sec < halfReq * 1.25) ||
    (nextClip && !nextInfo.unlimited && nextInfo.sec < halfReq * 1.25)
  ) {
    status = 'tight'
  }

  return {
    prevTailSec: Number(prevInfo.sec.toFixed(3)),
    prevTailFrames: Math.floor(prevInfo.sec * safeFps + 1e-6),
    prevUnlimited: prevInfo.unlimited,
    nextHeadSec: Number(nextInfo.sec.toFixed(3)),
    nextHeadFrames: Math.floor(nextInfo.sec * safeFps + 1e-6),
    nextUnlimited: nextInfo.unlimited,
    requestedDuration: req,
    halfRequested: halfReq,
    maxSafeDuration,
    status
  }
}

/**
 * Collects unlocked overlay clips (higher video tracks whose start falls inside any primary clip's
 * timeline span, plus their unlocked linked partners) that should be carried along with primary edits.
 */
export function collectCarriedClipIds(p: Project, primaryIds: Iterable<string>): Set<string> {
  const primaries = new Set(primaryIds)
  const carried = new Set<string>()
  if (primaries.size === 0) return carried

  const vTrackRank = new Map<string, number>()
  p.videoTracks.forEach((t, idx) => vTrackRank.set(t.id, idx))

  const primarySpans: Array<{ start: number; end: number; minRank: number }> = []
  for (const c of p.clips) {
    if (!primaries.has(c.id)) continue
    const rank = vTrackRank.get(c.trackID)
    if (rank === undefined) continue
    primarySpans.push({ start: c.start, end: c.start + c.duration, minRank: rank })
  }
  if (primarySpans.length === 0) return carried

  for (const c of p.clips) {
    if (primaries.has(c.id) || isTrackLocked(p, c.trackID)) continue
    const rank = vTrackRank.get(c.trackID)
    if (rank === undefined) continue
    const hit = primarySpans.some(
      (sp) => rank > sp.minRank && c.start >= sp.start - 0.02 && c.start < sp.end - 0.01
    )
    if (hit) carried.add(c.id)
  }

  if (carried.size === 0) return carried
  const expanded = expandLinkedClipIds(p, carried, false)
  for (const id of primaries) expanded.delete(id)
  return expanded
}

/**
 * Pulls a set of clips on `trackId` left by up to `deltaSec` (>0), stepping up to `maxSteps`
 * to resolve collisions against locked/stationary obstacle clips on the same track with zero overlap.
 */
export function pullLeftAvoidingObstacles(
  p: Project,
  trackId: string,
  movingIds: Iterable<string>,
  deltaSec: number,
  maxSteps = 30
): { project: Project; appliedDelta: number; hitObstacle: boolean; stepsUsed: number } {
  const reqDelta = Math.max(0, Number.isFinite(deltaSec) ? deltaSec : 0)
  const moveSet = new Set(movingIds)
  if (reqDelta <= 1e-5 || moveSet.size === 0 || isTrackLocked(p, trackId)) {
    return { project: p, appliedDelta: 0, hitObstacle: false, stepsUsed: 0 }
  }

  const moving = p.clips
    .filter((c) => c.trackID === trackId && moveSet.has(c.id))
    .sort((a, b) => a.start - b.start)
  if (moving.length === 0) {
    return { project: p, appliedDelta: 0, hitObstacle: false, stepsUsed: 0 }
  }

  const obstacles = p.clips
    .filter((c) => c.trackID === trackId && !moveSet.has(c.id))
    .sort((a, b) => a.start - b.start)

  const limit = Math.max(1, Math.min(30, Math.floor(maxSteps)))
  // Iterative collision resolution: shrink candidate shift whenever any moving clip would overlap an obstacle or < 0
  let candidateDelta = Math.min(reqDelta, moving[0].start)
  let hitObstacle = candidateDelta < reqDelta - 1e-5
  let stepsUsed = 0

  for (let step = 0; step < limit; step++) {
    stepsUsed = step + 1
    let maxBlockedDelta = candidateDelta
    let collided = false

    for (const mc of moving) {
      const targetStart = mc.start - candidateDelta
      const targetEnd = targetStart + mc.duration
      if (targetStart < -1e-6) {
        maxBlockedDelta = Math.min(maxBlockedDelta, mc.start)
        collided = true
      }
      for (const obs of obstacles) {
        const obsEnd = obs.start + obs.duration
        // Check if obstacle overlaps [targetStart, targetEnd] or lies strictly between targetStart and mc.start
        const sweptOver = obs.start < mc.start + 1e-5 && obsEnd > targetStart + 1e-5
        const overlapsTarget = targetStart < obsEnd - 1e-5 && targetEnd > obs.start + 1e-5
        if (sweptOver || overlapsTarget) {
          const safeDelta = Math.max(0, mc.start - obsEnd)
          if (safeDelta < maxBlockedDelta - 1e-6) {
            maxBlockedDelta = safeDelta
            collided = true
          }
        }
      }
    }

    if (!collided || Math.abs(maxBlockedDelta - candidateDelta) <= 1e-6) {
      candidateDelta = Math.max(0, maxBlockedDelta)
      break
    }
    candidateDelta = Math.max(0, maxBlockedDelta)
    hitObstacle = true
    if (candidateDelta <= 1e-5) break
  }

  if (candidateDelta <= 1e-5) {
    return { project: p, appliedDelta: 0, hitObstacle: true, stepsUsed }
  }

  const nextClips = p.clips.map((c) =>
    c.trackID === trackId && moveSet.has(c.id) ? { ...c, start: Math.max(0, c.start - candidateDelta) } : c
  )
  return {
    project: { ...p, clips: nextClips },
    appliedDelta: candidateDelta,
    hitObstacle,
    stepsUsed
  }
}

export interface UndoAmendMeta {
  tag: string
  timeMs: number
}

/**
 * Coalesces rapid repeated edits of the same action tag within `windowMs` (default 1200ms)
 * into the last Undo snapshot (amendLastStep) instead of flooding the undo stack.
 */
export function amendUndoStep(
  undoStack: Project[],
  prevSnapshot: Project,
  lastMeta: UndoAmendMeta | null,
  tag: string,
  nowMs: number,
  windowMs = 1200,
  maxEntries = 200
): { amended: boolean; nextMeta: UndoAmendMeta } {
  const canAmend = Boolean(tag && undoStack.length > 0 && lastMeta && lastMeta.tag === tag && nowMs - lastMeta.timeMs <= windowMs)
  if (canAmend) {
    return { amended: true, nextMeta: { tag, timeMs: nowMs } }
  }
  undoStack.push(prevSnapshot)
  if (undoStack.length > maxEntries) undoStack.shift()
  return { amended: false, nextMeta: { tag, timeMs: nowMs } }
}

export type NormalizedModelKind =
  | 'whisper'
  | 'sherpa_asr'
  | 'face_onnx'
  | 'vision_onnx'
  | 'aesthetic_onnx'
  | 'vad_onnx'
  | 'matting_onnx'
  | 'interactive_matte_onnx'
  | 'enhance_onnx'
  | 'audio_sep_onnx'
  | 'stem_onnx'
  | 'tts_onnx'
  | 'tts_clone_onnx'

export interface NormalizedModelRegistry {
  version: number
  mirror?: 'official' | 'hf-mirror'
  active: Partial<Record<NormalizedModelKind, string>>
  installed: Record<
    string,
    {
      id: string
      kind: NormalizedModelKind
      filename: string
      path: string
      bytes: number
      sha256: string
      installedAt: string
    }
  >
}

const VALID_MODEL_KINDS = new Set<string>([
  'whisper',
  'sherpa_asr',
  'face_onnx',
  'vision_onnx',
  'aesthetic_onnx',
  'vad_onnx',
  'matting_onnx',
  'interactive_matte_onnx',
  'enhance_onnx',
  'audio_sep_onnx',
  'stem_onnx',
  'tts_onnx',
  'tts_clone_onnx'
])

export function normalizeModelRegistryData(raw: unknown): NormalizedModelRegistry {
  const out: NormalizedModelRegistry = { version: 1, mirror: 'official', active: {}, installed: {} }
  if (!raw || typeof raw !== 'object') return out
  const obj = raw as Record<string, unknown>
  if (obj.mirror === 'hf-mirror' || obj.mirror === 'official') {
    out.mirror = obj.mirror
  }
  if (obj.installed && typeof obj.installed === 'object') {
    for (const [id, val] of Object.entries(obj.installed as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue
      const rec = val as Record<string, unknown>
      const kind = String(rec.kind || '')
      const filePath = typeof rec.path === 'string' ? rec.path.trim() : ''
      if (!VALID_MODEL_KINDS.has(kind) || !filePath) continue
      const cleanId = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : id
      const rawAt = rec.installedAt ?? rec.installed_at
      const installedAt =
        typeof rawAt === 'string' && rawAt.trim()
          ? rawAt.trim()
          : typeof rawAt === 'number' && Number.isFinite(rawAt)
            ? new Date(rawAt).toISOString()
            : ''
      out.installed[cleanId] = {
        id: cleanId,
        kind: kind as NormalizedModelKind,
        filename: typeof rec.filename === 'string' ? rec.filename : '',
        path: filePath.replace(/\\/g, '/'),
        bytes: typeof rec.bytes === 'number' && Number.isFinite(rec.bytes) && rec.bytes >= 0 ? rec.bytes : 0,
        sha256: typeof rec.sha256 === 'string' ? rec.sha256 : '',
        installedAt
      }
    }
  }
  if (obj.active && typeof obj.active === 'object') {
    for (const [k, v] of Object.entries(obj.active as Record<string, unknown>)) {
      if (!VALID_MODEL_KINDS.has(k) || typeof v !== 'string') continue
      const rec = out.installed[v]
      if (rec && rec.kind === k) {
        out.active[k as keyof NormalizedModelRegistry['active']] = v
      }
    }
  }
  return out
}

export function applyTimelineTrimClipsToProject(
  prev: Project,
  edits: Array<{ clipId: string; start: number; duration: number; sourceStart: number }>,
  originClips: Map<string, Clip>,
  stickyTrackId?: string,
  stickySide: 'left' | 'right' = 'right',
  carryOverlays = false
): { project: Project; shiftedClipIds: string[] } {
  if (edits.length === 0) return { project: prev, shiftedClipIds: [] }
  const map = new Map(edits.map((e) => [e.clipId, e]))
  const editedIds = new Set(edits.map((e) => e.clipId))
  const shiftedClipIds: string[] = []

  const fq = isFrameQuantizeEnabled(prev)
  const minDur = fq ? minFrameDuration(prev.fps) : 1e-3
  const mainTrackId = prev.videoTracks[0]?.id
  const linkageOn = isLinkageEnabled(prev)

  const stickyShifts: Array<{ trackID: string; boundary: number; delta: number; side: 'left' | 'right' }> = []
  for (const e of edits) {
    const cur = prev.clips.find((c) => c.id === e.clipId)
    if (!cur || isTrackLocked(prev, cur.trackID)) continue
    if (!originClips.has(e.clipId)) {
      originClips.set(e.clipId, cloneClipDeep(cur))
    }
    const effectiveSticky =
      Boolean(stickyTrackId && (cur.trackID === stickyTrackId || edits.length > 1)) ||
      Boolean(isMagneticTimelineEnabled(prev) && mainTrackId && cur.trackID === mainTrackId)
    if (effectiveSticky) {
      const oldEnd = cur.start + cur.duration
      const qDur = fq ? Math.max(minDur, snapToFrame(e.duration, prev.fps)) : Math.max(1e-3, e.duration)
      const qStart = fq ? snapToFrame(e.start, prev.fps) : Math.max(0, e.start)
      if (stickySide === 'left') {
        // Use per-frame duration delta (never cumulative e.start - cur.start!) so continuous dragging never compounds shifts.
        const durDelta = qDur - cur.duration
        if (Math.abs(durDelta) > 1e-4) {
          stickyShifts.push({ trackID: cur.trackID, boundary: oldEnd, delta: durDelta, side: 'left' })
        }
      } else {
        const delta = qStart + qDur - oldEnd
        if (Math.abs(delta) > 1e-4) {
          stickyShifts.push({ trackID: cur.trackID, boundary: oldEnd, delta, side: 'right' })
        }
      }
    }
  }

  // Pass 1: apply the direct trim edits to the edited clips first so obstacle avoidance sees updated clip bounds
  let working: Project = {
    ...prev,
    clips: prev.clips.map((c) => {
      const ed = map.get(c.id)
      if (!ed || isTrackLocked(prev, c.trackID)) return c
      const origin = originClips.get(c.id) ?? c
      const edStart = fq ? snapToFrame(ed.start, prev.fps) : Math.max(0, ed.start)
      const nextDur = fq ? Math.max(minDur, snapToFrame(ed.duration, prev.fps)) : Math.max(1e-3, ed.duration)
      const isHead =
        Math.abs(edStart + nextDur - (origin.start + origin.duration)) < 0.02 &&
        Math.abs(edStart - origin.start) > 1e-4
      const isTail =
        Math.abs(edStart - origin.start) < 1e-4 && Math.abs(nextDur - origin.duration) > 1e-4
      let computedSource = ed.sourceStart >= 0 ? ed.sourceStart : c.sourceStart
      if (isHead && clipPlaysSource(origin) && origin.ramp) {
        computedSource = Math.max(0, clipSourceTimeAt(origin, edStart))
      }
      let nextTf = origin.transform
      if (isHead && nextTf) nextTf = shiftClipTransform(nextTf, edStart - origin.start, nextDur)
      else if (isTail && nextTf) nextTf = fitClipTransform(nextTf, nextDur)

      let nextKf = origin.keyframes
      if (isHead && nextKf) nextKf = shiftClipKeyframesHead(nextKf, edStart - origin.start)
      else if (isTail && nextKf) nextKf = fitClipKeyframesTail(nextKf, nextDur)

      const isStickyLeft = Boolean(
        stickySide === 'left' &&
          ((stickyTrackId && (c.trackID === stickyTrackId || edits.length > 1)) ||
            (isMagneticTimelineEnabled(prev) && mainTrackId && c.trackID === mainTrackId))
      )
      const finalStart = isStickyLeft ? Math.max(0, origin.start) : edStart
      return clampClipFades({
        ...c,
        start: finalStart,
        duration: nextDur,
        sourceStart: computedSource,
        transform: nextTf,
        ...(origin.keyframes ? { keyframes: nextKf } : {})
      })
    })
  }

  // Pass 2: apply magnetic sticky shifts to downstream clips (using 30-step obstacle avoidance when pulling left)
  const carriedMovedSet = new Set<string>()
  for (const ss of stickyShifts) {
    if (isTrackLocked(working, ss.trackID)) continue
    const downstreamIds = working.clips
      .filter((c) => c.trackID === ss.trackID && !editedIds.has(c.id) && c.start >= ss.boundary - 0.02)
      .map((c) => c.id)
    const isMainTrack = Boolean(mainTrackId && ss.trackID === mainTrackId)
    const shouldLinkOverlays = carryOverlays || (isMainTrack && linkageOn)

    let effectiveDelta = ss.delta
    if (downstreamIds.length > 0) {
      if (ss.delta < -1e-4) {
        const pullRes = pullLeftAvoidingObstacles(working, ss.trackID, downstreamIds, -ss.delta, 30)
        working = pullRes.project
        effectiveDelta = -pullRes.appliedDelta
        if (pullRes.appliedDelta > 1e-5) {
          for (const id of downstreamIds) shiftedClipIds.push(id)
        }
      } else if (ss.delta > 1e-4) {
        const downSet = new Set(downstreamIds)
        working = {
          ...working,
          clips: working.clips.map((c) =>
            downSet.has(c.id) ? { ...c, start: quantizeTimeForProject(working, c.start + ss.delta) } : c
          )
        }
        for (const id of downstreamIds) shiftedClipIds.push(id)
      }
    }

    // Carry unlocked upper-track overlays (plus linked audio partners) & caption overrides along with main-track/downstream shifts
    if (shouldLinkOverlays && Math.abs(effectiveDelta) > 1e-4) {
      const carriedIds = new Set<string>()
      if (downstreamIds.length > 0 && carryOverlays) {
        for (const cid of collectCarriedClipIds(working, downstreamIds)) carriedIds.add(cid)
      }
      if (isMainTrack && linkageOn) {
        const upperOverlaySeeds = new Set<string>()
        const upperTrackIds = new Set(working.videoTracks.slice(1).map((t) => t.id))
        for (const c of working.clips) {
          if (
            upperTrackIds.has(c.trackID) &&
            !isTrackLocked(working, c.trackID) &&
            c.start >= ss.boundary - 0.02
          ) {
            upperOverlaySeeds.add(c.id)
          }
        }
        if (upperOverlaySeeds.size > 0) {
          for (const cid of expandLinkedClipIds(working, upperOverlaySeeds, false)) {
            carriedIds.add(cid)
          }
        }
      }
      for (const eid of editedIds) carriedIds.delete(eid)
      for (const did of downstreamIds) carriedIds.delete(did)

      const byTrack = new Map<string, string[]>()
      for (const cid of carriedIds) {
        if (carriedMovedSet.has(cid)) continue
        const clip = working.clips.find((cl) => cl.id === cid)
        if (!clip || clip.trackID === ss.trackID || isTrackLocked(working, clip.trackID)) continue
        carriedMovedSet.add(cid)
        const arr = byTrack.get(clip.trackID) ?? []
        arr.push(cid)
        byTrack.set(clip.trackID, arr)
      }
      for (const [tid, cids] of byTrack.entries()) {
        if (effectiveDelta < 0) {
          const pullCarried = pullLeftAvoidingObstacles(working, tid, cids, -effectiveDelta, 30)
          working = pullCarried.project
          if (pullCarried.appliedDelta > 1e-5) shiftedClipIds.push(...cids)
        } else {
          const cSet = new Set(cids)
          working = {
            ...working,
            clips: working.clips.map((c) =>
              cSet.has(c.id) ? { ...c, start: quantizeTimeForProject(working, c.start + effectiveDelta) } : c
            )
          }
          shiftedClipIds.push(...cids)
        }
      }

      if (isMainTrack && linkageOn && working.captions?.overrides?.length) {
        working = {
          ...working,
          captions: {
            ...working.captions,
            overrides: working.captions.overrides.map((ov) =>
              ov.time >= ss.boundary - 0.02
                ? withCaptionOverrideTime(ov, quantizeTimeForProject(working, ov.time + effectiveDelta))
                : ov
            )
          }
        }
      }
    }
  }

  if (fq) {
    const downSet = new Set(shiftedClipIds)
    if (downSet.size > 0) {
      working = {
        ...working,
        clips: working.clips.map((c) => (downSet.has(c.id) ? { ...c, start: snapToFrame(c.start, working.fps) } : c))
      }
    }
  }

  return { project: working, shiftedClipIds }
}

export function makeRoomForTransitions(
  p: Project,
  clipId: string,
  desiredDuration: number,
  kind: Transition['kind'] = 'dissolve'
): Project {
  const target = p.clips.find((c) => c.id === clipId)
  if (!target || isTrackLocked(p, target.trackID)) return p

  const minAllowed = 0.08
  const maxAllowed = Math.max(minAllowed, Math.min(4.0, target.duration * 0.9))
  let nextDur = Math.max(minAllowed, Math.min(maxAllowed, Math.round(desiredDuration * 100) / 100))

  // Locate immediate preceding clip on the same track near the seam
  const sameTrack = p.clips
    .filter((c) => c.trackID === target.trackID && c.id !== target.id)
    .sort((a, b) => a.start - b.start)
  let prevClip: Clip | null = null
  for (const c of sameTrack) {
    if (c.start + c.duration <= target.start + 0.06) prevClip = c
  }

  let shiftTargetLeft = 0
  if (prevClip) {
    const gap = target.start - (prevClip.start + prevClip.duration)
    // Close tiny accidental gap at the cut seam so centered transition spans cleanly across both clips
    if (gap > 0.005 && gap <= 0.35) {
      shiftTargetLeft = gap
    }
    const maxShared = Math.max(minAllowed, Math.min(prevClip.duration * 0.9, target.duration * 0.9))
    nextDur = Math.min(nextDur, Math.round(maxShared * 100) / 100)
  }

  const nextClips = p.clips.map((c) => {
    if (c.id === target.id) {
      return {
        ...c,
        start: Math.max(0, c.start - shiftTargetLeft),
        transitionIn: { kind, duration: nextDur }
      }
    }
    if (shiftTargetLeft > 1e-4 && c.trackID === target.trackID && c.start >= target.start - 1e-4) {
      return { ...c, start: Math.max(0, c.start - shiftTargetLeft) }
    }
    return c
  })

  return { ...p, clips: nextClips }
}

/**
 * Builds dynamic C1 caption blocks by merging word-level Transcripts/*.json mapped through
 * timeline clip source ranges + project.captionFixes replacements + manual captions.overrides.
 */
export function buildDynamicCaptionBlocks(
  project: Project,
  transcriptsByPath: Record<string, Array<{ start: number; end: number; text: string }>>
): DynamicCaptionBlock[] {
  const blocks: DynamicCaptionBlock[] = []
  const fixes = project.captionFixes ?? {}

  const applyCaptionFixesText = (raw: string, assetId?: string): string => {
    let text = raw
    for (const [k, v] of Object.entries(fixes)) {
      if (typeof v === 'string' && k.trim()) {
        const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        text = text.replace(new RegExp(escaped, 'gi'), v)
      }
    }
    if (assetId && Array.isArray(fixes[assetId])) {
      // Asset-scoped range overrides applied directly when matching block window
      return text
    }
    return text
  }

  const assetById = new Map(project.assets.map((a) => [a.id, a]))
  const mediaClips = project.clips
    .filter((c) => (c.kind === 'video' || c.kind === 'audio') && c.assetID)
    .sort((a, b) => a.start - b.start)

  const seenLinkIds = new Set<string>()
  for (const clip of mediaClips) {
    if (clip.linkID) {
      if (seenLinkIds.has(clip.linkID)) continue
      seenLinkIds.add(clip.linkID)
    }
    const asset = clip.assetID ? assetById.get(clip.assetID) : undefined
    if (!asset) continue
    const words = transcriptsByPath[asset.path]
    if (!words || words.length === 0) continue

    const sp = Math.max(0.05, Math.abs(clip.speed || 1))
    const srcStart = clip.sourceStart
    const srcEnd = srcStart + clipSourceLength(clip)
    const mapped: Array<{ t0: number; t1: number; text: string }> = []

    for (const w of words) {
      const wMid = (w.start + w.end) * 0.5
      if (wMid < srcStart - 0.05 || wMid > srcEnd + 0.05) continue
      const t0 = clip.start + Math.max(0, (w.start - srcStart) / sp)
      const t1 = clip.start + Math.min(clip.duration, Math.max(0.05, (w.end - srcStart) / sp))
      if (t1 <= t0 + 0.01) continue
      mapped.push({ t0, t1, text: w.text })
    }

    // Group words into readable blocks (~max 6 words / 28 chars or >0.45s silence gap)
    let curWords: string[] = []
    let blockStart = 0
    let blockEnd = 0
    const flush = (idx: number): void => {
      if (curWords.length === 0) return
      const rawJoined = curWords.join(' ')
      let text = applyCaptionFixesText(rawJoined, asset.id)
      const assetFixes = fixes[asset.id]
      if (Array.isArray(assetFixes)) {
        const localMid = (blockStart + blockEnd) * 0.5 - clip.start
        const srcMid = srcStart + localMid * sp
        const hit = assetFixes.find(
          (f) =>
            typeof f.start === 'number' &&
            typeof f.end === 'number' &&
            typeof f.text === 'string' &&
            srcMid >= f.start - 0.15 &&
            srcMid <= f.end + 0.15
        )
        if (hit && hit.text) text = hit.text
      }
      blocks.push({
        id: `tr:${clip.id}:${idx}`,
        start: blockStart,
        end: Math.max(blockStart + 0.25, blockEnd),
        text,
        source: 'transcript',
        assetId: asset.id,
        rawWords: rawJoined
      })
      curWords = []
    }

    let bIdx = 0
    for (const m of mapped) {
      const curLen = curWords.join(' ').length
      if (
        curWords.length > 0 &&
        (m.t0 - blockEnd > 0.45 || curWords.length >= 6 || curLen + m.text.length > 28)
      ) {
        flush(bIdx++)
      }
      if (curWords.length === 0) blockStart = m.t0
      blockEnd = m.t1
      curWords.push(m.text)
    }
    flush(bIdx)
  }

  // Merge manual caption overrides (overrides take precedence over overlapping transcript blocks)
  const overrides = [...(project.captions?.overrides ?? [])].sort((a, b) => a.time - b.time)
  for (let i = 0; i < overrides.length; i++) {
    const ov = overrides[i]
    const next = overrides[i + 1]
    const end = ov.time + Math.min(3.0, next ? Math.max(0.25, next.time - ov.time - 0.05) : 2.4)
    blocks.push({
      id: ov.id ?? `ov:${i}:${ov.time.toFixed(3)}`,
      start: ov.time,
      end: ov.end ?? end,
      text: ov.text,
      source: 'override',
      origTime: ov.time
    })
  }

  return blocks.sort((a, b) => a.start - b.start)
}

function normalizeLoadedClips(rawClips: Clip[]): Clip[] {
  return rawClips.map((c) => {
    let changed = false
    const rawClipRec = c as unknown as Record<string, unknown>
    let nextTf = c.transform
    if (nextTf) {
      const tfRec = nextTf as unknown as Record<string, unknown>
      const rawFlipH = nextTf.flipH ?? (typeof tfRec.flip_h === 'boolean' ? tfRec.flip_h : undefined)
      const rawFlipV = nextTf.flipV ?? (typeof tfRec.flip_v === 'boolean' ? tfRec.flip_v : undefined)
      const zMode = nextTf.zoom ? normalizeMoveMode(nextTf.zoom.mode) : undefined
      const xMode = nextTf.xMove ? normalizeMoveMode(nextTf.xMove.mode) : undefined
      const yMode = nextTf.yMove ? normalizeMoveMode(nextTf.yMove.mode) : undefined
      const hasDefRot = nextTf.rotation !== undefined && Math.abs(nextTf.rotation) < 1e-4
      const hasDefSx = nextTf.scaleX !== undefined && Math.abs(nextTf.scaleX - 1) < 1e-4
      const hasDefSy = nextTf.scaleY !== undefined && Math.abs(nextTf.scaleY - 1) < 1e-4
      const hasFlipSnake = 'flip_h' in tfRec || 'flip_v' in tfRec
      const hasDefFlipH = (nextTf.flipH !== undefined && nextTf.flipH !== true) || (rawFlipH === true && nextTf.flipH !== true)
      const hasDefFlipV = (nextTf.flipV !== undefined && nextTf.flipV !== true) || (rawFlipV === true && nextTf.flipV !== true)
      if (
        (nextTf.zoom && zMode !== nextTf.zoom.mode) ||
        (nextTf.xMove && xMode !== nextTf.xMove.mode) ||
        (nextTf.yMove && yMode !== nextTf.yMove.mode) ||
        hasDefRot ||
        hasDefSx ||
        hasDefSy ||
        hasFlipSnake ||
        hasDefFlipH ||
        hasDefFlipV
      ) {
        nextTf = {
          ...nextTf,
          zoom: nextTf.zoom ? { ...nextTf.zoom, mode: zMode! } : undefined,
          xMove: nextTf.xMove ? { ...nextTf.xMove, mode: xMode! } : undefined,
          yMove: nextTf.yMove ? { ...nextTf.yMove, mode: yMode! } : undefined
        }
        const nextTfRec = nextTf as unknown as Record<string, unknown>
        delete nextTfRec.flip_h
        delete nextTfRec.flip_v
        if (rawFlipH === true) nextTf.flipH = true
        else delete nextTf.flipH
        if (rawFlipV === true) nextTf.flipV = true
        else delete nextTf.flipV
        if (hasDefRot) delete nextTf.rotation
        if (hasDefSx) delete nextTf.scaleX
        if (hasDefSy) delete nextTf.scaleY
        changed = true
      }
    }
    const rawBlend = c.blendMode ?? rawClipRec.blend_mode
    const normBlend = rawBlend !== undefined ? normalizeBlendMode(rawBlend) : 'normal'
    const blendNeedsUpdate =
      'blend_mode' in rawClipRec ||
      (c.blendMode !== undefined && (normBlend === 'normal' || normBlend !== c.blendMode)) ||
      (c.blendMode === undefined && rawBlend !== undefined && normBlend !== 'normal')
    let nextMask = c.mask
    if (nextMask) {
      const legacyKeepOutside = (nextMask as unknown as { keep_outside?: boolean }).keep_outside
      if (nextMask.keepOutside === undefined && typeof legacyKeepOutside === 'boolean') {
        nextMask = { ...nextMask, keepOutside: legacyKeepOutside }
        changed = true
      }
    }
    let nextMasks = c.masks
    if (Array.isArray(c.masks)) {
      const normMasks: ClipMaskItem[] = c.masks.map((m) => {
        const mr = m as unknown as Record<string, unknown>
        const keepOutside = m.keepOutside ?? (typeof mr.keep_outside === 'boolean' ? mr.keep_outside : undefined)
        const item: ClipMaskItem = {
          id: typeof m.id === 'string' && m.id ? m.id : makeUuid(),
          enabled: m.enabled !== false,
          shape: m.shape || 'rectangle',
          mode: m.mode || 'add',
          x: Number.isFinite(m.x) ? m.x : 0.5,
          y: Number.isFinite(m.y) ? m.y : 0.5,
          width: Number.isFinite(m.width) ? m.width : 0.65,
          height: Number.isFinite(m.height) ? m.height : 0.65,
          feather: Number.isFinite(m.feather) ? m.feather : 12,
          corners: Number.isFinite(m.corners) ? m.corners : 16,
          ...(m.rotation !== undefined ? { rotation: m.rotation } : {}),
          ...(m.erode !== undefined ? { erode: m.erode } : {}),
          ...(keepOutside !== undefined ? { keepOutside } : {}),
          ...(m.shadow !== undefined ? { shadow: m.shadow } : {})
        }
        return item
      })
      if (normMasks.length !== c.masks.length || normMasks.some((m, i) => 'keep_outside' in (c.masks![i] as unknown as Record<string, unknown>))) {
        nextMasks = normMasks
        changed = true
      }
    }
    let nextRamp = c.ramp
    if (nextRamp) {
      const rr = nextRamp as unknown as Record<string, unknown>
      const rawCurve = nextRamp.curvePoints ?? (Array.isArray(rr.curve_points) ? (rr.curve_points as unknown[]) : undefined)
      if (Array.isArray(rawCurve) || 'curve_points' in rr) {
        const normPts: SpeedCurvePoint[] = Array.isArray(rawCurve)
          ? rawCurve.map((pt) => {
              const pr = pt as Record<string, unknown>
              const tRaw = typeof pr.timeNorm === 'number' ? pr.timeNorm : typeof pr.time_norm === 'number' ? pr.time_norm : typeof pr.t === 'number' ? pr.t : 0
              const spRaw = typeof pr.speed === 'number' ? pr.speed : 1
              return {
                timeNorm: Math.max(0, Math.min(1, tRaw)),
                speed: safeSpeed(spRaw),
                smooth: pr.smooth !== false
              }
            })
          : []
        nextRamp = { ...nextRamp, ...(normPts.length > 0 ? { curvePoints: normPts } : {}) }
        delete (nextRamp as unknown as Record<string, unknown>).curve_points
        if (normPts.length === 0) delete nextRamp.curvePoints
        changed = true
      }
    }
    let nextGreen = c.greenScreen
    if (nextGreen) {
      const gr = nextGreen as unknown as Record<string, unknown>
      if ('auto_pick' in gr || 'key_color' in gr || 'clip_black' in gr || 'clip_white' in gr || 'view_matte' in gr) {
        nextGreen = {
          ...nextGreen,
          ...(nextGreen.autoPick === undefined && typeof gr.auto_pick === 'boolean' ? { autoPick: gr.auto_pick } : {}),
          ...(nextGreen.keyColor === undefined && gr.key_color && typeof gr.key_color === 'object' ? { keyColor: gr.key_color as RGBA } : {}),
          ...(nextGreen.clipBlack === undefined && typeof gr.clip_black === 'number' ? { clipBlack: gr.clip_black } : {}),
          ...(nextGreen.clipWhite === undefined && typeof gr.clip_white === 'number' ? { clipWhite: gr.clip_white } : {}),
          ...(nextGreen.viewMatte === undefined && typeof gr.view_matte === 'boolean' ? { viewMatte: gr.view_matte } : {})
        }
        const ngr = nextGreen as unknown as Record<string, unknown>
        delete ngr.auto_pick
        delete ngr.key_color
        delete ngr.clip_black
        delete ngr.clip_white
        delete ngr.view_matte
        changed = true
      }
    }
    let nextMatte = c.portraitMatte
    if (nextMatte) {
      const pmr = nextMatte as unknown as Record<string, unknown>
      const st = nextMatte.subjectType ?? (pmr.subject_type === 'object' || pmr.subject_type === 'person' ? pmr.subject_type : undefined)
      if ('subject_type' in pmr || (st === 'person' && nextMatte.subjectType === 'person')) {
        nextMatte = { ...nextMatte }
        delete (nextMatte as unknown as Record<string, unknown>).subject_type
        if (st === 'object') nextMatte.subjectType = 'object'
        else delete nextMatte.subjectType
        changed = true
      }
    }
    const rawClipImRec = c as unknown as Record<string, unknown>
    const rawInteractive = c.interactiveMatte ?? (rawClipImRec.interactive_matte as InteractiveMatteConfig | undefined)
    let nextInteractiveMatte: InteractiveMatteConfig | undefined = c.interactiveMatte
    let interactiveMatteChanged = 'interactive_matte' in rawClipImRec
    if (rawInteractive && typeof rawInteractive === 'object') {
      const rawImObj = rawInteractive as unknown as Record<string, unknown>
      const pts = Array.isArray(rawInteractive.points)
        ? rawInteractive.points
            .filter((pt): pt is MattePointPrompt => Boolean(pt && typeof pt === 'object'))
            .map((pt) => ({
              x: Math.max(0, Math.min(1, Number.isFinite(Number(pt.x)) ? Number(pt.x) : 0.5)),
              y: Math.max(0, Math.min(1, Number.isFinite(Number(pt.y)) ? Number(pt.y) : 0.5)),
              positive: pt.positive !== false
            }))
        : []
      const rawTracks = rawInteractive.pointTracks ?? rawImObj.point_tracks
      const tracks = normalizeMattePointTracks(rawTracks)
      const enabled = Boolean(rawInteractive.enabled)
      const engRaw = String(rawInteractive.engine ?? 'auto').toLowerCase()
      const eng: InteractiveMatteEngine =
        engRaw === 'slimsam' || engRaw === 'geodesic' ? engRaw : 'auto'
      const feather = Math.max(0, Math.min(40, Number.isFinite(Number(rawInteractive.feather)) ? Number(rawInteractive.feather) : 8))
      const erode = Math.max(-20, Math.min(20, Number.isFinite(Number(rawInteractive.erode)) ? Number(rawInteractive.erode) : 0))
      const invert = Boolean(rawInteractive.invert)
      if (!enabled && pts.length === 0 && tracks.length === 0) {
        nextInteractiveMatte = undefined
        interactiveMatteChanged = true
      } else {
        const normalizedIm: InteractiveMatteConfig = {
          enabled,
          points: pts,
          ...(tracks.length > 0 ? { pointTracks: tracks } : {}),
          feather,
          erode,
          invert,
          ...(eng !== 'auto' ? { engine: eng } : {})
        }
        if (
          interactiveMatteChanged ||
          'point_tracks' in rawImObj ||
          JSON.stringify(normalizedIm) !== JSON.stringify(c.interactiveMatte)
        ) {
          nextInteractiveMatte = normalizedIm
          interactiveMatteChanged = true
        }
      }
    }
    let nextVoiceIso = c.voiceIsolation
    if (nextVoiceIso) {
      const vir = nextVoiceIso as unknown as Record<string, unknown>
      const rawEng = nextVoiceIso.stemEngine ?? (typeof vir.stem_engine === 'string' ? vir.stem_engine : undefined)
      const normEng: StemEngineKind | undefined =
        rawEng === 'bsroformer' || rawEng === 'htdemucs_6stems' || rawEng === 'spleeter' || rawEng === 'dsp'
          ? rawEng
          : undefined
      if ('stem_engine' in vir || nextVoiceIso.stemEngine !== normEng) {
        nextVoiceIso = { ...nextVoiceIso }
        delete (nextVoiceIso as unknown as Record<string, unknown>).stem_engine
        if (normEng) nextVoiceIso.stemEngine = normEng
        else delete nextVoiceIso.stemEngine
        changed = true
      }
    }
    let nextLevels = c.levels
    if (nextLevels && !nextLevels.on && Math.abs(nextLevels.midtones - 0.5) < 1e-6) {
      // Upgrade untouched legacy 0.5 neutral default to Editroom gamma 1.0 neutral default
      nextLevels = { ...nextLevels, midtones: 1.0 }
      changed = true
    }
    let nextTrans = c.transitionIn
    if (nextTrans) {
      const trRec = nextTrans as unknown as Record<string, unknown>
      const normKind = normalizeProjectTransitionKind(nextTrans.kind)
      const normPkgId = normalizePackageId(nextTrans.packageId ?? trRec.package_id)
      const normParams = normPkgId ? normalizeNumericParams(nextTrans.params) : undefined
      const normalizedTr: Transition = {
        kind: normKind,
        duration: Number.isFinite(Number(nextTrans.duration)) ? Number(nextTrans.duration) : 0.5,
        ...(normPkgId ? { packageId: normPkgId } : {}),
        ...(normParams ? { params: normParams } : {})
      }
      if ('package_id' in trRec || JSON.stringify(normalizedTr) !== JSON.stringify(nextTrans)) {
        nextTrans = normalizedTr
        changed = true
      }
    }
    let nextTransClip = c.transitionClip
    if (nextTransClip) {
      const tcRec = nextTransClip as unknown as Record<string, unknown>
      const normKind = normalizeProjectTransitionKind(nextTransClip.kind)
      const normPkgId = normalizePackageId(nextTransClip.packageId ?? tcRec.package_id)
      const normParams = normPkgId ? normalizeNumericParams(nextTransClip.params) : undefined
      const normTargetTrack =
        typeof nextTransClip.targetTrackID === 'string' && nextTransClip.targetTrackID.trim()
          ? nextTransClip.targetTrackID.trim()
          : typeof tcRec.target_track_id === 'string' && tcRec.target_track_id.trim()
            ? tcRec.target_track_id.trim()
            : undefined
      const normalizedTc: TransitionClipStyle = {
        kind: normKind,
        intensity: Number.isFinite(Number(nextTransClip.intensity)) ? Number(nextTransClip.intensity) : 1.0,
        ...(normTargetTrack ? { targetTrackID: normTargetTrack } : {}),
        ...(normPkgId ? { packageId: normPkgId } : {}),
        ...(normParams ? { params: normParams } : {})
      }
      if (
        'package_id' in tcRec ||
        'target_track_id' in tcRec ||
        JSON.stringify(normalizedTc) !== JSON.stringify(nextTransClip)
      ) {
        nextTransClip = normalizedTc
        changed = true
      }
    }

    // Strip empty / zero-default Wave 2 clip fields so legacy .room parity stays 100% clean
    const dropEmptyFx = Array.isArray(c.fxStack) && c.fxStack.length === 0
    let cleanedKf: Record<string, KeyframePoint[]> | undefined = c.keyframes
    let kfChanged = false
    if (c.keyframes && typeof c.keyframes === 'object') {
      const keptKf: Record<string, KeyframePoint[]> = {}
      let rawCount = 0
      for (const [k, pts] of Object.entries(c.keyframes)) {
        rawCount += 1
        if (Array.isArray(pts) && pts.length > 0) keptKf[k] = pts
      }
      if (Object.keys(keptKf).length === 0) {
        cleanedKf = undefined
        kfChanged = true
      } else if (Object.keys(keptKf).length !== rawCount) {
        cleanedKf = keptKf
        kfChanged = true
      }
    }
    let nextCrop = c.flexCrop
    let cropChanged = false
    let dropZeroCrop = false
    if (c.flexCrop) {
      const top = Math.max(0, Math.min(0.49, Number.isFinite(c.flexCrop.top) ? c.flexCrop.top : 0))
      const bottom = Math.max(0, Math.min(0.49, Number.isFinite(c.flexCrop.bottom) ? c.flexCrop.bottom : 0))
      const left = Math.max(0, Math.min(0.49, Number.isFinite(c.flexCrop.left) ? c.flexCrop.left : 0))
      const right = Math.max(0, Math.min(0.49, Number.isFinite(c.flexCrop.right) ? c.flexCrop.right : 0))
      const rawR =
        typeof c.flexCrop.cornerRadius === 'number' && Number.isFinite(c.flexCrop.cornerRadius)
          ? Math.max(0, Math.min(0.5, c.flexCrop.cornerRadius))
          : 0
      if (top < 1e-4 && bottom < 1e-4 && left < 1e-4 && right < 1e-4 && rawR < 1e-4) {
        dropZeroCrop = true
        nextCrop = undefined
        cropChanged = true
      } else {
        const clampedCrop: ClipFlexCrop = {
          top,
          bottom,
          left,
          right,
          ...(rawR >= 1e-4 ? { cornerRadius: rawR } : {})
        }
        if (
          Math.abs(top - c.flexCrop.top) > 1e-6 ||
          Math.abs(bottom - c.flexCrop.bottom) > 1e-6 ||
          Math.abs(left - c.flexCrop.left) > 1e-6 ||
          Math.abs(right - c.flexCrop.right) > 1e-6 ||
          (c.flexCrop.cornerRadius ?? 0) !== (clampedCrop.cornerRadius ?? 0) ||
          (rawR < 1e-4 && 'cornerRadius' in c.flexCrop)
        ) {
          nextCrop = clampedCrop
          cropChanged = true
        }
      }
    }
    const dropNoneBgFill = Boolean(c.backgroundFill) && c.backgroundFill!.mode === 'none'

    const dropEmptyVf = typeof c.ffmpegVf === 'string' && (c.ffmpegVf.trim() === '' || c.ffmpegVf.trim().toLowerCase() === 'none')
    const dropEmptyAf = typeof c.ffmpegAf === 'string' && (c.ffmpegAf.trim() === '' || c.ffmpegAf.trim().toLowerCase() === 'none')
    const hasMotionVal = Boolean(
      c.motion &&
        ((c.motion.in?.kind && c.motion.in.kind !== 'none') ||
          (c.motion.out?.kind && c.motion.out.kind !== 'none') ||
          (c.motion.loop?.kind && c.motion.loop.kind !== 'none'))
    )
    const dropEmptyMotion = Boolean(c.motion) && !hasMotionVal

    const rawTextRec = c.text as unknown as Record<string, unknown>
    const rawWDir = c.text.writingDirection ?? rawTextRec.writing_direction
    const normWDir: TitleWritingDirection | undefined =
      rawWDir === 'ltr' || rawWDir === 'rtl' ? rawWDir : undefined
    const dropOffBg = Boolean(c.text.background && c.text.background.on !== true)
    const dropEmptyPreset = typeof c.text.preset === 'string' && (c.text.preset.trim() === '' || c.text.preset.trim().toLowerCase() === 'none')
    const wDirNeedsUpdate =
      'writing_direction' in rawTextRec ||
      (c.text.writingDirection !== undefined && c.text.writingDirection !== normWDir) ||
      (c.text.writingDirection === undefined && normWDir !== undefined)

    if (
      dropEmptyFx ||
      kfChanged ||
      cropChanged ||
      dropZeroCrop ||
      dropNoneBgFill ||
      dropEmptyVf ||
      dropEmptyAf ||
      dropEmptyMotion ||
      blendNeedsUpdate ||
      dropOffBg ||
      dropEmptyPreset ||
      wDirNeedsUpdate ||
      interactiveMatteChanged
    ) {
      changed = true
    }
    if (!changed) return c
    let nextText = c.text
    if (dropOffBg || dropEmptyPreset || wDirNeedsUpdate) {
      nextText = { ...c.text }
      const nextTextRec = nextText as unknown as Record<string, unknown>
      delete nextTextRec.writing_direction
      if (dropOffBg) delete nextText.background
      if (dropEmptyPreset) delete nextText.preset
      if (normWDir) nextText.writingDirection = normWDir
      else delete nextText.writingDirection
    }
    const outClip: Clip = {
      ...c,
      text: nextText,
      ...(nextTf ? { transform: nextTf } : {}),
      ...(nextMask ? { mask: nextMask } : {}),
      ...(nextMasks ? { masks: nextMasks } : {}),
      ...(nextRamp ? { ramp: nextRamp } : {}),
      ...(nextGreen ? { greenScreen: nextGreen } : {}),
      ...(nextMatte ? { portraitMatte: nextMatte } : {}),
      ...(nextVoiceIso ? { voiceIsolation: nextVoiceIso } : {}),
      ...(nextLevels ? { levels: nextLevels } : {}),
      ...(nextTrans ? { transitionIn: nextTrans } : {}),
      ...(nextTransClip ? { transitionClip: nextTransClip } : {}),
      ...(nextCrop ? { flexCrop: nextCrop } : {})
    }
    const outRec = outClip as unknown as Record<string, unknown>
    delete outRec.blend_mode
    delete outRec.interactive_matte
    if (interactiveMatteChanged) {
      if (nextInteractiveMatte) outClip.interactiveMatte = nextInteractiveMatte
      else delete outClip.interactiveMatte
    }
    if (normBlend !== 'normal') outClip.blendMode = normBlend
    else delete outClip.blendMode
    if (dropEmptyFx) delete outClip.fxStack
    if (kfChanged) {
      if (cleanedKf) outClip.keyframes = cleanedKf
      else delete outClip.keyframes
    }
    if (dropZeroCrop) delete outClip.flexCrop
    if (dropNoneBgFill) delete outClip.backgroundFill
    if (dropEmptyVf) delete outClip.ffmpegVf
    if (dropEmptyAf) delete outClip.ffmpegAf
    if (dropEmptyMotion) delete outClip.motion
    return outClip
  })
}

function isCaptionUtf16Boundary(text: string, pos: number): boolean {
  if (pos <= 0 || pos >= text.length) return pos === 0 || pos === text.length
  const prev = text.charCodeAt(pos - 1)
  const cur = text.charCodeAt(pos)
  return !(prev >= 0xd800 && prev <= 0xdbff && cur >= 0xdc00 && cur <= 0xdfff)
}

function parseRangeHexColor(raw: string): RGBA | null {
  const hex = raw.startsWith('#') ? raw.slice(1) : raw
  if (hex.length !== 6 && hex.length !== 8) return null
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null
  const num = Number.parseInt(hex, 16)
  const hasAlpha = hex.length === 8
  return {
    r: ((num >> (hasAlpha ? 24 : 16)) & 0xff) / 255,
    g: ((num >> (hasAlpha ? 16 : 8)) & 0xff) / 255,
    b: ((num >> (hasAlpha ? 8 : 0)) & 0xff) / 255,
    a: hasAlpha ? (num & 0xff) / 255 : 1
  }
}

function isStrictRgba01(value: unknown): value is RGBA {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  for (const k of ['r', 'g', 'b', 'a'] as const) {
    const n = rec[k]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) return false
  }
  return true
}

export function normalizeCaptionStyleRanges(text: string, rawRanges: unknown): CaptionStyleRange[] | undefined {
  if (!Array.isArray(rawRanges)) return undefined
  const out: CaptionStyleRange[] = []
  for (const item of rawRanges) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const s = rec.start
    const e = rec.end
    if (typeof s !== 'number' || typeof e !== 'number') continue
    if (!Number.isFinite(s) || !Number.isFinite(e) || !Number.isInteger(s) || !Number.isInteger(e)) continue
    if (s < 0 || e <= s || e > text.length) continue
    if (!isCaptionUtf16Boundary(text, s) || !isCaptionUtf16Boundary(text, e)) continue

    const norm: CaptionStyleRange = { start: s, end: e }

    if (rec.color !== undefined && rec.color !== null) {
      if (isStrictRgba01(rec.color)) {
        const c = rec.color
        norm.color = { r: c.r, g: c.g, b: c.b, a: c.a }
      } else if (typeof rec.color === 'string') {
        const parsed = parseRangeHexColor(rec.color)
        if (!parsed) continue
        norm.color = parsed
      } else {
        continue
      }
    }

    const rawFw = 'fontWeight' in rec ? rec.fontWeight : rec.font_weight
    if (rawFw !== undefined && rawFw !== null) {
      if (typeof rawFw !== 'number' || !Number.isFinite(rawFw) || rawFw < 100 || rawFw > 900) continue
      norm.fontWeight = Math.round(rawFw)
    }

    const rawFs = 'fontScale' in rec ? rec.fontScale : rec.font_scale
    if (rawFs !== undefined && rawFs !== null) {
      if (typeof rawFs !== 'number' || !Number.isFinite(rawFs) || rawFs < 0.25 || rawFs > 4) continue
      norm.fontScale = rawFs
    }

    const rawFn = 'fontName' in rec ? rec.fontName : rec.font_name
    if (rawFn !== undefined && rawFn !== null) {
      if (typeof rawFn !== 'string') continue
      if (rawFn.length > 0) norm.fontName = rawFn
    }

    out.push(norm)
  }
  return out.length > 0 ? out : undefined
}

export function normalizeLoadedCaptionTrack(raw: CaptionTrack): CaptionTrack {
  return {
    ...raw,
    style: normalizeCaptionStyle(raw.style),
    ...(raw.overrides
      ? {
          overrides: raw.overrides.map((override) => {
            const rawRanges = Array.isArray(override.styleRanges) ? override.styleRanges : override.style_ranges
            const styleRanges = normalizeCaptionStyleRanges(String(override.text ?? ''), rawRanges)
            const next: CaptionOverride = {
              ...override,
              time: Number((override as CaptionOverride & { at?: number }).at ?? override.time),
              ...(override.words
                ? {
                    words: override.words.map((word) => ({
                      ...word,
                      start: Number(word.start),
                      end: Number(word.end),
                      ...(word.fontWeight !== undefined ? { fontWeight: Number(word.fontWeight) } : {}),
                      ...(word.fontScale !== undefined ? { fontScale: Number(word.fontScale) } : {})
                    }))
                  }
                : {}),
              ...(override.style && typeof override.style === 'object'
                ? { style: normalizeCaptionStyle(override.style) }
                : {})
            }
            if (styleRanges) next.styleRanges = styleRanges
            else delete next.styleRanges
            if ('style_ranges' in next) delete next.style_ranges
            return next
          })
        }
      : {})
  }
}

export function normalizeLoadedProject(raw: Project): Project {
  const nextClips = normalizeLoadedClips(raw.clips ?? [])

  const nextHistory = normalizeMagicHistory(raw.magicHistory)
  const nextCaptions = raw.captions ? normalizeLoadedCaptionTrack(raw.captions) : undefined
  const nextFolders = Array.isArray(raw.folders)
    ? raw.folders.map((f) => {
        const legacyDisk = (f as unknown as { disk_path?: string }).disk_path
        const normDisk = normalizeMediaFolderDiskPath(f.diskPath ?? legacyDisk)
        return {
          ...f,
          assetIDs: normalizeFolderAssetIds(f),
          ...(normDisk ? { diskPath: normDisk } : { diskPath: undefined })
        }
      })
    : undefined
  let outProject: Project = {
    ...raw,
    clips: nextClips,
    ...(nextFolders ? { folders: nextFolders } : {}),
    ...(nextCaptions ? { captions: nextCaptions } : {}),
    ...(nextHistory ? { magicHistory: nextHistory } : raw.magicHistory ? { magicHistory: undefined } : {})
  }
  const rawRec = outProject as Record<string, unknown>
  if (outProject.frameQuantize === undefined && typeof rawRec.frame_quantize === 'boolean') {
    outProject.frameQuantize = rawRec.frame_quantize
  }
  if (outProject.magneticTimeline === undefined && typeof rawRec.magnetic_timeline === 'boolean') {
    outProject.magneticTimeline = rawRec.magnetic_timeline
  }
  if (outProject.activeTimelineId === undefined && typeof rawRec.active_timeline_id === 'string') {
    outProject.activeTimelineId = rawRec.active_timeline_id
  }
  if (outProject.proxyEnabled === undefined && typeof rawRec.proxy_enabled === 'boolean') {
    outProject.proxyEnabled = rawRec.proxy_enabled
  }
  delete rawRec.frame_quantize
  delete rawRec.magnetic_timeline
  delete rawRec.active_timeline_id
  delete rawRec.proxy_enabled
  if (outProject.proxyEnabled !== true) delete outProject.proxyEnabled
  if (Array.isArray(outProject.assets)) {
    outProject.assets = outProject.assets.map((a) => {
      const ar = a as unknown as Record<string, unknown>
      if (a.proxyPath === undefined && typeof ar.proxy_path === 'string' && ar.proxy_path.trim()) {
        const copy = { ...a, proxyPath: ar.proxy_path.trim() }
        delete (copy as unknown as Record<string, unknown>).proxy_path
        return copy
      }
      if ('proxy_path' in ar) {
        const copy = { ...a }
        delete (copy as unknown as Record<string, unknown>).proxy_path
        return copy
      }
      return a
    })
  }

  if (Array.isArray(raw.timelines) && raw.timelines.length >= 2) {
    const normTimelines = raw.timelines.map((seq) => {
      const seqRec = seq as unknown as Record<string, unknown>
      const fq = seq.frameQuantize ?? (typeof seqRec.frame_quantize === 'boolean' ? seqRec.frame_quantize : undefined)
      const mag = seq.magneticTimeline ?? (typeof seqRec.magnetic_timeline === 'boolean' ? seqRec.magnetic_timeline : undefined)
      const seqCaps = seq.captions ? normalizeLoadedCaptionTrack(seq.captions) : undefined
      return cleanSequenceForSerialization({
        id: seq.id || makeUuid(),
        name: seq.name || 'Timeline',
        width: seq.width || outProject.width || 1920,
        height: seq.height || outProject.height || 1080,
        fps: seq.fps || outProject.fps || 30,
        ...(seq.hdr === true ? { hdr: true } : {}),
        ...(fq === false ? { frameQuantize: false } : {}),
        ...(mag === true ? { magneticTimeline: true } : {}),
        ...(seq.linkage === false ? { linkage: false } : {}),
        videoTracks: (seq.videoTracks ?? outProject.videoTracks ?? []).map(cloneTrackDeep),
        audioTracks: (seq.audioTracks ?? outProject.audioTracks ?? []).map(cloneTrackDeep),
        clips: normalizeLoadedClips(seq.clips ?? []),
        ...(seq.markers && seq.markers.length > 0 ? { markers: seq.markers.map(cloneMarkerDeep) } : {}),
        ...(seq.inPoint !== undefined ? { inPoint: seq.inPoint } : {}),
        ...(seq.outPoint !== undefined ? { outPoint: seq.outPoint } : {}),
        ...(seqCaps ? { captions: seqCaps } : {})
      })
    })
    const activeId =
      outProject.activeTimelineId && normTimelines.some((t) => t.id === outProject.activeTimelineId)
        ? outProject.activeTimelineId
        : normTimelines[0].id
    outProject = { ...outProject, timelines: normTimelines, activeTimelineId: activeId }
    // Ensure top-level matches active timeline on load if top-level clips were omitted or differ
    const activeSeq = normTimelines.find((t) => t.id === activeId)!
    if (!raw.clips || raw.clips.length === 0) {
      outProject = { ...applySequenceToTopLevel(outProject, activeSeq), timelines: normTimelines, activeTimelineId: activeId }
    }
    if (!outProject.captions && activeSeq.captions) {
      outProject = { ...outProject, captions: cloneCaptionTrackDeep(activeSeq.captions) }
    }
  } else if (Array.isArray(raw.timelines) && raw.timelines.length === 1) {
    const only = raw.timelines[0]
    const normOnly = cleanSequenceForSerialization({
      ...only,
      clips: normalizeLoadedClips(only.clips ?? []),
      ...(only.captions ? { captions: normalizeLoadedCaptionTrack(only.captions) } : {})
    })
    if (!raw.clips || raw.clips.length === 0) {
      outProject = applySequenceToTopLevel(outProject, normOnly)
    }
    if (!outProject.captions && normOnly.captions) {
      outProject = { ...outProject, captions: cloneCaptionTrackDeep(normOnly.captions) }
    }
    delete outProject.timelines
    delete outProject.activeTimelineId
  } else {
    delete outProject.timelines
    delete outProject.activeTimelineId
  }

  if (Array.isArray(outProject.multicamGroups) && outProject.multicamGroups.length === 0) {
    delete outProject.multicamGroups
  }
  return cleanProjectForSerialization(outProject)
}

// ---------- Overwrite Overlap Resolution (1:1 Editroom Project.resolveOverlaps) ----------

export function resolveOverlapsInProject(p: Project, keepingIds: Set<string>): Project {
  if (keepingIds.size === 0) return p
  const eps = 1e-6
  let clips = p.clips.map((c) => c)
  const rights = new Map<string, { link: string; from: number; to: number }>()

  const winners = clips.filter((c) => keepingIds.has(c.id))
  for (const m of winners) {
    const mEnd = m.start + m.duration
    const result: Clip[] = []
    for (const c of clips) {
      const cEnd = c.start + c.duration
      if (
        keepingIds.has(c.id) ||
        isTrackLocked(p, c.trackID) ||
        c.trackID !== m.trackID ||
        (c.kind === 'transition') !== (m.kind === 'transition') ||
        cEnd <= m.start + eps ||
        c.start >= mEnd - eps
      ) {
        result.push(c)
        continue
      }
      const hasHead = c.start < m.start - eps
      const hasTail = cEnd > mEnd + eps
      if (hasHead && hasTail) {
        const rightBase = cloneClipDeep(c)
        rightBase.id = makeUuid()
        rightBase.linkID = undefined
        rightBase.fadeIn = 0
        rightBase.transitionIn = undefined
        const right = trimClipHeadTo(rightBase, mEnd)
        if (c.linkID) {
          rights.set(right.id, { link: c.linkID, from: m.start, to: mEnd })
        }
        const leftBase: Clip = { ...c, fadeOut: 0 }
        const left = trimClipTailTo(leftBase, m.start)
        result.push(left, right)
      } else if (hasHead) {
        result.push(trimClipTailTo(c, m.start))
      } else if (hasTail) {
        const trimmed = trimClipHeadTo({ ...c, transitionIn: undefined }, mEnd)
        result.push(trimmed)
      }
      // else completely covered by m -> removed
    }
    clips = result
  }

  // Resolve any same-track overlaps among keepers themselves (later keeper wins).
  const hasKeeperOverlap = (() => {
    for (let i = 0; i < clips.length; i++) {
      const a = clips[i]
      if (!keepingIds.has(a.id) || isTrackLocked(p, a.trackID)) continue
      for (let j = i + 1; j < clips.length; j++) {
        const b = clips[j]
        if (!keepingIds.has(b.id) || b.trackID !== a.trackID || (b.kind === 'transition') !== (a.kind === 'transition')) continue
        if (Math.min(a.start + a.duration, b.start + b.duration) > Math.max(a.start, b.start) + eps) {
          return true
        }
      }
    }
    return false
  })()

  if (hasKeeperOverlap) {
    const minDur = 1 / Math.max(1, p.fps || 30)
    const subtractIntervals = (s0: number, s1: number, cuts: Array<[number, number]>): Array<[number, number]> => {
      let spans: Array<[number, number]> = [[s0, s1]]
      for (const [ca, cb] of cuts) {
        if (cb <= ca + eps) continue
        const nextSpans: Array<[number, number]> = []
        for (const [sa, sb] of spans) {
          if (cb <= sa + eps || ca >= sb - eps) {
            nextSpans.push([sa, sb])
          } else {
            if (ca - sa >= minDur * 0.5) nextSpans.push([sa, ca])
            if (sb - cb >= minDur * 0.5) nextSpans.push([cb, sb])
          }
        }
        spans = nextSpans
        if (spans.length === 0) break
      }
      return spans
    }

    const resolved: Clip[] = []
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i]
      if (!keepingIds.has(c.id) || isTrackLocked(p, c.trackID)) {
        resolved.push(c)
        continue
      }
      const kCuts: Array<[number, number]> = []
      for (let j = i + 1; j < clips.length; j++) {
        const later = clips[j]
        if (keepingIds.has(later.id) && later.trackID === c.trackID && (later.kind === 'transition') === (c.kind === 'transition')) {
          const ovA = Math.max(c.start, later.start)
          const ovB = Math.min(c.start + c.duration, later.start + later.duration)
          if (ovB > ovA + eps) kCuts.push([ovA, ovB])
        }
      }
      if (kCuts.length === 0) {
        resolved.push(c)
        continue
      }
      const spans = subtractIntervals(c.start, c.start + c.duration, kCuts)
      for (let si = 0; si < spans.length; si++) {
        const [sa, sb] = spans[si]
        let piece = si === 0 ? c : { ...cloneClipDeep(c), id: makeUuid(), linkID: undefined, fadeIn: 0, transitionIn: undefined }
        if (sa > c.start + eps) piece = trimClipHeadTo(piece, sa)
        if (sb < piece.start + piece.duration - eps) piece = trimClipTailTo(piece, sb)
        if (piece.duration >= minDur * 0.5) resolved.push(piece)
      }
    }
    clips = resolved
  }

  // Re-link right-hand split pieces when both a video and audio partner were cut at the same boundary;
  // leave single-side splits unlinked to avoid orphan linkIDs.
  if (rights.size > 0) {
    const groups = new Map<string, string[]>()
    for (const [rightId, meta] of rights.entries()) {
      const key = `${meta.link}|${Math.round(meta.from * 1000)}|${Math.round(meta.to * 1000)}`
      const arr = groups.get(key) ?? []
      arr.push(rightId)
      groups.set(key, arr)
    }
    const clipById = new Map<string, number>()
    clips.forEach((c, i) => clipById.set(c.id, i))
    for (const ids of groups.values()) {
      if (ids.length <= 1) continue
      const trackKinds = new Set<string>()
      for (const id of ids) {
        const idx = clipById.get(id)
        if (idx === undefined) continue
        trackKinds.add(clips[idx].kind === 'audio' ? 'audio' : 'video')
      }
      if (trackKinds.size <= 1) continue
      const sharedLink = makeUuid()
      for (const id of ids) {
        const idx = clipById.get(id)
        if (idx !== undefined) {
          clips[idx] = { ...clips[idx], linkID: sharedLink }
        }
      }
    }
  }

  // Clear orphaned linkIDs when a partner was completely overwritten and only 1 clip retains that linkID.
  const linkCounts = new Map<string, number>()
  for (const c of clips) {
    if (c.linkID) linkCounts.set(c.linkID, (linkCounts.get(c.linkID) ?? 0) + 1)
  }
  clips = clips.map((c) => (c.linkID && (linkCounts.get(c.linkID) ?? 0) <= 1 ? { ...c, linkID: undefined } : c))

  return { ...p, clips }
}

export function splitProjectAt(p: Project, time: number, targetIds?: Set<string>): Project {
  const minDur = 0.5 / Math.max(1, p.fps)
  const nextClips: Clip[] = []
  const linkMap = new Map<string, string>()

  for (const c of p.clips) {
    const end = c.start + c.duration
    if (
      isTrackLocked(p, c.trackID) ||
      (targetIds && targetIds.size > 0 && !targetIds.has(c.id)) ||
      time <= c.start + minDur ||
      time >= end - minDur
    ) {
      nextClips.push(c)
      continue
    }
    let rightLink = c.linkID
    if (c.linkID) {
      if (!linkMap.has(c.linkID)) linkMap.set(c.linkID, makeUuid())
      rightLink = linkMap.get(c.linkID)
    }
    const left = trimClipTailTo({ ...c, fadeOut: 0 }, time)
    const rightClone = cloneClipDeep(c)
    rightClone.id = makeUuid()
    rightClone.linkID = rightLink
    rightClone.fadeIn = 0
    rightClone.transitionIn = undefined
    const right = trimClipHeadTo(rightClone, time)
    nextClips.push(left, right)
  }

  return { ...p, clips: nextClips }
}

function shiftMainTrackLinkageForRemovedSpan(
  p: Project,
  clips: Clip[],
  overrides: CaptionOverride[] | undefined,
  mainTrackId: string,
  spanStart: number,
  spanEnd: number,
  shiftDelta: number,
  overlayAnchorStart: number,
  excludedIds?: Set<string>
): { clips: Clip[]; overrides: CaptionOverride[] | undefined } {
  if (!isLinkageEnabled(p) || Math.abs(shiftDelta) <= 1e-6) {
    return { clips, overrides }
  }
  const upperTrackIds = new Set(p.videoTracks.slice(1).map((t) => t.id))
  const overlaySeeds = new Set<string>()
  for (const c of clips) {
    if (excludedIds?.has(c.id)) continue
    if (c.trackID === mainTrackId || isTrackLocked(p, c.trackID)) continue
    if (upperTrackIds.has(c.trackID) && c.start >= overlayAnchorStart - 0.02) {
      overlaySeeds.add(c.id)
    }
  }
  const carried = new Set<string>()
  if (overlaySeeds.size > 0) {
    const tempProj: Project = { ...p, clips }
    for (const cid of expandLinkedClipIds(tempProj, overlaySeeds, false)) {
      if (!excludedIds?.has(cid)) {
        const cl = clips.find((x) => x.id === cid)
        if (cl && cl.trackID !== mainTrackId && !isTrackLocked(p, cl.trackID)) {
          carried.add(cid)
        }
      }
    }
  }

  const nextClips = clips.map((c) => {
    if (!carried.has(c.id)) return c
    const effectiveShift = c.start >= spanEnd - 0.02 ? shiftDelta : Math.min(shiftDelta, Math.max(0, c.start - spanStart))
    return { ...c, start: quantizeTimeForProject(p, c.start - effectiveShift) }
  })

  let nextOverrides = overrides
  if (overrides && overrides.length > 0) {
    const updated: CaptionOverride[] = []
    for (const ov of overrides) {
      if (ov.time >= spanEnd - 1e-4) {
        updated.push(withCaptionOverrideTime(ov, quantizeTimeForProject(p, ov.time - shiftDelta)))
      } else if (ov.time < spanStart - 1e-4) {
        updated.push(ov)
      }
      // Overrides falling strictly inside [spanStart, spanEnd) are removed with the cut span.
    }
    nextOverrides = updated
  }

  return { clips: nextClips, overrides: nextOverrides }
}

export function removeClipsFromProject(p: Project, ids: Set<string>, ripple: boolean): Project {
  if (ids.size === 0) return p
  const unlockedIds = new Set<string>()
  for (const c of p.clips) {
    if (ids.has(c.id) && !isTrackLocked(p, c.trackID)) unlockedIds.add(c.id)
  }
  if (unlockedIds.size === 0) return p

  const mainTrackId = p.videoTracks[0]?.id
  const magneticMain = isMagneticTimelineEnabled(p)
  const holes: { trackID: string; start: number; duration: number }[] = []
  let kept: Clip[] = []

  for (const c of p.clips) {
    if (unlockedIds.has(c.id)) {
      if (ripple || (magneticMain && mainTrackId && c.trackID === mainTrackId)) {
        holes.push({ trackID: c.trackID, start: c.start, duration: c.duration })
      }
    } else {
      kept.push({ ...c })
    }
  }

  // Clean up orphaned linkIDs on remaining clips
  const linkCounts = new Map<string, number>()
  for (const c of kept) {
    if (c.linkID) linkCounts.set(c.linkID, (linkCounts.get(c.linkID) ?? 0) + 1)
  }
  kept = kept.map((c) => (c.linkID && (linkCounts.get(c.linkID) ?? 0) <= 1 ? { ...c, linkID: undefined } : c))

  let nextOverrides = p.captions?.overrides ? p.captions.overrides.map((o) => ({ ...o })) : undefined

  if (holes.length > 0) {
    holes.sort((a, b) => b.start - a.start)
    for (const h of holes) {
      for (const c of kept) {
        if (c.trackID === h.trackID && !isTrackLocked(p, c.trackID) && c.start >= h.start + h.duration - 1e-4) {
          c.start = quantizeTimeForProject(p, c.start - h.duration)
        }
      }
      if (mainTrackId && h.trackID === mainTrackId) {
        const res = shiftMainTrackLinkageForRemovedSpan(
          p,
          kept,
          nextOverrides,
          mainTrackId,
          h.start,
          h.start + h.duration,
          h.duration,
          h.start + h.duration
        )
        kept = res.clips
        nextOverrides = res.overrides
      }
    }
  }

  return {
    ...p,
    clips: kept,
    ...(p.captions ? { captions: { ...p.captions, ...(nextOverrides ? { overrides: nextOverrides } : {}) } } : {})
  }
}

export function rippleTrimHead(p: Project, clipId: string, time: number): { project: Project; trimmed: boolean; newPlayhead: number } {
  const fq = isFrameQuantizeEnabled(p)
  const minDur = fq ? minFrameDuration(p.fps) : 1 / Math.max(1, p.fps)
  const qTime = fq ? snapToFrame(time, p.fps) : time
  const target = p.clips.find((c) => c.id === clipId)
  if (!target || isTrackLocked(p, target.trackID)) {
    return { project: p, trimmed: false, newPlayhead: qTime }
  }
  const end = target.start + target.duration
  if (qTime <= target.start + minDur - 1e-6 || qTime >= end - minDur + 1e-6) {
    return { project: p, trimmed: false, newPlayhead: qTime }
  }

  const groupIds = new Set<string>([target.id])
  if (target.linkID) {
    for (const c of p.clips) {
      if (c.linkID === target.linkID && !isTrackLocked(p, c.trackID)) {
        const cEnd = c.start + c.duration
        if (qTime > c.start + minDur - 1e-6 && qTime < cEnd - minDur + 1e-6) {
          groupIds.add(c.id)
        }
      }
    }
  }

  const trackShifts = new Map<string, { origStart: number; afterTime: number; delta: number }>()
  let nextClips = p.clips.map((c) => {
    if (!groupIds.has(c.id)) return { ...c }
    const origStart = c.start
    const delta = qTime - origStart
    trackShifts.set(c.trackID, { origStart, afterTime: origStart + c.duration, delta })
    const trimmed = trimClipHeadTo(c, qTime)
    // Ripple head pulls the trimmed clip back to its original start position.
    return { ...trimmed, start: fq ? snapToFrame(origStart, p.fps) : origStart }
  })

  for (const c of nextClips) {
    if (groupIds.has(c.id)) continue
    const shift = trackShifts.get(c.trackID)
    if (shift && !isTrackLocked(p, c.trackID) && c.start >= shift.afterTime - 1e-4) {
      c.start = quantizeTimeForProject(p, c.start - shift.delta)
    }
  }

  let nextOverrides = p.captions?.overrides ? p.captions.overrides.map((o) => ({ ...o })) : undefined
  const mainTrackId = p.videoTracks[0]?.id
  const mainShift = mainTrackId ? trackShifts.get(mainTrackId) : undefined
  if (mainTrackId && mainShift) {
    const res = shiftMainTrackLinkageForRemovedSpan(
      p,
      nextClips,
      nextOverrides,
      mainTrackId,
      mainShift.origStart,
      qTime,
      mainShift.delta,
      qTime,
      groupIds
    )
    nextClips = res.clips
    nextOverrides = res.overrides
  }

  return {
    project: {
      ...p,
      clips: nextClips,
      ...(p.captions ? { captions: { ...p.captions, ...(nextOverrides ? { overrides: nextOverrides } : {}) } } : {})
    },
    trimmed: true,
    newPlayhead: fq ? snapToFrame(target.start, p.fps) : target.start
  }
}

export function rippleTrimTail(p: Project, clipId: string, time: number): { project: Project; trimmed: boolean } {
  const fq = isFrameQuantizeEnabled(p)
  const minDur = fq ? minFrameDuration(p.fps) : 1 / Math.max(1, p.fps)
  const qTime = fq ? snapToFrame(time, p.fps) : time
  const target = p.clips.find((c) => c.id === clipId)
  if (!target || isTrackLocked(p, target.trackID)) {
    return { project: p, trimmed: false }
  }
  const end = target.start + target.duration
  if (qTime <= target.start + minDur - 1e-6 || qTime >= end - minDur + 1e-6) {
    return { project: p, trimmed: false }
  }

  const groupIds = new Set<string>([target.id])
  if (target.linkID) {
    for (const c of p.clips) {
      if (c.linkID === target.linkID && !isTrackLocked(p, c.trackID)) {
        const cEnd = c.start + c.duration
        if (qTime > c.start + minDur - 1e-6 && qTime < cEnd - minDur + 1e-6) {
          groupIds.add(c.id)
        }
      }
    }
  }

  const trackShifts = new Map<string, { oldEnd: number; delta: number }>()
  let nextClips = p.clips.map((c) => {
    if (!groupIds.has(c.id)) return { ...c }
    const oldEnd = c.start + c.duration
    const delta = oldEnd - qTime
    trackShifts.set(c.trackID, { oldEnd, delta })
    return trimClipTailTo(c, qTime)
  })

  for (const c of nextClips) {
    if (groupIds.has(c.id)) continue
    const shift = trackShifts.get(c.trackID)
    if (shift && !isTrackLocked(p, c.trackID) && c.start >= shift.oldEnd - 1e-4) {
      c.start = quantizeTimeForProject(p, c.start - shift.delta)
    }
  }

  let nextOverrides = p.captions?.overrides ? p.captions.overrides.map((o) => ({ ...o })) : undefined
  const mainTrackId = p.videoTracks[0]?.id
  const mainShift = mainTrackId ? trackShifts.get(mainTrackId) : undefined
  if (mainTrackId && mainShift) {
    const res = shiftMainTrackLinkageForRemovedSpan(
      p,
      nextClips,
      nextOverrides,
      mainTrackId,
      qTime,
      mainShift.oldEnd,
      mainShift.delta,
      qTime,
      groupIds
    )
    nextClips = res.clips
    nextOverrides = res.overrides
  }

  return {
    project: {
      ...p,
      clips: nextClips,
      ...(p.captions ? { captions: { ...p.captions, ...(nextOverrides ? { overrides: nextOverrides } : {}) } } : {})
    },
    trimmed: true
  }
}

export function freezeClipAtPlayhead(
  p: Project,
  clipId: string,
  playheadSec: number,
  holdSec = 2.0
): { project: Project; freezeClipId: string | null } {
  const target = p.clips.find((c) => c.id === clipId)
  if (!target || target.kind !== 'video' || target.freeze || isTrackLocked(p, target.trackID)) {
    return { project: p, freezeClipId: null }
  }

  const fps = Math.max(1, p.fps || 30)
  const snapFrame = (t: number): number => Math.round(t * fps) / fps
  let cutT = snapFrame(playheadSec)
  // If playhead is outside clip bounds, fall back cleanly to the clip midpoint so right-click always works.
  if (cutT < target.start - 1e-4 || cutT >= target.start + target.duration - 1e-4) {
    cutT = snapFrame(target.start + target.duration * 0.5)
  }
  cutT = Math.max(target.start, Math.min(target.start + target.duration - 1 / fps, cutT))

  let source = clipSourceTimeAt(target, cutT)
  if (target.reversed) {
    const assetLen = p.assets.find((a) => a.id === target.assetID)?.duration
    if (assetLen && assetLen > 0) {
      source = Math.max(0, assetLen - source - 0.001)
    }
  }

  // Expand linked video+audio group for synchronized splitting
  const groupIds = new Set<string>([target.id])
  if (target.linkID) {
    for (const c of p.clips) {
      if (c.linkID === target.linkID && !isTrackLocked(p, c.trackID)) groupIds.add(c.id)
    }
  }

  let next = splitProjectAt(p, cutT, groupIds)
  const affectedTracks = new Set<string>()
  for (const c of next.clips) {
    if (groupIds.has(c.id)) affectedTracks.add(c.trackID)
  }
  affectedTracks.add(target.trackID)

  // Shift every clip starting at or after cutT on affected tracks (plus their unlocked linked partners)
  const shifting = new Set<string>()
  for (const c of next.clips) {
    if (affectedTracks.has(c.trackID) && !isTrackLocked(next, c.trackID) && c.start >= cutT - 1e-5) {
      shifting.add(c.id)
    }
  }
  for (const c of next.clips) {
    if (c.linkID && !isTrackLocked(next, c.trackID)) {
      const partnerShifting = next.clips.some((o) => o.linkID === c.linkID && shifting.has(o.id))
      if (partnerShifting) shifting.add(c.id)
    }
  }

  const shiftedClips = next.clips.map((c) => (shifting.has(c.id) ? { ...c, start: c.start + holdSec } : c))
  const freezeId = makeUuid()
  const baseClone = cloneClipDeep(target)
  const freezeClip: Clip = {
    ...baseClone,
    id: freezeId,
    linkID: undefined,
    start: cutT,
    duration: holdSec,
    sourceStart: Math.max(0, source),
    speed: 1,
    freeze: true,
    reversed: undefined,
    ramp: undefined,
    fadeIn: 0,
    fadeOut: 0,
    transitionIn: undefined,
    keyframes: undefined,
    transform: baseClone.transform
      ? {
          scale: baseClone.transform.scale,
          x: baseClone.transform.x,
          y: baseClone.transform.y,
          ...(baseClone.transform.rotation !== undefined && Math.abs(baseClone.transform.rotation) > 1e-4
            ? { rotation: baseClone.transform.rotation }
            : {}),
          ...(baseClone.transform.scaleX !== undefined && Math.abs(baseClone.transform.scaleX - 1) > 1e-4
            ? { scaleX: baseClone.transform.scaleX }
            : {}),
          ...(baseClone.transform.scaleY !== undefined && Math.abs(baseClone.transform.scaleY - 1) > 1e-4
            ? { scaleY: baseClone.transform.scaleY }
            : {})
        }
      : undefined
  }

  next = { ...next, clips: [...shiftedClips, freezeClip] }
  const keeping = new Set<string>(shifting)
  keeping.add(freezeId)
  next = resolveOverlapsInProject(next, keeping)
  return { project: next, freezeClipId: freezeId }
}

export function reverseClipsInProject(p: Project, clipIds: Set<string>): Project {
  if (clipIds.size === 0) return p
  let primary: Clip | undefined
  const groupIds = new Set<string>()
  for (const c of p.clips) {
    if (!clipIds.has(c.id) || !clipPlaysSource(c) || isTrackLocked(p, c.trackID)) continue
    if (!primary) primary = c
    groupIds.add(c.id)
    if (c.linkID) {
      for (const o of p.clips) {
        if (o.linkID === c.linkID && clipPlaysSource(o) && !isTrackLocked(p, o.trackID)) {
          groupIds.add(o.id)
        }
      }
    }
  }
  if (!primary || groupIds.size === 0) return p
  const backwards = !primary.reversed

  const nextClips = p.clips.map((c) => {
    if (!groupIds.has(c.id)) return c
    const assetLen = p.assets.find((a) => a.id === c.assetID)?.duration
    const srcLen = clipSourceLength(c)
    const totalLen = assetLen && assetLen > 0 ? assetLen : c.sourceStart + srcLen
    const nextSourceStart = Math.max(0, totalLen - (c.sourceStart + srcLen))
    const nextRamp = c.ramp ? speedRampMirrored(c.ramp, totalLen) : undefined
    return {
      ...c,
      sourceStart: nextSourceStart,
      ramp: nextRamp,
      reversed: backwards ? true : undefined
    }
  })
  return { ...p, clips: nextClips }
}

export function closeTrackGapsInProject(p: Project, trackIds?: Set<string>): { project: Project; changed: boolean } {
  const allTracks = [...p.videoTracks, ...p.audioTracks]
  let changed = false
  const startOverrides = new Map<string, number>()
  const mainTrackId = p.videoTracks[0]?.id
  const mainShiftAnchors: Array<{ origStart: number; origEnd: number; shift: number }> = []

  for (const tr of allTracks) {
    if (tr.locked) continue
    if (trackIds && !trackIds.has(tr.id)) continue
    const trClips = p.clips
      .filter((c) => c.trackID === tr.id)
      .sort((a, b) => a.start - b.start)
    let cursor = 0
    for (const c of trClips) {
      const qCursor = quantizeTimeForProject(p, cursor)
      if (Math.abs(c.start - qCursor) > 1e-4) {
        startOverrides.set(c.id, qCursor)
        changed = true
        if (mainTrackId && tr.id === mainTrackId && c.start > qCursor) {
          mainShiftAnchors.push({ origStart: c.start, origEnd: c.start + c.duration, shift: c.start - qCursor })
        }
      }
      cursor = qCursor + c.duration
    }
  }

  if (!changed) return { project: p, changed: false }

  // If main track V1 gaps closed and linkage is enabled, carry anchored upper overlays & caption overrides with their main-track anchor
  let nextOverrides = p.captions?.overrides ? p.captions.overrides.map((o) => ({ ...o })) : undefined
  if (mainTrackId && isLinkageEnabled(p) && mainShiftAnchors.length > 0) {
    const resolveAnchorShift = (t: number): number => {
      let chosen = 0
      for (const a of mainShiftAnchors) {
        if (t >= a.origStart - 0.02 && t < a.origEnd - 0.01) return a.shift
        if (t >= a.origStart - 0.02) chosen = a.shift
      }
      return chosen
    }

    const upperTrackIds = new Set(p.videoTracks.slice(1).map((t) => t.id))
    const overlaySeeds = new Set<string>()
    for (const c of p.clips) {
      if (upperTrackIds.has(c.trackID) && !isTrackLocked(p, c.trackID) && resolveAnchorShift(c.start) > 1e-4) {
        overlaySeeds.add(c.id)
      }
    }
    if (overlaySeeds.size > 0) {
      const expanded = expandLinkedClipIds(p, overlaySeeds, false)
      for (const c of p.clips) {
        if (!expanded.has(c.id) || c.trackID === mainTrackId || isTrackLocked(p, c.trackID)) continue
        if (startOverrides.has(c.id)) continue
        const s = resolveAnchorShift(c.start)
        if (s > 1e-4) startOverrides.set(c.id, quantizeTimeForProject(p, c.start - s))
      }
    }
    if (nextOverrides) {
      nextOverrides = nextOverrides.map((ov) => {
        const s = resolveAnchorShift(ov.time)
        return s > 1e-4 ? withCaptionOverrideTime(ov, quantizeTimeForProject(p, ov.time - s)) : ov
      })
    }
  }

  return {
    project: {
      ...p,
      clips: p.clips.map((c) => (startOverrides.has(c.id) ? { ...c, start: startOverrides.get(c.id)! } : c)),
      ...(p.captions ? { captions: { ...p.captions, ...(nextOverrides ? { overrides: nextOverrides } : {}) } } : {})
    },
    changed: true
  }
}

export function closeAllGaps(p: Project): { project: Project; changed: boolean } {
  return closeTrackGapsInProject(p)
}

export function closeMainTrackGaps(p: Project): { project: Project; changed: boolean } {
  const mainTrackId = p.videoTracks[0]?.id
  if (!mainTrackId) return { project: p, changed: false }
  return closeTrackGapsInProject(p, new Set([mainTrackId]))
}

export interface MergeClipsResult {
  ok: boolean
  project: Project
  mergedClipId?: string
  mergedCount?: number
  linkedAudioMerged?: boolean
  error?: string
}

function validateMergeGroup(p: Project, sorted: Clip[]): { ok: true } | { ok: false; error: string } {
  if (sorted.length < 2) return { ok: false, error: 'Select at least 2 clips to merge' }
  const first = sorted[0]
  if (first.kind === 'transition') return { ok: false, error: 'Transition clips cannot be merged' }
  if (isTrackLocked(p, first.trackID)) return { ok: false, error: 'Track is locked' }

  const fps = effectiveFps(p.fps)
  const tlTol = Math.max(1e-3, 0.5 / fps)
  const srcTol = Math.max(0.05, 1.5 / fps)

  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i]
    if (c.trackID !== first.trackID) return { ok: false, error: 'Clips must be on the same track' }
    if (c.kind !== first.kind) return { ok: false, error: 'Clips must have the same kind' }
    if (Boolean(c.freeze) !== Boolean(first.freeze)) return { ok: false, error: 'Cannot mix freeze and normal clips' }
    if (clipPlaysSource(first) || first.kind === 'image') {
      if (!first.assetID || c.assetID !== first.assetID) {
        return { ok: false, error: 'Clips must reference the same media asset' }
      }
    }
    if (clipPlaysSource(first)) {
      if (Math.abs((c.speed || 1) - (first.speed || 1)) > 1e-4) {
        return { ok: false, error: 'Clips must have matching playback speed' }
      }
      if (Boolean(c.reversed) !== Boolean(first.reversed)) {
        return { ok: false, error: 'Clips must have matching reverse state' }
      }
      if (Boolean(c.ramp) !== Boolean(first.ramp)) {
        return { ok: false, error: 'Clips must have matching speed ramp state' }
      }
    }
    if (i > 0) {
      const prev = sorted[i - 1]
      const prevEnd = prev.start + prev.duration
      if (Math.abs(prevEnd - c.start) > tlTol) {
        return { ok: false, error: 'Clips must be contiguous on the timeline' }
      }
      if (clipPlaysSource(prev)) {
        const expectedSrc = clipSourceTimeAt(prev, prevEnd)
        if (Math.abs(expectedSrc - c.sourceStart) > srcTol) {
          return { ok: false, error: 'Clips must be contiguous in source media time' }
        }
      }
    }
  }
  return { ok: true }
}

function buildMergedClipFromGroup(p: Project, sorted: Clip[], linkID?: string): Clip {
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  const fq = isFrameQuantizeEnabled(p)
  const mergedStart = fq ? snapToFrame(first.start, p.fps) : Math.max(0, first.start)
  const rawEnd = last.start + last.duration
  const mergedEnd = fq ? snapToFrame(rawEnd, p.fps) : Math.max(mergedStart, rawEnd)
  const minDur = fq ? minFrameDuration(p.fps) : 1e-4
  const mergedDuration = Math.max(minDur, mergedEnd - mergedStart)

  const merged = cloneClipDeep(first)
  merged.start = mergedStart
  merged.duration = mergedDuration
  merged.fadeIn = first.fadeIn
  merged.fadeInCurve = first.fadeInCurve
  merged.fadeOut = last.fadeOut
  merged.fadeOutCurve = last.fadeOutCurve
  if (linkID) merged.linkID = linkID
  else delete merged.linkID

  // Concatenate & time-offset keyframes from all segments, deduplicating split seam points.
  const propKeys = new Set<string>()
  for (const c of sorted) {
    if (c.keyframes) {
      for (const k of Object.keys(c.keyframes)) propKeys.add(k)
    }
  }
  if (propKeys.size > 0) {
    const nextKf: Record<string, KeyframePoint[]> = {}
    for (const k of propKeys) {
      const combined: KeyframePoint[] = []
      for (const c of sorted) {
        const pts = c.keyframes?.[k]
        if (!pts || pts.length === 0) continue
        const cStart = fq ? snapToFrame(c.start, p.fps) : c.start
        const offset = Math.max(0, cStart - mergedStart)
        for (const pt of pts) {
          combined.push({
            ...pt,
            time: Math.max(0, pt.time + offset),
            ...(pt.handleOut ? { handleOut: [pt.handleOut[0], pt.handleOut[1]] as [number, number] } : {}),
            ...(pt.handleIn ? { handleIn: [pt.handleIn[0], pt.handleIn[1]] as [number, number] } : {})
          })
        }
      }
      combined.sort((a, b) => a.time - b.time)
      const deduped: KeyframePoint[] = []
      for (const pt of combined) {
        const prevPt = deduped[deduped.length - 1]
        if (prevPt && Math.abs(prevPt.time - pt.time) <= 1e-5 && Math.abs(prevPt.value - pt.value) <= 1e-5) {
          deduped[deduped.length - 1] = {
            ...pt,
            handleIn: prevPt.handleIn ?? pt.handleIn,
            handleOut: pt.handleOut ?? prevPt.handleOut
          }
        } else {
          deduped.push(pt)
        }
      }
      if (deduped.length > 0) nextKf[k] = deduped
    }
    if (Object.keys(nextKf).length > 0) merged.keyframes = nextKf
    else delete merged.keyframes
  }

  if (merged.transform) {
    merged.transform = fitClipTransform(merged.transform, mergedDuration)
  }
  return clampClipFades(merged)
}

export function canMergeClipsInProject(p: Project, clipIds: Iterable<string>): boolean {
  const idSet = new Set(clipIds)
  if (idSet.size < 2) return false
  const found = p.clips.filter((c) => idSet.has(c.id))
  if (found.length < 2) return false
  const sorted = [...found].sort((a, b) => a.start - b.start)
  return validateMergeGroup(p, sorted).ok
}

export function mergeClipsInProject(p: Project, clipIds: Iterable<string>): MergeClipsResult {
  const idSet = new Set(clipIds)
  const targets = p.clips.filter((c) => idSet.has(c.id)).sort((a, b) => a.start - b.start)
  const check = validateMergeGroup(p, targets)
  if (!check.ok) {
    return { ok: false, project: p, error: check.error }
  }

  const targetIdSet = new Set(targets.map((c) => c.id))
  // Auto-merge paired contiguous linked audio slices when every selected clip has a unique compatible linked partner.
  let pairedAudioSorted: Clip[] | null = null
  if (targets.every((c) => Boolean(c.linkID))) {
    const partners: Clip[] = []
    const seenPartnerIds = new Set<string>()
    let validPairs = true
    for (const c of targets) {
      const matches = p.clips.filter((o) => o.linkID === c.linkID && !targetIdSet.has(o.id))
      if (matches.length !== 1 || seenPartnerIds.has(matches[0].id)) {
        validPairs = false
        break
      }
      seenPartnerIds.add(matches[0].id)
      partners.push(matches[0])
    }
    if (validPairs && partners.length === targets.length) {
      const sortedPartners = [...partners].sort((a, b) => a.start - b.start)
      if (validateMergeGroup(p, sortedPartners).ok) {
        pairedAudioSorted = sortedPartners
      }
    }
  }

  const linkedAudioMerged = Boolean(pairedAudioSorted)
  const sharedLinkId = linkedAudioMerged ? (targets[0].linkID || makeUuid()) : undefined
  const mergedMain = buildMergedClipFromGroup(p, targets, sharedLinkId)
  const mergedAudio = pairedAudioSorted ? buildMergedClipFromGroup(p, pairedAudioSorted, sharedLinkId) : null

  const dropIds = new Set<string>(targets.slice(1).map((c) => c.id))
  if (pairedAudioSorted) {
    for (const pa of pairedAudioSorted.slice(1)) dropIds.add(pa.id)
  }

  let nextClips: Clip[] = []
  for (const c of p.clips) {
    if (dropIds.has(c.id)) continue
    if (c.id === targets[0].id) {
      nextClips.push(mergedMain)
    } else if (pairedAudioSorted && mergedAudio && c.id === pairedAudioSorted[0].id) {
      nextClips.push(mergedAudio)
    } else {
      nextClips.push(c)
    }
  }

  // Clear orphaned single-member linkIDs left behind when linked partners were not merged together.
  const linkCounts = new Map<string, number>()
  for (const c of nextClips) {
    if (c.linkID) linkCounts.set(c.linkID, (linkCounts.get(c.linkID) ?? 0) + 1)
  }
  nextClips = nextClips.map((c) => (c.linkID && (linkCounts.get(c.linkID) ?? 0) <= 1 ? { ...c, linkID: undefined } : c))

  return {
    ok: true,
    project: { ...p, clips: nextClips },
    mergedClipId: mergedMain.id,
    mergedCount: targets.length,
    linkedAudioMerged
  }
}

export function duplicateClipInProject(p: Project, clipId: string): { project: Project; newClipId: string | null } {
  const res = duplicateClipsInProject(p, new Set([clipId]))
  return { project: res.project, newClipId: res.primaryNewId }
}

export type ClipAttributeCategory = 'grade' | 'effects' | 'transform' | 'audio'

export interface CopiedClipAttributes {
  sourceKind: Clip['kind']
  sourceName: string
  grade?: ColorGrade
  effects?: {
    hueSaturation?: HueSaturation
    levels?: LevelsAdjust
    mask?: ClipMask
    masks?: ClipMaskItem[]
    greenScreen?: ChromaKey
    portraitMatte?: PortraitMatte
    interactiveMatte?: InteractiveMatteConfig
    stabilize?: StabilizeConfig
    enhance?: EnhanceConfig
    dropShadow?: DropShadow
    fxStack?: FxEffectItem[]
    flexCrop?: ClipFlexCrop
    backgroundFill?: ClipBackgroundFill
    ffmpegVf?: string
    blendMode?: BlendMode
  }
  transform?: ClipTransform
  audio?: {
    gainDB: number
    fadeIn: number
    fadeOut: number
    fadeInCurve?: Clip['fadeInCurve']
    fadeOutCurve?: Clip['fadeOutCurve']
    voiceIsolation?: VoiceIsolation
    voiceFx?: VoiceFxConfig
    ffmpegAf?: string
  }
}

export function extractClipAttributes(
  clip: Clip,
  sourceName = 'Clip',
  categories: ClipAttributeCategory[] = ['grade', 'effects', 'transform', 'audio']
): CopiedClipAttributes {
  const catSet = new Set(categories)
  const out: CopiedClipAttributes = { sourceKind: clip.kind, sourceName }
  if (catSet.has('grade') && clip.grade) {
    out.grade = JSON.parse(JSON.stringify(clip.grade)) as ColorGrade
  }
  if (catSet.has('effects')) {
    out.effects = {
      hueSaturation: clip.hueSaturation ? (JSON.parse(JSON.stringify(clip.hueSaturation)) as HueSaturation) : undefined,
      levels: clip.levels ? { ...clip.levels } : undefined,
      mask: clip.mask ? { ...clip.mask } : undefined,
      masks: clip.masks ? clip.masks.map((m) => ({ ...m })) : undefined,
      greenScreen: clip.greenScreen
        ? { ...clip.greenScreen, ...(clip.greenScreen.keyColor ? { keyColor: { ...clip.greenScreen.keyColor } } : {}) }
        : undefined,
      portraitMatte: clip.portraitMatte ? { ...clip.portraitMatte } : undefined,
      interactiveMatte: clip.interactiveMatte
        ? {
            ...clip.interactiveMatte,
            points: (clip.interactiveMatte.points ?? []).map((pt) => ({ ...pt })),
            ...(clip.interactiveMatte.pointTracks && clip.interactiveMatte.pointTracks.length > 0
              ? {
                  pointTracks: clip.interactiveMatte.pointTracks.map((tr) => ({
                    positive: tr.positive !== false,
                    keyframes: (tr.keyframes ?? []).map((kf) => ({ ...kf }))
                  }))
                }
              : {})
          }
        : undefined,
      stabilize: clip.stabilize ? { ...clip.stabilize } : undefined,
      enhance: clip.enhance ? { ...clip.enhance } : undefined,
      dropShadow: clip.dropShadow ? { ...clip.dropShadow, color: { ...clip.dropShadow.color } } : undefined,
      fxStack: clip.fxStack ? (JSON.parse(JSON.stringify(clip.fxStack)) as FxEffectItem[]) : undefined,
      flexCrop: clip.flexCrop ? { ...clip.flexCrop } : undefined,
      backgroundFill: clip.backgroundFill
        ? { ...clip.backgroundFill, ...(clip.backgroundFill.color ? { color: { ...clip.backgroundFill.color } } : {}) }
        : undefined,
      ffmpegVf: clip.ffmpegVf,
      blendMode: clip.blendMode
    }
  }
  if (catSet.has('transform') && clip.transform) {
    out.transform = JSON.parse(JSON.stringify(clip.transform)) as ClipTransform
  }
  if (catSet.has('audio')) {
    out.audio = {
      gainDB: clip.gainDB,
      fadeIn: clip.fadeIn,
      fadeOut: clip.fadeOut,
      fadeInCurve: clip.fadeInCurve,
      fadeOutCurve: clip.fadeOutCurve,
      voiceIsolation: clip.voiceIsolation ? { ...clip.voiceIsolation } : undefined,
      voiceFx: clip.voiceFx ? { ...clip.voiceFx } : undefined,
      ffmpegAf: clip.ffmpegAf
    }
  }
  return out
}

export function applyClipAttributesToProject(
  p: Project,
  targetIds: Set<string>,
  copied: CopiedClipAttributes,
  categories: ClipAttributeCategory[] = ['grade', 'effects', 'transform', 'audio']
): { project: Project; updatedCount: number; skippedCount: number } {
  if (targetIds.size === 0) return { project: p, updatedCount: 0, skippedCount: 0 }
  const catSet = new Set(categories)
  let updatedCount = 0
  let skippedCount = 0

  const nextClips = p.clips.map((c) => {
    if (!targetIds.has(c.id)) return c
    if (isTrackLocked(p, c.trackID)) {
      skippedCount += 1
      return c
    }
    const isVisual = c.kind === 'video' || c.kind === 'image' || c.kind === 'solid' || c.kind === 'shape'
    const hasAudio = c.kind === 'video' || c.kind === 'audio'
    let changed = false
    const next: Clip = { ...c }

    if (catSet.has('grade') && isVisual && copied.grade) {
      next.grade = JSON.parse(JSON.stringify(copied.grade)) as ColorGrade
      changed = true
    }
    if (catSet.has('effects') && isVisual && copied.effects) {
      next.hueSaturation = copied.effects.hueSaturation
        ? (JSON.parse(JSON.stringify(copied.effects.hueSaturation)) as HueSaturation)
        : undefined
      next.levels = copied.effects.levels ? { ...copied.effects.levels } : undefined
      next.mask = copied.effects.mask ? { ...copied.effects.mask } : undefined
      next.masks = copied.effects.masks ? copied.effects.masks.map((m) => ({ ...m })) : undefined
      next.greenScreen = copied.effects.greenScreen
        ? {
            ...copied.effects.greenScreen,
            ...(copied.effects.greenScreen.keyColor ? { keyColor: { ...copied.effects.greenScreen.keyColor } } : {})
          }
        : undefined
      next.portraitMatte = copied.effects.portraitMatte ? { ...copied.effects.portraitMatte } : undefined
      next.interactiveMatte = copied.effects.interactiveMatte
        ? {
            ...copied.effects.interactiveMatte,
            points: (copied.effects.interactiveMatte.points ?? []).map((pt) => ({ ...pt })),
            ...(copied.effects.interactiveMatte.pointTracks && copied.effects.interactiveMatte.pointTracks.length > 0
              ? {
                  pointTracks: copied.effects.interactiveMatte.pointTracks.map((tr) => ({
                    positive: tr.positive !== false,
                    keyframes: (tr.keyframes ?? []).map((kf) => ({ ...kf }))
                  }))
                }
              : {})
          }
        : undefined
      next.stabilize = copied.effects.stabilize ? { ...copied.effects.stabilize } : undefined
      next.enhance = copied.effects.enhance ? { ...copied.effects.enhance } : undefined
      next.dropShadow = copied.effects.dropShadow
        ? { ...copied.effects.dropShadow, color: { ...copied.effects.dropShadow.color } }
        : undefined
      next.fxStack =
        copied.effects.fxStack && copied.effects.fxStack.length > 0
          ? (JSON.parse(JSON.stringify(copied.effects.fxStack)) as FxEffectItem[])
          : undefined
      next.flexCrop = copied.effects.flexCrop ? { ...copied.effects.flexCrop } : undefined
      next.backgroundFill =
        copied.effects.backgroundFill && copied.effects.backgroundFill.mode !== 'none'
          ? {
              ...copied.effects.backgroundFill,
              ...(copied.effects.backgroundFill.color ? { color: { ...copied.effects.backgroundFill.color } } : {})
            }
          : undefined
      next.ffmpegVf = copied.effects.ffmpegVf
      if (copied.effects.blendMode && normalizeBlendMode(copied.effects.blendMode) !== 'normal') {
        next.blendMode = normalizeBlendMode(copied.effects.blendMode)
      } else {
        delete next.blendMode
      }
      changed = true
    }
    if (catSet.has('transform') && isVisual && copied.transform) {
      next.transform = JSON.parse(JSON.stringify(copied.transform)) as ClipTransform
      changed = true
    }
    if (catSet.has('audio') && copied.audio) {
      if (hasAudio) {
        next.gainDB = copied.audio.gainDB
        next.fadeIn = Math.min(copied.audio.fadeIn, c.duration)
        next.fadeOut = Math.min(copied.audio.fadeOut, Math.max(0, c.duration - next.fadeIn))
        next.fadeInCurve = copied.audio.fadeInCurve
        next.fadeOutCurve = copied.audio.fadeOutCurve
        next.voiceIsolation = copied.audio.voiceIsolation ? { ...copied.audio.voiceIsolation } : undefined
        next.voiceFx = copied.audio.voiceFx ? { ...copied.audio.voiceFx } : undefined
        next.ffmpegAf = copied.audio.ffmpegAf
        changed = true
      } else if (isVisual || c.kind === 'text') {
        next.fadeIn = Math.min(copied.audio.fadeIn, c.duration)
        next.fadeOut = Math.min(copied.audio.fadeOut, Math.max(0, c.duration - next.fadeIn))
        changed = true
      }
    }

    if (changed) {
      updatedCount += 1
      return clampClipFades(next)
    }
    skippedCount += 1
    return c
  })

  return {
    project: updatedCount > 0 ? { ...p, clips: nextClips } : p,
    updatedCount,
    skippedCount
  }
}

export function duplicateClipsInProject(
  p: Project,
  clipIds: Set<string>
): { project: Project; newClipIds: string[]; primaryNewId: string | null } {
  if (clipIds.size === 0) return { project: p, newClipIds: [], primaryNewId: null }
  const expanded = new Set<string>()
  for (const c of p.clips) {
    if (!clipIds.has(c.id) || isTrackLocked(p, c.trackID)) continue
    expanded.add(c.id)
    if (c.linkID) {
      for (const other of p.clips) {
        if (other.linkID === c.linkID && !isTrackLocked(p, other.trackID)) {
          expanded.add(other.id)
        }
      }
    }
  }
  const targets = p.clips.filter((c) => expanded.has(c.id))
  if (targets.length === 0) return { project: p, newClipIds: [], primaryNewId: null }

  const minStart = Math.min(...targets.map((c) => c.start))
  const maxEnd = Math.max(...targets.map((c) => c.start + c.duration))
  const offset = Math.max(0.1, maxEnd - minStart)
  const linkRemap = new Map<string, string>()

  const clones: Clip[] = []
  const newClipIds: string[] = []
  let primaryNewId: string | null = null

  for (const c of targets) {
    const newId = makeUuid()
    if (!primaryNewId && clipIds.has(c.id)) primaryNewId = newId
    let newLink: string | undefined
    if (c.linkID) {
      if (!linkRemap.has(c.linkID)) linkRemap.set(c.linkID, makeUuid())
      newLink = linkRemap.get(c.linkID)
    }
    newClipIds.push(newId)
    const cloned = cloneClipDeep(c)
    cloned.id = newId
    cloned.linkID = newLink
    cloned.start = c.start + offset
    cloned.transitionIn = undefined
    clones.push(cloned)
  }

  const withClones: Project = { ...p, clips: [...p.clips, ...clones] }
  const resolved = resolveOverlapsInProject(withClones, new Set(newClipIds))
  return {
    project: resolved,
    newClipIds,
    primaryNewId: primaryNewId ?? newClipIds[0] ?? null
  }
}

export function dropAssetOntoTimeline(
  p: Project,
  asset: MediaAsset,
  startSec: number,
  preferredTrackId?: string
): { project: Project; primaryClipId: string | null } {
  const start = Math.max(0, startSec)
  const duration = Math.max(0.2, asset.duration || (asset.kind === 'image' ? 4.0 : 5.0))

  if (asset.kind === 'audio') {
    const targetTrack =
      p.audioTracks.find((t) => t.id === preferredTrackId && !t.locked) ??
      p.audioTracks.find((t) => !t.locked)
    if (!targetTrack) return { project: p, primaryClipId: null }
    const id = makeUuid()
    const clip: Clip = {
      id,
      trackID: targetTrack.id,
      kind: 'audio',
      assetID: asset.id,
      start,
      duration,
      sourceStart: 0,
      speed: 1,
      fadeIn: 0,
      fadeOut: 0,
      gainDB: 0,
      color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
      text: defaultTextStyle('Text')
    }
    const resolved = resolveOverlapsInProject({ ...p, clips: [...p.clips, clip] }, new Set([id]))
    return { project: resolved, primaryClipId: id }
  }

  const videoTrack =
    p.videoTracks.find((t) => t.id === preferredTrackId && !t.locked) ??
    p.videoTracks.find((t) => !t.locked)
  if (!videoTrack) return { project: p, primaryClipId: null }

  const audioTrack = p.audioTracks.find((t) => !t.locked)
  const linkID = asset.kind === 'video' && asset.hasAudio && audioTrack ? makeUuid() : undefined
  const vidId = makeUuid()
  const added: Clip[] = [
    {
      id: vidId,
      trackID: videoTrack.id,
      kind: asset.kind,
      assetID: asset.id,
      start,
      duration,
      sourceStart: 0,
      speed: 1,
      fadeIn: 0,
      fadeOut: 0,
      gainDB: 0,
      linkID,
      color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
      text: defaultTextStyle('Text'),
      grade: defaultColorGrade()
    }
  ]

  if (linkID && audioTrack) {
    added.push({
      id: makeUuid(),
      trackID: audioTrack.id,
      kind: 'audio',
      assetID: asset.id,
      start,
      duration,
      sourceStart: 0,
      speed: 1,
      fadeIn: 0,
      fadeOut: 0,
      gainDB: 0,
      linkID,
      color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
      text: defaultTextStyle('Text')
    })
  }

  const resolved = resolveOverlapsInProject(
    { ...p, clips: [...p.clips, ...added] },
    new Set(added.map((c) => c.id))
  )
  return { project: resolved, primaryClipId: vidId }
}

export type ScopeMode = 'histogram' | 'waveform' | 'parade'

export interface VideoScopesData {
  cols: number
  rows: number
  histogram64: number[]
  waveformLuma: Uint8Array
  paradeR: Uint8Array
  paradeG: Uint8Array
  paradeB: Uint8Array
  stats: {
    meanLuma: number
    meanR: number
    meanG: number
    meanB: number
    clippedBlackPct: number
    clippedWhitePct: number
    colorCast: string
  }
}

export function computeScopesFromRgba(rgba: Uint8Array, width: number, height: number): VideoScopesData {
  const cols = 128
  const rows = 64
  const hist = new Array<number>(64).fill(0)
  const waveCounts = new Uint32Array(cols * rows)
  const rCounts = new Uint32Array(cols * rows)
  const gCounts = new Uint32Array(cols * rows)
  const bCounts = new Uint32Array(cols * rows)

  const stepX = Math.max(1, Math.floor(width / 256))
  const stepY = Math.max(1, Math.floor(height / 144))

  let sumL = 0
  let sumR = 0
  let sumG = 0
  let sumB = 0
  let clipBlack = 0
  let clipWhite = 0
  let sampled = 0

  for (let y = 0; y < height; y += stepY) {
    const rowOff = y * width * 4
    for (let x = 0; x < width; x += stepX) {
      const idx = rowOff + x * 4
      if (idx + 2 >= rgba.length) continue
      const r = rgba[idx]
      const g = rgba[idx + 1]
      const b = rgba[idx + 2]
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const lNorm = luma / 255

      const hb = Math.min(63, Math.max(0, Math.floor(lNorm * 64)))
      hist[hb] += 1

      const cx = Math.min(cols - 1, Math.floor((x * cols) / Math.max(1, width)))
      const ly = Math.min(rows - 1, Math.max(0, Math.floor((luma * rows) / 256)))
      const ry = Math.min(rows - 1, Math.max(0, Math.floor((r * rows) / 256)))
      const gy = Math.min(rows - 1, Math.max(0, Math.floor((g * rows) / 256)))
      const by = Math.min(rows - 1, Math.max(0, Math.floor((b * rows) / 256)))

      waveCounts[ly * cols + cx] += 1
      rCounts[ry * cols + cx] += 1
      gCounts[gy * cols + cx] += 1
      bCounts[by * cols + cx] += 1

      sumL += lNorm
      sumR += r / 255
      sumG += g / 255
      sumB += b / 255
      if (luma <= 3) clipBlack += 1
      if (luma >= 252) clipWhite += 1
      sampled += 1
    }
  }

  if (sampled > 0) {
    for (let i = 0; i < 64; i++) hist[i] /= sampled
  }

  const normalizeGrid = (src: Uint32Array): Uint8Array => {
    const out = new Uint8Array(cols * rows)
    for (let cx = 0; cx < cols; cx++) {
      let colMax = 1
      for (let ry = 0; ry < rows; ry++) {
        const v = src[ry * cols + cx]
        if (v > colMax) colMax = v
      }
      for (let ry = 0; ry < rows; ry++) {
        const v = src[ry * cols + cx]
        if (v === 0) continue
        // Gamma-boosted density so subtle traces remain visible on darkroom scope.
        const norm = Math.pow(v / colMax, 0.52)
        out[ry * cols + cx] = Math.min(255, Math.max(24, Math.round(norm * 255)))
      }
    }
    return out
  }

  const inv = sampled > 0 ? 1 / sampled : 0
  const meanR = sumR * inv
  const meanG = sumG * inv
  const meanB = sumB * inv
  const meanLuma = sumL * inv

  let colorCast = 'Neutral'
  const diffRB = meanR - meanB
  const diffGM = meanG - (meanR + meanB) * 0.5
  if (Math.abs(diffRB) >= 0.045) {
    colorCast = diffRB > 0 ? 'Warm' : 'Cool'
  } else if (Math.abs(diffGM) >= 0.045) {
    colorCast = diffGM > 0 ? 'Green' : 'Magenta'
  }

  return {
    cols,
    rows,
    histogram64: hist,
    waveformLuma: normalizeGrid(waveCounts),
    paradeR: normalizeGrid(rCounts),
    paradeG: normalizeGrid(gCounts),
    paradeB: normalizeGrid(bCounts),
    stats: {
      meanLuma,
      meanR,
      meanG,
      meanB,
      clippedBlackPct: clipBlack * inv * 100,
      clippedWhitePct: clipWhite * inv * 100,
      colorCast
    }
  }
}

/**
 * Wave 2 (v2.0.0) Slip Edit: slides `sourceStart` by `deltaSec` without moving `clip.start` or changing `clip.duration`.
 * Linked audio/video partners via `linkID` slip in lockstep using their shared valid source headroom intersection;
 * locked tracks block slipping for the entire linked group so A/V never desynchronizes.
 */
export function slipProjectClip(
  p: Project,
  clipId: string,
  deltaSec: number
): { project: Project; appliedDeltaSec: number; affectedClipIds: string[] } {
  const target = p.clips.find((c) => c.id === clipId)
  if (!target || !clipPlaysSource(target) || isTrackLocked(p, target.trackID)) {
    return { project: p, appliedDeltaSec: 0, affectedClipIds: [] }
  }
  if (!Number.isFinite(deltaSec) || Math.abs(deltaSec) < 1e-6) {
    return { project: p, appliedDeltaSec: 0, affectedClipIds: [] }
  }

  const group: Clip[] = [target]
  if (target.linkID) {
    for (const c of p.clips) {
      if (c.id !== target.id && c.linkID === target.linkID) {
        if (isTrackLocked(p, c.trackID)) {
          return { project: p, appliedDeltaSec: 0, affectedClipIds: [] }
        }
        if (clipPlaysSource(c)) group.push(c)
      }
    }
  }

  const assetById = new Map(p.assets.map((a) => [a.id, a]))
  let minDelta = Number.NEGATIVE_INFINITY
  let maxDelta = Number.POSITIVE_INFINITY
  for (const c of group) {
    const asset = c.assetID ? assetById.get(c.assetID) : undefined
    const srcSpan = clipSourceLength(c)
    minDelta = Math.max(minDelta, -Math.max(0, c.sourceStart))
    if (asset && Number.isFinite(asset.duration) && asset.duration > 0) {
      maxDelta = Math.min(maxDelta, Math.max(0, asset.duration - (c.sourceStart + srcSpan)))
    }
  }

  const appliedDelta = Math.max(minDelta, Math.min(maxDelta, deltaSec))
  if (!Number.isFinite(appliedDelta) || Math.abs(appliedDelta) < 1e-6) {
    return { project: p, appliedDeltaSec: 0, affectedClipIds: [] }
  }

  const groupIds = new Set(group.map((c) => c.id))
  const nextClips = p.clips.map((c) => {
    if (!groupIds.has(c.id)) return c
    const nextSourceStart = Math.max(0, c.sourceStart + appliedDelta)
    const nextRamp = c.ramp
      ? {
          ...c.ramp,
          inFrom: Math.max(0, c.ramp.inFrom + appliedDelta),
          inTo: Math.max(0, c.ramp.inTo + appliedDelta),
          outFrom: Math.max(0, c.ramp.outFrom + appliedDelta),
          outTo: Math.max(0, c.ramp.outTo + appliedDelta)
        }
      : undefined
    return {
      ...c,
      sourceStart: nextSourceStart,
      ...(nextRamp ? { ramp: nextRamp } : {})
    }
  })

  return {
    project: { ...p, clips: nextClips },
    appliedDeltaSec: appliedDelta,
    affectedClipIds: Array.from(groupIds)
  }
}
