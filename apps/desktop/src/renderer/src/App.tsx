import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  BladeIcon,
  FolderOpenIcon,
  PauseIcon,
  PlayIcon,
  SelectIcon,
  SparkIcon
} from './components/Icons'
import { ColorWheel } from './components/ColorWheel'
import { ExportModal } from './components/ExportModal'
import { InspectorEffects } from './components/InspectorEffects'
import { MagicBar } from './components/MagicBar'
import { McpAgentsModal } from './components/McpAgentsModal'
import { SwarmOverlay } from './components/SwarmOverlay'
import { TimelineCanvas } from './components/TimelineCanvas'
import {
  Clip,
  ColorGrade,
  defaultColorGrade,
  MagicHistoryEntry,
  makeDefaultProject,
  makeUuid,
  MediaAsset,
  Project,
  projectDuration,
  removeClipsFromProject,
  splitProjectAt
} from './types/project'
import type { EngineStatus, McpServerStatus } from '../../preload/index.d'

type ThemeMode = 'dark' | 'grey' | 'amber' | 'light'

const PREVIEW_MAX_EDGE = 854
const PREVIEW_MAX_PIXELS = 854 * 480

function computePreviewRenderSize(projW: number, projH: number): { w: number; h: number } {
  const sw = Math.max(2, projW || 1920)
  const sh = Math.max(2, projH || 1080)
  const scale = Math.min(
    PREVIEW_MAX_EDGE / Math.max(sw, sh),
    Math.sqrt(PREVIEW_MAX_PIXELS / (sw * sh))
  )
  const w = Math.max(2, Math.floor((sw * scale) / 2) * 2)
  const h = Math.max(2, Math.floor((sh * scale) / 2) * 2)
  return { w, h }
}

function formatTimecode(sec: number, fps = 30): string {
  const clamped = Math.max(0, sec)
  const totalFrames = Math.floor(clamped * fps)
  const f = totalFrames % Math.max(1, Math.round(fps))
  const totalSec = Math.floor(totalFrames / Math.max(1, Math.round(fps)))
  const s = totalSec % 60
  const m = Math.floor(totalSec / 60) % 60
  const h = Math.floor(totalSec / 3600)
  return [h, m, s, f].map((v) => String(v).padStart(2, '0')).join(':')
}

