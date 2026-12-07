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
  onAssetReloaded?: (updated: MediaAsset) => void
  onToast: (msg: string, ms?: number) => void
  importedLabel: string
}

export function useMediaAssets({
  project,
  getAllActiveAssetIds,
  onAssetsImported,
  onAssetReloaded,
  onToast,
  importedLabel
}: UseMediaAssetsOptions) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [filmstrips, setFilmstrips] = useState<Record<string, string[]>>({})
  const [waveforms, setWaveforms] = useState<Record<string, ArrayLike<number>>>({})
  const [assetBpm, setAssetBpm] = useState<Record<string, number>>({})
  const [offlinePaths, setOfflinePaths] = useState<Set<string>>(() => new Set())

  const assetsRef = useRef<MediaAsset[]>(project.assets)
  assetsRef.current = project.assets
  const getAllActiveAssetIdsRef = useRef(getAllActiveAssetIds)
  getAllActiveAssetIdsRef.current = getAllActiveAssetIds
  const onAssetsImportedRef = useRef(onAssetsImported)
  onAssetsImportedRef.current = onAssetsImported
  const onAssetReloadedRef = useRef(onAssetReloaded)
  onAssetReloadedRef.current = onAssetReloaded
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast
  const importedLabelRef = useRef(importedLabel)
  importedLabelRef.current = importedLabel

  const thumbRequestedRef = useRef<Set<string>>(new Set())
  const thumbObjectUrlsRef = useRef<Map<string, string>>(new Map())
  const filmstripRequestedRef = useRef<Set<string>>(new Set())
  const filmstripObjectUrlsRef = useRef<Map<string, string[]>>(new Map())
  const waveformRequestedRef = useRef<Set<string>>(new Set())

  // Revoke all generated ObjectURLs cleanly on unmount
  useEffect(() => {
    return () => {
      for (const u of thumbObjectUrlsRef.current.values()) {
        URL.revokeObjectURL(u)
      }
      thumbObjectUrlsRef.current.clear()
      for (const list of filmstripObjectUrlsRef.current.values()) {
        for (const u of list) URL.revokeObjectURL(u)
      }
      filmstripObjectUrlsRef.current.clear()
    }
  }, [])

  // Garbage-collect ObjectURLs, thumbnails, filmstrips, waveforms, and BPM entries for unused assets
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

    const revokedFilmstrips: string[] = []
    for (const [assetId, urls] of Array.from(filmstripObjectUrlsRef.current.entries())) {
      if (!keepIds.has(assetId)) {
        for (const u of urls) URL.revokeObjectURL(u)
        filmstripObjectUrlsRef.current.delete(assetId)
        filmstripRequestedRef.current.delete(assetId)
        revokedFilmstrips.push(assetId)
      }
    }
    for (const id of Array.from(filmstripRequestedRef.current)) {
      if (!keepIds.has(id)) filmstripRequestedRef.current.delete(id)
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
    if (revokedFilmstrips.length > 0) {
      setFilmstrips((prev) => {
        let changed = false
        const next: Record<string, string[]> = {}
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

  // Offline media path verification (batch fs.existsSync on main process)
  const recheckOfflineAssets = useCallback(async (assets?: MediaAsset[]) => {
    const api = window.openEditroom
    if (!api?.checkFilesExist) return
    const list = assets ?? assetsRef.current
    const paths = Array.from(new Set(list.map((a) => a.path).filter(Boolean)))
    if (paths.length === 0) {
      setOfflinePaths(new Set())
      return
    }
    try {
      const status = await api.checkFilesExist(paths)
      const missing = new Set<string>()
      for (const p of paths) {
        if (status[p] === false) missing.add(p)
      }
      setOfflinePaths(missing)
    } catch {
      // ignore
    }
  }, [])

  // Multi-frame filmstrip extraction (used by MediaLibrary hover scrubbing and Timeline filmstrips)
  const loadFilmstripForAsset = useCallback(async (asset: MediaAsset, count = 8) => {
    const api = window.openEditroom
    if (!api?.extractFilmstrip || asset.kind !== 'video') return
    if (filmstripRequestedRef.current.has(asset.id)) return
    filmstripRequestedRef.current.add(asset.id)
    const dur = Math.max(0.2, asset.duration || 1)
    const times: number[] = []
    for (let i = 0; i < count; i++) {
      const frac = count === 1 ? 0.25 : (i + 0.5) / count
      times.push(Math.min(Math.max(0, dur - 0.04), dur * frac))
    }
    try {
      const buffers = await api.extractFilmstrip(asset.path, times, 160)
      if (!Array.isArray(buffers) || buffers.length === 0) return
      const urls: string[] = []
      for (const buf of buffers) {
        if (buf && buf.byteLength > 0) {
          urls.push(URL.createObjectURL(new Blob([new Uint8Array(buf)], { type: 'image/jpeg' })))
        }
      }
      if (urls.length > 0) {
        const prev = filmstripObjectUrlsRef.current.get(asset.id)
        if (prev) {
          for (const u of prev) URL.revokeObjectURL(u)
        }
        filmstripObjectUrlsRef.current.set(asset.id, urls)
        setFilmstrips((p) => ({ ...p, [asset.id]: urls }))
      }
    } catch {
      // allow retry later if failed
      filmstripRequestedRef.current.delete(asset.id)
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

  // Auto-populate thumbnails, offline status, and prune ObjectURLs when project assets change
  useEffect(() => {
    if (project.assets.length > 0) {
      void loadThumbnailsForAssets(project.assets)
      void recheckOfflineAssets(project.assets)
    } else {
      setOfflinePaths(new Set())
    }
    pruneUnusedAssetCaches()
  }, [project.assets, loadThumbnailsForAssets, recheckOfflineAssets, pruneUnusedAssetCaches])

  // Lazy on-demand waveform & filmstrip extraction ONLY for clips placed on the timeline.
  useEffect(() => {
    const api = window.openEditroom
    if (!api || project.clips.length === 0) return
    const assetById = new Map(project.assets.map((a) => [a.id, a]))
    const neededWave: MediaAsset[] = []
    const neededFilm: MediaAsset[] = []
    for (const c of project.clips) {
      if (!c.assetID) continue
      const asset = assetById.get(c.assetID)
      if (!asset) continue
      if ((c.kind === 'audio' || (c.kind === 'video' && asset.hasAudio)) && !waveformRequestedRef.current.has(asset.id)) {
        waveformRequestedRef.current.add(asset.id)
        neededWave.push(asset)
      }
      if (c.kind === 'video' && asset.kind === 'video' && !filmstripRequestedRef.current.has(asset.id)) {
        neededFilm.push(asset)
      }
    }
    for (const asset of neededWave) {
      void api.extractWaveform?.(asset.path, 50).then((res) => {
        if (res?.waveformRms && res.waveformRms.length > 0) {
          setWaveforms((prev) => ({ ...prev, [asset.id]: res.waveformRms }))
        }
      })
    }
    // Sequential background timeline filmstrip extraction without artificial 6-clip truncation
    if (neededFilm.length > 0) {
      void (async () => {
        for (const asset of neededFilm) {
          await loadFilmstripForAsset(asset, 8)
        }
      })()
    }
  }, [project.clips, project.assets, loadFilmstripForAsset])

  // FileStamp watcher: lightweight periodic & focus stat check auto-reloads modified disk assets
  const fileStampsRef = useRef<Map<string, { mtimeMs: number; size: number }>>(new Map())
  const reloadAssetRef = useRef<(asset: MediaAsset) => Promise<MediaAsset | null>>(async () => null)

  useEffect(() => {
    const checkFileStamps = async (): Promise<void> => {
      const api = window.openEditroom
      const list = assetsRef.current
      if (!api?.statFiles || list.length === 0) return
      const paths = Array.from(new Set(list.map((a) => a.path).filter(Boolean)))
      if (paths.length === 0) return
      try {
        const stats = await api.statFiles(paths)
        const changedAssets: MediaAsset[] = []
        for (const a of list) {
          const st = stats[a.path]
          if (!st || !st.exists) continue
          const prev = fileStampsRef.current.get(a.path)
          if (!prev) {
            fileStampsRef.current.set(a.path, { mtimeMs: st.mtimeMs, size: st.size })
          } else if (Math.abs(prev.mtimeMs - st.mtimeMs) > 50 || prev.size !== st.size) {
            fileStampsRef.current.set(a.path, { mtimeMs: st.mtimeMs, size: st.size })
            changedAssets.push(a)
          }
        }
        for (const asset of changedAssets) {
          await reloadAssetRef.current(asset)
        }
      } catch {
        // ignore stat errors
      }
    }
    void checkFileStamps()
    const onFocus = (): void => {
      void checkFileStamps()
    }
    const timer = window.setInterval(() => void checkFileStamps(), 15000)
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [project.assets.length])

  const reloadAssetFromDisk = useCallback(
    async (asset: MediaAsset): Promise<MediaAsset | null> => {
      const api = window.openEditroom
      if (!api) return null
      // Invalidate caches for this asset
      thumbRequestedRef.current.delete(asset.id)
      const oldThumb = thumbObjectUrlsRef.current.get(asset.id)
      if (oldThumb) {
        URL.revokeObjectURL(oldThumb)
        thumbObjectUrlsRef.current.delete(asset.id)
      }
      filmstripRequestedRef.current.delete(asset.id)
      const oldStrip = filmstripObjectUrlsRef.current.get(asset.id)
      if (oldStrip) {
        for (const u of oldStrip) URL.revokeObjectURL(u)
        filmstripObjectUrlsRef.current.delete(asset.id)
      }
      waveformRequestedRef.current.delete(asset.id)

      const info = await api.probeMedia(asset.path)
      if (!info || !info.ok) {
        void recheckOfflineAssets()
        return null
      }
      const updated: MediaAsset = {
        ...asset,
        duration: info.duration ?? asset.duration,
        width: info.width ?? asset.width,
        height: info.height ?? asset.height,
        fps: info.fps ?? asset.fps,
        hasAudio: info.hasAudio ?? asset.hasAudio,
        ...(info.sourceColor ? { sourceColor: info.sourceColor } : {})
      }
      onAssetReloadedRef.current?.(updated)
      if (info.waveformRms && info.waveformRms.length > 0) {
        setWaveforms((prev) => ({ ...prev, [asset.id]: info.waveformRms! }))
        waveformRequestedRef.current.add(asset.id)
      }
      void loadThumbnailsForAssets([updated])
      if (updated.kind === 'video') void loadFilmstripForAsset(updated, 8)
      void recheckOfflineAssets()
      return updated
    },
    [loadThumbnailsForAssets, loadFilmstripForAsset, recheckOfflineAssets]
  )
  reloadAssetRef.current = reloadAssetFromDisk

  const importFiles = useCallback(
    async (paths: string[]): Promise<MediaAsset[]> => {
      const api = window.openEditroom
      if (!api || paths.length === 0) return []
      const existingByPath = new Map(assetsRef.current.map((a) => [a.path, a]))
      const uniquePaths = Array.from(new Set(paths)).filter(Boolean)
      const uniqueNew = uniquePaths.filter((p) => !existingByPath.has(p))
      const alreadyExisting = uniquePaths
        .map((p) => existingByPath.get(p))
        .filter((a): a is MediaAsset => Boolean(a))
      if (uniqueNew.length === 0) return alreadyExisting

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
          hasAudio: info.hasAudio ?? false,
          ...(info.sourceColor ? { sourceColor: info.sourceColor } : {})
        }
        addedAssets.push(asset)
        if (info.waveformRms && info.waveformRms.length > 0) {
          newWaveforms[asset.id] = info.waveformRms
          waveformRequestedRef.current.add(asset.id)
        }
      }
      if (addedAssets.length === 0) return alreadyExisting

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
      return [...alreadyExisting, ...addedAssets]
    },
    [loadThumbnailsForAssets]
  )

  return {
    thumbs,
    filmstrips,
    waveforms,
    assetBpm,
    offlinePaths,
    loadThumbnailsForAssets,
    loadFilmstripForAsset,
    recheckOfflineAssets,
    reloadAssetFromDisk,
    importFiles,
    pruneUnusedAssetCaches
  }
}
