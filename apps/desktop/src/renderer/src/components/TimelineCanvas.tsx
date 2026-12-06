import React, { useEffect, useRef, useState } from 'react'
import type { Clip, Project } from '../types/project'

interface TimelineCanvasProps {
  project: Project
  waveforms: Record<string, ArrayLike<number>>
  selectedClipId: string | null
  tool: 'select' | 'blade'
  stripMode: boolean
  snapOn: boolean
  stickyOn: boolean
  themeKey: string
  playheadRef: React.MutableRefObject<number>
  onSeek: (timeSec: number, scrubAudio?: boolean) => void
  onSelectClip: (clipId: string | null) => void
  onSplitAt: (timeSec: number, clipId?: string) => void
  onMoveOrTrimClip: (clipId: string, nextStart: number, nextDuration: number, nextSourceStart: number, nextTrackID: string, stickyDelta?: number) => void
  onCommitEdit: () => void
  onClipContextMenu?: (clip: Clip, clientX: number, clientY: number) => void
}

const RULER_H = 26
const ROW_H = 56
const EDGE_HIT_PX = 7
const SNAP_PX = 8

type DragMode =
  | { kind: 'scrub' }
  | { kind: 'move'; clipId: string; origStart: number; origTrackID: string; startX: number; origDuration: number }
  | { kind: 'trim-left'; clipId: string; origStart: number; origDuration: number; origSourceStart: number; speed: number; startX: number }
  | { kind: 'trim-right'; clipId: string; origStart: number; origDuration: number; startX: number }

