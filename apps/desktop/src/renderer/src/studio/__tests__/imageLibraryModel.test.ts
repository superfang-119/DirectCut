// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ImageLibraryAssetLike } from '../../../../shared/imageLibraryModel'

const {
  filterImageLibraryAssets,
  getDefaultImageResolutionTierForModel,
  isImageLibraryAsset,
  isGeneratedImageAsset,
  isCanvasCliImageModel,
  pickPreferredImageModelId
} = await import('../../../../shared/imageLibraryModel.ts')

describe('Image library pure model', () => {
  const items: ImageLibraryAssetLike[] = [
    { id: 'c1', name: 'Hero', kind: 'character', filePath: '/tmp/hero.png', prompt: 'Sunlit hero portrait' },
    { id: 's1', name: 'Cafe', kind: 'scene', filePath: '/tmp/cafe.jpg', prompt: 'Morning cafe street', tags: ['model:h3_image', 'task:t2i'] },
    { id: 'p1', name: 'Cup', kind: 'prop', filePath: '/tmp/cup.webp' },
    { id: 'v1', name: 'Clip', kind: 'scene', filePath: '/tmp/clip.mp4' },
    { id: 'a1', name: 'Voice', kind: 'audio', filePath: '/tmp/voice.wav' },
    { id: 'r1', name: 'Model', kind: 'refmod', filePath: '/tmp/rm.safetensors' },
    { id: 'g1', name: 'Mesh', kind: 'prop', filePath: '/tmp/mesh.glb' }
  ]

  it('classifies only real image assets (no audio, video, refmod or 3D files)', () => {
    assert.equal(isImageLibraryAsset(items[0]), true)
    assert.equal(isImageLibraryAsset(items[3]), false)
    assert.equal(isImageLibraryAsset(items[4]), false)
    assert.equal(isImageLibraryAsset(items[5]), false)
    assert.equal(isImageLibraryAsset(items[6]), false)
  })

  it('distinguishes AI generated images via model/task tags', () => {
    assert.equal(isGeneratedImageAsset(items[1]), true)
    assert.equal(isGeneratedImageAsset(items[0]), false)
  })

  it('filters by kind, source and case-insensitive name/prompt query', () => {
    const base = { query: '', kind: 'all' as const, source: 'all' as const, sort: 'recent' as const }
    assert.deepEqual(filterImageLibraryAssets(items, base).map((x) => x.id), ['p1', 's1', 'c1'])
    assert.deepEqual(filterImageLibraryAssets(items, { ...base, kind: 'scene' }).map((x) => x.id), ['s1'])
    assert.deepEqual(filterImageLibraryAssets(items, { ...base, source: 'generated' }).map((x) => x.id), ['s1'])
    assert.deepEqual(filterImageLibraryAssets(items, { ...base, source: 'imported' }).map((x) => x.id).sort(), ['c1', 'p1'])
    assert.deepEqual(filterImageLibraryAssets(items, { ...base, query: 'MORNING CAFE' }).map((x) => x.id), ['s1'])
  })

  it('sorts by name when requested', () => {
    const sorted = filterImageLibraryAssets(items, { query: '', kind: 'all', source: 'all', sort: 'name' })
    assert.deepEqual(sorted.map((x) => x.name), ['Cafe', 'Cup', 'Hero'])
  })

  it('defaults h3_image to 4k, canvas_cli to 2k and other models to 1k', () => {
    assert.equal(getDefaultImageResolutionTierForModel('h3_image'), '4k')
    assert.equal(getDefaultImageResolutionTierForModel('canvas_cli'), '2k')
    assert.equal(getDefaultImageResolutionTierForModel('canvas_cli_5_0_pro'), '2k')
    assert.equal(getDefaultImageResolutionTierForModel('canvas_cli_5_0_lite'), '2k')
    assert.equal(getDefaultImageResolutionTierForModel('ideogram_4_6'), '1k')
    assert.equal(getDefaultImageResolutionTierForModel('custom'), '1k')
  })

  it('picks an available preferred image model without forcing unavailable ones', () => {
    assert.equal(pickPreferredImageModelId([{ id: 'ideogram_4_6', available: true }, { id: 'h3_image', available: true }]), 'h3_image')
    assert.equal(pickPreferredImageModelId([{ id: 'ideogram_4_6', available: true }, { id: 'h3_image', available: false }]), 'ideogram_4_6')
    assert.equal(pickPreferredImageModelId([]), undefined)
    assert.equal(pickPreferredImageModelId(null), undefined)
  })
})