function rgbaToDataUrl(rgba: Uint8Array, w: number, h: number): string {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return ''
  const img = new ImageData(new Uint8ClampedArray(rgba), w, h)
  ctx.putImageData(img, 0, 0)
  return c.toDataURL('image/jpeg', 0.82)
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<ThemeMode>('dark')
  const [project, setProject] = useState<Project>(() => makeDefaultProject())
  const [projectTitle, setProjectTitle] = useState('Untitled.room')
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const [tool, setTool] = useState<'select' | 'blade'>('select')
  const [stripMode, setStripMode] = useState(true)
  const [snapOn, setSnapOn] = useState(true)
  const [stickyOn, setStickyOn] = useState(true)
  const [isPlaying, setIsPlaying] = useState(false)
  const [showExport, setShowExport] = useState(false)
  const [showMcpModal, setShowMcpModal] = useState(false)
  const [showMagicBar, setShowMagicBar] = useState(false)
  const [swarmEnabled, setSwarmEnabled] = useState(true)
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null)
  const [autoEditBusy, setAutoEditBusy] = useState(false)
  const [statusToast, setStatusToast] = useState<string>('')
  const [assetBpm, setAssetBpm] = useState<Record<string, number>>({})
  const [aiSearchIds, setAiSearchIds] = useState<Set<string> | null>(null)
  const [projectPath, setProjectPath] = useState<string>('')
  const [libWidth, setLibWidth] = useState(268)
  const [timelineHeight, setTimelineHeight] = useState(320)
  const [searchQuery, setSearchQuery] = useState('')
  const [mediaFilter, setMediaFilter] = useState<'all' | 'video' | 'image' | 'audio'>('all')
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [waveforms, setWaveforms] = useState<Record<string, ArrayLike<number>>>({})
  const [histogram64, setHistogram64] = useState<number[]>([])
  const [dragHover, setDragHover] = useState(false)

  // 200-step value-snapshot Undo/Redo stacks.
  const undoStackRef = useRef<Project[]>([])
  const redoStackRef = useRef<Project[]>([])
  const liveBaseRef = useRef<Project | null>(null)
  // Monotonic local-edit version guard: only UI-originated edits sync back to C++ McpEngine.
  // MCP-originated updates NEVER echo stale React snapshots back into native memory (fixes 0ms burst race).
  const localSyncSeqRef = useRef(1)
  const syncedSeqRef = useRef(0)
  const assetsRef = useRef<MediaAsset[]>(project.assets)
  assetsRef.current = project.assets
  const thumbRequestedRef = useRef<Set<string>>(new Set())
  const thumbUrlsRef = useRef<string[]>([])
  const waveformRequestedRef = useRef<Set<string>>(new Set())
  const toastTimerRef = useRef<number | null>(null)

  const playheadRef = useRef(0)
  const tcDomRef = useRef<HTMLSpanElement>(null)
  const meterLRef = useRef<HTMLDivElement>(null)
  const meterRRef = useRef<HTMLDivElement>(null)
  const viewerStageRef = useRef<HTMLDivElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const renderInFlightRef = useRef(false)
  const pendingRenderTimeRef = useRef<number | null>(null)
  const projectDimsRef = useRef({ width: project.width, height: project.height })
  projectDimsRef.current = { width: project.width, height: project.height }
  const [viewerCssSize, setViewerCssSize] = useState<{ w: number; h: number }>({ w: 640, h: 360 })

  const totalDur = projectDuration(project)
  const selectedClip = project.clips.find((c) => c.id === selectedClipId) ?? null

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  // Keep preview canvas display box strictly locked to project aspect ratio with black stage letterboxing.
  useEffect(() => {
    const stage = viewerStageRef.current
    if (!stage) return
    const updateSize = (): void => {
      const availW = Math.max(64, stage.clientWidth - 32)
      const availH = Math.max(64, stage.clientHeight - 32)
      const aspect = Math.max(0.1, (project.width || 1920) / Math.max(1, project.height || 1080))
      let w: number
      let h: number
      if (availW / availH >= aspect) {
        h = availH
        w = Math.round(availH * aspect)
      } else {
        w = availW
        h = Math.round(availW / aspect)
      }
      setViewerCssSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    updateSize()
    const ro = new ResizeObserver(updateSize)
    ro.observe(stage)
    return () => ro.disconnect()
  }, [project.width, project.height])

  const paintPreviewAt = useCallback(async (timeSec: number) => {
    if (!window.openEditroom) return
    if (renderInFlightRef.current) {
      pendingRenderTimeRef.current = timeSec
      return
    }
    renderInFlightRef.current = true
    try {
      const { w: reqW, h: reqH } = computePreviewRenderSize(projectDimsRef.current.width, projectDimsRef.current.height)
      const frame = await window.openEditroom.renderFrame(timeSec, reqW, reqH)
      const canvas = previewCanvasRef.current
      if (frame && canvas) {
        if (canvas.width !== frame.width || canvas.height !== frame.height) {
          canvas.width = frame.width
          canvas.height = frame.height
        }
        const ctx = canvas.getContext('2d')
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height)
          ctx.putImageData(img, 0, 0)
        }
        // Compute 64-bin Rec.709 luma histogram directly from rendered GPU frame (zero extra IPC).
        const bins = new Array<number>(64).fill(0)
        const d = frame.rgba
        const stride = 16 // sample every 4th pixel for <0.2ms update
        let sampled = 0
        for (let i = 0; i + 3 < d.length; i += stride) {
          const luma = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255
          const b = Math.min(63, Math.max(0, Math.floor(luma * 64)))
          bins[b] += 1
          sampled += 1
        }
        if (sampled > 0) {
          for (let b = 0; b < 64; b++) bins[b] /= sampled
          setHistogram64(bins)
        }
      }
    } finally {
      renderInFlightRef.current = false
      if (pendingRenderTimeRef.current !== null) {
        const nextT = pendingRenderTimeRef.current
        pendingRenderTimeRef.current = null
        void paintPreviewAt(nextT)
      }
    }
  }, [])

  useEffect(() => {
    if (!window.openEditroom) return
    void window.openEditroom.getEngineStatus().then(setEngineStatus)
    void window.openEditroom.getMcpStatus().then(setMcpStatus)

    const offProj = window.openEditroom.onMcpProjectUpdated((roomJson) => {
      try {
        const parsed = JSON.parse(roomJson)
        const nextProj = (parsed.project ?? parsed) as Project
        syncedSeqRef.current = localSyncSeqRef.current
        setProject((prev) => {
          undoStackRef.current.push(prev)
          if (undoStackRef.current.length > 200) undoStackRef.current.shift()
          redoStackRef.current = []
          return nextProj
        })
        void paintPreviewAt(playheadRef.current)
      } catch {
        // ignore
      }
    })
    const offPlay = window.openEditroom.onMcpPlayback(({ action, time }) => {
      if (action === 'seek') {
        playheadRef.current = time
        void window.openEditroom.audioControl('seek', time)
        void paintPreviewAt(time)
      } else if (action === 'play') {
        void window.openEditroom.audioControl('play')
        setIsPlaying(true)
      } else if (action === 'pause') {
        void window.openEditroom.audioControl('pause')
        setIsPlaying(false)
      }
    })
    const offStatus = window.openEditroom.onMcpStatusChanged(setMcpStatus)
    const offUi = window.openEditroom.onMcpUiPatched?.((patch) => {
      if ('selected_clip_id' in patch) {
        const sid = patch.selected_clip_id
        setSelectedClipId(typeof sid === 'string' ? sid : null)
      }
      if (patch.tool === 'select' || patch.tool === 'blade') setTool(patch.tool)
      if (patch.theme === 'dark' || patch.theme === 'grey' || patch.theme === 'amber' || patch.theme === 'light') {
        setTheme(patch.theme)
      }
      if (typeof patch.strip_mode === 'boolean') setStripMode(patch.strip_mode)
      if (typeof patch.snap === 'boolean') setSnapOn(patch.snap)
      if (typeof patch.sticky === 'boolean') setStickyOn(patch.sticky)
      if (patch.media_filter === 'all' || patch.media_filter === 'video' || patch.media_filter === 'image' || patch.media_filter === 'audio') {
        setMediaFilter(patch.media_filter)
      }
      if (typeof patch.search_query === 'string') setSearchQuery(patch.search_query)
      if (patch.modal === 'none') {
        setShowExport(false)
        setShowMcpModal(false)
        setShowMagicBar(false)
      } else if (patch.modal === 'export') {
        setShowMcpModal(false)
        setShowExport(true)
      } else if (patch.modal === 'mcp') {
        setShowExport(false)
        setShowMcpModal(true)
      } else if (patch.modal === 'magic') {
        setShowExport(false)
        setShowMcpModal(false)
        setShowMagicBar(true)
      }
      if (typeof patch.toast === 'string' && patch.toast.length > 0) {
        setStatusToast(patch.toast)
        if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
        toastTimerRef.current = window.setTimeout(() => {
          setStatusToast('')
          toastTimerRef.current = null
        }, 3600)
      }
    })
    const offMeta = window.openEditroom.onMcpProjectMeta?.(({ title, filePath }) => {
      syncedSeqRef.current = localSyncSeqRef.current
      if (title) setProjectTitle(title)
      setProjectPath(filePath || '')
    })
    void window.openEditroom.getMagicConfig?.().then((cfg) => {
      if (cfg && typeof cfg.swarmEnabled === 'boolean') setSwarmEnabled(cfg.swarmEnabled)
    })
    return () => {
      offProj()
      offPlay()
      offStatus()
      offUi?.()
      offMeta?.()
    }
  }, [paintPreviewAt])

  // Mirror desktop UI state back to C++ McpEngine so get_workspace_state always reflects live UI.
  useEffect(() => {
    void window.openEditroom?.syncUiState?.({
      theme,
      tool,
      strip_mode: stripMode,
      snap: snapOn,
      sticky: stickyOn,
      media_filter: mediaFilter,
      search_query: searchQuery,
      modal: showExport ? 'export' : showMcpModal ? 'mcp' : showMagicBar ? 'magic' : 'none',
      selected_clip_id: selectedClipId
    })
  }, [theme, tool, stripMode, snapOn, stickyOn, mediaFilter, searchQuery, showExport, showMcpModal, showMagicBar, selectedClipId])

  // Sync project JSON to C++20 engine ONLY when local UI edits advanced localSyncSeqRef.
  useEffect(() => {
    if (!window.openEditroom) return
    if (localSyncSeqRef.current === syncedSeqRef.current) {
      void paintPreviewAt(playheadRef.current)
      return
    }
    syncedSeqRef.current = localSyncSeqRef.current
    const json = JSON.stringify({ version: 1, project })
    void window.openEditroom.syncProject(json, projectTitle, projectPath).then(() => paintPreviewAt(playheadRef.current))
  }, [project, projectTitle, projectPath, paintPreviewAt])

  // Debounced semantic & quoted-speech media search via C++20 native/ai engine.
  useEffect(() => {
    const q = searchQuery.trim()
    if (!q || !window.openEditroom || project.assets.length === 0) {
      setAiSearchIds(null)
      return
    }
    const timer = window.setTimeout(() => {
      const quoted = q.match(/"([^"]+)"/)
      const said = quoted ? quoted[1] : ''
      const shows = quoted ? q.replace(quoted[0], '').trim() : q
      void window.openEditroom.searchMedia(shows, said).then((res) => {
        if (res && Array.isArray(res.found)) {
          setAiSearchIds(new Set(res.found.map((f) => f.asset_id)))
        }
      })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [searchQuery, project.assets.length])

  const updateReadout = useCallback((sec: number, peakL: number, peakR: number) => {
    if (tcDomRef.current) tcDomRef.current.textContent = formatTimecode(sec, project.fps)
    if (meterLRef.current && meterRRef.current) {
      meterLRef.current.style.height = `${Math.min(100, peakL * 100)}%`
      meterRRef.current.style.height = `${Math.min(100, peakR * 100)}%`
    }
  }, [project.fps])

  const mutateProject = useCallback((fn: (prev: Project) => Project) => {
    localSyncSeqRef.current += 1
    setProject((prev) => {
      const next = fn(prev)
      if (next === prev) return prev
      undoStackRef.current.push(prev)
      if (undoStackRef.current.length > 200) undoStackRef.current.shift()
      redoStackRef.current = []
      return next
    })
  }, [])

  const liveProject = useCallback((fn: (prev: Project) => Project) => {
    localSyncSeqRef.current += 1
    setProject((prev) => {
      if (!liveBaseRef.current) liveBaseRef.current = prev
      return fn(prev)
    })
  }, [])

  const commitLive = useCallback(() => {
    if (!liveBaseRef.current) return
    const base = liveBaseRef.current
    liveBaseRef.current = null
    undoStackRef.current.push(base)
    if (undoStackRef.current.length > 200) undoStackRef.current.shift()
    redoStackRef.current = []
  }, [])

  const doUndo = useCallback(() => {
    liveBaseRef.current = null
    const prev = undoStackRef.current.pop()
    if (!prev) return
    localSyncSeqRef.current += 1
    setProject((cur) => {
      redoStackRef.current.push(cur)
      return { ...prev, assets: cur.assets }
    })
  }, [])

  const doRedo = useCallback(() => {
    liveBaseRef.current = null
    const next = redoStackRef.current.pop()
    if (!next) return
    localSyncSeqRef.current += 1
    setProject((cur) => {
      undoStackRef.current.push(cur)
      return { ...next, assets: cur.assets }
    })
  }, [])

  const togglePlayback = useCallback(async () => {
    if (!window.openEditroom) return
    if (isPlaying) {
      await window.openEditroom.audioControl('pause')
      setIsPlaying(false)
      updateReadout(playheadRef.current, 0, 0)
    } else {
      await window.openEditroom.audioControl('seek', playheadRef.current)
      await window.openEditroom.audioControl('loop', true, project.inPoint ?? 0, project.outPoint ?? totalDur)
      await window.openEditroom.audioControl('play')
      setIsPlaying(true)
    }
  }, [isPlaying, project.inPoint, project.outPoint, totalDur, updateReadout])

  // Audio-master clock playback polling loop (zero React re-renders).
  useEffect(() => {
    if (!isPlaying) return
    let alive = true
    let lastFallback = performance.now()
    let raf = 0

    const loop = async (): Promise<void> => {
      if (!alive) return
      const now = performance.now()
      const dt = (now - lastFallback) / 1000
      lastFallback = now

      if (window.openEditroom && engineStatus?.audioAvailable) {
        const snap = await window.openEditroom.audioControl('poll')
        playheadRef.current = snap.timelineSec % Math.max(0.1, totalDur)
        updateReadout(playheadRef.current, snap.peakL, snap.peakR)
      } else {
        playheadRef.current = (playheadRef.current + dt) % Math.max(0.1, totalDur)
        updateReadout(playheadRef.current, 0.35, 0.32)
      }
      void paintPreviewAt(playheadRef.current)
      if (alive) raf = requestAnimationFrame(() => void loop())
    }
    raf = requestAnimationFrame(() => void loop())
    return () => {
      alive = false
      cancelAnimationFrame(raf)
    }
  }, [isPlaying, engineStatus?.audioAvailable, totalDur, updateReadout, paintPreviewAt])

  const showToast = useCallback((msg: string, ms = 3200) => {
    setStatusToast(msg)
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      setStatusToast('')
      toastTimerRef.current = null
    }, ms)
  }, [])

  // Revoke generated thumbnail ObjectURLs on unmount.
  useEffect(() => {
    return () => {
      for (const u of thumbUrlsRef.current) URL.revokeObjectURL(u)
      thumbUrlsRef.current = []
    }
  }, [])

  // Concurrent streaming thumbnail loader (4 parallel C++ JPEG workers + micro-batched state flush).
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
          const jpeg = await api.renderThumbnailJpeg?.(asset.path, sampleSec, 240)
          if (jpeg && jpeg.byteLength > 0) {
            url = URL.createObjectURL(new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }))
            thumbUrlsRef.current.push(url)
          } else {
            const th = await api.renderThumbnail(asset.path, sampleSec, 240)
            if (th) url = rgbaToDataUrl(th.rgba, th.width, th.height)
          }
          if (url) {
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

  // Auto-populate thumbnails for assets loaded via .room files or MCP import_media.
  useEffect(() => {
    if (project.assets.length > 0) {
      void loadThumbnailsForAssets(project.assets)
    }
  }, [project.assets, loadThumbnailsForAssets])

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

  const importFiles = useCallback(async (paths: string[]) => {
    const api = window.openEditroom
    if (!api || paths.length === 0) return

    const existingPaths = new Set(assetsRef.current.map((a) => a.path.toLowerCase()))
    const seen = new Set<string>()
    const uniquePaths: string[] = []
    for (const p of paths) {
      if (!p) continue
      const key = p.toLowerCase()
      if (existingPaths.has(key) || seen.has(key)) continue
      seen.add(key)
      uniquePaths.push(p)
    }
    if (uniquePaths.length === 0) {
      showToast('Selected media already in library', 2200)
      return
    }

    const t0 = performance.now()
    // Stage 1: Multi-threaded C++ header-only batch probe (< 100ms for dozens of files).
    const probedList = api.probeMediaBatch
      ? await api.probeMediaBatch(uniquePaths)
      : await Promise.all(uniquePaths.map((p) => api.probeMedia(p)))

    const newAssets: MediaAsset[] = []
    for (let i = 0; i < probedList.length; i++) {
      const probed = probedList[i]
      if (!probed?.ok || !probed.id || !probed.name || !probed.kind) continue
      newAssets.push({
        id: probed.id,
        path: uniquePaths[i],
        name: probed.name,
        kind: probed.kind,
        duration: probed.duration || 5.0,
        width: probed.width || 0,
        height: probed.height || 0,
        fps: probed.fps || 30,
        hasAudio: Boolean(probed.hasAudio)
      })
    }
    if (newAssets.length === 0) return

    // Immediately populate the MEDIA bin so the user can browse/edit with zero waiting.
    localSyncSeqRef.current += 1
    setProject((prev) => {
      const next = { ...prev, assets: [...prev.assets, ...newAssets] }
      if (!prev.settingsLocked) {
        const firstVid = newAssets.find((a) => a.kind === 'video' && a.width > 0)
        if (firstVid) {
          next.width = firstVid.width
          next.height = firstVid.height
          next.fps = Math.round(firstVid.fps * 1000) / 1000
          next.settingsLocked = true
        }
      }
      return next
    })

    const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2)
    showToast(`Imported ${newAssets.length} ${newAssets.length === 1 ? 'file' : 'files'} in ${elapsedSec}s`, 2600)

    // Stage 2: Stream thumbnails concurrently in background (4 native JPEG workers).
    void loadThumbnailsForAssets(newAssets)

    // Stage 3: Only compute background BPM for pure audio tracks (video AI runs on-demand in Auto Edit / Search).
    const audioAssets = newAssets.filter((a) => a.kind === 'audio')
    if (audioAssets.length > 0) {
      void (async () => {
        for (const a of audioAssets) {
          try {
            const ana = await api.analyzeMedia(a.path, 'audio')
            if (ana?.ok && ana.kind === 'audio' && typeof ana.bpm === 'number') {
              setAssetBpm((prev) => ({ ...prev, [a.id]: Math.round(ana.bpm!) }))
            }
          } catch {
            // ignore
          }
        }
      })()
    }
  }, [loadThumbnailsForAssets, showToast])

  const handleLoadSamples = useCallback(async () => {
    const paths = await window.openEditroom?.getSampleMediaPaths?.()
    if (!paths || paths.length === 0) {
      showToast('No built-in sample media found in samples/media', 2800)
      return
    }
    await importFiles(paths)
  }, [importFiles, showToast])

  const appendAssetToTimeline = useCallback((asset: MediaAsset) => {
    mutateProject((prev) => {
      const start = projectDuration(prev) > 0.11 ? prev.clips.reduce((acc, c) => Math.max(acc, c.start + c.duration), 0) : 0
      const v1 = prev.videoTracks[0].id
      const a1 = prev.audioTracks[0].id
      const linkId = asset.kind === 'video' && asset.hasAudio ? makeUuid() : undefined
      const added: Clip[] = []

      if (asset.kind === 'audio') {
        added.push({
          id: makeUuid(),
          trackID: a1,
          kind: 'audio',
          assetID: asset.id,
          start,
          duration: asset.duration,
          sourceStart: 0,
          speed: 1,
          fadeIn: 0,
          fadeOut: 0,
          gainDB: 0,
          color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
          text: { string: 'Text', fontName: 'Helvetica', bold: true, size: 110, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 }
        })
      } else {
        added.push({
          id: makeUuid(),
          trackID: v1,
          kind: asset.kind,
          assetID: asset.id,
          start,
          duration: asset.duration,
          sourceStart: 0,
          speed: 1,
          fadeIn: 0,
          fadeOut: 0,
          gainDB: 0,
          linkID: linkId,
          color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
          text: { string: 'Text', fontName: 'Helvetica', bold: true, size: 110, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 },
          grade: defaultColorGrade()
        })
        if (linkId) {
          added.push({
            id: makeUuid(),
            trackID: a1,
            kind: 'audio',
            assetID: asset.id,
            start,
            duration: asset.duration,
            sourceStart: 0,
            speed: 1,
            fadeIn: 0,
            fadeOut: 0,
            gainDB: 0,
            linkID: linkId,
            color: { r: 0.16, g: 0.16, b: 0.2, a: 1 },
            text: { string: 'Text', fontName: 'Helvetica', bold: true, size: 110, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 }
          })
        }
      }
      setSelectedClipId(added[0].id)
      return { ...prev, clips: [...prev.clips, ...added] }
    })
  }, [mutateProject])

  const handleOpenRoom = useCallback(async () => {
    const res = await window.openEditroom?.openRoomDialog()
    if (!res) return
    try {
      const parsed = JSON.parse(res.content)
      const proj = (parsed.project ?? parsed) as Project
      undoStackRef.current = []
      redoStackRef.current = []
      localSyncSeqRef.current += 1
      setProject(proj)
      setProjectPath(res.filePath)
      const parts = res.filePath.split(/[\\/]/)
      setProjectTitle(parts[parts.length - 1] || 'Project.room')
      setSelectedClipId(null)
    } catch {
      // ignore invalid json
    }
  }, [])

  const handleSaveRoom = useCallback(async () => {
    const json = JSON.stringify({ version: 1, project }, null, 2) + '\n'
    const saved = await window.openEditroom?.saveRoomDialog(json, projectTitle)
    if (saved) {
      localSyncSeqRef.current += 1
      setProjectPath(saved)
      const parts = saved.split(/[\\/]/)
      setProjectTitle(parts[parts.length - 1] || projectTitle)
    }
  }, [project, projectTitle])

  const handleAutoEdit = useCallback(async () => {
    if (!window.openEditroom || autoEditBusy) return
    setAutoEditBusy(true)
    setStatusToast('')
    try {
      const res = await window.openEditroom.autoEdit()
      if (res.ok && res.roomJson) {
        const parsed = JSON.parse(res.roomJson)
        const nextProj = (parsed.project ?? parsed) as Project
        syncedSeqRef.current = localSyncSeqRef.current
        setProject((prev) => {
          undoStackRef.current.push(prev)
          if (undoStackRef.current.length > 200) undoStackRef.current.shift()
          redoStackRef.current = []
          return nextProj
        })
        playheadRef.current = 0
        void paintPreviewAt(0)
        setStatusToast('Auto Edit completed (Ctrl+Z to undo)')
      } else {
        setStatusToast(res.error || 'Import videos/photos first to run Auto Edit')
      }
    } finally {
      setAutoEditBusy(false)
      window.setTimeout(() => setStatusToast(''), 4000)
    }
  }, [autoEditBusy, mutateProject, paintPreviewAt])

  const updateSelectedGrade = (patch: Partial<ColorGrade>, commit = false): void => {
    if (!selectedClipId) return
    const updater = (prev: Project): Project => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== selectedClipId) return c
        return { ...c, grade: { ...(c.grade ?? defaultColorGrade()), ...patch } }
      })
    })
    if (commit) {
      liveProject(updater)
      commitLive()
    } else {
      liveProject(updater)
    }
  }

  const updateSelectedClip = (patch: Partial<Clip>): void => {
    if (!selectedClipId) return
    mutateProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c))
    }))
  }

  const updateSelectedClipLive = (patch: Partial<Clip>): void => {
    if (!selectedClipId) return
    liveProject((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === selectedClipId ? { ...c, ...patch } : c))
    }))
  }

  // Global keyboard shortcuts (strictly isolated from text inputs, except Ctrl+K Magic toggle).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      if (mod && !e.isComposing && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setShowMagicBar((v) => !v)
        return
      }
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) doRedo()
        else doUndo()
        return
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void handleSaveRoom()
        return
      }
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void handleOpenRoom()
        return
      }
      if (mod && e.key.toLowerCase() === 'i') {
        e.preventDefault()
        void window.openEditroom?.openImportDialog().then(importFiles)
        return
      }

      if (e.code === 'Space') {
        e.preventDefault()
        void togglePlayback()
      } else if (e.key.toLowerCase() === 'v') {
        setTool('select')
      } else if (e.key.toLowerCase() === 'c') {
        setTool('blade')
      } else if (e.key.toLowerCase() === 's') {
        setSnapOn((v) => !v)
      } else if (e.key.toLowerCase() === 'r') {
        setStickyOn((v) => !v)
      } else if (e.key.toLowerCase() === 'b') {
        mutateProject((prev) => splitProjectAt(prev, playheadRef.current, selectedClipId ? new Set([selectedClipId]) : undefined))
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClipId) {
          e.preventDefault()
          const target = project.clips.find((c) => c.id === selectedClipId)
          const ids = new Set<string>([selectedClipId])
          if (target?.linkID) {
            project.clips.filter((c) => c.linkID === target.linkID).forEach((c) => ids.add(c.id))
          }
          mutateProject((prev) => removeClipsFromProject(prev, ids, e.shiftKey))
          setSelectedClipId(null)
        }
      } else if (e.key.toLowerCase() === 'm') {
        mutateProject((prev) => ({
          ...prev,
          markers: [
            ...(prev.markers ?? []),
            { id: makeUuid(), time: playheadRef.current, name: `Marker ${(prev.markers?.length ?? 0) + 1}`, tint: 'yellow' }
          ]
        }))
      } else if (e.key.toLowerCase() === 'i') {
        mutateProject((prev) => ({ ...prev, inPoint: playheadRef.current }))
      } else if (e.key.toLowerCase() === 'o') {
        mutateProject((prev) => ({ ...prev, outPoint: playheadRef.current }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlayback, doUndo, doRedo, handleSaveRoom, handleOpenRoom, importFiles, mutateProject, selectedClipId, project.clips])

  const filteredAssets = project.assets.filter((a) => {
    if (mediaFilter !== 'all' && a.kind !== mediaFilter) return false
    const q = searchQuery.trim().toLowerCase()
    if (!q) return true
    if (a.name.toLowerCase().includes(q.replace(/"/g, ''))) return true
    if (aiSearchIds && aiSearchIds.has(a.id)) return true
    return false
  })

  const grade = selectedClip?.grade ?? defaultColorGrade()

  const orderedTrackLabels = [
    ...project.videoTracks.map((t, i) => ({ track: t, label: `V${i + 1}` })).reverse(),
    ...project.audioTracks.map((t, i) => ({ track: t, label: `A${i + 1}` }))
  ]

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault()
        setDragHover(true)
      }}
      onDragLeave={() => setDragHover(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragHover(false)
        const files = Array.from(e.dataTransfer.files)
        const paths = files.map((f) => window.openEditroom?.getPathForFile(f)).filter(Boolean)
        if (paths.length > 0) void importFiles(paths)
      }}
    >
      <header className="titlebar" data-swarm-zone="topbar">
        <div className="tab-strip">
          <button className="tab-pill active" onClick={() => void handleOpenRoom()} title="Open .room project (Ctrl+O)">
            <FolderOpenIcon />
            <span>{projectTitle}</span>
          </button>
          <button className="tool-btn" onClick={() => void handleSaveRoom()} title="Save .room (Ctrl+S)">
            Save
          </button>
        </div>

        <div className="gpu-badge mono" title={engineStatus?.gpuError || 'wgpu-native WGSL + FFmpeg 9.1 LGPL + WASAPI'}>
          <span className={`gpu-dot ${engineStatus?.addonLoaded && engineStatus?.gpuAvailable ? '' : 'warn'}`} />
          <span>
            {engineStatus?.addonLoaded
              ? `${engineStatus.deviceName} [${engineStatus.backendName}]${engineStatus.audioAvailable ? ' · WASAPI' : ''}`
              : 'Loading native engine...'}
          </span>
        </div>

        <button
          className="pill-btn"
          onClick={() => {
            const order: ThemeMode[] = ['dark', 'grey', 'amber', 'light']
            setTheme(order[(order.indexOf(theme) + 1) % order.length])
          }}
        >
          Theme: {theme}
        </button>

        <button
          className="pill-btn mono"
          onClick={() => setShowMcpModal(true)}
          title={`Configure local ${mcpStatus?.toolCount ?? 56}-tool full-software MCP Server (Claude Code / Codex / Claude Desktop / Antigravity)`}
        >
          <span className={`gpu-dot ${mcpStatus?.running ? '' : 'warn'}`} />
          <span>
            MCP {mcpStatus?.toolCount ?? 56} · :{mcpStatus?.port || 47920}
            {mcpStatus && mcpStatus.clients.length > 0 ? ` (${mcpStatus.clients.length})` : ''}
          </span>
        </button>

        <button
          className={`pill-btn ${showMagicBar ? 'active' : ''}`}
          onClick={() => setShowMagicBar((v) => !v)}
          title="Open Magic AI Command Bar with @mentions, Draft Diff & Swarm Cursors (Ctrl+K)"
        >
          <SparkIcon />
          <span>Magic AI</span>
          <span className="mono" style={{ opacity: 0.65, fontSize: 10 }}>Ctrl+K</span>
        </button>

        <button
          className="pill-btn"
          disabled={autoEditBusy}
          onClick={() => void handleAutoEdit()}
          title="Build an automatic beat-synced cut from library media (local STFT + 7-dim quality)"
        >
          <SparkIcon />
          <span>{autoEditBusy ? 'Cutting...' : 'Auto Edit'}</span>
        </button>
        <button className="pill-btn prominent" onClick={() => setShowExport(true)}>
          Export
        </button>
      </header>
      {statusToast && (
        <div
          className="mono"
          style={{
            position: 'fixed',
            top: 48,
            right: 16,
            zIndex: 90,
            padding: '6px 12px',
            borderRadius: 6,
            fontSize: 11,
            background: 'var(--raised)',
            border: '1px solid var(--accent)',
            color: 'var(--text)'
          }}
        >
          {statusToast}
        </div>
      )}

      <div className="workspace-top">
        <aside
          className="library-pane"
          data-swarm-zone="media"
          style={{
            width: libWidth,
            outline: dragHover ? '2px solid var(--accent)' : 'none',
            outlineOffset: -2
          }}
        >
          <div className="pane-header">
            <span className="section-label">
              MEDIA{project.assets.length > 0 ? ` (${filteredAssets.length}/${project.assets.length})` : ''}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                className="tool-btn"
                onClick={() => void handleLoadSamples()}
                title="Load built-in MiniMax H3 & H3-Image demo media"
              >
                Demo
              </button>
              <button
                className="tool-btn active"
                onClick={() => void window.openEditroom?.openImportDialog().then(importFiles)}
                title="Import local media (Ctrl+I)"
              >
                + Import
              </button>
            </div>
          </div>
          <input
            className="search-box"
            placeholder='Search media, tags, or "spoken words"...'
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {project.assets.length > 0 && (
            <div className="media-filter-bar">
              {(
                [
                  ['all', 'All'],
                  ['video', 'Video'],
                  ['image', 'Image'],
                  ['audio', 'Audio']
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  className={`media-filter-pill ${mediaFilter === k ? 'active' : ''}`}
                  onClick={() => setMediaFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="media-grid">
            {filteredAssets.length === 0 ? (
              <div style={{ gridColumn: '1 / -1', color: 'var(--text-faint)', padding: '24px 8px', textAlign: 'center', lineHeight: 1.6 }}>
                {project.assets.length === 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <div>
                      Drop video, audio, or images anywhere<br />or click <strong>+ Import</strong> (Ctrl+I)
                    </div>
                    <button
                      className="pill-btn"
                      onClick={() => void handleLoadSamples()}
                      title="Load built-in MiniMax H3 & H3-Image sample media pack"
                    >
                      + Load Demo Media
                    </button>
                  </div>
                ) : (
                  'No matching media'
                )}
              </div>
            ) : (
              filteredAssets.map((a) => {
                const durSec = Math.max(0, Math.floor(a.duration || 0))
                const durLabel = `${Math.floor(durSec / 60)}:${String(durSec % 60).padStart(2, '0')}`
                const metaTitle =
                  a.kind === 'image'
                    ? `${a.name} (${a.width}×${a.height}) — Double-click or click + to add`
                    : `${a.name} (${durLabel}${a.width ? ` · ${a.width}×${a.height}` : ''}) — Double-click or click + to add`
                return (
                  <div
                    key={a.id}
                    className="media-card"
                    onDoubleClick={() => appendAssetToTimeline(a)}
                    title={metaTitle}
                  >
                    <div
                      className="media-thumb"
                      style={
                        thumbs[a.id]
                          ? undefined
                          : {
                              background:
                                a.kind === 'audio'
                                  ? 'linear-gradient(135deg,#244d35,#132319)'
                                  : 'linear-gradient(135deg,#2b3a4a,#141920)'
                            }
                      }
                    >
                      {thumbs[a.id] && <img className="media-thumb-img" src={thumbs[a.id]} alt={a.name} draggable={false} />}
                      {assetBpm[a.id] ? (
                        <span className="media-badge-tl bpm mono">{assetBpm[a.id]} BPM</span>
                      ) : a.kind === 'image' ? (
                        <span className="media-badge-tl mono">IMG</span>
                      ) : a.kind === 'audio' ? (
                        <span className="media-badge-tl mono">AUD</span>
                      ) : null}
                      <button
                        className="media-add-btn"
                        onClick={(e) => {
                          e.stopPropagation()
                          appendAssetToTimeline(a)
                        }}
                        title="Add to timeline"
                      >
                        +
                      </button>
                      {a.kind !== 'image' && <span className="media-duration mono">{durLabel}</span>}
                    </div>
                    <span className="media-name">{a.name}</span>
                  </div>
                )
              })
            )}
          </div>
        </aside>

        <div
          className="splitter-v"
          onMouseDown={(e) => {
            const startX = e.clientX
            const startW = libWidth
            const onMove = (ev: MouseEvent): void => setLibWidth(Math.max(190, Math.min(440, startW + (ev.clientX - startX))))
            const onUp = (): void => {
              window.removeEventListener('mousemove', onMove)
              window.removeEventListener('mouseup', onUp)
            }
            window.addEventListener('mousemove', onMove)
            window.addEventListener('mouseup', onUp)
          }}
        />

        <main className="preview-pane" data-swarm-zone="preview">
          <div ref={viewerStageRef} className="viewer-stage">
            <canvas
              ref={previewCanvasRef}
              width={computePreviewRenderSize(project.width, project.height).w}
              height={computePreviewRenderSize(project.width, project.height).h}
              className="viewer-frame"
              style={{ width: viewerCssSize.w, height: viewerCssSize.h }}
            />
          </div>

          <div className="transport-bar">
            <div>
              <span ref={tcDomRef} className="timecode-main mono">
                00:00:00:00
              </span>
              <span className="timecode-total mono">/ {formatTimecode(totalDur, project.fps)}</span>
            </div>

            <button className="play-btn" onClick={() => void togglePlayback()} title="Play / Pause (Space)">
              {isPlaying ? <PauseIcon /> : <PlayIcon />}
            </button>

            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
              <div className="meter-wrap" title="Master L/R Peak Meter (WASAPI 48kHz)">
                <div className="meter-bar">
                  <div ref={meterLRef} className="meter-fill" style={{ height: '0%' }} />
                </div>
                <div className="meter-bar">
                  <div ref={meterRRef} className="meter-fill" style={{ height: '0%' }} />
                </div>
              </div>
              <span className="tool-btn active mono">
                {project.width}×{project.height}
              </span>
            </div>
          </div>
        </main>

        <aside className="inspector-pane" data-swarm-zone="inspector">
          <div className="pane-header">
            <span style={{ fontSize: 13, fontWeight: 600 }}>
              {selectedClip ? (selectedClip.kind === 'solid' ? 'Solid' : project.assets.find((a) => a.id === selectedClip.assetID)?.name ?? 'Clip') : 'Sequence'}
            </span>
            <span className="mono" style={{ color: 'var(--text-faint)', fontSize: 10 }}>
              {selectedClip ? '32³ WGSL LUT' : `${project.fps} fps`}
            </span>
          </div>

          <div className="inspector-body">
            {!selectedClip ? (
              <div style={{ color: 'var(--text-dim)', lineHeight: 1.7 }}>
                <div className="section-label" style={{ marginBottom: 8 }}>SEQUENCE</div>
                <div className="mono" style={{ fontSize: 11 }}>Frame: {project.width} × {project.height}</div>
                <div className="mono" style={{ fontSize: 11 }}>Rate: {project.fps} fps</div>
                <div className="mono" style={{ fontSize: 11 }}>Clips: {project.clips.length}</div>
                <div style={{ marginTop: 14, color: 'var(--text-faint)' }}>
                  Click any clip on the timeline to grade with the real GPU 32³ 3D LUT shader, adjust fades, transitions, or transform.
                </div>
              </div>
            ) : (
              <>
                <div>
                  <div className="section-label" style={{ marginBottom: 10 }}>GRADE (GPU WGSL)</div>
                  <div className="wheels-row">
                    <ColorWheel
                      label="Shadows"
                      value={grade.shadows}
                      onChange={(pt) => updateSelectedGrade({ shadows: pt })}
                      onCommit={commitLive}
                    />
                    <ColorWheel
                      label="Midtones"
                      value={grade.midtones}
                      onChange={(pt) => updateSelectedGrade({ midtones: pt })}
                      onCommit={commitLive}
                    />
                    <ColorWheel
                      label="Highlights"
                      value={grade.highlights}
                      onChange={(pt) => updateSelectedGrade({ highlights: pt })}
                      onCommit={commitLive}
                    />
                  </div>
                </div>

                <div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Exposure</span>
                    <input
                      type="range"
                      min={-2}
                      max={2}
                      step={0.05}
                      value={grade.exposure}
                      onChange={(e) => updateSelectedGrade({ exposure: Number(e.target.value) })}
                      onMouseUp={commitLive}
                    />
                    <span className="param-val mono">
                      {grade.exposure >= 0 ? `+${grade.exposure.toFixed(2)}` : grade.exposure.toFixed(2)}
                    </span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Contrast</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.contrast}
                      onChange={(e) => updateSelectedGrade({ contrast: Number(e.target.value) })}
                      onMouseUp={commitLive}
                    />
                    <span className="param-val mono">{grade.contrast}</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Saturate</span>
                    <input
                      type="range"
                      min={-100}
                      max={100}
                      step={1}
                      value={grade.saturation}
                      onChange={(e) => updateSelectedGrade({ saturation: Number(e.target.value) })}
                      onMouseUp={commitLive}
                    />
                    <span className="param-val mono">{grade.saturation}</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Temp</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.temperature}
                      onChange={(e) => updateSelectedGrade({ temperature: Number(e.target.value) })}
                      onMouseUp={commitLive}
                    />
                    <span className="param-val mono">{grade.temperature}</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Tint</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.tint}
                      onChange={(e) => updateSelectedGrade({ tint: Number(e.target.value) })}
                      onMouseUp={commitLive}
                    />
                    <span className="param-val mono">{grade.tint}</span>
                  </div>
                </div>

                <div>
                  <div className="section-label" style={{ marginBottom: 8 }}>FADE & TRANSITION</div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Fade In</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.min(5, selectedClip.duration)}
                      step={0.05}
                      value={selectedClip.fadeIn}
                      onChange={(e) => updateSelectedClip({ fadeIn: Number(e.target.value) })}
                    />
                    <span className="param-val mono">{selectedClip.fadeIn.toFixed(2)}s</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Fade Out</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.min(5, selectedClip.duration)}
                      step={0.05}
                      value={selectedClip.fadeOut}
                      onChange={(e) => updateSelectedClip({ fadeOut: Number(e.target.value) })}
                    />
                    <span className="param-val mono">{selectedClip.fadeOut.toFixed(2)}s</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>Volume</span>
                    <input
                      type="range"
                      min={-60}
                      max={12}
                      step={0.5}
                      value={selectedClip.gainDB}
                      onChange={(e) => updateSelectedClip({ gainDB: Number(e.target.value) })}
                    />
                    <span className="param-val mono">{selectedClip.gainDB.toFixed(1)}dB</span>
                  </div>
                </div>

                <InspectorEffects
                  clip={selectedClip}
                  grade={grade}
                  histogram64={histogram64}
                  onUpdateGrade={(patch) => updateSelectedGrade(patch)}
                  onUpdateClipLive={updateSelectedClipLive}
                  onCommit={commitLive}
                />
              </>
            )}
          </div>
        </aside>
      </div>

      <div
        className="splitter-h"
        onMouseDown={(e) => {
          const startY = e.clientY
          const startH = timelineHeight
          const onMove = (ev: MouseEvent): void => {
            const maxH = Math.max(200, window.innerHeight - 280)
            setTimelineHeight(Math.max(170, Math.min(maxH, startH - (ev.clientY - startY))))
          }
          const onUp = (): void => {
            window.removeEventListener('mousemove', onMove)
            window.removeEventListener('mouseup', onUp)
          }
          window.addEventListener('mousemove', onMove)
          window.addEventListener('mouseup', onUp)
        }}
      />

      <section className="timeline-pane" data-swarm-zone="timeline" style={{ height: timelineHeight }}>
        <div className="timeline-toolbar">
          <div className="tool-group">
            <button className={`tool-btn ${tool === 'select' ? 'active' : ''}`} onClick={() => setTool('select')} title="Select (V)">
              <SelectIcon />
            </button>
            <button className={`tool-btn ${tool === 'blade' ? 'active' : ''}`} onClick={() => setTool('blade')} title="Blade (C)">
              <BladeIcon />
            </button>
            <button
              className="tool-btn"
              onClick={() =>
                mutateProject((prev) => splitProjectAt(prev, playheadRef.current, selectedClipId ? new Set([selectedClipId]) : undefined))
              }
              title="Split at playhead (B)"
            >
              Split
            </button>
            <button
              className="tool-btn"
              disabled={!selectedClipId}
              onClick={() => {
                if (!selectedClipId) return
                mutateProject((prev) => removeClipsFromProject(prev, new Set([selectedClipId]), false))
                setSelectedClipId(null)
              }}
              title="Delete (Del / Shift+Del for Ripple)"
            >
              Delete
            </button>
            <button className="tool-btn" onClick={doUndo} title="Undo (Ctrl+Z)">Undo</button>
            <button className="tool-btn" onClick={doRedo} title="Redo (Ctrl+Shift+Z)">Redo</button>
          </div>

          <div className="tool-group">
            <button className={`tool-btn ${stripMode ? 'active' : ''}`} onClick={() => setStripMode((v) => !v)}>Strip</button>
            <button className={`tool-btn ${snapOn ? 'active' : ''}`} onClick={() => setSnapOn((v) => !v)}>Snap</button>
            <button className={`tool-btn ${stickyOn ? 'active' : ''}`} onClick={() => setStickyOn((v) => !v)}>Sticky</button>
          </div>
        </div>

        <div className="timeline-body">
          <div className="track-headers">
            {orderedTrackLabels.map(({ track, label }) => (
              <div key={track.id} className="track-header-row">
                <span style={{ fontWeight: 600, color: 'var(--text-dim)' }}>{label}</span>
                {track.kind === 'audio' ? (
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className={`tool-btn ${track.muted ? 'active' : ''}`}
                      style={{ padding: '0 5px', height: 20, fontSize: 10 }}
                      onClick={() =>
                        mutateProject((prev) => ({
                          ...prev,
                          audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, muted: !t.muted } : t))
                        }))
                      }
                    >
                      M
                    </button>
                    <button
                      className={`tool-btn ${track.solo ? 'active' : ''}`}
                      style={{ padding: '0 5px', height: 20, fontSize: 10 }}
                      onClick={() =>
                        mutateProject((prev) => ({
                          ...prev,
                          audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, solo: !t.solo } : t))
                        }))
                      }
                    >
                      S
                    </button>
                  </div>
                ) : (
                  <button
                    className={`tool-btn ${track.hidden ? 'active' : ''}`}
                    style={{ padding: '0 6px', height: 20, fontSize: 10 }}
                    onClick={() =>
                      mutateProject((prev) => ({
                        ...prev,
                        videoTracks: prev.videoTracks.map((t) => (t.id === track.id ? { ...t, hidden: !t.hidden } : t))
                      }))
                    }
                  >
                    {track.hidden ? 'Hidden' : 'Eye'}
                  </button>
                )}
              </div>
            ))}
          </div>

          <TimelineCanvas
            project={project}
            waveforms={waveforms}
            selectedClipId={selectedClipId}
            tool={tool}
            stripMode={stripMode}
            snapOn={snapOn}
            stickyOn={stickyOn}
            themeKey={theme}
            playheadRef={playheadRef}
            onSeek={(t, scrubAudio) => {
              playheadRef.current = t
              updateReadout(t, 0, 0)
              void window.openEditroom?.audioControl('seek', t)
              if (scrubAudio && !isPlaying) void window.openEditroom?.audioControl('scrub', t)
              void paintPreviewAt(t)
            }}
            onSelectClip={setSelectedClipId}
            onSplitAt={(t, clipId) =>
              mutateProject((prev) => splitProjectAt(prev, t, clipId ? new Set([clipId]) : undefined))
            }
            onMoveOrTrimClip={(clipId, nextStart, nextDuration, nextSourceStart, nextTrackID, stickyDelta) => {
              liveProject((prev) => {
                const orig = prev.clips.find((c) => c.id === clipId)
                if (!orig) return prev
                const oldEnd = orig.start + orig.duration
                const delta = stickyDelta !== undefined ? (nextStart + nextDuration) - oldEnd : 0
                return {
                  ...prev,
                  clips: prev.clips.map((c) => {
                    if (c.id === clipId) {
                      return {
                        ...c,
                        start: nextStart,
                        duration: nextDuration,
                        sourceStart: nextSourceStart >= 0 ? nextSourceStart : c.sourceStart,
                        trackID: nextTrackID || c.trackID
                      }
                    }
                    if (stickyDelta !== undefined && c.trackID === orig.trackID && c.start >= oldEnd - 0.02) {
                      return { ...c, start: Math.max(0, c.start + delta) }
                    }
                    return c
                  })
                }
              })
            }}
            onCommitEdit={commitLive}
          />
        </div>
      </section>

      {showExport && (
        <ExportModal
          project={project}
          projectName={projectTitle}
          onClose={() => setShowExport(false)}
        />
      )}

      {showMcpModal && (
        <McpAgentsModal
          status={mcpStatus}
          onStatusChange={setMcpStatus}
          onClose={() => setShowMcpModal(false)}
        />
      )}

      <MagicBar
        open={showMagicBar}
        project={project}
        playheadRef={playheadRef}
        selectedClipId={selectedClipId}
        swarmEnabled={swarmEnabled}
        onSwarmEnabledChange={setSwarmEnabled}
        onClose={() => setShowMagicBar(false)}
        onRecordHistory={(entry: MagicHistoryEntry) => {
          localSyncSeqRef.current += 1
          setProject((prev) => ({
            ...prev,
            magicHistory: [entry, ...(prev.magicHistory || [])].slice(0, 20)
          }))
        }}
        onToast={(msg) => showToast(msg, 3200)}
      />

      <SwarmOverlay enabled={swarmEnabled} />
    </div>
  )
}
