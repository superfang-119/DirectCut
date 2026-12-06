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
  levelsWhite: number
}

function drawScopeCanvas(
  canvas: HTMLCanvasElement,
  scopes: VideoScopesData | null,
  scopeMode: ScopeMode,
  levelsOn: boolean,
  levelsBlack: number,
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
      ctx.fillStyle = '#ff6b4a'
      ctx.fillRect((levelsBlack / 255) * cssW, 0, 1.5, cssH)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect((levelsWhite / 255) * cssW, 0, 1.5, cssH)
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
  levelsWhite
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const yRef = useRef<HTMLSpanElement>(null)
  const blkRef = useRef<HTMLSpanElement>(null)
  const whtRef = useRef<HTMLSpanElement>(null)
  const castRef = useRef<HTMLSpanElement>(null)
  const statsRowRef = useRef<HTMLDivElement>(null)

  const propsRef = useRef({ scopeMode, levelsOn, levelsBlack, levelsWhite })
  propsRef.current = { scopeMode, levelsOn, levelsBlack, levelsWhite }

  const paintAll = (scopes: VideoScopesData | null): void => {
    const canvas = canvasRef.current
    const p = propsRef.current
    if (canvas) {
      drawScopeCanvas(canvas, scopes, p.scopeMode, p.levelsOn, p.levelsBlack, p.levelsWhite)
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
  }, [scopeMode, levelsOn, levelsBlack, levelsWhite])

  return (
    <>
      <div className="scope-canvas-box" title="Live GPU Video Scopes (Histogram / Luma Waveform / RGB Parade)">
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
