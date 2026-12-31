// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type {
  VoiceEmotionMode,
  VoiceReverbPreset,
  VoiceTargetGender
} from './voiceStudioTypes'
import { clampIndexTtsEmoVector } from './voiceQcEngine'

export const VOICE_LIBRARY_BIBLE_ID = 'voice-library'

export type VoiceCreationMode = 'design' | 'clone' | 'indextts' | 'combo'
export type VoiceDraftLanguage = 'zh' | 'en' | 'ja' | 'ko'

export interface VoiceCreatorDraft {
  mode: VoiceCreationMode
  name: string
  voiceDescription: string
  sampleText: string
  ttsText: string
  language: VoiceDraftLanguage
  targetGender: VoiceTargetGender
  referenceAudioPath: string
  referenceTranscript: string
  emotionMode: VoiceEmotionMode
  emotionAudioPath: string
  emotionText: string
  emotionVector: number[]
  durationFactor: number
  reverbPreset: VoiceReverbPreset
  masterPostprocess: boolean
}

export type VoiceDraftErrorCode =
  | 'name_required'
  | 'description_required'
  | 'reference_required'
  | 'transcript_required'
  | 'text_required'

export interface VoicePreviewOutcome {
  ok: boolean
  wavPath: string
  masterReferenceAudioPath: string
  engineUsed: string
  designedMasterPath: string
  medianF0Hz: number
  durationSec: number
  error: string
}

export interface VoiceCharacterRecord {
  id: string
  name: string
  basePrompt?: string
  voiceProfile?: Record<string, unknown>
  [key: string]: unknown
}

export interface VoiceDescriptorTag {
  id: string
  labelZh: string
  labelEn: string
  tokenZh: string
  tokenEn: string
}

export const VOICE_DESCRIPTOR_TAGS: VoiceDescriptorTag[] = [
  { id: 'clear', labelZh: '清透', labelEn: 'Clear', tokenZh: '音色清透明亮', tokenEn: 'clear and airy tone' },
  { id: 'magnetic', labelZh: '磁性', labelEn: 'Magnetic', tokenZh: '低中频磁性饱满', tokenEn: 'rich magnetic resonance' },
  { id: 'warm', labelZh: '温柔治愈', labelEn: 'Warm', tokenZh: '温柔亲切有暖意', tokenEn: 'warm and comforting delivery' },
  { id: 'raspy', labelZh: '微沙哑颗粒', labelEn: 'Slightly Raspy', tokenZh: '带轻微沙哑颗粒感', tokenEn: 'subtle raspy texture' },
  { id: 'breathy', labelZh: '气声亲密', labelEn: 'Intimate Breath', tokenZh: '带轻微气声、贴耳低语感', tokenEn: 'soft breathy intimacy' },
  { id: 'deep', labelZh: '低沉厚重', labelEn: 'Deep & Resonant', tokenZh: '低音沉稳厚重', tokenEn: 'deep resonant low end' },
  { id: 'youth', labelZh: '少年感', labelEn: 'Youthful', tokenZh: '清亮少年感嗓音', tokenEn: 'bright youthful timbre' },
  { id: 'mature', labelZh: '成熟御姐', labelEn: 'Mature Feminine', tokenZh: '成熟冷艳御姐气质', tokenEn: 'poised mature feminine quality' },
  { id: 'broadcast', labelZh: '播音腔', labelEn: 'Broadcast', tokenZh: '字正腔圆专业播音腔', tokenEn: 'polished broadcast articulation' },
  { id: 'doc', labelZh: '纪录片旁白', labelEn: 'Documentary', tokenZh: '自然松弛的纪录片旁白感', tokenEn: 'relaxed documentary narration' },
  { id: 'calmPace', labelZh: '语速从容', labelEn: 'Measured Pace', tokenZh: '语速从容、停顿自然', tokenEn: 'measured pace with natural pauses' },
  { id: 'drama', labelZh: '戏剧张力', labelEn: 'Dramatic', tokenZh: '富有情绪层次与戏剧张力', tokenEn: 'expressive dramatic dynamics' }
]

export function appendVoiceDescriptorTag(current: string, tag: VoiceDescriptorTag, isZh: boolean): string {
  const token = (isZh ? tag.tokenZh : tag.tokenEn).trim()
  const trimmed = current.trim()
  if (!token || trimmed.includes(token)) return current
  if (!trimmed) return token
  return `${trimmed.replace(/[，,、\s]+$/, '')}${isZh ? '，' : ', '}${token}`
}

