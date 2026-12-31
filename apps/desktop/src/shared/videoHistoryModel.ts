// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export const MAX_VIDEO_HISTORY_ITEMS = 200
export const VIDEO_HISTORY_CHANGED_EVENT = 'directcut:video-history-changed'

export type VideoTaskMode = 't2va' | 'i2va' | 'fl2va' | 'ref2va' | 'motion2va' | 'viggle_swap' | 'viggle_edit'
export type VideoResolutionPreset = '480p' | '544p' | '768p' | '1080p'
export type VideoAspectPreset = '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9'
export type VideoHistoryTaskFilter = 'all' | VideoTaskMode

export interface VideoGeneratorFormSnapshot {
  name: string
  mode: VideoTaskMode
  prompt: string
  audioPrompt: string
  dialogue: string
  speaker: string
  videoEngine: string
  resolutionTier: VideoResolutionPreset
  aspectRatio: VideoAspectPreset
  width: number
  height: number
  durationSec: number
  frames: number
  fps: number
  steps: number
  seed: number
  generateAudio: boolean
  spark: boolean
  facefix: boolean
  twoStageUpscaler: string
  firstFrameAssetId: string
  lastFrameAssetId: string
  refAssetIds: string[]
  motionVideoAssetId: string
  motionVideoPath: string
  motionStrength: number
  viggleQuant: string
  vigglePins: string
  viggleMegapixels: number
  loraPath: string
  loraStrength: number
  vramBudget: string
}

export interface VideoHistoryEntry {
  id: string
  createdAt: number
  task: VideoTaskMode
  shotId: string
  takeId: string
  outputPath: string
  name: string
  prompt: string
  model: string
  tier: string
  width: number
  height: number
  aspectRatio: string
  durationSec: number
  frames: number
  fps: number
  seed: number
  steps: number
  wallSec: number
  favorite: boolean
  form: VideoGeneratorFormSnapshot
}

export const VIDEO_RESOLUTION_PRESETS: VideoResolutionPreset[] = ['480p', '544p', '768p', '1080p']
export const VIDEO_ASPECT_PRESETS: VideoAspectPreset[] = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
export const VIDEO_TASK_MODES: VideoTaskMode[] = ['t2va', 'i2va', 'fl2va', 'ref2va', 'motion2va', 'viggle_swap', 'viggle_edit']

const VIDEO_DIM_MATRIX: Record<VideoAspectPreset, Record<VideoResolutionPreset, [number, number]>> = {
  '16:9': { '480p': [832, 480], '544p': [960, 544], '768p': [1344, 768], '1080p': [1920, 1088] },
  '9:16': { '480p': [480, 832], '544p': [544, 960], '768p': [768, 1344], '1080p': [1088, 1920] },
  '1:1': { '480p': [608, 608], '544p': [736, 736], '768p': [992, 992], '1080p': [1440, 1440] },
  '4:3': { '480p': [704, 544], '544p': [832, 640], '768p': [1152, 864], '1080p': [1664, 1248] },
  '3:4': { '480p': [544, 704], '544p': [640, 832], '768p': [864, 1152], '1080p': [1248, 1664] },
  '21:9': { '480p': [960, 416], '544p': [1120, 480], '768p': [1536, 640], '1080p': [2176, 928] }
}

export const DEFAULT_VIDEO_FORM_SNAPSHOT: VideoGeneratorFormSnapshot = {
  name: '',
  mode: 't2va',
  prompt: '',
  audioPrompt: '',
  dialogue: '',
  speaker: '',
  videoEngine: 'auto',
  resolutionTier: '544p',
  aspectRatio: '16:9',
  width: 960,
  height: 544,
  durationSec: 3,
  frames: 73,
  fps: 24,
  steps: 8,
  seed: 20261226,
  generateAudio: true,
  spark: true,
  facefix: false,
  twoStageUpscaler: 'none',
  firstFrameAssetId: '',
  lastFrameAssetId: '',
  refAssetIds: [],
  motionVideoAssetId: '',
  motionVideoPath: '',
  motionStrength: 0.9,
  viggleQuant: 'auto',
  vigglePins: '',
  viggleMegapixels: 0.38,
  loraPath: '',
  loraStrength: 0.8,
  vramBudget: ''
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback
}

