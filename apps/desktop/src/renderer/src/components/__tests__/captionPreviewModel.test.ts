// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  activeCaptionWordIndex,
  canMergeCaptionOverrides,
  captionOverrideEnd,
  captionOverrideKey,
  captionWordAtTime,
  captionWords,
  captionWordsForPreview
} from '../captionPreviewModel.ts'

describe('Caption preview model', () => {
  it('uses an explicit end and preserves legacy duration fallbacks', () => {
    const overrides = [
      { time: 1, end: 4, text: 'First' },
      { time: 5, text: 'Second' },
      { time: 8, text: 'Third' }
    ]
    assert.equal(captionOverrideEnd(overrides, 0), 4)
    assert.equal(captionOverrideEnd(overrides, 1), 8)
    assert.equal(captionOverrideEnd(overrides, 2), 11.5)
    assert.throws(() => captionOverrideEnd(overrides, -1), /index/)
  })

  it('splits Latin words and CJK glyphs without losing whitespace', () => {
    assert.deepEqual(captionWords('Hello 字幕 test'), ['Hello', ' ', '字', '幕', ' ', 'test'])
    assert.deepEqual(captionWords('  A\nB  '), ['  ', 'A', '\n', 'B', '  '])
    assert.deepEqual(captionWords(''), [])
  })

  it('clamps the active word at both ends and handles empty text', () => {
    const words = captionWords('A B C')
    assert.equal(activeCaptionWordIndex(words, -0.1), 0)
    assert.equal(activeCaptionWordIndex(words, 0.5), 2)
    assert.equal(activeCaptionWordIndex(words, 1), words.length - 1)
    assert.equal(activeCaptionWordIndex(words, 2), words.length - 1)
    assert.equal(activeCaptionWordIndex([], 0.5), -1)
  })

  it('uses stable IDs with deterministic legacy keys', () => {
    assert.equal(captionOverrideKey({ id: 'cap_a', time: 2, text: 'A' }, 0), 'cap_a')
    assert.equal(captionOverrideKey({ time: 2, text: 'A' }, 0), 'override:0:2.000')
  })

  it('uses real word intervals and preserves local style metadata', () => {
    const words = [
      { start: 1, end: 2, text: 'Alpha' },
      { start: 3, end: 4, text: 'beta', color: '#FF0000FF', fontWeight: 750, fontScale: 1.4 }
    ]
    assert.equal(captionWordAtTime(words, 0.5), -1)
    assert.equal(captionWordAtTime(words, 1.5), 0)
    assert.equal(captionWordAtTime(words, 2.5), -1)
    assert.equal(captionWordAtTime(words, 3.25), 1)
    assert.equal(captionWordAtTime(words, 4), -1)
    assert.equal(captionWordsForPreview('ignored', 0, 8, words), words)
    assert.equal(captionWordsForPreview('A B', 1, 3)[1].text, ' ')
    assert.equal(captionWordsForPreview('A B', 1, 3)[2].start, 1 + 4 / 3)
  })

  it('allows only unique consecutive selected captions to merge', () => {
    const overrides = [
      { id: 'a', time: 0, text: 'A' },
      { id: 'b', time: 1, text: 'B' },
      { id: 'c', time: 2, text: 'C' }
    ]
    assert.equal(canMergeCaptionOverrides(overrides, ['a', 'b']), true)
    assert.equal(canMergeCaptionOverrides(overrides, ['a', 'c']), false)
    assert.equal(canMergeCaptionOverrides(overrides, ['a', 'a']), false)
    assert.equal(canMergeCaptionOverrides(overrides, ['a', 'missing']), false)
    assert.equal(canMergeCaptionOverrides(overrides, ['a']), false)
  })
})
