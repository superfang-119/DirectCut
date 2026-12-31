// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export type ImageLibraryKindFilter = 'all' | 'character' | 'prop' | 'scene'
export type ImageLibrarySourceFilter = 'all' | 'generated' | 'imported'
export type ImageLibrarySort = 'recent' | 'name'

export interface ImageLibraryAssetLike {
  id: string
  name: string
  kind: string
  filePath: string
  prompt?: string
  tags?: string[]
  width?: number
  height?: number
}

export interface ImageLibraryQuery {
  query: string
  kind: ImageLibraryKindFilter
  source: ImageLibrarySourceFilter
  sort: ImageLibrarySort
}

export function isImageLibraryAsset(asset: ImageLibraryAssetLike): boolean {
  if (!asset || !asset.filePath) return false
  if (asset.kind === 'audio' || asset.kind === 'refmod') return false
  if (/\.(mp4|mov|mkv|webm|avi|m4v|mp3|wav|m4a|flac|ogg|aac|glb|gltf)$/i.test(asset.filePath)) return false
  return true
}

export function isGeneratedImageAsset(asset: ImageLibraryAssetLike): boolean {
  const tags = Array.isArray(asset.tags) ? asset.tags : []
  return tags.some((tag) => tag.startsWith('model:') || tag.startsWith('task:'))
}

export function filterImageLibraryAssets<T extends ImageLibraryAssetLike>(
  assets: readonly T[],
  options: ImageLibraryQuery
): T[] {
  const q = options.query.trim().toLowerCase()
  const filtered = assets.filter((asset) => {
    if (!isImageLibraryAsset(asset)) return false
    if (options.kind !== 'all' && asset.kind !== options.kind) return false
    const generated = isGeneratedImageAsset(asset)
    if (options.source === 'generated' && !generated) return false
    if (options.source === 'imported' && generated) return false
    if (!q) return true
    return asset.name.toLowerCase().includes(q) || (asset.prompt || '').toLowerCase().includes(q)
  })
  const ordered = [...filtered].reverse()
  if (options.sort === 'name') {
    ordered.sort((a, b) => a.name.localeCompare(b.name))
  }
  return ordered
}

export const CANVAS_CLI_IMAGE_MODEL_PRESETS: Readonly<Record<string, string>> = Object.freeze({
  canvas_cli: 'seedream_5.5',
  canvas_cli_5_0_pro: 'seedream_5.0_pro',
  canvas_cli_5_0_lite: 'seedream_5.0_lite'
})

export function isCanvasCliImageModel(modelId: string): boolean {
  return Object.prototype.hasOwnProperty.call(CANVAS_CLI_IMAGE_MODEL_PRESETS, modelId)
}

export function getDefaultImageResolutionTierForModel(modelId: string): '4k' | '2k' | '1k' {
  if (modelId === 'h3_image') return '4k'
  if (isCanvasCliImageModel(modelId)) return '2k'
  return '1k'
}

export function pickPreferredImageModelId(
  models: ReadonlyArray<{ id: string; available?: boolean }> | null | undefined,
  preferredOrder: readonly string[] = ['h3_image', 'ideogram_4_6', 'fasth3_omniref_still']
): string | undefined {
  if (!models || models.length === 0) return undefined
  const availableIds = new Set(models.filter((m) => m.available !== false).map((m) => m.id))
  for (const preferred of preferredOrder) {
    if (availableIds.has(preferred)) return preferred
  }
  return models.find((m) => m.available !== false)?.id || models[0]?.id
}