export function normalizeVideoTaskMode(v: unknown): VideoTaskMode {
  return v === 'i2va' || v === 'fl2va' || v === 'ref2va' || v === 'motion2va' || v === 'viggle_swap' || v === 'viggle_edit' ? v : 't2va'
}

export function normalizeVideoResolution(v: unknown): VideoResolutionPreset {
  return v === '480p' || v === '768p' || v === '1080p' ? v : '544p'
}

export function normalizeVideoAspect(v: unknown): VideoAspectPreset {
  return v === '9:16' || v === '1:1' || v === '4:3' || v === '3:4' || v === '21:9' ? v : '16:9'
}

export function resolveVideoPresetDims(
  tier: VideoResolutionPreset,
  ratio: VideoAspectPreset
): { width: number; height: number } {
  const pair = VIDEO_DIM_MATRIX[ratio]?.[tier] || VIDEO_DIM_MATRIX['16:9']['544p']
  return { width: pair[0], height: pair[1] }
}

/** Aligns duration to H3 `17k + 5` frame count inside [5, 362]. */
export function alignVideoDurationFrames(durationSec: number, fps = 24): number {
  const effFps = fps > 0 ? fps : 24
  const clampedSec = Math.max(0.2, Math.min(20, Number.isFinite(durationSec) ? durationSec : 3))
  const raw = Math.max(5, Math.min(362, Math.round(clampedSec * effFps)))
  const k = Math.max(0, Math.round((raw - 5) / 17))
  return Math.max(5, Math.min(362, 17 * k + 5))
}

export function buildVideoFormSnapshot(
  raw: Record<string, unknown> = {},
  overrides?: Partial<VideoGeneratorFormSnapshot>
): VideoGeneratorFormSnapshot {
  const resolutionTier = normalizeVideoResolution(raw.resolutionTier ?? raw.resolution)
  const aspectRatio = normalizeVideoAspect(raw.aspectRatio)
  const dims = resolveVideoPresetDims(resolutionTier, aspectRatio)
  const fps = Math.max(1, Math.min(60, num(raw.fps, DEFAULT_VIDEO_FORM_SNAPSHOT.fps)))
  const durationSec = Math.max(0.2, Math.min(20, num(raw.durationSec, DEFAULT_VIDEO_FORM_SNAPSHOT.durationSec)))
  const width = Math.round(num(raw.width, dims.width)) || dims.width
  const height = Math.round(num(raw.height, dims.height)) || dims.height
  const refAssetIds = Array.isArray(raw.refAssetIds)
    ? raw.refAssetIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : []
  const base: VideoGeneratorFormSnapshot = {
    name: str(raw.name),
    mode: normalizeVideoTaskMode(raw.mode),
    prompt: str(raw.prompt),
    audioPrompt: str(raw.audioPrompt),
    dialogue: str(raw.dialogue),
    speaker: str(raw.speaker),
    videoEngine: str(raw.videoEngine, DEFAULT_VIDEO_FORM_SNAPSHOT.videoEngine) || 'auto',
    resolutionTier,
    aspectRatio,
    width,
    height,
    durationSec,
    frames: Math.round(num(raw.frames, alignVideoDurationFrames(durationSec, fps))),
    fps,
    steps: Math.max(1, Math.min(120, Math.round(num(raw.steps, DEFAULT_VIDEO_FORM_SNAPSHOT.steps)))),
    seed: Math.round(num(raw.seed, DEFAULT_VIDEO_FORM_SNAPSHOT.seed)),
    generateAudio: bool(raw.generateAudio, DEFAULT_VIDEO_FORM_SNAPSHOT.generateAudio),
    spark: bool(raw.spark, DEFAULT_VIDEO_FORM_SNAPSHOT.spark),
    facefix: bool(raw.facefix, DEFAULT_VIDEO_FORM_SNAPSHOT.facefix),
    twoStageUpscaler: str(raw.twoStageUpscaler, 'none') || 'none',
    firstFrameAssetId: str(raw.firstFrameAssetId),
    lastFrameAssetId: str(raw.lastFrameAssetId),
    refAssetIds,
    motionVideoAssetId: str(raw.motionVideoAssetId),
    motionVideoPath: str(raw.motionVideoPath),
    motionStrength: Math.max(0.1, Math.min(2, num(raw.motionStrength, 0.9))),
    viggleQuant: str(raw.viggleQuant, 'auto') || 'auto',
    vigglePins: str(raw.vigglePins),
    viggleMegapixels: Math.max(0.15, Math.min(0.85, num(raw.viggleMegapixels, 0.38))),
    loraPath: str(raw.loraPath),
    loraStrength: Math.max(0, Math.min(2, num(raw.loraStrength, 0.8))),
    vramBudget: str(raw.vramBudget)
  }
  if (base.mode === 'viggle_swap' || base.mode === 'viggle_edit') base.videoEngine = base.mode
  if (!overrides) return base
  const merged = { ...base, ...overrides }
  merged.mode = normalizeVideoTaskMode(merged.mode)
  if (merged.mode === 'viggle_swap' || merged.mode === 'viggle_edit') merged.videoEngine = merged.mode
  merged.resolutionTier = normalizeVideoResolution(merged.resolutionTier)
  merged.aspectRatio = normalizeVideoAspect(merged.aspectRatio)
  merged.refAssetIds = Array.isArray(overrides.refAssetIds) ? overrides.refAssetIds.filter(Boolean) : base.refAssetIds
  return merged
}

