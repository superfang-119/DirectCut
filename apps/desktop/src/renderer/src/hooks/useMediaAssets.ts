import { useCallback, useEffect, useRef, useState } from 'react'
import type { MediaAsset, Project } from '../types/project'

function rgbaToDataUrl(rgba: Uint8Array, w: number, h: number): string {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return ''
  const img = new ImageData(
    new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength),
    w,
    h
  )
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/jpeg', 0.82)
}

interface UseMediaAssetsOptions {
  project: Project
  getAllActiveAssetIds: () => Set<string>
  onAssetsImported: (added: MediaAsset[]) => void
  onToast: (msg: string, ms?: number) => void
  importedLabel: string
}

export function useMediaAssets({
  project,
  getAllActiveAssetIds,
  onAssetsImported,
  onToast,
  importedLabel
}: UseMediaAssetsOptions) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [waveforms, setWaveforms] = useState<Record<string, ArrayLike<number>>>({})
  const [assetBpm, setAssetBpm] = useState<Record<string, number>>({})

  const assetsRef = useRef<MediaAsset[]>(project.assets)
  assetsRef.current = project.assets
  const getAllActiveAssetIdsRef = useRef(getAllActiveAssetIds)
  getAllActiveAssetIdsRef.current = getAllActiveAssetIds
  const onAssetsImportedRef = useRef(onAssetsImported)
  onAssetsImportedRef.current = onAssetsImported
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast
  const importedLabelRef = useRef(importedLabel)
  importedLabelRef.current = importedLabel

  const thumbRequestedRef = useRef<Set<string>>(new Set())
  const thumbObjectUrlsRef = useRef<Map<string, string>>(new Map())
  const waveformRequestedRef = useRef<Set<string>>(new Set())

  // Revoke all generated ObjectURLs cleanly on unmount
  useEffect(() => {
    return () => {
      for (const u of thumbObjectUrlsRef.current.values()) {
        URL.revokeObjectURL(u)
      }
      thumbObjectUrlsRef.current.clear()
    }
  }, [])

  // Garbage-collect ObjectURLs, thumbnails, waveforms, and BPM entries for assets no longer referenced by any tab
  const pruneUnusedAssetCaches = useCallback(() => {
    const keepIds = getAllActiveAssetIdsRef.current()
    const revokedIds: string[] = []
    for (const [assetId, url] of Array.from(thumbObjectUrlsRef.current.entries())) {
      if (!keepIds.has(assetId)) {
        URL.revokeObjectURL(url)
        thumbObjectUrlsRef.current.delete(assetId)
        thumbRequestedRef.current.delete(assetId)
        revokedIds.push(assetId)
      }
    }
    for (const id of Array.from(thumbRequestedRef.current)) {
      if (!keepIds.has(id)) thumbRequestedRef.current.delete(id)
    }
    const removedWaveIds: string[] = []
    for (const id of Array.from(waveformRequestedRef.current)) {
      if (!keepIds.has(id)) {
        waveformRequestedRef.current.delete(id)
        removedWaveIds.push(id)
      }
    }
    if (revokedIds.length > 0) {
      setThumbs((prev) => {
        let changed = false
        const next: Record<string, string> = {}
        for (const [k, v] of Object.entries(prev)) {
          if (keepIds.has(k)) next[k] = v
          else changed = true
        }
        return changed ? next : prev
      })
    }
    if (removedWaveIds.length > 0) {
      setWaveforms((prev) => {
        let changed = false
        const next: Record<string, ArrayLike<number>> = {}
        for (const [k, v] of Object.entries(prev)) {
          if (keepIds.has(k)) next[k] = v
          else changed = true
        }
        return changed ? next : prev
      })
      setAssetBpm((prev) => {
        let changed = false
        const next: Record<string, number> = {}
        for (const [k, v] of Object.entries(prev)) {
          if (keepIds.has(k)) next[k] = v
          else changed = true
        }
        return changed ? next : prev
      })
    }
  }, [])

  // Concurrent streaming thumbnail loader (4 parallel C++ JPEG workers + micro-batched state flush)
  const loadThumbnailsForAssets = useCallback(async (assets: MediaAsset[]) => {
    const api = window.openEditroom
    if (!api) return
    const queue = assets.filter((a) => a.kind !== 'audio' && !thumbRequestedRef.current.has(a.id))
    if (queue.length === 0) return
    for (const a of queue) thumbRequestedRef.current.add(a.id)

    let pendingBatch: Record<string, string> = {}
    let flushTimer: number | null = null
    const flush = (): void => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer)
        flushTimer = null
      }
      const keys = Object.keys(pendingBatch)
      if (keys.length === 0) return
      const batch = pendingBatch
      pendingBatch = {}
      setThumbs((prev) => ({ ...prev, ...batch }))
    }

    let nextIdx = 0
    const concurrency = Math.min(4, queue.length)
    const runWorker = async (): Promise<void> => {
      while (nextIdx < queue.length) {
        const asset = queue[nextIdx++]
        const sampleSec = asset.kind === 'image' ? 0 : Math.min(0.5, Math.max(0, asset.duration * 0.25))
        try {
          let url = ''
          let isBlobUrl = false
          const jpeg = await api.renderThumbnailJpeg?.(asset.path, sampleSec, 240)
          if (jpeg && jpeg.byteLength > 0) {
            url = URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }))
            isBlobUrl = true
          } else {
            const th = await api.renderThumbnail(asset.path, sampleSec, 240)
            if (th) url = rgbaToDataUrl(th.rgba, th.width, th.height)
          }
          if (url) {
            if (isBlobUrl) {
              const old = thumbObjectUrlsRef.current.get(asset.id)
              if (old && old !== url) URL.revokeObjectURL(old)
              thumbObjectUrlsRef.current.set(asset.id, url)
            }
            pendingBatch[asset.id] = url
            if (Object.keys(pendingBatch).length >= 4) {
              flush()
            } else if (flushTimer === null) {
              flushTimer = window.setTimeout(flush, 40)
            }
          }
        } catch {
          // ignore unreadable thumbnail for corrupt media
        }
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => runWorker()))
    flush()
  }, [])

  // Auto-populate thumbnails for assets loaded via .room files, Case Library, or MCP import_media,
  // and prune ObjectURLs for removed/closed-tab assets.
  useEffect(() => {
    if (project.assets.length > 0) {
      void loadThumbnailsForAssets(project.assets)
    }
    pruneUnusedAssetCaches()
  }, [project.assets, loadThumbnailsForAssets, pruneUnusedAssetCaches])

  // Lazy on-demand waveform extraction ONLY for audio clips actually placed on the timeline.
  useEffect(() => {
    const api = window.openEditroom
    if (!api?.extractWaveform || project.clips.length === 0) return
    const assetById = new Map(project.assets.map((a) => [a.id, a]))
    const needed: MediaAsset[] = []
    for (const c of project.clips) {
      if (c.kind !== 'audio' || !c.assetID) continue
      if (waveformRequestedRef.current.has(c.assetID)) continue
      const asset = assetById.get(c.assetID)
      if (!asset) continue
      waveformRequestedRef.current.add(asset.id)
      needed.push(asset)
    }
    if (needed.length === 0) return
    for (const asset of needed) {
      void api.extractWaveform(asset.path, 50).then((res) => {
        if (res?.waveformRms && res.waveformRms.length > 0) {
          setWaveforms((prev) => ({ ...prev, [asset.id]: res.waveformRms }))
        }
      })
    }
  }, [project.clips, project.assets])

  const importFiles = useCallback(
    async (paths: string[]) => {
      const api = window.openEditroom
      if (!api || paths.length === 0) return
      const existingPaths = new Set(assetsRef.current.map((a) => a.path))
      const uniqueNew = Array.from(new Set(paths)).filter((p) => p && !existingPaths.has(p))
      if (uniqueNew.length === 0) return

      const probedList = api.probeMediaBatch
        ? await api.probeMediaBatch(uniqueNew)
        : await Promise.all(uniqueNew.map((p) => api.probeMedia(p)))

      const addedAssets: MediaAsset[] = []
      const newWaveforms: Record<string, ArrayLike<number>> = {}
      for (const info of probedList) {
        if (!info || !info.ok || !info.id || !info.kind) continue
        const asset: MediaAsset = {
          id: info.id,
          path: info.path ?? '',
          name: info.name ?? 'Media',
          kind: info.kind,
          duration: info.duration ?? 5,
          width: info.width ?? 1920,
          height: info.height ?? 1080,
          fps: info.fps ?? 30,
          hasAudio: info.hasAudio ?? false
        }
        addedAssets.push(asset)
        if (info.waveformRms && info.waveformRms.length > 0) {
          newWaveforms[asset.id] = info.waveformRms
          waveformRequestedRef.current.add(asset.id)
        }
      }
      if (addedAssets.length === 0) return

      onAssetsImportedRef.current(addedAssets)
      if (Object.keys(newWaveforms).length > 0) {
        setWaveforms((prev) => ({ ...prev, ...newWaveforms }))
      }
      onToastRef.current(`${importedLabelRef.current} ${addedAssets.length}`, 2200)

      void loadThumbnailsForAssets(addedAssets)

      const audioAssets = addedAssets.filter((a) => a.kind === 'audio')
      if (audioAssets.length > 0) {
        void (async () => {
          for (const a of audioAssets) {
            try {
              const analysis = await api.analyzeMedia(a.path, 'audio')
              if (analysis?.ok && analysis.bpm && analysis.bpm > 0) {
                setAssetBpm((prev) => ({ ...prev, [a.id]: Math.round(analysis.bpm!) }))
              }
            } catch {
              // ignore
            }
          }
        })()
      }
    },
    [loadThumbnailsForAssets]
  )

  return {
    thumbs,
    waveforms,
    assetBpm,
    loadThumbnailsForAssets,
    importFiles,
    pruneUnusedAssetCaches
  }
}
