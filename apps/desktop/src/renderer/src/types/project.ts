// 100% schema-compatible TypeScript model for Editroom / OpenEditroom .room v1 JSON.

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

export interface ZoomMove {
  mode: 'in' | 'out' | 'in_out'
  from?: number
  p1: number
  p2: number
  p3: number
  p4: number
  smooth: boolean
}

export interface AxisMove {
  mode: 'in' | 'out' | 'in_out'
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
  zoom?: ZoomMove
  xMove?: AxisMove
  yMove?: AxisMove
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

export interface Transition {
  kind: 'dissolve' | 'dipToBlack' | 'wipe'
  duration: number
}

export interface Track {
  id: string
  kind: 'video' | 'audio'
  hidden: boolean
  muted: boolean
  gainDB: number
  solo: boolean
  locked: boolean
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
  fadeIn: number
  fadeOut: number
  fadeInCurve?: 'linear' | 'easeIn' | 'easeOut' | 'smooth'
  fadeOutCurve?: 'linear' | 'easeIn' | 'easeOut' | 'smooth'
  gainDB: number
  linkID?: string
  color: RGBA
  text: {
    string: string
    fontName: string
    bold: boolean
    size: number
    color: RGBA
    x: number
    y: number
  }
  grade?: ColorGrade
  transform?: ClipTransform
  transitionIn?: Transition
  ramp?: SpeedRamp
  hueSaturation?: HueSaturation
  levels?: LevelsAdjust
  mask?: ClipMask
  greenScreen?: ChromaKey
  voiceIsolation?: VoiceIsolation
}

export interface Marker {
  id: string
  time: number
  name: string
  tint: 'white' | 'yellow' | 'green' | 'blue' | 'purple' | 'red'
}

export interface MagicHistoryEntry {
  id: string
  time: number
  prompt: string
  mode: string
  summary: string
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
  magicHistory?: MagicHistoryEntry[]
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

export function splitProjectAt(p: Project, time: number, targetIds?: Set<string>): Project {
  const minDur = 1 / Math.max(1, p.fps)
  const nextClips: Clip[] = []
  const linkMap = new Map<string, string>()

  for (const c of p.clips) {
    const end = c.start + c.duration
    if ((targetIds && targetIds.size > 0 && !targetIds.has(c.id)) || time <= c.start + minDur || time >= end - minDur) {
      nextClips.push(c)
      continue
    }
    const leftDur = time - c.start
    const rightDur = end - time
    let rightLink = c.linkID
    if (c.linkID) {
      if (!linkMap.has(c.linkID)) linkMap.set(c.linkID, makeUuid())
      rightLink = linkMap.get(c.linkID)
    }
    const left: Clip = { ...c, duration: leftDur, fadeOut: Math.min(c.fadeOut, leftDur) }
    const right: Clip = {
      ...c,
      id: makeUuid(),
      linkID: rightLink,
      start: time,
      duration: rightDur,
      sourceStart: c.kind === 'video' || c.kind === 'audio' ? c.sourceStart + leftDur * c.speed : c.sourceStart,
      fadeIn: Math.min(c.fadeIn, rightDur),
      transitionIn: undefined
    }
    nextClips.push(left, right)
  }

  return { ...p, clips: nextClips }
}

export function removeClipsFromProject(p: Project, ids: Set<string>, ripple: boolean): Project {
  if (ids.size === 0) return p
  const holes: { trackID: string; start: number; duration: number }[] = []
  const kept: Clip[] = []

  for (const c of p.clips) {
    if (ids.has(c.id)) {
      if (ripple) holes.push({ trackID: c.trackID, start: c.start, duration: c.duration })
    } else {
      kept.push({ ...c })
    }
  }

  if (ripple && holes.length > 0) {
    holes.sort((a, b) => b.start - a.start)
    for (const h of holes) {
      for (const c of kept) {
        if (c.trackID === h.trackID && c.start >= h.start + h.duration - 1e-4) {
          c.start = Math.max(0, c.start - h.duration)
        }
      }
    }
  }

  return { ...p, clips: kept }
}
