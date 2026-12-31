// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

async function loadViewportModel() {
  return import('../components/canvas/canvasViewportModel.ts').catch(() => null)
}

describe('Canvas viewport model', () => {
  it('fits a measured card taller than the viewport', async () => {
    const model = await loadViewportModel()
    assert.ok(model?.calculateCanvasFitViewport, 'calculateCanvasFitViewport must be exported')
    const result = model.calculateCanvasFitViewport({
      nodes: [{ id: 'shot', x: 0, y: 0, width: 320, height: 689 }],
      viewportWidth: 1280,
      viewportHeight: 659,
      reservedBottom: 0
    })
    assert.ok(result.zoom <= 0.794)
    assert.ok(result.y <= 56)
    assert.ok(result.y + 689 * result.zoom <= 659 - 56)
  })

  it('reserves the parameter dock when fitting a selection', async () => {
    const model = await loadViewportModel()
    assert.ok(model?.calculateCanvasFitViewport, 'calculateCanvasFitViewport must be exported')
    const withoutDock = model.calculateCanvasFitViewport({
      nodes: [{ id: 'shot', x: 100, y: 80, width: 320, height: 420 }],
      viewportWidth: 1000,
      viewportHeight: 700,
      reservedBottom: 0
    })
    const withDock = model.calculateCanvasFitViewport({
      nodes: [{ id: 'shot', x: 100, y: 80, width: 320, height: 420 }],
      viewportWidth: 1000,
      viewportHeight: 700,
      reservedBottom: 180
    })
    assert.ok(withDock.zoom < withoutDock.zoom)
    assert.ok(withDock.y + 420 * withDock.zoom <= 700 - 180 - 56)
  })

  it('uses supplied measurements for offscreen nodes and negative coordinates', async () => {
    const model = await loadViewportModel()
    assert.ok(model?.calculateCanvasFitViewport, 'calculateCanvasFitViewport must be exported')
    const result = model.calculateCanvasFitViewport({
      nodes: [
        { id: 'left', x: -800, y: -500, width: 300, height: 600 },
        { id: 'right', x: 900, y: 200, width: 300, height: 700 }
      ],
      viewportWidth: 1000,
      viewportHeight: 700,
      reservedBottom: 0
    })
    assert.ok(result.zoom < 0.45)
    assert.ok(Number.isFinite(result.x))
    assert.ok(Number.isFinite(result.y))
  })

  it('returns a stable empty-canvas fallback', async () => {
    const model = await loadViewportModel()
    assert.ok(model?.calculateCanvasFitViewport, 'calculateCanvasFitViewport must be exported')
    assert.deepEqual(model.calculateCanvasFitViewport({
      nodes: [], viewportWidth: 1000, viewportHeight: 700, reservedBottom: 0
    }), { x: 24, y: 24, zoom: 0.92 })
  })

  it('clamps extremely large graphs to the minimum zoom', async () => {
    const model = await loadViewportModel()
    assert.ok(model?.calculateCanvasFitViewport, 'calculateCanvasFitViewport must be exported')
    const result = model.calculateCanvasFitViewport({
      nodes: [{ id: 'huge', x: 0, y: 0, width: 100000, height: 100000 }],
      viewportWidth: 1000,
      viewportHeight: 700,
      reservedBottom: 0
    })
    assert.equal(result.zoom, 0.08)
  })
})
