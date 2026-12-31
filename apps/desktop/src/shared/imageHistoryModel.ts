// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export const MAX_IMAGE_HISTORY_ITEMS = 200
export const IMAGE_HISTORY_CHANGED_EVENT = 'directcut:image-history-changed'

export type ImageHistoryTask = 't2i' | 'edit' | 'inpaint' | 'upscale'

export interface ImageGeneratorFormSnapshot {
  name: string
  kind: 'character' | 'prop' | 'scene'
  prompt: string
  taskTab: 't2i' | 'edit'
  editSubMode: 'edit' | 'inpaint'
  sourceAssetId: string
  modelId: string
  customCheckpoint: string
  resolutionTier: string
  aspectRatio: string
  width: number
  height: number
  steps: number
  seed: number
  sampler: string
  cfg: number
  denoise: number
  snapback: boolean
  useSkinLora: boolean
  loraPath: string
  loraStrength: number
  facefix: boolean
  diffDiffusion: boolean
  upscaler: string
  refAssetIds: string[]
}

export interface ImageHistoryEntry {
  id: string
  createdAt: number
  task: ImageHistoryTask
  assetId: string
  outputPath: string
  name: string
  prompt: string
  kind: 'character' | 'prop' | 'scene'
  model: string
  width: number
  height: number
  aspectRatio: string
  seed: number
  steps: number
  wallSec: number
  sourceImagePath: string
  favorite: boolean
  form: ImageGeneratorFormSnapshot
}

