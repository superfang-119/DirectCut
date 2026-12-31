// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

async function loadDockModel() {
  return import('../components/canvas/canvasDockModel.ts').catch(() => null)
}

describe('Canvas parameter dock placement', () => {
  it('places the dock below the node when there is room', async () => {
    const model = await loadDockModel()
    assert.ok(model?.calculateCanvasDockPosition, 'calculateCanvasDockPosition must be exported')
    const result = model.calculateCanvasDockPosition({
      node: { x: 100, y: 100, width: 280, height: 180 },
      pan: { x: 0, y: 0 }, zoom: 1, viewportWidth: 1000, viewportHeight: 700, kind: 'shot'
    })
    assert.equal(result.top, 290)
    assert.equal(result.width, 460)
  })

  it('uses a non-overlapping side when a tall node leaves no vertical room', async () => {
    const model = await loadDockModel()
    assert.ok(model?.calculateCanvasDockPosition, 'calculateCanvasDockPosition must be exported')
    const result = model.calculateCanvasDockPosition({
      node: { x: 500, y: 40, width: 300, height: 689 },
      pan: { x: 500, y: 0 }, zoom: 0.874, viewportWidth: 1220, viewportHeight: 660, kind: 'shot'
    })
    assert.ok(result.left + result.width <= 500 + 500 * 0.874)
    assert.ok(result.top >= 12)
    assert.ok(result.top + 196 <= 660 - 64)
  })

  it('uses the right side when it has room', async () => {
    const model = await loadDockModel()
    assert.ok(model?.calculateCanvasDockPosition, 'calculateCanvasDockPosition must be exported')
    const result = model.calculateCanvasDockPosition({
      node: { x: 20, y: 40, width: 300, height: 689 },
      pan: { x: 0, y: 0 }, zoom: 0.874, viewportWidth: 1220, viewportHeight: 660, kind: 'shot'
    })
    assert.ok(result.left >= 20 + 300 * 0.874)
    assert.ok(result.left + result.width <= 1220 - 12)
  })
})