export interface VoiceStylePreset {
  id: string
  nameZh: string
  nameEn: string
  gender: VoiceTargetGender
  descZh: string
  descEn: string
  sampleZh: string
  sampleEn: string
}

export const VOICE_STYLE_PRESETS: VoiceStylePreset[] = [
  {
    id: 'cinema_narrator',
    nameZh: '电影旁白女声',
    nameEn: 'Cinema Narrator',
    gender: 'female_adult',
    descZh: '低沉温暖、富有叙事感的成年女声，气息稳定，电影预告片旁白气质',
    descEn: 'Low, warm narrative adult female voice, steady breath, cinematic trailer narration quality',
    sampleZh: '当夜色降临，真正重要的故事才刚刚开始。',
    sampleEn: 'When night falls, the story that truly matters is just beginning.'
  },
  {
    id: 'doc_male',
    nameZh: '磁性纪录男声',
    nameEn: 'Deep Documentary',
    gender: 'male_adult',
    descZh: '成熟沉稳的男中音，低中频磁性饱满，自然松弛的纪录片旁白，语速从容',
    descEn: 'Mature baritone male voice, rich magnetic low-mid range, relaxed documentary delivery',
    sampleZh: '在广袤的冰川之下，生命以我们难以想象的方式延续。',
    sampleEn: 'Beneath the vast glacier, life endures in ways we can barely imagine.'
  },
  {
    id: 'bright_girl',
    nameZh: '元气少女音',
    nameEn: 'Bright & Youthful',
    gender: 'female_adult',
    descZh: '清亮甜美的年轻女声，元气满满，咬字轻快活泼，自然不生硬',
    descEn: 'Bright, sweet young female voice, energetic and lively articulation, natural and unforced',
    sampleZh: '出发吧！今天的奇遇，一定超乎你的想象！',
    sampleEn: 'Let us go! Today is going to be more amazing than you ever imagined!'
  },
  {
    id: 'news_anchor',
    nameZh: '新闻主播',
    nameEn: 'News Anchor',
    gender: 'male_adult',
    descZh: '字正腔圆的专业播音腔，沉稳可信，节奏均匀，重音清晰',
    descEn: 'Polished broadcast voice, calm and trustworthy, even rhythm with crisp emphasis',
    sampleZh: '欢迎收看本期资讯，以下是今天的重点内容。',
    sampleEn: 'Welcome to this briefing. Here are today’s top stories.'
  },
  {
    id: 'cold_villain',
    nameZh: '冷峻反派',
    nameEn: 'Cold Villain',
    gender: 'male_adult',
    descZh: '冷峻低沉的男声，微带沙哑颗粒与压迫感，语速缓慢，情绪克制而危险',
    descEn: 'Cold, low male voice with slight rasp and menace, slow measured pace, restrained tension',
    sampleZh: '你以为结束了？游戏才刚刚开始。',
    sampleEn: 'You thought it was over? The game has only just begun.'
  },
  {
    id: 'gentle_story',
    nameZh: '温柔睡前故事',
    nameEn: 'Gentle Bedtime',
    gender: 'neutral',
    descZh: '轻柔温暖的中性声线，带轻微气声与亲近感，语速舒缓，安抚治愈',
    descEn: 'Soft, warm intimate voice with gentle breathiness, soothing slow tempo and comforting tone',
    sampleZh: '月亮升起来了，闭上眼睛，听风慢慢讲故事。',
    sampleEn: 'The moon is rising. Close your eyes and listen to the wind tell its story.'
  }
]

export function applyVoiceStylePreset(draft: VoiceCreatorDraft, preset: VoiceStylePreset, isZh: boolean): VoiceCreatorDraft {
  return {
    ...draft,
    targetGender: preset.gender,
    voiceDescription: isZh ? preset.descZh : preset.descEn,
    sampleText: isZh ? preset.sampleZh : preset.sampleEn
  }
}