export const DEFAULT_IMAGE_FORM_SNAPSHOT: ImageGeneratorFormSnapshot = {
  name: 'Image',
  kind: 'character',
  prompt: '',
  taskTab: 't2i',
  editSubMode: 'edit',
  sourceAssetId: '',
  modelId: 'h3_image',
  customCheckpoint: '',
  resolutionTier: '4k',
  aspectRatio: '1:1',
  width: 2880,
  height: 2880,
  steps: 8,
  seed: 20261216,
  sampler: 'euler',
  cfg: 1,
  denoise: 0.85,
  snapback: true,
  useSkinLora: true,
  loraPath: '',
  loraStrength: 0.75,
  facefix: false,
  diffDiffusion: false,
  upscaler: 'none',
  refAssetIds: []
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

function normKind(v: unknown): 'character' | 'prop' | 'scene' {
  return v === 'prop' || v === 'scene' ? v : 'character'
}

export function normalizeImageTask(v: unknown): ImageHistoryTask {
  return v === 'edit' || v === 'inpaint' || v === 'upscale' ? v : 't2i'
}

export function buildGeneratorFormSnapshot(
  params: Record<string, unknown>,
  overrides?: Partial<ImageGeneratorFormSnapshot>
): ImageGeneratorFormSnapshot {
  const task = normalizeImageTask(params.task)
  const refAssetIds = Array.isArray(params.refAssetIds)
    ? params.refAssetIds.filter((x): x is string => typeof x === 'string')
    : []
  const base: ImageGeneratorFormSnapshot = {
    ...DEFAULT_IMAGE_FORM_SNAPSHOT,
    name: str(params.name, DEFAULT_IMAGE_FORM_SNAPSHOT.name),
    kind: normKind(params.kind),
    prompt: str(params.prompt),
    taskTab: task === 't2i' ? 't2i' : 'edit',
    editSubMode: task === 'inpaint' ? 'inpaint' : 'edit',
    sourceAssetId: str(params.sourceAssetId),
    modelId: str(params.model, DEFAULT_IMAGE_FORM_SNAPSHOT.modelId),
    customCheckpoint: str(params.customCheckpoint),
    resolutionTier: str(params.resolution, 'custom'),
    aspectRatio: str(params.aspectRatio, '1:1'),
    width: num(params.width, DEFAULT_IMAGE_FORM_SNAPSHOT.width),
    height: num(params.height, DEFAULT_IMAGE_FORM_SNAPSHOT.height),
    steps: num(params.steps, 8),
    seed: num(params.seed, DEFAULT_IMAGE_FORM_SNAPSHOT.seed),
    sampler: str(params.sampler, 'euler'),
    cfg: num(params.cfg, 1),
    denoise: num(params.denoise, 0.85),
    snapback: bool(params.snapback, true),
    useSkinLora: bool(params.useSkinLora, true),
    loraPath: str(params.loraPath),
    loraStrength: num(params.loraStrength, 0.75),
    facefix: bool(params.facefix, false),
    diffDiffusion: bool(params.diffDiffusion, false),
    upscaler: str(params.upscaler, 'none'),
    refAssetIds
  }
  return overrides ? { ...base, ...overrides, refAssetIds: overrides.refAssetIds || base.refAssetIds } : base
}

export interface ImageAssetReuseSource {
  id: string
  name: string
  kind: string
  prompt: string
  width?: number
  height?: number
  tags?: string[]
}

export function buildImageAssetReuseForm(asset: ImageAssetReuseSource): ImageGeneratorFormSnapshot {
  const tags = Array.isArray(asset.tags) ? asset.tags : []
  const taskTag = tags.find((tag) => tag.startsWith('task:'))?.slice(5) || 't2i'
  const task = taskTag === 'edit' || taskTag === 'inpaint' ? taskTag : 't2i'
  const model = tags.find((tag) => tag.startsWith('model:'))?.slice(6) || undefined
  const width = asset.width && asset.width > 0 ? asset.width : undefined
  const height = asset.height && asset.height > 0 ? asset.height : undefined
  const ratios = [
    ['1:1', 1], ['16:9', 16 / 9], ['9:16', 9 / 16], ['3:4', 3 / 4],
    ['4:3', 4 / 3], ['2:3', 2 / 3], ['3:2', 3 / 2], ['21:9', 21 / 9]
  ] as const
  const actualRatio = width && height ? width / height : 1
  const aspectRatio = ratios.reduce((best, candidate) =>
    Math.abs(actualRatio - candidate[1]) < Math.abs(actualRatio - best[1]) ? candidate : best
  )[0]
  return buildGeneratorFormSnapshot({
    name: asset.name,
    kind: asset.kind,
    prompt: asset.prompt,
    task,
    sourceAssetId: task === 't2i' ? '' : asset.id,
    model,
    width,
    height,
    aspectRatio
  }, { resolutionTier: 'custom' })
}

export function buildImageHistoryEntry(input: {
  params: Record<string, unknown>
  result: { assetId?: string; outputPath?: string; wallSec?: number; model?: string; task?: string }
  sourceImagePath?: string
  now?: number
  id?: string
}): ImageHistoryEntry {
  const now = input.now ?? Date.now()
  const form = buildGeneratorFormSnapshot(input.params)
  const task = normalizeImageTask(input.result.task || input.params.task)
  const id = input.id || `ih_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  return {
    id,
    createdAt: now,
    task,
    assetId: str(input.result.assetId),
    outputPath: str(input.result.outputPath),
    name: form.name,
    prompt: form.prompt,
    kind: form.kind,
    model: str(input.result.model) || form.modelId,
    width: form.width,
    height: form.height,
    aspectRatio: form.aspectRatio,
    seed: form.seed,
    steps: form.steps,
    wallSec: num(input.result.wallSec, 0),
    sourceImagePath: str(input.sourceImagePath),
    favorite: false,
    form
  }
}

export function buildUpscaleHistoryEntry(input: {
  sourceAsset: { id: string; filePath: string; width?: number; height?: number; prompt?: string; name?: string }
  result: { assetId?: string; outputPath?: string; width?: number; height?: number; wallSec?: number }
  engine: string
  now?: number
  id?: string
}): ImageHistoryEntry {
  const now = input.now ?? Date.now()
  const engine = input.engine || 'relayvsr_x2'
  const w = num(input.result.width, num(input.sourceAsset.width, 1024) * 2)
  const h = num(input.result.height, num(input.sourceAsset.height, 1024) * 2)
  const form = buildGeneratorFormSnapshot(
    {
      name: `${input.sourceAsset.name || 'Image'}_${engine}`,
      kind: 'scene',
      prompt: input.sourceAsset.prompt || '',
      width: w,
      height: h,
      model: engine,
      upscaler: engine,
      aspectRatio: w > h * 1.2 ? '16:9' : h > w * 1.2 ? '9:16' : '1:1'
    },
    { taskTab: 't2i', modelId: 'h3_image', resolutionTier: 'custom' }
  )
  return {
    id: input.id || `ih_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now,
    task: 'upscale',
    assetId: str(input.result.assetId),
    outputPath: str(input.result.outputPath),
    name: form.name,
    prompt: form.prompt,
    kind: form.kind,
    model: engine,
    width: w,
    height: h,
    aspectRatio: form.aspectRatio,
    seed: 0,
    steps: 0,
    wallSec: num(input.result.wallSec, 0),
    sourceImagePath: input.sourceAsset.filePath,
    favorite: false,
    form
  }
}