export type VideoFormInvalidReason = 'prompt' | 'firstFrame' | 'lastFrame' | 'ref' | 'motion' | 'swapSource' | 'swapCharacter' | 'pins'

export function validateVideoForm(form: Pick<VideoGeneratorFormSnapshot, 'prompt' | 'mode' | 'firstFrameAssetId' | 'lastFrameAssetId' | 'refAssetIds' | 'motionVideoAssetId' | 'motionVideoPath' | 'vigglePins'>): VideoFormInvalidReason | null {
  if (!form.prompt || !form.prompt.trim()) return 'prompt'
  if (form.mode === 'i2va' && !form.firstFrameAssetId) return 'firstFrame'
  if (form.mode === 'fl2va') {
    if (!form.firstFrameAssetId) return 'firstFrame'
    if (!form.lastFrameAssetId) return 'lastFrame'
  }
  if (form.mode === 'ref2va' && (!Array.isArray(form.refAssetIds) || form.refAssetIds.length === 0)) return 'ref'
  if (form.mode === 'motion2va' && !form.motionVideoAssetId && !(form.motionVideoPath && form.motionVideoPath.trim())) return 'motion'
  if (form.mode === 'viggle_swap' || form.mode === 'viggle_edit') {
    if (!form.motionVideoAssetId && !(form.motionVideoPath && form.motionVideoPath.trim())) return 'swapSource'
    if (form.mode === 'viggle_swap' && !form.firstFrameAssetId && (!Array.isArray(form.refAssetIds) || form.refAssetIds.length === 0)) return 'swapCharacter'
    const pins = form.vigglePins.trim()
    if (pins && pins.toLowerCase() !== 'none' && !/^\d+(?:\s*,\s*\d+)*$/.test(pins)) return 'pins'
  }
  return null
}

