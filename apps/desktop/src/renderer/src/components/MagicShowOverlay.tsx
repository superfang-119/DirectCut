// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useRef } from 'react'
import {
  agentColor,
  clampPointInRect,
  clampRectToViewport,
  computeArcControlPoint,
  createEmptyMagicMarks,
  fnv1a32,
  getAnchorRect,
  getAssetCardRect,
  getZoneRect,
  goldenAngleColor,
  inferActionKindFromTool,
  magicEaseInOut,
  magicEaseOut,
  makeRectSafe,
  mixHexColor,
  parseProjectSafe,
  prefersReducedMotion,
  quadBezierClamped,
  type MagicActionKind,
  type MagicMarks,
  type MagicShowOp,
  type MagicShowPlan,
  type RichSwarmEvent,
  type TimelineCanvasHandle
} from '../types/magicAnim'
import { projectDuration, type Project } from '../types/project'

interface MagicShowOverlayProps {
  enabled: boolean
  project: Project
  thumbs: Record<string, string>
  resolvedTheme: 'jianying' | 'dark' | 'grey' | 'amber' | 'light'
  timelineRef: React.RefObject<TimelineCanvasHandle | null>
  magicMarksRef: React.MutableRefObject<MagicMarks | null>
  landedClipIdsRef: React.MutableRefObject<Set<string>>
  activeShowPlan: MagicShowPlan | null
  showTriggerSeq: number
  abortSeq: number
  onShowComplete: (plan: MagicShowPlan) => void
  onPreviewFlash?: (timeSec: number) => void
  onPrepareViewport?: (focus: { timeSec: number; trackId?: string }) => void
}

// 7-vertex Editroom vector pointer geometry (18x24, anchor at (2, 2))
const POINTER_VERTICES: ReadonlyArray<[number, number]> = [
  [2, 2],
  [2, 18.5],
  [6.2, 14.6],
  [9.1, 21],
  [11.6, 19.9],
  [8.8, 13.6],
  [14.4, 13.6]
]

interface Point {
  x: number
  y: number
}

interface SwarmTask {
  op: MagicShowOp
  startMs: number
  flyMs: number
  actMs: number
  from: Point
  to: Point
  ctrl: Point
  dragFrom?: Point
  dragTo?: Point
  sourceRect?: DOMRect
  targetRect?: DOMRect
  cardSlot?: number
  cardFlyOutStartMs?: number
  landedNotified?: boolean
  rippleEmitted?: boolean
}

interface SwarmCursorActor {
  id: number
  color: string
  birthMs: number
  returnStartMs: number
  returnEndMs: number
  tasks: SwarmTask[]
  seed: number
}

interface GradeCardProp {
  slot: number
  clipId: string
  op?: MagicShowOp
  color: string
  look?: string
  exposure: number
  contrast: number
  saturation: number
  enterMs: number
  actStartMs: number
  actEndMs: number
  flyEndMs: number
  targetCenter: Point
}

interface TransitionMenuProp {
  x: number
  y: number
  op?: MagicShowOp
  kind: string
  color: string
  startMs: number
  endMs: number
}

interface LandingRipple {
  x: number
  y: number
  color: string
  bornMs: number
  durMs: number
}

interface ActiveSwarmSession {
  plan: MagicShowPlan
  finalProject: Project | null
  refProj: Project
  startWallMs: number
  endMs: number
  fitStartMs: number
  fitDurationSec: number
  cursors: SwarmCursorActor[]
  gradeCards: GradeCardProp[]
  gradeClipCount: number
  gradeStartMs: number
  gradeEndMs: number
  menus: TransitionMenuProp[]
  landingRipples: LandingRipple[]
  flashTimes: number[]
  nextFlashMs: number
  flashIdx: number
}

interface PerformerItem {
  ev: RichSwarmEvent
  kind: MagicActionKind
  color: string
  startMs: number
  flyMs: number
  actMs: number
  from: Point
  to: Point
  ctrl: Point
  dragFrom?: Point
  dragTo?: Point
  sourceRect?: DOMRect
  targetRect?: DOMRect
  label: string
}

interface PresenceSlot {
  agent: string
  color: string
  x: number
  y: number
  hash: number
  parkedAtMs: number
  lingerMs: number // 12,000ms
  fadeMs: number // 500ms
}

function drawDagWaveBanner(
  ctx: CanvasRenderingContext2D,
  vw: number,
  plan: MagicShowPlan,
  relMs: number,
  endMs: number
): void {
  const tasks = plan.dag?.tasks
  if (!tasks || tasks.length === 0) return

  const waveNumbers = Array.from(new Set(tasks.map((t) => Math.max(0, Math.floor(Number(t.wave) || 0))))).sort(
    (a, b) => a - b
  )
  const totalWaves = Math.max(1, waveNumbers.length)
  const progress = Math.max(0, Math.min(0.9999, relMs / Math.max(1, endMs)))
  const waveIdx = Math.min(totalWaves - 1, Math.floor(progress * totalWaves))
  const curWaveNum = waveNumbers[waveIdx]
  const curTasks = tasks.filter((t) => Math.max(0, Math.floor(Number(t.wave) || 0)) === curWaveNum)
  const labels = curTasks
    .map((t) => (t.label || t.tool || '').trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' + ')
  const waveTitle = `Wave ${waveIdx + 1}/${totalWaves}`
  const detailText = labels ? `${waveTitle} · ${labels}` : `${waveTitle} · ${curTasks.length} task(s)`

  ctx.save()
  ctx.font = '600 11px "Cascadia Mono", Consolas, monospace'
  const textW = ctx.measureText(detailText).width
  const dotsW = totalWaves * 10 + 6
  const pillW = Math.min(Math.max(196, Math.ceil(textW) + dotsW + 34), Math.max(220, vw - 48))
  const pillH = 26
  const px = Math.round((vw - pillW) * 0.5)
  const py = 48

  ctx.fillStyle = 'rgba(18, 18, 22, 0.88)'
  ctx.strokeStyle = plan.color || '#FF5B2E'
  ctx.lineWidth = 1.2
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
  ctx.shadowBlur = 12
  ctx.beginPath()
  ctx.roundRect(px, py, pillW, pillH, 13)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.stroke()

  // Wave indicator dots
  const dotStartX = px + 12
  const dotY = py + pillH * 0.5
  for (let i = 0; i < totalWaves; i++) {
    ctx.beginPath()
    ctx.arc(dotStartX + i * 10, dotY, i === waveIdx ? 3.5 : 2.5, 0, Math.PI * 2)
    ctx.fillStyle =
      i < waveIdx ? '#38d37b' : i === waveIdx ? plan.color || '#FF5B2E' : 'rgba(255, 255, 255, 0.25)'
    ctx.fill()
  }

  ctx.fillStyle = '#f2f2f0'
  ctx.textBaseline = 'middle'
  const textX = dotStartX + dotsW + 4
  ctx.save()
  ctx.beginPath()
  ctx.rect(textX, py, pillW - (textX - px) - 10, pillH)
  ctx.clip()
  ctx.fillText(detailText, textX, dotY + 0.5)
  ctx.restore()
  ctx.restore()
}

function drawVectorPointer(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  scale: number,
  alpha: number,
  label: string,
  vw: number,
  vh: number
): void {
  if (alpha <= 0.01) return
  ctx.save()
  ctx.globalAlpha = alpha

  // Pointer scaled around tip anchor (2, 2)
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  ctx.translate(-2, -2)
  ctx.shadowColor = 'rgba(0, 0, 0, 0.48)'
  ctx.shadowBlur = 2.5
  ctx.shadowOffsetX = 0
  ctx.shadowOffsetY = 1.5
  ctx.fillStyle = color
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1.3
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(POINTER_VERTICES[0][0], POINTER_VERTICES[0][1])
  for (let i = 1; i < POINTER_VERTICES.length; i++) {
    ctx.lineTo(POINTER_VERTICES[i][0], POINTER_VERTICES[i][1])
  }
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()

  // Label pill clamped safely inside viewport boundaries
  if (label) {
    ctx.font = '600 10px "Segoe UI", -apple-system, sans-serif'
    const textW = ctx.measureText(label).width
    const pw = Math.min(180, Math.ceil(textW) + 10)
    const ph = 16
    let px = x + 10
    let py = y + 26
    if (px + pw > vw - 6) px = x - pw - 6
    if (py + ph > vh - 6) py = y - ph - 6
    px = Math.max(6, Math.min(vw - pw - 6, px))
    py = Math.max(44, Math.min(vh - ph - 6, py))
    ctx.fillStyle = mixHexColor(color, '#000000', 0.18)
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)'
    ctx.shadowBlur = 4
    ctx.beginPath()
    ctx.roundRect(px, py, pw, ph, 4)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.fillStyle = '#ffffff'
    ctx.textBaseline = 'middle'
    ctx.save()
    ctx.beginPath()
    ctx.rect(px + 4, py, pw - 8, ph)
    ctx.clip()
    ctx.fillText(label, px + 5, py + ph * 0.5 + 0.5)
    ctx.restore()
  }

  ctx.restore()
}

