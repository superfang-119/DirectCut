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