export const EMOTION_VECTOR_PRESETS: Array<{ id: string; vector: number[] }> = [
  { id: 'happy', vector: [0.48, 0, 0, 0, 0, 0, 0.08, 0.12] },
  { id: 'calm', vector: [0, 0, 0, 0, 0, 0, 0, 0.55] },
  { id: 'angry', vector: [0, 0.58, 0, 0.08, 0.1, 0, 0, 0] },
  { id: 'sad', vector: [0, 0, 0.12, 0, 0, 0.12, 0, 0.1] },
  { id: 'surprised', vector: [0.18, 0, 0, 0, 0, 0, 0.52, 0] },
  { id: 'tense', vector: [0, 0.2, 0, 0.4, 0.08, 0, 0.12, 0] }
]

export function applyEmotionVectorPreset(draft: VoiceCreatorDraft, vector: number[]): VoiceCreatorDraft {
  return {
    ...draft,
    emotionMode: 'vector',
    emotionVector: clampIndexTtsEmoVector(vector).vector || vector.slice(0, 8)
  }
}

export interface VoiceTake {
  id: string
  wavPath: string
  outcome: VoicePreviewOutcome
  draftSnapshot: VoiceCreatorDraft
  draftSignature: string
  createdAt: number
}

export const MAX_SESSION_VOICE_TAKES = 16

export function makeVoiceTake(draft: VoiceCreatorDraft, outcome: VoicePreviewOutcome, existingIds: ReadonlySet<string>, now = Date.now()): VoiceTake {
  let id = `take_${now.toString(36)}`
  let suffix = 2
  while (existingIds.has(id)) id = `take_${now.toString(36)}_${suffix++}`
  const clonedDraft = { ...draft, emotionVector: [...draft.emotionVector] }
  return {
    id,
    wavPath: outcome.wavPath,
    outcome: { ...outcome },
    draftSnapshot: clonedDraft,
    draftSignature: JSON.stringify(clonedDraft),
    createdAt: now
  }
}

export function appendVoiceTake(takes: readonly VoiceTake[], take: VoiceTake, max = MAX_SESSION_VOICE_TAKES): VoiceTake[] {
  const rest = takes.filter((item) => item.wavPath !== take.wavPath)
  return [take, ...rest].slice(0, max)
}

export function computeWavPeaks(buffer: ArrayBuffer, buckets = 96): number[] {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 44 || buckets < 1) return []
  const view = new DataView(buffer)
  if (view.getUint32(0, false) !== 0x52494646 || view.getUint32(8, false) !== 0x57415645) return []
  let offset = 12
  let format = 1
  let channels = 1
  let bitsPerSample = 16
  let dataOffset = -1
  let dataSize = 0
  while (offset + 8 <= buffer.byteLength) {
    const chunkId = view.getUint32(offset, false)
    const chunkSize = view.getUint32(offset + 4, true)
    const body = offset + 8
    if (body + chunkSize > buffer.byteLength) break
    if (chunkId === 0x666d7420 && chunkSize >= 16) {
      format = view.getUint16(body, true)
      channels = Math.max(1, view.getUint16(body + 2, true))
      bitsPerSample = view.getUint16(body + 14, true)
    } else if (chunkId === 0x64617461) {
      dataOffset = body
      dataSize = chunkSize
      break
    }
    offset = body + chunkSize + (chunkSize % 2)
  }
  if (dataOffset < 0 || dataSize <= 0) return []
  const bytesPerSample = bitsPerSample / 8
  if ((format !== 1 && format !== 3) || bytesPerSample <= 0) return []
  const frameBytes = bytesPerSample * channels
  const totalFrames = Math.floor(dataSize / frameBytes)
  if (totalFrames <= 0) return []
  const peaks = new Array<number>(buckets).fill(0)
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor((b / buckets) * totalFrames)
    const end = Math.max(start + 1, Math.floor(((b + 1) / buckets) * totalFrames))
    const step = Math.max(1, Math.floor((end - start) / 64))
    let maxAbs = 0
    for (let f = start; f < end && f < totalFrames; f += step) {
      const sampleOffset = dataOffset + f * frameBytes
      let sample = 0
      if (format === 1 && bitsPerSample === 16) sample = Math.abs(view.getInt16(sampleOffset, true)) / 32768
      else if (format === 1 && bitsPerSample === 24) {
        const v = view.getUint8(sampleOffset) | (view.getUint8(sampleOffset + 1) << 8) | (view.getUint8(sampleOffset + 2) << 16)
        sample = Math.abs(v & 0x800000 ? v - 0x1000000 : v) / 8388608
      } else if (format === 1 && bitsPerSample === 32) sample = Math.abs(view.getInt32(sampleOffset, true)) / 2147483648
      else if (format === 3 && bitsPerSample === 32) sample = Math.min(1, Math.abs(view.getFloat32(sampleOffset, true)))
      if (sample > maxAbs) maxAbs = sample
    }
    peaks[b] = maxAbs
  }
  const globalMax = Math.max(...peaks)
  if (globalMax <= 0) return peaks.map(() => 0.06)
  return peaks.map((p) => Math.max(0.06, Math.min(1, p / globalMax)))
}

