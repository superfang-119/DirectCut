// 100% schema-compatible TypeScript model for DirectCut (.room / .dcut) & Editroom .room v1 JSON.
import type { TextAnimationId } from '../../../shared/wave2Catalog'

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

export interface ClipTransform {
  scale: number
  x: number
  y: number
  rotation?: number
  scaleX?: number
  scaleY?: number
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

export interface SpeedRamp {
  inFrom: number
  inTo: number
  outFrom: number
  outTo: number
  startSpeed: number
  endSpeed: number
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
}

export interface VoiceIsolation {
  on: boolean
  amount: number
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

export interface Transition {
  kind: TransitionKind
  duration: number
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
  motion?: 'none' | 'fade_up' | 'pop' | 'word_pop' | 'karaoke_pulse'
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
  bilingualEnabled?: boolean
  bilingualLines?: Record<string, string>
  translationFingerprint?: string
}

export interface CaptionOverride {
  time: number
  text: string
}

export interface CaptionTrack {
  hidden: boolean
  style: CaptionStyle
  overrides?: CaptionOverride[]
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
}

export interface Clip {
  id: string
  trackID: string
  kind: 'video' | 'audio' | 'image' | 'solid' | 'text'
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
  hueSaturation?: HueSaturation
  levels?: LevelsAdjust
  dropShadow?: DropShadow
  greenScreen?: ChromaKey
  voiceIsolation?: VoiceIsolation
  /** Wave 2 (v2.0.0) optional fields (omitted when unset to keep legacy .room byte-clean) */
  fxStack?: FxEffectItem[]
  keyframes?: Record<string, KeyframePoint[]>
  flexCrop?: ClipFlexCrop
  backgroundFill?: ClipBackgroundFill
  multicamGroupId?: string
  multicamAngleIndex?: number
  /** Per-clip native FFmpeg libavfilter video/audio filtergraph or preset */
  ffmpegVf?: string
  ffmpegAf?: string
}

export interface Marker {
  id: string
  time: number
  name: string
  tint: 'white' | 'yellow' | 'green' | 'blue' | 'purple' | 'red'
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
  /** Optional source range recorded when cropped via cropProjectToRange */
  croppedTo?: [number, number]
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
    fadeIn: 0.25,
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

export function speedRampSpeedAt(ramp: SpeedRamp, s: number, mid: number): number {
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

export function speedRampSpan(ramp: SpeedRamp, s0: number, s1: number, mid: number): number {
  if (s1 < s0) return -speedRampSpan(ramp, s1, s0, mid)
  const marks = [ramp.inFrom, ramp.inTo, ramp.outFrom, ramp.outTo, s1].sort((x, y) => x - y)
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
  const rawMarks = [ramp.inFrom, ramp.inTo, ramp.outFrom, ramp.outTo]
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
    endSpeed: ramp.startSpeed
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

export function hasClipFreeCropFreedom(c: Pick<Clip, 'mask' | 'flexCrop'>): boolean {
  if (c.mask?.on) return true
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
  iris_circle: 'irisCircle'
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
              .map((o) => ({ ...o, time: Math.max(0, o.time - lo) }))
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
      ...(c.text.animationAccent ? { animationAccent: { ...c.text.animationAccent } } : {})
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
    transitionIn: c.transitionIn ? { ...c.transitionIn } : undefined,
    ramp: c.ramp ? { ...c.ramp } : undefined,
    mask: c.mask ? { ...c.mask } : undefined,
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
    greenScreen: c.greenScreen ? { ...c.greenScreen } : undefined,
    voiceIsolation: c.voiceIsolation ? { ...c.voiceIsolation } : undefined,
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
    ...(c.ffmpegAf ? { ffmpegAf: c.ffmpegAf } : {})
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

export type NormalizedModelKind = 'whisper' | 'face_onnx' | 'vision_onnx' | 'aesthetic_onnx' | 'vad_onnx'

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

const VALID_MODEL_KINDS = new Set<string>(['whisper', 'face_onnx', 'vision_onnx', 'aesthetic_onnx', 'vad_onnx'])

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

  const stickyShifts: Array<{ trackID: string; boundary: number; delta: number; side: 'left' | 'right' }> = []
  for (const e of edits) {
    const cur = prev.clips.find((c) => c.id === e.clipId)
    if (!cur || isTrackLocked(prev, cur.trackID)) continue
    if (!originClips.has(e.clipId)) {
      originClips.set(e.clipId, cloneClipDeep(cur))
    }
    if (stickyTrackId && (cur.trackID === stickyTrackId || edits.length > 1)) {
      const oldEnd = cur.start + cur.duration
      if (stickySide === 'left') {
        // Use per-frame duration delta (never cumulative e.start - cur.start!) so continuous dragging never compounds shifts.
        const durDelta = Math.max(1e-3, e.duration) - cur.duration
        if (Math.abs(durDelta) > 1e-4) {
          stickyShifts.push({ trackID: cur.trackID, boundary: oldEnd, delta: durDelta, side: 'left' })
        }
      } else {
        const delta = e.start + Math.max(1e-3, e.duration) - oldEnd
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
      const nextDur = Math.max(1e-3, ed.duration)
      const isHead =
        Math.abs(ed.start + nextDur - (origin.start + origin.duration)) < 0.02 &&
        Math.abs(ed.start - origin.start) > 1e-4
      const isTail =
        Math.abs(ed.start - origin.start) < 1e-4 && Math.abs(nextDur - origin.duration) > 1e-4
      let computedSource = ed.sourceStart >= 0 ? ed.sourceStart : c.sourceStart
      if (isHead && clipPlaysSource(origin) && origin.ramp) {
        computedSource = Math.max(0, clipSourceTimeAt(origin, ed.start))
      }
      let nextTf = origin.transform
      if (isHead && nextTf) nextTf = shiftClipTransform(nextTf, ed.start - origin.start, nextDur)
      else if (isTail && nextTf) nextTf = fitClipTransform(nextTf, nextDur)

      let nextKf = origin.keyframes
      if (isHead && nextKf) nextKf = shiftClipKeyframesHead(nextKf, ed.start - origin.start)
      else if (isTail && nextKf) nextKf = fitClipKeyframesTail(nextKf, nextDur)

      const isStickyLeft = Boolean(stickyTrackId && stickySide === 'left' && (c.trackID === stickyTrackId || edits.length > 1))
      const finalStart = isStickyLeft ? Math.max(0, origin.start) : Math.max(0, ed.start)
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
    if (downstreamIds.length === 0) continue

    const carriedIds = carryOverlays ? collectCarriedClipIds(working, downstreamIds) : new Set<string>()
    for (const eid of editedIds) carriedIds.delete(eid)
    for (const did of downstreamIds) carriedIds.delete(did)

    let effectiveDelta = ss.delta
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
        clips: working.clips.map((c) => (downSet.has(c.id) ? { ...c, start: Math.max(0, c.start + ss.delta) } : c))
      }
      for (const id of downstreamIds) shiftedClipIds.push(id)
    }

    // Carry unlocked upper-track overlays along with the shifted downstream clips
    if (carryOverlays && carriedIds.size > 0 && Math.abs(effectiveDelta) > 1e-4) {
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
            clips: working.clips.map((c) => (cSet.has(c.id) ? { ...c, start: Math.max(0, c.start + effectiveDelta) } : c))
          }
          shiftedClipIds.push(...cids)
        }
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
      id: `ov:${i}:${ov.time.toFixed(3)}`,
      start: ov.time,
      end,
      text: ov.text,
      source: 'override',
      origTime: ov.time
    })
  }

