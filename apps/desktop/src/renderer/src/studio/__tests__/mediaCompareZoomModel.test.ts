// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const { clampCompareZoom, stepCompareZoom } = await import('../components/mediaCompareZoomModel.ts')

describe('Media compare zoom model', () => {
  it('clamps zoom to 50%–400% and steps by 25% without overflow', () => {
    assert.equal(clampCompareZoom(0), 50)
    assert.equal(clampCompareZoom(500), 400)
    assert.equal(clampCompareZoom(Number.NaN), 100)
    assert.equal(stepCompareZoom(100, 1), 125)
    assert.equal(stepCompareZoom(100, -1), 75)
    assert.equal(stepCompareZoom(50, -1), 50)
    assert.equal(stepCompareZoom(400, 1), 400)
  })
})
