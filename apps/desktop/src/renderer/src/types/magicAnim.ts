import type {
  MagicDagTask as PreloadMagicDagTask,
  MagicGhostClip as PreloadMagicGhostClip,
  MagicShowOp as PreloadMagicShowOp,
  MagicShowPlan as PreloadMagicShowPlan,
  MagicStageEvent as PreloadMagicStageEvent,
  MagicStageNote as PreloadMagicStageNote,
  MagicStageState as PreloadMagicStageState,
  SwarmActionKind,
  SwarmEvent,
  SwarmGradeDelta,
  SwarmZone
} from '../../../preload/index.d'
import { normalizeLoadedProject, type Clip, type Project } from './project'

export type MagicDagTask = PreloadMagicDagTask

export type MagicActionKind = SwarmActionKind

export type MagicStageState = PreloadMagicStageState

export type MagicGradeDelta = SwarmGradeDelta

export type RichSwarmEvent = SwarmEvent

export interface MagicGhostClip extends Omit<PreloadMagicGhostClip, 'kind'> {
  kind: PreloadMagicGhostClip['kind'] | string
}

export interface MagicShowOp extends PreloadMagicShowOp {
  clipIds?: string[]
  track?: string
}

export interface MagicNotePayload extends Partial<PreloadMagicStageNote> {
  agent: string
  text: string
  detail?: string
  changed?: boolean
  color?: string
}

export interface MagicShowPlan extends Partial<Omit<PreloadMagicShowPlan, 'ops' | 'ghostClips'>> {
  worker?: string
  agent?: string
  color?: string
  baseRoomJson?: string
  finalRoomJson?: string
  draftToken?: string
  ops: MagicShowOp[]
  ghostClips?: MagicGhostClip[]
  dag?: { tasks: MagicDagTask[] }
  summary?: string
  detail?: string
  changed?: boolean
  historyEntry?: {
    prompt: string
    mode: string
    summary: string
    beforeRoomJson?: string
    changedCount?: number
  }
}

export interface MagicStageEvent extends Omit<PreloadMagicStageEvent, 'worker' | 'color' | 'ghostClips' | 'showPlan' | 'note'> {
  worker?: string
  color?: string
  ghostClips?: MagicGhostClip[]
  showPlan?: MagicShowPlan
  note?: MagicNotePayload
}

export interface MagicMarks {
  selected: Set<string>
  left: Set<string>
  right: Set<string>
  gain: Map<string, number>
  fadeIn: Set<string>
  fadeOut: Set<string>
  snaps: number[]
  cuts: number[]
}

export interface TimelineClipSpec {
  trackID: string
  start: number
  duration: number
}

export interface TimelineCanvasHandle {
  getClipScreenRect: (clipIdOrSpec: string | TimelineClipSpec, projectOverride?: Project) => DOMRect | null
  getTimeScreenX: (timeSec: number) => number | null
  getTimelineBodyRect: () => DOMRect | null
  getTimelineTrackViewportRect?: () => DOMRect | null
  fitTimelineAnimated: (targetDuration: number, progress: number) => void
  resetFitAnimationBase: () => void
  invalidateDynamic: () => void
}

export function createEmptyMagicMarks(): MagicMarks {
  return {
    selected: new Set<string>(),
    left: new Set<string>(),
    right: new Set<string>(),
    gain: new Map<string, number>(),
    fadeIn: new Set<string>(),
    fadeOut: new Set<string>(),
    snaps: [],
    cuts: []
  }
}