  return blocks.sort((a, b) => a.start - b.start)
}

export function normalizeLoadedProject(raw: Project): Project {
  const nextClips = (raw.clips ?? []).map((c) => {
    let changed = false
    let nextTf = c.transform
    if (nextTf) {
      const zMode = nextTf.zoom ? normalizeMoveMode(nextTf.zoom.mode) : undefined
      const xMode = nextTf.xMove ? normalizeMoveMode(nextTf.xMove.mode) : undefined
      const yMode = nextTf.yMove ? normalizeMoveMode(nextTf.yMove.mode) : undefined
      const hasDefRot = nextTf.rotation !== undefined && Math.abs(nextTf.rotation) < 1e-4
      const hasDefSx = nextTf.scaleX !== undefined && Math.abs(nextTf.scaleX - 1) < 1e-4
      const hasDefSy = nextTf.scaleY !== undefined && Math.abs(nextTf.scaleY - 1) < 1e-4
      if (
        (nextTf.zoom && zMode !== nextTf.zoom.mode) ||
        (nextTf.xMove && xMode !== nextTf.xMove.mode) ||
        (nextTf.yMove && yMode !== nextTf.yMove.mode) ||
        hasDefRot ||
        hasDefSx ||
        hasDefSy
      ) {
        nextTf = {
          ...nextTf,
          zoom: nextTf.zoom ? { ...nextTf.zoom, mode: zMode! } : undefined,
          xMove: nextTf.xMove ? { ...nextTf.xMove, mode: xMode! } : undefined,
          yMove: nextTf.yMove ? { ...nextTf.yMove, mode: yMode! } : undefined
        }
        if (hasDefRot) delete nextTf.rotation
        if (hasDefSx) delete nextTf.scaleX
        if (hasDefSy) delete nextTf.scaleY
        changed = true
      }
    }
    let nextMask = c.mask
    if (nextMask) {
      const legacyKeepOutside = (nextMask as unknown as { keep_outside?: boolean }).keep_outside
      if (nextMask.keepOutside === undefined && typeof legacyKeepOutside === 'boolean') {
        nextMask = { ...nextMask, keepOutside: legacyKeepOutside }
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
      const normKind = normalizeProjectTransitionKind(nextTrans.kind)
      if (normKind !== nextTrans.kind) {
        nextTrans = { ...nextTrans, kind: normKind }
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

    if (dropEmptyFx || kfChanged || cropChanged || dropZeroCrop || dropNoneBgFill || dropEmptyVf || dropEmptyAf) {
      changed = true
    }
    if (!changed) return c
    const outClip: Clip = {
      ...c,
      ...(nextTf ? { transform: nextTf } : {}),
      ...(nextMask ? { mask: nextMask } : {}),
      ...(nextLevels ? { levels: nextLevels } : {}),
      ...(nextTrans ? { transitionIn: nextTrans } : {}),
      ...(nextCrop ? { flexCrop: nextCrop } : {})
    }
    if (dropEmptyFx) delete outClip.fxStack
    if (kfChanged) {
      if (cleanedKf) outClip.keyframes = cleanedKf
      else delete outClip.keyframes
    }
    if (dropZeroCrop) delete outClip.flexCrop
    if (dropNoneBgFill) delete outClip.backgroundFill
    if (dropEmptyVf) delete outClip.ffmpegVf
    if (dropEmptyAf) delete outClip.ffmpegAf
    return outClip
  })

  const nextHistory = normalizeMagicHistory(raw.magicHistory)
  const nextCaptions = raw.captions
    ? {
        ...raw.captions,
        style: normalizeCaptionStyle(raw.captions.style)
      }
    : undefined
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
  const outProject: Project = {
    ...raw,
    clips: nextClips,
    ...(nextFolders ? { folders: nextFolders } : {}),
    ...(nextCaptions ? { captions: nextCaptions } : {}),
    ...(nextHistory ? { magicHistory: nextHistory } : raw.magicHistory ? { magicHistory: undefined } : {})
  }
  if (Array.isArray(outProject.multicamGroups) && outProject.multicamGroups.length === 0) {
    delete outProject.multicamGroups
  }
  return outProject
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
        if (!keepingIds.has(b.id) || b.trackID !== a.trackID) continue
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
        if (keepingIds.has(later.id) && later.trackID === c.trackID) {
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

export function removeClipsFromProject(p: Project, ids: Set<string>, ripple: boolean): Project {
  if (ids.size === 0) return p
  const unlockedIds = new Set<string>()
  for (const c of p.clips) {
    if (ids.has(c.id) && !isTrackLocked(p, c.trackID)) unlockedIds.add(c.id)
  }
  if (unlockedIds.size === 0) return p

  const holes: { trackID: string; start: number; duration: number }[] = []
  const kept: Clip[] = []

  for (const c of p.clips) {
    if (unlockedIds.has(c.id)) {
      if (ripple) holes.push({ trackID: c.trackID, start: c.start, duration: c.duration })
    } else {
      kept.push({ ...c })
    }
  }

  if (ripple && holes.length > 0) {
    holes.sort((a, b) => b.start - a.start)
    for (const h of holes) {
      for (const c of kept) {
        if (c.trackID === h.trackID && !isTrackLocked(p, c.trackID) && c.start >= h.start + h.duration - 1e-4) {
          c.start = Math.max(0, c.start - h.duration)
        }
      }
    }
  }

  return { ...p, clips: kept }
}

export function rippleTrimHead(p: Project, clipId: string, time: number): { project: Project; trimmed: boolean; newPlayhead: number } {
  const minDur = 1 / Math.max(1, p.fps)
  const target = p.clips.find((c) => c.id === clipId)
  if (!target || isTrackLocked(p, target.trackID)) {
    return { project: p, trimmed: false, newPlayhead: time }
  }
  const end = target.start + target.duration
  if (time <= target.start + minDur || time >= end - minDur) {
    return { project: p, trimmed: false, newPlayhead: time }
  }

  const groupIds = new Set<string>([target.id])
  if (target.linkID) {
    for (const c of p.clips) {
      if (c.linkID === target.linkID && !isTrackLocked(p, c.trackID)) {
        const cEnd = c.start + c.duration
        if (time > c.start + minDur && time < cEnd - minDur) {
          groupIds.add(c.id)
        }
      }
    }
  }

  const trackShifts = new Map<string, { afterTime: number; delta: number }>()
  const nextClips = p.clips.map((c) => {
    if (!groupIds.has(c.id)) return { ...c }
    const origStart = c.start
    const delta = time - origStart
    trackShifts.set(c.trackID, { afterTime: origStart + c.duration, delta })
    const trimmed = trimClipHeadTo(c, time)
    // Ripple head pulls the trimmed clip back to its original start position.
    return { ...trimmed, start: origStart }
  })

  for (const c of nextClips) {
    if (groupIds.has(c.id)) continue
    const shift = trackShifts.get(c.trackID)
    if (shift && !isTrackLocked(p, c.trackID) && c.start >= shift.afterTime - 1e-4) {
      c.start = Math.max(0, c.start - shift.delta)
    }
  }

  return { project: { ...p, clips: nextClips }, trimmed: true, newPlayhead: target.start }
}

export function rippleTrimTail(p: Project, clipId: string, time: number): { project: Project; trimmed: boolean } {
  const minDur = 1 / Math.max(1, p.fps)
  const target = p.clips.find((c) => c.id === clipId)
  if (!target || isTrackLocked(p, target.trackID)) {
    return { project: p, trimmed: false }
  }
  const end = target.start + target.duration
  if (time <= target.start + minDur || time >= end - minDur) {
    return { project: p, trimmed: false }
  }

  const groupIds = new Set<string>([target.id])
  if (target.linkID) {
    for (const c of p.clips) {
      if (c.linkID === target.linkID && !isTrackLocked(p, c.trackID)) {
        const cEnd = c.start + c.duration
        if (time > c.start + minDur && time < cEnd - minDur) {
          groupIds.add(c.id)
        }
      }
    }
  }

  const trackShifts = new Map<string, { oldEnd: number; delta: number }>()
  const nextClips = p.clips.map((c) => {
    if (!groupIds.has(c.id)) return { ...c }
    const oldEnd = c.start + c.duration
    const delta = oldEnd - time
    trackShifts.set(c.trackID, { oldEnd, delta })
    return trimClipTailTo(c, time)
  })

  for (const c of nextClips) {
    if (groupIds.has(c.id)) continue
    const shift = trackShifts.get(c.trackID)
    if (shift && !isTrackLocked(p, c.trackID) && c.start >= shift.oldEnd - 1e-4) {
      c.start = Math.max(0, c.start - shift.delta)
    }
  }

  return { project: { ...p, clips: nextClips }, trimmed: true }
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

export function closeAllGaps(p: Project): { project: Project; changed: boolean } {
  const allTracks = [...p.videoTracks, ...p.audioTracks]
  let changed = false
  const startOverrides = new Map<string, number>()

  for (const tr of allTracks) {
    if (tr.locked) continue
    const trClips = p.clips
      .filter((c) => c.trackID === tr.id)
      .sort((a, b) => a.start - b.start)
    let cursor = 0
    for (const c of trClips) {
      if (Math.abs(c.start - cursor) > 1e-4) {
        startOverrides.set(c.id, cursor)
        changed = true
      }
      cursor += c.duration
    }
  }

  if (!changed) return { project: p, changed: false }
  return {
    project: {
      ...p,
      clips: p.clips.map((c) => (startOverrides.has(c.id) ? { ...c, start: startOverrides.get(c.id)! } : c))
    },
    changed: true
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
    greenScreen?: ChromaKey
    dropShadow?: DropShadow
    fxStack?: FxEffectItem[]
    flexCrop?: ClipFlexCrop
    backgroundFill?: ClipBackgroundFill
    ffmpegVf?: string
  }
  transform?: ClipTransform
  audio?: {
    gainDB: number
    fadeIn: number
    fadeOut: number
    fadeInCurve?: Clip['fadeInCurve']
    fadeOutCurve?: Clip['fadeOutCurve']
    voiceIsolation?: VoiceIsolation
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
      greenScreen: clip.greenScreen ? { ...clip.greenScreen } : undefined,
      dropShadow: clip.dropShadow ? { ...clip.dropShadow, color: { ...clip.dropShadow.color } } : undefined,
      fxStack: clip.fxStack ? (JSON.parse(JSON.stringify(clip.fxStack)) as FxEffectItem[]) : undefined,
      flexCrop: clip.flexCrop ? { ...clip.flexCrop } : undefined,
      backgroundFill: clip.backgroundFill
        ? { ...clip.backgroundFill, ...(clip.backgroundFill.color ? { color: { ...clip.backgroundFill.color } } : {}) }
        : undefined,
      ffmpegVf: clip.ffmpegVf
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
    const isVisual = c.kind === 'video' || c.kind === 'image' || c.kind === 'solid'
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
      next.greenScreen = copied.effects.greenScreen ? { ...copied.effects.greenScreen } : undefined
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