export function createDefaultVoiceDraft(locale: VoiceDraftLanguage = 'zh'): VoiceCreatorDraft {
  const isZh = locale === 'zh'
  return {
    mode: 'design',
    name: '',
    voiceDescription: isZh
      ? '清晰温暖、亲切自然的成年女声，语速从容，电影感叙事'
      : 'Clear, warm and natural adult female voice with a calm cinematic documentary tone',
    sampleText: isZh
      ? '欢迎来到 DirectCut，我们一起把脑海里的故事变成画面。'
      : 'Welcome to DirectCut. Let us turn the stories in our minds into moving pictures.',
    ttsText: '',
    language: 'zh',
    targetGender: 'female_adult',
    referenceAudioPath: '',
    referenceTranscript: '',
    emotionMode: 'inherit',
    emotionAudioPath: '',
    emotionText: '',
    emotionVector: [0, 0, 0, 0, 0, 0, 0, 0.2],
    durationFactor: 1,
    reverbPreset: 'none',
    masterPostprocess: true
  }
}

export function validateVoiceDraft(draft: VoiceCreatorDraft, requireName = false): VoiceDraftErrorCode[] {
  const errors: VoiceDraftErrorCode[] = []
  if (requireName && !draft.name.trim()) errors.push('name_required')
  const needsDescription = draft.mode === 'design' || (draft.mode === 'combo' && !draft.referenceAudioPath.trim())
  if (needsDescription && !draft.voiceDescription.trim()) errors.push('description_required')
  if ((draft.mode === 'clone' || draft.mode === 'indextts') && !draft.referenceAudioPath.trim()) {
    errors.push('reference_required')
  }
  if (draft.mode === 'clone' && !draft.referenceTranscript.trim()) errors.push('transcript_required')
  if (!draft.sampleText.trim()) errors.push('text_required')
  return errors
}

