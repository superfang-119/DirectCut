// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileRegionalScore, renderRegionalWav } from '../../shared/regionalMusicEngine.ts'
import { renderRegionalScoreWithDirectCut } from '../regionalScoreRenderer.ts'
import { shouldAcquireLocalGpuLock } from '../gpuSerialMutex.ts'
import type { MusicCreateSongRequest, Yue2StatusSnapshot } from '../../shared/musicStudioTypes.ts'

const scenes = [
  { id: 'speech', kind: 'narration' as const, startSec: 0, endSec: 5, speechStartSec: 1, speechEndSec: 4, mood: 'calm' },
  { id: 'silence', kind: 'silence' as const, startSec: 5, endSec: 12, mood: 'legacy' }
]

function makeBenchmarkScenes() {
  return Array.from({ length: 24 }, (_, index) => {
    const startSec = index * 2.5
    return {
      id: `s${index}`, kind: index % 3 === 2 ? 'silence' as const : 'narration' as const,
      startSec, endSec: startSec + 2.5, speechStartSec: startSec + 0.2,
      speechEndSec: startSec + 1.2, melodyStartSec: startSec + 1.3, mood: 'calm'
    }
  })
}

let rawRenderRegressionId = 0

describe('regionalMusicEngine', () => {
  for (const culture of ['jawa', 'sunda', 'minang'] as const) {
    it(`renders deterministic ${culture} stereo PCM with speech-safe melody`, () => {
      const score = compileRegionalScore({ culture, targetDurationSec: 12, scenes })
      const wav = renderRegionalWav(score)
      const bytes = Buffer.from(wav.bytes.buffer, wav.bytes.byteOffset, wav.bytes.byteLength)
      assert.equal(wav.sampleRate, 48000)
      assert.equal(wav.channels, 2)
      assert.ok(wav.eventCount >= 3)
      assert.ok(wav.peak > 0.01 && wav.peak < 0.95)
      assert.equal(score.durationSec, 12)
      assert.ok(score.events.some((event) => event.role === 'drone'))
      assert.ok(score.events.some((event) => event.role === 'pulse'))
      assert.ok(score.events.some((event) => event.role === 'melody' && event.startSec >= 5))
      assert.ok(score.events.every((event) => event.role !== 'melody' || event.startSec < 1 || event.startSec >= 4))
      assert.ok(score.approximation.length > 0)
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
      assert.equal(bytes.toString('ascii', 8, 12), 'WAVE')
      assert.equal(bytes.readUInt32LE(40), 12 * 48000 * 4)
      assert.equal(bytes.length, 44 + 12 * 48000 * 4)
      assert.equal(bytes.readUInt16LE(22), 2)
      assert.equal(bytes.readUInt16LE(34), 16)
      assert.ok(bytes.subarray(44).some((value) => value !== 0))
      if (culture === 'jawa') {
        const repeated = renderRegionalWav(compileRegionalScore({ culture, targetDurationSec: 12, scenes }))
        assert.ok(bytes.equals(repeated.bytes))
      }
    })
  }

  it('renders identical PCM with amortized scene lookup', () => {
    const score = compileRegionalScore({ culture: 'minang', targetDurationSec: 60, scenes: makeBenchmarkScenes() })
    score.approximation += ` · raw render ${++rawRenderRegressionId}`
    let findIndexCalls = 0
    const observedScenes = new Proxy(score.scenes, {
      get(target, property, receiver) {
        if (property === 'findIndex') findIndexCalls++
        return Reflect.get(target, property, receiver)
      }
    })
    const wav = renderRegionalWav({ ...score, scenes: observedScenes })
    assert.equal(wav.eventCount, 232)
    assert.equal(wav.bytes.length, 11520044)
    assert.equal(wav.peak, 0.78)
    assert.equal(createHash('sha256').update(wav.bytes).digest('hex'), 'bfbb6bc8bda1d8dbe3b3df5674e243542a25d4e4e963028c8a2525ea843a6713')

    const overlap = renderRegionalWav(compileRegionalScore({
      culture: 'minang', targetDurationSec: 4,
      scenes: [
        { id: 'a', kind: 'narration', startSec: 0, endSec: 2, speechStartSec: 0.2, speechEndSec: 1.8, duckRatio: 2 },
        { id: 'b', kind: 'dialogue', startSec: 1, endSec: 3, speechStartSec: 1.2, speechEndSec: 2.2, duckRatio: 8 },
        { id: 'c', kind: 'silence', startSec: 3, endSec: 4 }
      ]
    }))
    assert.equal(overlap.eventCount, 24)
    assert.equal(createHash('sha256').update(overlap.bytes).digest('hex'), '24926ae35b277344af3ee19fd6889cdced662158f7096401804251c78cea260b')
    assert.equal(findIndexCalls, 0)
  })

  it('reuses deterministic event synthesis without changing PCM', () => {
    const score = compileRegionalScore({ culture: 'minang', targetDurationSec: 60, scenes: makeBenchmarkScenes() })
    score.approximation += ` · raw render ${++rawRenderRegressionId}`
    const originalSin = Math.sin
    const originalExp = Math.exp
    const originalPow = Math.pow
    const originalSqrt = Math.sqrt
    let mathCalls = 0
    let wav: ReturnType<typeof renderRegionalWav> | null = null
    try {
      Math.sin = (value) => { mathCalls++; return originalSin(value) }
      Math.exp = (value) => { mathCalls++; return originalExp(value) }
      Math.pow = (base, exponent) => { mathCalls++; return originalPow(base, exponent) }
      Math.sqrt = (value) => { mathCalls++; return originalSqrt(value) }
      wav = renderRegionalWav(score)
    } finally {
      Math.sin = originalSin
      Math.exp = originalExp
      Math.pow = originalPow
      Math.sqrt = originalSqrt
    }
    assert.ok(wav)
    assert.equal(createHash('sha256').update(wav.bytes).digest('hex'), 'bfbb6bc8bda1d8dbe3b3df5674e243542a25d4e4e963028c8a2525ea843a6713')
    assert.ok(mathCalls < 3000000, `expected reusable waveform math below 3M, got ${mathCalls}`)
  })

  it('skips redundant noise stepping and DataView PCM writes without changing bytes', () => {
    const score = compileRegionalScore({ culture: 'minang', targetDurationSec: 60, scenes: makeBenchmarkScenes() })
    score.approximation += ` · raw render ${++rawRenderRegressionId}`
    const originalImul = Math.imul
    const originalSetInt16 = DataView.prototype.setInt16
    let imulCalls = 0
    let setInt16Calls = 0
    let wav: ReturnType<typeof renderRegionalWav> | null = null
    try {
      Math.imul = (left, right) => { imulCalls++; return originalImul(left, right) }
      DataView.prototype.setInt16 = function (byteOffset, value, littleEndian) {
        setInt16Calls++
        return originalSetInt16.call(this, byteOffset, value, littleEndian)
      }
      wav = renderRegionalWav(score)
    } finally {
      Math.imul = originalImul
      DataView.prototype.setInt16 = originalSetInt16
    }
    assert.ok(wav)
    assert.equal(createHash('sha256').update(wav.bytes).digest('hex'), 'bfbb6bc8bda1d8dbe3b3df5674e243542a25d4e4e963028c8a2525ea843a6713')
    assert.ok(setInt16Calls === 0 && imulCalls < 100000, `setInt16=${setInt16Calls}, imul=${imulCalls}`)
  })

  it('memoizes identical scores with independent output buffers', () => {
    const score = compileRegionalScore({ culture: 'minang', targetDurationSec: 12, scenes })
    score.approximation += ' · memoization regression'
    const first = renderRegionalWav(score)
    const originalSin = Math.sin
    let secondSinCalls = 0
    let second: ReturnType<typeof renderRegionalWav> | null = null
    try {
      Math.sin = (value) => { secondSinCalls++; return originalSin(value) }
      second = renderRegionalWav(score)
    } finally {
      Math.sin = originalSin
    }
    assert.ok(second)
    assert.equal(secondSinCalls, 0)
    assert.notEqual(first.bytes.buffer, second.bytes.buffer)
    assert.deepEqual(createHash('sha256').update(second.bytes).digest('hex'), createHash('sha256').update(first.bytes).digest('hex'))
    const originalByte = first.bytes[44]
    second.bytes[44] = originalByte ^ 0xff
    assert.equal(first.bytes[44], originalByte)
  })

  it('serializes DirectCut engine synthesis with other GPU work', () => {
    assert.equal(shouldAcquireLocalGpuLock('manage_music_studio', { action: 'render_regional_score' }), true)
    assert.equal(shouldAcquireLocalGpuLock('manage_music_studio', { action: 'render_regional_score', engine_preset: 'yue2' }), true)
  })

  it('rejects unknown cultures and incomplete schedules', () => {
    assert.throws(() => compileRegionalScore({ culture: 'unknown' as 'jawa', targetDurationSec: 12, scenes }), /culture/i)
    assert.throws(() => compileRegionalScore({ culture: 'jawa', targetDurationSec: 12, scenes: [] }), /scene/i)
    assert.throws(() => compileRegionalScore({ culture: 'jawa', targetDurationSec: 601, scenes }), /duration/i)
    assert.throws(() => compileRegionalScore({
      culture: 'jawa', targetDurationSec: 12,
      scenes: [{ ...scenes[0], speechStartSec: 4, speechEndSec: 1 }]
    }), /speech/i)
  })
})


