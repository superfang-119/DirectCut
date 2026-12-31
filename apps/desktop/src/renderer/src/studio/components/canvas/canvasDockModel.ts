// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export interface CanvasDockPositionInput {
  node: { x: number; y: number; width: number; height: number }
  pan: { x: number; y: number }
  zoom: number
  viewportWidth: number
  viewportHeight: number
  kind: string
}

export function calculateCanvasDockPosition(input: CanvasDockPositionInput): { left: number; top: number; width: number } {
  const safeVw = Math.max(360, input.viewportWidth || 960)
  const safeVh = Math.max(320, input.viewportHeight || 620)
  const width = Math.min(460, safeVw - 32)
  const estimatedHeight = input.kind === 'shot' ? 196 : 156
  const bottomReserve = 64
  const screenLeft = input.pan.x + input.node.x * input.zoom
  const screenRight = input.pan.x + (input.node.x + input.node.width) * input.zoom
  const screenTop = input.pan.y + input.node.y * input.zoom
  const screenBottom = input.pan.y + (input.node.y + input.node.height) * input.zoom
  const screenCenterX = (screenLeft + screenRight) / 2
  const screenCenterY = (screenTop + screenBottom) / 2
  const centeredLeft = Math.max(12, Math.min(Math.round(screenCenterX - width / 2), Math.max(12, safeVw - width - 12)))
  const clampedTop = (top: number) => Math.max(12, Math.min(Math.round(top), Math.max(12, safeVh - estimatedHeight - bottomReserve)))

  let left = centeredLeft
  let top = Math.round(screenBottom + 10)
  if (top + estimatedHeight > safeVh - bottomReserve) {
    top = Math.round(screenTop - estimatedHeight - 10)
  }
  if (top < 12) {
    const rightLeft = Math.round(screenRight + 12)
    const leftLeft = Math.round(screenLeft - width - 12)
    if (rightLeft + width <= safeVw - 12) left = rightLeft
    else if (leftLeft >= 12) left = leftLeft
    top = clampedTop(screenCenterY - estimatedHeight / 2)
  } else {
    top = clampedTop(top)
  }
  return { left, top, width }
}
