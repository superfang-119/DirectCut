// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { AppLanguage } from '../i18n'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  buildDynamicCaptionBlocks,
  clipDisplaySourceTimeAt,
  clipPlaysSource,
  clipSourceLength,
  clipSourceTimeAt,
  collectCarriedClipIds,
  expandLinkedClipIds,
  hasCustomColorGrade,
  isFrameQuantizeEnabled,
  isMagneticTimelineEnabled,
  minFrameDuration,
  projectDuration,
  slipProjectClip,
  snapToFrame,
  type Clip,
  type DynamicCaptionBlock,
  type Marker,
  type MediaAsset,
  type Project
} from '../types/project'
import type { SlipPreviewState } from './ViewerOverlay'
import { makeRectSafe, type MagicMarks, type TimelineCanvasHandle, type TimelineClipSpec } from '../types/magicAnim'
import {
  AUTOSCROLL_ZONE_PX,
  CAPTION_ROW_H,
  EDGE_HIT_PX,
  FADE_HIT_PX,
  RULER_H,
  SNAP_PX,
  hitTestTrackAtY,
  isYInRuler,
  orderedTracksForProject,
  pixelXToTime,
  timeToPixelX,
  trackRowYBounds,
  tracksTopOffset
} from '../utils/timelineLayout'
import { isSupportedProjectFilePath } from '../../../shared/brand'
import {
  drawClipSelectionFrameStyled,
  drawPlayheadStyled,
  drawTrackLanesStyled,
  getClipBaseFillStyled
} from '../utils/timelineJianyingPaint'

interface TimelineCanvasProps {
  language: AppLanguage
  project: Project
  thumbs: Record<string, string>
  filmstrips?: Record<string, string[]>
  gradedFilmstrips?: Record<string, string[]>
  waveforms: Record<string, ArrayLike<number>>
  selectedClipId: string | null
  selectedClipIds: Set<string>
  tool: 'select' | 'blade' | 'slip'
  stripMode: boolean
  snapOn: boolean
  stickyOn: boolean
  carryOverlays?: boolean
  skimOn?: boolean
  audioScrubOn?: boolean
  isPlaying?: boolean
  themeKey: string
  pps: number
  rowHeight?: number
  scrollX?: number
  transcriptsByPath?: Record<string, Array<{ start: number; end: number; text: string }>>
  onScrollXChange?: (nextScrollX: number) => void
  onViewportWidthChange?: (w: number) => void
  onPpsChange: (nextPps: number) => void
  fitSignal: number
  draggingAssetRef: React.MutableRefObject<MediaAsset | null>
  draggingAssetsRef?: React.MutableRefObject<MediaAsset[]>
  playheadRef: React.MutableRefObject<number>
  magicMarks?: MagicMarks | null
  magicMarksRef?: React.MutableRefObject<MagicMarks | null>
  onSeek: (timeSec: number, scrubAudio?: boolean) => void
  onSelectionChange: (ids: Set<string>, primaryId: string | null) => void
  onSplitAt: (timeSec: number, clipId?: string) => void
  onMoveOrTrimClip: (clipId: string, nextStart: number, nextDuration: number, nextSourceStart: number, nextTrackID: string, stickyDelta?: number) => void
  onTrimClips?: (
    edits: Array<{ clipId: string; start: number; duration: number; sourceStart: number }>,
    stickyTrackId?: string,
    stickySide?: 'left' | 'right'
  ) => void
  onMoveClips: (moves: Array<{ clipId: string; start: number; trackID: string }>) => void
  onFadeClip: (clipId: string, side: 'in' | 'out', nextFadeSec: number) => void
  onSetClipGainLive?: (clipId: string, nextGainDb: number) => void
  onSetClipTransitionDurationLive?: (clipId: string, nextDur: number) => void
  onAltCloneMove?: (moves: Array<{ clipId: string; start: number; trackID: string }>) => void
  onMutateProject?: (fn: (prev: Project) => Project) => void
  onLiveProject?: (fn: (prev: Project) => Project) => void
  onDropAssetAt: (assetId: string, startSec: number, trackId?: string) => void
  onDropAssetsAt?: (assetIds: string[], startSec: number, trackId?: string) => void
  onDropGeneratorAt?: (kind: 'text' | 'solid', startSec: number, trackId?: string) => void
  onDropCubeOnClip?: (clipId: string | null, cubePath: string) => void
  onDropExternalFilesAt?: (paths: string[], startSec: number, trackId?: string) => void
  onOpenExternalRoomFile?: (path: string) => void
  onSkimPreview?: (timeSec: number | null, scrubAudio?: boolean) => void
  onTrimSourcePreview?: (asset: MediaAsset | null, srcSec: number, label: string) => void
  onSlipPreviewChange?: (preview: SlipPreviewState | null) => void
  onCommitEdit: () => void
  onClipContextMenu?: (clip: Clip, clientX: number, clientY: number) => void
  onTrackGapContextMenu?: (trackId: string, timeSec: number, clientX: number, clientY: number) => void
  outdatedStudioClipIds?: ReadonlySet<string>
  onDropStudioTakeAt?: (shotId: string, takeId: string, startSec: number, trackId?: string) => void
}

const BLADE_CURSOR =
  'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'22\' height=\'22\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%23ff4a1c\' stroke-width=\'2\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Ccircle cx=\'6\' cy=\'6\' r=\'3\' fill=\'%23111\'/%3E%3Ccircle cx=\'6\' cy=\'18\' r=\'3\' fill=\'%23111\'/%3E%3Cline x1=\'20\' y1=\'4\' x2=\'8.12\' y2=\'15.88\'/%3E%3Cline x1=\'14.47\' y1=\'14.48\' x2=\'20\' y2=\'20\'/%3E%3Cline x1=\'8.12\' y1=\'8.12\' x2=\'12\' y2=\'12\'/%3E%3C/svg%3E") 11 11, crosshair'

function evalFadeCurve(u: number, curve: 'linear' | 'easeIn' | 'easeOut' | 'smooth' | undefined): number {
  const t = Math.max(0, Math.min(1, u))
  if (curve === 'easeIn') return t * t
  if (curve === 'easeOut') return 1 - (1 - t) * (1 - t)
  if (curve === 'smooth') return t * t * (3 - 2 * t)
  return t
}

const MARKER_TINTS: Array<{ id: Marker['tint']; color: string }> = [
  { id: 'white', color: '#EDEDEA' },
  { id: 'yellow', color: '#F2B33D' },
  { id: 'green', color: '#6CC08B' },
  { id: 'blue', color: '#5B9BF0' },
  { id: 'purple', color: '#B07CF0' },
  { id: 'red', color: '#F0503C' }
]

const TINT_COLORS: Record<string, string> = {
  white: '#EDEDEA',
  yellow: '#F2B33D',
  green: '#6CC08B',
  blue: '#5B9BF0',
  purple: '#B07CF0',
  red: '#F0503C'
}

