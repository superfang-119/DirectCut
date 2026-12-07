import React, { useEffect, useRef } from 'react'
import { computeScopesFromRgba, type ScopeMode, type VideoScopesData } from '../types/project'

type ScopeListener = (scopes: VideoScopesData) => void

const SCOPE_THROTTLE_MS = 80 // ~12.5Hz cap — zero App re-renders during 60fps playback

class VideoScopeBus {
  private listeners = new Set<ScopeListener>()
  private lastComputeMs = 0
  private lastScopes: VideoScopesData | null = null
  private lastRawFrame: { rgba: Uint8Array; w: number; h: number } | null = null
  private rawDirty = false
  private pendingFrame: { rgba: Uint8Array; w: number; h: number } | null = null
  private timer: number | null = null

  subscribe(listener: ScopeListener): () => void {
    this.listeners.add(listener)
    if (this.rawDirty && this.lastRawFrame) {
      this.flushFrame(this.lastRawFrame.rgba, this.lastRawFrame.w, this.lastRawFrame.h, performance.now())
    } else if (this.lastScopes) {
      listener(this.lastScopes)
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.timer !== null) {
        window.clearTimeout(this.timer)
        this.timer = null
        this.pendingFrame = null
      }
    }
  }

  hasSubscribers(): boolean {
    return this.listeners.size > 0
  }

  getLatest(): VideoScopesData | null {
    return this.lastScopes
  }

  publishFrame(rgba: Uint8Array, width: number, height: number): void {
    this.lastRawFrame = { rgba, w: width, h: height }
    this.rawDirty = true
    if (this.listeners.size === 0) return
    const now = performance.now()
    const elapsed = now - this.lastComputeMs
    if (elapsed >= SCOPE_THROTTLE_MS) {
      this.flushFrame(rgba, width, height, now)
      return
    }
    this.pendingFrame = this.lastRawFrame
    if (this.timer === null) {
      this.timer = window.setTimeout(() => {
        this.timer = null
        const pending = this.pendingFrame
        this.pendingFrame = null
        if (pending && this.listeners.size > 0) {
          this.flushFrame(pending.rgba, pending.w, pending.h, performance.now())
        }
      }, Math.max(8, SCOPE_THROTTLE_MS - elapsed))
    }
  }

  private flushFrame(rgba: Uint8Array, width: number, height: number, now: number): void {
    this.lastComputeMs = now
    this.rawDirty = false
    const scopes = computeScopesFromRgba(rgba, width, height)
    this.lastScopes = scopes
    for (const fn of this.listeners) {
      fn(scopes)
    }
  }
}

export const videoScopeBus = new VideoScopeBus()

interface VideoScopesPanelProps {
  scopeMode: ScopeMode
  levelsOn: boolean
  levelsBlack: number
  levelsMidtones?: number
  levelsWhite: number
  onDragLevels?: (patch: { black?: number; midtones?: number; white?: number }) => void
  onCommitLevels?: () => void
}

function midtonesGammaToFrac(gamma: number): number {
  const g = Math.max(0.1, Math.min(4.0, gamma || 1.0))
  // Map gamma [0.1..4.0] smoothly to normalized position inside [black..white]: 1.0 -> 0.5
  return Math.max(0.06, Math.min(0.94, Math.pow(0.5, g)))
}

function fracToMidtonesGamma(frac: number): number {
  const f = Math.max(0.06, Math.min(0.94, frac))
  const g = Math.log(f) / Math.log(0.5)
  return Math.max(0.1, Math.min(4.0, Math.round(g * 50) / 50))
}

