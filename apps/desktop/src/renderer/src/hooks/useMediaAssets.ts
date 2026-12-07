import { useCallback, useEffect, useRef, useState } from 'react'
import { hasCustomColorGrade, type MediaAsset, type Project } from '../types/project'

const GRADED_STRIP_LRU_LIMIT = 24
const THUMB_MAX_RETRIES = 5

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
  isPlaying?: boolean
  getAllActiveAssetIds: () => Set<string>
  onAssetsImported: (added: MediaAsset[]) => void
  onAssetReloaded?: (updated: MediaAsset) => void
  onToast: (msg: string, ms?: number) => void
  importedLabel: string
}

export function useMediaAssets({
  project,
  isPlaying = false,
  getAllActiveAssetIds,
  onAssetsImported,
  onAssetReloaded,
  onToast,
  importedLabel
}: UseMediaAssetsOptions) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [filmstrips, setFilmstrips] = useState<Record<string, string[]>>({})
  const [gradedFilmstrips, setGradedFilmstrips] = useState<Record<string, string[]>>({})
  const [waveforms, setWaveforms] = useState<Record<string, ArrayLike<number>>>({})
  const [assetBpm, setAssetBpm] = useState<Record<string, number>>({})
  const [offlinePaths, setOfflinePaths] = useState<Set<string>>(() => new Set())

  const assetsRef = useRef<MediaAsset[]>(project.assets)
  assetsRef.current = project.assets
  const isPlayingRef = useRef<boolean>(isPlaying)
  isPlayingRef.current = isPlaying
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
  const thumbRetryRef = useRef<Map<string, { attempts: number; timerId: number | null }>>(new Map())
  const filmstripRequestedRef = useRef<Set<string>>(new Set())
  const filmstripObjectUrlsRef = useRef<Map<string, string[]>>(new Map())
  const gradedStripLruRef = useRef<Map<string, { sig: string; urls: string[] }>>(new Map())
  const waveformRequestedRef = useRef<Set<string>>(new Set())

  // Revoke all generated ObjectURLs & pending retry timers cleanly on unmount
  useEffect(() => {
    return () => {
      for (const slot of thumbRetryRef.current.values()) {
        if (slot.timerId !== null) window.clearTimeout(slot.timerId)
      }
      thumbRetryRef.current.clear()
      for (const u of thumbObjectUrlsRef.current.values()) {
        URL.revokeObjectURL(u)
      }
      thumbObjectUrlsRef.current.clear()
      for (const list of filmstripObjectUrlsRef.current.values()) {
        for (const u of list) URL.revokeObjectURL(u)
      }
      filmstripObjectUrlsRef.current.clear()
      for (const entry of gradedStripLruRef.current.values()) {
        for (const u of entry.urls) URL.revokeObjectURL(u)
      }
      gradedStripLruRef.current.clear()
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
    for (const [id, slot] of Array.from(thumbRetryRef.current.entries())) {
      if (!keepIds.has(id)) {
        if (slot.timerId !== null) window.clearTimeout(slot.timerId)
        thumbRetryRef.current.delete(id)
      }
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

    const scheduleThumbRetry = (asset: MediaAsset, consumeAttempt = true): void => {
      const prev = thumbRetryRef.current.get(asset.id)
      const prevAttempts = prev?.attempts ?? 0
      const nextAttempts = consumeAttempt ? prevAttempts + 1 : prevAttempts
      if (nextAttempts > THUMB_MAX_RETRIES) return
      if (prev?.timerId !== null && prev?.timerId !== undefined) window.clearTimeout(prev.timerId)
      const delayMs = consumeAttempt ? Math.min(8000, 500 * Math.pow(2, Math.max(0, nextAttempts - 1))) : 1500
      thumbRequestedRef.current.delete(asset.id)
      const timerId = window.setTimeout(() => {
        const cur = thumbRetryRef.current.get(asset.id)
        if (cur) cur.timerId = null
        // Yield to active playback without consuming retry quota
        if (isPlayingRef.current) {
          scheduleThumbRetry(asset, false)
          return
        }
        const latest = assetsRef.current.find((a) => a.id === asset.id)
        if (latest) void loadThumbnailsForAssets([latest])
      }, delayMs)
      thumbRetryRef.current.set(asset.id, { attempts: nextAttempts, timerId })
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
            const prevRetry = thumbRetryRef.current.get(asset.id)
            if (prevRetry?.timerId !== null && prevRetry?.timerId !== undefined) {
              window.clearTimeout(prevRetry.timerId)
            }
            thumbRetryRef.current.delete(asset.id)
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
          } else {
            scheduleThumbRetry(asset)
          }
        } catch {
          scheduleThumbRetry(asset)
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

  // 250ms debounced LUT-graded filmstrip preview for graded video clips (bounded LRU=24 with ObjectURL cleanup)
  useEffect(() => {
    const api = window.openEditroom
    if (!api?.extractFilmstrip) return
    const assetById = new Map(project.assets.map((a) => [a.id, a]))
    const activeGradedTargets: Array<{ clipId: string; asset: MediaAsset; gradeJson: string; sig: string }> = []
    const activeClipIds = new Set<string>()

    for (const c of project.clips) {
      if (c.kind !== 'video' || !c.assetID || !hasCustomColorGrade(c.grade)) continue
      const asset = assetById.get(c.assetID)
      if (!asset || asset.kind !== 'video') continue
      const gradeJson = JSON.stringify(c.grade)
      const sig = `${asset.id}|${gradeJson}`
      activeClipIds.add(c.id)
      activeGradedTargets.push({ clipId: c.id, asset, gradeJson, sig })
    }

    setGradedFilmstrips((prev) => {
      let changed = false
      const next: Record<string, string[]> = {}
      for (const [cid, urls] of Object.entries(prev)) {
        if (activeClipIds.has(cid)) next[cid] = urls
        else changed = true
      }
      return changed ? next : prev
    })

    if (activeGradedTargets.length === 0) return

    let cancelled = false
    const timer = window.setTimeout(() => {
      void (async () => {
        const lru = gradedStripLruRef.current
        for (const target of activeGradedTargets) {
          if (cancelled) return
          const cached = lru.get(target.sig)
          if (cached) {
            lru.delete(target.sig)
            lru.set(target.sig, cached)
            setGradedFilmstrips((prev) => (prev[target.clipId] === cached.urls ? prev : { ...prev, [target.clipId]: cached.urls }))
            continue
          }
          const dur = Math.max(0.2, target.asset.duration || 1)
          const count = 6
          const times = Array.from({ length: count }, (_, i) => Math.min(Math.max(0, dur - 0.04), (dur * (i + 0.5)) / count))
          try {
            const buffers = await api.extractFilmstrip?.(target.asset.path, times, 140, target.gradeJson)
            if (cancelled || !Array.isArray(buffers) || buffers.length === 0) continue
            const urls: string[] = []
            for (const buf of buffers) {
              if (buf && buf.byteLength > 0) {
                urls.push(URL.createObjectURL(new Blob([new Uint8Array(buf)], { type: 'image/jpeg' })))
              }
            }
            if (urls.length === 0) continue
            if (cancelled) {
              for (const u of urls) URL.revokeObjectURL(u)
              continue
            }
            const evictedUrlRefs = new Set<string[]>()
            while (lru.size >= GRADED_STRIP_LRU_LIMIT) {
              const oldestKey = lru.keys().next().value as string | undefined
              if (!oldestKey) break
              const evicted = lru.get(oldestKey)
              lru.delete(oldestKey)
              if (evicted) {
                evictedUrlRefs.add(evicted.urls)
                for (const u of evicted.urls) URL.revokeObjectURL(u)
              }
            }
            lru.set(target.sig, { sig: target.sig, urls })
            setGradedFilmstrips((prev) => {
              const next: Record<string, string[]> = {}
              for (const [cid, arr] of Object.entries(prev)) {
                if (!evictedUrlRefs.has(arr)) next[cid] = arr
              }
              next[target.clipId] = urls
              return next
            })
          } catch {
            // ignore individual filmstrip failure
          }
        }
      })()
    }, 250)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [project.clips, project.assets])

  // Silent low-priority background prewarm 3 seconds after opening a project (pauses gracefully during playback)
  const prewarmKey = project.assets.map((a) => a.id).join(',')
  useEffect(() => {
    const api = window.openEditroom
    if (!api || !prewarmKey) return
    let cancelled = false
    const sleep = (ms: number): Promise<void> => new Promise((res) => window.setTimeout(res, ms))

    const startTimer = window.setTimeout(() => {
      void (async () => {
        const snapshot = [...assetsRef.current]
        for (const asset of snapshot) {
          if (cancelled) return
          while (isPlayingRef.current && !cancelled) {
            await sleep(500)
          }
          if (cancelled) return
          if (asset.kind === 'video' && !filmstripRequestedRef.current.has(asset.id)) {
            await loadFilmstripForAsset(asset, 8)
            await sleep(160)
          }
          if (cancelled) return
          if ((asset.kind === 'audio' || (asset.kind === 'video' && asset.hasAudio)) && !waveformRequestedRef.current.has(asset.id)) {
            waveformRequestedRef.current.add(asset.id)
            try {
              const res = await api.extractWaveform?.(asset.path, 50)
              if (!cancelled && res?.waveformRms && res.waveformRms.length > 0) {
                setWaveforms((prev) => ({ ...prev, [asset.id]: res.waveformRms }))
              }
            } catch {
              waveformRequestedRef.current.delete(asset.id)
            }
            await sleep(140)
          }
        }
      })()
    }, 3000)

    return () => {
      cancelled = true
      window.clearTimeout(startTimer)
    }
  }, [prewarmKey, loadFilmstripForAsset])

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
    gradedFilmstrips,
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
