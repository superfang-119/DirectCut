// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { Viewport } from '@xyflow/react'

export interface CanvasFitNode {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export interface CanvasFitInput {
  nodes: CanvasFitNode[]
  viewportWidth: number
  viewportHeight: number
  reservedBottom: number
  padding?: number
  maxZoom?: number
}

export function calculateCanvasFitViewport(input: CanvasFitInput): Viewport {
  if (input.nodes.length === 0) return { x: 24, y: 24, zoom: 0.92 }
  const padding = input.padding ?? 56
  const availableHeight = Math.max(240, input.viewportHeight - input.reservedBottom)
  const minX = Math.min(...input.nodes.map((node) => node.x))
  const minY = Math.min(...input.nodes.map((node) => node.y))
  const maxX = Math.max(...input.nodes.map((node) => node.x + node.width))
  const maxY = Math.max(...input.nodes.map((node) => node.y + node.height))
  const zoom = Math.max(0.08, Math.min(
    input.maxZoom ?? 1.2,
    (input.viewportWidth - padding * 2) / Math.max(1, maxX - minX),
    (availableHeight - padding * 2) / Math.max(1, maxY - minY)
  ))
  return {
    x: Math.round(input.viewportWidth / 2 - (minX + maxX) * zoom / 2),
    y: Math.round(availableHeight * 0.46 - (minY + maxY) * zoom / 2),
    zoom: Number(zoom.toFixed(3))
  }
}