export function buildVoicePreviewToolCall(draft: VoiceCreatorDraft): {
  tool: 'manage_voice_studio'
  args: Record<string, unknown>
} {
  const speaker = draft.name.trim() || 'character'
  const common = {
    speaker,
    text: draft.sampleText.trim(),
    language: draft.language,
    target_gender: draft.targetGender,
    master_postprocess: draft.masterPostprocess
  }
  if (draft.mode === 'design') {
    return {
      tool: 'manage_voice_studio',
      args: {
        action: 'design_voice',
        ...common,
        voice_description: draft.voiceDescription.trim()
      }
    }
  }
  if (draft.mode === 'clone') {
    return {
      tool: 'manage_voice_studio',
      args: {
        action: 'clone_voice',
        ...common,
        ...(draft.ttsText.trim() ? { tts_text: draft.ttsText.trim() } : {}),
        prompt_wav_path: draft.referenceAudioPath.trim(),
        prompt_text: draft.referenceTranscript.trim(),
        ...(draft.voiceDescription.trim() ? { voice_description: draft.voiceDescription.trim() } : {}),
        reverb_preset: draft.reverbPreset
      }
    }
  }
  const emotionArgs = draft.emotionMode === 'audio' && draft.emotionAudioPath.trim()
    ? { emo_mode: 'audio', emo_audio_prompt: draft.emotionAudioPath.trim() }
    : draft.emotionMode === 'vector'
      ? { emo_mode: 'vector', emo_vector: clampIndexTtsEmoVector(draft.emotionVector).vector }
      : draft.emotionMode === 'text' && draft.emotionText.trim()
        ? { emo_mode: 'text', emo_text: draft.emotionText.trim() }
        : { emo_mode: 'inherit' }
  return {
    tool: 'manage_voice_studio',
    args: {
      action: 'synthesize_line',
      engine: draft.mode === 'combo' ? 'voxcpm2_indextts' : 'indextts',
      ...common,
      tts_text: draft.ttsText.trim() || undefined,
      voice_description: draft.voiceDescription.trim() || undefined,
      speaker_audio_path: draft.referenceAudioPath.trim() || undefined,
      ...emotionArgs,
      duration_factor: draft.durationFactor,
      reverb_preset: draft.reverbPreset
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function parseVoiceGenerationOutcome(
  response: { ok?: boolean; error?: string; data?: unknown } | null | undefined,
  draft: VoiceCreatorDraft
): VoicePreviewOutcome {
  const data = asRecord(response?.data)
  const wavPath = stringValue(data.wavPath)
  const ok = Boolean(response?.ok && data.ok !== false && wavPath)
  const designedMasterPath = stringValue(data.designedMasterPath)
  const masterReferenceAudioPath = draft.mode === 'design'
    ? wavPath
    : draft.mode === 'combo'
      ? designedMasterPath || draft.referenceAudioPath.trim() || wavPath
      : draft.referenceAudioPath.trim()
  const qc = asRecord(data.qc)
  return {
    ok,
    wavPath,
    masterReferenceAudioPath,
    engineUsed: stringValue(data.engineUsed) || (draft.mode === 'design' || draft.mode === 'clone' ? 'voxcpm2' : 'indextts'),
    designedMasterPath,
    medianF0Hz: typeof qc.medianF0Hz === 'number' ? qc.medianF0Hz : 0,
    durationSec: typeof data.durationSec === 'number' ? data.durationSec : 0,
    error: ok ? '' : stringValue(data.error) || response?.error || 'Voice generation failed'
  }
}

export function makeVoiceCharacterId(name: string, existingIds: ReadonlySet<string>): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'voice'
  const base = `v_${slug}`
  if (!existingIds.has(base)) return base
  let index = 2
  while (existingIds.has(`${base}-${index}`)) index += 1
  return `${base}-${index}`
}

export function upsertVoiceCharacter(
  characters: readonly VoiceCharacterRecord[],
  draft: VoiceCreatorDraft,
  outcome: VoicePreviewOutcome,
  selectedCharacterId: string,
  options?: { saveAsNew?: boolean }
): { characters: VoiceCharacterRecord[]; characterId: string } {
  const next = characters.map((item) => ({ ...item }))
  const targetId = options?.saveAsNew ? '' : selectedCharacterId
  const existingIndex = targetId ? next.findIndex((item) => item.id === targetId) : -1
  const characterId = existingIndex >= 0
    ? next[existingIndex].id
    : makeVoiceCharacterId(draft.name, new Set(next.map((item) => item.id)))
  const previous = existingIndex >= 0 ? next[existingIndex] : undefined
  const previousProfile = asRecord(previous?.voiceProfile)
  const previousPresets = asRecord(previousProfile.emoPresets)
  const voiceProfile = {
    ...previousProfile,
    engine: draft.mode === 'design' || draft.mode === 'clone' ? 'voxcpm2' : 'indextts',
    speakerRefAudio: outcome.masterReferenceAudioPath,
    voiceDescription: draft.voiceDescription.trim(),
    toneNotes: draft.referenceTranscript.trim() || stringValue(previousProfile.toneNotes),
    speed: draft.durationFactor,
    medianF0Hz: outcome.medianF0Hz || (typeof previousProfile.medianF0Hz === 'number' ? previousProfile.medianF0Hz : 0),
    sampleRate: 48000,
    voiceId: characterId,
    emoPresets: {
      ...previousPresets,
      creator: {
        source: draft.mode,
        language: draft.language,
        targetGender: draft.targetGender,
        previewWavPath: outcome.wavPath,
        durationSec: outcome.durationSec,
        sampleText: draft.sampleText.trim(),
        ttsText: draft.ttsText.trim(),
        emotionText: draft.emotionText.trim(),
        emotionAudioPath: draft.emotionAudioPath.trim(),
        promptText: draft.referenceTranscript.trim(),
        emotionMode: draft.emotionMode,
        emotionVector: draft.emotionVector,
        durationFactor: draft.durationFactor,
        reverbPreset: draft.reverbPreset
      }
    }
  }
  const nextCharacter: VoiceCharacterRecord = {
    ...(previous || {}),
    id: characterId,
    name: draft.name.trim(),
    basePrompt: draft.voiceDescription.trim() || previous?.basePrompt || '',
    voiceProfile
  }
  if (existingIndex >= 0) next[existingIndex] = nextCharacter
  else next.unshift(nextCharacter)
  return { characters: next, characterId }
}

export function draftFromVoiceCharacter(record: VoiceCharacterRecord): {
  draft: VoiceCreatorDraft
  previewWavPath: string
  durationSec: number
} | null {
  const profile = asRecord(record.voiceProfile)
  if (!record.id || !record.name || (!profile.speakerRefAudio && !profile.voiceDescription)) return null
  const presets = asRecord(profile.emoPresets)
  const creator = asRecord(presets.creator)
  const rawMode = stringValue(creator.source)
  const mode: VoiceCreationMode = rawMode === 'design' || rawMode === 'clone' || rawMode === 'indextts' || rawMode === 'combo'
    ? rawMode
    : 'indextts'
  const languageRaw = stringValue(creator.language)
  const language: VoiceDraftLanguage = languageRaw === 'en' || languageRaw === 'ja' || languageRaw === 'ko' ? languageRaw : 'zh'
  const genderRaw = stringValue(creator.targetGender)
  const targetGender: VoiceTargetGender = genderRaw === 'male_adult' || genderRaw === 'neutral' ? genderRaw : 'female_adult'
  const emoModeRaw = stringValue(creator.emotionMode)
  const emotionMode: VoiceEmotionMode = emoModeRaw === 'audio' || emoModeRaw === 'vector' || emoModeRaw === 'text' ? emoModeRaw : 'inherit'
  const referenceAudioPath = stringValue(profile.speakerRefAudio)
  const previewWavPath = stringValue(creator.previewWavPath) || referenceAudioPath
  const promptText = stringValue(creator.promptText)
  return {
    draft: {
      ...createDefaultVoiceDraft(),
      mode,
      name: record.name,
      voiceDescription: stringValue(profile.voiceDescription),
      sampleText: stringValue(creator.sampleText) || createDefaultVoiceDraft().sampleText,
      ttsText: stringValue(creator.ttsText),
      language,
      targetGender,
      referenceAudioPath: mode === 'clone' || mode === 'indextts' || mode === 'combo' ? referenceAudioPath : '',
      referenceTranscript: promptText || stringValue(profile.toneNotes),
      emotionMode,
      emotionText: stringValue(creator.emotionText),
      emotionAudioPath: stringValue(creator.emotionAudioPath),
      emotionVector: Array.isArray(creator.emotionVector) ? creator.emotionVector.filter((n): n is number => typeof n === 'number') : [0, 0, 0, 0, 0, 0, 0, 0.2],
      durationFactor: typeof profile.speed === 'number' ? profile.speed : 1,
      reverbPreset: creator.reverbPreset === 'room_045s' || creator.reverbPreset === 'stage_pa_15s' ? creator.reverbPreset : 'none'
    },
    previewWavPath,
    durationSec: typeof creator.durationSec === 'number' ? creator.durationSec : 0
  }
}

export function buildVoiceShotToolArgs(input: {
  speaker: string
  referenceAudioPath: string
  text: string
  transcript?: string
  voiceDescription?: string
  engine: 'indextts' | 'voxcpm2'
  shotId: string
  language: VoiceDraftLanguage
  triggerLipSync: boolean
  addToTimeline: boolean
}): Record<string, unknown> {
  return {
    action: 'synthesize_line',
    engine: input.engine,
    speaker: input.speaker.trim() || undefined,
    text: input.text.trim(),
    speaker_audio_path: input.referenceAudioPath,
    ...(input.engine === 'voxcpm2'
      ? { prompt_wav_path: input.referenceAudioPath, prompt_text: (input.transcript || '').trim() }
      : {}),
    ...(input.voiceDescription?.trim() ? { voice_description: input.voiceDescription.trim() } : {}),
    shot_id: input.shotId,
    bind_to_shot: true,
    trigger_lip_sync: input.triggerLipSync,
    add_to_timeline: input.addToTimeline,
    language: input.language
  }
}
