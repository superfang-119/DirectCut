// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useRef, useState } from 'react'
import {
  agentColor,
  clampRectToViewport,
  getAnchorRect,
  getAssetCardRect,
  getVisibleAssetRects,
  hexToRgb,
  magicEaseOut,
  prefersReducedMotion,
  type MagicGhostClip,
  type MagicStageState,
  type TimelineCanvasHandle
} from '../types/magicAnim'
import type { Project } from '../types/project'

interface MagicThinkingOverlayProps {
  stage: MagicStageState
  worker: string
  color?: string
  focusAssetId?: string
  ghostClips: MagicGhostClip[]
  landedClipIdsRef: React.MutableRefObject<Set<string>>
  project: Project
  timelineRef: React.RefObject<TimelineCanvasHandle | null>
  resolvedTheme: 'jianying' | 'dark' | 'grey' | 'amber' | 'light'
  enabled: boolean
  cancelHintText: string
  onAbort: () => void
  onTogglePlay: () => void
}

interface ActiveScan {
  key: string
  rect: DOMRect
  startTime: number
  duration: number
  kind: 'media' | 'clip' | 'viewer'
  assetId?: string
  clipId?: string
}

interface GhostEntry {
  clip: MagicGhostClip
  bornAt: number
  fadeOutAt: number | null
}

function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  color: string,
  alpha: number
): void {
  if (alpha <= 0.01 || w < 4 || h < 4) return
  const pad = 1.5
  const x0 = x - pad
  const y0 = y - pad
  const x1 = x + w + pad
  const y1 = y + h + pad
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.beginPath()
  // Top-left
  ctx.moveTo(x0, y0 + arm)
  ctx.lineTo(x0, y0)
  ctx.lineTo(x0 + arm, y0)
  // Top-right
  ctx.moveTo(x1 - arm, y0)
  ctx.lineTo(x1, y0)
  ctx.lineTo(x1, y0 + arm)
  // Bottom-right
  ctx.moveTo(x1, y1 - arm)
  ctx.lineTo(x1, y1)
  ctx.lineTo(x1 - arm, y1)
  // Bottom-left
  ctx.moveTo(x0 + arm, y1)
  ctx.lineTo(x0, y1)
  ctx.lineTo(x0, y1 - arm)
  ctx.stroke()
  ctx.restore()
}

function drawRoundedRectPartialStroke(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  progress: number,
  dashOffset: number,
  strokeStyle: string,
  lineWidth: number
): void {
  if (progress <= 0.005 || w < 6 || h < 6) return
  const radius = Math.min(r, w * 0.5, h * 0.5)
  const perimeter = 2 * (w + h - 4 * radius) + 2 * Math.PI * radius
  ctx.save()
  ctx.strokeStyle = strokeStyle
  ctx.lineWidth = lineWidth
  if (progress < 0.999) {
    // Progressive 0 -> 1 dashed perimeter trace during first 700ms (always crisp [7, 6] dashes, never solid)
    const drawn = Math.max(4, perimeter * progress)
    const dashLen = 7
    const gapLen = 6
    const dashes: number[] = []
    let acc = 0
    while (acc + dashLen < drawn) {
      dashes.push(dashLen)
      acc += dashLen
      if (acc + gapLen < drawn) {
        dashes.push(gapLen)
        acc += gapLen
      } else {
        dashes.push(Math.max(16, perimeter + 32 - acc))
        acc = perimeter + 32
        break
      }
    }
    if (acc < drawn) {
      const rem = Math.max(1, drawn - acc)
      dashes.push(rem, Math.max(16, perimeter + 32 - (acc + rem)))
    } else if (dashes.length % 2 === 1) {
      dashes.push(Math.max(16, perimeter + 32))
    }
    ctx.setLineDash(dashes)
    ctx.lineDashOffset = 0
  } else {
    // Continuous marching ants dash [7, 6], dashOffset = -t * 24
    ctx.setLineDash([7, 6])
    ctx.lineDashOffset = dashOffset
  }
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, radius)
  ctx.stroke()
  ctx.restore()
}