export const TimelineCanvas: React.FC<TimelineCanvasProps> = ({
  project,
  waveforms,
  selectedClipId,
  tool,
  stripMode,
  snapOn,
  stickyOn,
  themeKey,
  playheadRef,
  onSeek,
  onSelectClip,
  onSplitAt,
  onMoveOrTrimClip,
  onCommitEdit,
  onClipContextMenu
}) => {
  const wrapRef = useRef<HTMLDivElement>(null)
  const staticCanvasRef = useRef<HTMLCanvasElement>(null)
  const dynamicCanvasRef = useRef<HTMLCanvasElement>(null)

  const [pps, setPps] = useState(72)
  const [scrollX, setScrollX] = useState(0)
  const skimXRef = useRef<number | null>(null)
  const snapLineXRef = useRef<number | null>(null)
  const dragRef = useRef<DragMode | null>(null)
  const [cursorStyle, setCursorStyle] = useState<string>('default')

  // Visual row order: V2 (top video), V1, A1, A2 (matching Editroom).
  const orderedTracks = [
    ...[...project.videoTracks].reverse(),
    ...project.audioTracks
  ]

  const trackIndexById = new Map<string, number>()
  orderedTracks.forEach((t, idx) => trackIndexById.set(t.id, idx))

  const timeToX = (t: number): number => t * pps - scrollX
  const xToTime = (x: number): number => Math.max(0, (x + scrollX) / pps)

  const snapTime = (rawTime: number, excludeClipId?: string): number => {
    if (!snapOn) {
      snapLineXRef.current = null
      return Math.max(0, rawTime)
    }
    const candidates: number[] = [0, playheadRef.current]
    for (const m of project.markers ?? []) candidates.push(m.time)
    for (const c of project.clips) {
      if (c.id === excludeClipId) continue
      candidates.push(c.start, c.start + c.duration)
    }
    const rawX = timeToX(rawTime)
    let bestT = rawTime
    let bestDist = SNAP_PX + 1
    let hitX: number | null = null
    for (const cand of candidates) {
      const cx = timeToX(cand)
      const d = Math.abs(cx - rawX)
      if (d < bestDist) {
        bestDist = d
        bestT = cand
        hitX = cx
      }
    }
    snapLineXRef.current = hitX
    return Math.max(0, bestT)
  }

  const hitTestClip = (x: number, y: number, allowLocked = false): { clip: Clip; edge: 'left' | 'right' | 'body' } | null => {
    const rowIdx = Math.floor((y - RULER_H) / ROW_H)
    if (rowIdx < 0 || rowIdx >= orderedTracks.length) return null
    const track = orderedTracks[rowIdx]
    if (track.locked && !allowLocked) return null

    for (const c of project.clips) {
      if (c.trackID !== track.id) continue
      const cx0 = timeToX(c.start)
      const cx1 = timeToX(c.start + c.duration)
      if (x >= cx0 - 2 && x <= cx1 + 2) {
        if (x - cx0 <= EDGE_HIT_PX) return { clip: c, edge: 'left' }
        if (cx1 - x <= EDGE_HIT_PX) return { clip: c, edge: 'right' }
        return { clip: c, edge: 'body' }
      }
    }
    return null
  }

  // Static layer redraw: clips, waveforms, transitions, markers, in/out range.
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
      for (let i = 0; i < orderedTracks.length; i++) {
        const y = RULER_H + i * ROW_H
        ctx.fillStyle = i % 2 === 0 ? lane : bg
        ctx.fillRect(0, y, w, ROW_H)
        if (orderedTracks[i].locked) {
          ctx.fillStyle = 'rgba(255, 74, 28, 0.05)'
          ctx.fillRect(0, y, w, ROW_H)
        }
        ctx.strokeStyle = stroke
        ctx.beginPath()
        ctx.moveTo(0, y + ROW_H - 0.5)
        ctx.lineTo(w, y + ROW_H - 0.5)
        ctx.stroke()
      }

      // Ruler ticks (adaptive stride based on pps)
      const stepSec = pps >= 120 ? 0.5 : pps >= 45 ? 1 : pps >= 20 ? 2 : 5
      const firstTick = Math.floor(xToTime(0) / stepSec) * stepSec
      const endTime = xToTime(w) + stepSec
      ctx.fillStyle = textFaint
      ctx.font = '10px "Cascadia Mono", Consolas, monospace'
      for (let s = firstTick; s <= endTime; s += stepSec) {
        const x = Math.round(timeToX(s)) + 0.5
        if (x < -20 || x > w + 20) continue
        ctx.strokeStyle = stroke
        ctx.beginPath()
        ctx.moveTo(x, RULER_H - 8)
        ctx.lineTo(x, RULER_H)
        ctx.stroke()
        const mins = Math.floor(s / 60)
        const secs = Math.floor(s % 60)
        ctx.fillText(`${mins}:${String(secs).padStart(2, '0')}`, x + 4, 14)
      }
      ctx.strokeStyle = stroke
      ctx.beginPath()
      ctx.moveTo(0, RULER_H - 0.5)
      ctx.lineTo(w, RULER_H - 0.5)
      ctx.stroke()

      const assetMap = new Map(project.assets.map((a) => [a.id, a]))

      // Clips (viewport-culled)
      for (const c of project.clips) {
        const row = trackIndexById.get(c.trackID)
        if (row === undefined) continue
        const x = timeToX(c.start)
        const cw = Math.max(8, c.duration * pps)
        if (x + cw < -4 || x > w + 4) continue
        const y = RULER_H + row * ROW_H + 5
        const ch = ROW_H - 10
        const asset = c.assetID ? assetMap.get(c.assetID) : undefined
        const label = c.kind === 'text' ? `Text: ${c.text.string}` : c.kind === 'solid' ? 'Solid' : asset?.name ?? 'Clip'

        ctx.save()
        ctx.beginPath()
        ctx.roundRect(x, y, cw, ch, 6)
        ctx.clip()

        if (!stripMode) {
          ctx.fillStyle =
            c.kind === 'video' || c.kind === 'image'
              ? '#3A5A80'
              : c.kind === 'audio'
                ? '#2F6A47'
                : c.kind === 'text'
                  ? '#664675'
                  : '#7A6428'
        } else if (c.kind === 'solid') {
          ctx.fillStyle = `rgb(${Math.round(c.color.r * 255)}, ${Math.round(c.color.g * 255)}, ${Math.round(c.color.b * 255)})`
        } else {
          ctx.fillStyle = c.kind === 'video' || c.kind === 'image' ? clipVideo : c.kind === 'audio' ? clipAudio : clipText
        }
        ctx.fillRect(x, y, cw, ch)

        // Real waveform rendering for audio clips (or video clips with audio).
        const wf = c.assetID ? waveforms[c.assetID] : undefined
        if (c.kind === 'audio' && wf && wf.length > 0) {
          ctx.fillStyle = stripMode ? 'rgba(242,242,240,0.45)' : 'rgba(215,255,225,0.52)'
          ctx.beginPath()
          ctx.moveTo(x, y + ch)
          const wfRate = 50
          for (let px = 0; px <= cw; px += 2) {
            const srcT = c.sourceStart + (px / pps) * c.speed
            const idx = Math.min(wf.length - 1, Math.max(0, Math.floor(srcT * wfRate)))
            const v = Math.min(1, wf[idx] * 2.2)
            ctx.lineTo(x + px, y + ch - Math.max(1, v * (ch - 6)))
          }
          ctx.lineTo(x + cw, y + ch)
          ctx.closePath()
          ctx.fill()
        }

        // Transition hatch badge on incoming transition
        if (c.transitionIn && c.transitionIn.duration > 0) {
          const tw = Math.min(cw * 0.5, (c.transitionIn.duration * 0.5) * pps)
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
          ctx.fillRect(x, y, tw, ch)
        }

        // Fade-in / fade-out visual shading
        if (c.fadeIn > 0.02) {
          const fw = Math.min(cw, c.fadeIn * pps)
          ctx.fillStyle = 'rgba(0,0,0,0.45)'
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x + fw, y)
          ctx.lineTo(x, y + ch)
          ctx.closePath()
          ctx.fill()
        }
        if (c.fadeOut > 0.02) {
          const fw = Math.min(cw, c.fadeOut * pps)
          ctx.fillStyle = 'rgba(0,0,0,0.45)'
          ctx.beginPath()
          ctx.moveTo(x + cw, y)
          ctx.lineTo(x + cw - fw, y)
          ctx.lineTo(x + cw, y + ch)
          ctx.closePath()
          ctx.fill()
        }

        ctx.fillStyle = '#F2F2F0'
        ctx.font = '500 11px "Segoe UI", sans-serif'
        ctx.fillText(label, x + 7, y + 14)

        // Status badges: reversed / freeze / muted / speed
        const badges: string[] = []
        if (c.reversed) badges.push('REV')
        if (c.freeze) badges.push('FRZ')
        if (c.gainDB <= -59.5 && (c.kind === 'audio' || c.kind === 'video')) badges.push('MUTE')
        if (Math.abs(c.speed - 1) > 0.02) badges.push(`${c.speed.toFixed(1)}×`)
        if (badges.length > 0 && cw > 38) {
          ctx.font = '600 9px "Cascadia Mono", Consolas, monospace'
          let bx = x + 7
          for (const b of badges) {
            const bw = ctx.measureText(b).width + 8
            if (bx + bw > x + cw - 4) break
            ctx.fillStyle = b === 'MUTE' ? 'rgba(240,80,60,0.75)' : 'rgba(0,0,0,0.58)'
            ctx.fillRect(bx, y + ch - 16, bw, 12)
            ctx.fillStyle = '#F2F2F0'
            ctx.fillText(b, bx + 4, y + ch - 7)
            bx += bw + 4
          }
        }
        ctx.restore()

        const isSel = c.id === selectedClipId
        ctx.strokeStyle = isSel ? '#FFFFFF' : clipStroke
        ctx.lineWidth = isSel ? 1.6 : 1
        ctx.beginPath()
        ctx.roundRect(x + 0.5, y + 0.5, cw - 1, ch - 1, 6)
        ctx.stroke()
      }

      // In / Out range mask
      if (project.inPoint !== undefined || project.outPoint !== undefined) {
        ctx.fillStyle = 'rgba(0,0,0,0.34)'
        if (project.inPoint !== undefined) {
          const ix = Math.max(0, timeToX(project.inPoint))
          ctx.fillRect(0, RULER_H, ix, h - RULER_H)
          ctx.fillStyle = '#FFFFFF'
          ctx.fillRect(ix, 2, 2, RULER_H - 2)
        }
        if (project.outPoint !== undefined) {
          const ox = timeToX(project.outPoint)
          ctx.fillStyle = 'rgba(0,0,0,0.34)'
          ctx.fillRect(ox, RULER_H, Math.max(0, w - ox), h - RULER_H)
          ctx.fillStyle = '#FFFFFF'
          ctx.fillRect(ox - 2, 2, 2, RULER_H - 2)
        }
      }

      // Markers
      const tintColors: Record<string, string> = {
        white: '#EDEDEA',
        yellow: '#F2B33D',
        green: '#6CC08B',
        blue: '#5B9BF0',
        purple: '#B07CF0',
        red: '#F0503C'
      }
      for (const m of project.markers ?? []) {
        const mx = Math.round(timeToX(m.time)) + 0.5
        if (mx < -20 || mx > w + 20) continue
        const col = tintColors[m.tint] || '#F2B33D'
        ctx.strokeStyle = col + '73'
        ctx.beginPath()
        ctx.moveTo(mx, RULER_H)
        ctx.lineTo(mx, h)
        ctx.stroke()
        ctx.fillStyle = col
        ctx.fillRect(mx - 4, 4, 8, 10)
        ctx.fillStyle = textDim
        ctx.font = '10px "Cascadia Mono", Consolas, monospace'
        ctx.fillText(m.name, mx + 7, 13)
      }
    }

    drawStatic()
    const obs = new ResizeObserver(drawStatic)
    if (wrapRef.current) obs.observe(wrapRef.current)
    return () => obs.disconnect()
  }, [project, waveforms, selectedClipId, stripMode, themeKey, pps, scrollX])

  // Dynamic 60Hz overlay: playhead, skim line, blade cut line, and snap indicator.
  useEffect(() => {
    let raf = 0
    const renderDynamic = (): void => {
      const wrap = wrapRef.current
      const canvas = dynamicCanvasRef.current
      if (wrap && canvas) {
        const dpr = window.devicePixelRatio || 1
        const w = wrap.clientWidth
        const h = wrap.clientHeight
        const tw = Math.max(1, Math.floor(w * dpr))
        const th = Math.max(1, Math.floor(h * dpr))
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw
          canvas.height = th
        }
        const ctx = canvas.getContext('2d')
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          ctx.clearRect(0, 0, w, h)
          const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()

          // Snap indicator line (white with end dots)
          if (snapLineXRef.current !== null) {
            const sx = Math.round(snapLineXRef.current) + 0.5
            ctx.strokeStyle = 'rgba(255,255,255,0.88)'
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(sx, RULER_H)
            ctx.lineTo(sx, h)
            ctx.stroke()
            ctx.fillStyle = '#FFFFFF'
            ctx.beginPath()
            ctx.arc(sx, RULER_H + 3, 3, 0, Math.PI * 2)
            ctx.arc(sx, h - 4, 3, 0, Math.PI * 2)
            ctx.fill()
          }

          // Skim / Blade vertical line
          if (skimXRef.current !== null) {
            const sx = Math.round(skimXRef.current) + 0.5
            ctx.strokeStyle = tool === 'blade' ? '#FFFFFF' : 'rgba(255,255,255,0.45)'
            ctx.lineWidth = tool === 'blade' ? 1.5 : 1
            ctx.beginPath()
            ctx.moveTo(sx, RULER_H)
            ctx.lineTo(sx, h)
            ctx.stroke()
          }

          // Playhead flag + 1.25px line
          const px = Math.round(timeToX(playheadRef.current)) + 0.5
          if (px >= -12 && px <= w + 12) {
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
      }
      raf = requestAnimationFrame(renderDynamic)
    }
    raf = requestAnimationFrame(renderDynamic)
    return () => cancelAnimationFrame(raf)
  }, [playheadRef, pps, scrollX, tool])

  const handleMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top

    if (y <= RULER_H) {
      dragRef.current = { kind: 'scrub' }
      onSeek(snapTime(xToTime(x)), true)
      return
    }

    const hit = hitTestClip(x, y)
    if (tool === 'blade') {
      const cutTime = snapTime(xToTime(x))
      onSplitAt(cutTime, hit?.clip.id)
      return
    }

    if (!hit) {
      onSelectClip(null)
      dragRef.current = { kind: 'scrub' }
      onSeek(xToTime(x), true)
      return
    }

    onSelectClip(hit.clip.id)
    if (hit.edge === 'left') {
      dragRef.current = {
        kind: 'trim-left',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        origSourceStart: hit.clip.sourceStart,
        speed: hit.clip.speed,
        startX: e.clientX
      }
    } else if (hit.edge === 'right') {
      dragRef.current = {
        kind: 'trim-right',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        startX: e.clientX
      }
    } else {
      dragRef.current = {
        kind: 'move',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origTrackID: hit.clip.trackID,
        origDuration: hit.clip.duration,
        startX: e.clientX
      }
    }
  }

  const handleMouseMove = (e: React.MouseEvent): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    skimXRef.current = x

    const d = dragRef.current
    if (!d) {
      if (tool === 'blade') {
        setCursorStyle('crosshair')
        snapTime(xToTime(x))
      } else {
        snapLineXRef.current = null
        const hit = y > RULER_H ? hitTestClip(x, y) : null
        setCursorStyle(hit && hit.edge !== 'body' ? 'ew-resize' : hit ? 'grab' : 'default')
      }
      return
    }

    if (d.kind === 'scrub') {
      onSeek(snapTime(xToTime(x)), true)
      return
    }

    const dt = (e.clientX - d.startX) / pps
    if (d.kind === 'move') {
      const targetStart = snapTime(Math.max(0, d.origStart + dt), d.clipId)
      const rowIdx = Math.floor((y - RULER_H) / ROW_H)
      let targetTrackID = d.origTrackID
      if (rowIdx >= 0 && rowIdx < orderedTracks.length) {
        const candTrack = orderedTracks[rowIdx]
        const clip = project.clips.find((c) => c.id === d.clipId)
        const needKind = clip?.kind === 'audio' ? 'audio' : 'video'
        if (candTrack.kind === needKind && !candTrack.locked) targetTrackID = candTrack.id
      }
      onMoveOrTrimClip(d.clipId, targetStart, d.origDuration, -1, targetTrackID)
    } else if (d.kind === 'trim-left') {
      const minDur = 0.1
      const maxStart = d.origStart + d.origDuration - minDur
      const rawStart = Math.max(0, Math.min(maxStart, d.origStart + dt))
      const snappedStart = Math.min(maxStart, snapTime(rawStart, d.clipId))
      const delta = snappedStart - d.origStart
      const nextSource = Math.max(0, d.origSourceStart + delta * d.speed)
      onMoveOrTrimClip(d.clipId, snappedStart, d.origDuration - delta, nextSource, '')
    } else if (d.kind === 'trim-right') {
      const minDur = 0.1
      const rawEnd = Math.max(d.origStart + minDur, d.origStart + d.origDuration + dt)
      const snappedEnd = Math.max(d.origStart + minDur, snapTime(rawEnd, d.clipId))
      const nextDur = snappedEnd - d.origStart
      const stickyDelta = stickyOn ? nextDur - d.origDuration : undefined
      onMoveOrTrimClip(d.clipId, d.origStart, nextDur, -1, '', stickyDelta)
    }
  }

  const endDrag = (): void => {
    if (dragRef.current && dragRef.current.kind !== 'scrub') {
      onCommitEdit()
    }
    dragRef.current = null
    snapLineXRef.current = null
  }

  const handleWheel = (e: React.WheelEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) {
      e.preventDefault()
      const factor = Math.exp(-e.deltaY * 0.0025)
      setPps((prev) => Math.max(12, Math.min(600, prev * factor)))
    } else {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      setScrollX((prev) => Math.max(0, prev + delta * 0.6))
    }
  }

  const handleContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    if (!onClipContextMenu) return
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    if (y <= RULER_H) return
    const hit = hitTestClip(x, y, true)
    if (!hit) return
    onSelectClip(hit.clip.id)
    onClipContextMenu(hit.clip, e.clientX, e.clientY)
  }

  const contentMinHeight = RULER_H + orderedTracks.length * ROW_H

  return (
    <div
      ref={wrapRef}
      className="timeline-canvas-wrap"
      style={{ cursor: cursorStyle, minHeight: contentMinHeight }}
      onMouseDown={handleMouseDown}
      onContextMenu={handleContextMenu}
      onMouseMove={handleMouseMove}
      onMouseUp={endDrag}
      onMouseLeave={() => {
        skimXRef.current = null
        endDrag()
      }}
      onWheel={handleWheel}
    >
      <canvas ref={staticCanvasRef} />
      <canvas ref={dynamicCanvasRef} style={{ pointerEvents: 'none' }} />
    </div>
  )
}