function drawScopeCanvas(
  canvas: HTMLCanvasElement,
  scopes: VideoScopesData | null,
  scopeMode: ScopeMode,
  levelsOn: boolean,
  levelsBlack: number,
  levelsMidtones: number,
  levelsWhite: number
): void {
  const dpr = window.devicePixelRatio || 1
  const cssW = canvas.clientWidth || 280
  const cssH = canvas.clientHeight || 76
  const tw = Math.max(1, Math.round(cssW * dpr))
  const th = Math.max(1, Math.round(cssH * dpr))
  if (canvas.width !== tw || canvas.height !== th) {
    canvas.width = tw
    canvas.height = th
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  // Subtle darkroom graticule (25 / 50 / 75 IRE)
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'
  ctx.lineWidth = 1
  for (const frac of [0.25, 0.5, 0.75]) {
    const gy = Math.round(cssH * frac) + 0.5
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(cssW, gy)
    ctx.stroke()
  }

  if (scopeMode === 'histogram') {
    const bins = scopes?.histogram64?.length === 64 ? scopes.histogram64 : null
    if (!bins) {
      ctx.fillStyle = 'rgba(180,180,176,0.2)'
      const bw = cssW / 64
      for (let i = 0; i < 64; i++) {
        ctx.fillRect(i * bw, cssH - 4, Math.max(1, bw - 0.7), 4)
      }
      return
    }
    let maxHist = 0.001
    for (let i = 0; i < 64; i++) {
      if (bins[i] > maxHist) maxHist = bins[i]
    }
    const bw = cssW / 64
    ctx.fillStyle = levelsOn ? 'rgba(242,242,240,0.72)' : 'rgba(180,180,176,0.44)'
    for (let i = 0; i < 64; i++) {
      const bh = Math.max(1, (bins[i] / maxHist) * (cssH - 6))
      ctx.fillRect(i * bw, cssH - bh, Math.max(1, bw - 0.7), bh)
    }
    if (levelsOn) {
      const bx = (levelsBlack / 255) * cssW
      const wx = (levelsWhite / 255) * cssW
      const mx = bx + (wx - bx) * midtonesGammaToFrac(levelsMidtones)
      // Black point line + bottom handle triangle
      ctx.fillStyle = '#ff6b4a'
      ctx.fillRect(bx - 0.75, 0, 1.5, cssH)
      ctx.beginPath()
      ctx.moveTo(bx, cssH - 8)
      ctx.lineTo(bx - 4.5, cssH)
      ctx.lineTo(bx + 4.5, cssH)
      ctx.closePath()
      ctx.fill()
      // Midtone gamma line + handle
      ctx.fillStyle = '#f5c542'
      ctx.fillRect(mx - 0.75, 0, 1.5, cssH)
      ctx.beginPath()
      ctx.moveTo(mx, cssH - 8)
      ctx.lineTo(mx - 4, cssH)
      ctx.lineTo(mx + 4, cssH)
      ctx.closePath()
      ctx.fill()
      // White point line + handle
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(wx - 0.75, 0, 1.5, cssH)
      ctx.beginPath()
      ctx.moveTo(wx, cssH - 8)
      ctx.lineTo(wx - 4.5, cssH)
      ctx.lineTo(wx + 4.5, cssH)
      ctx.closePath()
      ctx.fill()
    }
    return
  }

  if (!scopes) return
  const { cols, rows } = scopes

  if (scopeMode === 'waveform') {
    const cw = cssW / cols
    const ch = cssH / rows
    for (let ry = 0; ry < rows; ry++) {
      const py = cssH - (ry + 1) * ch
      const rowOff = ry * cols
      for (let cx = 0; cx < cols; cx++) {
        const val = scopes.waveformLuma[rowOff + cx]
        if (val === 0) continue
        const a = Math.min(1, val / 255)
        ctx.fillStyle = `rgba(116, 232, 168, ${(0.18 + a * 0.82).toFixed(2)})`
        ctx.fillRect(cx * cw, py, Math.ceil(cw), Math.ceil(ch))
      }
    }
    return
  }

  // RGB Parade: 3 side-by-side channel columns
  const gap = 4
  const panelW = (cssW - gap * 2) / 3
  const panels: Array<{ grid: Uint8Array; color: [number, number, number]; offsetX: number }> = [
    { grid: scopes.paradeR, color: [255, 86, 76], offsetX: 0 },
    { grid: scopes.paradeG, color: [98, 224, 136], offsetX: panelW + gap },
    { grid: scopes.paradeB, color: [86, 168, 255], offsetX: (panelW + gap) * 2 }
  ]
  const cw = panelW / cols
  const ch = cssH / rows
  for (const p of panels) {
    const [cr, cg, cb] = p.color
    for (let ry = 0; ry < rows; ry++) {
      const py = cssH - (ry + 1) * ch
      const rowOff = ry * cols
      for (let cx = 0; cx < cols; cx++) {
        const val = p.grid[rowOff + cx]
        if (val === 0) continue
        const a = Math.min(1, val / 255)
        ctx.fillStyle = `rgba(${cr},${cg},${cb},${(0.18 + a * 0.82).toFixed(2)})`
        ctx.fillRect(p.offsetX + cx * cw, py, Math.max(1, Math.ceil(cw)), Math.max(1, Math.ceil(ch)))
      }
    }
  }
}

export const VideoScopesPanel: React.FC<VideoScopesPanelProps> = React.memo(({
  scopeMode,
  levelsOn,
  levelsBlack,
  levelsMidtones = 1.0,
  levelsWhite,
  onDragLevels,
  onCommitLevels
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const yRef = useRef<HTMLSpanElement>(null)
  const blkRef = useRef<HTMLSpanElement>(null)
  const whtRef = useRef<HTMLSpanElement>(null)
  const castRef = useRef<HTMLSpanElement>(null)
  const statsRowRef = useRef<HTMLDivElement>(null)

  const propsRef = useRef({ scopeMode, levelsOn, levelsBlack, levelsMidtones, levelsWhite, onDragLevels, onCommitLevels })
  propsRef.current = { scopeMode, levelsOn, levelsBlack, levelsMidtones, levelsWhite, onDragLevels, onCommitLevels }

  const paintAll = (scopes: VideoScopesData | null): void => {
    const canvas = canvasRef.current
    const p = propsRef.current
    if (canvas) {
      drawScopeCanvas(canvas, scopes, p.scopeMode, p.levelsOn, p.levelsBlack, p.levelsMidtones, p.levelsWhite)
    }
    if (statsRowRef.current) {
      statsRowRef.current.style.display = scopes ? 'flex' : 'none'
    }
    if (scopes) {
      if (yRef.current) yRef.current.textContent = `Y ${Math.round(scopes.stats.meanLuma * 100)}%`
      if (blkRef.current) blkRef.current.textContent = `Blk ${scopes.stats.clippedBlackPct.toFixed(1)}%`
      if (whtRef.current) whtRef.current.textContent = `Wht ${scopes.stats.clippedWhitePct.toFixed(1)}%`
      if (castRef.current) {
        castRef.current.textContent = scopes.stats.colorCast
        castRef.current.style.color = scopes.stats.colorCast === 'Neutral' ? 'var(--text-dim)' : 'var(--snap)'
      }
    }
  }

  useEffect(() => {
    const off = videoScopeBus.subscribe((scopes) => {
      paintAll(scopes)
    })
    paintAll(videoScopeBus.getLatest())
    return off
  }, [])

  useEffect(() => {
    paintAll(videoScopeBus.getLatest())
  }, [scopeMode, levelsOn, levelsBlack, levelsMidtones, levelsWhite])

  const handleScopePointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const p = propsRef.current
    if (p.scopeMode !== 'histogram' || !p.onDragLevels) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (rect.width < 16) return
    const localX = Math.max(0, Math.min(rect.width, e.clientX - rect.left))
    const bx = (p.levelsBlack / 255) * rect.width
    const wx = (p.levelsWhite / 255) * rect.width
    const mx = bx + (wx - bx) * midtonesGammaToFrac(p.levelsMidtones)
    const dists: Array<{ id: 'black' | 'midtones' | 'white'; d: number }> = [
      { id: 'black' as const, d: Math.abs(localX - bx) },
      { id: 'midtones' as const, d: Math.abs(localX - mx) },
      { id: 'white' as const, d: Math.abs(localX - wx) }
    ].sort((a, b) => a.d - b.d)
    const handle = dists[0].id
    e.preventDefault()

    const applyAt = (clientX: number): void => {
      const cur = propsRef.current
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
      if (handle === 'black') {
        const nextB = Math.max(0, Math.min(cur.levelsWhite - 5, Math.round(nx * 255)))
        cur.onDragLevels?.({ black: nextB })
      } else if (handle === 'white') {
        const nextW = Math.max(cur.levelsBlack + 5, Math.min(255, Math.round(nx * 255)))
        cur.onDragLevels?.({ white: nextW })
      } else {
        const lo = cur.levelsBlack / 255
        const hi = Math.max(lo + 0.02, cur.levelsWhite / 255)
        const frac = (nx - lo) / (hi - lo)
        cur.onDragLevels?.({ midtones: fracToMidtonesGamma(frac) })
      }
    }
    applyAt(e.clientX)
    const onMove = (ev: PointerEvent): void => applyAt(ev.clientX)
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      propsRef.current.onCommitLevels?.()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  return (
    <>
      <div
        className="scope-canvas-box"
        style={{ cursor: scopeMode === 'histogram' && onDragLevels ? 'ew-resize' : 'default' }}
        onPointerDown={handleScopePointerDown}
        title={
          scopeMode === 'histogram' && onDragLevels
            ? 'Drag Black / Midtone / White lines directly on Histogram'
            : 'Live GPU Video Scopes (Histogram / Luma Waveform / RGB Parade)'
        }
      >
        <canvas ref={canvasRef} className="scope-canvas" />
      </div>
      <div ref={statsRowRef} className="scope-stats-bar mono" style={{ display: 'none' }}>
        <span ref={yRef}>Y 0%</span>
        <span ref={blkRef}>Blk 0.0%</span>
        <span ref={whtRef}>Wht 0.0%</span>
        <span ref={castRef}>Neutral</span>
      </div>
    </>
  )
})

VideoScopesPanel.displayName = 'VideoScopesPanel'