export const MagicThinkingOverlay: React.FC<MagicThinkingOverlayProps> = React.memo(({
  stage,
  worker,
  color,
  focusAssetId,
  ghostClips,
  landedClipIdsRef,
  project,
  timelineRef,
  resolvedTheme,
  enabled,
  cancelHintText,
  onAbort,
  onTogglePlay
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const backdropSvgRef = useRef<SVGSVGElement>(null)
  const backdropPathRef = useRef<SVGPathElement>(null)
  const lastHoleKeyRef = useRef<string>('')
  const [visible, setVisible] = useState(false)

  const stageRef = useRef<MagicStageState>(stage)
  stageRef.current = stage
  const projectRef = useRef<Project>(project)
  projectRef.current = project
  const themeRef = useRef(resolvedTheme)
  themeRef.current = resolvedTheme
  const colorRef = useRef(agentColor(worker, color))
  colorRef.current = agentColor(worker, color)
  const cancelHintRef = useRef(cancelHintText)
  cancelHintRef.current = cancelHintText

  const activeRef = useRef(false)
  const startTsRef = useRef(0)
  const handOverAtRef = useRef<number | null>(null)
  const lastEventAtRef = useRef(0)
  const lastScanSpawnRef = useRef(0)
  const dotLevelRef = useRef(0)
  const nudgeAtRef = useRef<number | null>(null)
  const scansRef = useRef<ActiveScan[]>([])
  const ghostsRef = useRef<Map<string, GhostEntry>>(new Map())
  const linkBornRef = useRef<Map<string, number>>(new Map())
  const priorityFocusQueueRef = useRef<string[]>([])

  const isThinkingStage = stage === 'looking' || stage === 'analyzing' || stage === 'thinking'
  const isEditingStage = stage === 'editing'
  const shouldRender = enabled && !prefersReducedMotion()

  // Queue focused asset scans immediately when backend sends focusAssetId
  useEffect(() => {
    if (!focusAssetId) return
    lastEventAtRef.current = performance.now()
    if (!priorityFocusQueueRef.current.includes(focusAssetId)) {
      priorityFocusQueueRef.current.push(focusAssetId)
    }
  }, [focusAssetId])

  // Register ghost clips with 120ms stagger (linked A/V pairs share linkBorn)
  useEffect(() => {
    if (ghostClips.length === 0) return
    const now = performance.now()
    let staggerIdx = ghostsRef.current.size
    for (const gc of ghostClips) {
      if (ghostsRef.current.has(gc.id)) continue
      let bornAt = now + staggerIdx * 120
      if (gc.linkID && linkBornRef.current.has(gc.linkID)) {
        bornAt = linkBornRef.current.get(gc.linkID)!
      } else {
        if (gc.linkID) linkBornRef.current.set(gc.linkID, bornAt)
        staggerIdx += 1
      }
      ghostsRef.current.set(gc.id, { clip: gc, bornAt, fadeOutAt: null })
    }
  }, [ghostClips])

  // Stage lifecycle transitions: enter thinking -> handOver to editing -> exit
  useEffect(() => {
    if (!shouldRender) {
      activeRef.current = false
      setVisible(false)
      if (backdropSvgRef.current) backdropSvgRef.current.style.opacity = '0'
      return
    }
    const now = performance.now()
    if (isThinkingStage) {
      if (!activeRef.current) {
        activeRef.current = true
        startTsRef.current = now
        lastScanSpawnRef.current = now + 250 // 250ms initial scan delay
        scansRef.current = []
        ghostsRef.current.clear()
        linkBornRef.current.clear()
        dotLevelRef.current = 0
      }
      handOverAtRef.current = null
      lastEventAtRef.current = now
      setVisible(true)
    } else if (isEditingStage && activeRef.current) {
      // handOver(): backdrop/scans/dotfield fade out over 600ms, while timeline ghosts linger until real clips land
      if (handOverAtRef.current === null) {
        handOverAtRef.current = now
      }
    } else if (stage === 'idle' || stage === 'done' || stage === 'aborted') {
      if (activeRef.current) {
        if (handOverAtRef.current === null) handOverAtRef.current = now
        for (const g of ghostsRef.current.values()) {
          if (g.fadeOutAt === null) g.fadeOutAt = now
        }
      }
    }
  }, [stage, isThinkingStage, isEditingStage, shouldRender])

  // MagicLock keyboard & pointer guard during thinking stages (allows Esc, Stop button, and Space play/pause)
  useEffect(() => {
    if (!visible || !isThinkingStage || !shouldRender) return

    const triggerNudge = (): void => {
      nudgeAtRef.current = performance.now()
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return
      const target = e.target as HTMLElement | null
      if (target?.closest('.magic-bar-shell') && e.key !== 'Escape') {
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onAbort()
        return
      }
      if (e.code === 'Space') {
        // Allow Space to preview play/pause during thinking without unlocking edits
        e.preventDefault()
        e.stopPropagation()
        onTogglePlay()
        return
      }
      // Intercept any other key press on editor workspace and nudge cancel pill
      e.preventDefault()
      e.stopPropagation()
      triggerNudge()
    }

    const onMouseDown = (e: MouseEvent): void => {
      const target = e.target as HTMLElement | null
      if (
        target?.closest('[data-magic-anchor="magic-button"]') ||
        target?.closest('.magic-bar-shell') ||
        target?.closest('.magic-note-popover')
      ) {
        return
      }
      e.preventDefault()
      e.stopPropagation()
      triggerNudge()
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseDown, true)
    }
  }, [visible, isThinkingStage, shouldRender, onAbort, onTogglePlay])

  // Main 60fps animation loop: SVG hole sync + Scans + Corner Brackets + DotField + Marching-Ant Ghosts + Cancel Hint
  useEffect(() => {
    if (!visible || !shouldRender) return
    let raf = 0
    let lastFrameTs = performance.now()
    let lastAnchorMeasureMs = -1000
    let cachedBtnRect: DOMRect | null = null
    let cachedViewerRect: DOMRect | null = null
    let cachedLibListRect: DOMRect | null = null

    const onResize = (): void => {
      lastAnchorMeasureMs = -1000
    }
    window.addEventListener('resize', onResize)

    const tick = (now: number): void => {
      const dt = Math.min(0.06, Math.max(0.001, (now - lastFrameTs) / 1000))
      lastFrameTs = now

      let refreshedAnchors = false
      if (now - lastAnchorMeasureMs >= 120) {
        cachedBtnRect = getAnchorRect('magic-button')
        cachedViewerRect = getAnchorRect('viewer')
        cachedLibListRect = getAnchorRect('library-list') ?? getAnchorRect('library')
        lastAnchorMeasureMs = now
        refreshedAnchors = true
      }

      const curStage = stageRef.current
      const inThinking = curStage === 'looking' || curStage === 'analyzing' || curStage === 'thinking'
      const handOverAt = handOverAtRef.current
      const isLight = themeRef.current === 'light'

      // Compute dim backdrop opacity (350ms fade-in, 600ms fade-out) directly on SVG DOM — zero React re-renders!
      let backdropAlpha = 0
      if (handOverAt !== null) {
        backdropAlpha = Math.max(0, 1 - (now - handOverAt) / 600)
      } else if (inThinking) {
        backdropAlpha = Math.min(1, (now - startTsRef.current) / 350)
      }
      const vw = window.innerWidth
      const vh = window.innerHeight
      const svgEl = backdropSvgRef.current
      const pathEl = backdropPathRef.current
      if (svgEl) {
        svgEl.style.opacity = backdropAlpha > 0.005 ? backdropAlpha.toFixed(3) : '0'
      }

      // Track magic-button cutout hole expanded by 3px directly via SVG path attribute (zero React state churn)
      if (pathEl && svgEl) {
        const btnRect = cachedBtnRect
        const holeKey = btnRect
          ? `${vw}x${vh}:${Math.round(btnRect.left - 3)},${Math.round(btnRect.top - 3)},${Math.round(btnRect.width + 6)},${Math.round(btnRect.height + 6)}`
          : `${vw}x${vh}:none`
        if (holeKey !== lastHoleKeyRef.current) {
          lastHoleKeyRef.current = holeKey
          svgEl.setAttribute('viewBox', `0 0 ${vw} ${vh}`)
          let d = `M0 0 H${vw} V${vh} H0 Z`
          if (btnRect) {
            const x = Math.round(btnRect.left - 3)
            const y = Math.round(btnRect.top - 3)
            const w = Math.round(btnRect.width + 6)
            const h = Math.round(btnRect.height + 6)
            const r = Math.min(16, h * 0.5)
            d +=
              ` M${x + r} ${y}` +
              ` H${x + w - r}` +
              ` A${r} ${r} 0 0 1 ${x + w} ${y + r}` +
              ` V${y + h - r}` +
              ` A${r} ${r} 0 0 1 ${x + w - r} ${y + h}` +
              ` H${x + r}` +
              ` A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
              ` V${y + r}` +
              ` A${r} ${r} 0 0 1 ${x + r} ${y} Z`
          }
          pathEl.setAttribute('d', d)
        }
      }

      const canvas = canvasRef.current
      if (canvas) {
        const dpr = window.devicePixelRatio || 1
        const tw = Math.max(1, Math.floor(vw * dpr))
        const th = Math.max(1, Math.floor(vh * dpr))
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw
          canvas.height = th
        }
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, vw, vh)

          const viewerRect = cachedViewerRect
          const trackViewport =
            timelineRef.current?.getTimelineTrackViewportRect?.() ?? timelineRef.current?.getTimelineBodyRect() ?? null

          // 1. Preview DotField (3-frequency trigonometric noise drifting point field — 10-bucket batched fill, <=10 draw calls!)
          const wantDotField =
            inThinking && (curStage === 'thinking' || now - lastEventAtRef.current > 2500)
          if (wantDotField && handOverAt === null) {
            dotLevelRef.current = Math.min(1, dotLevelRef.current + dt * 1.2)
          } else {
            dotLevelRef.current = Math.max(0, dotLevelRef.current - dt * 3.0)
          }

          if (viewerRect && dotLevelRef.current > 0.005) {
            const dl = dotLevelRef.current
            const vx = viewerRect.left
            const vy = viewerRect.top
            const vwBox = viewerRect.width
            const vhBox = viewerRect.height

            ctx.save()
            ctx.beginPath()
            ctx.rect(vx, vy, vwBox, vhBox)
            ctx.clip()

            // Darken preview softly by 0.22
            ctx.fillStyle = `rgba(0, 0, 0, ${(0.22 * dl).toFixed(3)})`
            ctx.fillRect(vx, vy, vwBox, vhBox)

            const spacing = Math.max(6, Math.min(vwBox, vhBox) / 55)
            const tSec = (now - startTsRef.current) / 1000
            const [ar, ag, ab] = hexToRgb(colorRef.current)
            // Mix Agent color with 55% white
            const baseR = ar + (255 - ar) * 0.55
            const baseG = ag + (255 - ag) * 0.55
            const baseB = ab + (255 - ab) * 0.55

            const BUCKETS = 10
            const buckets: number[][] = Array.from({ length: BUCKETS }, () => [])
            const cols = Math.ceil(vwBox / spacing)
            const rows = Math.ceil(vhBox / spacing)
            const invRows = rows > 1 ? 1 / (rows - 1) : 0
            const invCols = cols > 1 ? 1 / (cols - 1) : 0
            const radScale = spacing * 0.16

            for (let r = 0; r < rows; r++) {
              const v = rows > 1 ? r * invRows : 0.5
              const py = vy + (r + 0.5) * spacing
              const b = v * 3.2 - tSec * 0.44
              const sinB13 = Math.sin(b * 1.3)
              const b21 = b * 2.1
              for (let c = 0; c < cols; c++) {
                const u = cols > 1 ? c * invCols : 0.5
                const px = vx + (c + 0.5) * spacing
                const a = u * 4.0 + tSec * 0.6
                const noise =
                  Math.sin(a * 1.7 + sinB13) * 0.5 +
                  Math.sin(b21 - a * 0.6) * 0.3 +
                  Math.sin((a + b) * 0.9) * 0.2
                const n = Math.min(1, Math.pow(noise * 0.5 + 0.5, 2.6) * 1.2) * 0.65
                const level = n * dl
                const bi = Math.min(BUCKETS - 1, Math.max(0, Math.floor((n / 0.65) * BUCKETS)))
                const rad = 0.35 + level * radScale
                buckets[bi].push(px, py, rad)
              }
            }

            const PI2 = Math.PI * 2
            for (let bi = 0; bi < BUCKETS; bi++) {
              const pts = buckets[bi]
              if (pts.length === 0) continue
              const midN = ((bi + 0.5) / BUCKETS) * 0.65
              const midLevel = midN * dl
              const cr = Math.min(255, Math.round(baseR + (255 - baseR) * midLevel * 0.45))
              const cg = Math.min(255, Math.round(baseG + (255 - baseG) * midLevel * 0.45))
              const cb = Math.min(255, Math.round(baseB + (255 - baseB) * midLevel * 0.45))
              const alpha = (0.05 + 0.6 * midLevel) * dl
              ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`
              ctx.beginPath()
              for (let k = 0; k < pts.length; k += 3) {
                const px = pts[k]
                const py = pts[k + 1]
                const rad = pts[k + 2]
                ctx.moveTo(px + rad, py)
                ctx.arc(px, py, rad, 0, PI2)
              }
              ctx.fill()
            }
            ctx.restore()
          }

          // Constant 6px corner brackets on viewer while thinking
          if (viewerRect && backdropAlpha > 0.01) {
            drawCornerBrackets(
              ctx,
              viewerRect.left,
              viewerRect.top,
              viewerRect.width,
              viewerRect.height,
              6,
              isLight ? 'rgba(255,255,255,0.92)' : 'rgba(255,255,255,0.75)',
              backdropAlpha
            )
          }

          // 2. Concurrent Scan Sweeps + 3px Corner Brackets
          if (inThinking && handOverAt === null && now >= lastScanSpawnRef.current + 180) {
            const mediaTargets = getVisibleAssetRects()
            const clipTargets: Array<{ clipId: string; rect: DOMRect }> = []
            if (curStage !== 'looking') {
              for (const cl of projectRef.current.clips.slice(0, 16)) {
                const rawCr = timelineRef.current?.getClipScreenRect(cl.id)
                if (!rawCr || rawCr.width <= 12) continue
                const cr = trackViewport ? clampRectToViewport(rawCr, trackViewport) : rawCr
                if (cr && cr.width > 12 && cr.height > 10) {
                  clipTargets.push({ clipId: cl.id, rect: cr })
                }
              }
            }
            const totalCandidates = mediaTargets.length + clipTargets.length + (viewerRect ? 1 : 0)
            const maxConcurrent = Math.min(6, Math.max(1, Math.floor(totalCandidates / 2) + 1))

            if (scansRef.current.length < maxConcurrent && totalCandidates > 0) {
              const activeKeys = new Set(scansRef.current.map((s) => s.key))
              let chosen: ActiveScan | null = null

              // Priority: focused asset from MCP/orchestrator
              while (priorityFocusQueueRef.current.length > 0 && !chosen) {
                const aid = priorityFocusQueueRef.current.shift()!
                const ar = getAssetCardRect(aid)
                if (ar && !activeKeys.has(`media:${aid}`)) {
                  const dur = (1.0 + Math.random() * 0.5) * Math.max(0.8, Math.min(1.6, ar.width / 220)) * 1000
                  chosen = { key: `media:${aid}`, rect: ar, startTime: now, duration: dur, kind: 'media', assetId: aid }
                }
              }

              if (!chosen) {
                const pool: Array<() => ActiveScan | null> = []
                for (const m of mediaTargets) {
                  if (!activeKeys.has(`media:${m.assetId}`)) {
                    pool.push(() => ({
                      key: `media:${m.assetId}`,
                      rect: m.rect,
                      startTime: now,
                      duration: (1.0 + Math.random() * 0.5) * Math.max(0.8, Math.min(1.6, m.rect.width / 220)) * 1000,
                      kind: 'media',
                      assetId: m.assetId
                    }))
                  }
                }
                for (const ct of clipTargets) {
                  if (!activeKeys.has(`clip:${ct.clipId}`)) {
                    pool.push(() => ({
                      key: `clip:${ct.clipId}`,
                      rect: ct.rect,
                      startTime: now,
                      duration: (1.0 + Math.random() * 0.5) * Math.max(0.8, Math.min(1.6, ct.rect.width / 220)) * 1000,
                      kind: 'clip',
                      clipId: ct.clipId
                    }))
                  }
                }
                if (curStage !== 'looking' && viewerRect && !activeKeys.has('viewer')) {
                  pool.push(() => ({
                    key: 'viewer',
                    rect: viewerRect,
                    startTime: now,
                    duration: (1.0 + Math.random() * 0.5) * Math.max(0.8, Math.min(1.6, viewerRect.width / 220)) * 1000,
                    kind: 'viewer'
                  }))
                }
                if (pool.length > 0) {
                  chosen = pool[Math.floor(Math.random() * pool.length)]()
                }
              }

              if (chosen) {
                scansRef.current.push(chosen)
                lastScanSpawnRef.current = now
              }
            }
          }

          // Render active scans (sweep -> 300ms box/bar fade -> +250ms bracket hold -> 300ms bracket fade)
          const nextScans: ActiveScan[] = []
          for (const sc of scansRef.current) {
            const elapsed = now - sc.startTime
            const endTotal = sc.duration + 550
            if (elapsed >= endTotal || backdropAlpha <= 0.01) continue
            nextScans.push(sc)

            // Refresh rect periodically (or via zero-reflow timeline handle) without per-frame DOM thrashing
            if (sc.kind === 'media' && sc.assetId && refreshedAnchors) {
              sc.rect = getAssetCardRect(sc.assetId) ?? sc.rect
            } else if (sc.kind === 'clip' && sc.clipId) {
              sc.rect = timelineRef.current?.getClipScreenRect(sc.clipId) ?? sc.rect
            } else if (sc.kind === 'viewer' && cachedViewerRect) {
              sc.rect = cachedViewerRect
            }
            const r = sc.rect
            const clipBounds =
              sc.kind === 'media'
                ? cachedLibListRect
                : sc.kind === 'clip'
                  ? trackViewport
                  : cachedViewerRect

            if (clipBounds && !clampRectToViewport(r, clipBounds)) {
              continue
            }

            const sweepP = Math.min(1, elapsed / sc.duration)
            const boxFade = elapsed <= sc.duration ? 1 : Math.max(0, 1 - (elapsed - sc.duration) / 300)
            const bracketFade =
              elapsed <= sc.duration + 250 ? 1 : Math.max(0, 1 - (elapsed - sc.duration - 250) / 300)

            const sweepW = r.width * magicEaseOut(sweepP)
            const effBoxAlpha = boxFade * backdropAlpha
            const effBracketAlpha = bracketFade * backdropAlpha

            ctx.save()
            if (clipBounds) {
              ctx.beginPath()
              ctx.rect(clipBounds.left, clipBounds.top, clipBounds.width, clipBounds.height)
              ctx.clip()
            }

            if (effBoxAlpha > 0.01) {
              ctx.fillStyle = isLight
                ? `rgba(255, 255, 255, ${(0.18 * effBoxAlpha).toFixed(3)})`
                : `rgba(255, 255, 255, ${(0.07 * effBoxAlpha).toFixed(3)})`
              ctx.fillRect(r.left, r.top, sweepW, r.height)

              // Leading 1.5px bright scan bar
              const barX = r.left + sweepW
              ctx.fillStyle = isLight
                ? `rgba(255, 91, 46, ${(0.88 * effBoxAlpha).toFixed(3)})`
                : `rgba(255, 255, 255, ${(0.8 * effBoxAlpha).toFixed(3)})`
              ctx.fillRect(barX - 0.75, r.top, 1.5, r.height)
            }

            if (effBracketAlpha > 0.01) {
              drawCornerBrackets(
                ctx,
                r.left,
                r.top,
                r.width,
                r.height,
                sc.kind === 'viewer' ? 6 : 3,
                isLight ? 'rgba(255, 255, 255, 0.92)' : 'rgba(255, 255, 255, 0.75)',
                effBracketAlpha
              )
            }
            ctx.restore()
          }
          scansRef.current = nextScans

          // 3. Timeline Marching-Ant Dashed Ghost Clips (dash [7,6], -t*24, 700ms trace, 300ms dissolve on land)
          const tSecGlobal = now / 1000
          const dashOffset = -(tSecGlobal * 24)
          let aliveGhosts = 0

          for (const [gid, entry] of ghostsRef.current.entries()) {
            if (landedClipIdsRef.current.has(gid) && entry.fadeOutAt === null) {
              entry.fadeOutAt = now
            }
            if (entry.fadeOutAt !== null) {
              const fadeP = (now - entry.fadeOutAt) / 300
              if (fadeP >= 1) {
                ghostsRef.current.delete(gid)
                continue
              }
            }
            aliveGhosts += 1
            if (now < entry.bornAt) continue

            let ghostTrackId = entry.clip.trackID
            const curProj = projectRef.current
            const hasTrack =
              curProj.videoTracks.some((t) => t.id === ghostTrackId) ||
              curProj.audioTracks.some((t) => t.id === ghostTrackId)
            if (!hasTrack) {
              const tn = entry.clip.trackName
              const m = tn ? /^([VA])(\d+)$/i.exec(tn.trim()) : null
              if (m) {
                const idx = Math.max(0, Number(m[2]) - 1)
                const list = m[1].toUpperCase() === 'V' ? curProj.videoTracks : curProj.audioTracks
                ghostTrackId = list[idx]?.id ?? list[0]?.id ?? ghostTrackId
              } else {
                const isAud = entry.clip.kind === 'audio'
                ghostTrackId = (isAud ? curProj.audioTracks[0]?.id : curProj.videoTracks[0]?.id) ?? ghostTrackId
              }
            }
            const rect = timelineRef.current?.getClipScreenRect(
              { trackID: ghostTrackId, start: entry.clip.start, duration: entry.clip.duration },
              curProj
            )
            if (!rect || rect.width < 8) continue
            if (trackViewport && !clampRectToViewport(rect, trackViewport)) continue

            const ageMs = now - entry.bornAt
            const traceP = Math.min(1, ageMs / 700)
            const fadeOutAlpha = entry.fadeOutAt !== null ? Math.max(0, 1 - (now - entry.fadeOutAt) / 300) : 1
            const gx = rect.left + 1
            const gy = rect.top + 3
            const gw = Math.max(6, rect.width - 2)
            const gh = Math.max(8, rect.height - 6)

            ctx.save()
            if (trackViewport) {
              ctx.beginPath()
              ctx.rect(trackViewport.left, trackViewport.top, trackViewport.width, trackViewport.height)
              ctx.clip()
            }

            // Fill fades in during the last 40% of the 700ms stroke trace
            const fillP = traceP > 0.6 ? (traceP - 0.6) / 0.4 : 0
            if (fillP > 0.01) {
              ctx.fillStyle = isLight
                ? `rgba(18, 22, 28, ${(0.08 * fillP * fadeOutAlpha).toFixed(3)})`
                : `rgba(255, 255, 255, ${(0.06 * fillP * fadeOutAlpha).toFixed(3)})`
              ctx.beginPath()
              ctx.roundRect(gx, gy, gw, gh, 6)
              ctx.fill()
            }

            // Light theme uses crisp high-contrast dark charcoal marching ants; dark themes use bright white ants
            drawRoundedRectPartialStroke(
              ctx,
              gx,
              gy,
              gw,
              gh,
              6,
              traceP,
              dashOffset,
              isLight
                ? `rgba(24, 24, 28, ${(0.82 * fadeOutAlpha).toFixed(3)})`
                : `rgba(255, 255, 255, ${(0.68 * fadeOutAlpha).toFixed(3)})`,
              isLight ? 1.75 : 1.5
            )
            ctx.restore()
          }

          // 4. Bottom "Press esc to cancel" capsule (y = h - 26, 0.6s delay + 0.4s fade-in, 450ms +8% nudge bounce)
          const hintAge = now - startTsRef.current
          if (hintAge > 600 && backdropAlpha > 0.01) {
            const hintFade = Math.min(1, (hintAge - 600) / 400) * backdropAlpha
            let nudgeBoost = 0
            if (nudgeAtRef.current !== null) {
              const np = (now - nudgeAtRef.current) / 450
              if (np >= 1) {
                nudgeAtRef.current = null
              } else {
                nudgeBoost = Math.sin(np * Math.PI)
              }
            }
            const scale = 1 + 0.08 * nudgeBoost
            const label = cancelHintRef.current
            ctx.save()
            ctx.font = '500 10.5px "Segoe UI", -apple-system, sans-serif'
            const pillW = Math.max(140, Math.ceil(ctx.measureText(label).width) + 24)
            const pillH = 22
            const cx = vw * 0.5
            const cy = vh - 26
            ctx.translate(cx, cy)
            ctx.scale(scale, scale)
            ctx.globalAlpha = hintFade
            ctx.fillStyle = nudgeBoost > 0.05 ? 'rgba(20, 20, 22, 0.90)' : 'rgba(0, 0, 0, 0.70)'
            ctx.strokeStyle =
              nudgeBoost > 0.05 ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.16)'
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.roundRect(-pillW * 0.5, -pillH * 0.5, pillW, pillH, 11)
            ctx.fill()
            ctx.stroke()
            ctx.fillStyle = nudgeBoost > 0.05 ? '#ffffff' : 'rgba(242, 242, 240, 0.88)'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(label, 0, 0.5)
            ctx.restore()
          }

          // Exit overlay cleanly once backdrop, dotField, and ghosts all finished fading out
          if (
            handOverAt !== null &&
            backdropAlpha <= 0.005 &&
            dotLevelRef.current <= 0.005 &&
            aliveGhosts === 0
          ) {
            activeRef.current = false
            setVisible(false)
            return
          }
        }
      }

      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => {
      window.removeEventListener('resize', onResize)
      cancelAnimationFrame(raf)
    }
  }, [visible, shouldRender, timelineRef, landedClipIdsRef])

  if (!visible || !shouldRender) return null

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1480
  const vh = typeof window !== 'undefined' ? window.innerHeight : 940
  const dimFill = resolvedTheme === 'light' ? 'rgba(14, 16, 20, 0.34)' : 'rgba(0, 0, 0, 0.45)'

  return (
    <div
      className="magic-thinking-layer"
      aria-hidden="true"
      style={{ pointerEvents: isThinkingStage ? 'auto' : 'none' }}
    >
      <svg
        ref={backdropSvgRef}
        className="magic-thinking-backdrop"
        width="100%"
        height="100%"
        viewBox={`0 0 ${vw} ${vh}`}
        preserveAspectRatio="none"
        style={{ opacity: 0, pointerEvents: 'none' }}
      >
        <path ref={backdropPathRef} d={`M0 0 H${vw} V${vh} H0 Z`} fill={dimFill} fillRule="evenodd" />
      </svg>
      <canvas ref={canvasRef} className="magic-thinking-canvas" />
    </div>
  )
})
