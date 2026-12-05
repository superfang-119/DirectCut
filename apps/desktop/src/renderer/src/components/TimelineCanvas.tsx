import React, { useEffect, useRef } from 'react'

export interface DemoClip {
  id: string
  trackIndex: number // 0=V2, 1=V1, 2=A1, 3=A2
  kind: 'video' | 'audio' | 'text'
  name: string
  start: number
  duration: number
  gradeTag?: string
  accentTint: string
}

interface TimelineCanvasProps {
  clips: DemoClip[]
  stripMode: boolean
  themeKey: string
  playheadRef: React.MutableRefObject<number>
  onSeek: (timeSec: number) => void
}

const RULER_H = 26
const ROW_H = 56
const PPS = 64

export const TimelineCanvas: React.FC<TimelineCanvasProps> = ({
  clips,
  stripMode,
  themeKey,
  playheadRef,
  onSeek
}) => {
  const wrapRef = useRef<HTMLDivElement>(null)
  const staticCanvasRef = useRef<HTMLCanvasElement>(null)
  const dynamicCanvasRef = useRef<HTMLCanvasElement>(null)
  const skimXRef = useRef<number | null>(null)
  const draggingRef = useRef(false)

  // Static layer redraw: only runs on resize, clip edit, theme change, or strip mode toggle.
  useEffect(() => {
    const drawStatic = (): void => {
      const wrap = wrapRef.current
      const canvas = staticCanvasRef.current
      if (!wrap || !canvas) return
      const dpr = window.devicePixelRatio || 1
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      canvas.width = Math.max(1, Math.floor(w * dpr))
      canvas.height = Math.max(1, Math.floor(h * dpr))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const cs = getComputedStyle(document.documentElement)
      const bg = cs.getPropertyValue('--bg').trim()
      const lane = cs.getPropertyValue('--lane').trim()
      const stroke = cs.getPropertyValue('--stroke').trim()
      const textDim = cs.getPropertyValue('--text-dim').trim()
      const textFaint = cs.getPropertyValue('--text-faint').trim()
      const clipVideo = cs.getPropertyValue('--clip-video').trim()
      const clipAudio = cs.getPropertyValue('--clip-audio').trim()
      const clipText = cs.getPropertyValue('--clip-text').trim()
      const clipStroke = cs.getPropertyValue('--clip-stroke').trim()

      ctx.fillStyle = bg
      ctx.fillRect(0, 0, w, h)

      // Track lanes
      for (let i = 0; i < 4; i++) {
        const y = RULER_H + i * ROW_H
        ctx.fillStyle = i % 2 === 0 ? lane : bg
        ctx.fillRect(0, y, w, ROW_H)
        ctx.strokeStyle = stroke
        ctx.beginPath()
        ctx.moveTo(0, y + ROW_H - 0.5)
        ctx.lineTo(w, y + ROW_H - 0.5)
        ctx.stroke()
      }

      // Ruler ticks
      ctx.fillStyle = textFaint
      ctx.font = '10px "Cascadia Mono", Consolas, monospace'
      const maxSec = Math.ceil(w / PPS) + 1
      for (let s = 0; s <= maxSec; s++) {
        const x = Math.round(s * PPS) + 0.5
        ctx.strokeStyle = stroke
        ctx.beginPath()
        ctx.moveTo(x, RULER_H - 8)
        ctx.lineTo(x, RULER_H)
        ctx.stroke()
        ctx.fillText(`0:${String(s).padStart(2, '0')}`, x + 4, 14)
      }
      ctx.strokeStyle = stroke
      ctx.beginPath()
      ctx.moveTo(0, RULER_H - 0.5)
      ctx.lineTo(w, RULER_H - 0.5)
      ctx.stroke()

      // Clips (viewport-culled)
      for (const c of clips) {
        const x = c.start * PPS
        const cw = Math.max(12, c.duration * PPS)
        if (x + cw < -4 || x > w + 4) continue
        const y = RULER_H + c.trackIndex * ROW_H + 5
        const ch = ROW_H - 10

        ctx.save()
        ctx.beginPath()
        ctx.roundRect(x, y, cw, ch, 6)
        ctx.clip()

        if (!stripMode) {
          ctx.fillStyle =
            c.kind === 'video' ? '#3A5A80' : c.kind === 'audio' ? '#2F6A47' : '#664675'
        } else {
          ctx.fillStyle =
            c.kind === 'video' ? clipVideo : c.kind === 'audio' ? clipAudio : clipText
        }
        ctx.fillRect(x, y, cw, ch)

        if (stripMode && c.kind === 'video') {
          const tileW = 54
          for (let tx = x; tx < x + cw; tx += tileW + 1) {
            const grad = ctx.createLinearGradient(tx, y, tx + tileW, y + ch)
            grad.addColorStop(0, c.accentTint)
            grad.addColorStop(1, '#121212')
            ctx.fillStyle = grad
            ctx.fillRect(tx, y + 16, tileW, ch - 16)
          }
        }

        if (c.kind === 'audio') {
          ctx.fillStyle = stripMode ? 'rgba(242,242,240,0.42)' : 'rgba(210,255,220,0.45)'
          ctx.beginPath()
          ctx.moveTo(x, y + ch)
          for (let px = 0; px <= cw; px += 2) {
            const amp = 0.25 + 0.55 * Math.abs(Math.sin((px + x) * 0.065) * Math.cos(px * 0.021))
            ctx.lineTo(x + px, y + ch - amp * (ch - 8))
          }
          ctx.lineTo(x + cw, y + ch)
          ctx.closePath()
          ctx.fill()
        }

        ctx.fillStyle = '#F2F2F0'
        ctx.font = '500 11px "Segoe UI", sans-serif'
        ctx.fillText(c.name + (c.gradeTag ? `  ● ${c.gradeTag}` : ''), x + 7, y + 13)
        ctx.restore()

        ctx.strokeStyle = clipStroke
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.roundRect(x + 0.5, y + 0.5, cw - 1, ch - 1, 6)
        ctx.stroke()
      }

      // Marker at t=4.0s
      const mx = Math.round(4 * PPS) + 0.5
      ctx.strokeStyle = 'rgba(108, 192, 139, 0.45)'
      ctx.beginPath()
      ctx.moveTo(mx, RULER_H)
      ctx.lineTo(mx, h)
      ctx.stroke()
      ctx.fillStyle = '#6CC08B'
      ctx.fillRect(mx - 4, 4, 8, 10)
      ctx.fillStyle = textDim
      ctx.fillText('Beat drop', mx + 8, 13)
    }

    drawStatic()
    const obs = new ResizeObserver(drawStatic)
    if (wrapRef.current) obs.observe(wrapRef.current)
    return () => obs.disconnect()
  }, [clips, stripMode, themeKey])

  // Dynamic layer (60Hz playhead & skim line, zero React re-renders, zero static layer redraw).
  useEffect(() => {
    let raf = 0
    const renderDynamic = (): void => {
      const wrap = wrapRef.current
      const canvas = dynamicCanvasRef.current
      if (wrap && canvas) {
        const dpr = window.devicePixelRatio || 1
        const w = wrap.clientWidth
        const h = wrap.clientHeight
        const targetW = Math.max(1, Math.floor(w * dpr))
        const targetH = Math.max(1, Math.floor(h * dpr))
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW
          canvas.height = targetH
        }
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)

          const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()

          // Skim line
          if (skimXRef.current !== null) {
            const sx = Math.round(skimXRef.current) + 0.5
            ctx.strokeStyle = 'rgba(255,255,255,0.45)'
            ctx.beginPath()
            ctx.moveTo(sx, RULER_H)
            ctx.lineTo(sx, h)
            ctx.stroke()
          }

          // Playhead flag + 1px line
          const px = Math.round(playheadRef.current * PPS) + 0.5
          ctx.fillStyle = accent
          ctx.beginPath()
          ctx.moveTo(px - 6, 4)
          ctx.lineTo(px + 6, 4)
          ctx.lineTo(px + 6, 14)
          ctx.lineTo(px, 21)
          ctx.lineTo(px - 6, 14)
          ctx.closePath()
          ctx.fill()

          ctx.strokeStyle = accent
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.moveTo(px, 21)
          ctx.lineTo(px, h)
          ctx.stroke()
        }
      }
      raf = requestAnimationFrame(renderDynamic)
    }
    raf = requestAnimationFrame(renderDynamic)
    return () => cancelAnimationFrame(raf)
  }, [playheadRef])

  const seekFromClientX = (clientX: number): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = Math.max(0, clientX - rect.left)
    onSeek(x / PPS)
  }

  return (
    <div
      ref={wrapRef}
      className="timeline-canvas-wrap"
      onMouseDown={(e) => {
        draggingRef.current = true
        seekFromClientX(e.clientX)
      }}
      onMouseMove={(e) => {
        const rect = wrapRef.current?.getBoundingClientRect()
        if (rect) skimXRef.current = e.clientX - rect.left
        if (draggingRef.current) seekFromClientX(e.clientX)
      }}
      onMouseUp={() => {
        draggingRef.current = false
      }}
      onMouseLeave={() => {
        skimXRef.current = null
        draggingRef.current = false
      }}
    >
      <canvas ref={staticCanvasRef} />
      <canvas ref={dynamicCanvasRef} style={{ pointerEvents: 'none' }} />
    </div>
  )
}
