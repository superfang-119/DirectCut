// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('./') || specifier.startsWith('../')) {
      const baseDir = dirname(fileURLToPath(context.parentURL || ''))
      const tsCandidate = resolve(baseDir, `${specifier}.ts`)
      if (existsSync(tsCandidate)) return { url: pathToFileURL(tsCandidate).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  }
})

const { resolveVideoPreviewShotId } = await import('../../shared/videoLibraryModel')

const {
  TELA_SHOWCASE_ENTRIES,
  assertTelaShowcaseUrl,
  buildTelaShowcaseForStudio,
  validateTelaShowcaseCatalog
} = await import('../../shared/telaShowcaseCatalog')

describe('Tela showcase catalog, URL policy and Studio handoff builder', () => {
  it('covers every visual showcase family and at least 100 output variants with unique IDs', () => {
    const entries = validateTelaShowcaseCatalog(TELA_SHOWCASE_ENTRIES)
    const variants = entries.flatMap((entry) => entry.variants)
    assert.ok(entries.length >= 30)
    assert.ok(variants.length >= 100)
    assert.equal(new Set(entries.map((entry) => entry.id)).size, entries.length)
    assert.equal(new Set(variants.map((variant) => `${variant.caseId}:${variant.id}`)).size, variants.length)
    for (const id of [
      'tela_visual_01_character_swap', 'tela_visual_02_multi_video', 'tela_visual_03_long_video',
      'tela_visual_04_native_stills', 'tela_visual_05_speech', 'tela_visual_06_fl2va',
      'tela_visual_07_ref_cache', 'tela_visual_08_viggle', 'tela_visual_09_refmods',
      'tela_visual_10_inpainting', 'tela_visual_11_samplers', 'tela_visual_12_anyflow'
    ]) {
      assert.ok(entries.some((entry) => entry.id === id), `missing ${id}`)
    }
    for (const variant of variants) {
      assertTelaShowcaseUrl(variant.url)
      const allowedModes = variant.kind === 'image'
        ? ['mode-image', 'mode-upscale']
        : ['mode-video-create', 'mode-video-swap', 'mode-upscale']
      assert.ok(allowedModes.includes(variant.targetSubMode), `${variant.id} must open a media workbench, got ${variant.targetSubMode}`)
    }
  })

  it('rejects non-showcase hosts and path traversal', () => {
    assert.throws(() => assertTelaShowcaseUrl('https://example.com/datasets/sfumato-ai/tela-showcase/resolve/main/a.mp4'), /Unsupported Tela showcase URL/)
    assert.throws(() => assertTelaShowcaseUrl('https://huggingface.co/datasets/other/project/resolve/main/a.mp4'), /Unsupported Tela showcase URL/)
    assert.throws(() => assertTelaShowcaseUrl('https://huggingface.co/datasets/sfumato-ai/tela-showcase/resolve/main/../secret.bin'), /Unsupported Tela showcase URL/)
  })

  it('builds only a Studio media handoff without timeline data', () => {
    const entry = TELA_SHOWCASE_ENTRIES.find((item) => item.id === 'tela_ideogram_launch')!
    const variant = entry.variants.find((item) => item.id === 'dama_01_aperol_spritz_png')!
    const showcase = buildTelaShowcaseForStudio?.(entry, variant, 'C:/cache/aperol.png', {
      durationSec: 0,
      width: 1024,
      height: 1408,
      fps: 24,
      hasAudio: false
    })
    assert.ok(showcase)
    assert.deepEqual(showcase, {
      filePath: 'C:/cache/aperol.png',
      name: 'dama_01_aperol_spritz.png',
      kind: 'image',
      prompt: entry.prompt,
      tags: ['tela-showcase', 'case:tela_ideogram_launch', 'variant:dama_01_aperol_spritz_png'],
      targetSubMode: 'mode-image',
      width: 1024,
      height: 1408,
      durationSec: 4,
      hasAudio: false
    })
    assert.equal('clips' in showcase, false)
    assert.equal('videoTracks' in showcase, false)
    assert.equal('audioTracks' in showcase, false)
  })

  it('keeps a standalone video preview detached from the previously selected shot', () => {
    assert.equal(resolveVideoPreviewShotId?.('', 'previous-shot'), '')
    assert.equal(resolveVideoPreviewShotId?.(undefined, 'previous-shot'), 'previous-shot')
  })

  it('isolates same-name variant caches by variant ID', async () => {
    const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { basename, dirname, join } = await import('node:path')
    const { downloadTelaShowcaseVariant } = await import('../telaShowcaseDownload')
    const entry = TELA_SHOWCASE_ENTRIES.find((item) => item.id === 'tela_plato_crush')!
    const [, second] = entry.variants
    const dir = mkdtempSync(join(tmpdir(), 'dc-showcase-collision-'))
    try {
      writeFileSync(join(dir, 'crush.mp4'), 'first-variant')
      const result = await downloadTelaShowcaseVariant(dir, second, {
        maxBytes: 64,
        fetchImpl: async () => new Response('second-variant', { status: 200 })
      })
      assert.equal(dirname(result), join(dir, second.id))
      assert.equal(basename(result), 'crush.mp4')
      assert.equal(readFileSync(result, 'utf8'), 'second-variant')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aborts a streamed download as soon as it crosses the byte limit', async () => {
    const { mkdtempSync, readdirSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { downloadTelaShowcaseVariant } = await import('../telaShowcaseDownload')
    const first = TELA_SHOWCASE_ENTRIES.find((item) => item.id === 'tela_plato_crush')!.variants[0]
    const dir = mkdtempSync(join(tmpdir(), 'dc-showcase-limit-'))
    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => new Response(new Uint8Array(32), { status: 200, headers: { 'content-length': '32' } })
    try {
      await assert.rejects(
        downloadTelaShowcaseVariant(dir, first, { maxBytes: 8, fetchImpl: globalThis.fetch }),
        /512 MB|byte limit/
      )
      assert.equal(readdirSync(dir).some((name) => name.endsWith('.download')), false)
    } finally {
      globalThis.fetch = originalFetch
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
