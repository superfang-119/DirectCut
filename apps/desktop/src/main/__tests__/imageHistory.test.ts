// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL
    ) {
      const baseDir = dirname(fileURLToPath(context.parentURL))
      const tsCandidate = resolve(baseDir, `${specifier}.ts`)
      if (existsSync(tsCandidate)) {
        return { url: pathToFileURL(tsCandidate).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  }
})

const {
  buildImageAssetReuseForm,
  buildImageHistoryEntry,
  buildUpscaleHistoryEntry,
  filterImageHistory,
  formatImageHistoryModelLabel,
  sanitizeImageHistoryEntry,
  formatWallTimeTag,
  parseAssetWallSeconds,
  upsertImageHistoryEntry,
  IMAGE_HISTORY_CHANGED_EVENT
} = await import('../../shared/imageHistoryModel')
const { ImageHistoryStore } = await import('../imageHistoryStore')

describe('Image generation history model and atomic store', () => {
  const params = {
    kind: 'scene',
    name: 'MorningCafe',
    prompt: 'A sunlit cafe corner with warm wood and soft shadows',
    task: 't2i',
    model: 'h3_image',
    resolution: '4k',
    aspectRatio: '16:9',
    width: 3840,
    height: 2176,
    steps: 8,
    seed: 123456,
    sampler: 'euler',
    cfg: 1.1,
    refAssetIds: ['ref1', 'ref2']
  }

  it('builds full parameter snapshots for exact restore and normalizes tasks', () => {
    const e = buildImageHistoryEntry({
      params,
      result: { assetId: 'a1', outputPath: '/tmp/out.png', wallSec: 3.42, model: 'h3_image' },
      now: 1000,
      id: 'h1'
    })
    assert.equal(e.task, 't2i')
    assert.equal(e.form.prompt, params.prompt)
    assert.equal(e.form.width, 3840)
    assert.equal(e.form.seed, 123456)
    assert.equal(e.form.steps, 8)
    assert.equal(e.form.cfg, 1.1)
    assert.deepEqual(e.form.refAssetIds, ['ref1', 'ref2'])

    const inpaint = buildImageHistoryEntry({ params: { ...params, task: 'inpaint' }, result: { assetId: 'a2', outputPath: '/tmp/in.png' }, sourceImagePath: '/tmp/src.png' })
    assert.equal(inpaint.task, 'inpaint')
    assert.equal(inpaint.form.taskTab, 'edit')
    assert.equal(inpaint.form.editSubMode, 'inpaint')
    assert.equal(inpaint.sourceImagePath, '/tmp/src.png')
    assert.equal(IMAGE_HISTORY_CHANGED_EVENT.length > 0, true)
  })

  it('builds exact generator forms from generated and imported library assets', () => {
    assert.equal(typeof buildImageAssetReuseForm, 'function')
    const generated = buildImageAssetReuseForm({
      id: 'gen1', name: 'CafeWide', kind: 'scene', prompt: 'Warm cafe wide shot', width: 1920, height: 1080,
      tags: ['model:h3_image', 'task:t2i']
    })
    assert.equal(generated.prompt, 'Warm cafe wide shot')
    assert.equal(generated.modelId, 'h3_image')
    assert.equal(generated.taskTab, 't2i')
    assert.equal(generated.sourceAssetId, '')
    assert.equal(generated.aspectRatio, '16:9')
    assert.equal(generated.resolutionTier, 'custom')
    assert.equal(generated.width, 1920)
    assert.equal(generated.height, 1080)

    const inpaint = buildImageAssetReuseForm({
      id: 'edit1', name: 'PosterEdit', kind: 'prop', prompt: 'Botanical poster', width: 1024, height: 1536,
      tags: ['model:h3_image', 'task:inpaint']
    })
    assert.equal(inpaint.taskTab, 'edit')
    assert.equal(inpaint.editSubMode, 'inpaint')
    assert.equal(inpaint.sourceAssetId, 'edit1')
    assert.equal(inpaint.aspectRatio, '2:3')

    const imported = buildImageAssetReuseForm({ id: 'local1', name: 'Local', kind: 'character', prompt: 'Imported portrait', width: 0, height: 0, tags: [] })
    assert.equal(imported.taskTab, 't2i')
    assert.equal(imported.sourceAssetId, '')
    assert.equal(imported.width, 2880)
    assert.equal(imported.height, 2880)
  })

  it('builds upscale records linked to their original source for before/after compare', () => {
    const up = buildUpscaleHistoryEntry({
      sourceAsset: { id: 's1', filePath: '/tmp/orig.png', width: 512, height: 512, prompt: 'coffee' },
      result: { assetId: 's2', outputPath: '/tmp/up.png', width: 1024, height: 1024 },
      engine: 'relayvsr_x2',
      id: 'up1'
    })
    assert.equal(up.task, 'upscale')
    assert.equal(up.sourceImagePath, '/tmp/orig.png')
    assert.equal(up.width, 1024)
    assert.equal(formatImageHistoryModelLabel('relayvsr_x2'), 'RelayVSR 2×')
  })

  it('filters by task, favorites and query, and preserves favorites under capacity pressure', () => {
    const e1 = buildImageHistoryEntry({ params, result: { assetId: '1', outputPath: '/tmp/1.png' }, id: 'e1', now: 100 })
    const e2 = buildImageHistoryEntry({ params: { ...params, prompt: 'Night neon portrait' }, result: { assetId: '2', outputPath: '/tmp/2.png' }, id: 'e2', now: 200 })
    const e3 = buildUpscaleHistoryEntry({ sourceAsset: { id: '1', filePath: '/tmp/1.png' }, result: { assetId: '3', outputPath: '/tmp/3.png' }, engine: 'relayvsr_x2', id: 'e3', now: 300 })
    assert.equal(filterImageHistory([e3, e2, e1], { task: 'upscale', query: '', favoriteOnly: false }).length, 1)
    assert.equal(filterImageHistory([e3, e2, e1], { task: 'all', query: 'night neon', favoriteOnly: false })[0].id, 'e2')

    const capped = upsertImageHistoryEntry([{ ...e1, favorite: true }, e2], e3, 2)
    assert.equal(capped.length, 2)
    assert.ok(capped.some((item) => item.id === 'e1'), 'favorite survives capacity trim')
    assert.ok(capped.some((item) => item.id === 'e3'), 'newest entry inserted')

    assert.equal(formatWallTimeTag(3.456), 'wall:3.46s')
    assert.equal(parseAssetWallSeconds(['ai_generated', 'wall:3.46s']), 3.46)
    assert.equal(parseAssetWallSeconds(['model:h3_image']), 0)
    assert.equal(sanitizeImageHistoryEntry({ id: 'bad' }), null)
    assert.notEqual(sanitizeImageHistoryEntry(e1), null)
  })

  it('persists add, favorite, remove and clear atomically across fresh JSON store instances without deleting media files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-img-history-test-'))
    const opts = { forceJson: true }
    try {
      const storePath = join(dir, 'history.json')
      const mediaPath = join(dir, 'keep_me.png')
      writeFileSync(mediaPath, 'PNGDATA')
      const store = new ImageHistoryStore(storePath, 200, opts)
      assert.equal(store.getBackend(), 'json')
      assert.deepEqual(store.list(), [])

      const e1 = buildImageHistoryEntry({ params, result: { assetId: 'm1', outputPath: mediaPath }, now: 1000, id: 'persist1' })
      store.add(e1)
      assert.equal(new ImageHistoryStore(storePath, 200, opts).list().length, 1)

      store.setFavorite('persist1', true)
      assert.equal(new ImageHistoryStore(storePath, 200, opts).list()[0].favorite, true)

      const corruptPath = join(dir, 'corrupt.json')
      writeFileSync(corruptPath, '{not json')
      assert.deepEqual(new ImageHistoryStore(corruptPath, 200, opts).list(), [])

      assert.deepEqual(new ImageHistoryStore(storePath, 200, opts).remove('persist1'), [])
      assert.ok(existsSync(mediaPath), 'deleting history entry keeps media file on disk')

      store.add(e1)
      store.clear()
      assert.equal(new ImageHistoryStore(storePath, 200, opts).list().length, 0)
      assert.ok(existsSync(mediaPath), 'clearing history keeps media files')
      assert.ok(!readdirSync(dir).some((f) => f.endsWith('.tmp')), 'no leftover atomic temp files')
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('stores and reloads history in real SQLite with SQL capacity pruning that preserves favorites', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-img-sqlite-test-'))
    const stores: Array<{ close: () => void }> = []
    const open = (max = 3) => { const st = new ImageHistoryStore(dbPath, max); stores.push(st); return st }
    const dbPath = join(dir, 'history.db')
    try {
      const store = open(3)
      assert.equal(store.getBackend(), 'sqlite')
      assert.equal(store.getFilePath(), dbPath)
      assert.ok(existsSync(dbPath))

      const e1 = buildImageHistoryEntry({ params, result: { assetId: '1', outputPath: '/tmp/a.png' }, now: 1000, id: 's1' })
      store.add(e1)
      store.setFavorite('s1', true)
      for (let i = 2; i <= 6; i++) {
        store.add(buildImageHistoryEntry({ params, result: { assetId: String(i), outputPath: '/tmp/' + i + '.png' }, now: 1000 + i, id: 's' + i }))
      }
      const fresh = open(3)
      const list = fresh.list()
      assert.equal(list.length, 3)
      assert.ok(list.some((x) => x.id === 's1'), 'favorite row preserved by SQL prune')
      assert.equal(list[0].id, 's6')
      assert.ok(list.every((x) => sanitizeImageHistoryEntry(x) !== null))

      store.setFavorite('s6', true)
      assert.equal(open().list().find((x) => x.id === 's6')?.favorite, true)
      assert.equal(store.remove('s1').some((x) => x.id === 's1'), false)
      store.clear()
      assert.equal(open().list().length, 0)
    } finally {
      for (const st of stores) st.close()
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('automatically migrates legacy JSON history into SQLite once and backs up the JSON file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-img-mig-test-'))
    const stores = []
    try {
      const dbPath = join(dir, 'image-generation-history.db')
      const legacyJson = join(dir, 'image-generation-history.json')
      const legacy = buildImageHistoryEntry({ params, result: { assetId: 'legacy1', outputPath: '/tmp/legacy.png', wallSec: 2.5 }, now: 5555, id: 'legacyRow' })
      writeFileSync(legacyJson, JSON.stringify({ version: 1, items: [legacy] }), 'utf8')

      const store = new ImageHistoryStore(dbPath)
      stores.push(store)
      assert.equal(store.getBackend(), 'sqlite')
      const list = store.list()
      assert.equal(list.length, 1)
      assert.equal(list[0].id, 'legacyRow')
      assert.equal(list[0].wallSec, 2.5)
      assert.ok(!existsSync(legacyJson))
      assert.ok(existsSync(legacyJson + '.migrated'))
      store.close()

      const reopened = new ImageHistoryStore(dbPath)
      stores.push(reopened)
      assert.equal(reopened.list().length, 1)
    } finally {
      for (const st of stores) st.close()
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