function drawGradeCard(
  ctx: CanvasRenderingContext2D,
  card: GradeCardProp,
  baseX: number,
  baseY: number,
  cardW: number,
  nowRelMs: number,
  liveTargetCenter?: Point
): Point | null {
  const cardH = 96
  if (nowRelMs < card.enterMs || nowRelMs > card.flyEndMs) return null

  let x = baseX
  let y = baseY
  let scale = 1
  let alpha = 1
  let sliderP = 0
  const destCenter = liveTargetCenter ?? card.targetCenter

  if (nowRelMs < card.enterMs + 160) {
    // 160ms slide in from +40px right
    const u = magicEaseOut((nowRelMs - card.enterMs) / 160)
    x = baseX + (1 - u) * 40
    alpha = u
  } else if (nowRelMs <= card.actEndMs) {
    sliderP = magicEaseInOut(
      (nowRelMs - card.actStartMs) / Math.max(120, card.actEndMs - card.actStartMs)
    )
  } else {
    // 160ms shrink to 0.3x and fly into target timeline clip center
    const u = magicEaseInOut((nowRelMs - card.actEndMs) / Math.max(80, card.flyEndMs - card.actEndMs))
    const startCx = baseX + cardW * 0.5
    const startCy = baseY + cardH * 0.5
    const curCx = startCx + (destCenter.x - startCx) * u
    const curCy = startCy + (destCenter.y - startCy) * u
    scale = 1 - 0.7 * u
    alpha = 1 - u * 0.92
    x = curCx - (cardW * 0.5) * scale
    y = curCy - (cardH * 0.5) * scale
    sliderP = 1
  }

  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
  ctx.translate(x, y)
  ctx.scale(scale, scale)

  ctx.fillStyle = 'rgba(22, 22, 24, 0.94)'
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.lineWidth = 1
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
  ctx.shadowBlur = 14
  ctx.beginPath()
  ctx.roundRect(0, 0, cardW, cardH, 8)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.stroke()

  // Header + Look chip
  ctx.fillStyle = 'rgba(242, 242, 240, 0.72)'
  ctx.font = '600 9.5px "Cascadia Mono", Consolas, monospace'
  ctx.fillText('GRADE', 10, 16)
  if (card.look) {
    ctx.font = '600 9.5px "Segoe UI", sans-serif'
    const lw = Math.min(cardW - 72, ctx.measureText(card.look).width + 12)
    ctx.fillStyle = mixHexColor(card.color, '#000000', 0.25)
    ctx.beginPath()
    ctx.roundRect(cardW - lw - 8, 6, lw, 16, 4)
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.fillText(card.look, cardW - lw - 2, 17)
  }

  // 3 live animated sliders: Exposure / Contrast / Saturation
  const rows: Array<{ name: string; targetNorm: number }> = [
    { name: 'Exposure', targetNorm: Math.max(0.1, Math.min(0.9, 0.5 + (card.exposure / 2) * 0.4)) },
    { name: 'Contrast', targetNorm: Math.max(0.1, Math.min(0.9, 0.5 + (card.contrast / 50) * 0.4)) },
    { name: 'Saturate', targetNorm: Math.max(0.1, Math.min(0.9, 0.5 + (card.saturation / 100) * 0.4)) }
  ]
  let activeKnob: Point | null = null
  const trackX = 66
  const trackW = Math.max(60, cardW - 78)

  rows.forEach((row, idx) => {
    const ry = 36 + idx * 22
    const norm = 0.5 + (row.targetNorm - 0.5) * sliderP
    const kx = trackX + trackW * norm
    ctx.fillStyle = 'rgba(200, 200, 196, 0.78)'
    ctx.font = '500 10px "Segoe UI", sans-serif'
    ctx.fillText(row.name, 10, ry + 3)

    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.beginPath()
    ctx.roundRect(trackX, ry - 1.5, trackW, 3, 1.5)
    ctx.fill()

    ctx.fillStyle = card.color
    const fx0 = Math.min(trackX + trackW * 0.5, kx)
    ctx.fillRect(fx0, ry - 1.5, Math.abs(kx - (trackX + trackW * 0.5)), 3)

    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(kx, ry, 4.2, 0, Math.PI * 2)
    ctx.fill()

    if (idx === Math.min(2, Math.floor(sliderP * 3))) {
      activeKnob = { x: x + kx * scale, y: y + ry * scale }
    }
  })

  ctx.restore()
  return activeKnob
}

function formatTransitionMenuLabel(kind: string): string {
  switch (kind) {
    case 'dissolve':
      return 'Dissolve'
    case 'dipToBlack':
    case 'dip_to_black':
      return 'Dip to Black'
    case 'wipe':
      return 'Wipe'
    case 'whipPanLeft':
    case 'whip_pan_left':
      return 'Whip Pan L'
    case 'whipPanRight':
    case 'whip_pan_right':
      return 'Whip Pan R'
    case 'anticipationZoom':
    case 'anticipation_zoom':
      return 'Zoom Punch'
    case 'impactShake':
    case 'impact_shake':
      return 'Impact Shake'
    case 'rackFocus':
    case 'rack_focus':
      return 'Rack Focus'
    case 'burnDissolve':
    case 'burn_dissolve':
      return 'Burn Dissolve'
    case 'pageCurl':
    case 'page_curl':
      return 'Page Curl'
    case 'glitchCut':
    case 'glitch_cut':
      return 'Glitch Cut'
    case 'flashWhite':
    case 'flash_white':
      return 'Flash White'
    case 'zoomBlur':
    case 'zoom_blur':
      return 'Zoom Blur'
    case 'slideLeft':
    case 'slide_left':
      return 'Slide Left'
    case 'slideUp':
    case 'slide_up':
      return 'Slide Up'
    case 'irisCircle':
    case 'iris_circle':
      return 'Iris Circle'
    default:
      return kind || 'Dissolve'
  }
}

interface PlacedMenuRect {
  x: number
  y: number
  w: number
  h: number
}

function rectsOverlap(a: PlacedMenuRect, b: PlacedMenuRect, pad = 6): boolean {
  return (
    a.x < b.x + b.w + pad &&
    a.x + a.w + pad > b.x &&
    a.y < b.y + b.h + pad &&
    a.y + a.h + pad > b.y
  )
}

function drawTransitionMenu(
  ctx: CanvasRenderingContext2D,
  menu: TransitionMenuProp,
  nowRelMs: number,
  vw: number,
  vh: number,
  placedMenus: PlacedMenuRect[],
  anchorPt?: Point,
  trackViewport?: DOMRect | null
): Point | null {
  if (nowRelMs < menu.startMs || nowRelMs > menu.endMs) return null
  if (placedMenus.length >= 2) return null

  const dur = Math.max(120, menu.endMs - menu.startMs)
  const p = (nowRelMs - menu.startMs) / dur
  const enterU = Math.min(1, p / 0.25)
  const exitU = p > 0.8 ? Math.max(0, 1 - (p - 0.8) / 0.2) : 1
  const scale = 0.85 + 0.15 * magicEaseOut(enterU)
  const alpha = enterU * exitU
  const mw = 124
  const mh = 70
  const minX = Math.max(10, (trackViewport?.left ?? 10) - 8)
  const maxX = Math.max(minX, Math.min(vw - mw - 10, (trackViewport?.right ?? vw - 10) - mw))
  const minY = Math.max(48, (trackViewport?.top ?? 48) - 76)
  const maxY = Math.max(minY, Math.min(vh - mh - 14, (trackViewport?.bottom ?? vh - 14) - mh))
  const clampX = (xVal: number): number => Math.max(minX, Math.min(maxX, xVal))
  const clampY = (yVal: number): number => Math.max(minY, Math.min(maxY, yVal))

  const ax = anchorPt?.x ?? menu.x
  const ay = anchorPt?.y ?? menu.y
  const baseMx = clampX(ax - 12)
  const baseMy = clampY(ay - mh - 8)
  const candidates: Array<{ x: number; y: number }> = [
    { x: baseMx, y: baseMy },
    { x: baseMx, y: clampY(baseMy - mh - 8) },
    { x: clampX(baseMx - mw - 12), y: baseMy },
    { x: clampX(baseMx + mw + 12), y: baseMy }
  ]

  let chosen: PlacedMenuRect | null = null
  for (const cand of candidates) {
    const rect: PlacedMenuRect = { x: cand.x, y: cand.y, w: mw, h: mh }
    if (!placedMenus.some((prev) => rectsOverlap(rect, prev))) {
      chosen = rect
      break
    }
  }
  if (!chosen) return null
  placedMenus.push(chosen)
  const mx = chosen.x
  const my = chosen.y

  const isDip = menu.kind === 'dipToBlack' || menu.kind === 'dip_to_black'
  const isWipe = menu.kind === 'wipe'
  const isDissolve = !menu.kind || menu.kind === 'dissolve'
  const rows: Array<{ id: string; label: string }> = isDissolve || isDip || isWipe
    ? [
        { id: 'dissolve', label: 'Dissolve' },
        { id: 'dipToBlack', label: 'Dip to Black' },
        { id: 'wipe', label: 'Wipe' }
      ]
    : [
        { id: 'dissolve', label: 'Dissolve' },
        { id: 'dipToBlack', label: 'Dip to Black' },
        { id: menu.kind, label: formatTransitionMenuLabel(menu.kind) }
      ]
  const activeIdx = isDissolve ? 0 : isDip ? 1 : 2

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.translate(mx + mw * 0.5, my + mh * 0.5)
  ctx.scale(scale, scale)
  ctx.translate(-mw * 0.5, -mh * 0.5)

  ctx.fillStyle = 'rgba(20, 20, 22, 0.95)'
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)'
  ctx.lineWidth = 1
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'
  ctx.shadowBlur = 12
  ctx.beginPath()
  ctx.roundRect(0, 0, mw, mh, 7)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.stroke()

  rows.forEach((r, idx) => {
    const ry = 5 + idx * 20
    const isHit = idx === activeIdx && p >= 0.3
    if (isHit) {
      ctx.fillStyle = menu.color
      ctx.beginPath()
      ctx.roundRect(4, ry, mw - 8, 19, 4)
      ctx.fill()
    }
    ctx.fillStyle = isHit ? '#ffffff' : 'rgba(235, 235, 232, 0.82)'
    ctx.font = isHit ? '600 10.5px "Segoe UI", sans-serif' : '500 10.5px "Segoe UI", sans-serif'
    ctx.fillText(r.label, 11, ry + 13)
  })
  ctx.restore()

  return { x: mx + mw * 0.62, y: my + 14 + activeIdx * 20 }
}

interface CachedOverlayAnchors {
  inspector: DOMRect | null
  magicButton: DOMRect | null
  addTitle: DOMRect | null
  addSolid: DOMRect | null
  viewer: DOMRect | null
  library: DOMRect | null
}