export function videoFormToShotParams(
  form: VideoGeneratorFormSnapshot,
  fallbackTitle: string
): Record<string, unknown> {
  const alignedFrames = alignVideoDurationFrames(form.durationSec, form.fps)
  const dims = resolveVideoPresetDims(form.resolutionTier, form.aspectRatio)
  const isViggle = form.mode === 'viggle_swap' || form.mode === 'viggle_edit'
  const params: Record<string, unknown> = {
    title: (form.name || '').trim() || fallbackTitle,
    mode: form.mode,
    preferredTier: 'draft',
    prompt: form.prompt.trim(),
    audioPrompt: form.audioPrompt.trim(),
    speaker: form.speaker.trim(),
    dialogue: form.dialogue.trim(),
    resolution: form.resolutionTier,
    aspectRatio: form.aspectRatio,
    width: dims.width,
    height: dims.height,
    frames: alignedFrames,
    durationSec: form.durationSec,
    fps: form.fps,
    steps: form.steps,
    seed: form.seed,
    spark: form.spark,
    generateAudio: isViggle ? true : form.generateAudio,
    videoEngine: isViggle ? form.mode : form.videoEngine || 'auto',
    twoStageUpscaler: form.twoStageUpscaler || 'none',
    facefix: form.facefix
  }
  if (form.firstFrameAssetId) params.firstFrameAssetId = form.firstFrameAssetId
  if (form.lastFrameAssetId) params.lastFrameAssetId = form.lastFrameAssetId
  if (form.motionVideoAssetId) params.motionVideoAssetId = form.motionVideoAssetId
  if (form.motionVideoPath.trim()) params.motionVideoPath = form.motionVideoPath.trim()
  if (form.mode === 'motion2va') {
    params.motionEngine = 'omniref_motion'
    params.motionStrength = form.motionStrength
  }
  if (isViggle) {
    params.viggleQuant = form.viggleQuant || 'auto'
    params.vigglePins = form.vigglePins.trim()
    params.viggleMegapixels = form.viggleMegapixels
  }
  if (form.loraPath.trim()) {
    params.loraPath = form.loraPath.trim()
    params.loraStrength = form.loraStrength
  }
  return params
}

export function buildVideoShotRefsPayload(shotId: string, form: VideoGeneratorFormSnapshot): Record<string, unknown> {
  const payload: Record<string, unknown> = { shotId }
  if (form.firstFrameAssetId) payload.firstFrameAssetId = form.firstFrameAssetId
  if (form.lastFrameAssetId) payload.lastFrameAssetId = form.lastFrameAssetId
  if (form.motionVideoAssetId) payload.motionVideoAssetId = form.motionVideoAssetId
  if (form.motionVideoPath.trim()) payload.motionVideoPath = form.motionVideoPath.trim()
  if (Array.isArray(form.refAssetIds) && form.refAssetIds.length > 0) {
    payload.refs = form.refAssetIds.map((assetId) => ({ assetId, role: 'ref', sizeMode: 'match', strength: 1 }))
  }
  return payload
}