export function sanitizeImageHistoryEntry(raw: unknown): ImageHistoryEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const id = str(r.id)
  const createdAt = num(r.createdAt, 0)
  if (!id || createdAt <= 0) return null
  const outputPath = str(r.outputPath)
  if (!outputPath) return null
  const task = normalizeImageTask(r.task)
  const rawForm = (r.form && typeof r.form === 'object' && !Array.isArray(r.form) ? r.form : {}) as Record<string, unknown>
  const form = buildGeneratorFormSnapshot(
    { ...rawForm, model: rawForm.modelId },
    {
      ...DEFAULT_IMAGE_FORM_SNAPSHOT,
      ...rawForm,
      kind: normKind(rawForm.kind),
      refAssetIds: Array.isArray(rawForm.refAssetIds)
        ? rawForm.refAssetIds.filter((x): x is string => typeof x === 'string')
        : []
    } as Partial<ImageGeneratorFormSnapshot>
  )
  return {
    id,
    createdAt,
    task,
    assetId: str(r.assetId),
    outputPath,
    name: str(r.name, form.name),
    prompt: str(r.prompt, form.prompt),
    kind: normKind(r.kind ?? form.kind),
    model: str(r.model, form.modelId),
    width: num(r.width, form.width),
    height: num(r.height, form.height),
    aspectRatio: str(r.aspectRatio, form.aspectRatio),
    seed: num(r.seed, form.seed),
    steps: num(r.steps, form.steps),
    wallSec: num(r.wallSec, 0),
    sourceImagePath: str(r.sourceImagePath),
    favorite: bool(r.favorite, false),
    form
  }
}

export function upsertImageHistoryEntry(
  list: readonly ImageHistoryEntry[],
  entry: ImageHistoryEntry,
  max = MAX_IMAGE_HISTORY_ITEMS
): ImageHistoryEntry[] {
  const next = [entry, ...list.filter((item) => item.id !== entry.id)]
  if (next.length <= max) return next
  const favs = next.filter((item) => item.favorite)
  const nonFavs = next.filter((item) => !item.favorite)
  const keepNonFavCount = Math.max(0, max - favs.length)
  return next.filter((item) => item.favorite || nonFavs.indexOf(item) < keepNonFavCount).slice(0, Math.max(max, favs.length))
}

export function filterImageHistory(
  entries: readonly ImageHistoryEntry[],
  options: { task: 'all' | ImageHistoryTask; query: string; favoriteOnly: boolean }
): ImageHistoryEntry[] {
  const q = options.query.trim().toLowerCase()
  return entries.filter((item) => {
    if (options.task !== 'all' && item.task !== options.task) return false
    if (options.favoriteOnly && !item.favorite) return false
    if (!q) return true
    return item.name.toLowerCase().includes(q) || item.prompt.toLowerCase().includes(q) || item.model.toLowerCase().includes(q)
  })
}

export function formatWallTimeTag(wallSec: number): string {
  return `wall:${wallSec.toFixed(2)}s`
}

export function parseAssetWallSeconds(tags?: readonly string[]): number {
  if (!Array.isArray(tags)) return 0
  for (const tag of tags) {
    if (typeof tag !== 'string' || !tag.startsWith('wall:')) continue
    const raw = tag.slice(5).replace(/s$/i, '').trim()
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) return n
  }
  return 0
}

export function formatImageHistoryModelLabel(model: string): string {
  const map: Record<string, string> = {
    h3_image: 'MiniMax-H3-Image',
    ideogram_4_6: 'Ideogram 4.6 dev',
    fasth3_omniref_still: 'FastH3 OmniRef 8-Step',
    h3_fl2va_still: 'H3 FL2VA',
    h3_ref2va_still: 'H3 Ref2VA',
    relayvsr_x2: 'RelayVSR 2×',
    relayvsr_x4: 'RelayVSR 4×',
    custom: 'Custom Checkpoint'
  }
  return map[model] || model || 'Custom'
}
