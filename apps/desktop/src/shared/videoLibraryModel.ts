// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { normalizeVideoTaskMode, type VideoTaskMode } from './videoHistoryModel'

export function resolveVideoPreviewShotId(previewShotId: string | undefined, selectedShotId: string): string {
  return previewShotId !== undefined ? previewShotId : selectedShotId
}

export interface VideoLibraryTakeLike {
  id: string
  outputPath: string
  width?: number
  height?: number
  durationSec?: number
  wallSec?: number
  tier?: string
  seed?: number
  hasAudio?: boolean
  createdAt?: string
  engineSummary?: string
}

export interface VideoLibraryShotLike {
  id: string
  code?: string
  title: string
  mode: string
  prompt?: string
  activeTakeId?: string
  videoEngine?: string
  width?: number
  height?: number
  frames?: number
  fps?: number
  durationSec?: number
  steps?: number
  seed?: number
  audioPrompt?: string
  dialogue?: string
  speaker?: string
  takeCount?: number
  takes: VideoLibraryTakeLike[]
}

export interface VideoLibraryAssetLike {
  id: string
  name: string
  kind: string
  filePath: string
  prompt?: string
  width?: number
  height?: number
  duration?: number
}

export interface VideoLibraryItem {
  key: string
  source: 'generated' | 'imported'
  outputPath: string
  shotId: string
  takeId: string
  assetId: string
  title: string
  mode: VideoTaskMode | 'imported'
  prompt: string
  engineLabel: string
  tier: string
  width: number
  height: number
  durationSec: number
  wallSec: number
  hasAudio: boolean
  createdAtMs: number
}

export interface VideoLibraryQuery {
  query: string
  mode: 'all' | VideoTaskMode
  source: 'all' | 'generated' | 'imported'
  sort: 'recent' | 'duration' | 'wall'
}

export function isVideoMediaPath(filePath: string): boolean {
  return /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(String(filePath || '').trim())
}

export function collectVideoLibraryItems(
  shots: readonly VideoLibraryShotLike[],
  assets: readonly VideoLibraryAssetLike[]
): VideoLibraryItem[] {
  const items: VideoLibraryItem[] = []
  const seenPaths = new Set<string>()
  for (const shot of shots || []) {
    if (!shot || shot.mode === 'image' || shot.mode === 'upscale_only') continue
    const takes = Array.isArray(shot.takes) ? shot.takes : []
    for (const take of takes) {
      if (!take || !isVideoMediaPath(take.outputPath)) continue
      const normPath = take.outputPath.toLowerCase()
      seenPaths.add(normPath)
      const ts = take.createdAt ? Date.parse(take.createdAt) : 0
      items.push({
        key: `take_${shot.id}_${take.id || take.outputPath}`,
        source: 'generated',
        outputPath: take.outputPath,
        shotId: shot.id,
        takeId: take.id,
        assetId: '',
        title: `${shot.code ? `${shot.code} · ` : ''}${shot.title || 'Video'}`,
        mode: normalizeVideoTaskMode(shot.mode),
        prompt: shot.prompt || '',
        engineLabel: shot.videoEngine || take.engineSummary || 'auto',
        tier: take.tier || 'draft',
        width: Number(take.width || shot.width || 0),
        height: Number(take.height || shot.height || 0),
        durationSec: Number(take.durationSec || shot.durationSec || 0),
        wallSec: Number(take.wallSec || 0),
        hasAudio: Boolean(take.hasAudio),
        createdAtMs: Number.isFinite(ts) && ts > 0 ? ts : 0
      })
    }
  }
  for (const asset of assets || []) {
    if (!asset || !isVideoMediaPath(asset.filePath)) continue
    if (seenPaths.has(asset.filePath.toLowerCase())) continue
    seenPaths.add(asset.filePath.toLowerCase())
    items.push({
      key: `asset_${asset.id}`,
      source: 'imported',
      outputPath: asset.filePath,
      shotId: '',
      takeId: '',
      assetId: asset.id,
      title: asset.name || asset.filePath.split(/[\\/]/).pop() || 'Video',
      mode: 'imported',
      prompt: asset.prompt || '',
      engineLabel: 'local',
      tier: '',
      width: Number(asset.width || 0),
      height: Number(asset.height || 0),
      durationSec: Number(asset.duration || 0),
      wallSec: 0,
      hasAudio: false,
      createdAtMs: 0
    })
  }
  return items
}

export function filterVideoLibraryItems(items: readonly VideoLibraryItem[], query: VideoLibraryQuery): VideoLibraryItem[] {
  const q = query.query.trim().toLowerCase()
  const filtered = items.filter((item) => {
    if (query.mode !== 'all' && item.mode !== query.mode) return false
    if (query.source !== 'all' && item.source !== query.source) return false
    if (!q) return true
    return item.title.toLowerCase().includes(q) || item.prompt.toLowerCase().includes(q)
  })
  const sorted = [...filtered]
  sorted.sort((a, b) => {
    if (query.sort === 'duration') return b.durationSec - a.durationSec || b.createdAtMs - a.createdAtMs
    if (query.sort === 'wall') return b.wallSec - a.wallSec || b.createdAtMs - a.createdAtMs
    return b.createdAtMs - a.createdAtMs
  })
  return sorted
}
