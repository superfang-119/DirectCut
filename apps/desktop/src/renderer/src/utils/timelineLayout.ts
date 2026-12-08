import type { Project, Track } from '../types/project'

export const RULER_H = 36
export const CAPTION_ROW_H = 30
export const TRACK_HEADER_W = 112
export const DEFAULT_ROW_H = 56
export const MIN_ROW_H = 36
export const MAX_ROW_H = 120
export const EDGE_HIT_PX = 7
export const FADE_HIT_PX = 9
export const SNAP_PX = 8
export const AUTOSCROLL_ZONE_PX = 36
export const CLIP_INSET_Y = 5

export interface TrackLayoutRow {
  track: Track
  rowIndex: number
  top: number
  bottom: number
  clipTop: number
  clipHeight: number
}

/**
 * Visual track order matching Editroom: Vn .. V1 (top video tracks first), then A1 .. An.
 */
export function orderedTracksForProject(project: Pick<Project, 'videoTracks' | 'audioTracks'>): Track[] {
  return [...[...project.videoTracks].reverse(), ...project.audioTracks]
}

export function tracksTopOffset(showCaptionRow: boolean): number {
  return RULER_H + (showCaptionRow ? CAPTION_ROW_H : 0)
}

export function timeToPixelX(timeSec: number, pps: number, scrollX: number): number {
  return timeSec * pps - scrollX
}

export function pixelXToTime(x: number, pps: number, scrollX: number): number {
  const safePps = Math.max(1e-3, pps)
  return Math.max(0, (x + scrollX) / safePps)
}

export function trackRowYBounds(
  rowIndex: number,
  showCaptionRow: boolean,
  rowHeight = DEFAULT_ROW_H
): { top: number; bottom: number; clipTop: number; clipHeight: number } {
  const safeRowH = Math.max(MIN_ROW_H, rowHeight)
  const top = tracksTopOffset(showCaptionRow) + rowIndex * safeRowH
  return {
    top,
    bottom: top + safeRowH,
    clipTop: top + CLIP_INSET_Y,
    clipHeight: Math.max(12, safeRowH - CLIP_INSET_Y * 2)
  }
}

export function computeTrackLayoutRows(
  tracks: Track[],
  showCaptionRow: boolean,
  rowHeight = DEFAULT_ROW_H
): TrackLayoutRow[] {
  return tracks.map((track, rowIndex) => {
    const b = trackRowYBounds(rowIndex, showCaptionRow, rowHeight)
    return {
      track,
      rowIndex,
      ...b
    }
  })
}

export function hitTestTrackAtY(
  y: number,
  tracks: Track[],
  showCaptionRow: boolean,
  rowHeight = DEFAULT_ROW_H
): { track: Track; rowIndex: number } | null {
  const top = tracksTopOffset(showCaptionRow)
  if (y < top || tracks.length === 0) return null
  const safeRowH = Math.max(MIN_ROW_H, rowHeight)
  const rowIndex = Math.floor((y - top) / safeRowH)
  if (rowIndex < 0 || rowIndex >= tracks.length) return null
  return { track: tracks[rowIndex], rowIndex }
}

export function isYInRuler(y: number, scrollTop = 0): boolean {
  return y <= RULER_H || (y >= scrollTop && y <= scrollTop + RULER_H)
}

export function isYInCaptionRow(y: number, showCaptionRow: boolean): boolean {
  if (!showCaptionRow) return false
  return y >= RULER_H && y < tracksTopOffset(true)
}

export function totalTimelineContentHeight(
  trackCount: number,
  showCaptionRow: boolean,
  rowHeight = DEFAULT_ROW_H
): number {
  const safeRowH = Math.max(MIN_ROW_H, rowHeight)
  return tracksTopOffset(showCaptionRow) + Math.max(1, trackCount) * safeRowH + 24
}

/**
 * 计算时间轴水平自动滚动目标：
 * - `'center'`（视频加载/跳转/选片）：目标在舒适可视区内返回 `null`，否则将其平滑移至约 32% 视口处。
 * - `'page'`（播放推进翻页）：仅当播放头临近右边界或越出左边界时向后翻页。
 */
export function computeFollowScrollX(
  targetTimeSec: number,
  pps: number,
  currentScrollX: number,
  viewportWidth: number,
  mode: 'center' | 'page' = 'center'
): number | null {
  if (viewportWidth <= 40 || pps <= 0 || !Number.isFinite(targetTimeSec)) return null
  const targetPx = Math.max(0, targetTimeSec) * pps
  if (mode === 'page') {
    const rightGuard = Math.min(64, viewportWidth * 0.1)
    if (targetPx >= currentScrollX && targetPx <= currentScrollX + viewportWidth - rightGuard) {
      return null
    }
    return Math.max(0, Math.round(targetPx - viewportWidth * 0.15))
  }
  const margin = Math.min(80, viewportWidth * 0.14)
  if (targetPx >= currentScrollX + margin && targetPx <= currentScrollX + viewportWidth - margin) {
    return null
  }
  return Math.max(0, Math.round(targetPx - viewportWidth * 0.32))
}

/**
 * 选出指定时间点上最应居中关注的轨道 ID（优先主视频轨 V1..Vn 的 video/image 片段）。
 */
export function pickActiveVisualTrackIdAtTime(
  project: Pick<Project, 'clips' | 'videoTracks' | 'audioTracks'>,
  timeSec: number
): string | null {
  const videoOrder = new Map<string, number>()
  project.videoTracks.forEach((t, i) => videoOrder.set(t.id, i))

  const coveringVisual = project.clips
    .filter(
      (c) =>
        (c.kind === 'video' || c.kind === 'image') &&
        c.start <= timeSec + 1e-4 &&
        c.start + c.duration >= timeSec - 1e-4
    )
    .sort((a, b) => (videoOrder.get(a.trackID) ?? 999) - (videoOrder.get(b.trackID) ?? 999))
  if (coveringVisual.length > 0) return coveringVisual[0].trackID

  const coveringAny = project.clips.find(
    (c) => c.start <= timeSec + 1e-4 && c.start + c.duration >= timeSec - 1e-4
  )
  if (coveringAny) return coveringAny.trackID

  const firstVisual = project.clips.find((c) => c.kind === 'video' || c.kind === 'image')
  if (firstVisual) return firstVisual.trackID

  return project.videoTracks[0]?.id ?? project.audioTracks[0]?.id ?? null
}

/**
 * 计算时间轴垂直自动滚动目标：目标轨道已完整在可视区内时返回 `null`，否则将其居中显示。
 */
export function computeFollowTrackScrollTop(
  trackID: string | null | undefined,
  project: Pick<Project, 'videoTracks' | 'audioTracks' | 'captions'>,
  rowHeight: number,
  currentScrollTop: number,
  viewportHeight: number
): number | null {
  if (!trackID || viewportHeight <= RULER_H + 20) return null
  const ordered = orderedTracksForProject(project)
  const rowIndex = ordered.findIndex((t) => t.id === trackID)
  if (rowIndex < 0) return null

  const showCaptionRow = Boolean(project.captions && !project.captions.hidden)
  const { top, bottom } = trackRowYBounds(rowIndex, showCaptionRow, rowHeight)
  const safeRowH = Math.max(MIN_ROW_H, rowHeight)
  if (top >= currentScrollTop + RULER_H && bottom <= currentScrollTop + viewportHeight) {
    return null
  }
  const offsetAbove = Math.max(0, (viewportHeight - RULER_H - safeRowH) * 0.35)
  return Math.max(0, Math.round(top - RULER_H - offsetAbove))
}