describe('regional history context loading', () => {
  it('reads status once and falls back to plan only for a missing schedule', async () => {
    const module = await import('../regionalScoreRenderer.ts')
    assert.equal(typeof module.resolveRegionalHistoryContext, 'function')
    const resolveHistory = module.resolveRegionalHistoryContext
    const scheduledScenes = [{ ...scenes[0], id: 'scheduled' }]
    const historyFilm = { title: 'History', musicCulture: 'minang' }
    const calls: string[] = []
    const current = await resolveHistory([], undefined, async (action) => {
      calls.push(action)
      return {
        ok: true,
        data: { historyFilm, historySchedule: { scenes: scheduledScenes, musicCulture: 'minang', totalDurationSec: 60 } }
      }
    })
    assert.deepEqual(calls, ['status'])
    assert.equal(current.scenes, scheduledScenes)
    assert.equal(current.plannedCulture, 'minang')
    assert.equal(current.plannedDuration, 60)
    assert.equal(current.historyBible, historyFilm)

    calls.length = 0
    const legacy = await resolveHistory([], undefined, async (action) => {
      calls.push(action)
      if (action === 'status') return { ok: true, data: { historyFilm, historySchedule: { scenes: [] } } }
      return { ok: true, data: { scenes: scheduledScenes, musicCulture: 'jawa', totalDurationSec: 90 } }
    })
    assert.deepEqual(calls, ['status', 'plan'])
    assert.equal(legacy.scenes, scheduledScenes)
    assert.equal(legacy.plannedDuration, 90)
    assert.equal(legacy.historyBible, historyFilm)

    calls.length = 0
    const explicit = await resolveHistory(scenes, 'sunda', async (action) => {
      calls.push(action)
      return { ok: true, data: { historyFilm: {}, historySchedule: {} } }
    })
    assert.deepEqual(calls, ['status'])
    assert.equal(explicit.scenes, scenes)
    assert.equal(explicit.plannedCulture, '')

    await assert.rejects(resolveHistory([], undefined, async (action) => ({
      ok: false,
      data: { error: action === 'plan' ? 'MISSING_HISTORY_BIBLE' : 'NOT_READY' }
    })), /MISSING_HISTORY_BIBLE/)
  })
})