function resolveLiveOpGeometry(
  op: MagicShowOp,
  refProj: Project,
  timelineHandle: TimelineCanvasHandle | null,
  anchors: CachedOverlayAnchors,
  home: Point,
  vw: number,
  vh: number,
  resolveSourceDom = false
): {
  from: Point
  to: Point
  dragFrom?: Point
  dragTo?: Point
  sourceRect?: DOMRect
  targetRect?: DOMRect
} {
  const resolvedClipId = op.clipId ?? op.targetClipIds?.[0] ?? op.clipIds?.[0]
  const trackHint = op.trackName || op.track
  let resolvedTrackId = op.trackID
  if (!resolvedTrackId && trackHint) {
    const m = /^([VA])(\d+)$/i.exec(trackHint.trim())
    if (m) {
      const idx = Math.max(0, Number(m[2]) - 1)
      const list = m[1].toUpperCase() === 'V' ? refProj.videoTracks : refProj.audioTracks
      resolvedTrackId = list[idx]?.id ?? list[0]?.id
    } else {
      resolvedTrackId =
        refProj.videoTracks.find((t) => t.id === trackHint)?.id ??
        refProj.audioTracks.find((t) => t.id === trackHint)?.id
    }
  }

  const trackViewport =
    timelineHandle?.getTimelineTrackViewportRect?.() ?? timelineHandle?.getTimelineBodyRect() ?? null
  const rawClipRect =
    (resolvedClipId ? timelineHandle?.getClipScreenRect(resolvedClipId, refProj) : null) ??
    (resolvedTrackId && typeof op.start === 'number'
      ? timelineHandle?.getClipScreenRect(
          { trackID: resolvedTrackId, start: op.start, duration: op.duration ?? 2 },
          refProj
        )
      : null)

  let clipRect: DOMRect
  if (rawClipRect) {
    if (trackViewport) {
      const clipped = clampRectToViewport(rawClipRect, trackViewport)
      if (clipped && clipped.width >= 10 && clipped.height >= 10) {
        clipRect = clipped
      } else {
        const clampedW = Math.min(Math.max(24, rawClipRect.width), Math.max(36, trackViewport.width * 0.25))
        const clampedH = Math.min(Math.max(18, rawClipRect.height), Math.max(20, trackViewport.height - 8))
        const minL = trackViewport.left + 8
        const maxL = Math.max(minL, trackViewport.left + trackViewport.width - clampedW - 8)
        const minT = trackViewport.top + 4
        const maxT = Math.max(minT, trackViewport.top + trackViewport.height - clampedH - 4)
        clipRect = makeRectSafe(
          Math.max(minL, Math.min(maxL, rawClipRect.left)),
          Math.max(minT, Math.min(maxT, rawClipRect.top)),
          clampedW,
          clampedH
        )
      }
    } else {
      clipRect = rawClipRect
    }
  } else if (trackViewport) {
    const hash = fnv1a32(op.id || op.label || 'c')
    const boxW = Math.min(90, Math.max(36, trackViewport.width - 24))
    const boxH = Math.min(44, Math.max(20, trackViewport.height - 16))
    const spanX = Math.max(0, trackViewport.width - boxW - 36)
    const spanY = Math.max(0, trackViewport.height - boxH - 16)
    clipRect = makeRectSafe(
      trackViewport.left + 18 + ((hash % 100) / 100) * spanX,
      trackViewport.top + 8 + (((hash >> 8) % 100) / 100) * spanY,
      boxW,
      boxH
    )
  } else {
    clipRect = makeRectSafe(vw * 0.35, vh * 0.78, 90, 44)
  }

  const rawCenter: Point = {
    x: clipRect.left + clipRect.width * 0.5,
    y: clipRect.top + clipRect.height * 0.5
  }
  const center = trackViewport ? clampPointInRect(rawCenter, trackViewport, 12, 10) : rawCenter

  const clampTimeX = (t: number | undefined, fallbackX: number): number => {
    const rawX = typeof t === 'number' ? timelineHandle?.getTimeScreenX(t) ?? fallbackX : fallbackX
    if (!trackViewport) return rawX
    return Math.max(trackViewport.left + 8, Math.min(trackViewport.right - 8, rawX))
  }

  if (op.kind === 'place') {
    const srcRect = resolveSourceDom
      ? op.assetId
        ? getAssetCardRect(op.assetId)
        : anchors.addSolid ?? anchors.library ?? getAnchorRect('library')
      : undefined
    const dragFrom: Point = srcRect
      ? { x: srcRect.left + srcRect.width * 0.5, y: srcRect.top + srcRect.height * 0.5 }
      : { x: 140, y: vh * 0.35 }
    return {
      from: home,
      to: dragFrom,
      dragFrom,
      dragTo: center,
      sourceRect: srcRect ?? makeRectSafe(dragFrom.x - 45, dragFrom.y - 25, 90, 50),
      targetRect: clipRect
    }
  }

  if (op.kind === 'type') {
    const addTitleRect = anchors.addTitle
    const src = addTitleRect
      ? { x: addTitleRect.left + addTitleRect.width * 0.5, y: addTitleRect.top + addTitleRect.height * 0.5 }
      : center
    return { from: home, to: src, dragFrom: src, dragTo: center, targetRect: clipRect }
  }

  if (op.kind === 'trim_head') {
    const leftPt = trackViewport
      ? clampPointInRect({ x: clipRect.left + 2, y: center.y }, trackViewport, 8, 8)
      : { x: clipRect.left + 2, y: center.y }
    const fromX = clampTimeX(op.fromTime, leftPt.x - 32)
    return { from: home, to: { x: fromX, y: center.y }, dragFrom: { x: fromX, y: center.y }, dragTo: leftPt, targetRect: clipRect }
  }

  if (op.kind === 'trim_tail') {
    const rightPt = trackViewport
      ? clampPointInRect({ x: clipRect.right - 2, y: center.y }, trackViewport, 8, 8)
      : { x: clipRect.right - 2, y: center.y }
    const fromX = clampTimeX(op.fromTime, rightPt.x + 32)
    return { from: home, to: { x: fromX, y: center.y }, dragFrom: { x: fromX, y: center.y }, dragTo: rightPt, targetRect: clipRect }
  }

  if (op.kind === 'move') {
    const fromX = clampTimeX(op.fromTime, center.x - 40)
    const rawFrom = { x: fromX + clipRect.width * 0.3, y: center.y }
    const dragFrom = trackViewport ? clampPointInRect(rawFrom, trackViewport, 10, 8) : rawFrom
    return { from: home, to: dragFrom, dragFrom, dragTo: center, targetRect: clipRect }
  }

  if (op.kind === 'blade') {
    const cutX = clampTimeX(op.toTime, center.x)
    return { from: home, to: { x: cutX, y: center.y }, targetRect: clipRect }
  }

  if (op.kind === 'transition') {
    const pt = trackViewport
      ? clampPointInRect({ x: clipRect.left + 4, y: center.y }, trackViewport, 10, 8)
      : { x: clipRect.left + 4, y: center.y }
    return { from: home, to: pt, targetRect: clipRect }
  }

  if (op.kind === 'fade_in') {
    const p0 = { x: clipRect.left + 4, y: clipRect.top + 6 }
    const p1 = { x: clipRect.left + Math.min(clipRect.width * 0.35, 36), y: clipRect.top + 6 }
    return { from: home, to: p0, dragFrom: p0, dragTo: p1, targetRect: clipRect }
  }

  if (op.kind === 'fade_out') {
    const p0 = { x: clipRect.right - 4, y: clipRect.top + 6 }
    const p1 = { x: clipRect.right - Math.min(clipRect.width * 0.35, 36), y: clipRect.top + 6 }
    return { from: home, to: p0, dragFrom: p0, dragTo: p1, targetRect: clipRect }
  }

  if (op.kind === 'grade' || op.kind === 'look') {
    const inspectorRect = anchors.inspector
    const inspPt: Point = inspectorRect
      ? { x: inspectorRect.left + inspectorRect.width * 0.55, y: inspectorRect.top + 120 }
      : { x: vw - 160, y: vh * 0.35 }
    return { from: home, to: inspPt, targetRect: clipRect }
  }

  if (op.kind === 'inspect' && anchors.viewer) {
    const vr = anchors.viewer
    return { from: home, to: { x: vr.left + vr.width * 0.5, y: vr.top + vr.height * 0.5 } }
  }

  return { from: home, to: center, targetRect: clipRect }
}

