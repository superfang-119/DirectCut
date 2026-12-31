// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

const { IMAGE_PROMPT_CATEGORIES, IMAGE_PROMPT_EXAMPLES, filterImagePromptExamples } = await import('../../../../shared/imagePromptExamples.ts')

describe('Bundled image prompt examples', () => {
  it('provides a rich clean offline library with unique IDs and valid fields', () => {
    assert.ok(IMAGE_PROMPT_CATEGORIES.length >= 10)
    assert.ok(IMAGE_PROMPT_EXAMPLES.length >= 100)
    assert.equal(new Set(IMAGE_PROMPT_EXAMPLES.map((e) => e.id)).size, IMAGE_PROMPT_EXAMPLES.length)
    const catIds = new Set(IMAGE_PROMPT_CATEGORIES.map((c) => c.id))
    for (const item of IMAGE_PROMPT_EXAMPLES) {
      assert.ok(catIds.has(item.catId))
      assert.ok(['character', 'prop', 'scene'].includes(item.kind))
      assert.ok(item.prompt.length >= 60)
      assert.ok(/^https:\/\/yooai\.site\/zh-hans\/prompts\//.test(item.sourceUrl))
      assert.doesNotMatch(item.prompt, /[A-Za-z]:[\\/]/)
      assert.match(item.titleEn, /^[\x20-\x7E]+$/)
      assert.ok(item.titleZh.length > 0)
      assert.ok(item.aspectRatio.includes(':'))
    }
    for (const cat of IMAGE_PROMPT_CATEGORIES) {
      assert.ok(IMAGE_PROMPT_EXAMPLES.filter((e) => e.catId === cat.id).length >= 5)
    }
  })

  it('filters by category and searches across both titles and prompt body', () => {
    const portrait = filterImagePromptExamples(IMAGE_PROMPT_EXAMPLES, { catId: 'portrait', query: '' })
    assert.ok(portrait.length >= 5)
    assert.ok(portrait.every((e) => e.catId === 'portrait'))
    assert.equal(filterImagePromptExamples(IMAGE_PROMPT_EXAMPLES, { catId: 'all', query: '' }).length, IMAGE_PROMPT_EXAMPLES.length)

    const first = IMAGE_PROMPT_EXAMPLES[0]
    const needle = first.prompt.split(/\s+/)[0].toLowerCase()
    const hits = filterImagePromptExamples(IMAGE_PROMPT_EXAMPLES, { catId: 'all', query: needle })
    assert.ok(hits.some((h) => h.id === first.id))
    assert.deepEqual(filterImagePromptExamples(IMAGE_PROMPT_EXAMPLES, { catId: 'all', query: 'zzz_no_such_prompt_zzz' }), [])
  })
})