describe('DirectCut Music Studio regional engine routing', () => {
  const quietScenes = [{ ...scenes[1], startSec: 0, endSec: 1.5 }]
  const musicStatus = (configured: boolean): Yue2StatusSnapshot => ({
    ok: true, configured, isolated: !configured, online: configured, configSource: 'none', configPath: '',
    config: { installDir: '', mcpUrl: '', autoPauseVram: true }, exeExists: configured,
    bsroformerReady: false, htdemucsReady: false, apolloReady: false, loraCount: 0
  })

  it('uses the real DirectCut createSong interface when the configured engine is available', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-regional-primary-'))
    try {
      const directWav = join(dir, 'directcut-engine.wav')
      writeFileSync(directWav, renderRegionalWav(compileRegionalScore({ culture: 'minang', targetDurationSec: 1.5, scenes: quietScenes })).bytes)
      let captured: MusicCreateSongRequest | null = null
      const probeOnlineValues: boolean[] = []
      const result = await renderRegionalScoreWithDirectCut({
        culture: 'minang', targetDurationSec: 1.5, scenes: quietScenes,
        outputPath: join(dir, 'unused.wav'), enginePreset: 'ace_flash'
      }, {
        outputDir: dir,
        musicStudio: {
          getStatus: async (options) => {
            probeOnlineValues.push(options?.probeOnline === true)
            return musicStatus(true)
          },
          createSong: async (request) => {
            captured = request
            return {
              ok: true, wavPath: directWav, style: 'DirectCut regional style', lyrics: '',
              sampleRate: 48000, bitDepth: 16, targetLufs: -14, autoPausedVram: false,
              enginePreset: request.enginePreset
            }
          }
        }
      })
      assert.equal(result.engineId, 'directcut_music_studio')
      assert.deepEqual(probeOnlineValues, [false])
      assert.equal(result.outputPath, directWav)
      assert.match(result.engineLabel, /ace_flash/)
      assert.equal(result.durationSec, 1.5)
      assert.ok(result.peak > 0.01 && result.peak < 0.95)
      const request = captured as MusicCreateSongRequest | null
      assert.ok(request)
      assert.equal(request.enginePreset, 'ace_flash')
      assert.equal(request.instrumental, true)
      assert.equal(request.styleSpec?.bpm, 96)
      assert.equal(request.durationSec, 1.5)
      assert.equal(request.sampleRate, 48000)
      assert.equal(request.bitDepth, 16)
      assert.equal(request.outputDir, dir)
      assert.equal(request.importToLibrary, false)
      assert.equal(request.addToTimeline, false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('uses the built-in PCM fallback only when the music engine is unavailable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-regional-offline-'))
    try {
      const result = await renderRegionalScoreWithDirectCut({
        culture: 'jawa', targetDurationSec: 1.5, scenes: quietScenes, outputPath: join(dir, 'offline.wav')
      }, {
        musicStudio: {
          getStatus: async () => musicStatus(false),
          createSong: async () => { throw new Error('createSong must not be called while unconfigured') }
        }
      })
      assert.equal(result.engineId, 'directcut_regional_pcm')
      assert.ok(result.fallbackReason)
      assert.ok(result.eventCount >= 3)
      const bytes = readFileSync(result.outputPath)
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
      assert.equal(bytes.length, 44 + Math.round(1.5 * 48000) * 4)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not silently replace an explicitly requested unavailable engine', async () => {
    await assert.rejects(
      renderRegionalScoreWithDirectCut({ culture: 'jawa', targetDurationSec: 1.5, scenes: quietScenes, enginePreset: 'yue2' }, {}),
      /MUSIC_ENGINE_NOT_CONFIGURED/
    )
  })
})
