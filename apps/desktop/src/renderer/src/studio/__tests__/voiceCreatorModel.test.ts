// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, extname, resolve } from 'node:path'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { VoiceCharacterRecord } from '../../../../shared/voiceCreatorModel'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !extname(specifier) &&
      context.parentURL?.startsWith('file:')
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL))
      const tsCandidate = resolve(parentDir, `${specifier}.ts`)
      if (existsSync(tsCandidate)) {
        return { url: pathToFileURL(tsCandidate).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  }
})

const {
  appendVoiceDescriptorTag,
  appendVoiceTake,
  applyEmotionVectorPreset,
  applyVoiceStylePreset,
  buildVoicePreviewToolCall,
  buildVoiceShotToolArgs,
  computeWavPeaks,
  createDefaultVoiceDraft,
  draftFromVoiceCharacter,
  makeVoiceTake,
  parseVoiceGenerationOutcome,
  upsertVoiceCharacter,
  validateVoiceDraft,
  EMOTION_VECTOR_PRESETS,
  VOICE_DESCRIPTOR_TAGS,
  VOICE_STYLE_PRESETS
} = await import('../../../../shared/voiceCreatorModel')

describe('Voice creator model', () => {
  it('localizes untouched default draft texts for English UI (zero CJK)', () => {
    const en = createDefaultVoiceDraft('en')
    assert.doesNotMatch(en.voiceDescription, /[一-龥]/)
    assert.doesNotMatch(en.sampleText, /[一-龥]/)
    assert.equal(validateVoiceDraft(en).length, 0)
  })
  it('validates mode-specific requirements and save-only voice name', () => {
    const design = createDefaultVoiceDraft()
    design.voiceDescription = ''
    assert.deepEqual(validateVoiceDraft(design), ['description_required'])
    assert.deepEqual(validateVoiceDraft(createDefaultVoiceDraft(), true), ['name_required'])

    const clone = { ...design, mode: 'clone' as const, referenceAudioPath: '', referenceTranscript: '' }
    assert.deepEqual(validateVoiceDraft(clone), ['reference_required', 'transcript_required'])
    clone.referenceAudioPath = 'speaker.wav'
    assert.deepEqual(validateVoiceDraft(clone), ['transcript_required'])

    const combo = { ...createDefaultVoiceDraft(), mode: 'combo' as const, voiceDescription: '', referenceAudioPath: 'ref.wav' }
    assert.deepEqual(validateVoiceDraft(combo), [])
  })

  it('maps all four creation modes to existing voice MCP actions', () => {
    const base = createDefaultVoiceDraft()
    const design = buildVoicePreviewToolCall({ ...base, mode: 'design', name: 'Nora' })
    assert.equal(design.args.action, 'design_voice')
    assert.equal(design.args.speaker, 'Nora')

    const clone = buildVoicePreviewToolCall({
      ...base,
      mode: 'clone',
      referenceAudioPath: 'ref.wav',
      referenceTranscript: 'Original words',
      ttsText: 'Pronunciation override'
    })
    assert.equal(clone.args.action, 'clone_voice')
    assert.equal(clone.args.prompt_text, 'Original words')
    assert.equal(clone.args.tts_text, 'Pronunciation override')

    const index = buildVoicePreviewToolCall({
      ...base,
      mode: 'indextts',
      referenceAudioPath: 'ref.wav',
      emotionMode: 'vector',
      emotionVector: [0.5, 0, 0.5, 0, 0, 0.5, 0, 0]
    })
    assert.equal(index.args.action, 'synthesize_line')
    assert.equal(index.args.engine, 'indextts')
    assert.ok(Array.isArray(index.args.emo_vector))
    assert.ok((index.args.emo_vector as number[]).reduce((a, b) => a + b, 0) <= 0.8)

    const combo = buildVoicePreviewToolCall({ ...base, mode: 'combo' })
    assert.equal(combo.args.engine, 'voxcpm2_indextts')
  })

  it('selects a reusable speaker reference from each generation outcome', () => {
    const designDraft = createDefaultVoiceDraft()
    const designed = parseVoiceGenerationOutcome({ ok: true, data: { ok: true, wavPath: 'master.wav', durationSec: 2.5 } }, designDraft)
    assert.equal(designed.masterReferenceAudioPath, 'master.wav')
    assert.equal(designed.wavPath, 'master.wav')

    const cloneDraft = { ...designDraft, mode: 'clone' as const, referenceAudioPath: 'original.wav' }
    const cloned = parseVoiceGenerationOutcome({ ok: true, data: { wavPath: 'preview.wav' } }, cloneDraft)
    assert.equal(cloned.masterReferenceAudioPath, 'original.wav')

    const comboDraft = { ...designDraft, mode: 'combo' as const }
    const combo = parseVoiceGenerationOutcome({ ok: true, data: { wavPath: 'line.wav', designedMasterPath: 'designed.wav' } }, comboDraft)
    assert.equal(combo.masterReferenceAudioPath, 'designed.wav')

    const failed = parseVoiceGenerationOutcome({ ok: false, error: 'GPU OOM' }, designDraft)
    assert.equal(failed.ok, false)
    assert.equal(failed.error, 'GPU OOM')
  })

  it('round-trips voice profiles in Series Bible characters while preserving unknown fields and resolving ID collisions', () => {
    const existing: VoiceCharacterRecord[] = [{
      id: 'keep-me',
      name: 'Other',
      basePrompt: 'Keep existing',
      customMeta: { keep: true },
      voiceProfile: { speed: 1.1, emoPresets: { customEmotion: { strength: 0.5 } } }
    }, {
      id: 'v_hero',
      name: 'Hero'
    }]
    const draft = { ...createDefaultVoiceDraft(), name: 'Hero', sampleText: 'Saved preview line' }
    const outcome = parseVoiceGenerationOutcome({ ok: true, data: { wavPath: 'new-preview.wav', durationSec: 2 } }, draft)
    const saved = upsertVoiceCharacter(existing, draft, outcome, '')
    assert.equal(saved.characterId, 'v_hero-2')
    assert.equal(saved.characters.length, 3)
    const preserved = saved.characters.find((item) => item.id === 'keep-me')!
    assert.deepEqual(preserved.customMeta, { keep: true })
    assert.deepEqual((preserved.voiceProfile!.emoPresets as Record<string, unknown>).customEmotion, { strength: 0.5 })
    const existingHero = saved.characters.find((item) => item.id === 'v_hero')
    assert.equal(existingHero?.name, 'Hero')

    const loaded = draftFromVoiceCharacter(saved.characters[0])
    assert.equal(loaded?.draft.name, 'Hero')
    assert.equal(loaded?.draft.sampleText, 'Saved preview line')
    assert.equal(loaded?.previewWavPath, 'new-preview.wav')

    const updated = upsertVoiceCharacter(saved.characters, { ...draft, name: 'Hero Renamed' }, outcome, saved.characterId)
    assert.equal(updated.characters.filter((item) => item.id === saved.characterId).length, 1)
    assert.equal(updated.characters.find((item) => item.id === saved.characterId)?.name, 'Hero Renamed')
  })

  it('builds shot synthesis arguments that satisfy IndexTTS and VoxCPM2 reference contracts', () => {
    const index = buildVoiceShotToolArgs({ speaker: 'Nora', referenceAudioPath: 'master.wav', text: 'Line', engine: 'indextts', shotId: 's1', language: 'zh', triggerLipSync: true, addToTimeline: false })
    assert.equal(index.shot_id, 's1')
    assert.equal(index.speaker_audio_path, 'master.wav')
    assert.equal(index.trigger_lip_sync, true)

    const vox = buildVoiceShotToolArgs({ speaker: 'Nora', referenceAudioPath: 'master.wav', transcript: 'Ref text', text: 'Line', engine: 'voxcpm2', shotId: 's2', language: 'en', triggerLipSync: false, addToTimeline: true })
    assert.equal(vox.prompt_wav_path, 'master.wav')
    assert.equal(vox.prompt_text, 'Ref text')
    assert.equal(vox.add_to_timeline, true)
  })

  it('builds voice descriptions with deduplicated tags and localized style presets', () => {
    const tag = VOICE_DESCRIPTOR_TAGS[1]
    const once = appendVoiceDescriptorTag('温暖女声', tag, true)
    assert.ok(once.includes(tag.tokenZh))
    assert.equal(appendVoiceDescriptorTag(once, tag, true), once)
    const enTag = appendVoiceDescriptorTag('warm voice', tag, false)
    assert.doesNotMatch(enTag, /[一-龥]/)
    assert.equal(VOICE_STYLE_PRESETS.length, 6)
    for (const preset of VOICE_STYLE_PRESETS) {
      assert.doesNotMatch(preset.descEn, /[一-龥]/)
      assert.doesNotMatch(preset.sampleEn, /[一-龥]/)
      const applied = applyVoiceStylePreset(createDefaultVoiceDraft('en'), preset, false)
      assert.equal(applied.targetGender, preset.gender)
      assert.equal(validateVoiceDraft(applied).length, 0)
    }
  })

  it('applies emotion presets with clamping and manages A/B takes plus save-as-new copies', () => {
    const base = { ...createDefaultVoiceDraft(), name: 'A/B Voice' }
    const emo = applyEmotionVectorPreset(base, EMOTION_VECTOR_PRESETS[2].vector)
    assert.equal(emo.emotionMode, 'vector')
    assert.ok(emo.emotionVector.reduce((a, b) => a + b, 0) <= 0.8)

    const o1 = parseVoiceGenerationOutcome({ ok: true, data: { ok: true, wavPath: 'take1.wav' } }, base)
    const t1 = makeVoiceTake(base, o1, new Set(), 1000)
    const o2 = parseVoiceGenerationOutcome({ ok: true, data: { ok: true, wavPath: 'take2.wav' } }, { ...base, sampleText: 'Second line' })
    const t2 = makeVoiceTake({ ...base, sampleText: 'Second line' }, o2, new Set([t1.id]), 1000)
    assert.notEqual(t1.id, t2.id)
    const list = appendVoiceTake(appendVoiceTake([], t1), t2)
    assert.equal(list.length, 2)
    assert.equal(appendVoiceTake(list, t1).length, 2)

    const firstSave = upsertVoiceCharacter([], base, o1, '')
    const copySave = upsertVoiceCharacter(firstSave.characters, { ...base, name: 'A/B Copy' }, o1, firstSave.characterId, { saveAsNew: true })
    assert.equal(copySave.characters.length, 2)
    assert.notEqual(copySave.characterId, firstSave.characterId)
    assert.equal(copySave.characters.find((c) => c.id === firstSave.characterId)?.name, 'A/B Voice')
  })

  it('extracts normalized peaks from PCM16 WAV buffers', () => {
    const sampleRate = 48000
    const frames = sampleRate
    const buf = new ArrayBuffer(44 + frames * 2)
    const view = new DataView(buf)
    const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)) }
    writeStr(0, 'RIFF')
    view.setUint32(4, 36 + frames * 2, true)
    writeStr(8, 'WAVE')
    writeStr(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    writeStr(36, 'data')
    view.setUint32(40, frames * 2, true)
    for (let i = 0; i < frames; i++) {
      const amp = i < frames / 2 ? 8000 : 28000
      view.setInt16(44 + i * 2, i % 2 === 0 ? amp : -amp, true)
    }
    const peaks = computeWavPeaks(buf, 20)
    assert.equal(peaks.length, 20)
    assert.ok(Math.max(...peaks.slice(0, 10)) > 0.2)
    assert.ok(Math.max(...peaks.slice(10)) > Math.max(...peaks.slice(0, 10)))
    assert.deepEqual(computeWavPeaks(new ArrayBuffer(10), 20), [])
  })
})
