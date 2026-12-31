// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  buildVideoFormSnapshot,
  buildVideoHistoryEntry,
  buildVideoShotRefsPayload,
  videoFormToShotParams,
  validateVideoForm,
  filterVideoHistory,
  sanitizeVideoHistoryEntry,
  upsertVideoHistoryEntry,
  alignVideoDurationFrames,
  formatVideoEngineLabel,
  DEFAULT_VIDEO_FORM_SNAPSHOT
} = await import('../../shared/videoHistoryModel')
const { collectVideoLibraryItems, filterVideoLibraryItems } = await import('../../shared/videoLibraryModel')
const { VIDEO_PROMPT_EXAMPLES, filterVideoPromptExamples } = await import('../../shared/videoPromptExamples')
const { VideoHistoryStore } = await import('../videoHistoryStore')

describe('Video generation model, library model, prompt examples and SQLite store', () => {
  it('aligns duration to H3 17k+5 frames and resolves preset dimensions', () => {
    assert.equal(alignVideoDurationFrames(3, 24), 73)
    assert.equal(alignVideoDurationFrames(0.1, 24), 5)
    assert.equal(alignVideoDurationFrames(60, 24), 362)
    const s = buildVideoFormSnapshot({ resolutionTier: '480p', aspectRatio: '9:16', durationSec: 2 })
    assert.equal(s.width, 480)
    assert.equal(s.height, 832)
    assert.equal(s.frames, 56)
    assert.equal(alignVideoDurationFrames(1.625, 24), 39)
  })

  it('validates mode-specific inputs and builds clean shot/ref payloads', () => {
    assert.equal(validateVideoForm({ ...DEFAULT_VIDEO_FORM_SNAPSHOT }), 'prompt')
    assert.equal(validateVideoForm({ ...DEFAULT_VIDEO_FORM_SNAPSHOT, prompt: '  cinematic pan  ', mode: 'i2va' }), 'firstFrame')
    assert.equal(
      validateVideoForm({ ...DEFAULT_VIDEO_FORM_SNAPSHOT, prompt: 'ok', mode: 'fl2va', firstFrameAssetId: 'a1' }),
      'lastFrame'
    )
    assert.equal(validateVideoForm({ ...DEFAULT_VIDEO_FORM_SNAPSHOT, prompt: 'ok', mode: 'ref2va' }), 'ref')
    assert.equal(validateVideoForm({ ...DEFAULT_VIDEO_FORM_SNAPSHOT, prompt: 'ok', mode: 'motion2va' }), 'motion')
    assert.equal(
      validateVideoForm({
        ...DEFAULT_VIDEO_FORM_SNAPSHOT,
        prompt: 'ok',
        mode: 'motion2va',
        motionVideoPath: 'E:/clip.mp4'
      }),
      null
    )
    const form = buildVideoFormSnapshot({
      name: 'ShotA',
      mode: 'ref2va',
      prompt: ' cinematic hero shot ',
      refAssetIds: ['r1', 'r2'],
      videoEngine: 'h3_fl2va',
      loraPath: 'D:/lora.safetensors',
      loraStrength: 0.6
    })
    const sp = videoFormToShotParams(form, 'Fallback') as Record<string, unknown>
    assert.equal(sp.title, 'ShotA')
    assert.equal(sp.prompt, 'cinematic hero shot')
    assert.equal(sp.mode, 'ref2va')
    assert.equal(sp.width, 960)
    assert.equal(sp.height, 544)
    assert.equal(sp.videoEngine, 'h3_fl2va')
    const refs = buildVideoShotRefsPayload('sh1', form) as { shotId: string; refs: Array<{ assetId: string }> }
    assert.equal(refs.shotId, 'sh1')
    assert.equal(refs.refs.length, 2)
    assert.equal(refs.refs[1].assetId, 'r2')
  })

  it('builds and restores a Tela person-swap form with required source and character inputs', () => {
    const missingSource = buildVideoFormSnapshot({ mode: 'viggle_swap', prompt: 'Replace the performer while preserving motion' })
    assert.equal(missingSource.mode, 'viggle_swap')
    assert.equal(missingSource.vigglePins, '')
    assert.equal(validateVideoForm(missingSource), 'swapSource')
    const missingCharacter = buildVideoFormSnapshot({
      mode: 'viggle_swap',
      prompt: 'Replace the performer while preserving motion',
      motionVideoPath: 'E:/source.mp4'
    })
    assert.equal(validateVideoForm(missingCharacter), 'swapCharacter')

    const form = buildVideoFormSnapshot({
      name: 'Person Swap A',
      mode: 'viggle_swap',
      prompt: 'Replace the performer with the target character, preserving motion and lighting',
      motionVideoAssetId: 'source_video',
      firstFrameAssetId: 'target_person',
      videoEngine: 'auto',
      viggleQuant: 'int4',
      vigglePins: '12',
      viggleMegapixels: 0.5,
      generateAudio: false
    })
    assert.equal(validateVideoForm(form), null)
    const params = videoFormToShotParams(form, 'Fallback')
    assert.equal(params.mode, 'viggle_swap')
    assert.equal(params.videoEngine, 'viggle_swap')
    assert.equal(params.viggleQuant, 'int4')
    assert.equal(params.vigglePins, '12')
    assert.equal(params.viggleMegapixels, 0.5)
    assert.equal(params.generateAudio, true)
    const refs = buildVideoShotRefsPayload('swap_shot', form)
    assert.equal(refs.motionVideoAssetId, 'source_video')
    assert.equal(refs.firstFrameAssetId, 'target_person')

    const history = buildVideoHistoryEntry({
      form,
      result: { shotId: 'swap_shot', outputPath: 'C:/renders/swap.mp4', wallSec: 19.5 },
      now: 1200,
      id: 'swap_history'
    })
    assert.equal(history.task, 'viggle_swap')
    const restored = sanitizeVideoHistoryEntry(JSON.parse(JSON.stringify(history)))
    assert.equal(restored?.form.mode, 'viggle_swap')
    assert.equal(restored?.form.videoEngine, 'viggle_swap')
    assert.equal(restored?.form.firstFrameAssetId, 'target_person')
    assert.equal(restored?.form.viggleMegapixels, 0.5)
  })

  it('builds, sanitizes and filters video history entries with favorite-preserving cap', () => {
    const e1 = buildVideoHistoryEntry({
      form: { name: 'CafePan', prompt: 'slow pan across sunlit cafe', mode: 't2va', videoEngine: 'h3_fl2va' },
      result: { shotId: 's1', takeId: 't1', outputPath: 'C:/renders/a.mp4', wallSec: 12.345, durationSec: 3.04 },
      now: 1000,
      id: 'h1'
    })
    assert.equal(e1.task, 't2va')
    assert.equal(e1.wallSec, 12.345)
    assert.equal(e1.form.videoEngine, 'h3_fl2va')
    const fav = { ...e1, id: 'fav', favorite: true }
    const other = { ...e1, id: 'other', favorite: false, createdAt: 999 }
    const merged = upsertVideoHistoryEntry([other, fav], e1, 2)
    assert.equal(merged.length, 2)
    assert.ok(merged.some((x) => x.id === 'fav'))
    assert.equal(filterVideoHistory([e1, fav], { task: 't2va', query: 'cafe', favoriteOnly: true }).length, 1)
    assert.equal(sanitizeVideoHistoryEntry({ id: '', createdAt: 0, outputPath: '' }), null)
    assert.equal(formatVideoEngineLabel('h3_fl2va'), 'H3 FL2VA')
  })

  it('collects and filters video library items from takes and imported videos without duplicates', () => {
    const shots = [
      {
        id: 'sh1',
        code: 'S01',
        title: 'Hero',
        mode: 'i2va',
        prompt: 'hero walks forward',
        videoEngine: 'h3_fl2va',
        takes: [
          { id: 'tk1', outputPath: 'C:/out/hero_v1.mp4', width: 960, height: 544, durationSec: 3, wallSec: 10, tier: 'draft', createdAt: '2026-12-26T08:00:00Z' },
          { id: 'tk2', outputPath: 'C:/out/hero_v2.mp4', width: 960, height: 544, durationSec: 4, wallSec: 14, tier: 'draft', createdAt: '2026-12-26T09:00:00Z' }
        ]
      },
      { id: 'sh_img', title: 'Still', mode: 'image', takes: [{ id: 'img1', outputPath: 'C:/out/still.png' }] }
    ]
    const assets = [
      { id: 'a1', name: 'local_clip.mp4', kind: 'scene', filePath: 'C:/in/local_clip.mp4', width: 1280, height: 720, duration: 5 },
      { id: 'a2', name: 'hero_dup.mp4', kind: 'scene', filePath: 'C:/out/hero_v1.mp4' }
    ]
    const all = collectVideoLibraryItems(shots, assets)
    assert.equal(all.length, 3)
    assert.equal(filterVideoLibraryItems(all, { query: 'walks', mode: 'all', source: 'all', sort: 'recent' }).length, 2)
    assert.equal(filterVideoLibraryItems(all, { query: '', mode: 'all', source: 'imported', sort: 'recent' })[0].title, 'local_clip.mp4')
    assert.equal(filterVideoLibraryItems(all, { query: '', mode: 'all', source: 'all', sort: 'duration' })[0].durationSec, 5)
  })

  it('provides clean English offline video prompt examples with filter support', () => {
    assert.ok(VIDEO_PROMPT_EXAMPLES.length >= 12)
    for (const ex of VIDEO_PROMPT_EXAMPLES) {
      assert.ok(ex.prompt.length > 60)
      assert.ok(!/[\u4e00-\u9fff]/.test(ex.prompt), `Han in prompt ${ex.id}`)
      assert.ok(!/[\u4e00-\u9fff]/.test(ex.titleEn), `Han in titleEn ${ex.id}`)
    }
    assert.ok(filterVideoPromptExamples('food', '').length >= 2)
    assert.equal(filterVideoPromptExamples('all', 'nonexistenttokenxyz').length, 0)
  })

  it('persists to real SQLite, prunes non-favorites in SQL and never deletes media files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-vid-hist-'))
    const dbPath = join(dir, 'video-history.db')
    const mediaPath = join(dir, 'keep_me.mp4')
    writeFileSync(mediaPath, Buffer.from('fake-mp4-payload'))
    try {
      const store = new VideoHistoryStore(dbPath, 2)
      assert.equal(store.getBackend(), 'sqlite')
      assert.equal(store.getFilePath(), dbPath)
      const eOldFav = buildVideoHistoryEntry({ form: { prompt: 'old fav' }, result: { outputPath: mediaPath }, now: 10, id: 'old_fav' })
      store.add(eOldFav)
      store.setFavorite('old_fav', true)
      store.add(buildVideoHistoryEntry({ form: { prompt: 'new1' }, result: { outputPath: mediaPath }, now: 20, id: 'n1' }))
      store.add(buildVideoHistoryEntry({ form: { prompt: 'new2' }, result: { outputPath: mediaPath }, now: 30, id: 'n2' }))
      store.close()

      const reopened = new VideoHistoryStore(dbPath, 2)
      const ids = reopened.list().map((x) => x.id).sort()
      assert.deepEqual(ids, ['n2', 'old_fav'])
      reopened.remove('n2')
      reopened.clear()
      assert.equal(reopened.list().length, 0)
      assert.ok(existsSync(mediaPath), 'clearing history must not delete video files')
      reopened.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('migrates legacy JSON to SQLite backup and supports explicit JSON fallback mode', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-vid-mig-'))
    try {
      const dbPath = join(dir, 'migrated.db')
      const legacyJson = join(dir, 'migrated.json')
      const legacyEntry = buildVideoHistoryEntry({ form: { prompt: 'from legacy json' }, result: { outputPath: 'C:/m.mp4' }, now: 500, id: 'legacy1' })
      writeFileSync(legacyJson, JSON.stringify({ version: 1, items: [legacyEntry] }), 'utf-8')
      const store = new VideoHistoryStore(dbPath)
      assert.equal(store.list().length, 1)
      assert.equal(store.list()[0].prompt, 'from legacy json')
      assert.ok(!existsSync(legacyJson))
      assert.ok(existsSync(`${legacyJson}.migrated`))
      store.close()

      const jsonStore = new VideoHistoryStore(join(dir, 'forced.json'), 200, { forceJson: true })
      assert.equal(jsonStore.getBackend(), 'json')
      jsonStore.add(legacyEntry)
      const reread = new VideoHistoryStore(join(dir, 'forced.json'), 200, { forceJson: true })
      assert.equal(reread.list()[0].id, 'legacy1')
      assert.ok(readFileSync(join(dir, 'forced.json'), 'utf-8').includes('legacy1'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
