// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

export const COMPARE_ZOOM_MIN = 50
export const COMPARE_ZOOM_MAX = 400
export const COMPARE_ZOOM_STEP = 25

export function clampCompareZoom(value: number): number {
  const normalized = Number.isFinite(value) ? Math.round(value) : 100
  return Math.max(COMPARE_ZOOM_MIN, Math.min(COMPARE_ZOOM_MAX, normalized))
}

export function stepCompareZoom(value: number, direction: number): number {
  const delta = direction > 0 ? COMPARE_ZOOM_STEP : direction < 0 ? -COMPARE_ZOOM_STEP : 0
  return clampCompareZoom(clampCompareZoom(value) + delta)
}