export function buildVideoHistoryEntry(input: {
  form: Partial<VideoGeneratorFormSnapshot> | Record<string, unknown>
  result: {
    shotId?: string
    takeId?: string
    outputPath?: string
    wallSec?: number
    width?: number
    height?: number
    durationSec?: number
    tier?: string
    model?: string
  }
  now?: number
  id?: string
}): VideoHistoryEntry {
  const now = input.now ?? Date.now()
  const form = buildVideoFormSnapshot(input.form as Record<string, unknown>)
  const outputPath = str(input.result.outputPath)
  const frames = form.frames || alignVideoDurationFrames(form.durationSec, form.fps)
  const durationSec = num(input.result.durationSec, Math.round((frames / Math.max(1, form.fps)) * 100) / 100)
  return {
    id: input.id || `vh_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now,
    task: form.mode,
    shotId: str(input.result.shotId),
    takeId: str(input.result.takeId),
    outputPath,
    name: form.name || outputPath.split(/[\\/]/).pop() || 'Video',
    prompt: form.prompt,
    model: str(input.result.model) || form.videoEngine || 'auto',
    tier: str(input.result.tier, 'draft') || 'draft',
    width: num(input.result.width, form.width),
    height: num(input.result.height, form.height),
    aspectRatio: form.aspectRatio,
    durationSec,
    frames,
    fps: form.fps,
    seed: form.seed,
    steps: form.steps,
    wallSec: num(input.result.wallSec, 0),
    favorite: false,
    form
  }
}

export function sanitizeVideoHistoryEntry(raw: unknown): VideoHistoryEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const id = str(r.id)
  const createdAt = num(r.createdAt, 0)
  const outputPath = str(r.outputPath)
  if (!id || createdAt <= 0 || !outputPath) return null
  const rawForm = (r.form && typeof r.form === 'object' && !Array.isArray(r.form) ? r.form : {}) as Record<string, unknown>
  const mergedFormInput: Record<string, unknown> = {
    ...rawForm,
    mode: rawForm.mode ?? r.task,
    name: rawForm.name ?? r.name,
    prompt: rawForm.prompt ?? r.prompt,
    videoEngine: rawForm.videoEngine ?? r.model,
    width: rawForm.width ?? r.width,
    height: rawForm.height ?? r.height,
    durationSec: rawForm.durationSec ?? r.durationSec,
    frames: rawForm.frames ?? r.frames,
    fps: rawForm.fps ?? r.fps,
    seed: rawForm.seed ?? r.seed,
    steps: rawForm.steps ?? r.steps
  }
  const form = buildVideoFormSnapshot(mergedFormInput)
  return {
    id,
    createdAt,
    task: form.mode,
    shotId: str(r.shotId),
    takeId: str(r.takeId),
    outputPath,
    name: str(r.name, form.name) || form.name || 'Video',
    prompt: str(r.prompt, form.prompt),
    model: str(r.model, form.videoEngine),
    tier: str(r.tier, 'draft'),
    width: num(r.width, form.width),
    height: num(r.height, form.height),
    aspectRatio: str(r.aspectRatio, form.aspectRatio),
    durationSec: num(r.durationSec, form.durationSec),
    frames: num(r.frames, form.frames),
    fps: num(r.fps, form.fps),
    seed: num(r.seed, form.seed),
    steps: num(r.steps, form.steps),
    wallSec: num(r.wallSec, 0),
    favorite: bool(r.favorite, false),
    form
  }
}

export function upsertVideoHistoryEntry(
  list: readonly VideoHistoryEntry[],
  entry: VideoHistoryEntry,
  max = MAX_VIDEO_HISTORY_ITEMS
): VideoHistoryEntry[] {
  const next = [entry, ...list.filter((item) => item.id !== entry.id)]
  if (next.length <= max) return next
  const favs = next.filter((item) => item.favorite)
  const nonFavs = next.filter((item) => !item.favorite)
  const keepNonFavCount = Math.max(0, max - favs.length)
  return next.filter((item) => item.favorite || nonFavs.indexOf(item) < keepNonFavCount).slice(0, Math.max(max, favs.length))
}

export function filterVideoHistory(
  entries: readonly VideoHistoryEntry[],
  options: { task: VideoHistoryTaskFilter; query: string; favoriteOnly: boolean }
): VideoHistoryEntry[] {
  const q = options.query.trim().toLowerCase()
  return entries.filter((item) => {
    if (options.task !== 'all' && item.task !== options.task) return false
    if (options.favoriteOnly && !item.favorite) return false
    if (!q) return true
    return (
      item.name.toLowerCase().includes(q) ||
      item.prompt.toLowerCase().includes(q) ||
      item.model.toLowerCase().includes(q) ||
      item.shotId.toLowerCase().includes(q)
    )
  })
}

export function formatVideoEngineLabel(engine: string): string {
  const map: Record<string, string> = {
    auto: 'Auto',
    h3_fl2va: 'H3 FL2VA',
    fasth3_omniref: 'FastH3 OmniRef',
    pi_h3_1_5_4step: 'Pi-H3 1.5 4-Step',
    pi_h3_1_5_2step: 'Pi-H3 1.5 2-Step',
    h3_full_30step: 'H3 Full 30-Step',
    anyflow2_ref2va: 'AnyFlow2 Ref2VA',
    anyflow2_t2va: 'AnyFlow2 T2V',
    pika_h3_flex: 'Pika H3 Flex',
    lightx2v_turbo: 'LightX2V Turbo',
    singularity_v1_3: 'Singularity v1.3',
    codec_opsd_ref2va: 'Codec OPSD Ref2VA',
    viggle_swap: 'Viggle Swap',
    viggle_edit: 'Viggle Edit'
  }
  return map[engine] || engine || 'Auto'
}
