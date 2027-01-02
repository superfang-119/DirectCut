// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CAPTION_STYLE_PRESETS } from '../../../../shared/wave2Catalog.ts'
import { captionPresetCategory, captionPresetStyle, filterCaptionPresets } from '../captionLibraryModel.ts'

describe('Caption content library', () => {
  it('keeps 32 unique native and desktop presets in sync', () => {
    assert.equal(CAPTION_STYLE_PRESETS.length, 32)
    assert.equal(new Set(CAPTION_STYLE_PRESETS.map((preset) => preset.id)).size, 32)
    for (const id of ['creator_lower_third', 'podcast_voice', 'lecture_board', 'product_spotlight', 'lyric_stage', 'documentary_lower', 'live_commentary', 'minimal_subtitle', 'us_shorts_static']) {
      assert.ok(CAPTION_STYLE_PRESETS.some((preset) => preset.id === id), id)
    }
    const shorts = CAPTION_STYLE_PRESETS.find((preset) => preset.id === 'us_shorts_static')
    assert.ok(shorts)
    assert.equal(shorts.pillBg, false)
    assert.equal(shorts.motion, 'none')
    for (const id of ['source_han_modern', 'source_han_guofeng', 'source_han_mv', 'source_han_tech']) {
      assert.ok(CAPTION_STYLE_PRESETS.some((preset) => preset.id === id), id)
    }
  })

  it('filters by use case and bilingual text without losing real styles', () => {
    assert.equal(captionPresetCategory('product_spotlight'), 'commerce')
    assert.equal(captionPresetCategory('lyric_stage'), 'music')
    assert.equal(captionPresetCategory('default'), 'classic')
    assert.deepEqual(filterCaptionPresets(CAPTION_STYLE_PRESETS, 'commerce', '').map((preset) => preset.id), ['product_spotlight'])
    assert.ok(filterCaptionPresets(CAPTION_STYLE_PRESETS, 'all', '播客').some((preset) => preset.id === 'podcast_voice'))
    assert.deepEqual(filterCaptionPresets(CAPTION_STYLE_PRESETS, 'all', 'product').map((preset) => preset.id), ['product_spotlight'])
    assert.equal(filterCaptionPresets(CAPTION_STYLE_PRESETS, 'all', 'not-found').length, 0)
    const lecture = CAPTION_STYLE_PRESETS.find((preset) => preset.id === 'lecture_board')
    assert.ok(lecture)
    assert.equal(lecture.pillBg, true)
    assert.equal(captionPresetStyle(lecture).fontWeight, 600)
  })
})