function resolveMarkerTintColor(tint: string | undefined): string {
  if (!tint) return '#F2B33D'
  const lower = tint.trim().toLowerCase()
  if (TINT_COLORS[lower]) return TINT_COLORS[lower]
  if (/^#[0-9a-f]{6}$/i.test(tint.trim())) return tint.trim().toUpperCase()
  if (/^#[0-9a-f]{3}$/i.test(tint.trim())) {
    const h = tint.trim().slice(1).toUpperCase()
    return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`
  }
  return '#F2B33D'
}

/**
 * 在标尺下半行 (yOffset + 18 .. yOffset + RULER_H) 绘制不重叠、胶囊化、按可用间隔自适应截断的章节 Marker 标签，
 * 彻底隔离上半行时间刻度 (yOffset + 0 .. 17) 与多个相邻 Marker 文本。
 */
function drawRulerMarkers(
  ctx: CanvasRenderingContext2D,
  markers: Marker[] | undefined,
  timeToX: (t: number) => number,
  w: number,
  yOffset: number,
  guideBottomY: number,
  bgColor: string,
  textColor: string,
  strokeColor: string
): void {
  const laneTop = yOffset + 18
  const laneH = RULER_H - 18

  // 标尺内上下分层微底色与 1px 分隔线
  ctx.fillStyle = bgColor
  ctx.fillRect(0, laneTop, w, laneH)
  ctx.strokeStyle = strokeColor
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, laneTop + 0.5)
  ctx.lineTo(w, laneTop + 0.5)
  ctx.moveTo(0, yOffset + RULER_H - 0.5)
  ctx.lineTo(w, yOffset + RULER_H - 0.5)
  ctx.stroke()

  if (!markers || markers.length === 0) return

  const visible = markers
    .map((m) => ({ m, mx: Math.round(timeToX(m.time)) + 0.5 }))
    .filter(({ mx }) => mx >= -20 && mx <= w + 20)
    .sort((a, b) => a.mx - b.mx)

  if (visible.length === 0) return

  // 先画垂直参考虚/实线，避免被胶囊盖住后错乱
  if (guideBottomY > yOffset + RULER_H) {
    ctx.lineWidth = 1
    for (const { m, mx } of visible) {
      const col = resolveMarkerTintColor(m.tint)
      ctx.strokeStyle = col + '66'
      ctx.beginPath()
      ctx.moveTo(mx, yOffset + RULER_H)
      ctx.lineTo(mx, guideBottomY)
      ctx.stroke()
    }
  }

  ctx.font = '500 10px "Cascadia Mono", Consolas, monospace'
  ctx.textBaseline = 'middle'

  for (let i = 0; i < visible.length; i++) {
    const { m, mx } = visible[i]
    const col = resolveMarkerTintColor(m.tint)

    // Marker 彩色旗标置于下层 18..35px 区间
    ctx.fillStyle = col
    ctx.beginPath()
    ctx.moveTo(mx - 4, laneTop + 2)
    ctx.lineTo(mx + 4, laneTop + 2)
    ctx.lineTo(mx + 4, laneTop + 10)
    ctx.lineTo(mx, laneTop + 15)
    ctx.lineTo(mx - 4, laneTop + 10)
    ctx.closePath()
    ctx.fill()

    const nextMx = i + 1 < visible.length ? visible[i + 1].mx : w + 160
    const availW = Math.min(148, Math.floor(nextMx - mx - 12))
    const name = (m.name || '').trim()
    if (availW < 26 || !name) continue

    const padL = 7
    const padR = 5
    const maxTextW = availW - padL - padR
    if (maxTextW <= 10) continue

    let disp = name
    if (ctx.measureText(disp).width > maxTextW) {
      let lo = 0
      let hi = disp.length
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (ctx.measureText(disp.slice(0, mid) + '…').width <= maxTextW) lo = mid
        else hi = mid - 1
      }
      disp = lo > 0 ? disp.slice(0, lo) + '…' : ''
    }
    if (!disp) continue

    const pillX = mx + 6
    const pillY = laneTop + 2
    const pillH = laneH - 4
    const pillW = Math.min(availW, Math.ceil(ctx.measureText(disp).width) + padL + padR)

    ctx.fillStyle = 'rgba(18, 18, 22, 0.88)'
    ctx.beginPath()
    ctx.roundRect(pillX, pillY, pillW, pillH, 3)
    ctx.fill()

    ctx.fillStyle = col
    ctx.fillRect(pillX, pillY + 2, 2, pillH - 4)

    ctx.fillStyle = textColor
    ctx.save()
    ctx.beginPath()
    ctx.rect(pillX + padL - 1, pillY, pillW - padL - padR + 2, pillH)
    ctx.clip()
    ctx.fillText(disp, pillX + padL, laneTop + laneH * 0.5 + 0.5)
    ctx.restore()
  }
  ctx.textBaseline = 'alphabetic'
}

type HitEdge = 'fade-in' | 'fade-out' | 'transition' | 'gain-pill' | 'gain' | 'left' | 'right' | 'body'

type DragMode =
  | { kind: 'scrub' }
  | { kind: 'in-point' }
  | { kind: 'out-point' }
  | { kind: 'caption-marquee'; startX: number; curX: number; active: boolean }
  | { kind: 'marker'; markerId: string; origTime: number; startX: number; moved: boolean }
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
      altClone: boolean
      cloneStart: number
      cloneTrackID: string
      group: Array<{ clipId: string; origStart: number; origTrackID: string; origDuration: number; kind: Clip['kind'] }>
      cloneMoves: Array<{ clipId: string; start: number; trackID: string; duration: number }>
    }
  | {
      kind: 'trim-left'
      clipId: string
      trackID: string
      origStart: number
      origDuration: number
      origSourceStart: number
      speed: number
      startX: number
      group: Array<{ clipId: string; origStart: number; origDuration: number; origSourceStart: number; speed: number }>
    }
  | {
      kind: 'trim-right'
      clipId: string
      trackID: string
      origStart: number
      origDuration: number
      origSourceStart: number
      speed: number
      startX: number
      group: Array<{ clipId: string; origStart: number; origDuration: number; origSourceStart: number; speed: number }>
    }
  | { kind: 'fade-in'; clipId: string; origStart: number; origDuration: number; origFadeOut: number; curFade: number }
  | { kind: 'fade-out'; clipId: string; origStart: number; origDuration: number; origFadeIn: number; curFade: number }
  | { kind: 'gain'; clipId: string; origGainDB: number; startY: number; curGainDB: number }
  | { kind: 'transition'; clipId: string; origStart: number; origDuration: number; curDur: number }
  | {
      kind: 'slip'
      clipId: string
      startX: number
      origSourceStart: number
      sourceSpan: number
      baseProject: Project
      assetPath: string
      clipName: string
      moved: boolean
      appliedAnyDelta: boolean
    }

interface DropGhost {
  assetName: string
  start: number
  duration: number
  trackRow: number
  trackId: string
  newTrackKind?: 'video' | 'audio'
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

function gainDbToClipY(gainDB: number, clipY: number, clipH: number): number {
  const norm = Math.max(0, Math.min(1, (Math.max(-36, Math.min(12, gainDB)) + 36) / 48))
  const pad = Math.max(5, clipH * 0.14)
  return clipY + pad + (1 - norm) * Math.max(4, clipH - pad * 2)
}

function clipYToGainDb(y: number, clipY: number, clipH: number): number {
  const pad = Math.max(5, clipH * 0.14)
  const norm = 1 - Math.max(0, Math.min(1, (y - (clipY + pad)) / Math.max(4, clipH - pad * 2)))
  return Math.round((-36 + norm * 48) * 2) / 2
}

const TimelineCanvasInner = forwardRef<TimelineCanvasHandle, TimelineCanvasProps>(({
  language,
  project,
  thumbs,
  filmstrips,
  gradedFilmstrips,
  waveforms,
  selectedClipId,
  selectedClipIds,
  tool,
  stripMode,
  snapOn,
  stickyOn,
  carryOverlays = false,
  skimOn = false,
  audioScrubOn = true,
  isPlaying = false,
  themeKey,
  pps,
  rowHeight = 56,
  scrollX: controlledScrollX,
  transcriptsByPath,
  onScrollXChange,
  onViewportWidthChange,
  onPpsChange,
  fitSignal,
  draggingAssetRef,
  draggingAssetsRef,
  playheadRef,
  magicMarks,
  magicMarksRef,
  onSeek,
  onSelectionChange,
  onSplitAt,
  onMoveOrTrimClip,
  onTrimClips,
  onMoveClips,
  onFadeClip,
  onSetClipGainLive,
  onSetClipTransitionDurationLive,
  onAltCloneMove,
  onMutateProject,
  onLiveProject,
  onDropAssetAt,
  onDropAssetsAt,
  onDropGeneratorAt,
  onDropCubeOnClip,
  onDropExternalFilesAt,
  onOpenExternalRoomFile,
  onSkimPreview,
  onTrimSourcePreview,
  onSlipPreviewChange,
  onCommitEdit,
  onClipContextMenu,
  onTrackGapContextMenu,
  outdatedStudioClipIds,
  onDropStudioTakeAt
}, ref) => {
  const wb = getWaveBTranslations(language)
  const wrapRef = useRef<HTMLDivElement>(null)
  const staticCanvasRef = useRef<HTMLCanvasElement>(null)
  const dynamicCanvasRef = useRef<HTMLCanvasElement>(null)

  const [internalScrollX, setInternalScrollX] = useState(0)
  const scrollX = controlledScrollX ?? internalScrollX
  const setScrollXSafe = (next: number | ((prev: number) => number)): void => {
    const val = typeof next === 'function' ? next(scrollXRef.current) : next
    const clamped = Math.max(0, val)
    scrollXRef.current = clamped
    if (onScrollXChange) onScrollXChange(clamped)
    else setInternalScrollX(clamped)
  }

  const scrollXRef = useRef(scrollX)
  scrollXRef.current = scrollX
  const ppsRef = useRef(pps)
  ppsRef.current = pps
  const rowHeightRef = useRef(rowHeight)
  rowHeightRef.current = rowHeight
  const projectRef = useRef(project)
  projectRef.current = project
  const fitAnimBaseRef = useRef<{ pps: number; scrollX: number } | null>(null)
  const lastFitSyncTsRef = useRef<number>(0)
  const viewportBoxRef = useRef<{
    wrapLeft: number
    wrapWidth: number
    bodyTop: number
    bodyBottom: number
    bodyRight: number
    baseOffsetTop: number
    measuredAtMs: number
  } | null>(null)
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
  const scrollTopRef = useRef<number>(0)
  const trimBlockersRef = useRef<Array<{ x: number; y0: number; y1: number }>>([])
  const dragRef = useRef<DragMode | null>(null)
  const pointerLocalXRef = useRef<number | null>(null)
  const dropGhostRef = useRef<DropGhost | null>(null)
  const imgCacheRef = useRef<Map<string, { url: string; img: HTMLImageElement }>>(new Map())
  const imgStripCacheRef = useRef<Map<string, { urls: string[]; imgs: HTMLImageElement[] }>>(new Map())
  const gradedStripCacheRef = useRef<Map<string, { urls: string[]; imgs: HTMLImageElement[] }>>(new Map())
  const lastSkimTsRef = useRef<number>(0)
  const lastTrimPreviewTsRef = useRef<number>(0)
  const [cursorStyle, setCursorStyle] = useState<string>('default')

  // Inline popovers for Markers, C1 Caption blocks (override & transcript), and GainPill direct dB input
  const [markerPopover, setMarkerPopover] = useState<{ markerId: string; x: number } | null>(null)
  const [selectedCaptionIds, setSelectedCaptionIds] = useState<Set<string>>(() => new Set())
  const [captionMenu, setCaptionMenu] = useState<{ block: DynamicCaptionBlock; x: number; y: number } | null>(null)
  const [captionPopover, setCaptionPopover] = useState<{
    block: DynamicCaptionBlock
    draftTime: string
    draftText: string
    x: number
  } | null>(null)
  const [gainPopover, setGainPopover] = useState<{
    clipId: string
    draftDb: string
    x: number
    y: number
  } | null>(null)

  // Track vertical scroll of parent .timeline-body so ruler stays sticky at top of viewport
  useEffect(() => {
    const parent = wrapRef.current?.parentElement
    if (!parent) return
    const onScroll = (): void => {
      scrollTopRef.current = parent.scrollTop
      requestDynamicFrameRef.current()
    }
    const onResize = (): void => {
      viewportBoxRef.current = null
    }
    scrollTopRef.current = parent.scrollTop
    parent.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      parent.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  const readViewportBox = (force = false) => {
    const wrap = wrapRef.current
    if (!wrap) return null
    const now = performance.now()
    const cached = viewportBoxRef.current
    if (!force && cached && now - cached.measuredAtMs < 120 && cached.wrapWidth >= 4) {
      return cached
    }
    const wrapRect = wrap.getBoundingClientRect()
    if (wrapRect.width < 4 || wrapRect.height < 4) return null
    const parent = wrap.parentElement
    const bodyRect = parent?.getBoundingClientRect() ?? wrapRect
    const curScrollTop = parent ? parent.scrollTop : scrollTopRef.current
    scrollTopRef.current = curScrollTop
    const nextBox = {
      wrapLeft: wrapRect.left,
      wrapWidth: wrapRect.width,
      bodyTop: bodyRect.top,
      bodyBottom: bodyRect.bottom,
      bodyRight: bodyRect.right,
      baseOffsetTop: wrapRect.top + curScrollTop - bodyRect.top,
      measuredAtMs: now
    }
    viewportBoxRef.current = nextBox
    return nextBox
  }

  const showCaptionRow = Boolean(project.captions && !project.captions.hidden)
  const tracksTop = tracksTopOffset(showCaptionRow)

  // Visual row order: V2 (top video), V1, A1, A2 (matching Editroom).
  const orderedTracks = orderedTracksForProject(project)

  const trackIndexById = new Map<string, number>()
  orderedTracks.forEach((t, idx) => trackIndexById.set(t.id, idx))

  const dynamicCaptionBlocks: DynamicCaptionBlock[] = showCaptionRow
    ? buildDynamicCaptionBlocks(project, transcriptsByPath ?? {})
    : []

  const timeToX = (t: number): number => timeToPixelX(t, pps, scrollX)
  const xToTime = (x: number): number => pixelXToTime(x, pps, scrollX)

  // Expose exact screen-coordinate geometry handle for MagicThinkingOverlay & MagicShowOverlay.
  useImperativeHandle(
    ref,
    () => ({
      getClipScreenRect: (clipIdOrSpec: string | TimelineClipSpec, projectOverride?: Project): DOMRect | null => {
        const box = readViewportBox()
        if (!box) return null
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
        const curRowH = rowHeightRef.current
        const capShown = Boolean(p.captions && !p.captions.hidden)
        const bounds = trackRowYBounds(rowIdx, capShown, curRowH)
        const localX = timeToPixelX(spec.start, curPps, curScroll)
        const localW = Math.max(10, spec.duration * curPps)
        const localY = bounds.clipTop
        const localH = bounds.clipHeight
        const sx = box.wrapLeft + localX
        const sy = box.bodyTop + box.baseOffsetTop - scrollTopRef.current + localY
        return makeRectSafe(sx, sy, localW, localH)
      },
      getTimeScreenX: (timeSec: number): number | null => {
        const box = readViewportBox()
        if (!box) return null
        return box.wrapLeft + (timeSec * ppsRef.current - scrollXRef.current)
      },
      getTimelineBodyRect: (): DOMRect | null => {
        const box = readViewportBox()
        if (!box) return null
        const left = box.wrapLeft
        const right = Math.min(box.wrapLeft + box.wrapWidth, box.bodyRight)
        const width = Math.max(0, right - left)
        const height = Math.max(0, box.bodyBottom - box.bodyTop)
        if (width < 4 || height < 4) return null
        return makeRectSafe(left, box.bodyTop, width, height)
      },
      getTimelineTrackViewportRect: (): DOMRect | null => {
        const box = readViewportBox()
        if (!box) return null
        const left = box.wrapLeft
        const right = Math.min(box.wrapLeft + box.wrapWidth, box.bodyRight)
        const width = Math.max(0, right - left)
        const top = box.bodyTop + RULER_H
        const height = Math.max(0, box.bodyBottom - top)
        if (width < 4 || height < 4) return null
        return makeRectSafe(left, top, width, height)
      },
      resetFitAnimationBase: (): void => {
        fitAnimBaseRef.current = null
        lastFitSyncTsRef.current = 0
      },
      fitTimelineAnimated: (targetDuration: number, progress: number): void => {
        const wrap = wrapRef.current
        if (!wrap) return
        if (!fitAnimBaseRef.current) {
          fitAnimBaseRef.current = { pps: ppsRef.current, scrollX: scrollXRef.current }
          lastFitSyncTsRef.current = 0
        }
        const u = Math.max(0, Math.min(1, progress))
        const now = performance.now()
        if (u < 0.999 && now - lastFitSyncTsRef.current < 34) {
          return
        }
        const w = Math.max(240, wrap.clientWidth - 40)
        const dur = Math.max(1.0, targetDuration)
        const targetPps = Math.max(12, Math.min(320, w / dur))
        const base = fitAnimBaseRef.current
        const nextPps = Math.round((base.pps + (targetPps - base.pps) * u) * 10) / 10
        const nextScroll = Math.max(0, base.scrollX * (1 - u))
        if (u < 0.999 && Math.abs(nextPps - ppsRef.current) < 0.35 && Math.abs(nextScroll - scrollXRef.current) < 1.5) {
          return
        }
        lastFitSyncTsRef.current = now
        if (Math.abs(nextPps - ppsRef.current) >= 0.05 || u >= 0.999) {
          onPpsChange(nextPps)
        }
        if (Math.abs(nextScroll - scrollXRef.current) >= 0.5 || u >= 0.999) {
          setScrollXSafe(nextScroll)
        }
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

  // Maintain bounded HTMLImageElement cache for thumbnails & multi-frame filmstrips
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

  useEffect(() => {
    if (!filmstrips) return
    const cache = imgStripCacheRef.current
    const activeIds = new Set(Object.keys(filmstrips))
    for (const id of Array.from(cache.keys())) {
      if (!activeIds.has(id)) cache.delete(id)
    }
    for (const [assetId, urls] of Object.entries(filmstrips)) {
      const existing = cache.get(assetId)
      if (existing && existing.urls.length === urls.length && existing.urls[0] === urls[0]) continue
      const imgs = urls.map((u) => {
        const im = new Image()
        im.onload = () => setImgVersion((v) => v + 1)
        im.src = u
        return im
      })
      cache.set(assetId, { urls, imgs })
    }
  }, [filmstrips])

  useEffect(() => {
    const cache = gradedStripCacheRef.current
    if (!gradedFilmstrips) {
      cache.clear()
      return
    }
    const activeIds = new Set(Object.keys(gradedFilmstrips))
    for (const id of Array.from(cache.keys())) {
      if (!activeIds.has(id)) cache.delete(id)
    }
    for (const [clipId, urls] of Object.entries(gradedFilmstrips)) {
      const existing = cache.get(clipId)
      if (existing && existing.urls.length === urls.length && existing.urls[0] === urls[0]) continue
      const imgs = urls.map((u) => {
        const im = new Image()
        im.onload = () => setImgVersion((v) => v + 1)
        im.src = u
        return im
      })
      cache.set(clipId, { urls, imgs })
    }
  }, [gradedFilmstrips])

  // Respond to Zoom-to-Fit (Z hotkey or Fit button) signal.
  useEffect(() => {
    if (fitSignal <= 0) return
    const wrap = wrapRef.current
    if (!wrap) return
    const w = Math.max(240, wrap.clientWidth - 40)
    const dur = Math.max(1.0, projectDuration(project))
    const nextPps = Math.max(12, Math.min(320, w / dur))
    onPpsChange(Math.round(nextPps * 10) / 10)
    setScrollXSafe(0)
  }, [fitSignal])

  const snapTime = (rawTime: number, excludeIds?: Set<string>): number => {
    const fq = isFrameQuantizeEnabled(project)
    if (!snapOn) {
      snapLineXRef.current = null
      return fq ? snapToFrame(rawTime, project.fps) : Math.max(0, rawTime)
    }
    const candidates: number[] = [0, playheadRef.current]
    for (const m of project.markers ?? []) candidates.push(m.time)
    if (project.inPoint !== undefined) candidates.push(project.inPoint)
    if (project.outPoint !== undefined) candidates.push(project.outPoint)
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
    const resolved = Math.max(0, bestT)
    return hitX === null && fq ? snapToFrame(resolved, project.fps) : resolved
  }

  const computeCaptionBlockBox = (block: DynamicCaptionBlock): { cx: number; cw: number } => {
    const cx = timeToX(block.start)
    const cw = Math.max(18, (block.end - block.start) * pps)
    return { cx, cw }
  }

  const hitTestCaptionBlock = (x: number, y: number): DynamicCaptionBlock | null => {
    if (!showCaptionRow || y < RULER_H || y > tracksTop) return null
    for (let i = dynamicCaptionBlocks.length - 1; i >= 0; i--) {
      const blk = dynamicCaptionBlocks[i]
      const { cx, cw } = computeCaptionBlockBox(blk)
      if (x >= cx && x <= cx + cw) return blk
    }
    return null
  }

  const hitTestClip = (
    x: number,
    y: number,
    allowLocked = false
  ): { clip: Clip; edge: HitEdge } | null => {
    const rowHit = hitTestTrackAtY(y, orderedTracks, showCaptionRow, rowHeight)
    if (!rowHit) return null
    const { track, rowIndex: rowIdx } = rowHit
    if (track.locked && !allowLocked) return null

    const { clipTop, clipHeight: clipH } = trackRowYBounds(rowIdx, showCaptionRow, rowHeight)

    const hitOrderedClips = [
      ...project.clips.filter((c) => c.trackID === track.id && c.kind === 'transition'),
      ...project.clips.filter((c) => c.trackID === track.id && c.kind !== 'transition')
    ]
    for (const c of hitOrderedClips) {
      const cx0 = timeToX(c.start)
      const cx1 = timeToX(c.start + c.duration)
      const cw = Math.max(8, cx1 - cx0)
      if (x >= cx0 - 4 && x <= cx1 + 4) {
        if (c.kind === 'transition') {
          if (x >= cx0 - 2 && x <= cx1 + 2) {
            if (x - cx0 <= EDGE_HIT_PX) return { clip: c, edge: 'left' }
            if (cx1 - x <= EDGE_HIT_PX) return { clip: c, edge: 'right' }
            return { clip: c, edge: 'body' }
          }
          continue
        }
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
        // Priority 2: Centered transition bowtie edge drag handle
        if (!track.locked && c.transitionIn && c.transitionIn.duration > 0) {
          const halfW = Math.max(12, Math.min(cw * 0.45, c.transitionIn.duration * 0.5 * pps))
          if (Math.abs(x - (cx0 + halfW)) <= 7 && y >= clipTop && y <= clipTop + clipH) {
            return { clip: c, edge: 'transition' }
          }
        }
        if (x >= cx0 - 2 && x <= cx1 + 2) {
          if (x - cx0 <= EDGE_HIT_PX) return { clip: c, edge: 'left' }
          if (cx1 - x <= EDGE_HIT_PX) return { clip: c, edge: 'right' }
          // Priority 3: Inline clickable GainPill badge (top-right of audio clip)
          if (!track.locked && c.kind === 'audio' && cw >= 58) {
            const pillW = 42
            const pillX = cx1 - pillW - 5
            const pillY = clipTop + 3
            if (x >= pillX && x <= pillX + pillW && y >= pillY && y <= pillY + 14) {
              return { clip: c, edge: 'gain-pill' }
            }
          }
          // Priority 4: Inline audio Gain horizontal line
          if (!track.locked && c.kind === 'audio' && cw >= 24) {
            const gy = gainDbToClipY(c.gainDB, clipTop, clipH)
            if (Math.abs(y - gy) <= 5) {
              return { clip: c, edge: 'gain' }
            }
          }
          return { clip: c, edge: 'body' }
        }
      }
    }
    return null
  }

  // Static layer redraw: C1 captions, clips, multi-frame filmstrip, waveforms, gain line, transitions, fade handles, markers, in/out range.
  useEffect(() => {
    const drawStatic = (): void => {
      const wrap = wrapRef.current
      const canvas = staticCanvasRef.current
      if (!wrap || !canvas) return
      const dpr = window.devicePixelRatio || 1
      const w = wrap.clientWidth
      const h = wrap.clientHeight
      onViewportWidthChange?.(w)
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

      // Optional C1 Caption track lane directly beneath ruler (dynamic word-stream CaptionBlocks + manual overrides)
      if (showCaptionRow) {
        ctx.fillStyle = 'rgba(255, 160, 48, 0.06)'
        ctx.fillRect(0, RULER_H, w, CAPTION_ROW_H)
        ctx.strokeStyle = stroke
        ctx.beginPath()
        ctx.moveTo(0, tracksTop - 0.5)
        ctx.lineTo(w, tracksTop - 0.5)
        ctx.stroke()

        const isLightTheme = themeKey === 'light'
        for (const blk of dynamicCaptionBlocks) {
          const { cx, cw } = computeCaptionBlockBox(blk)
          if (cx + cw < -4 || cx > w + 4) continue
          const isCapSel = selectedCaptionIds.has(blk.id)
          const isOv = blk.source === 'override'
          ctx.save()
          ctx.fillStyle = isOv
            ? isLightTheme ? 'rgba(217, 134, 18, 0.24)' : 'rgba(245, 166, 35, 0.26)'
            : isLightTheme ? 'rgba(42, 130, 170, 0.18)' : 'rgba(91, 155, 240, 0.22)'
          ctx.strokeStyle = isCapSel
            ? accent
            : isOv
              ? isLightTheme ? 'rgba(180, 106, 12, 0.85)' : 'rgba(245, 166, 35, 0.8)'
              : isLightTheme ? 'rgba(42, 130, 170, 0.72)' : 'rgba(91, 155, 240, 0.72)'
          ctx.lineWidth = isCapSel ? 1.6 : 1
          ctx.beginPath()
          ctx.roundRect(cx, RULER_H + 4, cw, CAPTION_ROW_H - 8, 4)
          ctx.fill()
          ctx.stroke()
          ctx.clip()
          ctx.fillStyle = isLightTheme ? '#242428' : '#f5e9d4'
          ctx.font = '500 10.5px "Segoe UI", sans-serif'
          ctx.fillText(blk.text || '…', cx + 5, RULER_H + 18)
          ctx.restore()
        }
      }

      // Track lanes (JianYing highlights main V1 video track)
      drawTrackLanesStyled(ctx, domTheme, orderedTracks, tracksTop, rowHeight, w, bg, lane, stroke)

      // Ruler ticks (top sub-row yBase+0..17): fine per-frame ticks & SS:FF labels when pps >= 90
      const fps = Math.max(1, Math.round(project.fps || 30))
      const drawRulerBand = (yBase: number): void => {
        const startT = xToTime(0)
        const endT = xToTime(w)
        const tickBottom = yBase + 18
        ctx.fillStyle = textFaint
        ctx.font = '10px "Cascadia Mono", Consolas, monospace'

        if (pps >= 90) {
          // Fine frame subdivision ticks + SS:FF labels
          const frameDur = 1 / fps
          const pxPerFrame = pps * frameDur
          const minorFrameStride = pxPerFrame >= 8 ? 1 : pxPerFrame >= 4 ? 2 : 5
          const majorFrameStride = pxPerFrame >= 16 ? 5 : pxPerFrame >= 8 ? 10 : Math.max(1, Math.round(fps / 2))
          const firstFrame = Math.max(0, Math.floor(startT * fps))
          const lastFrame = Math.ceil(endT * fps) + majorFrameStride
          for (let f = firstFrame; f <= lastFrame; f++) {
            const isSec = f % fps === 0
            const isMajor = isSec || f % majorFrameStride === 0
            if (!isMajor && f % minorFrameStride !== 0) continue
            const tx = Math.round(timeToX(f * frameDur)) + 0.5
            if (tx < -24 || tx > w + 24) continue
            ctx.strokeStyle = isSec ? textDim : stroke
            ctx.beginPath()
            ctx.moveTo(tx, tickBottom - (isSec ? 8 : isMajor ? 6 : 3))
            ctx.lineTo(tx, tickBottom)
            ctx.stroke()
            if (isMajor) {
              const secWhole = Math.floor(f / fps)
              const fRem = f % fps
              const mins = Math.floor(secWhole / 60)
              const secs = secWhole % 60
              const lbl =
                mins > 0
                  ? `${mins}:${String(secs).padStart(2, '0')}:${String(fRem).padStart(2, '0')}`
                  : `${String(secs).padStart(2, '0')}:${String(fRem).padStart(2, '0')}`
              ctx.fillText(lbl, tx + 3, yBase + 11)
            }
          }
        } else {
          const stepSec = pps >= 45 ? 1 : pps >= 20 ? 2 : pps >= 10 ? 5 : 10
          const firstTick = Math.floor(startT / stepSec) * stepSec
          const endTime = endT + stepSec
          for (let s = firstTick; s <= endTime; s += stepSec) {
            const tx = Math.round(timeToX(s)) + 0.5
            if (tx < -20 || tx > w + 20) continue
            ctx.strokeStyle = stroke
            ctx.beginPath()
            ctx.moveTo(tx, tickBottom - 6)
            ctx.lineTo(tx, tickBottom)
            ctx.stroke()
            const mins = Math.floor(Math.max(0, s) / 60)
            const secs = Math.floor(Math.max(0, s) % 60)
            ctx.fillText(`${mins}:${String(secs).padStart(2, '0')}`, tx + 4, yBase + 11)
          }
        }
      }
      drawRulerBand(0)

      const assetMap = new Map(project.assets.map((a) => [a.id, a]))

      // Clips (viewport-culled; draw movable Transition overlay clips last on top of underlying media cuts)
      const drawOrderedClips = [
        ...project.clips.filter((c) => c.kind !== 'transition'),
        ...project.clips.filter((c) => c.kind === 'transition')
      ]
      for (const c of drawOrderedClips) {
        const row = trackIndexById.get(c.trackID)
        if (row === undefined) continue
        const x = timeToX(c.start)
        const cw = Math.max(8, c.duration * pps)
        if (x + cw < -4 || x > w + 4) continue
        const isTrClip = c.kind === 'transition'
        const y = tracksTop + row * rowHeight + (isTrClip ? 9 : 5)
        const ch = isTrClip ? Math.max(16, rowHeight - 18) : rowHeight - 10
        const asset = c.assetID ? assetMap.get(c.assetID) : undefined
        const label =
          c.kind === 'text'
            ? `Text: ${c.text.string}`
            : c.kind === 'solid'
              ? 'Solid'
              : c.kind === 'shape'
                ? `Shape: ${c.shape?.kind ?? 'rounded_rect'}`
                : c.kind === 'transition'
                  ? `⇄ ${c.transitionClip?.kind ?? 'dissolve'}`
                  : asset?.name ?? 'Clip'
        const isSel = selectedClipIds.has(c.id)
        const isPrimarySel = c.id === selectedClipId
        const isHovered = c.id === hoverClipId

        ctx.save()
        ctx.beginPath()
        ctx.roundRect(x, y, cw, ch, isTrClip ? 8 : 6)
        ctx.clip()

        if (isTrClip) {
          const tGrad = ctx.createLinearGradient(x, 0, x + cw, 0)
          tGrad.addColorStop(0, 'rgba(245, 158, 11, 0.72)')
          tGrad.addColorStop(0.5, 'rgba(251, 191, 36, 0.88)')
          tGrad.addColorStop(1, 'rgba(245, 158, 11, 0.72)')
          ctx.fillStyle = tGrad
        } else if (c.kind === 'solid') {
          ctx.fillStyle = `rgb(${Math.round(c.color.r * 255)}, ${Math.round(c.color.g * 255)}, ${Math.round(c.color.b * 255)})`
        } else {
          ctx.fillStyle = getClipBaseFillStyled(domTheme, stripMode, c.kind, clipVideo, clipAudio, clipText)
        }
        ctx.fillRect(x, y, cw, ch)

        if (isTrClip) {
          ctx.fillStyle = '#181002'
          ctx.font = '700 11px "Segoe UI", sans-serif'
          ctx.fillText(label, x + 7, y + Math.round(ch * 0.5) + 4)
          ctx.restore()
          ctx.strokeStyle = isPrimarySel ? '#FFFFFF' : isSel ? accent : '#FCD34D'
          ctx.lineWidth = isSel ? 2 : 1.3
          ctx.beginPath()
          ctx.roundRect(x + 0.5, y + 0.5, cw - 1, ch - 1, 8)
          ctx.stroke()
          continue
        }

        // Multi-frame Filmstrip (prefers live LUT-graded filmstrip for graded video clips; falls back cleanly to raw strip/thumb)
        if (stripMode && (c.kind === 'video' || c.kind === 'image') && c.assetID) {
          const gradedEntry = c.kind === 'video' ? gradedStripCacheRef.current.get(c.id) : undefined
          const readyGraded = gradedEntry?.imgs.filter((im) => im.complete && im.naturalWidth > 0) ?? []
          const stripEntry = c.kind === 'video' ? imgStripCacheRef.current.get(c.assetID) : undefined
          const readyStrip = readyGraded.length > 0 ? readyGraded : (stripEntry?.imgs.filter((im) => im.complete && im.naturalWidth > 0) ?? [])
          const fallbackImg = imgCacheRef.current.get(c.assetID)?.img
          const refImg = readyStrip[0] ?? (fallbackImg && fallbackImg.complete && fallbackImg.naturalWidth > 0 ? fallbackImg : null)

          if (refImg) {
            const aspect = Math.max(0.5, Math.min(2.4, refImg.naturalWidth / refImg.naturalHeight))
            const tileW = Math.max(26, Math.round(ch * aspect))
            const visStart = Math.max(x, -tileW)
            const visEnd = Math.min(x + cw, w + tileW)
            const firstIdx = Math.max(0, Math.floor((visStart - x) / tileW))
            const assetDur = Math.max(0.1, asset?.duration || c.duration || 1)
            for (let tx = x + firstIdx * tileW; tx < visEnd; tx += tileW) {
              let drawIm = refImg
              if (readyStrip.length > 1) {
                const localSec = (tx - x + tileW * 0.5) / pps
                const srcT = clipDisplaySourceTimeAt(c, assetDur, c.start + localSec)
                const frac = Math.max(0, Math.min(0.999, srcT / assetDur))
                drawIm = readyStrip[Math.floor(frac * readyStrip.length)] ?? refImg
              }
              ctx.drawImage(drawIm, tx, y, tileW, ch)
            }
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
          const assetDur = asset?.duration
          for (let px = 0; px <= cw; px += 2) {
            const srcT = clipDisplaySourceTimeAt(c, assetDur, c.start + px / pps)
            const idx = Math.min(wf.length - 1, Math.max(0, Math.floor(srcT * wfRate)))
            const v = Math.min(1, wf[idx] * 2.2)
            ctx.lineTo(x + px, y + ch - Math.max(1, v * (ch - 6)))
          }
          ctx.lineTo(x + cw, y + ch)
          ctx.closePath()
          ctx.fill()
        }

        // Inline interactive Gain horizontal line for audio clips
        if (c.kind === 'audio' && cw >= 20) {
          const gy = Math.round(gainDbToClipY(c.gainDB, y, ch)) + 0.5
          ctx.strokeStyle = Math.abs(c.gainDB) > 0.1 ? '#f5c542' : 'rgba(255, 255, 255, 0.52)'
          ctx.lineWidth = isSel || isHovered ? 1.6 : 1.1
          ctx.beginPath()
          ctx.moveTo(x + 2, gy)
          ctx.lineTo(x + cw - 2, gy)
          ctx.stroke()
        }

        // Inline clickable GainPill badge for audio clips
        if (c.kind === 'audio' && cw >= 58) {
          const pillW = 42
          const pillH = 14
          const px = x + cw - pillW - 5
          const py = y + 3
          const modified = Math.abs(c.gainDB) > 0.05
          ctx.fillStyle = modified ? 'rgba(245, 197, 66, 0.24)' : 'rgba(0, 0, 0, 0.45)'
          ctx.strokeStyle = modified ? 'rgba(245, 197, 66, 0.75)' : 'rgba(255, 255, 255, 0.24)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.roundRect(px, py, pillW, pillH, 3)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = modified ? '#fde68a' : '#e5e7eb'
          ctx.font = '600 8.5px "Cascadia Mono", Consolas, monospace'
          const dbText = `${c.gainDB > 0 ? '+' : ''}${c.gainDB.toFixed(1)}dB`
          ctx.fillText(dbText, px + 3, py + 10)
        }

        // Curved Fade-in / Fade-out visual shading (respects linear / easeIn / easeOut / smooth)
        if (c.fadeIn > 0.02) {
          const fw = Math.min(cw, c.fadeIn * pps)
          const steps = 12
          ctx.fillStyle = 'rgba(0,0,0,0.48)'
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x + fw, y)
          for (let s = steps; s >= 0; s--) {
            const u = s / steps
            const amp = evalFadeCurve(u, c.fadeInCurve)
            ctx.lineTo(x + u * fw, y + (1 - amp) * ch)
          }
          ctx.closePath()
          ctx.fill()
          ctx.strokeStyle = 'rgba(255,255,255,0.52)'
          ctx.lineWidth = 1.1
          ctx.beginPath()
          for (let s = 0; s <= steps; s++) {
            const u = s / steps
            const amp = evalFadeCurve(u, c.fadeInCurve)
            const px = x + u * fw
            const py = y + (1 - amp) * ch
            if (s === 0) ctx.moveTo(px, py)
            else ctx.lineTo(px, py)
          }
          ctx.stroke()
        }
        if (c.fadeOut > 0.02) {
          const fw = Math.min(cw, c.fadeOut * pps)
          const steps = 12
          ctx.fillStyle = 'rgba(0,0,0,0.48)'
          ctx.beginPath()
          ctx.moveTo(x + cw, y)
          ctx.lineTo(x + cw - fw, y)
          for (let s = 0; s <= steps; s++) {
            const u = s / steps
            const amp = evalFadeCurve(1 - u, c.fadeOutCurve)
            ctx.lineTo(x + cw - fw + u * fw, y + (1 - amp) * ch)
          }
          ctx.closePath()
          ctx.fill()
          ctx.strokeStyle = 'rgba(255,255,255,0.52)'
          ctx.lineWidth = 1.1
          ctx.beginPath()
          for (let s = 0; s <= steps; s++) {
            const u = s / steps
            const amp = evalFadeCurve(1 - u, c.fadeOutCurve)
            const px = x + cw - fw + u * fw
            const py = y + (1 - amp) * ch
            if (s === 0) ctx.moveTo(px, py)
            else ctx.lineTo(px, py)
          }
          ctx.stroke()
        }

        const isStudioClip = Boolean(c.studioShotId)
        const isOutdatedStudio = Boolean(outdatedStudioClipIds?.has(c.id))
        const hasAudioGainPill = c.kind === 'audio' && cw >= 58

        // Reserve right-side zone for top-right badges (outdated studio pill, audio gain pill, color grade wheel)
        let rightSafeX = x + cw - 4
        if (hasAudioGainPill) {
          rightSafeX = x + cw - 42 - 9
        }

        // High-contrast orange "新版本" pill at top-right for outdated studio clips
        if (isOutdatedStudio && cw >= 22) {
          const pillText =
            cw >= 78
              ? language === 'zh-CN'
                ? '新版本'
                : 'NEW VER'
              : cw >= 48
                ? language === 'zh-CN'
                  ? '新版'
                  : 'NEW'
                : '!'
          ctx.save()
          ctx.font = '700 8.5px "Segoe UI", "Microsoft YaHei", sans-serif'
          const pillH = 14
          const pillW = Math.max(14, Math.ceil(ctx.measureText(pillText).width) + 10)
          const pillX = Math.max(x + 4, rightSafeX - pillW)
          const pillY = y + 3
          ctx.fillStyle = '#f97316'
          ctx.strokeStyle = 'rgba(255, 237, 213, 0.9)'
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.roundRect(pillX, pillY, pillW, pillH, 7)
          ctx.fill()
          ctx.stroke()
          ctx.fillStyle = '#ffffff'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(pillText, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5)
          ctx.restore()
          rightSafeX = pillX - 4
        }

        // Color-graded indicator mini color-wheel badge on visual clips (auto-avoids outdated badge)
        if ((c.kind === 'video' || c.kind === 'image' || c.kind === 'solid') && cw >= 32 && hasCustomColorGrade(c.grade)) {
          const wr = 5
          const wx = rightSafeX - wr - 3
          const wy = y + 10.5
          if (wx - wr > x + 22) {
            ctx.save()
            ctx.fillStyle = 'rgba(0,0,0,0.68)'
            ctx.beginPath()
            ctx.arc(wx, wy, wr + 2, 0, Math.PI * 2)
            ctx.fill()
            const wheelArcs: Array<[number, number, string]> = [
              [0, (Math.PI * 2) / 3, '#ff595e'],
              [(Math.PI * 2) / 3, (Math.PI * 4) / 3, '#38d37b'],
              [(Math.PI * 4) / 3, Math.PI * 2, '#5b9bf0']
            ]
            for (const [a0, a1, col] of wheelArcs) {
              ctx.strokeStyle = col
              ctx.lineWidth = 2.2
              ctx.beginPath()
              ctx.arc(wx, wy, wr - 0.8, a0, a1)
              ctx.stroke()
            }
            ctx.restore()
            rightSafeX = wx - wr - 5
          }
        }

        // Lightweight top-left studio clapperboard icon for clips originating from Produce shots
        let labelStartX = x + (isSel ? 11 : 7)
        if (isStudioClip && cw >= 28) {
          const ix = x + 6
          const iy = y + 5
          ctx.save()
          ctx.fillStyle = 'rgba(12, 14, 20, 0.62)'
          ctx.beginPath()
          ctx.roundRect(ix - 1, iy - 1, 12, 11, 2.5)
          ctx.fill()
          ctx.strokeStyle = isOutdatedStudio ? '#fdba74' : '#f59e0b'
          ctx.lineWidth = 1.1
          ctx.beginPath()
          ctx.roundRect(ix + 0.5, iy + 3, 9, 5.5, 1)
          ctx.moveTo(ix + 0.5, iy + 3)
          ctx.lineTo(ix + 9.2, iy + 1)
          ctx.moveTo(ix + 3.2, iy + 2.4)
          ctx.lineTo(ix + 4.4, iy + 1.4)
          ctx.moveTo(ix + 6.2, iy + 1.7)
          ctx.lineTo(ix + 7.4, iy + 0.8)
          ctx.stroke()
          ctx.restore()
          labelStartX = x + 20
        }

        const availLabelW = Math.max(0, rightSafeX - labelStartX)
        if (availLabelW > 8) {
          ctx.save()
          ctx.beginPath()
          ctx.rect(labelStartX, y, availLabelW, 19)
          ctx.clip()
          ctx.fillStyle = '#F2F2F0'
          ctx.font = '500 11px "Segoe UI", sans-serif'
          ctx.fillText(label, labelStartX, y + 14)
          ctx.restore()
        }

        // Status badges: reversed / freeze / muted / speed / motion
        const badges: string[] = []
        if (c.reversed) badges.push('REV')
        if (c.freeze) badges.push('FRZ')
        if (c.gainDB <= -59.5 && (c.kind === 'audio' || c.kind === 'video')) badges.push('MUTE')
        if (Math.abs(c.speed - 1) > 0.02) badges.push(`${c.speed.toFixed(1)}×`)
        if (c.motion && (c.motion.in?.kind || c.motion.out?.kind || c.motion.loop?.kind)) badges.push('ANIM')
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

        // Selection border & JianYing white trim handles
        const trackLocked = Boolean(orderedTracks[row]?.locked)
        drawClipSelectionFrameStyled(ctx, domTheme, x, y, cw, ch, isPrimarySel, isSel, accent, clipStroke, trackLocked)

        // Interactive Fade-In / Fade-Out handles on hover or selection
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

      // Centered cross-seam Transition bowties (drawn unclipped across cut boundary)
      for (const c of project.clips) {
        if (!c.transitionIn || c.transitionIn.duration <= 0) continue
        const rowIdx = trackIndexById.get(c.trackID)
        if (rowIdx === undefined) continue
        const seamX = timeToX(c.start)
        const cw = Math.max(8, c.duration * pps)
        const y = tracksTop + rowIdx * rowHeight + 5
        const ch = rowHeight - 10
        const prevNeighbor = project.clips.find(
          (o) => o.id !== c.id && o.trackID === c.trackID && Math.abs(o.start + o.duration - c.start) <= 0.12
        )
        const halfW = Math.max(12, Math.min(cw * 0.45, c.transitionIn.duration * 0.5 * pps))
        const leftSpan = prevNeighbor ? Math.min(halfW, prevNeighbor.duration * pps * 0.45) : 0
        const bx = seamX - leftSpan
        const bw = leftSpan + halfW
        if (bx + bw < -4 || bx > w + 4) continue

        ctx.save()
        ctx.beginPath()
        ctx.roundRect(bx, y, bw, ch, 4)
        ctx.clip()
        ctx.fillStyle = 'rgba(255, 255, 255, 0.20)'
        ctx.fillRect(bx, y, bw, ch)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)'
        ctx.beginPath()
        ctx.moveTo(bx, y)
        ctx.lineTo(seamX, y + ch * 0.5)
        ctx.lineTo(bx, y + ch)
        ctx.closePath()
        ctx.fill()
        ctx.beginPath()
        ctx.moveTo(bx + bw, y)
        ctx.lineTo(seamX, y + ch * 0.5)
        ctx.lineTo(bx + bw, y + ch)
        ctx.closePath()
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)'
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let hx = -ch; hx < bw + ch; hx += 6) {
          ctx.moveTo(bx + hx, y + ch)
          ctx.lineTo(bx + hx + ch, y)
        }
        ctx.stroke()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
        ctx.lineWidth = 1.4
        ctx.beginPath()
        ctx.moveTo(bx + bw - 0.5, y)
        ctx.lineTo(bx + bw - 0.5, y + ch)
        ctx.stroke()
        const trTag = c.transitionIn.kind === 'dipToBlack' ? 'DIP' : c.transitionIn.kind === 'wipe' ? 'WIPE' : 'DIS'
        if (bw >= 22) {
          const pillW = Math.min(28, bw - 2)
          ctx.fillStyle = 'rgba(0,0,0,0.72)'
          ctx.fillRect(seamX - pillW * 0.5, y + ch - 14, pillW, 11)
          ctx.fillStyle = '#ffffff'
          ctx.font = '600 8.5px "Cascadia Mono", Consolas, monospace'
          ctx.fillText(trTag, seamX - pillW * 0.5 + 3, y + ch - 6)
        }
        ctx.restore()
      }

      // Empty timeline onboarding hint when no clips exist yet
      if (project.clips.length === 0) {
        const hintY = tracksTop + Math.min(orderedTracks.length * rowHeight * 0.5, 96)
        const hintText =
          language === 'zh-CN'
            ? '拖入媒体文件或文件夹至此，点击上方 + 标题 / + 色块，或按 Ctrl+K 启动 Magic AI'
            : 'Drop media or folders here, click + Title / + Solid, or press Ctrl+K for Magic AI'
        ctx.save()
        ctx.font = '500 12px "Segoe UI", sans-serif'
        const twHint = ctx.measureText(hintText).width + 32
        const hx = Math.max(16, (w - twHint) * 0.5)
        ctx.fillStyle = 'rgba(255,255,255,0.035)'
        ctx.strokeStyle = stroke
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        ctx.roundRect(hx, hintY - 16, twHint, 32, 8)
        ctx.fill()
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = textDim
        ctx.fillText(hintText, hx + 16, hintY + 4)
        ctx.restore()
      }

      // In / Out range mask + draggable endpoint handles on ruler
      if (project.inPoint !== undefined || project.outPoint !== undefined) {
        const rangeStart = project.inPoint ?? 0
        const rangeEnd = project.outPoint ?? projectDuration(project)
        const rx0 = Math.max(0, timeToX(rangeStart))
        const rx1 = Math.min(w, timeToX(rangeEnd))
        if (rx1 > rx0) {
          ctx.fillStyle = accent
          ctx.fillRect(rx0, 0, rx1 - rx0, 3)
        }
        ctx.fillStyle = 'rgba(0,0,0,0.34)'
        if (project.inPoint !== undefined) {
          const ix = Math.max(0, timeToX(project.inPoint))
          ctx.fillRect(0, RULER_H, ix, h - RULER_H)
          ctx.fillStyle = '#FFFFFF'
          ctx.fillRect(ix, 2, 3, RULER_H - 2)
          ctx.fillRect(ix, 2, 7, 3)
        }
        if (project.outPoint !== undefined) {
          const ox = timeToX(project.outPoint)
          ctx.fillStyle = 'rgba(0,0,0,0.34)'
          ctx.fillRect(ox, RULER_H, Math.max(0, w - ox), h - RULER_H)
          ctx.fillStyle = '#FFFFFF'
          ctx.fillRect(ox - 3, 2, 3, RULER_H - 2)
          ctx.fillRect(ox - 7, 2, 7, 3)
        }
      }

      // Markers (dedicated bottom ruler sub-row with collision-free clipped pills)
      drawRulerMarkers(ctx, project.markers, timeToX, w, 0, h, lane, textDim, stroke)
    }

    drawStatic()
    requestDynamicFrameRef.current()
    const obs = new ResizeObserver(() => {
      viewportBoxRef.current = null
      drawStatic()
    })
    if (wrapRef.current) obs.observe(wrapRef.current)
    return () => obs.disconnect()
  }, [project, waveforms, selectedClipId, selectedClipIds, selectedCaptionIds, transcriptsByPath, hoverClipId, stripMode, themeKey, pps, rowHeight, scrollX, imgVersion, showCaptionRow, language, outdatedStudioClipIds])

  // Demand-driven dynamic overlay + drag edge autoscroll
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
          const drag = dragRef.current

          // Edge autoscroll while dragging near viewport borders
          if (
            drag &&
            pointerLocalXRef.current !== null &&
            (drag.kind === 'move' ||
              drag.kind === 'trim-left' ||
              drag.kind === 'trim-right' ||
              drag.kind === 'marquee' ||
              drag.kind === 'scrub' ||
              drag.kind === 'marker' ||
              drag.kind === 'in-point' ||
              drag.kind === 'out-point')
          ) {
            const lx = pointerLocalXRef.current
            if (lx > w - AUTOSCROLL_ZONE_PX) {
              const speed = Math.min(18, 4 + ((lx - (w - AUTOSCROLL_ZONE_PX)) / AUTOSCROLL_ZONE_PX) * 14)
              setScrollXSafe((s) => s + speed)
            } else if (lx < AUTOSCROLL_ZONE_PX && scrollXRef.current > 0) {
              const speed = Math.min(18, 4 + ((AUTOSCROLL_ZONE_PX - lx) / AUTOSCROLL_ZONE_PX) * 14)
              setScrollXSafe((s) => Math.max(0, s - speed))
            }
          }

          // Marquee multi-select rectangle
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

          // Alt-drag clone ghost preview (supports single, linked A/V pair, or multi-select group)
          if (drag && drag.kind === 'move' && drag.altClone && drag.moved) {
            const ghosts = drag.cloneMoves.length > 0
              ? drag.cloneMoves
              : [{ clipId: drag.clipId, start: drag.cloneStart, trackID: drag.cloneTrackID, duration: drag.origDuration }]
            for (const g of ghosts) {
              const row = trackIndexById.get(g.trackID)
              if (row === undefined) continue
              const gx = timeToX(g.start)
              const gw = Math.max(16, g.duration * pps)
              const gy = tracksTop + row * rowHeight + 5
              const gh = rowHeight - 10
              ctx.save()
              ctx.fillStyle = 'rgba(91, 155, 240, 0.24)'
              ctx.strokeStyle = '#5b9bf0'
              ctx.lineWidth = 1.5
              ctx.setLineDash([4, 3])
              ctx.beginPath()
              ctx.roundRect(gx, gy, gw, gh, 6)
              ctx.fill()
              ctx.stroke()
              ctx.setLineDash([])
              if (g.clipId === drag.clipId) {
                ctx.fillStyle = '#ffffff'
                ctx.font = '600 10px "Cascadia Mono", Consolas, monospace'
                const countTag = ghosts.length > 1 ? ` (${ghosts.length})` : ''
                ctx.fillText(`+ Copy${countTag} @ ${g.start.toFixed(2)}s`, gx + 6, gy + 16)
              }
              ctx.restore()
            }
          }

          // C1 Caption row marquee selection rectangle
          if (drag && drag.kind === 'caption-marquee' && drag.active && showCaptionRow) {
            const x0 = Math.min(drag.startX, drag.curX)
            const mw = Math.abs(drag.curX - drag.startX)
            ctx.fillStyle = 'rgba(91, 155, 240, 0.22)'
            ctx.fillRect(x0, RULER_H + 2, mw, CAPTION_ROW_H - 4)
            ctx.strokeStyle = '#5b9bf0'
            ctx.lineWidth = 1.2
            ctx.strokeRect(x0 + 0.5, RULER_H + 2.5, mw, CAPTION_ROW_H - 5)
          }

          // Trim collision red blocker edges (trimBlockers)
          if (trimBlockersRef.current.length > 0) {
            ctx.save()
            ctx.strokeStyle = '#ff3b30'
            ctx.lineWidth = 2.6
            ctx.shadowColor = 'rgba(255, 59, 48, 0.85)'
            ctx.shadowBlur = 8
            for (const b of trimBlockersRef.current) {
              const bx = Math.round(b.x) + 0.5
              ctx.beginPath()
              ctx.moveTo(bx, b.y0)
              ctx.lineTo(bx, b.y1)
              ctx.stroke()
            }
            ctx.restore()
          }

          // Media bin / external file drag-over drop ghost preview (including top/bottom New Track drop zones)
          const ghost = dropGhostRef.current
          if (ghost) {
            const gx = timeToX(ghost.start)
            const gw = Math.max(18, ghost.duration * pps)
            if (ghost.newTrackKind) {
              const zoneY =
                ghost.newTrackKind === 'video'
                  ? tracksTop + 2
                  : tracksTop + orderedTracks.length * rowHeight - 20
              ctx.save()
              ctx.fillStyle = 'rgba(91, 155, 240, 0.22)'
              ctx.strokeStyle = '#5b9bf0'
              ctx.lineWidth = 1.5
              ctx.setLineDash([5, 3])
              ctx.beginPath()
              ctx.roundRect(6, zoneY, Math.max(120, w - 12), 20, 5)
              ctx.fill()
              ctx.stroke()
              ctx.setLineDash([])
              ctx.fillStyle = '#ffffff'
              ctx.font = '600 10.5px "Segoe UI", sans-serif'
              const ntLabel =
                ghost.newTrackKind === 'video'
                  ? language === 'zh-CN'
                    ? `+ 松手新建视频轨并放置 ${ghost.assetName} @ ${ghost.start.toFixed(2)}s`
                    : `+ Drop to create new Video Track for ${ghost.assetName} @ ${ghost.start.toFixed(2)}s`
                  : language === 'zh-CN'
                    ? `+ 松手新建音频轨并放置 ${ghost.assetName} @ ${ghost.start.toFixed(2)}s`
                    : `+ Drop to create new Audio Track for ${ghost.assetName} @ ${ghost.start.toFixed(2)}s`
              ctx.fillText(ntLabel, 14, zoneY + 13)
              ctx.restore()
            } else {
              const gy = tracksTop + ghost.trackRow * rowHeight + 5
              const gh = rowHeight - 10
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
          }

          // Floating pill for Fade / Gain / Transition drag
          if (drag && (drag.kind === 'fade-in' || drag.kind === 'fade-out' || drag.kind === 'gain' || drag.kind === 'transition')) {
            const c = project.clips.find((cl) => cl.id === drag.clipId)
            const row = c ? trackIndexById.get(c.trackID) : undefined
            if (c && row !== undefined) {
              const cx = timeToX(c.start)
              const cw = Math.max(8, c.duration * pps)
              let hx = cx + cw * 0.5
              let label = ''
              if (drag.kind === 'fade-in') {
                hx = cx + Math.min(cw - 8, drag.curFade * pps)
                label = `Fade In ${drag.curFade.toFixed(2)}s`
              } else if (drag.kind === 'fade-out') {
                hx = cx + cw - Math.min(cw - 8, drag.curFade * pps)
                label = `Fade Out ${drag.curFade.toFixed(2)}s`
              } else if (drag.kind === 'gain') {
                label = `${drag.curGainDB > 0 ? '+' : ''}${drag.curGainDB.toFixed(1)} dB`
              } else if (drag.kind === 'transition') {
                hx = cx + Math.min(cw * 0.5, drag.curDur * 0.5 * pps)
                label = `Trans ${drag.curDur.toFixed(2)}s`
              }
              const hy = tracksTop + row * rowHeight - 2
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

          // Snap indicator line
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
            ctx.strokeStyle = tool === 'blade' ? '#FFFFFF' : skimOn ? accent : 'rgba(255,255,255,0.42)'
            ctx.lineWidth = tool === 'blade' || skimOn ? 1.4 : 1
            ctx.beginPath()
            ctx.moveTo(sx, RULER_H)
            ctx.lineTo(sx, h)
            ctx.stroke()
          }

          // MagicShow / Performer live timeline marks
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
              const cy = tracksTop + row * rowHeight + 5
              const ch = rowHeight - 10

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
                const gy = gainDbToClipY(gainVal, cy, ch)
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

          // Sticky Ruler overlay when parent .timeline-body scrolls vertically (keeps ruler pinned to top of viewport)
          const stY = scrollTopRef.current
          if (stY > 0.5) {
            const pal = themePaletteRef.current ?? readThemePalette()
            ctx.save()
            ctx.fillStyle = pal.bg
            ctx.fillRect(0, stY, w, RULER_H)
            ctx.strokeStyle = pal.stroke
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(0, stY + RULER_H - 0.5)
            ctx.lineTo(w, stY + RULER_H - 0.5)
            ctx.stroke()

            const fpsSticky = Math.max(1, Math.round(project.fps || 30))
            const stickyTickBottom = stY + 18
            ctx.fillStyle = pal.textFaint
            ctx.font = '10px "Cascadia Mono", Consolas, monospace'
            if (pps >= 90) {
              const frameDur = 1 / fpsSticky
              const pxPerFrame = pps * frameDur
              const minorFrameStride = pxPerFrame >= 8 ? 1 : pxPerFrame >= 4 ? 2 : 5
              const majorFrameStride = pxPerFrame >= 16 ? 5 : pxPerFrame >= 8 ? 10 : Math.max(1, Math.round(fpsSticky / 2))
              const firstF = Math.max(0, Math.floor(xToTime(0) * fpsSticky))
              const lastF = Math.ceil(xToTime(w) * fpsSticky) + majorFrameStride
              for (let f = firstF; f <= lastF; f++) {
                const isSec = f % fpsSticky === 0
                const isMajor = isSec || f % majorFrameStride === 0
                if (!isMajor && f % minorFrameStride !== 0) continue
                const tx = Math.round(timeToX(f * frameDur)) + 0.5
                if (tx < -24 || tx > w + 24) continue
                ctx.strokeStyle = isSec ? pal.textDim : pal.stroke
                ctx.beginPath()
                ctx.moveTo(tx, stickyTickBottom - (isSec ? 8 : isMajor ? 6 : 3))
                ctx.lineTo(tx, stickyTickBottom)
                ctx.stroke()
                if (isMajor) {
                  const secWhole = Math.floor(f / fpsSticky)
                  const fRem = f % fpsSticky
                  const mins = Math.floor(secWhole / 60)
                  const secs = secWhole % 60
                  const lbl =
                    mins > 0
                      ? `${mins}:${String(secs).padStart(2, '0')}:${String(fRem).padStart(2, '0')}`
                      : `${String(secs).padStart(2, '0')}:${String(fRem).padStart(2, '0')}`
                  ctx.fillText(lbl, tx + 3, stY + 11)
                }
              }
            } else {
              const stepSec = pps >= 45 ? 1 : pps >= 20 ? 2 : pps >= 10 ? 5 : 10
              const firstTick = Math.floor(xToTime(0) / stepSec) * stepSec
              const endTime = xToTime(w) + stepSec
              for (let s = firstTick; s <= endTime; s += stepSec) {
                const tx = Math.round(timeToX(s)) + 0.5
                if (tx < -20 || tx > w + 20) continue
                ctx.strokeStyle = pal.stroke
                ctx.beginPath()
                ctx.moveTo(tx, stickyTickBottom - 6)
                ctx.lineTo(tx, stickyTickBottom)
                ctx.stroke()
                const mins = Math.floor(Math.max(0, s) / 60)
                const secs = Math.floor(Math.max(0, s) % 60)
                ctx.fillText(`${mins}:${String(secs).padStart(2, '0')}`, tx + 4, stY + 11)
              }
            }

            if (project.inPoint !== undefined || project.outPoint !== undefined) {
              const r0 = Math.max(0, timeToX(project.inPoint ?? 0))
              const r1 = Math.min(w, timeToX(project.outPoint ?? projectDuration(project)))
              if (r1 > r0) {
                ctx.fillStyle = accent
                ctx.fillRect(r0, stY, r1 - r0, 3)
              }
            }
            drawRulerMarkers(ctx, project.markers, timeToX, w, stY, stY + RULER_H, pal.lane, pal.textDim, pal.stroke)
            ctx.restore()
          }

          // Playhead flag + vertical line (pure white in JianYing theme)
          const px = Math.round(timeToX(playheadRef.current)) + 0.5
          if (px >= -12 && px <= w + 12) {
            const curDomTheme = typeof document !== 'undefined' ? document.documentElement.getAttribute('data-theme') ?? '' : ''
            drawPlayheadStyled(ctx, curDomTheme, px, stY, h, accent)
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
  }, [playheadRef, pps, rowHeight, scrollX, tool, skimOn, project, themeKey, isPlaying, magicMarksRef, showCaptionRow])

  const handleMouseDown = (e: React.MouseEvent): void => {
    if (e.button !== 0) return
    if (markerPopover) setMarkerPopover(null)
    if (captionPopover) setCaptionPopover(null)
    if (captionMenu) setCaptionMenu(null)
    if (gainPopover) setGainPopover(null)
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    pointerLocalXRef.current = x

    if (isYInRuler(y, scrollTopRef.current)) {
      // 1. Check In / Out ruler endpoint handles
      if (project.inPoint !== undefined && Math.abs(x - timeToX(project.inPoint)) <= 8) {
        dragRef.current = { kind: 'in-point' }
        return
      }
      if (project.outPoint !== undefined && Math.abs(x - timeToX(project.outPoint)) <= 8) {
        dragRef.current = { kind: 'out-point' }
        return
      }
      // 2. Check Marker flag hit
      for (const m of project.markers ?? []) {
        const mx = timeToX(m.time)
        if (Math.abs(x - mx) <= 9) {
          dragRef.current = { kind: 'marker', markerId: m.id, origTime: m.time, startX: e.clientX, moved: false }
          return
        }
      }
      // 3. Default ruler scrub
      dragRef.current = { kind: 'scrub' }
      onSeek(snapTime(xToTime(x)), true)
      return
    }

    // Check C1 Captions lane (block select + horizontal marquee selection)
    if (showCaptionRow && y < tracksTop) {
      const blk = hitTestCaptionBlock(x, y)
      if (blk) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          setSelectedCaptionIds((prev) => {
            const next = new Set(prev)
            if (next.has(blk.id)) next.delete(blk.id)
            else next.add(blk.id)
            return next
          })
        } else {
          setSelectedCaptionIds(new Set([blk.id]))
        }
        onSeek(blk.start, false)
      } else {
        setSelectedCaptionIds(new Set())
        dragRef.current = { kind: 'caption-marquee', startX: x, curX: x, active: false }
      }
      return
    }

    const hit = hitTestClip(x, y)
    if (tool === 'blade') {
      const cutTime = snapTime(xToTime(x))
      onSplitAt(cutTime, hit?.clip.id)
      return
    }

    if (tool === 'slip' && hit) {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      if (clipPlaysSource(hit.clip)) {
        const asset = hit.clip.assetID ? project.assets.find((a) => a.id === hit.clip.assetID) : undefined
        const span = clipSourceLength(hit.clip)
        dragRef.current = {
          kind: 'slip',
          clipId: hit.clip.id,
          startX: e.clientX,
          origSourceStart: hit.clip.sourceStart,
          sourceSpan: span,
          baseProject: project,
          assetPath: asset?.path ?? '',
          clipName: asset?.name ?? hit.clip.kind,
          moved: false,
          appliedAnyDelta: false
        }
        onSlipPreviewChange?.({
          clipId: hit.clip.id,
          assetPath: asset?.path ?? '',
          inSourceSec: hit.clip.sourceStart,
          outSourceSec: hit.clip.sourceStart + span,
          deltaSec: 0,
          clipName: asset?.name ?? hit.clip.kind
        })
      }
      return
    }

    if (!hit) {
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

    if (hit.edge === 'transition') {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      dragRef.current = {
        kind: 'transition',
        clipId: hit.clip.id,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        curDur: hit.clip.transitionIn?.duration ?? 0.5
      }
      return
    }

    if (hit.edge === 'gain-pill') {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      const rowIdx = trackIndexById.get(hit.clip.trackID) ?? 0
      setGainPopover({
        clipId: hit.clip.id,
        draftDb: hit.clip.gainDB.toFixed(1),
        x: Math.max(12, Math.min(rect.width - 170, x - 60)),
        y: tracksTop + rowIdx * rowHeight + 4
      })
      return
    }

    if (hit.edge === 'gain') {
      onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      dragRef.current = {
        kind: 'gain',
        clipId: hit.clip.id,
        origGainDB: hit.clip.gainDB,
        startY: e.clientY,
        curGainDB: hit.clip.gainDB
      }
      return
    }

    if (hit.edge === 'left') {
      const keepMulti = selectedClipIds.size > 1 && selectedClipIds.has(hit.clip.id)
      const seedIds = keepMulti ? selectedClipIds : new Set([hit.clip.id])
      if (!keepMulti) onSelectionChange(seedIds, hit.clip.id)
      const linkedIds = expandLinkedClipIds(project, seedIds)
      const trimGroup = project.clips
        .filter((c) => linkedIds.has(c.id))
        .map((c) => ({
          clipId: c.id,
          origStart: c.start,
          origDuration: c.duration,
          origSourceStart: c.sourceStart,
          speed: c.speed
        }))
      dragRef.current = {
        kind: 'trim-left',
        clipId: hit.clip.id,
        trackID: hit.clip.trackID,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        origSourceStart: hit.clip.sourceStart,
        speed: hit.clip.speed,
        startX: e.clientX,
        group: trimGroup
      }
      return
    }

    if (hit.edge === 'right') {
      const keepMulti = selectedClipIds.size > 1 && selectedClipIds.has(hit.clip.id)
      const seedIds = keepMulti ? selectedClipIds : new Set([hit.clip.id])
      if (!keepMulti) onSelectionChange(seedIds, hit.clip.id)
      const linkedIds = expandLinkedClipIds(project, seedIds)
      const trimGroup = project.clips
        .filter((c) => linkedIds.has(c.id))
        .map((c) => ({
          clipId: c.id,
          origStart: c.start,
          origDuration: c.duration,
          origSourceStart: c.sourceStart,
          speed: c.speed
        }))
      dragRef.current = {
        kind: 'trim-right',
        clipId: hit.clip.id,
        trackID: hit.clip.trackID,
        origStart: hit.clip.start,
        origDuration: hit.clip.duration,
        origSourceStart: hit.clip.sourceStart,
        speed: hit.clip.speed,
        startX: e.clientX,
        group: trimGroup
      }
      return
    }

    const wasAlreadyMulti = selectedClipIds.size > 1 && selectedClipIds.has(hit.clip.id)
    const rawActiveIds = wasAlreadyMulti ? selectedClipIds : new Set([hit.clip.id])
    if (!wasAlreadyMulti) {
      onSelectionChange(rawActiveIds, hit.clip.id)
    }
    const expandedIds = expandLinkedClipIds(project, rawActiveIds)
    if (carryOverlays && !e.altKey) {
      const carried = collectCarriedClipIds(project, expandedIds)
      for (const cid of carried) expandedIds.add(cid)
    }
    const group = project.clips
      .filter((c) => expandedIds.has(c.id))
      .map((c) => ({
        clipId: c.id,
        origStart: c.start,
        origTrackID: c.trackID,
        origDuration: c.duration,
        kind: c.kind
      }))

    dragRef.current = {
      kind: 'move',
      clipId: hit.clip.id,
      origStart: hit.clip.start,
      origTrackID: hit.clip.trackID,
      origDuration: hit.clip.duration,
      startX: e.clientX,
      moved: false,
      wasAlreadyMulti,
      altClone: e.altKey,
      cloneStart: hit.clip.start,
      cloneTrackID: hit.clip.trackID,
      group,
      cloneMoves: group.map((g) => ({
        clipId: g.clipId,
        start: g.origStart,
        trackID: g.origTrackID,
        duration: g.origDuration
      }))
    }
  }

  const handleDoubleClick = (e: React.MouseEvent): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top

    // Double-click C1 caption block -> open inline editor (writes override or word-level captionFixes)
    if (showCaptionRow && y >= RULER_H && y < tracksTop) {
      const blk = hitTestCaptionBlock(x, y)
      if (blk) {
        setCaptionPopover({
          block: blk,
          draftTime: blk.start.toFixed(2),
          draftText: blk.text,
          x: Math.max(12, Math.min(rect.width - 250, x))
        })
      }
      return
    }

    // Double-click audio clip gain line or GainPill -> reset gainDB to 0 dB
    const hit = hitTestClip(x, y)
    if (hit && (hit.edge === 'gain' || hit.edge === 'gain-pill')) {
      setGainPopover(null)
      onSetClipGainLive?.(hit.clip.id, 0)
      onCommitEdit()
    }
  }

  const handleMouseMove = (e: React.MouseEvent): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    pointerLocalXRef.current = x
    skimXRef.current = x
    requestDynamicFrameRef.current()

    const d = dragRef.current
    if (!d) {
      const inStickyRuler = y <= RULER_H || (y >= scrollTopRef.current && y <= scrollTopRef.current + RULER_H)
      // Skimming live preview (with optional real-time Audio Scrubbing when Shift+S is on); exclude sticky ruler band!
      if (skimOn && !isPlaying && !inStickyRuler && onSkimPreview) {
        const now = performance.now()
        if (now - lastSkimTsRef.current >= 55) {
          lastSkimTsRef.current = now
          onSkimPreview(xToTime(x), audioScrubOn)
        }
      }

      if (tool === 'blade') {
        setCursorStyle(BLADE_CURSOR)
        snapTime(xToTime(x))
        if (hoverClipId !== null) setHoverClipId(null)
      } else if (tool === 'slip') {
        const hit = hitTestClip(x, y)
        const nextHover = hit?.clip.id ?? null
        if (nextHover !== hoverClipId) setHoverClipId(nextHover)
        setCursorStyle(hit && clipPlaysSource(hit.clip) ? 'ew-resize' : 'default')
      } else if (inStickyRuler) {
        const nearInOut =
          (project.inPoint !== undefined && Math.abs(x - timeToX(project.inPoint)) <= 8) ||
          (project.outPoint !== undefined && Math.abs(x - timeToX(project.outPoint)) <= 8)
        const nearMarker = (project.markers ?? []).some((m) => Math.abs(x - timeToX(m.time)) <= 9)
        setCursorStyle(nearInOut ? 'ew-resize' : nearMarker ? 'grab' : 'pointer')
      } else if (showCaptionRow && y < tracksTop) {
        setCursorStyle(hitTestCaptionBlock(x, y) ? 'pointer' : 'default')
      } else {
        snapLineXRef.current = null
        const hit = hitTestClip(x, y)
        const nextHover = hit?.clip.id ?? null
        if (nextHover !== hoverClipId) setHoverClipId(nextHover)
        if (!hit) {
          setCursorStyle('default')
        } else if (hit.edge === 'gain-pill') {
          setCursorStyle('pointer')
        } else if (hit.edge === 'gain') {
          setCursorStyle('ns-resize')
        } else if (
          hit.edge === 'left' ||
          hit.edge === 'right' ||
          hit.edge === 'fade-in' ||
          hit.edge === 'fade-out' ||
          hit.edge === 'transition'
        ) {
          setCursorStyle('ew-resize')
        } else {
          setCursorStyle('grab')
        }
      }
      return
    }

    if (d.kind === 'caption-marquee') {
      d.curX = x
      if (!d.active && Math.abs(x - d.startX) > 4) d.active = true
      if (d.active) {
        const mx0 = Math.min(d.startX, d.curX)
        const mx1 = Math.max(d.startX, d.curX)
        const next = new Set<string>()
        for (const blk of dynamicCaptionBlocks) {
          const { cx, cw } = computeCaptionBlockBox(blk)
          if (cx + cw >= mx0 && cx <= mx1) next.add(blk.id)
        }
        setSelectedCaptionIds(next)
      }
      return
    }

    if (d.kind === 'scrub') {
      onSeek(snapTime(xToTime(x)), true)
      return
    }

    if (d.kind === 'in-point') {
      const t = snapTime(xToTime(x))
      const maxIn = project.outPoint !== undefined ? Math.max(0, project.outPoint - 0.1) : Infinity
      onLiveProject?.((prev) => ({ ...prev, inPoint: Math.min(maxIn, t) }))
      return
    }

    if (d.kind === 'out-point') {
      const t = snapTime(xToTime(x))
      const minOut = project.inPoint !== undefined ? project.inPoint + 0.1 : 0.1
      onLiveProject?.((prev) => ({ ...prev, outPoint: Math.max(minOut, t) }))
      return
    }

    if (d.kind === 'marker') {
      if (Math.abs(e.clientX - d.startX) > 3) d.moved = true
      if (d.moved) {
        const nextT = snapTime(Math.max(0, d.origTime + (e.clientX - d.startX) / pps))
        onLiveProject?.((prev) => ({
          ...prev,
          markers: (prev.markers ?? []).map((m) => (m.id === d.markerId ? { ...m, time: nextT } : m))
        }))
      }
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
          const cy0 = tracksTop + row * rowHeight + 5
          const cy1 = cy0 + rowHeight - 10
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

    if (d.kind === 'transition') {
      const rawDur = Math.max(0.08, (xToTime(x) - d.origStart) * 2)
      const clamped = Math.min(Math.min(4, d.origDuration * 0.9), Math.round(rawDur * 100) / 100)
      d.curDur = clamped
      onSetClipTransitionDurationLive?.(d.clipId, clamped)
      return
    }

    if (d.kind === 'gain') {
      const clip = project.clips.find((c) => c.id === d.clipId)
      const row = clip ? trackIndexById.get(clip.trackID) : undefined
      if (clip && row !== undefined) {
        const clipTop = tracksTop + row * rowHeight + 5
        const nextDb = clipYToGainDb(y, clipTop, rowHeight - 10)
        d.curGainDB = nextDb
        onSetClipGainLive?.(d.clipId, nextDb)
      }
      return
    }

    const dt = (e.clientX - d.startX) / pps
    if (d.kind === 'slip') {
      if (Math.abs(e.clientX - d.startX) > 2) d.moved = true
      // Dragging clip right slides source window earlier (standard NLE Slip convention)
      const res = slipProjectClip(d.baseProject, d.clipId, -dt)
      if (Math.abs(res.appliedDeltaSec) > 1e-5) {
        d.appliedAnyDelta = true
        onLiveProject?.(() => res.project)
      } else if (d.appliedAnyDelta) {
        // User slipped and then slid back to exact origin
        onLiveProject?.(() => d.baseProject)
      }
      const nextIn = Math.max(0, d.origSourceStart + res.appliedDeltaSec)
      const nextOut = nextIn + d.sourceSpan
      onSlipPreviewChange?.({
        clipId: d.clipId,
        assetPath: d.assetPath,
        inSourceSec: nextIn,
        outSourceSec: nextOut,
        deltaSec: res.appliedDeltaSec,
        clipName: d.clipName
      })
      return
    }
    if (d.kind === 'move') {
      if (Math.abs(e.clientX - d.startX) > 2) d.moved = true
      const exclude = d.altClone ? undefined : new Set(d.group.map((g) => g.clipId))
      const minOrig = Math.min(...d.group.map((g) => g.origStart))
      const snappedPrimary = snapTime(Math.max(0, d.origStart + dt), exclude)
      const appliedDt = Math.max(-minOrig, snappedPrimary - d.origStart)

      // Determine target track for primary clip (and any group peers on the same original track)
      const rowIdx = Math.floor((y - tracksTop) / rowHeight)
      let targetTrackID = d.origTrackID
      if (rowIdx >= 0 && rowIdx < orderedTracks.length) {
        const candTrack = orderedTracks[rowIdx]
        const clip = project.clips.find((c) => c.id === d.clipId)
        const needKind = clip?.kind === 'audio' ? 'audio' : 'video'
        if (candTrack.kind === needKind && !candTrack.locked) targetTrackID = candTrack.id
      }

      const computedMoves = d.group.map((g) => ({
        clipId: g.clipId,
        start: Math.max(0, g.origStart + appliedDt),
        trackID: g.origTrackID === d.origTrackID ? targetTrackID : g.origTrackID,
        duration: g.origDuration
      }))

      if (d.altClone) {
        d.cloneStart = Math.max(0, d.origStart + appliedDt)
        d.cloneTrackID = targetTrackID
        d.cloneMoves = computedMoves
        return
      }
      if (d.group.length > 1) {
        onMoveClips(computedMoves.map((m) => ({ clipId: m.clipId, start: m.start, trackID: m.trackID })))
      } else {
        onMoveOrTrimClip(d.clipId, Math.max(0, d.origStart + appliedDt), d.origDuration, -1, targetTrackID)
      }
    } else if (d.kind === 'trim-left') {
      const fq = isFrameQuantizeEnabled(project)
      const minDur = fq ? minFrameDuration(project.fps) : 0.1
      const effectiveSticky = stickyOn || (isMagneticTimelineEnabled(project) && project.videoTracks[0]?.id === d.trackID)
      const groupExclude = new Set(d.group.map((g) => g.clipId))
      let minAllowedDelta = -d.origStart
      let maxAllowedDelta = d.origDuration - minDur
      for (const g of d.group) {
        minAllowedDelta = Math.max(minAllowedDelta, -g.origStart)
        maxAllowedDelta = Math.min(maxAllowedDelta, g.origDuration - minDur)
      }
      const rawStart = Math.max(d.origStart + minAllowedDelta, Math.min(d.origStart + maxAllowedDelta, d.origStart + dt))
      const snappedStart = Math.max(
        d.origStart + minAllowedDelta,
        Math.min(d.origStart + maxAllowedDelta, snapTime(rawStart, groupExclude))
      )
      const delta = snappedStart - d.origStart

      const edits = d.group.map((g) => {
        const nextStart = Math.max(0, g.origStart + delta)
        const nextDur = Math.max(minDur, g.origDuration - delta)
        const nextSource = Math.max(0, g.origSourceStart + delta * g.speed)
        return { clipId: g.clipId, start: nextStart, duration: nextDur, sourceStart: nextSource }
      })
      if (onTrimClips) {
        onTrimClips(edits, effectiveSticky ? d.trackID : undefined, 'left')
      } else {
        const primaryEdit = edits.find((ed) => ed.clipId === d.clipId) ?? edits[0]
        if (primaryEdit) onMoveOrTrimClip(primaryEdit.clipId, primaryEdit.start, primaryEdit.duration, primaryEdit.sourceStart, '')
      }
      // Live source-frame trim preview in main viewer (respects reversed & SpeedRamp)
      if (onTrimSourcePreview) {
        const now = performance.now()
        if (now - lastTrimPreviewTsRef.current >= 50) {
          lastTrimPreviewTsRef.current = now
          const clip = project.clips.find((c) => c.id === d.clipId)
          const asset = clip?.assetID ? project.assets.find((a) => a.id === clip.assetID) : undefined
          if (clip && asset && asset.kind === 'video') {
            const virtualClip: Clip = { ...clip, start: d.origStart, duration: d.origDuration, sourceStart: d.origSourceStart }
            const previewSrc = clipDisplaySourceTimeAt(virtualClip, asset.duration, snappedStart)
            onTrimSourcePreview(asset, previewSrc, `${asset.name} IN ${previewSrc.toFixed(2)}s`)
          }
        }
      }
    } else if (d.kind === 'trim-right') {
      const fq = isFrameQuantizeEnabled(project)
      const minDur = fq ? minFrameDuration(project.fps) : 0.1
      const effectiveSticky = stickyOn || (isMagneticTimelineEnabled(project) && project.videoTracks[0]?.id === d.trackID)
      const groupExclude = new Set(d.group.map((g) => g.clipId))
      let minAllowedDelta = minDur - d.origDuration
      for (const g of d.group) {
        minAllowedDelta = Math.max(minAllowedDelta, minDur - g.origDuration)
      }
      const rawEnd = Math.max(d.origStart + d.origDuration + minAllowedDelta, d.origStart + d.origDuration + dt)
      let snappedEnd = Math.max(
        d.origStart + d.origDuration + minAllowedDelta,
        snapTime(rawEnd, groupExclude)
      )
      // Detect trim-right collision against adjacent next clip on the same track (when not sticky) and draw red blocker
      const blockers: Array<{ x: number; y0: number; y1: number }> = []
      if (!effectiveSticky) {
        let nextNeighborStart = Infinity
        for (const c of project.clips) {
          if (groupExclude.has(c.id) || c.trackID !== d.trackID) continue
          if (c.start >= d.origStart + d.origDuration - 0.02 && c.start < nextNeighborStart) {
            nextNeighborStart = c.start
          }
        }
        if (Number.isFinite(nextNeighborStart) && snappedEnd > nextNeighborStart) {
          snappedEnd = Math.max(d.origStart + minDur, nextNeighborStart)
          const rIdx = trackIndexById.get(d.trackID)
          if (rIdx !== undefined) {
            blockers.push({
              x: timeToX(nextNeighborStart),
              y0: tracksTop + rIdx * rowHeight + 2,
              y1: tracksTop + (rIdx + 1) * rowHeight - 2
            })
          }
        }
      }
      trimBlockersRef.current = blockers
      const delta = snappedEnd - (d.origStart + d.origDuration)
      const nextDur = Math.max(minDur, d.origDuration + delta)

      const edits = d.group.map((g) => ({
        clipId: g.clipId,
        start: g.origStart,
        duration: Math.max(minDur, g.origDuration + delta),
        sourceStart: -1
      }))
      if (onTrimClips) {
        onTrimClips(edits, effectiveSticky ? d.trackID : undefined, 'right')
      } else {
        const stickyDelta = effectiveSticky ? nextDur - d.origDuration : undefined
        onMoveOrTrimClip(d.clipId, d.origStart, nextDur, -1, '', stickyDelta)
      }
      if (onTrimSourcePreview) {
        const now = performance.now()
        if (now - lastTrimPreviewTsRef.current >= 50) {
          lastTrimPreviewTsRef.current = now
          const clip = project.clips.find((c) => c.id === d.clipId)
          const asset = clip?.assetID ? project.assets.find((a) => a.id === clip.assetID) : undefined
          if (clip && asset && asset.kind === 'video') {
            const virtualClip: Clip = { ...clip, start: d.origStart, duration: nextDur, sourceStart: d.origSourceStart }
            const outTimelineT = Math.max(d.origStart, d.origStart + nextDur - 0.04)
            const outSrc = clip.ramp
              ? clipDisplaySourceTimeAt(virtualClip, asset.duration, outTimelineT)
              : clipDisplaySourceTimeAt(
                  { ...virtualClip, sourceStart: d.origSourceStart },
                  asset.duration,
                  outTimelineT
                )
            // Keep clipSourceTimeAt referenced cleanly
            void clipSourceTimeAt
            onTrimSourcePreview(asset, outSrc, `${asset.name} OUT ${outSrc.toFixed(2)}s`)
          }
        }
      }
    }
  }

  const endDrag = (): void => {
    const d = dragRef.current
    if (d) {
      if (d.kind === 'slip') {
        onSlipPreviewChange?.(null)
        if (d.moved && d.appliedAnyDelta) onCommitEdit()
      } else if (d.kind === 'trim-left' || d.kind === 'trim-right') {
        onTrimSourcePreview?.(null, 0, '')
        trimBlockersRef.current = []
      }
      if (d.kind === 'slip') {
        // Already committed above
      } else if (d.kind === 'caption-marquee') {
        if (!d.active) {
          onSeek(snapTime(xToTime(d.startX)), false)
        }
      } else if (d.kind === 'marker') {
        if (d.moved) {
          onCommitEdit()
        } else {
          const wrapW = wrapRef.current?.clientWidth ?? 600
          const m = (project.markers ?? []).find((mk) => mk.id === d.markerId)
          if (m) {
            onSeek(m.time, false)
            setMarkerPopover({
              markerId: m.id,
              x: Math.max(12, Math.min(wrapW - 230, timeToX(m.time)))
            })
          }
        }
      } else if (d.kind === 'marquee') {
        if (!d.active) {
          if (!d.additive) onSelectionChange(new Set(), null)
          onSeek(snapTime(xToTime(d.startX)), true)
        }
      } else if (d.kind === 'move') {
        if (d.altClone && d.moved) {
          const moves = d.cloneMoves.length > 0
            ? d.cloneMoves.map((m) => ({ clipId: m.clipId, start: m.start, trackID: m.trackID }))
            : [{ clipId: d.clipId, start: d.cloneStart, trackID: d.cloneTrackID }]
          onAltCloneMove?.(moves)
        } else if (!d.moved && d.wasAlreadyMulti) {
          onSelectionChange(new Set([d.clipId]), d.clipId)
        } else if (d.moved) {
          onCommitEdit()
        }
      } else if (d.kind !== 'scrub') {
        onCommitEdit()
      }
    }
    dragRef.current = null
    pointerLocalXRef.current = null
    snapLineXRef.current = null
    trimBlockersRef.current = []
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
      setScrollXSafe(Math.max(0, anchorTime * nextPps - mouseX))
    } else {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
      setScrollXSafe((prev) => Math.max(0, prev + delta * 0.6))
    }
  }

  const handleContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    if (showCaptionRow && y >= RULER_H && y < tracksTop) {
      const blk = hitTestCaptionBlock(x, y)
      if (blk) {
        setSelectedCaptionIds(new Set([blk.id]))
        setCaptionMenu({
          block: blk,
          x: Math.max(12, Math.min(rect.width - 180, x)),
          y: tracksTop + 2
        })
      }
      return
    }
    if (y <= tracksTop) return
    const hit = hitTestClip(x, y, true)
    if (hit) {
      if (!selectedClipIds.has(hit.clip.id)) {
        onSelectionChange(new Set([hit.clip.id]), hit.clip.id)
      }
      onClipContextMenu?.(hit.clip, e.clientX, e.clientY)
      return
    }
    // Right-click empty track gap
    const rowIdx = Math.floor((y - tracksTop) / rowHeight)
    if (rowIdx >= 0 && rowIdx < orderedTracks.length) {
      onTrackGapContextMenu?.(orderedTracks[rowIdx].id, xToTime(x), e.clientX, e.clientY)
    }
  }

  const resolveDropTrack = (
    y: number,
    assetKind: MediaAsset['kind']
  ): { row: number; trackId: string; newTrackKind?: 'video' | 'audio' } | null => {
    const needKind = assetKind === 'audio' ? 'audio' : 'video'
    // Top / bottom drop zones create a brand-new video or audio track automatically
    if (needKind === 'video' && y >= tracksTop && y <= tracksTop + 14) {
      return { row: 0, trackId: '__new_video__', newTrackKind: 'video' }
    }
    const bottomEdge = tracksTop + orderedTracks.length * rowHeight
    if (needKind === 'audio' && y >= bottomEdge - 14) {
      return { row: Math.max(0, orderedTracks.length - 1), trackId: '__new_audio__', newTrackKind: 'audio' }
    }
    const rawRow = Math.floor((y - tracksTop) / rowHeight)
    if (rawRow >= 0 && rawRow < orderedTracks.length) {
      const cand = orderedTracks[rawRow]
      if (cand.kind === needKind && !cand.locked) {
        return { row: rawRow, trackId: cand.id }
      }
    }
    const idx = orderedTracks.findIndex((t) => t.kind === needKind && !t.locked)
    if (idx < 0) return null
    return { row: idx, trackId: orderedTracks[idx].id }
  }

  const handleDragOver = (e: React.DragEvent): void => {
    const hasAssetType =
      e.dataTransfer.types.includes('application/x-directcut-asset') ||
      e.dataTransfer.types.includes('application/x-directcut-assets')
    const hasStudioTake = e.dataTransfer.types.includes('application/x-directcut-studio-take')
    const hasGenerator = e.dataTransfer.types.includes('application/x-directcut-generator')
    const hasExternalFiles = e.dataTransfer.types.includes('Files')
    const dragAsset = draggingAssetRef.current
    if (!hasAssetType && !hasStudioTake && !hasGenerator && !dragAsset && !hasExternalFiles) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const snapped = snapTime(xToTime(x))
    const batch = draggingAssetsRef?.current ?? []
    const kind = dragAsset?.kind ?? 'video'
    const resolved = resolveDropTrack(y, kind)
    if (!resolved) {
      dropGhostRef.current = null
      return
    }
    const totalBatchDur =
      hasGenerator
        ? 3.0
        : hasStudioTake
          ? 4.0
          : batch.length > 1
            ? batch.reduce((s, a) => s + Math.max(0.5, a.duration || (a.kind === 'image' ? 4 : 5)), 0)
            : Math.max(0.5, dragAsset?.duration || (kind === 'image' ? 4 : 5))
    dropGhostRef.current = {
      assetName: hasGenerator
        ? 'Title / Solid'
        : hasStudioTake
          ? language === 'zh-CN'
            ? '制片生成片段'
            : 'Studio Take'
          : batch.length > 1
            ? `${batch.length} items`
            : dragAsset?.name ?? (hasExternalFiles ? 'External Media / LUT' : 'Media'),
      start: snapped,
      duration: totalBatchDur,
      trackRow: resolved.row,
      trackId: resolved.trackId,
      newTrackKind: resolved.newTrackKind
    }
    requestDynamicFrameRef.current()
  }

  const handleDragLeave = (): void => {
    dropGhostRef.current = null
    snapLineXRef.current = null
    requestDynamicFrameRef.current()
  }

  const handleDrop = (e: React.DragEvent): void => {
    const rect = wrapRef.current?.getBoundingClientRect()
    const computePos = (kind: MediaAsset['kind'] = 'video'): { startSec: number; trackId?: string } => {
      if (!rect) return { startSec: 0 }
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const startSec = snapTime(xToTime(x))
      const resolved = resolveDropTrack(y, kind)
      return { startSec, trackId: resolved?.trackId }
    }

    const studioTakeRaw = e.dataTransfer.getData('application/x-directcut-studio-take')
    if (studioTakeRaw) {
      e.preventDefault()
      e.stopPropagation()
      const pos = computePos('video')
      dropGhostRef.current = null
      snapLineXRef.current = null
      requestDynamicFrameRef.current()
      try {
        const parsed = JSON.parse(studioTakeRaw) as { shotId?: string; takeId?: string }
        if (parsed.shotId && parsed.takeId) {
          onDropStudioTakeAt?.(parsed.shotId, parsed.takeId, pos.startSec, pos.trackId)
        }
      } catch {
        // ignore malformed drag payload
      }
      return
    }

    const genKind = e.dataTransfer.getData('application/x-directcut-generator')
    if (genKind === 'text' || genKind === 'solid') {
      e.preventDefault()
      e.stopPropagation()
      const pos = computePos('video')
      dropGhostRef.current = null
      snapLineXRef.current = null
      requestDynamicFrameRef.current()
      onDropGeneratorAt?.(genKind, pos.startSec, pos.trackId)
      return
    }

    const multiRaw = e.dataTransfer.getData('application/x-directcut-assets')
    const singleId = e.dataTransfer.getData('application/x-directcut-asset') || draggingAssetRef.current?.id

    if (multiRaw) {
      e.preventDefault()
      e.stopPropagation()
      dropGhostRef.current = null
      snapLineXRef.current = null
      draggingAssetRef.current = null
      if (draggingAssetsRef) draggingAssetsRef.current = []
      requestDynamicFrameRef.current()
      try {
        const ids = JSON.parse(multiRaw) as string[]
        if (Array.isArray(ids) && ids.length > 0) {
          const first = project.assets.find((a) => a.id === ids[0])
          const pos = computePos(first?.kind ?? 'video')
          if (onDropAssetsAt) onDropAssetsAt(ids, pos.startSec, pos.trackId)
          else onDropAssetAt(ids[0], pos.startSec, pos.trackId)
        }
      } catch {
        // ignore
      }
      return
    }

    if (singleId) {
      e.preventDefault()
      e.stopPropagation()
      const asset = project.assets.find((a) => a.id === singleId) ?? draggingAssetRef.current
      const pos = computePos(asset?.kind ?? 'video')
      dropGhostRef.current = null
      snapLineXRef.current = null
      draggingAssetRef.current = null
      if (draggingAssetsRef) draggingAssetsRef.current = []
      requestDynamicFrameRef.current()
      onDropAssetAt(singleId, pos.startSec, pos.trackId)
      return
    }

    // External OS files / folders / .cube LUTs dropped directly onto timeline
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length > 0) {
      e.preventDefault()
      e.stopPropagation()
      dropGhostRef.current = null
      snapLineXRef.current = null
      requestDynamicFrameRef.current()
      const paths = files
        .map((f) => window.directCut?.getPathForFile(f) || (f as File & { path?: string }).path || '')
        .filter(Boolean)
      const roomFile = paths.find((p) => isSupportedProjectFilePath(p))
      if (roomFile) {
        onOpenExternalRoomFile?.(roomFile)
        return
      }
      const cubeFile = paths.find((p) => /\.cube$/i.test(p))
      if (cubeFile && onDropCubeOnClip) {
        const hit = rect ? hitTestClip(e.clientX - rect.left, e.clientY - rect.top) : null
        onDropCubeOnClip(hit?.clip.id ?? selectedClipId, cubeFile)
        return
      }
      if (paths.length > 0 && onDropExternalFilesAt) {
        const isAud = /\.(wav|mp3|aac|m4a|flac|ogg|opus)$/i.test(paths[0])
        const pos = computePos(isAud ? 'audio' : 'video')
        onDropExternalFilesAt(paths, pos.startSec, pos.trackId)
      }
    }
  }

  const activeMarker = markerPopover
    ? (project.markers ?? []).find((m) => m.id === markerPopover.markerId) ?? null
    : null

  const contentMinHeight = tracksTop + orderedTracks.length * rowHeight

  return (
    <div
      ref={wrapRef}
      data-testid="timeline-canvas-wrap"
      className="timeline-canvas-wrap"
      style={{ cursor: cursorStyle, minHeight: contentMinHeight }}
      onMouseDown={(e) => {
        handleMouseDown(e)
        requestDynamicFrameRef.current()
      }}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      onMouseMove={handleMouseMove}
      onMouseUp={endDrag}
      onMouseLeave={() => {
        skimXRef.current = null
        setHoverClipId(null)
        if (skimOn) onSkimPreview?.(null)
        endDrag()
      }}
      onWheel={handleWheel}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <canvas ref={staticCanvasRef} data-testid="timeline-canvas" />
      <canvas ref={dynamicCanvasRef} style={{ pointerEvents: 'none' }} />

      {/* Marker quick edit & jump popover */}
      {markerPopover && activeMarker && (
        <div
          className="tl-inline-popover"
          style={{ left: markerPopover.x, top: RULER_H + 4 }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="tl-inline-popover-head">
            <span className="mono" style={{ fontSize: 10.5, fontWeight: 600 }}>
              {wb.markerEditTitle} · {activeMarker.time.toFixed(2)}s
            </span>
            <button type="button" className="tool-btn" style={{ height: 18, padding: '0 5px' }} onClick={() => setMarkerPopover(null)}>
              ✕
            </button>
          </div>
          <input
            type="text"
            autoFocus
            className="inspector-input"
            placeholder={wb.markerNamePlaceholder}
            value={activeMarker.name}
            onChange={(e) => {
              const name = e.target.value
              onMutateProject?.((prev) => ({
                ...prev,
                markers: (prev.markers ?? []).map((m) => (m.id === activeMarker.id ? { ...m, name } : m))
              }))
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === 'Escape') setMarkerPopover(null)
            }}
          />
          <div className="tl-marker-tints">
            {MARKER_TINTS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`tl-marker-tint-dot ${activeMarker.tint === t.id ? 'active' : ''}`}
                style={{ background: t.color }}
                onClick={() =>
                  onMutateProject?.((prev) => ({
                    ...prev,
                    markers: (prev.markers ?? []).map((m) => (m.id === activeMarker.id ? { ...m, tint: t.id } : m))
                  }))
                }
              />
            ))}
            <button
              type="button"
              className="tool-btn danger-hover"
              style={{ marginLeft: 'auto', height: 20, fontSize: 10, padding: '0 6px' }}
              onClick={() => {
                onMutateProject?.((prev) => ({
                  ...prev,
                  markers: (prev.markers ?? []).filter((m) => m.id !== activeMarker.id)
                }))
                setMarkerPopover(null)
              }}
            >
              {wb.markerDelete}
            </button>
          </div>
          {(project.markers?.length ?? 0) > 1 && (
            <div className="tl-marker-jump-list">
              <div className="tl-marker-jump-title">{wb.markerAllList}</div>
              {[...(project.markers ?? [])]
                .sort((a, b) => a.time - b.time)
                .map((mk) => (
                  <button
                    key={mk.id}
                    type="button"
                    className={`tl-marker-jump-item ${mk.id === activeMarker.id ? 'active' : ''}`}
                    onClick={() => {
                      onSeek(mk.time, false)
                      setMarkerPopover({ markerId: mk.id, x: markerPopover.x })
                    }}
                  >
                    <span className="tl-marker-mini-dot" style={{ background: resolveMarkerTintColor(mk.tint) }} />
                    <span className="tl-marker-jump-name">{mk.name || 'Marker'}</span>
                    <span className="mono" style={{ opacity: 0.65 }}>{mk.time.toFixed(1)}s</span>
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {/* Inline GainPill direct numeric dB popover */}
      {gainPopover && (
        <div
          className="tl-inline-popover"
          style={{ left: gainPopover.x, top: gainPopover.y, width: 162 }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="tl-inline-popover-head">
            <span className="mono" style={{ fontSize: 10.5, fontWeight: 600 }}>
              {language === 'zh-CN' ? '片段增益 (dB)' : 'Clip Gain (dB)'}
            </span>
            <button type="button" className="tool-btn" style={{ height: 18, padding: '0 5px' }} onClick={() => setGainPopover(null)}>
              ✕
            </button>
          </div>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input
              type="number"
              autoFocus
              step={0.5}
              min={-60}
              max={12}
              className="inspector-input mono"
              style={{ flex: 1, minWidth: 0 }}
              value={gainPopover.draftDb}
              onChange={(e) => setGainPopover({ ...gainPopover, draftDb: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setGainPopover(null)
                } else if (e.key === 'Enter') {
                  const val = Number(gainPopover.draftDb)
                  if (Number.isFinite(val)) {
                    onSetClipGainLive?.(gainPopover.clipId, Math.max(-60, Math.min(12, val)))
                    onCommitEdit()
                  }
                  setGainPopover(null)
                }
              }}
            />
            <button
              type="button"
              className="tool-btn mono"
              style={{ height: 22, fontSize: 10, padding: '0 6px' }}
              onClick={() => {
                onSetClipGainLive?.(gainPopover.clipId, 0)
                onCommitEdit()
                setGainPopover(null)
              }}
            >
              0dB
            </button>
            <button
              type="button"
              className="tool-btn active"
              style={{ height: 22, fontSize: 10, padding: '0 7px' }}
              onClick={() => {
                const val = Number(gainPopover.draftDb)
                if (Number.isFinite(val)) {
                  onSetClipGainLive?.(gainPopover.clipId, Math.max(-60, Math.min(12, val)))
                  onCommitEdit()
                }
                setGainPopover(null)
              }}
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* C1 Caption block right-click context menu */}
      {captionMenu && (
        <div
          className="tl-inline-popover"
          style={{ left: captionMenu.x, top: captionMenu.y, width: 172, padding: 4, gap: 2 }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="insp-sec-menu-item"
            onClick={() => {
              const blk = captionMenu.block
              setCaptionMenu(null)
              setCaptionPopover({
                block: blk,
                draftTime: blk.start.toFixed(2),
                draftText: blk.text,
                x: captionMenu.x
              })
            }}
          >
            {language === 'zh-CN' ? '编辑词块 / 纠错词' : 'Edit Caption Block'}
          </button>
          <button
            type="button"
            className="insp-sec-menu-item"
            onClick={() => {
              void window.directCut?.copyText?.(captionMenu.block.text)
              setCaptionMenu(null)
            }}
          >
            {language === 'zh-CN' ? '复制字幕文字' : 'Copy Caption Text'}
          </button>
          <button
            type="button"
            className="insp-sec-menu-item"
            onClick={() => {
              onSeek(captionMenu.block.start, false)
              setCaptionMenu(null)
            }}
          >
            {language === 'zh-CN' ? '跳转播放头至此' : 'Jump Playhead Here'}
          </button>
          {captionMenu.block.source === 'override' && captionMenu.block.origTime !== undefined && (
            <button
              type="button"
              className="insp-sec-menu-item"
              style={{ color: '#ff6b5b' }}
              onClick={() => {
                const t = captionMenu.block.origTime!
                onMutateProject?.((prev) =>
                  prev.captions
                    ? {
                        ...prev,
                        captions: {
                          ...prev.captions,
                          overrides: (prev.captions.overrides ?? []).filter((o) => Math.abs(o.time - t) >= 1e-4)
                        }
                      }
                    : prev
                )
                setCaptionMenu(null)
              }}
            >
              {wb.capDeleteCue}
            </button>
          )}
        </div>
      )}

      {/* C1 Caption cue/block double-click inline editor popover (supports manual overrides & word-level assetCaptionFixes) */}
      {captionPopover && (
        <div
          className="tl-inline-popover"
          style={{ left: captionPopover.x, top: tracksTop + 4 }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="tl-inline-popover-head">
            <span className="mono" style={{ fontSize: 10.5, fontWeight: 600 }}>
              {captionPopover.block.source === 'transcript'
                ? language === 'zh-CN'
                  ? '词流纠错 (captionFixes)'
                  : 'Word Fix (captionFixes)'
                : wb.capEditTitle}
            </span>
            <button type="button" className="tool-btn" style={{ height: 18, padding: '0 5px' }} onClick={() => setCaptionPopover(null)}>
              ✕
            </button>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <input
              type="number"
              step={0.05}
              min={0}
              disabled={captionPopover.block.source === 'transcript'}
              className="inspector-input mono"
              style={{ width: 72 }}
              value={captionPopover.draftTime}
              onChange={(e) => setCaptionPopover({ ...captionPopover, draftTime: e.target.value })}
            />
            <input
              type="text"
              autoFocus
              className="inspector-input"
              style={{ flex: 1, minWidth: 0 }}
              value={captionPopover.draftText}
              onChange={(e) => setCaptionPopover({ ...captionPopover, draftText: e.target.value })}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return
                if (e.key === 'Escape') {
                  setCaptionPopover(null)
                } else if (e.key === 'Enter') {
                  const trimmed = captionPopover.draftText.trim()
                  if (captionPopover.block.source === 'transcript') {
                    const rawKey = (captionPopover.block.rawWords || captionPopover.block.text).trim()
                    if (rawKey && trimmed) {
                      onMutateProject?.((prev) => ({
                        ...prev,
                        captionFixes: { ...(prev.captionFixes ?? {}), [rawKey]: trimmed }
                      }))
                    }
                  } else {
                    const origT = captionPopover.block.origTime ?? captionPopover.block.start
                    const nextT = Math.max(0, Number(captionPopover.draftTime) || origT)
                    onMutateProject?.((prev) => {
                      if (!prev.captions) return prev
                      const nextOverrides = (prev.captions.overrides ?? [])
                        .map((o) =>
                          Math.abs(o.time - origT) < 1e-4 ? { time: nextT, text: trimmed || o.text } : o
                        )
                        .sort((a, b) => a.time - b.time)
                      return { ...prev, captions: { ...prev.captions, overrides: nextOverrides } }
                    })
                  }
                  setCaptionPopover(null)
                }
              }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
            {captionPopover.block.source === 'override' ? (
              <button
                type="button"
                className="tool-btn danger-hover"
                style={{ height: 21, fontSize: 10, padding: '0 8px' }}
                onClick={() => {
                  const origT = captionPopover.block.origTime ?? captionPopover.block.start
                  onMutateProject?.((prev) => {
                    if (!prev.captions) return prev
                    return {
                      ...prev,
                      captions: {
                        ...prev.captions,
                        overrides: (prev.captions.overrides ?? []).filter((o) => Math.abs(o.time - origT) >= 1e-4)
                      }
                    }
                  })
                  setCaptionPopover(null)
                }}
              >
                {wb.capDeleteCue}
              </button>
            ) : (
              <span style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                {captionPopover.block.start.toFixed(2)}s–{captionPopover.block.end.toFixed(2)}s
              </span>
            )}
            <button
              type="button"
              className="tool-btn active"
              style={{ height: 21, fontSize: 10, padding: '0 10px' }}
              onClick={() => {
                const trimmed = captionPopover.draftText.trim()
                if (captionPopover.block.source === 'transcript') {
                  const rawKey = (captionPopover.block.rawWords || captionPopover.block.text).trim()
                  if (rawKey && trimmed) {
                    onMutateProject?.((prev) => ({
                      ...prev,
                      captionFixes: { ...(prev.captionFixes ?? {}), [rawKey]: trimmed }
                    }))
                  }
                } else {
                  const origT = captionPopover.block.origTime ?? captionPopover.block.start
                  const nextT = Math.max(0, Number(captionPopover.draftTime) || origT)
                  onMutateProject?.((prev) => {
                    if (!prev.captions) return prev
                    const nextOverrides = (prev.captions.overrides ?? [])
                      .map((o) =>
                        Math.abs(o.time - origT) < 1e-4 ? { time: nextT, text: trimmed || o.text } : o
                      )
                      .sort((a, b) => a.time - b.time)
                    return { ...prev, captions: { ...prev.captions, overrides: nextOverrides } }
                  })
                }
                setCaptionPopover(null)
              }}
            >
              {wb.capSaveCue}
            </button>
          </div>
        </div>
      )}
    </div>
  )
})

TimelineCanvasInner.displayName = 'TimelineCanvas'

export const TimelineCanvas = React.memo(TimelineCanvasInner)