export function fnv1a32(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export function hsbToHex(h: number, s: number, b: number): string {
  const hue = ((h % 1) + 1) % 1
  const i = Math.floor(hue * 6)
  const f = hue * 6 - i
  const p = b * (1 - s)
  const q = b * (1 - f * s)
  const t = b * (1 - (1 - f) * s)
  let r = 0
  let g = 0
  let bl = 0
  switch (i % 6) {
    case 0:
      r = b
      g = t
      bl = p
      break
    case 1:
      r = q
      g = b
      bl = p
      break
    case 2:
      r = p
      g = b
      bl = t
      break
    case 3:
      r = p
      g = q
      bl = b
      break
    case 4:
      r = t
      g = p
      bl = b
      break
    default:
      r = b
      g = p
      bl = q
      break
  }
  const toHex = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(bl)}`
}

// Original Editroom golden-angle swarm cursor palette: hue = (i * 0.61803398875) % 1, s = 0.68, b = 0.97
export function goldenAngleColor(index: number): string {
  return hsbToHex((index * 0.61803398875 + 0.04) % 1, 0.68, 0.97)
}

// Original Editroom agent palette: Claude #D97757, Codex/ChatGPT #10A37F, Antigravity #4EA1FF, else FNV-1a
export function agentColor(agent: string, explicitColor?: string): string {
  if (explicitColor && /^#[0-9a-fA-F]{6}$/.test(explicitColor)) return explicitColor
  const s = (agent || '').toLowerCase()
  if (s.includes('claude')) return '#D97757'
  if (s.includes('codex') || s.includes('chatgpt') || s.includes('openai')) return '#10A37F'
  if (s.includes('antigravity') || s.includes('gemini')) return '#4EA1FF'
  if (s.includes('magic') || s.includes('auto') || s.includes('local')) return '#FF5B2E'
  const h = (fnv1a32(agent || 'agent') % 360) / 360
  return hsbToHex(h, 0.66, 0.95)
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return [255, 91, 46]
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ]
}

export function mixHexColor(hexA: string, hexB: string, ratioB: number): string {
  const [r1, g1, b1] = hexToRgb(hexA)
  const [r2, g2, b2] = hexToRgb(hexB)
  const k = Math.max(0, Math.min(1, ratioB))
  const r = Math.round(r1 + (r2 - r1) * k)
  const g = Math.round(g1 + (g2 - g1) * k)
  const b = Math.round(b1 + (b2 - b1) * k)
  return `rgb(${r}, ${g}, ${b})`
}

export function magicEaseInOut(t: number): number {
  const u = Math.max(0, Math.min(1, t))
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
}

export function magicEaseOut(t: number): number {
  const u = Math.max(0, Math.min(1, t))
  return 1 - Math.pow(1 - u, 3)
}

export function quadBezierClamped(
  p0: { x: number; y: number },
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  t: number,
  vw: number,
  vh: number
): { x: number; y: number } {
  const u = Math.max(0, Math.min(1, t))
  const inv = 1 - u
  const x = inv * inv * p0.x + 2 * inv * u * p1.x + u * u * p2.x
  const y = inv * inv * p0.y + 2 * inv * u * p1.y + u * u * p2.y
  return {
    x: Math.max(8, Math.min(Math.max(16, vw - 14), x)),
    y: Math.max(8, Math.min(Math.max(16, vh - 14), y))
  }
}

export function computeArcControlPoint(
  p0: { x: number; y: number },
  p2: { x: number; y: number },
  seed: number,
  vw: number,
  vh: number
): { x: number; y: number } {
  const dx = p2.x - p0.x
  const dy = p2.y - p0.y
  const dist = Math.hypot(dx, dy)
  const mx = (p0.x + p2.x) * 0.5
  const my = (p0.y + p2.y) * 0.5
  if (dist < 10) return { x: mx, y: my }
  const nx = -dy / dist
  const ny = dx / dist
  const sign = seed % 2 === 0 ? 1 : -1
  const bow = Math.min(120, Math.max(22, dist * 0.22)) * sign
  return {
    x: Math.max(18, Math.min(Math.max(32, vw - 18), mx + nx * bow)),
    y: Math.max(18, Math.min(Math.max(32, vh - 18), my + ny * bow))
  }
}

import {
  clampPointInRect,
  clampRectToViewport,
  computeAssetFallbackCardRect,
  makeRectSafe,
  type RectLike
} from '../utils/timelineLayout'

export {
  clampPointInRect,
  clampRectToViewport,
  computeAssetFallbackCardRect,
  makeRectSafe,
  type RectLike
}

export function getAnchorRect(name: string): DOMRect | null {
  const el = document.querySelector(`[data-magic-anchor="${name}"]`) as HTMLElement | null
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return null
  return r
}

export function getZoneRect(zone: SwarmZone): DOMRect | null {
  const el = document.querySelector(`[data-swarm-zone="${zone}"]`) as HTMLElement | null
  if (!el) return null
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return null
  return r
}

export function getAssetCardRect(assetId: string): DOMRect | null {
  const card = document.querySelector(`[data-magic-asset-id="${assetId}"]`) as HTMLElement | null
  const listRect = getAnchorRect('library-list') ?? getAnchorRect('library')
  if (card) {
    const r = card.getBoundingClientRect()
    if (r.width > 4 && r.height > 4) {
      if (!listRect) return r
      const left = Math.max(r.left, listRect.left)
      const top = Math.max(r.top, listRect.top)
      const right = Math.min(r.right, listRect.right)
      const bottom = Math.min(r.bottom, listRect.bottom)
      if (right - left > 8 && bottom - top > 8) {
        return makeRectSafe(left, top, right - left, bottom - top)
      }
      // Card scrolled outside visible library viewport -> originate strictly inside visible library list.
      return computeAssetFallbackCardRect(r, listRect)
    }
  }
  if (listRect) {
    return computeAssetFallbackCardRect(null, listRect)
  }
  return null
}

export function getVisibleAssetRects(): Array<{ assetId: string; rect: DOMRect }> {
  const listRect = getAnchorRect('library-list') ?? getAnchorRect('library')
  const nodes = document.querySelectorAll('[data-magic-asset-id]')
  const out: Array<{ assetId: string; rect: DOMRect }> = []
  nodes.forEach((node) => {
    const el = node as HTMLElement
    const assetId = el.getAttribute('data-magic-asset-id')
    if (!assetId) return
    const r = el.getBoundingClientRect()
    if (r.width < 6 || r.height < 6) return
    if (listRect) {
      const left = Math.max(r.left, listRect.left)
      const top = Math.max(r.top, listRect.top)
      const right = Math.min(r.right, listRect.right)
      const bottom = Math.min(r.bottom, listRect.bottom)
      if (right - left > 12 && bottom - top > 12) {
        out.push({ assetId, rect: new DOMRect(left, top, right - left, bottom - top) })
      }
    } else {
      out.push({ assetId, rect: r })
    }
  })
  return out
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

export function parseProjectSafe(roomJson?: string): Project | null {
  if (!roomJson) return null
  try {
    const parsed = JSON.parse(roomJson) as { project?: Project }
    const p = (parsed.project ?? parsed) as Project
    if (p && Array.isArray(p.clips) && Array.isArray(p.videoTracks)) {
      return normalizeLoadedProject(p)
    }
  } catch {
    // ignore
  }
  return null
}

// Synthesize rich MagicShowPlan ops + ghostClips whenever only base & final project snapshots exist.
export function synthesizeShowPlanFromProjects(
  baseProj: Project,
  finalProj: Project,
  opts?: { worker?: string; color?: string; summary?: string; detail?: string }
): MagicShowPlan {
  const baseById = new Map<string, Clip>(baseProj.clips.map((c) => [c.id, c]))
  const finalById = new Map<string, Clip>(finalProj.clips.map((c) => [c.id, c]))
  const ops: MagicShowOp[] = []
  const ghostClips: MagicGhostClip[] = []

  // Removed clips
  for (const bc of baseProj.clips) {
    if (!finalById.has(bc.id)) {
      ops.push({
        id: `rm-${bc.id}`,
        kind: 'remove',
        clipId: bc.id,
        trackID: bc.trackID,
        start: bc.start,
        duration: bc.duration,
        label: 'Remove'
      })
    }
  }

  // Added clips
  const addedClips = finalProj.clips
    .filter((fc) => !baseById.has(fc.id))
    .sort((a, b) => a.start - b.start)

  for (const fc of addedClips) {
    ghostClips.push({
      id: fc.id,
      trackID: fc.trackID,
      kind: fc.kind,
      start: fc.start,
      duration: fc.duration,
      linkID: fc.linkID,
      assetID: fc.assetID
    })
    if (fc.kind === 'text') {
      ops.push({
        id: `type-${fc.id}`,
        kind: 'type',
        clipId: fc.id,
        trackID: fc.trackID,
        start: fc.start,
        toTime: fc.start,
        duration: fc.duration,
        typedText: fc.text?.string || 'Title',
        label: fc.text?.string || 'Title'
      })
    } else {
      ops.push({
        id: `place-${fc.id}`,
        kind: 'place',
        clipId: fc.id,
        assetId: fc.assetID,
        trackID: fc.trackID,
        start: fc.start,
        toTime: fc.start,
        duration: fc.duration,
        linkID: fc.linkID,
        label: 'Place'
      })
    }
    if (fc.transitionIn && fc.transitionIn.duration > 0) {
      ops.push({
        id: `tr-${fc.id}`,
        kind: 'transition',
        clipId: fc.id,
        trackID: fc.trackID,
        toTime: fc.start,
        transitionKind: fc.transitionIn.kind,
        label: fc.transitionIn.kind
      })
    }
    if (
      fc.grade &&
      (fc.grade.look ||
        Math.abs(fc.grade.exposure) > 0.01 ||
        Math.abs(fc.grade.contrast) > 0.5 ||
        Math.abs(fc.grade.saturation) > 0.5)
    ) {
      ops.push({
        id: `gr-${fc.id}`,
        kind: fc.grade.look ? 'look' : 'grade',
        clipId: fc.id,
        trackID: fc.trackID,
        gradeDelta: {
          look: fc.grade.look,
          exposure: fc.grade.exposure,
          contrast: fc.grade.contrast,
          saturation: fc.grade.saturation
        },
        label: fc.grade.look || 'Grade'
      })
    }
  }

  // Modified clips
  for (const fc of finalProj.clips) {
    const bc = baseById.get(fc.id)
    if (!bc) continue
    if (Math.abs(fc.start - bc.start) > 0.02 && Math.abs(fc.duration - bc.duration) <= 0.02) {
      ops.push({
        id: `mv-${fc.id}`,
        kind: 'move',
        clipId: fc.id,
        trackID: fc.trackID,
        fromTime: bc.start,
        toTime: fc.start,
        duration: fc.duration,
        label: 'Move'
      })
    } else if (Math.abs(fc.start - bc.start) > 0.02) {
      ops.push({
        id: `th-${fc.id}`,
        kind: 'trim_head',
        clipId: fc.id,
        trackID: fc.trackID,
        fromTime: bc.start,
        toTime: fc.start,
        duration: fc.duration,
        label: 'Trim'
      })
    } else if (Math.abs(fc.duration - bc.duration) > 0.02) {
      ops.push({
        id: `tt-${fc.id}`,
        kind: 'trim_tail',
        clipId: fc.id,
        trackID: fc.trackID,
        fromTime: bc.start + bc.duration,
        toTime: fc.start + fc.duration,
        duration: fc.duration,
        label: 'Trim'
      })
    }
    if (JSON.stringify(fc.grade) !== JSON.stringify(bc.grade) && fc.grade) {
      ops.push({
        id: `gr-${fc.id}`,
        kind: fc.grade.look && fc.grade.look !== bc.grade?.look ? 'look' : 'grade',
        clipId: fc.id,
        trackID: fc.trackID,
        gradeDelta: {
          look: fc.grade.look,
          exposure: fc.grade.exposure,
          contrast: fc.grade.contrast,
          saturation: fc.grade.saturation
        },
        label: fc.grade.look || 'Grade'
      })
    }
    if (JSON.stringify(fc.transitionIn) !== JSON.stringify(bc.transitionIn) && fc.transitionIn) {
      ops.push({
        id: `tr-${fc.id}`,
        kind: 'transition',
        clipId: fc.id,
        trackID: fc.trackID,
        toTime: fc.start,
        transitionKind: fc.transitionIn.kind,
        label: fc.transitionIn.kind
      })
    }
    if (Math.abs(fc.fadeIn - bc.fadeIn) > 0.02) {
      ops.push({
        id: `fi-${fc.id}`,
        kind: 'fade_in',
        clipId: fc.id,
        trackID: fc.trackID,
        fadeSec: fc.fadeIn,
        label: 'Fade in'
      })
    }
    if (Math.abs(fc.fadeOut - bc.fadeOut) > 0.02) {
      ops.push({
        id: `fo-${fc.id}`,
        kind: 'fade_out',
        clipId: fc.id,
        trackID: fc.trackID,
        fadeSec: fc.fadeOut,
        label: 'Fade out'
      })
    }
    if (Math.abs(fc.gainDB - bc.gainDB) > 0.2) {
      ops.push({
        id: `gn-${fc.id}`,
        kind: 'gain',
        clipId: fc.id,
        trackID: fc.trackID,
        gainDb: fc.gainDB,
        label: `${fc.gainDB >= 0 ? '+' : ''}${Math.round(fc.gainDB)} dB`
      })
    }
    if (fc.kind === 'text' && fc.text?.string !== bc.text?.string) {
      ops.push({
        id: `tx-${fc.id}`,
        kind: 'type',
        clipId: fc.id,
        trackID: fc.trackID,
        start: fc.start,
        duration: fc.duration,
        typedText: fc.text?.string || 'Title',
        label: fc.text?.string || 'Title'
      })
    }
  }

  return {
    worker: opts?.worker || 'Magic AI',
    color: opts?.color || agentColor(opts?.worker || 'Magic AI'),
    baseRoomJson: JSON.stringify({ version: 1, project: baseProj }),
    finalRoomJson: JSON.stringify({ version: 1, project: finalProj }),
    ops,
    ghostClips,
    summary: opts?.summary,
    detail: opts?.detail,
    changed: ops.length > 0 || JSON.stringify(baseProj.clips) !== JSON.stringify(finalProj.clips)
  }
}

export function inferActionKindFromTool(tool: string): MagicActionKind {
  const t = (tool || '').toLowerCase()
  if (t.includes('add_title') || t.includes('set_title')) return 'type'
  if (t.includes('add_clip') || t.includes('add_solid') || t.includes('auto_edit')) return 'place'
  if (t.includes('split') || t.includes('silence')) return 'blade'
  if (t.includes('trim')) return 'trim_tail'
  if (t.includes('move') || t.includes('close_gaps')) return 'move'
  if (t.includes('remove') || t.includes('delete')) return 'remove'
  if (t.includes('look') || t.includes('lut')) return 'look'
  if (t.includes('grade') || t.includes('color') || t.includes('levels') || t.includes('hue')) return 'grade'
  if (t.includes('transition')) return 'transition'
  if (t.includes('fade')) return 'fade_in'
  if (t.includes('audio') || t.includes('gain') || t.includes('duck')) return 'gain'
  if (t.includes('analyze') || t.includes('transcribe') || t.includes('search')) return 'analyze'
  if (t.includes('frame') || t.includes('scope') || t.includes('inspect') || t.includes('health')) return 'inspect'
  return 'other'
}
