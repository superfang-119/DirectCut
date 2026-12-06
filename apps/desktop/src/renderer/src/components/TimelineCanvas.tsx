import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { projectDuration, type Clip, type MediaAsset, type Project } from '../types/project'
import type { MagicMarks, TimelineCanvasHandle, TimelineClipSpec } from '../types/magicAnim'

interface TimelineCanvasProps {
  project: Project
  thumbs: Record<string, string>
  waveforms: Record<string, ArrayLike<number>>
  selectedClipId: string | null
  selectedClipIds: Set<string>
  tool: 'select' | 'blade'
  stripMode: boolean
  snapOn: boolean
  stickyOn: boolean
  isPlaying?: boolean
  themeKey: string
  pps: number
  onPpsChange: (nextPps: number) => void
  fitSignal: number
  draggingAssetRef: React.MutableRefObject<MediaAsset | null>
  playheadRef: React.MutableRefObject<number>
  magicMarks?: MagicMarks | null
  magicMarksRef?: React.MutableRefObject<MagicMarks | null>
  onSeek: (timeSec: number, scrubAudio?: boolean) => void
  onSelectionChange: (ids: Set<string>, primaryId: string | null) => void
  onSplitAt: (timeSec: number, clipId?: string) => void
  onMoveOrTrimClip: (clipId: string, nextStart: number, nextDuration: number, nextSourceStart: number, nextTrackID: string, stickyDelta?: number) => void
  onMoveClips: (moves: Array<{ clipId: string; start: number; trackID: string }>) => void
  onFadeClip: (clipId: string, side: 'in' | 'out', nextFadeSec: number) => void
  onDropAssetAt: (assetId: string, startSec: number, trackId?: string) => void
  onCommitEdit: () => void
  onClipContextMenu?: (clip: Clip, clientX: number, clientY: number) => void
}

const RULER_H = 26
const ROW_H = 56
const EDGE_HIT_PX = 7
const FADE_HIT_PX = 9
const SNAP_PX = 8

type HitEdge = 'fade-in' | 'fade-out' | 'left' | 'right' | 'body'

type DragMode =
  | { kind: 'scrub' }
  | {
      kind: 'marquee'
      startX: number
      startY: number
      curX: number
      curY: number
      active: boolean
      additive: boolean
      baseSelection: Set<string>
    }
  | {
      kind: 'move'
      clipId: string
      origStart: number
      origTrackID: string
      startX: number
      origDuration: number
      moved: boolean
      wasAlreadyMulti: boolean
      group: Array<{ clipId: string; origStart: number; origTrackID: string }>
    }
  | { kind: 'trim-left'; clipId: string; origStart: number; origDuration: number; origSourceStart: number; speed: number; startX: number }
  | { kind: 'trim-right'; clipId: string; origStart: number; origDuration: number; startX: number }
  | { kind: 'fade-in'; clipId: string; origStart: number; origDuration: number; origFadeOut: number; curFade: number }
  | { kind: 'fade-out'; clipId: string; origStart: number; origDuration: number; origFadeIn: number; curFade: number }

interface DropGhost {
  assetName: string
  start: number
  duration: number
  trackRow: number
  trackId: string
}

interface ThemePalette {
  bg: string
  lane: string
  stroke: string
  textDim: string
  textFaint: string
  accent: string
  clipVideo: string
  clipAudio: string
  clipText: string
  clipStroke: string
}

function readThemePalette(): ThemePalette {
  const cs = getComputedStyle(document.documentElement)
  return {
    bg: cs.getPropertyValue('--bg').trim() || '#0a0a0a',
    lane: cs.getPropertyValue('--lane').trim() || '#111111',
    stroke: cs.getPropertyValue('--stroke').trim() || '#2a2a2a',
    textDim: cs.getPropertyValue('--text-dim').trim() || '#9a9a96',
    textFaint: cs.getPropertyValue('--text-faint').trim() || '#666662',
    accent: cs.getPropertyValue('--accent').trim() || '#ff4a1c',
    clipVideo: cs.getPropertyValue('--clip-video').trim() || '#1e3a5f',
    clipAudio: cs.getPropertyValue('--clip-audio').trim() || '#1f4e3d',
    clipText: cs.getPropertyValue('--clip-text').trim() || '#4b3b6b',
    clipStroke: cs.getPropertyValue('--clip-stroke').trim() || '#484846'
  }
}

