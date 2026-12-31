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

const swMod = await import('../../shared/songwritingEngine')
const aiMod = await import('../musicSongwriter')
const audioEngineSpec = '../../renderer/src/stages/music/musicAudioEngine'
const audioMod = (await import(audioEngineSpec)) as {
  extractWaveformPeaksFromPcm: (samples: Float32Array, barCount?: number) => number[]
  generateGentlePlaceholderPeaks: (seed: string, barCount?: number) => number[]
  computeEffectiveStemGain: (
    channel: { id: string; muted: boolean; solo: boolean; gain: number },
    all: ReadonlyArray<{ id: string; muted: boolean; solo: boolean; gain: number }>
  ) => number
  parseAbcToNoteEvents: (abcText: string, fallbackBpm?: number) => Array<{ midi: number | null; startSec: number; durationSec: number }>
}
const mutexMod = await import('../gpuSerialMutex')

describe('songwritingEngine + musicSongwriter + musicAudioEngine', () => {
  it('prepends generated tracks with path deduplication and immutable inputs', () => {
    assert.equal(typeof swMod.prependMusicTrack, 'function')
    const makeTrack = (id: string, filePath: string) => ({
      id, title: id, filePath, engineLabel: 'test', styleSummary: '', bpm: 96,
      keySignature: 'C Major', durationSec: 12, coverHueA: '#000', coverHueB: '#fff', createdAt: 1
    })
    const previous = [makeTrack('old-a', '/a.wav'), makeTrack('old-b', '/b.wav')]
    const inserted = makeTrack('new-b', '/b.wav')
    const next = swMod.prependMusicTrack(previous, inserted)
    assert.deepEqual(next.map((track) => track.id), ['new-b', 'old-a'])
    assert.equal(next[0], inserted)
    assert.deepEqual(previous.map((track) => track.id), ['old-a', 'old-b'])
    assert.deepEqual(swMod.prependMusicTrack(next, makeTrack('new-a', '/a.wav')).map((track) => track.id), ['new-a', 'new-b'])
  })

  it('parses and roundtrips bilingual section headers and analyzes rhymes & meter', () => {
    const raw = [
      '[主歌 | 轻声木吉他]',
      '巷口旧电线绕着晴空',
      '木吉他弹散午后懒风',
      '',
      '[副歌]',
      '我在盛夏晚风写下你名字',
      '橘色夕阳把影子拉成诗',
      '你回眸那秒整个小镇停滞',
      '像初晴天空酿好的往事'
    ].join('\n')

    const sections = swMod.parseLyricsToSections(raw)
    assert.equal(sections.length, 2)
    assert.equal(sections[0].kind, 'verse')
    assert.equal(sections[0].cue, '轻声木吉他')
    assert.equal(sections[1].kind, 'chorus')
    assert.equal(swMod.serializeSectionsToLyrics(sections), raw)

    const audit = swMod.analyzeLyrics(raw, 96)
    assert.equal(audit.sectionCount, 2)
    assert.equal(audit.lineCount, 6)
    assert.ok(audit.rhymeGroupCount >= 2, 'should detect -ong and -i rhyme groups')
    assert.equal(audit.lines[0].rhymeKey, 'ong')
    assert.equal(audit.lines[1].rhymeKey, 'ong')
    assert.equal(audit.lines[0].rhymeColorIndex, audit.lines[1].rhymeColorIndex)
    assert.ok(audit.lines[2].rhymeColorIndex >= 0)
    assert.equal(audit.lines[2].rhymeColorIndex, audit.lines[3].rhymeColorIndex)
  })

  it('transposes classic chord progressions and generates valid MIDI notes', () => {
    const gChords = swMod.resolveChordSymbols('G Major', 'canon-1564')
    assert.deepEqual(gChords, ['G', 'D', 'Em', 'C'])
    const cChords = swMod.resolveChordSymbols('C Major', 'royal-4536')
    assert.deepEqual(cChords, ['Fmaj7', 'G', 'Em7', 'Am'])
    const gNotes = swMod.chordSymbolToMidiNotes('G', 3)
    assert.deepEqual(gNotes, [55, 59, 62])
  })

  it('supports offline drafting, inline rewrite, and mock LLM JSON parsing', async () => {
    const offline = await aiMod.writeSongWithAiOrOffline({
      mode: 'draft_song',
      inspiration: '夏末校园暗恋',
      language: 'zh-CN',
      bpm: 96
    })
    assert.equal(offline.ok, true)
    assert.equal(offline.source, 'offline')
    assert.ok(offline.lyrics.includes('[副歌]'))

    const mockLlm = await aiMod.writeSongWithAiOrOffline(
      {
        mode: 'rewrite_section',
        title: '栀子风来时',
        targetLine: '橘色夕阳把影子拉成诗',
        lyrics: '[副歌]\n橘色夕阳把影子拉成诗'
      },
      {
        loadConfig: () => ({
          provider: 'ollama',
          model: 'qwen2.5:14b',
          baseUrl: 'http://127.0.0.1:11434/v1',
          apiKey: '',
          effort: 'medium',
          previewInDraft: false,
          swarmEnabled: false
        }),
        fetchImpl: (async () => ({
          ok: true,
          json: async () => ({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: '栀子风来时',
                    stylePrompt: '暖阳木吉他',
                    styleTags: ['木吉他', '晚风'],
                    bpm: 96,
                    keySignature: 'G Major',
                    lyrics: '[副歌]\n橘色晚霞把并肩影子拉成诗',
                    suggestedLine: '橘色晚霞把并肩影子拉成诗'
                  })
                }
              }
            ]
          })
        })) as unknown as typeof fetch
      }
    )
    assert.equal(mockLlm.source, 'llm')
    assert.equal(mockLlm.suggestedLine, '橘色晚霞把并肩影子拉成诗')
  })

  it('extracts smooth waveform peaks, parses ABC notes, computes stem M/S gains, and exempts GPU lock', () => {
    const pcm = new Float32Array(4096)
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin(i * 0.05) * (i / pcm.length)
    const peaks = audioMod.extractWaveformPeaksFromPcm(pcm, 32)
    assert.equal(peaks.length, 32)
    assert.ok(peaks[31] > peaks[1])

    const abc = 'X:1\nM:4/4\nL:1/8\nQ:1/4=120\nK:C\n"C"C2 E2 G2 c2 | z2 G2 E4 |]'
    const events = audioMod.parseAbcToNoteEvents(abc, 120)
    assert.ok(events.length >= 6)
    assert.equal(events[0].midi, 60) // C4
    assert.equal(events[4].midi, null) // rest z2

    const channels = [
      { id: 'vocals', muted: false, solo: true, gain: 1.0 },
      { id: 'drums', muted: false, solo: false, gain: 0.9 },
      { id: 'other', muted: true, solo: true, gain: 0.8 }
    ]
    assert.equal(audioMod.computeEffectiveStemGain(channels[0], channels), 1.0)
    assert.equal(audioMod.computeEffectiveStemGain(channels[1], channels), 0)
    assert.equal(audioMod.computeEffectiveStemGain(channels[2], channels), 0)

    assert.equal(mutexMod.shouldAcquireLocalGpuLock('manage_music_studio', { action: 'write_song' }), false)
    assert.equal(mutexMod.shouldAcquireLocalGpuLock('manage_music_studio', { action: 'list_library' }), false)
    assert.equal(mutexMod.shouldAcquireLocalGpuLock('manage_music_studio', { action: 'save_library_item' }), false)
    assert.equal(mutexMod.shouldAcquireLocalGpuLock('manage_music_studio', { action: 'delete_library_item' }), false)
  })
})
