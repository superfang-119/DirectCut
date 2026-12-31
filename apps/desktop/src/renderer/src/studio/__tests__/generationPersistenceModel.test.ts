// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { rememberVideoAssetImport, shouldRemovePendingVideoJob } from '../generationPersistenceModel.ts'

describe('Generated asset and history persistence policy', () => {
  it('remembers only successfully imported video paths', () => {
    const swept = new Set<string>()
    assert.equal(rememberVideoAssetImport(swept, 'C:/renders/Take.MP4', false), false)
    assert.equal(swept.size, 0)
    assert.equal(rememberVideoAssetImport(swept, 'C:/renders/Take.MP4', true), true)
    assert.deepEqual([...swept], ['c:/renders/take.mp4'])
  })

  it('keeps a completed job pending until its history write succeeds', () => {
    assert.equal(shouldRemovePendingVideoJob('completed', false), false)
    assert.equal(shouldRemovePendingVideoJob('completed', true), true)
    assert.equal(shouldRemovePendingVideoJob('failed', false), true)
    assert.equal(shouldRemovePendingVideoJob('cancelled', false), true)
    assert.equal(shouldRemovePendingVideoJob('running', false), false)
  })
})