const TimelineCanvasInner = forwardRef<TimelineCanvasHandle, TimelineCanvasProps>(({
  project,
  thumbs,
  waveforms,
  selectedClipId,
  selectedClipIds,
  tool,
  stripMode,
  snapOn,
  stickyOn,
  isPlaying = false,
  themeKey,
  pps,
  onPpsChange,
  fitSignal,
  draggingAssetRef,
  playheadRef,
  magicMarks,
  magicMarksRef,
  onSeek,
  onSelectionChange,
  onSplitAt,
  onMoveOrTrimClip,
  onMoveClips,
  onFadeClip,
  onDropAssetAt,
  onCommitEdit,
  onClipContextMenu
}, ref) => {
  const wrapRef = useRef<HTMLDivElement>(null)
  const staticCanvasRef = useRef<HTMLCanvasElement>(null)
  const dynamicCanvasRef = useRef<HTMLCanvasElement>(null)

  const [scrollX, setScrollX] = useState(0)
  const scrollXRef = useRef(0)
  scrollXRef.current = scrollX
  const ppsRef = useRef(pps)
  ppsRef.current = pps
  const projectRef = useRef(project)
  projectRef.current = project
  const fitAnimBaseRef = useRef<{ pps: number; scrollX: number } | null>(null)
  const magicMarksPropRef = useRef<MagicMarks | null>(magicMarks ?? null)
  magicMarksPropRef.current = magicMarks ?? null
  const isPlayingRef = useRef<boolean>(isPlaying)
  isPlayingRef.current = isPlaying
  const requestDynamicFrameRef = useRef<() => void>(() => {})
  const themePaletteRef = useRef<ThemePalette | null>(null)
  const paletteKeyRef = useRef<string>('')

  const [imgVersion, setImgVersion] = useState(0)
  const [hoverClipId, setHoverClipId] = useState<string | null>(null)
  const skimXRef = useRef<number | null>(null)
  const snapLineXRef = useRef<number | null>(null)
  const dragRef = useRef<DragMode | null>(null)
  const dropGhostRef = useRef<DropGhost | null>(null)
  const imgCacheRef = useRef<Map<string, { url: string; img: HTMLImageElement }>>(new Map())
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

  // Expose exact screen-coordinate geometry handle for MagicThinkingOverlay & MagicShowOverlay.
  useImperativeHandle(
    ref,
    () => ({
      getClipScreenRect: (clipIdOrSpec: string | TimelineClipSpec, projectOverride?: Project): DOMRect | null => {
        const wrap = wrapRef.current
        if (!wrap) return null
        const wrapRect = wrap.getBoundingClientRect()
        if (wrapRect.width < 4 || wrapRect.height < 4) return null
        const p = projectOverride ?? projectRef.current
        const tracks = [...[...p.videoTracks].reverse(), ...p.audioTracks]
        let spec: TimelineClipSpec | null = null
        if (typeof clipIdOrSpec === 'string') {
          const c = p.clips.find((cl) => cl.id === clipIdOrSpec)
          if (!c) return null
          spec = { trackID: c.trackID, start: c.start, duration: c.duration }
        } else {
          spec = clipIdOrSpec
        }
        let rowIdx = tracks.findIndex((t) => t.id === spec.trackID)
        if (rowIdx < 0) {
          rowIdx = Math.max(0, p.videoTracks.length - 1)
        }
        const curPps = ppsRef.current
        const curScroll = scrollXRef.current
        const localX = spec.start * curPps - curScroll
        const localW = Math.max(10, spec.duration * curPps)
        const localY = RULER_H + rowIdx * ROW_H + 5
        const localH = ROW_H - 10
        const sx = wrapRect.left + localX
        const sy = wrapRect.top + localY
        return new DOMRect(sx, sy, localW, localH)
      },
      getTimeScreenX: (timeSec: number): number | null => {
        const wrap = wrapRef.current
        if (!wrap) return null
        const wrapRect = wrap.getBoundingClientRect()
        return wrapRect.left + (timeSec * ppsRef.current - scrollXRef.current)
      },
      getTimelineBodyRect: (): DOMRect | null => {
        const wrap = wrapRef.current
        if (!wrap) return null
        return wrap.getBoundingClientRect()
      },
      resetFitAnimationBase: (): void => {
        fitAnimBaseRef.current = null
      },
      fitTimelineAnimated: (targetDuration: number, progress: number): void => {
        const wrap = wrapRef.current
        if (!wrap) return
        if (!fitAnimBaseRef.current) {
          fitAnimBaseRef.current = { pps: ppsRef.current, scrollX: scrollXRef.current }
        }
        const w = Math.max(240, wrap.clientWidth - 40)
        const dur = Math.max(1.0, targetDuration)
        const targetPps = Math.max(12, Math.min(320, w / dur))
        const u = Math.max(0, Math.min(1, progress))
        const base = fitAnimBaseRef.current
        const nextPps = base.pps + (targetPps - base.pps) * u
        const nextScroll = base.scrollX * (1 - u)
        onPpsChange(Math.round(nextPps * 10) / 10)
        setScrollX(Math.max(0, nextScroll))
        if (u >= 0.999) {
          fitAnimBaseRef.current = null
        }
      },
      invalidateDynamic: () => {
        requestDynamicFrameRef.current()
      }
    }),
    [onPpsChange]
  )

  // Maintain bounded HTMLImageElement cache for filmstrip thumbnails (prunes removed/replaced assets).
  useEffect(() => {
    const cache = imgCacheRef.current
    const activeIds = new Set(Object.keys(thumbs))
    for (const id of Array.from(cache.keys())) {
      if (!activeIds.has(id)) cache.delete(id)
    }
    for (const [assetId, url] of Object.entries(thumbs)) {
      const existing = cache.get(assetId)
      if (existing && existing.url === url) continue
      const img = new Image()
      img.onload = () => setImgVersion((v) => v + 1)
      img.src = url
      cache.set(assetId, { url, img })
    }
  }, [thumbs])

  // Respond to Zoom-to-Fit (Z hotkey or Fit button) signal.
  useEffect(() => {
    if (fitSignal <= 0) return
    const wrap = wrapRef.current
    if (!wrap) return
    const w = Math.max(240, wrap.clientWidth - 40)
    const dur = Math.max(1.0, projectDuration(project))
    const nextPps = Math.max(12, Math.min(320, w / dur))
    onPpsChange(Math.round(nextPps * 10) / 10)
    setScrollX(0)
  }, [fitSignal])

  const snapTime = (rawTime: number, excludeIds?: Set<string>): number => {
    if (!snapOn) {
      snapLineXRef.current = null
      return Math.max(0, rawTime)
    }
    const candidates: number[] = [0, playheadRef.current]
    for (const m of project.markers ?? []) candidates.push(m.time)
    for (const c of project.clips) {
      if (excludeIds?.has(c.id)) continue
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

  const hitTestClip = (
    x: number,
    y: number,
    allowLocked = false
  ): { clip: Clip; edge: HitEdge } | null => {
    const rowIdx = Math.floor((y - RULER_H) / ROW_H)
    if (rowIdx < 0 || rowIdx >= orderedTracks.length) return null
    const track = orderedTracks[rowIdx]
    if (track.locked && !allowLocked) return null

    const clipTop = RULER_H + rowIdx * ROW_H + 5

    for (const c of project.clips) {
      if (c.trackID !== track.id) continue
      const cx0 = timeToX(c.start)
      const cx1 = timeToX(c.start + c.duration)
      const cw = Math.max(8, cx1 - cx0)
      if (x >= cx0 - 4 && x <= cx1 + 4) {
        // Priority 1: Fade-in / Fade-out top-corner drag handles when hovered or selected
        const showFadeHandle = !track.locked && cw >= 26 && (selectedClipIds.has(c.id) || hoverClipId === c.id)
        if (showFadeHandle) {
          const handleY = clipTop + 6
          const inX = cx0 + Math.min(cw - 8, Math.max(0, c.fadeIn * pps)) + 4
          const outX = cx1 - Math.min(cw - 8, Math.max(0, c.fadeOut * pps)) - 4
          if (Math.hypot(x - inX, y - handleY) <= FADE_HIT_PX) {
            return { clip: c, edge: 'fade-in' }
          }
          if (Math.hypot(x - outX, y - handleY) <= FADE_HIT_PX) {
            return { clip: c, edge: 'fade-out' }
          }
        }
        if (x >= cx0 - 2 && x <= cx1 + 2) {
          if (x - cx0 <= EDGE_HIT_PX) return { clip: c, edge: 'left' }
          if (cx1 - x <= EDGE_HIT_PX) return { clip: c, edge: 'right' }
          return { clip: c, edge: 'body' }
        }
      }
    }
    return null
  }

  // Static layer redraw: clips, filmstrip thumbs, waveforms, bowtie transitions, fade handles, markers, in/out range.
  useEffect(() => {
    const drawStatic = (): void => {
      const wrap = wrapRef.current
      const canvas = staticCanvasRef.current
      if (!wrap || !canvas) return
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
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      const domTheme = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') ?? '' : ''
      const palKey = `${themeKey}:${domTheme}`
      if (!themePaletteRef.current || paletteKeyRef.current !== palKey) {
        paletteKeyRef.current = palKey
        themePaletteRef.current = readThemePalette()
      }
      const pal = themePaletteRef.current
      const { bg, lane, stroke, textDim, textFaint, accent, clipVideo, clipAudio, clipText, clipStroke } = pal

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
      const stepSec = pps >= 140 ? 0.5 : pps >= 45 ? 1 : pps >= 20 ? 2 : 5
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
        ctx.fillText(`${mins}:${String(secs).padStart(2, '0')}`, x + 4, 15)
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
        const isSel = selectedClipIds.has(c.id)
        const isPrimarySel = c.id === selectedClipId
        const isHovered = c.id === hoverClipId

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

        // Filmstrip tiled thumbnails in stripMode for video & image clips
        if (stripMode && (c.kind === 'video' || c.kind === 'image') && c.assetID) {
          const cached = imgCacheRef.current.get(c.assetID)
          const img = cached?.img
          if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
            const aspect = Math.max(0.5, Math.min(2.4, img.naturalWidth / img.naturalHeight))
            const tileW = Math.max(26, Math.round(ch * aspect))
            const visStart = Math.max(x, -tileW)
            const visEnd = Math.min(x + cw, w + tileW)
            const firstIdx = Math.max(0, Math.floor((visStart - x) / tileW))
            for (let tx = x + firstIdx * tileW; tx < visEnd; tx += tileW) {
              ctx.drawImage(img, tx, y, tileW, ch)
            }
            // Subtle dark scrim so title text and badges stay legible over bright footage
            const grad = ctx.createLinearGradient(0, y, 0, y + ch)
            grad.addColorStop(0, 'rgba(0, 0, 0, 0.56)')
            grad.addColorStop(0.45, 'rgba(0, 0, 0, 0.14)')
            grad.addColorStop(1, 'rgba(0, 0, 0, 0.42)')
            ctx.fillStyle = grad
            ctx.fillRect(x, y, cw, ch)
          }
        }

        // Real waveform rendering for audio clips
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

        // Bowtie double-triangle hatched transition badge + micro-label (DIS/DIP/WIPE)
        if (c.transitionIn && c.transitionIn.duration > 0) {
          const tw = Math.max(18, Math.min(cw * 0.5, c.transitionIn.duration * 0.5 * pps))
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x + tw * 0.5, y + ch * 0.5)
          ctx.lineTo(x, y + ch)
          ctx.closePath()
          ctx.fill()
          ctx.beginPath()
          ctx.moveTo(x + tw, y)
          ctx.lineTo(x + tw * 0.5, y + ch * 0.5)
          ctx.lineTo(x + tw, y + ch)
          ctx.closePath()
          ctx.fill()

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)'
          ctx.lineWidth = 1
          ctx.beginPath()
          for (let hx = -ch; hx < tw + ch; hx += 6) {
            ctx.moveTo(x + hx, y + ch)
            ctx.lineTo(x + hx + ch, y)
          }
          ctx.stroke()

          const trTag = c.transitionIn.kind === 'dipToBlack' ? 'DIP' : c.transitionIn.kind === 'wipe' ? 'WIPE' : 'DIS'
          if (tw >= 22) {
            ctx.fillStyle = 'rgba(0,0,0,0.68)'
            ctx.fillRect(x + 2, y + ch - 14, 24, 11)
            ctx.fillStyle = '#ffffff'
            ctx.font = '600 8.5px "Cascadia Mono", Consolas, monospace'
            ctx.fillText(trTag, x + 4, y + ch - 6)
          }
        }

        // Fade-in / fade-out visual curve shading
        if (c.fadeIn > 0.02) {
          const fw = Math.min(cw, c.fadeIn * pps)
          ctx.fillStyle = 'rgba(0,0,0,0.48)'
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x + fw, y)
          ctx.lineTo(x, y + ch)
          ctx.closePath()
          ctx.fill()
          ctx.strokeStyle = 'rgba(255,255,255,0.45)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(x, y + ch)
          ctx.lineTo(x + fw, y)
          ctx.stroke()
        }
        if (c.fadeOut > 0.02) {
          const fw = Math.min(cw, c.fadeOut * pps)
          ctx.fillStyle = 'rgba(0,0,0,0.48)'
          ctx.beginPath()
          ctx.moveTo(x + cw, y)
          ctx.lineTo(x + cw - fw, y)
          ctx.lineTo(x + cw, y + ch)
          ctx.closePath()
          ctx.fill()
          ctx.strokeStyle = 'rgba(255,255,255,0.45)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(x + cw - fw, y)
          ctx.lineTo(x + cw, y + ch)
          ctx.stroke()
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

        // Selection border (bright white for primary focus, accent tint for secondary multi-select)
        ctx.strokeStyle = isPrimarySel ? '#FFFFFF' : isSel ? accent : clipStroke
        ctx.lineWidth = isSel ? 1.7 : 1
        ctx.beginPath()
        ctx.roundRect(x + 0.5, y + 0.5, cw - 1, ch - 1, 6)
        ctx.stroke()

        // Interactive Fade-In / Fade-Out top-corner circular handles on hover or selection
        const trackLocked = orderedTracks[row]?.locked
        if (!trackLocked && cw >= 26 && (isSel || isHovered)) {
          const handleY = y + 6
          const inX = x + Math.min(cw - 8, Math.max(0, c.fadeIn * pps)) + 4
          const outX = x + cw - Math.min(cw - 8, Math.max(0, c.fadeOut * pps)) - 4
          for (const hx of [inX, outX]) {
            ctx.beginPath()
            ctx.arc(hx, handleY, 3.5, 0, Math.PI * 2)
            ctx.fillStyle = '#FFFFFF'
            ctx.fill()
            ctx.lineWidth = 1.2
            ctx.strokeStyle = '#0A0A0A'
            ctx.stroke()
          }
        }
      }

      // In / Out range mask + 2px --accent top highlight bar on ruler
      if (project.inPoint !== undefined || project.outPoint !== undefined) {
        const rangeStart = project.inPoint ?? 0
        const rangeEnd = project.outPoint ?? projectDuration(project)
        const rx0 = Math.max(0, timeToX(rangeStart))
        const rx1 = Math.min(w, timeToX(rangeEnd))
        if (rx1 > rx0) {
          ctx.fillStyle = accent
          ctx.fillRect(rx0, 0, rx1 - rx0, 2.5)
        }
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
    requestDynamicFrameRef.current()
    const obs = new ResizeObserver(drawStatic)
    if (wrapRef.current) obs.observe(wrapRef.current)
    return () => obs.disconnect()
  }, [project, waveforms, selectedClipId, selectedClipIds, hoverClipId, stripMode, themeKey, pps, scrollX, imgVersion])

  // Demand-driven dynamic overlay: 0Hz idle, 60Hz while playing, dragging, or running MagicShow marks.
  useEffect(() => {
    let raf = 0

    const scheduleDynamic = (): void => {
      if (raf !== 0) return
      raf = requestAnimationFrame(renderDynamic)
    }

    const renderDynamic = (): void => {
      raf = 0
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
          const accent = themePaletteRef.current?.accent || '#ff4a1c'

          // Marquee multi-select rectangle
          const drag = dragRef.current
          if (drag && drag.kind === 'marquee' && drag.active) {
            const x0 = Math.min(drag.startX, drag.curX)
            const y0 = Math.min(drag.startY, drag.curY)
            const mw = Math.abs(drag.curX - drag.startX)
            const mh = Math.abs(drag.curY - drag.startY)
            ctx.fillStyle = 'rgba(255, 74, 28, 0.14)'
            ctx.fillRect(x0, y0, mw, mh)
            ctx.strokeStyle = accent
            ctx.lineWidth = 1.2
            ctx.strokeRect(x0 + 0.5, y0 + 0.5, mw, mh)
          }

          // Media bin drag-over drop ghost preview
          const ghost = dropGhostRef.current
          if (ghost) {
            const gx = timeToX(ghost.start)
            const gw = Math.max(18, ghost.duration * pps)
            const gy = RULER_H + ghost.trackRow * ROW_H + 5
            const gh = ROW_H - 10
            ctx.save()
            ctx.fillStyle = 'rgba(255, 74, 28, 0.2)'
            ctx.strokeStyle = accent
            ctx.lineWidth = 1.5
            ctx.setLineDash([4, 3])
            ctx.beginPath()
            ctx.roundRect(gx, gy, gw, gh, 6)
            ctx.fill()
            ctx.stroke()
            ctx.setLineDash([])
            ctx.fillStyle = '#ffffff'
            ctx.font = '600 10px "Cascadia Mono", Consolas, monospace'
            ctx.fillText(`+ ${ghost.assetName} @ ${ghost.start.toFixed(2)}s`, gx + 6, gy + 16)
            ctx.restore()
          }

          // Fade handle floating duration pill
          if (drag && (drag.kind === 'fade-in' || drag.kind === 'fade-out')) {
            const c = project.clips.find((cl) => cl.id === drag.clipId)
            const row = c ? trackIndexById.get(c.trackID) : undefined
            if (c && row !== undefined) {
              const cx = timeToX(c.start)
              const cw = Math.max(8, c.duration * pps)
              const hx =
                drag.kind === 'fade-in'
                  ? cx + Math.min(cw - 8, drag.curFade * pps)
                  : cx + cw - Math.min(cw - 8, drag.curFade * pps)
              const hy = RULER_H + row * ROW_H - 2
              const label = `${drag.kind === 'fade-in' ? 'Fade In' : 'Fade Out'} ${drag.curFade.toFixed(2)}s`
              ctx.font = '600 10px "Cascadia Mono", Consolas, monospace'
              const twLabel = ctx.measureText(label).width + 12
              const bx = Math.max(4, Math.min(w - twLabel - 4, hx - twLabel * 0.5))
              ctx.fillStyle = 'rgba(15,15,15,0.92)'
              ctx.strokeStyle = accent
              ctx.lineWidth = 1
              ctx.beginPath()
              ctx.roundRect(bx, Math.max(2, hy - 14), twLabel, 17, 4)
              ctx.fill()
              ctx.stroke()
              ctx.fillStyle = '#ffffff'
              ctx.fillText(label, bx + 6, Math.max(13, hy - 2))
            }
          }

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

          // MagicShow / Performer live timeline marks (white focus outline, glowing trim edges, gain level, fade handles, snaps & razor cuts)
          const marks = magicMarksRef?.current ?? magicMarksPropRef.current
          if (marks) {
            const isLight = themeKey === 'light'
            const markColor = isLight ? '#18181b' : '#ffffff'
            const glowColor = isLight ? 'rgba(255, 74, 28, 0.85)' : 'rgba(255, 255, 255, 0.92)'

            for (const c of project.clips) {
              const row = trackIndexById.get(c.trackID)
              if (row === undefined) continue
              const isSelectedMark = marks.selected.has(c.id)
              const isLeftMark = marks.left.has(c.id)
              const isRightMark = marks.right.has(c.id)
              const gainVal = marks.gain.get(c.id)
              const isFadeInMark = marks.fadeIn.has(c.id)
              const isFadeOutMark = marks.fadeOut.has(c.id)
              if (!isSelectedMark && !isLeftMark && !isRightMark && gainVal === undefined && !isFadeInMark && !isFadeOutMark) {
                continue
              }
              const cx = timeToX(c.start)
              const cw = Math.max(8, c.duration * pps)
              if (cx + cw < -4 || cx > w + 4) continue
              const cy = RULER_H + row * ROW_H + 5
              const ch = ROW_H - 10

              ctx.save()
              if (isSelectedMark) {
                ctx.strokeStyle = markColor
                ctx.lineWidth = 2
                ctx.shadowColor = glowColor
                ctx.shadowBlur = 8
                ctx.beginPath()
                ctx.roundRect(cx + 0.5, cy + 0.5, cw - 1, ch - 1, 6)
                ctx.stroke()
              }
              if (isLeftMark) {
                ctx.strokeStyle = glowColor
                ctx.lineWidth = 3
                ctx.shadowColor = glowColor
                ctx.shadowBlur = 10
                ctx.beginPath()
                ctx.moveTo(cx + 1, cy + 2)
                ctx.lineTo(cx + 1, cy + ch - 2)
                ctx.stroke()
              }
              if (isRightMark) {
                ctx.strokeStyle = glowColor
                ctx.lineWidth = 3
                ctx.shadowColor = glowColor
                ctx.shadowBlur = 10
                ctx.beginPath()
                ctx.moveTo(cx + cw - 1, cy + 2)
                ctx.lineTo(cx + cw - 1, cy + ch - 2)
                ctx.stroke()
              }
              if (gainVal !== undefined) {
                const norm = Math.max(0.08, Math.min(0.92, (gainVal + 36) / 48))
                const gy = cy + ch * (1 - norm)
                ctx.strokeStyle = '#ffffff'
                ctx.lineWidth = 2
                ctx.shadowColor = accent
                ctx.shadowBlur = 6
                ctx.beginPath()
                ctx.moveTo(cx + 4, gy)
                ctx.lineTo(cx + cw - 4, gy)
                ctx.stroke()
              }
              if (isFadeInMark) {
                const fx = cx + Math.min(cw - 8, Math.max(4, c.fadeIn * pps)) + 4
                ctx.strokeStyle = glowColor
                ctx.lineWidth = 1.6
                ctx.beginPath()
                ctx.moveTo(cx, cy + ch)
                ctx.lineTo(fx, cy + 6)
                ctx.stroke()
                ctx.fillStyle = '#ffffff'
                ctx.beginPath()
                ctx.arc(fx, cy + 6, 4.5, 0, Math.PI * 2)
                ctx.fill()
              }
              if (isFadeOutMark) {
                const fx = cx + cw - Math.min(cw - 8, Math.max(4, c.fadeOut * pps)) - 4
                ctx.strokeStyle = glowColor
                ctx.lineWidth = 1.6
                ctx.beginPath()
                ctx.moveTo(fx, cy + 6)
                ctx.lineTo(cx + cw, cy + ch)
                ctx.stroke()
                ctx.fillStyle = '#ffffff'
                ctx.beginPath()
                ctx.arc(fx, cy + 6, 4.5, 0, Math.PI * 2)
                ctx.fill()
              }
              ctx.restore()
            }

            // Magic snap vertical lines with 6px (r=3) end dots
            for (const snapT of marks.snaps) {
              const sx = Math.round(timeToX(snapT)) + 0.5
              if (sx < -4 || sx > w + 4) continue
              ctx.save()
              ctx.strokeStyle = isLight ? 'rgba(24,24,27,0.82)' : 'rgba(255,255,255,0.9)'
              ctx.lineWidth = 1.2
              ctx.beginPath()
              ctx.moveTo(sx, RULER_H)
              ctx.lineTo(sx, h)
              ctx.stroke()
              ctx.fillStyle = isLight ? '#18181b' : '#ffffff'
              ctx.beginPath()
              ctx.arc(sx, RULER_H + 3, 3, 0, Math.PI * 2)
              ctx.arc(sx, h - 4, 3, 0, Math.PI * 2)
              ctx.fill()
              ctx.restore()
            }

            // Magic 1.5px pure white razor cut lines
            for (const cutT of marks.cuts) {
              const cx = Math.round(timeToX(cutT)) + 0.5
              if (cx < -4 || cx > w + 4) continue
              ctx.save()
              if (isLight) {
                ctx.strokeStyle = 'rgba(0,0,0,0.45)'
                ctx.lineWidth = 3.2
                ctx.beginPath()
                ctx.moveTo(cx, RULER_H)
                ctx.lineTo(cx, h)
                ctx.stroke()
              }
              ctx.strokeStyle = '#ffffff'
              ctx.lineWidth = 1.5
              ctx.shadowColor = 'rgba(255,255,255,0.95)'
              ctx.shadowBlur = 6
              ctx.beginPath()
              ctx.moveTo(cx, RULER_H)
              ctx.lineTo(cx, h)
              ctx.stroke()
              ctx.restore()
            }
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
      const hasActiveMarks = Boolean(magicMarksRef?.current ?? magicMarksPropRef.current)
      if (isPlayingRef.current || dragRef.current !== null || hasActiveMarks) {
        scheduleDynamic()
      }
    }

    requestDynamicFrameRef.current = scheduleDynamic
    scheduleDynamic()
    const obs = new ResizeObserver(scheduleDynamic)
    if (wrapRef.current) obs.observe(wrapRef.current)
    return () => {
      requestDynamicFrameRef.current = () => {}
      obs.disconnect()
      if (raf !== 0) cancelAnimationFrame(raf)
    }
  }, [playheadRef, pps, scrollX, tool, project, themeKey, isPlaying, magicMarksRef])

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
      // Begin potential Marquee box selection (clicks <4px degrade to seek + clear selection)
      dragRef.current = {
        kind: 'marquee',
        startX: x,
        startY: y,
        curX: x,
        curY: y,
        active: false,
        additive: e.shiftKey || e.ctrlKey || e.metaKey,
        baseSelection: new Set(selectedClipIds)
      }
      return
    }

    // Shift/Ctrl/Meta click toggles multi-selection membership
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const next = new Set(selectedClipIds)
      if (next.has(hit.clip.id)) {
        next.delete(hit.clip.id)
        const nextPrimary = selectedClipId === hit.clip.id ? (Array.from(next)[0] ?? null) : selectedClipId
        onSelectionChange(next, nextPrimary)
      } else {
        next.add(hit.clip.id)
        onSelectionChange(next, hit.clip.id)
      }
      return
    }

    if (hit.edge === 'fade-in') {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      dragRef.current = {
        kind: 'fade-in',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        origFadeOut: hit.clip.fadeOut,
        curFade: hit.clip.fadeIn
      }
      return
    }

    if (hit.edge === 'fade-out') {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      dragRef.current = {
        kind: 'fade-out',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        origFadeIn: hit.clip.fadeIn,
        curFade: hit.clip.fadeOut
      }
      return
    }

    if (hit.edge === 'left') {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      dragRef.current = {
        kind: 'trim-left',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        origSourceStart: hit.clip.sourceStart,
        speed: hit.clip.speed,
        startX: e.clientX
      }
      return
    }

    if (hit.edge === 'right') {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      dragRef.current = {
        kind: 'trim-right',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        startX: e.clientX
      }
      return
    }

    // Body drag: preserve multi-selection group if clicking an already-selected clip in a multi-selection
    const wasAlreadyMulti = selectedClipIds.size > 1 && selectedClipIds.has(hit.clip.id)
    const activeIds = wasAlreadyMulti ? selectedClipIds : new Set([hit.clip.id])
    if (!wasAlreadyMulti) {
      onSelectionChange(activeIds, hit.clip.id)
    }
    const group = project.clips
      .filter((c) => activeIds.has(c.id))
      .map((c) => ({ clipId: c.id, origStart: c.start, origTrackID: c.trackID }))

    dragRef.current = {
      kind: 'move',
      clipId: hit.clip.id,
      origStart: hit.clip.start,
      origTrackID: hit.clip.trackID,
      origDuration: hit.clip.duration,
      startX: e.clientX,
      moved: false,
      wasAlreadyMulti,
      group
    }
  }

  const handleMouseMove = (e: React.MouseEvent): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    skimXRef.current = x
    requestDynamicFrameRef.current()

    const d = dragRef.current
    if (!d) {
      if (tool === 'blade') {
        setCursorStyle('crosshair')
        snapTime(xToTime(x))
        if (hoverClipId !== null) setHoverClipId(null)
      } else {
        snapLineXRef.current = null
        const hit = y > RULER_H ? hitTestClip(x, y) : null
        const nextHover = hit?.clip.id ?? null
        if (nextHover !== hoverClipId) setHoverClipId(nextHover)
        if (!hit) {
          setCursorStyle('default')
        } else if (hit.edge === 'left' || hit.edge === 'right' || hit.edge === 'fade-in' || hit.edge === 'fade-out') {
          setCursorStyle('ew-resize')
        } else {
          setCursorStyle('grab')
        }
      }
      return
    }

    if (d.kind === 'scrub') {
      onSeek(snapTime(xToTime(x)), true)
      return
    }

    if (d.kind === 'marquee') {
      d.curX = x
      d.curY = y
      if (!d.active && Math.hypot(x - d.startX, y - d.startY) > 4) {
        d.active = true
      }
      if (d.active) {
        const mx0 = Math.min(d.startX, d.curX)
        const mx1 = Math.max(d.startX, d.curX)
        const my0 = Math.min(d.startY, d.curY)
        const my1 = Math.max(d.startY, d.curY)
        const next = d.additive ? new Set(d.baseSelection) : new Set<string>()
        for (const c of project.clips) {
          const row = trackIndexById.get(c.trackID)
          if (row === undefined || orderedTracks[row]?.locked) continue
          const cx0 = timeToX(c.start)
          const cx1 = timeToX(c.start + c.duration)
          const cy0 = RULER_H + row * ROW_H + 5
          const cy1 = cy0 + ROW_H - 10
          if (cx1 >= mx0 && cx0 <= mx1 && cy1 >= my0 && cy0 <= my1) {
            next.add(c.id)
          }
        }
        const primary = next.size > 0 ? Array.from(next)[next.size - 1] : null
        onSelectionChange(next, primary)
      }
      return
    }

    if (d.kind === 'fade-in') {
      const rawFade = Math.max(0, xToTime(x) - d.origStart)
      const maxFade = Math.min(5, Math.max(0, d.origDuration - d.origFadeOut))
      const clamped = Math.round(Math.min(maxFade, rawFade) * 100) / 100
      d.curFade = clamped
      onFadeClip(d.clipId, 'in', clamped)
      return
    }

    if (d.kind === 'fade-out') {
      const rawFade = Math.max(0, d.origStart + d.origDuration - xToTime(x))
      const maxFade = Math.min(5, Math.max(0, d.origDuration - d.origFadeIn))
      const clamped = Math.round(Math.min(maxFade, rawFade) * 100) / 100
      d.curFade = clamped
      onFadeClip(d.clipId, 'out', clamped)
      return
    }

    const dt = (e.clientX - d.startX) / pps
    if (d.kind === 'move') {
      if (Math.abs(e.clientX - d.startX) > 2) d.moved = true
      const exclude = new Set(d.group.map((g) => g.clipId))
      if (d.group.length > 1) {
        const minOrig = Math.min(...d.group.map((g) => g.origStart))
        const snappedPrimary = snapTime(Math.max(0, d.origStart + dt), exclude)
        const appliedDt = Math.max(-minOrig, snappedPrimary - d.origStart)
        onMoveClips(
          d.group.map((g) => ({
            clipId: g.clipId,
            start: Math.max(0, g.origStart + appliedDt),
            trackID: g.origTrackID
          }))
        )
      } else {
        const targetStart = snapTime(Math.max(0, d.origStart + dt), exclude)
        const rowIdx = Math.floor((y - RULER_H) / ROW_H)
        let targetTrackID = d.origTrackID
        if (rowIdx >= 0 && rowIdx < orderedTracks.length) {
          const candTrack = orderedTracks[rowIdx]
          const clip = project.clips.find((c) => c.id === d.clipId)
          const needKind = clip?.kind === 'audio' ? 'audio' : 'video'
          if (candTrack.kind === needKind && !candTrack.locked) targetTrackID = candTrack.id
        }
        onMoveOrTrimClip(d.clipId, targetStart, d.origDuration, -1, targetTrackID)
      }
    } else if (d.kind === 'trim-left') {
      const minDur = 0.1
      const maxStart = d.origStart + d.origDuration - minDur
      const rawStart = Math.max(0, Math.min(maxStart, d.origStart + dt))
      const snappedStart = Math.min(maxStart, snapTime(rawStart, new Set([d.clipId])))
      const delta = snappedStart - d.origStart
      const nextSource = Math.max(0, d.origSourceStart + delta * d.speed)
      onMoveOrTrimClip(d.clipId, snappedStart, d.origDuration - delta, nextSource, '')
    } else if (d.kind === 'trim-right') {
      const minDur = 0.1
      const rawEnd = Math.max(d.origStart + minDur, d.origStart + d.origDuration + dt)
      const snappedEnd = Math.max(d.origStart + minDur, snapTime(rawEnd, new Set([d.clipId])))
      const nextDur = snappedEnd - d.origStart
      const stickyDelta = stickyOn ? nextDur - d.origDuration : undefined
      onMoveOrTrimClip(d.clipId, d.origStart, nextDur, -1, '', stickyDelta)
    }
  }

  const endDrag = (): void => {
    const d = dragRef.current
    if (d) {
      if (d.kind === 'marquee') {
        if (!d.active) {
          if (!d.additive) onSelectionChange(new Set(), null)
          onSeek(snapTime(xToTime(d.startX)), true)
        }
      } else if (d.kind === 'move') {
        if (!d.moved && d.wasAlreadyMulti) {
          onSelectionChange(new Set([d.clipId]), d.clipId)
        } else if (d.moved) {
          onCommitEdit()
        }
      } else if (d.kind !== 'scrub') {
        onCommitEdit()
      }
    }
    dragRef.current = null
    snapLineXRef.current = null
    requestDynamicFrameRef.current()
  }

  // Cursor-anchored Ctrl/Alt/Meta + Wheel zoom & horizontal scroll
  const handleWheel = (e: React.WheelEvent): void => {
    if (e.ctrlKey || e.altKey || e.metaKey) {
      e.preventDefault()
      const rect = wrapRef.current?.getBoundingClientRect()
      const mouseX = rect ? e.clientX - rect.left : 0
      const anchorTime = (mouseX + scrollX) / pps
      const factor = Math.exp(-e.deltaY * 0.0025)
      const nextPps = Math.max(12, Math.min(600, pps * factor))
      onPpsChange(nextPps)
      setScrollX(Math.max(0, anchorTime * nextPps - mouseX))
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
    if (!selectedClipIds.has(hit.clip.id)) {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
    }
    onClipContextMenu(hit.clip, e.clientX, e.clientY)
  }

  const resolveDropTrack = (y: number, assetKind: MediaAsset['kind']): { row: number; trackId: string } | null => {
    const needKind = assetKind === 'audio' ? 'audio' : 'video'
    const rawRow = Math.floor((y - RULER_H) / ROW_H)
    if (rawRow >= 0 && rawRow < orderedTracks.length) {
      const cand = orderedTracks[rawRow]
      if (cand.kind === needKind && !cand.locked) {
        return { row: rawRow, trackId: cand.id }
      }
    }
    // Fallback to nearest unlocked compatible track
    const idx = orderedTracks.findIndex((t) => t.kind === needKind && !t.locked)
    if (idx < 0) return null
    return { row: idx, trackId: orderedTracks[idx].id }
  }

  const handleDragOver = (e: React.DragEvent): void => {
    const hasAssetType = e.dataTransfer.types.includes('application/x-openeditroom-asset')
    const dragAsset = draggingAssetRef.current
    if (!hasAssetType && !dragAsset) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const snapped = snapTime(xToTime(x))
    const kind = dragAsset?.kind ?? 'video'
    const resolved = resolveDropTrack(y, kind)
    if (!resolved) {
      dropGhostRef.current = null
      return
    }
    dropGhostRef.current = {
      assetName: dragAsset?.name ?? 'Media',
      start: snapped,
      duration: Math.max(0.5, dragAsset?.duration || (kind === 'image' ? 4 : 5)),
      trackRow: resolved.row,
      trackId: resolved.trackId
    }
    requestDynamicFrameRef.current()
  }

  const handleDragLeave = (): void => {
    dropGhostRef.current = null
    snapLineXRef.current = null
    requestDynamicFrameRef.current()
  }

  const handleDrop = (e: React.DragEvent): void => {
    const assetId = e.dataTransfer.getData('application/x-openeditroom-asset') || draggingAssetRef.current?.id
    if (!assetId) return
    e.preventDefault()
    e.stopPropagation()
    const rect = wrapRef.current?.getBoundingClientRect()
    const asset = project.assets.find((a) => a.id === assetId) ?? draggingAssetRef.current
    let startSec = 0
    let trackId: string | undefined
    if (rect) {
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      startSec = snapTime(xToTime(x))
      const resolved = resolveDropTrack(y, asset?.kind ?? 'video')
      trackId = resolved?.trackId
    }
    dropGhostRef.current = null
    snapLineXRef.current = null
    draggingAssetRef.current = null
    requestDynamicFrameRef.current()
    onDropAssetAt(assetId, startSec, trackId)
  }

  const contentMinHeight = RULER_H + orderedTracks.length * ROW_H

  return (
    <div
      ref={wrapRef}
      className="timeline-canvas-wrap"
      style={{ cursor: cursorStyle, minHeight: contentMinHeight }}
      onMouseDown={(e) => {
        handleMouseDown(e)
        requestDynamicFrameRef.current()
      }}
      onContextMenu={handleContextMenu}
      onMouseMove={handleMouseMove}
      onMouseUp={endDrag}
      onMouseLeave={() => {
        skimXRef.current = null
        setHoverClipId(null)
        endDrag()
      }}
      onWheel={handleWheel}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <canvas ref={staticCanvasRef} />
      <canvas ref={dynamicCanvasRef} style={{ pointerEvents: 'none' }} />
    </div>
  )
})

TimelineCanvasInner.displayName = 'TimelineCanvas'

export const TimelineCanvas = React.memo(TimelineCanvasInner)