function drawLandingRipples(
  ctx: CanvasRenderingContext2D,
  ripples: LandingRipple[],
  relMs: number
): LandingRipple[] {
  const alive: LandingRipple[] = []
  for (const r of ripples) {
    const age = relMs - r.bornMs
    if (age < 0 || age > r.durMs) continue
    alive.push(r)
    const p = Math.max(0, Math.min(1, age / Math.max(1, r.durMs)))
    const eased = magicEaseOut(p)
    const radius = 6 + 20 * eased
    const alpha = 0.54 * (1 - p)
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.strokeStyle = r.color
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.arc(r.x, r.y, radius, 0, Math.PI * 2)
    ctx.stroke()
    ctx.globalAlpha = alpha * 0.22
    ctx.fillStyle = r.color
    ctx.beginPath()
    ctx.arc(r.x, r.y, radius * 0.45, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  return alive
}

function labelForOp(op: MagicShowOp, progress: number): string {
  if (op.kind === 'type') {
    const full = op.typedText || op.label || 'Title'
    const chars = Math.max(1, Math.ceil(full.length * Math.max(0.05, Math.min(1, progress))))
    return `${full.slice(0, chars)}|`
  }
  if (op.label) return op.label
  switch (op.kind) {
    case 'place':
      return 'Place'
    case 'trim_head':
    case 'trim_tail':
      return 'Trim'
    case 'move':
      return 'Move'
    case 'blade':
      return '✂ Cut'
    case 'remove':
      return 'Remove'
    case 'grade':
      return 'Grade'
    case 'look':
      return op.gradeDelta?.look || 'Look'
    case 'transition':
      return formatTransitionMenuLabel(op.transitionKind || 'dissolve')
    case 'fade_in':
      return 'Fade in'
    case 'fade_out':
      return 'Fade out'
    case 'gain':
      return typeof op.gainDb === 'number' ? `${op.gainDb >= 0 ? '+' : ''}${Math.round(op.gainDb)} dB` : 'Gain'
    default:
      return 'Edit'
  }
}

export const MagicShowOverlay: React.FC<MagicShowOverlayProps> = React.memo(({
  enabled,
  project,
  thumbs,
  resolvedTheme,
  timelineRef,
  magicMarksRef,
  landedClipIdsRef,
  activeShowPlan,
  showTriggerSeq,
  abortSeq,
  onShowComplete,
  onPreviewFlash,
  onPrepareViewport
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const projectRef = useRef(project)
  projectRef.current = project
  const resolvedThemeRef = useRef(resolvedTheme)
  resolvedThemeRef.current = resolvedTheme
  const onShowCompleteRef = useRef(onShowComplete)
  onShowCompleteRef.current = onShowComplete
  const onPreviewFlashRef = useRef(onPreviewFlash)
  onPreviewFlashRef.current = onPreviewFlash
  const onPrepareViewportRef = useRef(onPrepareViewport)
  onPrepareViewportRef.current = onPrepareViewport

  const thumbImgsRef = useRef<Map<string, { url: string; img: HTMLImageElement }>>(new Map())
  const swarmSessionRef = useRef<ActiveSwarmSession | null>(null)
  const fallbackTimerRef = useRef<number | null>(null)
  const performerQueuesRef = useRef<Map<string, PerformerItem[]>>(new Map())
  const performerMenusRef = useRef<TransitionMenuProp[]>([])
  const performerCardsRef = useRef<GradeCardProp[]>([])
  const presenceMapRef = useRef<Map<string, PresenceSlot>>(new Map())
  const cachedAnchorsRef = useRef<{
    inspector: DOMRect | null
    magicButton: DOMRect | null
    addTitle: DOMRect | null
    addSolid: DOMRect | null
    viewer: DOMRect | null
    library: DOMRect | null
  }>({
    inspector: null,
    magicButton: null,
    addTitle: null,
    addSolid: null,
    viewer: null,
    library: null
  })
  const ensureLoopRef = useRef<() => void>(() => {})

  const refreshCachedAnchors = (): void => {
    cachedAnchorsRef.current = {
      inspector: getAnchorRect('inspector'),
      magicButton: getAnchorRect('magic-button'),
      addTitle: getAnchorRect('add-title'),
      addSolid: getAnchorRect('add-solid'),
      viewer: getAnchorRect('viewer'),
      library: getAnchorRect('library')
    }
  }

  // Keep cached anchor rects fresh on viewport resize (zero per-frame getBoundingClientRect reflows)
  useEffect(() => {
    refreshCachedAnchors()
    const onResize = (): void => refreshCachedAnchors()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Maintain bounded image cache for real thumbnail drag ghosts (prunes removed assets immediately)
  useEffect(() => {
    const cache = thumbImgsRef.current
    const activeIds = new Set(Object.keys(thumbs))
    for (const id of Array.from(cache.keys())) {
      if (!activeIds.has(id)) cache.delete(id)
    }
    for (const [id, url] of Object.entries(thumbs)) {
      const existing = cache.get(id)
      if (existing && existing.url === url) continue
      const img = new Image()
      img.src = url
      cache.set(id, { url, img })
    }
  }, [thumbs])

  const clearFallbackTimer = (): void => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current)
      fallbackTimerRef.current = null
    }
  }

  // Abort active swarm show immediately when Stop/Esc is triggered
  useEffect(() => {
    if (abortSeq <= 0) return
    clearFallbackTimer()
    swarmSessionRef.current = null
    magicMarksRef.current = null
    timelineRef.current?.resetFitAnimationBase()
    timelineRef.current?.invalidateDynamic()
    ensureLoopRef.current()
  }, [abortSeq, magicMarksRef, timelineRef])

  useEffect(() => () => clearFallbackTimer(), [])

  // Build and launch a 1:1 Swarm Show session when activeShowPlan arrives
  useEffect(() => {
    if (!activeShowPlan || showTriggerSeq <= 0) return

    // Clear stale single-cursor performer/presence entries for this agent (or fallback "Agent")
    // so swarm choreography never overlaps with an orphan lingering cursor.
    const planAgent = (activeShowPlan.agent || activeShowPlan.worker || 'Magic AI').toLowerCase()
    for (const key of Array.from(performerQueuesRef.current.keys())) {
      const low = key.toLowerCase()
      if (low === planAgent || low === 'agent' || low.includes('magic')) {
        performerQueuesRef.current.delete(key)
      }
    }
    for (const key of Array.from(presenceMapRef.current.keys())) {
      const low = key.toLowerCase()
      if (low === planAgent || low === 'agent' || low.includes('magic')) {
        presenceMapRef.current.delete(key)
      }
    }
    performerMenusRef.current = []
    performerCardsRef.current = []

    // Accessibility / user toggle downgrade: skip visual show and finish immediately
    if (!enabledRef.current || prefersReducedMotion()) {
      magicMarksRef.current = null
      onShowCompleteRef.current(activeShowPlan)
      return
    }

    const vw = window.innerWidth
    const vh = window.innerHeight
    const btnRect = getAnchorRect('magic-button')
    const home: Point = btnRect
      ? { x: btnRect.left + btnRect.width * 0.5, y: btnRect.top + btnRect.height * 0.5 }
      : { x: vw * 0.65, y: 20 }

    const finalProject = parseProjectSafe(activeShowPlan.finalRoomJson)
    const refProj = finalProject ?? projectRef.current
    const ops = activeShowPlan.ops.length > 0
      ? activeShowPlan.ops
      : [{ kind: 'sequence' as MagicActionKind, label: activeShowPlan.agent || activeShowPlan.worker || 'Magic' }]

    // Cursor count formula: small edits (<=3 ops) use 1..3 cursors; batch plans use clamp(ops/2.6, 10, 28) for clarity and 60fps fluidity
    const cursorCount =
      ops.length <= 3
        ? Math.max(1, ops.length)
        : Math.max(10, Math.min(28, Math.round(ops.length / 2.6)))

    refreshCachedAnchors()
    const anchors = cachedAnchorsRef.current
    const inspectorRect = anchors.inspector

    // One-time pre-show viewport centering onto primary ops area so flying ghosts land inside visible tracks
    if (onPrepareViewportRef.current) {
      const timeSamples: Array<{ timeSec: number; trackID?: string }> = []
      for (const op of ops) {
        if (typeof op.start === 'number') {
          timeSamples.push({ timeSec: op.start, trackID: op.trackID })
        } else if (op.clipId) {
          const matchClip = refProj.clips.find((c) => c.id === op.clipId)
          if (matchClip) timeSamples.push({ timeSec: matchClip.start, trackID: matchClip.trackID })
        } else if (typeof op.toTime === 'number') {
          timeSamples.push({ timeSec: op.toTime, trackID: op.trackID })
        }
      }
      if (timeSamples.length > 0) {
        timeSamples.sort((a, b) => a.timeSec - b.timeSec)
        const focusSample = timeSamples[Math.min(timeSamples.length - 1, Math.floor(Math.min(2, timeSamples.length - 1)))]
        onPrepareViewportRef.current({ timeSec: focusSample.timeSec, trackId: focusSample.trackID })
      }
    }

    const resolveOpGeometry = (op: MagicShowOp) =>
      resolveLiveOpGeometry(op, refProj, timelineRef.current, anchors, home, vw, vh, true)

    // Group ops into staggered swarm tasks
    const cursors: SwarmCursorActor[] = []
    for (let i = 0; i < cursorCount; i++) {
      const jitter = (((fnv1a32(`birth:${i}:${showTriggerSeq}`) % 120) - 60)) // ±60ms
      const birthMs =
        cursorCount === 1
          ? 0
          : Math.max(0, Math.round(2400 * Math.pow(i / Math.max(1, cursorCount), 0.7) + jitter))
      cursors.push({
        id: i,
        color: cursorCount <= 3 && activeShowPlan.color ? activeShowPlan.color : goldenAngleColor(i),
        birthMs,
        returnStartMs: birthMs + 700,
        returnEndMs: birthMs + 1250,
        tasks: [],
        seed: i + 1
      })
    }

    const gradeSlotCount = inspectorRect
      ? Math.max(1, Math.min(4, Math.floor((inspectorRect.height - 54) / 106)))
      : 3
    const gradeCards: GradeCardProp[] = []
    const menus: TransitionMenuProp[] = []
    const flashTimes: number[] = []
    const slotBusyUntil = new Array<number>(gradeSlotCount).fill(0)
    let gradeClipCount = 0

    ops.forEach((op, idx) => {
      const cursor = cursors[idx % cursors.length]
      const prevTask = cursor.tasks[cursor.tasks.length - 1]
      let startMs = prevTask ? prevTask.startMs + prevTask.flyMs + prevTask.actMs + 90 : cursor.birthMs + 110
      const flyMs = op.kind === 'place' ? 420 : 340
      const actMs = op.kind === 'place' ? 540 : op.kind === 'grade' || op.kind === 'look' ? 680 : op.kind === 'transition' ? 520 : 420
      const geom = resolveOpGeometry(op)
      const fromPt = prevTask ? (prevTask.dragTo ?? prevTask.to) : home

      let cardSlot: number | undefined
      if (op.kind === 'grade' || op.kind === 'look') {
        gradeClipCount += 1
        // Fit grade card slots cleanly inside inspectorRect height without bottom clipping
        cardSlot = (gradeClipCount - 1) % gradeSlotCount
        const desiredEnter = startMs + flyMs - 160
        if (slotBusyUntil[cardSlot] > desiredEnter) {
          startMs += slotBusyUntil[cardSlot] - desiredEnter + 40
        }
        const enterMs = startMs + flyMs - 160
        const actStartMs = startMs + flyMs
        const actEndMs = startMs + flyMs + actMs
        const flyEndMs = actEndMs + 160
        slotBusyUntil[cardSlot] = flyEndMs
        const targetCenter = geom.targetRect
          ? { x: geom.targetRect.left + geom.targetRect.width * 0.5, y: geom.targetRect.top + geom.targetRect.height * 0.5 }
          : { x: vw * 0.45, y: vh * 0.78 }
        gradeCards.push({
          slot: cardSlot,
          clipId: op.clipId || `g-${idx}`,
          op,
          color: cursor.color,
          look: op.gradeDelta?.look,
          exposure: op.gradeDelta?.exposure ?? 0.35,
          contrast: op.gradeDelta?.contrast ?? 12,
          saturation: op.gradeDelta?.saturation ?? 10,
          enterMs,
          actStartMs,
          actEndMs,
          flyEndMs,
          targetCenter
        })
      }

      if (op.kind === 'transition') {
        menus.push({
          x: geom.to.x,
          y: geom.to.y,
          op,
          kind: op.transitionKind || 'dissolve',
          color: cursor.color,
          startMs: startMs + flyMs - 60,
          endMs: startMs + flyMs + actMs
        })
      }

      if (op.kind === 'place' && typeof op.start === 'number') {
        flashTimes.push(op.start + (op.duration ?? 2) * 0.6)
      }

      cursor.tasks.push({
        op,
        startMs,
        flyMs,
        actMs,
        from: fromPt,
        to: geom.to,
        ctrl: computeArcControlPoint(fromPt, geom.to, cursor.seed + idx, vw, vh),
        dragFrom: geom.dragFrom,
        dragTo: geom.dragTo,
        sourceRect: geom.sourceRect,
        targetRect: geom.targetRect,
        cardSlot
      })
    })

    // Compute raw total duration; stretch long plans (>6 ops) cleanly toward Editroom targetLength = 7.0s
    let rawEndMs = 900
    for (const c of cursors) {
      const last = c.tasks[c.tasks.length - 1]
      const doneAt = last ? last.startMs + last.flyMs + last.actMs + 180 : c.birthMs + 500
      if (doneAt > rawEndMs) rawEndMs = doneAt
    }

    const scaleTime = ops.length > 6 ? Math.max(0.85, Math.min(1.85, 6350 / Math.max(1200, rawEndMs))) : 1.0
    if (Math.abs(scaleTime - 1) > 0.02) {
      for (const c of cursors) {
        c.birthMs *= scaleTime
        for (const t of c.tasks) {
          t.startMs *= scaleTime
          t.flyMs *= scaleTime
          t.actMs *= scaleTime
        }
      }
      for (const gc of gradeCards) {
        gc.enterMs *= scaleTime
        gc.actStartMs *= scaleTime
        gc.actEndMs *= scaleTime
        gc.flyEndMs = gc.actEndMs + 160
      }
      for (const m of menus) {
        m.startMs *= scaleTime
        m.endMs *= scaleTime
      }
      rawEndMs *= scaleTime
    }

    const returnDur = 550
    for (const c of cursors) {
      const last = c.tasks[c.tasks.length - 1]
      c.returnStartMs = last ? last.startMs + last.flyMs + last.actMs + 60 : c.birthMs + 420
      c.returnEndMs = c.returnStartMs + returnDur
    }

    const endMs = rawEndMs + returnDur + 120
    const fitStartMs = Math.max(200, endMs - 650)
    const gradeStartMs = gradeCards.length > 0 ? Math.min(...gradeCards.map((g) => g.enterMs)) : Infinity
    const gradeEndMs = gradeCards.length > 0 ? Math.max(...gradeCards.map((g) => g.flyEndMs)) : 0

    clearFallbackTimer()
    timelineRef.current?.resetFitAnimationBase()
    const launchedSession: ActiveSwarmSession = {
      plan: activeShowPlan,
      finalProject,
      refProj,
      startWallMs: performance.now(),
      endMs,
      fitStartMs,
      fitDurationSec: Math.max(1.0, projectDuration(refProj)),
      cursors,
      gradeCards,
      gradeClipCount,
      gradeStartMs,
      gradeEndMs,
      menus,
      landingRipples: [],
      flashTimes,
      nextFlashMs: 700, // First flash after 700ms, then every 420ms
      flashIdx: 0
    }
    swarmSessionRef.current = launchedSession
    // Background-tab safety fallback: if requestAnimationFrame is throttled while hidden, finish deterministically.
    fallbackTimerRef.current = window.setTimeout(() => {
      fallbackTimerRef.current = null
      if (swarmSessionRef.current !== launchedSession) return
      const finishedPlan = launchedSession.plan
      swarmSessionRef.current = null
      magicMarksRef.current = null
      timelineRef.current?.resetFitAnimationBase()
      timelineRef.current?.invalidateDynamic()
      onShowCompleteRef.current(finishedPlan)
    }, Math.ceil(endMs) + 150)
    refreshCachedAnchors()
    ensureLoopRef.current()
  }, [activeShowPlan, showTriggerSeq, magicMarksRef, timelineRef])

  // Listen to live external MCP SwarmEvent -> Performer (4x speed) + AgentPresence (12s bobbing linger)
  useEffect(() => {
    const off = window.directCut?.onSwarmEvent?.((rawEv) => {
      if (!enabledRef.current || prefersReducedMotion()) return
      const ev = rawEv as RichSwarmEvent
      // Strict defense-in-depth: never render live single-cursor Performer for draft sandbox or draft_session calls
      if (ev.draft || ev.tool === 'draft_session') return
      const agent = ev.agent || 'Agent'
      // During a full Swarm Show, suppress duplicate performer cursors for the active swarm agent or fallback "Agent"
      if (swarmSessionRef.current) {
        const activePlanAgent = (
          swarmSessionRef.current.plan.agent ||
          swarmSessionRef.current.plan.worker ||
          'Magic AI'
        ).toLowerCase()
        const low = agent.toLowerCase()
        if (low === activePlanAgent || low === 'agent' || low.includes('magic')) return
      }

      const now = performance.now()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const color = agentColor(agent, ev.color)
      const kind: MagicActionKind = ev.actionKind || inferActionKindFromTool(ev.tool)

      // AgentPresence.take(agent): seamlessly continue from parked position if present
      const parked = presenceMapRef.current.get(agent)
      let startPt: Point
      if (parked && now - parked.parkedAtMs < parked.lingerMs + parked.fadeMs) {
        const bob = Math.sin((now / 1000) * 2.2 + (parked.hash % 7)) * 2
        startPt = { x: parked.x, y: parked.y + bob }
        presenceMapRef.current.delete(agent)
      } else {
        const queue = performerQueuesRef.current.get(agent)
        const prev = queue && queue.length > 0 ? queue[queue.length - 1] : null
        if (prev) {
          startPt = prev.dragTo ?? prev.to
        } else {
          const btnRect = getAnchorRect('magic-button')
          startPt = btnRect
            ? { x: btnRect.left + btnRect.width * 0.5, y: btnRect.top + btnRect.height * 0.5 }
            : { x: vw * 0.65, y: 20 }
        }
      }

      // Compute exact target screen rect from rich event targetClipIds / targetAssetId / zone
      const primaryClipId = ev.targetClipIds?.[0]
      const rawClipRect = primaryClipId
        ? timelineRef.current?.getClipScreenRect(primaryClipId, projectRef.current)
        : null
      const trackViewport =
        timelineRef.current?.getTimelineTrackViewportRect?.() ?? timelineRef.current?.getTimelineBodyRect() ?? null
      const clipRect = rawClipRect && trackViewport
        ? (clampRectToViewport(rawClipRect, trackViewport) ?? rawClipRect)
        : rawClipRect
      const assetRect = ev.targetAssetId ? getAssetCardRect(ev.targetAssetId) : null
      const zoneRect = getZoneRect(ev.zone || 'timeline')
      const inspectorRect = getAnchorRect('inspector')

      let toPt: Point
      let dragFrom: Point | undefined
      let dragTo: Point | undefined
      const sourceRect: DOMRect | undefined = kind === 'place' ? assetRect ?? undefined : undefined
      const targetRect: DOMRect | undefined = clipRect ?? undefined
      const clampTimelinePt = (pt: Point): Point =>
        trackViewport ? clampPointInRect(pt, trackViewport, 12, 10) : pt

      if (kind === 'place' && assetRect && clipRect) {
        toPt = { x: assetRect.left + assetRect.width * 0.5, y: assetRect.top + assetRect.height * 0.5 }
        dragFrom = toPt
        dragTo = clampTimelinePt({ x: clipRect.left + clipRect.width * 0.5, y: clipRect.top + clipRect.height * 0.5 })
      } else if (kind === 'blade' && typeof ev.toTime === 'number') {
        const tx = timelineRef.current?.getTimeScreenX(ev.toTime)
        const cy = clipRect ? clipRect.top + clipRect.height * 0.5 : (zoneRect ? zoneRect.top + 56 : vh * 0.78)
        toPt = clampTimelinePt({ x: tx ?? (clipRect ? clipRect.left + clipRect.width * 0.5 : vw * 0.45), y: cy })
      } else if ((kind === 'trim_head' || kind === 'trim_tail') && clipRect) {
        const edgeX = kind === 'trim_head' ? clipRect.left + 2 : clipRect.right - 2
        const cy = clipRect.top + clipRect.height * 0.5
        const fx = typeof ev.fromTime === 'number' ? timelineRef.current?.getTimeScreenX(ev.fromTime) ?? edgeX : edgeX + (kind === 'trim_head' ? -24 : 24)
        toPt = clampTimelinePt({ x: fx, y: cy })
        dragFrom = toPt
        dragTo = clampTimelinePt({ x: edgeX, y: cy })
      } else if (kind === 'move' && clipRect) {
        const cy = clipRect.top + clipRect.height * 0.5
        const fx = typeof ev.fromTime === 'number' ? timelineRef.current?.getTimeScreenX(ev.fromTime) ?? clipRect.left - 24 : clipRect.left - 24
        toPt = clampTimelinePt({ x: fx + clipRect.width * 0.35, y: cy })
        dragFrom = toPt
        dragTo = clampTimelinePt({ x: clipRect.left + clipRect.width * 0.5, y: cy })
      } else if ((kind === 'grade' || kind === 'look') && inspectorRect) {
        toPt = { x: inspectorRect.left + inspectorRect.width * 0.52, y: inspectorRect.top + 115 }
      } else if (clipRect) {
        toPt = clampTimelinePt({ x: clipRect.left + clipRect.width * 0.5, y: clipRect.top + clipRect.height * 0.5 })
      } else if (assetRect) {
        toPt = { x: assetRect.left + assetRect.width * 0.5, y: assetRect.top + assetRect.height * 0.5 }
      } else if (zoneRect) {
        const h = fnv1a32(`${agent}:${ev.id}`)
        toPt = {
          x: zoneRect.left + zoneRect.width * (0.32 + ((h % 360) / 1000)),
          y: zoneRect.top + zoneRect.height * (0.34 + (((h >> 9) % 320) / 1000))
        }
      } else {
        toPt = { x: vw * 0.5, y: vh * 0.5 }
      }

      // 4.0x fast Performer timing (total ~240-360ms per external MCP tool call)
      const flyMs = 135
      const actMs = kind === 'transition' || kind === 'grade' || kind === 'look' ? 210 : 145
      const existingQueue = performerQueuesRef.current.get(agent) ?? []
      const lastItem = existingQueue[existingQueue.length - 1]
      const itemStart = lastItem ? Math.max(now, lastItem.startMs + lastItem.flyMs + lastItem.actMs) : now

      if (kind === 'transition') {
        performerMenusRef.current.push({
          x: toPt.x,
          y: toPt.y,
          kind: ev.transitionKind || 'dissolve',
          color,
          startMs: itemStart + flyMs - 20,
          endMs: itemStart + flyMs + actMs
        })
      }

      if ((kind === 'grade' || kind === 'look') && inspectorRect) {
        const targetCenter = clipRect
          ? { x: clipRect.left + clipRect.width * 0.5, y: clipRect.top + clipRect.height * 0.5 }
          : { x: vw * 0.45, y: vh * 0.78 }
        performerCardsRef.current.push({
          slot: 0,
          clipId: primaryClipId || ev.id,
          color,
          look: ev.gradeDelta?.look,
          exposure: ev.gradeDelta?.exposure ?? 0.3,
          contrast: ev.gradeDelta?.contrast ?? 10,
          saturation: ev.gradeDelta?.saturation ?? 8,
          enterMs: itemStart,
          actStartMs: itemStart + flyMs,
          actEndMs: itemStart + flyMs + actMs,
          flyEndMs: itemStart + flyMs + actMs + 150,
          targetCenter
        })
      }

      const shortVerb = ev.label || ev.tool || 'Edit'
      const item: PerformerItem = {
        ev,
        kind,
        color,
        startMs: itemStart,
        flyMs,
        actMs,
        from: startPt,
        to: toPt,
        ctrl: computeArcControlPoint(startPt, toPt, fnv1a32(ev.id), vw, vh),
        dragFrom,
        dragTo,
        sourceRect,
        targetRect,
        label: `${agent} · ${shortVerb}`
      }
      // Keep queue bounded so bursts stay snappy
      const trimmedQueue = existingQueue.length >= 6 ? existingQueue.slice(-5) : existingQueue
      trimmedQueue.push(item)
      performerQueuesRef.current.set(agent, trimmedQueue)
      refreshCachedAnchors()
      ensureLoopRef.current()
    })

    return () => off?.()
  }, [timelineRef])

  // Fast-forward active external MCP Performer queue on any user pointer or key interaction
  useEffect(() => {
    const fastForward = (): void => {
      if (performerQueuesRef.current.size === 0) return
      const now = performance.now()
      for (const [agent, queue] of performerQueuesRef.current.entries()) {
        const last = queue[queue.length - 1]
        if (last) {
          const endPt = last.dragTo ?? last.to
          presenceMapRef.current.set(agent, {
            agent,
            color: last.color,
            x: endPt.x,
            y: endPt.y,
            hash: fnv1a32(agent),
            parkedAtMs: now,
            lingerMs: 12000,
            fadeMs: 500
          })
        }
      }
      performerQueuesRef.current.clear()
      performerMenusRef.current = []
      performerCardsRef.current = []
    }
    window.addEventListener('mousedown', fastForward, true)
    window.addEventListener('keydown', fastForward, true)
    return () => {
      window.removeEventListener('mousedown', fastForward, true)
      window.removeEventListener('keydown', fastForward, true)
    }
  }, [])

  // Demand-driven 60fps RAF compositor driving Swarm + Performer + AgentPresence (0Hz idle when nothing is active!)
  useEffect(() => {
    let raf = 0

    const scheduleNext = (): void => {
      if (raf !== 0) return
      raf = requestAnimationFrame(render)
    }

    const render = (now: number): void => {
      raf = 0
      const canvas = canvasRef.current
      const session = swarmSessionRef.current
      const hasPerformers = performerQueuesRef.current.size > 0
      const hasPresence = presenceMapRef.current.size > 0

      if (!canvas || (!session && !hasPerformers && !hasPresence)) {
        if (canvas && canvas.width > 0) {
          const ctx = canvas.getContext('2d')
          ctx?.clearRect(0, 0, canvas.width, canvas.height)
        }
        if (!session && !hasPerformers && magicMarksRef.current) {
          magicMarksRef.current = null
          timelineRef.current?.invalidateDynamic()
        }
        // Sleep at 0Hz until a new show plan or MCP swarm event wakes ensureLoopRef!
        return
      }

      const vw = window.innerWidth
      const vh = window.innerHeight
      const dpr = window.devicePixelRatio || 1
      const tw = Math.max(1, Math.floor(vw * dpr))
      const th = Math.max(1, Math.floor(vh * dpr))
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw
        canvas.height = th
      }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, vw, vh)

      const marks = createEmptyMagicMarks()
      let hasAnyMarks = false
      const cachedInspector = cachedAnchorsRef.current.inspector ?? getAnchorRect('inspector')
      const cachedMagicBtn = cachedAnchorsRef.current.magicButton ?? getAnchorRect('magic-button')

      const trackViewport =
        timelineRef.current?.getTimelineTrackViewportRect?.() ?? timelineRef.current?.getTimelineBodyRect() ?? null
      const activeAnchors: CachedOverlayAnchors = {
        inspector: cachedInspector,
        magicButton: cachedMagicBtn,
        addTitle: cachedAnchorsRef.current.addTitle,
        addSolid: cachedAnchorsRef.current.addSolid,
        viewer: cachedAnchorsRef.current.viewer,
        library: cachedAnchorsRef.current.library
      }

      // ================================================================
      // MODE A: Swarm Show (10–28 golden-angle cursors + 4 props + Fit)
      // ================================================================
      if (session) {
        const relMs = now - session.startWallMs

        // Preview flash every 420ms (starting at 700ms) while placing clips
        if (
          onPreviewFlashRef.current &&
          session.flashTimes.length > 0 &&
          relMs >= session.nextFlashMs &&
          relMs < session.fitStartMs
        ) {
          const ft = session.flashTimes[session.flashIdx % session.flashTimes.length]
          session.flashIdx += 1
          session.nextFlashMs = relMs + 420
          onPreviewFlashRef.current(ft)
        }

        // Smooth Fit timeline zoom at finale
        if (relMs >= session.fitStartMs) {
          const fitP = magicEaseInOut((relMs - session.fitStartMs) / Math.max(120, session.endMs - session.fitStartMs))
          timelineRef.current?.fitTimelineAnimated(session.fitDurationSec, fitP)
        }

        const btnRect = cachedMagicBtn
        const home: Point = btnRect
          ? { x: btnRect.left + btnRect.width * 0.5, y: btnRect.top + btnRect.height * 0.5 }
          : { x: vw * 0.65, y: 20 }

        // Prop 2: Inspector stacked GRADE cards backdrop (strictly clipped inside inspectorRect)
        const knobBySlot = new Map<number, Point>()
        const inspectorRect = cachedInspector
        if (inspectorRect && session.gradeCards.length > 0 && relMs >= session.gradeStartMs && relMs <= session.gradeEndMs) {
          const bgIn = Math.min(1, (relMs - session.gradeStartMs) / 180)
          const bgOut = Math.min(1, (session.gradeEndMs - relMs) / 180)
          const bgAlpha = Math.max(0, Math.min(bgIn, bgOut))
          const isLightTheme = resolvedThemeRef.current === 'light'

          ctx.save()
          ctx.beginPath()
          ctx.rect(inspectorRect.left, inspectorRect.top, inspectorRect.width, inspectorRect.height)
          ctx.clip()

          ctx.save()
          ctx.globalAlpha = bgAlpha
          ctx.fillStyle = isLightTheme ? 'rgba(244, 244, 242, 0.97)' : 'rgba(14, 14, 15, 0.97)'
          ctx.fillRect(inspectorRect.left - 1, inspectorRect.top - 1, inspectorRect.width + 2, inspectorRect.height + 2)
          ctx.fillStyle = isLightTheme ? '#18181b' : '#f2f2f0'
          ctx.font = '600 13px "Segoe UI", sans-serif'
          ctx.fillText('Color', inspectorRect.left + 14, inspectorRect.top + 26)
          ctx.fillStyle = isLightTheme ? 'rgba(24, 24, 27, 0.62)' : 'rgba(242, 242, 240, 0.6)'
          ctx.font = '500 11px "Cascadia Mono", Consolas, monospace'
          ctx.fillText(`${session.gradeClipCount} clips`, inspectorRect.left + 58, inspectorRect.top + 26)
          ctx.restore()

          const cardW = Math.max(180, inspectorRect.width - 24)
          for (const gc of session.gradeCards) {
            const cardY = inspectorRect.top + 44 + gc.slot * 106
            let liveCenter = gc.targetCenter
            if (gc.op && relMs > gc.actEndMs) {
              const liveG = resolveLiveOpGeometry(gc.op, session.refProj, timelineRef.current, activeAnchors, home, vw, vh, false)
              if (liveG.targetRect) {
                liveCenter = clampPointInRect(
                  {
                    x: liveG.targetRect.left + liveG.targetRect.width * 0.5,
                    y: liveG.targetRect.top + liveG.targetRect.height * 0.5
                  },
                  trackViewport ?? makeRectSafe(0, 0, vw, vh),
                  12,
                  10
                )
              }
            }
            const knob = drawGradeCard(ctx, gc, inspectorRect.left + 12, cardY, cardW, relMs, liveCenter)
            if (knob) knobBySlot.set(gc.slot, knob)
          }
          ctx.restore()
        }

        // Prop 3: Simulated transition context menus (124x70 r=7, live-anchored, clamped & collision-free)
        const menuHitPointsByOp = new Map<MagicShowOp, Point>()
        const menuHitPoints = new Map<TransitionMenuProp, Point>()
        const placedSwarmMenus: PlacedMenuRect[] = []
        for (const m of session.menus) {
          let anchorPt: Point | undefined
          if (m.op && relMs >= m.startMs && relMs <= m.endMs) {
            anchorPt = resolveLiveOpGeometry(m.op, session.refProj, timelineRef.current, activeAnchors, home, vw, vh, false).to
          }
          const hit = drawTransitionMenu(ctx, m, relMs, vw, vh, placedSwarmMenus, anchorPt, trackViewport)
          if (hit) {
            menuHitPoints.set(m, hit)
            if (m.op) menuHitPointsByOp.set(m.op, hit)
          }
        }

        // Landing ripples (soft glow pulse at drop/cut/transition points)
        if (session.landingRipples.length > 0) {
          session.landingRipples = drawLandingRipples(ctx, session.landingRipples, relMs)
        }

        // Render all swarm cursors + Prop 1 (drag thumbnail ghosts) + MagicMarks
        for (const actor of session.cursors) {
          if (relMs < actor.birthMs || relMs > actor.returnEndMs) continue

          const birthScale = Math.min(1, 0.45 + 0.55 * magicEaseOut((relMs - actor.birthMs) / 120))
          let cx = home.x
          let cy = home.y
          let pressed = false
          let alpha = 1
          let label = ''

          // Find current active task
          let activeTask: SwarmTask | null = null
          for (const t of actor.tasks) {
            if (relMs >= t.startMs && relMs <= t.startMs + t.flyMs + t.actMs) {
              activeTask = t
              break
            }
          }

          if (activeTask) {
            const localT = relMs - activeTask.startMs
            const op = activeTask.op
            const liveGeom = resolveLiveOpGeometry(
              op,
              session.refProj,
              timelineRef.current,
              activeAnchors,
              home,
              vw,
              vh,
              false
            )
            const liveTo =
              op.kind === 'place' || op.kind === 'type' || op.kind === 'grade' || op.kind === 'look'
                ? activeTask.to
                : liveGeom.to
            const liveDragFrom = op.kind === 'place' || op.kind === 'type' ? activeTask.dragFrom : (liveGeom.dragFrom ?? activeTask.dragFrom)
            const liveDragTo = liveGeom.dragTo ?? activeTask.dragTo
            const liveTargetRect = liveGeom.targetRect ?? activeTask.targetRect

            if (localT <= activeTask.flyMs) {
              // Bezier arc approach (tracks live timeline scroll/zoom continuously)
              const u = magicEaseInOut(localT / Math.max(1, activeTask.flyMs))
              const pt = quadBezierClamped(activeTask.from, activeTask.ctrl, liveTo, u, vw, vh)
              cx = pt.x
              cy = pt.y
              label = labelForOp(op, 0.15)
            } else {
              // Action execution phase
              const actU = Math.max(0, Math.min(1, (localT - activeTask.flyMs) / Math.max(1, activeTask.actMs)))
              const eased = magicEaseInOut(actU)
              pressed = true
              label = labelForOp(op, actU)

              if (op.clipId) {
                marks.selected.add(op.clipId)
                hasAnyMarks = true
              }

              if (op.kind === 'place' && liveDragFrom && liveDragTo) {
                const ctrl = computeArcControlPoint(liveDragFrom, liveDragTo, actor.seed + 7, vw, vh)
                const pt = quadBezierClamped(liveDragFrom, ctrl, liveDragTo, eased, vw, vh)
                cx = pt.x
                cy = pt.y

                // Prop 1: Dragged real thumbnail ghost morphing from media card to live timeline clip rect
                const sr = activeTask.sourceRect
                const tr = liveTargetRect
                if (sr && tr) {
                  const gw = sr.width + (tr.width - sr.width) * eased
                  const gh = sr.height + (tr.height - sr.height) * eased
                  const gx = cx - gw * 0.5
                  const gy = cy - gh * 0.5
                  ctx.save()
                  ctx.globalAlpha = 0.9 * (1 - Math.max(0, (actU - 0.88) / 0.12))
                  ctx.beginPath()
                  ctx.roundRect(gx, gy, gw, gh, 4)
                  ctx.clip()
                  const cached = op.assetId ? thumbImgsRef.current.get(op.assetId) : undefined
                  if (cached?.img && cached.img.complete && cached.img.naturalWidth > 0) {
                    ctx.drawImage(cached.img, gx, gy, gw, gh)
                  } else {
                    ctx.fillStyle = mixHexColor(actor.color, '#121216', 0.65)
                    ctx.fillRect(gx, gy, gw, gh)
                  }
                  ctx.restore()
                  ctx.save()
                  ctx.globalAlpha = 0.9 * (1 - Math.max(0, (actU - 0.88) / 0.12))
                  ctx.strokeStyle = actor.color
                  ctx.lineWidth = 1.5
                  ctx.beginPath()
                  ctx.roundRect(gx, gy, gw, gh, 4)
                  ctx.stroke()
                  ctx.restore()
                }
                if (typeof op.start === 'number' && actU > 0.72) {
                  marks.snaps.push(op.start)
                  hasAnyMarks = true
                }
                if (actU >= 0.85) {
                  if (op.clipId && !activeTask.landedNotified) {
                    activeTask.landedNotified = true
                    landedClipIdsRef.current.add(op.clipId)
                  }
                  if (!activeTask.rippleEmitted) {
                    activeTask.rippleEmitted = true
                    session.landingRipples.push({ x: liveDragTo.x, y: liveDragTo.y, color: actor.color, bornMs: relMs, durMs: 260 })
                  }
                }
              } else if ((op.kind === 'move' || op.kind === 'trim_head' || op.kind === 'trim_tail' || op.kind === 'fade_in' || op.kind === 'fade_out') && liveDragFrom && liveDragTo) {
                cx = liveDragFrom.x + (liveDragTo.x - liveDragFrom.x) * eased
                cy = liveDragFrom.y + (liveDragTo.y - liveDragFrom.y) * eased
                if (op.clipId) {
                  if (op.kind === 'trim_head') marks.left.add(op.clipId)
                  if (op.kind === 'trim_tail') marks.right.add(op.clipId)
                  if (op.kind === 'fade_in') marks.fadeIn.add(op.clipId)
                  if (op.kind === 'fade_out') marks.fadeOut.add(op.clipId)
                  hasAnyMarks = true
                }
                if (typeof op.toTime === 'number' && actU > 0.5) {
                  marks.snaps.push(op.toTime)
                  hasAnyMarks = true
                }
              } else if (op.kind === 'blade') {
                cx = liveTo.x
                cy = liveTo.y - 10 + 20 * eased
                if (typeof op.toTime === 'number') {
                  marks.cuts.push(op.toTime)
                  hasAnyMarks = true
                }
                if (actU >= 0.65 && !activeTask.rippleEmitted) {
                  activeTask.rippleEmitted = true
                  session.landingRipples.push({ x: liveTo.x, y: liveTo.y, color: actor.color, bornMs: relMs, durMs: 260 })
                }
              } else if (op.kind === 'gain' && op.clipId) {
                cx = liveTo.x
                cy = liveTo.y + (0.5 - eased) * 14
                marks.gain.set(op.clipId, op.gainDb ?? -6)
                hasAnyMarks = true
              } else if ((op.kind === 'grade' || op.kind === 'look') && activeTask.cardSlot !== undefined) {
                const knob = knobBySlot.get(activeTask.cardSlot)
                if (knob) {
                  cx = knob.x
                  cy = knob.y
                } else {
                  cx = liveTo.x
                  cy = liveTo.y
                }
                // Suppress redundant look label pill while slider knob + card chip already display look name
                label = ''
              } else if (op.kind === 'transition') {
                const hit =
                  menuHitPointsByOp.get(op) ??
                  (() => {
                    const matchMenu = session.menus.find((m) => relMs >= m.startMs && relMs <= m.endMs && Math.abs(m.x - activeTask.to.x) < 12)
                    return matchMenu ? menuHitPoints.get(matchMenu) : undefined
                  })()
                cx = hit ? hit.x : liveTo.x
                cy = hit ? hit.y : liveTo.y
                if (actU >= 0.65 && !activeTask.rippleEmitted) {
                  activeTask.rippleEmitted = true
                  session.landingRipples.push({ x: liveTo.x, y: liveTo.y, color: actor.color, bornMs: relMs, durMs: 260 })
                }
              } else {
                cx = liveTo.x
                cy = liveTo.y
              }
            }
          } else if (relMs >= actor.returnStartMs) {
            // Return flight to magic-button and fade out
            const last = actor.tasks[actor.tasks.length - 1]
            let startPt = last ? (last.dragTo ?? last.to) : home
            if (last && last.op.kind !== 'grade' && last.op.kind !== 'look') {
              const lastLive = resolveLiveOpGeometry(last.op, session.refProj, timelineRef.current, activeAnchors, home, vw, vh, false)
              startPt = lastLive.dragTo ?? lastLive.to
            }
            const u = magicEaseInOut((relMs - actor.returnStartMs) / Math.max(1, actor.returnEndMs - actor.returnStartMs))
            const ctrl = computeArcControlPoint(startPt, home, actor.seed + 31, vw, vh)
            const pt = quadBezierClamped(startPt, ctrl, home, u, vw, vh)
            cx = pt.x
            cy = pt.y
            alpha = Math.max(0, 1 - u * 1.15)
          } else {
            // Brief hover between tasks
            const prev = [...actor.tasks].reverse().find((t) => relMs > t.startMs + t.flyMs + t.actMs)
            let pt = prev ? (prev.dragTo ?? prev.to) : home
            if (prev && prev.op.kind !== 'grade' && prev.op.kind !== 'look') {
              const prevLive = resolveLiveOpGeometry(prev.op, session.refProj, timelineRef.current, activeAnchors, home, vw, vh, false)
              pt = prevLive.dragTo ?? prevLive.to
            }
            cx = pt.x
            cy = pt.y
          }

          const finalScale = birthScale * (pressed ? 0.88 : 1)
          drawVectorPointer(ctx, cx, cy, actor.color, finalScale, alpha, label, vw, vh)
        }

        drawDagWaveBanner(ctx, vw, session.plan, relMs, session.endMs)

        if (relMs >= session.endMs) {
          clearFallbackTimer()
          const finishedPlan = session.plan
          swarmSessionRef.current = null
          magicMarksRef.current = null
          timelineRef.current?.resetFitAnimationBase()
          onShowCompleteRef.current(finishedPlan)
        }
      }

      // ================================================================
      // MODE B: External MCP 4.0x Performer + Props
      // ================================================================
      performerMenusRef.current = performerMenusRef.current.filter((m) => now <= m.endMs)
      const placedPerformerMenus: PlacedMenuRect[] = []
      for (const m of performerMenusRef.current) {
        drawTransitionMenu(ctx, m, now, vw, vh, placedPerformerMenus)
      }
      const inspRect = cachedInspector
      performerCardsRef.current = performerCardsRef.current.filter((c) => now <= c.flyEndMs)
      if (inspRect && performerCardsRef.current.length > 0) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(inspRect.left, inspRect.top, inspRect.width, inspRect.height)
        ctx.clip()
        const cw = Math.max(180, inspRect.width - 24)
        for (const gc of performerCardsRef.current) {
          drawGradeCard(ctx, gc, inspRect.left + 12, inspRect.top + 44, cw, now)
        }
        ctx.restore()
      }

      for (const [agent, queue] of performerQueuesRef.current.entries()) {
        // Drop completed items and park cursor into AgentPresence when queue finishes
        while (queue.length > 0 && now > queue[0].startMs + queue[0].flyMs + queue[0].actMs) {
          const doneItem = queue.shift()!
          if (queue.length === 0) {
            const parkPt = doneItem.dragTo ?? doneItem.to
            presenceMapRef.current.set(agent, {
              agent,
              color: doneItem.color,
              x: parkPt.x,
              y: parkPt.y,
              hash: fnv1a32(agent),
              parkedAtMs: now,
              lingerMs: 12000,
              fadeMs: 500
            })
          }
        }
        if (queue.length === 0) {
          performerQueuesRef.current.delete(agent)
          continue
        }

        const item = queue[0]
        if (now < item.startMs) continue
        const localT = now - item.startMs
        let cx = item.from.x
        let cy = item.from.y
        let pressed = false

        // Keep timeline-anchored Performer targets locked to live viewport scroll/zoom
        let liveTo = item.to
        let liveDragFrom = item.dragFrom
        let liveDragTo = item.dragTo
        let liveTargetRect = item.targetRect
        const primaryCid = item.ev.targetClipIds?.[0]
        if (primaryCid && item.kind !== 'grade' && item.kind !== 'look') {
          const liveRawClip = timelineRef.current?.getClipScreenRect(primaryCid, projectRef.current)
          if (liveRawClip) {
            const clipped = trackViewport ? clampRectToViewport(liveRawClip, trackViewport) ?? liveRawClip : liveRawClip
            liveTargetRect = clipped
            const liveCenter = trackViewport
              ? clampPointInRect({ x: clipped.left + clipped.width * 0.5, y: clipped.top + clipped.height * 0.5 }, trackViewport, 12, 10)
              : { x: clipped.left + clipped.width * 0.5, y: clipped.top + clipped.height * 0.5 }
            if (item.kind === 'place') {
              liveDragTo = liveCenter
            } else if (item.kind === 'blade' && typeof item.ev.toTime === 'number') {
              const tx = timelineRef.current?.getTimeScreenX(item.ev.toTime) ?? liveCenter.x
              liveTo = trackViewport ? clampPointInRect({ x: tx, y: liveCenter.y }, trackViewport, 10, 10) : { x: tx, y: liveCenter.y }
            } else if (item.kind === 'move' && liveDragFrom) {
              liveDragTo = liveCenter
            } else if ((item.kind === 'trim_head' || item.kind === 'trim_tail') && liveDragFrom) {
              const ex = item.kind === 'trim_head' ? clipped.left + 2 : clipped.right - 2
              liveDragTo = trackViewport ? clampPointInRect({ x: ex, y: liveCenter.y }, trackViewport, 8, 8) : { x: ex, y: liveCenter.y }
            } else {
              liveTo = liveCenter
            }
          }
        }

        if (localT <= item.flyMs) {
          const u = magicEaseInOut(localT / Math.max(1, item.flyMs))
          const pt = quadBezierClamped(item.from, item.ctrl, liveTo, u, vw, vh)
          cx = pt.x
          cy = pt.y
        } else {
          const actU = Math.max(0, Math.min(1, (localT - item.flyMs) / Math.max(1, item.actMs)))
          const eased = magicEaseInOut(actU)
          pressed = true
          if (liveDragFrom && liveDragTo) {
            cx = liveDragFrom.x + (liveDragTo.x - liveDragFrom.x) * eased
            cy = liveDragFrom.y + (liveDragTo.y - liveDragFrom.y) * eased
            if (item.kind === 'place' && item.sourceRect && liveTargetRect) {
              const gw = item.sourceRect.width + (liveTargetRect.width - item.sourceRect.width) * eased
              const gh = item.sourceRect.height + (liveTargetRect.height - item.sourceRect.height) * eased
              ctx.save()
              ctx.globalAlpha = 0.88
              ctx.strokeStyle = item.color
              ctx.lineWidth = 1.5
              const cached = item.ev.targetAssetId ? thumbImgsRef.current.get(item.ev.targetAssetId) : undefined
              if (cached?.img && cached.img.complete && cached.img.naturalWidth > 0) {
                ctx.drawImage(cached.img, cx - gw * 0.5, cy - gh * 0.5, gw, gh)
              } else {
                ctx.fillStyle = mixHexColor(item.color, '#121216', 0.65)
                ctx.fillRect(cx - gw * 0.5, cy - gh * 0.5, gw, gh)
              }
              ctx.strokeRect(cx - gw * 0.5, cy - gh * 0.5, gw, gh)
              ctx.restore()
            }
          } else {
            cx = liveTo.x
            cy = liveTo.y
          }

          // Timeline marks during Performer action
          for (const cid of item.ev.targetClipIds ?? []) {
            marks.selected.add(cid)
            if (item.kind === 'trim_head') marks.left.add(cid)
            if (item.kind === 'trim_tail') marks.right.add(cid)
            if (item.kind === 'fade_in') marks.fadeIn.add(cid)
            if (item.kind === 'fade_out') marks.fadeOut.add(cid)
            if (item.kind === 'gain') marks.gain.set(cid, item.ev.gainDb ?? -6)
            hasAnyMarks = true
          }
          if (item.kind === 'blade' && typeof item.ev.toTime === 'number') {
            marks.cuts.push(item.ev.toTime)
            hasAnyMarks = true
          }
          if ((item.kind === 'move' || item.kind === 'place') && typeof item.ev.toTime === 'number') {
            marks.snaps.push(item.ev.toTime)
            hasAnyMarks = true
          }
        }

        const typedLabel =
          item.kind === 'type' && item.ev.typedText
            ? `${agent} · ${item.ev.typedText.slice(0, Math.max(1, Math.ceil(item.ev.typedText.length * Math.min(1, localT / (item.flyMs + item.actMs)))))}|`
            : item.label
        drawVectorPointer(ctx, cx, cy, item.color, pressed ? 0.88 : 1.0, 1.0, typedLabel, vw, vh)
      }

      // ================================================================
      // MODE C: AgentPresence (12s gentle bobbing linger + 500ms fade)
      // ================================================================
      const nowSec = now / 1000
      for (const [agent, slot] of presenceMapRef.current.entries()) {
        const age = now - slot.parkedAtMs
        if (age >= slot.lingerMs + slot.fadeMs) {
          presenceMapRef.current.delete(agent)
          continue
        }
        const alpha = age <= slot.lingerMs ? 1 : Math.max(0, 1 - (age - slot.lingerMs) / slot.fadeMs)
        const bobY = Math.sin(nowSec * 2.2 + (slot.hash % 7)) * 2
        drawVectorPointer(ctx, slot.x, slot.y + bobY, slot.color, 1.0, alpha, agent, vw, vh)
      }

      const hadMarks = magicMarksRef.current !== null
      magicMarksRef.current = hasAnyMarks ? marks : null
      if (hasAnyMarks || hadMarks) {
        timelineRef.current?.invalidateDynamic()
      }

      if (swarmSessionRef.current || performerQueuesRef.current.size > 0 || presenceMapRef.current.size > 0) {
        scheduleNext()
      } else {
        // Schedule one final cleanup pass to ensure cleared canvas if last presence just expired
        scheduleNext()
      }
    }

    ensureLoopRef.current = scheduleNext
    if (swarmSessionRef.current || performerQueuesRef.current.size > 0 || presenceMapRef.current.size > 0) {
      scheduleNext()
    }
    return () => {
      ensureLoopRef.current = () => {}
      if (raf !== 0) cancelAnimationFrame(raf)
    }
  }, [magicMarksRef, timelineRef, landedClipIdsRef])

  return <canvas ref={canvasRef} className="magic-show-canvas" aria-hidden="true" />
})
