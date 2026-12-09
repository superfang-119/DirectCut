import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import { projectDuration, type Project } from '../types/project'
import { readBrandStorage, writeBrandStorage } from '../../../shared/brand'

interface ExportModalProps {
  project: Project
  projectName: string
  language: AppLanguage
  initialTimeSec?: number
  onClose: () => void
  onExportEnqueued?: (filename: string) => void
}

type ExportShape = 'original' | 'vertical' | 'square' | 'portrait'
type ExportFormatUI = 'mp4' | 'mov' | 'wav' | 'fcpxml' | 'srt' | 'vtt'
type ExportCodecUI = 'h264' | 'hevc' | 'hevc10' | 'prores422hq' | 'prores4444'
type ExportColorSpaceUI = 'sdr' | 'hlg' | 'pq'
type ExportQualityUI = 'high' | 'web'

const HEIGHT_VALUES = [0, 2160, 1440, 1080, 720] as const

function computeDimensions(project: Project, shape: ExportShape, heightPreset: number): { w: number; h: number } {
  const baseH = heightPreset > 0 ? heightPreset : project.height
  let w = project.width
  let h = baseH
  if (shape === 'original') {
    w = Math.round((h * project.width) / Math.max(1, project.height))
  } else if (shape === 'vertical') {
    w = baseH
    h = Math.round((w * 16) / 9)
  } else if (shape === 'square') {
    w = baseH
    h = baseH
  } else if (shape === 'portrait') {
    w = baseH
    h = Math.round((w * 5) / 4)
  }
  return { w: Math.max(2, Math.floor(w / 2) * 2), h: Math.max(2, Math.floor(h / 2) * 2) }
}

function estimateExportSizeLabel(
  format: ExportFormatUI,
  codec: ExportCodecUI,
  quality: ExportQualityUI,
  noAudio: boolean,
  w: number,
  h: number,
  fps: number,
  durationSec: number
): string {
  const dur = Math.max(0.1, durationSec)
  if (format === 'fcpxml' || format === 'srt' || format === 'vtt') return '< 0.1 MB'
  if (format === 'wav') {
    const bytes = dur * 48000 * 2 * 3 // 48kHz stereo 24-bit
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  const pixelRatio = (w * h) / (1920 * 1080)
  const fpsScale = Math.max(0.5, (fps || 30) / 30)
  let videoMbps = 12
  if (codec === 'prores422hq') videoMbps = 180 * pixelRatio * fpsScale
  else if (codec === 'prores4444') videoMbps = 280 * pixelRatio * fpsScale
  else if (codec === 'hevc' || codec === 'hevc10') {
    videoMbps = (quality === 'web' ? 5.5 : 14) * Math.pow(pixelRatio, 0.85) * Math.pow(fpsScale, 0.7)
  } else {
    videoMbps = (quality === 'web' ? 7.5 : 18) * Math.pow(pixelRatio, 0.85) * Math.pow(fpsScale, 0.7)
  }
  const audioMbps = noAudio ? 0 : 0.256
  const mb = ((videoMbps + audioMbps) * dur) / 8
  if (mb >= 1024) return `~${(mb / 1024).toFixed(2)} GB`
  return `~${Math.max(0.1, mb).toFixed(1)} MB`
}

export const ExportModal: React.FC<ExportModalProps> = ({
  project,
  projectName,
  language,
  initialTimeSec = 0,
  onClose,
  onExportEnqueued
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const totalDur = useMemo(() => projectDuration(project), [project])

  const [format, setFormat] = useState<ExportFormatUI>('mp4')
  const [codec, setCodec] = useState<ExportCodecUI>('h264')
  const [quality, setQuality] = useState<ExportQualityUI>('high')
  const [noAudio, setNoAudio] = useState(false)
  const [colorSpace, setColorSpace] = useState<ExportColorSpaceUI>('sdr')
  const [shape, setShape] = useState<ExportShape>('original')
  const [heightIdx, setHeightIdx] = useState(0)
  const [reframeX, setReframeX] = useState(0.5)
  const [reframeY, setReframeY] = useState(0.5)
  const [upscaleFsr1, setUpscaleFsr1] = useState(true)
  const [loudnessIdx, setLoudnessIdx] = useState(1) // Default -14 LUFS
  const [ffmpegLimiter, setFfmpegLimiter] = useState(true)
  const [subtitleEngine, setSubtitleEngine] = useState<'native' | 'ffmpeg_ass'>(() =>
    project.subtitleRenderEngine === 'ffmpeg_ass' ? 'ffmpeg_ass' : 'native'
  )
  const [rangeOnly, setRangeOnly] = useState(false)
  const [previewTime, setPreviewTime] = useState(() => Math.max(0, Math.min(totalDur, initialTimeSec)))
  const [previewPlaying, setPreviewPlaying] = useState(false)
  const [exportFilename, setExportFilename] = useState(() =>
    (projectName.replace(/\.(room|dcut|cutplay)$/i, '').trim() || 'DirectCut_Export').replace(/[<>:"/\\|?*]+/g, '_')
  )
  const [exportDir, setExportDir] = useState<string>(() => {
    return readBrandStorage('directcut.lastExportDir', 'openeditroom.lastExportDir') || ''
  })
  const [targetExists, setTargetExists] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [lastExportedPath, setLastExportedPath] = useState<string>('')
  const [qaBusy, setQaBusy] = useState(false)
  const [qaReport, setQaReport] = useState<{
    score: number
    passed: boolean
    issues: Array<{ severity?: string; code?: string; message?: string; time?: number }>
    metrics?: Record<string, unknown>
    contactSheetDataUrl?: string
  } | null>(null)
  const dialogRef = useDialogA11y(true, onClose, { busy: exporting || qaBusy })

  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const previewBoxRef = useRef<HTMLDivElement>(null)

  const heightPresets = [
    { label: ex.exportSource, h: HEIGHT_VALUES[0] },
    { label: '4K (2160p)', h: HEIGHT_VALUES[1] },
    { label: '1440p', h: HEIGHT_VALUES[2] },
    { label: '1080p', h: HEIGHT_VALUES[3] },
    { label: '720p', h: HEIGHT_VALUES[4] }
  ]

  const loudnessPresets = [
    { label: ex.exportLoudOff, lufs: null as number | null },
    { label: ex.exportLoudYt, lufs: -14 },
    { label: ex.exportLoudPodcast, lufs: -16 },
    { label: ex.exportLoudBroadcast, lufs: -23 }
  ]

  const hasRange = project.inPoint !== undefined || project.outPoint !== undefined
  const dims = computeDimensions(project, shape, heightPresets[heightIdx].h)
  const isReframed = shape !== 'original'
  const isVideoContainer = format === 'mp4' || format === 'mov'
  const supportsHdrColorSpace = format === 'mov' || codec === 'hevc10' || codec === 'hevc'
  const effectiveDuration =
    hasRange && rangeOnly
      ? Math.max(0.1, (project.outPoint ?? totalDur) - (project.inPoint ?? 0))
      : totalDur

  // Load persisted default export folder on open
  useEffect(() => {
    let alive = true
    void window.directCut?.getDefaultExportDir?.().then((dir) => {
      if (!alive || !dir) return
      setExportDir((cur) => {
        if (cur) return cur
        writeBrandStorage('directcut.lastExportDir', dir)
        return dir
      })
    })
    return () => {
      alive = false
    }
  }, [])

  const fullOutputPath = useMemo(() => {
    if (!exportDir.trim()) return ''
    const cleanName = (exportFilename.trim() || 'DirectCut_Export').replace(/[<>:"/\\|?*]+/g, '_')
    const ext = format
    const withExt = cleanName.toLowerCase().endsWith(`.${ext}`) ? cleanName : `${cleanName}.${ext}`
    const sep = exportDir.includes('\\') ? '\\' : '/'
    return exportDir.endsWith(sep) ? `${exportDir}${withExt}` : `${exportDir}${sep}${withExt}`
  }, [exportDir, exportFilename, format])

  // Real-time overwrite warning check when fullOutputPath changes
  useEffect(() => {
    if (!fullOutputPath || !window.directCut?.fileExists) {
      setTargetExists(false)
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      void window.directCut?.fileExists?.(fullOutputPath).then((exists) => {
        if (alive) setTargetExists(Boolean(exists))
      })
    }, 140)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [fullOutputPath])

  // Independent inline preview player loop inside ExportModal
  useEffect(() => {
    if (!previewPlaying || !isVideoContainer) return
    let alive = true
    let lastTs = performance.now()
    const startBound = hasRange && rangeOnly ? (project.inPoint ?? 0) : 0
    const endBound = hasRange && rangeOnly ? (project.outPoint ?? totalDur) : Math.max(0.1, totalDur)
    const timer = window.setInterval(() => {
      if (!alive) return
      const now = performance.now()
      const dt = Math.min(0.12, (now - lastTs) / 1000)
      lastTs = now
      setPreviewTime((cur) => {
        const next = cur + dt
        return next >= endBound ? startBound : next
      })
    }, 42)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [previewPlaying, isVideoContainer, hasRange, rangeOnly, project.inPoint, project.outPoint, totalDur])

  const estSize = useMemo(
    () => estimateExportSizeLabel(format, codec, quality, noAudio, dims.w, dims.h, project.fps, effectiveDuration),
    [format, codec, quality, noAudio, dims.w, dims.h, project.fps, effectiveDuration]
  )

  // Compute source preview canvas size fitting inside a 320x168 container
  const previewDims = useMemo(() => {
    const sw = Math.max(1, project.width || 1920)
    const sh = Math.max(1, project.height || 1080)
    const scale = Math.min(340 / sw, 168 / sh)
    const w = Math.max(64, Math.floor((sw * scale) / 2) * 2)
    const h = Math.max(64, Math.floor((sh * scale) / 2) * 2)
    return { w, h }
  }, [project.width, project.height])

  const renderInFlightRef = useRef(false)
  const pendingPreviewTimeRef = useRef<number | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Render live preview frame via native WGSL engine with latest-frame-wins serialization (prevents IPC/GPU queue pileup)
  useEffect(() => {
    if (!isVideoContainer) return
    const pump = async (t: number): Promise<void> => {
      if (renderInFlightRef.current) {
        pendingPreviewTimeRef.current = t
        return
      }
      renderInFlightRef.current = true
      try {
        const api = window.directCut
        const canvas = previewCanvasRef.current
        if (!api || !canvas) return
        const frame = await api.renderFrame(t, previewDims.w, previewDims.h)
        if (!mountedRef.current || !frame || !frame.rgba || frame.rgba.byteLength < frame.width * frame.height * 4) return
        const ctx = canvas.getContext('2d')
        if (!ctx) return
        if (canvas.width !== frame.width || canvas.height !== frame.height) {
          canvas.width = frame.width
          canvas.height = frame.height
        }
        const img = new ImageData(
          new Uint8ClampedArray(frame.rgba.buffer as ArrayBuffer, frame.rgba.byteOffset, frame.rgba.byteLength),
          frame.width,
          frame.height
        )
        ctx.putImageData(img, 0, 0)
      } finally {
        renderInFlightRef.current = false
        if (mountedRef.current && pendingPreviewTimeRef.current !== null) {
          const nextT = pendingPreviewTimeRef.current
          pendingPreviewTimeRef.current = null
          void pump(nextT)
        }
      }
    }
    void pump(previewTime)
  }, [isVideoContainer, previewTime, previewDims.w, previewDims.h])

  // Compute interactive WYSIWYG reframe box geometry inside previewDims
  const reframeBox = useMemo(() => {
    const srcAspect = (project.width || 1920) / Math.max(1, project.height || 1080)
    const dstAspect = dims.w / Math.max(1, dims.h)
    let boxW = previewDims.w
    let boxH = previewDims.h
    if (dstAspect < srcAspect) {
      boxH = previewDims.h
      boxW = Math.max(16, Math.round(boxH * dstAspect))
    } else {
      boxW = previewDims.w
      boxH = Math.max(16, Math.round(boxW / dstAspect))
    }
    const maxOffsetX = Math.max(0, previewDims.w - boxW)
    const maxOffsetY = Math.max(0, previewDims.h - boxH)
    return {
      w: boxW,
      h: boxH,
      left: Math.round(reframeX * maxOffsetX),
      top: Math.round(reframeY * maxOffsetY),
      maxOffsetX,
      maxOffsetY
    }
  }, [project.width, project.height, dims.w, dims.h, previewDims.w, previewDims.h, reframeX, reframeY])

  const startDragReframe = (e: React.MouseEvent): void => {
    e.preventDefault()
    const startX = e.clientX
    const startY = e.clientY
    const origRx = reframeX
    const origRy = reframeY
    const onMove = (ev: MouseEvent): void => {
      if (reframeBox.maxOffsetX > 0) {
        const nextRx = Math.max(0, Math.min(1, origRx + (ev.clientX - startX) / reframeBox.maxOffsetX))
        setReframeX(Math.round(nextRx * 100) / 100)
      }
      if (reframeBox.maxOffsetY > 0) {
        const nextRy = Math.max(0, Math.min(1, origRy + (ev.clientY - startY) / reframeBox.maxOffsetY))
        setReframeY(Math.round(nextRy * 100) / 100)
      }
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const handleFormatChange = (nextFmt: ExportFormatUI): void => {
    setFormat(nextFmt)
    if (nextFmt === 'mov' && codec !== 'prores422hq' && codec !== 'prores4444' && codec !== 'hevc10') {
      setCodec('prores422hq')
    } else if (nextFmt === 'mp4' && (codec === 'prores422hq' || codec === 'prores4444')) {
      setCodec('h264')
    }
  }

  const handlePickExportDir = async (): Promise<void> => {
    const picked = await window.directCut?.pickExportDir?.(exportDir || undefined)
    if (!picked) return
    setExportDir(picked)
    writeBrandStorage('directcut.lastExportDir', picked)
  }

  const handleExport = async (): Promise<void> => {
    setPreviewPlaying(false)
    setExporting(true)
    const roomJson = JSON.stringify({ version: 1, project })
    const baseName =
      (exportFilename.trim() || projectName.replace(/\.(room|dcut|cutplay)$/i, '') || 'DirectCut_Export').replace(
        /[<>:"/\\|?*]+/g,
        '_'
      )

    try {
      if (format === 'fcpxml') {
        setStatusMsg('Generating FCPXML 1.10 timeline (Final Cut Pro / DaVinci Resolve)...')
        const res = await window.directCut.exportFcpxml(roomJson, baseName, baseName)
        if (res.ok) {
          setStatusMsg(`Exported FCPXML 1.10 to ${res.outputPath}`)
        } else {
          setStatusMsg(res.error === 'Canceled' ? 'Export canceled' : `Export failed: ${res.error}`)
        }
        return
      }

      if (format === 'srt' || format === 'vtt') {
        setStatusMsg(`Generating ${format.toUpperCase()} subtitles (applying caption fixes)...`)
        const res = await window.directCut.exportCaptionsDialog(roomJson, format, baseName)
        if (res.ok) {
          setStatusMsg(`Exported ${res.cueCount ?? 0} ${format.toUpperCase()} cues to ${res.outputPath}`)
        } else {
          setStatusMsg(res.error === 'Canceled' ? 'Export canceled' : `Export failed: ${res.error}`)
        }
        return
      }

      const targetLufs = loudnessPresets[loudnessIdx].lufs
      const exportOpts = {
        format,
        codec,
        quality,
        noAudio: isVideoContainer ? noAudio : false,
        colorSpace: supportsHdrColorSpace ? colorSpace : 'sdr',
        width: isVideoContainer ? dims.w : 0,
        height: isVideoContainer ? dims.h : 0,
        rangeOnly: hasRange && rangeOnly,
        suggestedName: baseName,
        targetLufs,
        reframeX,
        reframeY,
        upscaleFsr1,
        masteringEngine: (ffmpegLimiter ? 'ffmpeg_avfilter' : 'native') as 'ffmpeg_avfilter' | 'native',
        subtitleEngine,
        ...(fullOutputPath ? { outputPath: fullOutputPath } : {})
      }

      if (window.directCut.enqueueExport) {
        const queued = await window.directCut.enqueueExport(roomJson, exportOpts)
        if (queued.canceled) {
          setStatusMsg(ex.exportCancelled)
          return
        }
        if (queued.ok) {
          const fname = queued.job?.filename || queued.outputPath?.split(/[\\/]/).pop() || `${baseName}.${format}`
          if (queued.outputPath) setLastExportedPath(queued.outputPath)
          onExportEnqueued?.(fname)
          onClose()
          return
        }
        setStatusMsg(`${ex.exportFailed}: ${queued.error || ''}`)
        return
      }

      setStatusMsg(
        format === 'wav'
          ? 'Mastering 48kHz 24-bit WAV via ITU-R BS.1770-4 + 4× True-Peak Limiter...'
          : `Encoding ${dims.w}×${dims.h} (${codec.toUpperCase()}) via wgpu-native WGSL...`
      )
      const res = await window.directCut.exportProject(roomJson, exportOpts)
      if (res.ok) {
        if (fullOutputPath) setLastExportedPath(fullOutputPath)
        const lufsVal = typeof res.measuredLufs === 'number' ? res.measuredLufs : undefined
        const peakVal = typeof res.truePeakDbtp === 'number' ? res.truePeakDbtp : undefined
        const luPart =
          lufsVal !== undefined || peakVal !== undefined
            ? ` · ${lufsVal !== undefined ? `${lufsVal.toFixed(1)} LUFS` : ''}${lufsVal !== undefined && peakVal !== undefined ? ' / ' : ''}${peakVal !== undefined ? `${peakVal.toFixed(2)} dBTP` : ''}`
            : ''
        setStatusMsg(`Exported (${res.encoder} · ${res.framesWritten} frames · ${res.durationSec.toFixed(2)}s${luPart})`)
      } else {
        setStatusMsg(res.error === 'Canceled' ? 'Export canceled' : `Export failed: ${res.error}`)
      }
    } catch (err) {
      setStatusMsg(`Export error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExporting(false)
    }
  }

  const runExportQa = async (): Promise<void> => {
    const qaTarget = lastExportedPath || (targetExists ? fullOutputPath : '')
    if (!qaTarget || !window.directCut?.callMcpTool) return
    setQaBusy(true)
    setQaReport(null)
    try {
      const cutTimes = Array.from(
        new Set(
          project.clips
            .filter((c) => c.start > 0.05)
            .map((c) => Number(c.start.toFixed(2)))
        )
      ).slice(0, 6)
      const res = await window.directCut.callMcpTool('verify_export_qa', {
        path: qaTarget,
        expected_width: isVideoContainer ? dims.w : undefined,
        expected_height: isVideoContainer ? dims.h : undefined,
        expected_fps: project.fps || 30,
        target_lufs: loudnessPresets[loudnessIdx]?.lufs ?? undefined,
        cut_times: cutTimes.length > 0 ? cutTimes : undefined,
        include_cut_contact_sheet: isVideoContainer && cutTimes.length > 0
      })
      if (!res.ok) {
        setStatusMsg(res.error || res.text || (language === 'zh-CN' ? 'QA 体检失败' : 'Export QA failed'))
        return
      }
      const d = (res.data || {}) as Record<string, unknown>
      const rawIssues = Array.isArray(d.issues) ? (d.issues as Array<Record<string, unknown>>) : []
      const img = res.images?.[0]
      setQaReport({
        score: typeof d.score === 'number' ? d.score : d.passed ? 100 : 70,
        passed: d.passed !== false,
        issues: rawIssues.map((it) => ({
          severity: typeof it.severity === 'string' ? it.severity : 'warn',
          code: typeof it.code === 'string' ? it.code : undefined,
          message: typeof it.message === 'string' ? it.message : JSON.stringify(it),
          time: typeof it.time === 'number' ? it.time : undefined
        })),
        metrics: d.metrics && typeof d.metrics === 'object' ? (d.metrics as Record<string, unknown>) : undefined,
        contactSheetDataUrl: img ? `data:${img.mimeType};base64,${img.dataBase64}` : undefined
      })
    } catch (err) {
      setStatusMsg(`QA error: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setQaBusy(false)
    }
  }

  const transitionCount = project.clips.filter((c) => Boolean(c.transitionIn)).length

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting && !qaBusy) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={ex.exportTitle}
        data-testid="export-modal"
        className="modal-sheet export-modal"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>{ex.exportTitle}</span>
            <span className="export-est-badge mono">
              {wb.exportEstSize}: {estSize}
            </span>
          </div>
          <button className="tool-btn" onClick={onClose} disabled={exporting} title={tr.close}>
            ✕
          </button>
        </div>

        {/* Live Frame Preview + Draggable WYSIWYG Reframe Box */}
        {isVideoContainer && (
          <div className="export-preview-stage">
            <div
              ref={previewBoxRef}
              className="export-preview-frame-box"
              style={{ width: previewDims.w, height: previewDims.h }}
            >
              <canvas
                ref={previewCanvasRef}
                width={previewDims.w}
                height={previewDims.h}
                style={{ width: previewDims.w, height: previewDims.h, display: 'block' }}
              />
              {isReframed && (
                <>
                  {/* Darkened outside scrims */}
                  <div className="export-reframe-scrim" style={{ left: 0, top: 0, width: reframeBox.left, height: previewDims.h }} />
                  <div
                    className="export-reframe-scrim"
                    style={{
                      left: reframeBox.left + reframeBox.w,
                      top: 0,
                      width: Math.max(0, previewDims.w - reframeBox.left - reframeBox.w),
                      height: previewDims.h
                    }}
                  />
                  <div
                    className="export-reframe-scrim"
                    style={{ left: reframeBox.left, top: 0, width: reframeBox.w, height: reframeBox.top }}
                  />
                  <div
                    className="export-reframe-scrim"
                    style={{
                      left: reframeBox.left,
                      top: reframeBox.top + reframeBox.h,
                      width: reframeBox.w,
                      height: Math.max(0, previewDims.h - reframeBox.top - reframeBox.h)
                    }}
                  />
                  {/* Draggable Reframe Window */}
                  <div
                    className="export-reframe-box"
                    style={{
                      left: reframeBox.left,
                      top: reframeBox.top,
                      width: reframeBox.w,
                      height: reframeBox.h
                    }}
                    onMouseDown={startDragReframe}
                    title={wb.exportDragReframeHint}
                  >
                    <span className="export-reframe-tag mono">{dims.w}×{dims.h}</span>
                  </div>
                </>
              )}
            </div>
            <div className="export-preview-scrub">
              <button
                type="button"
                className={`tool-btn mono ${previewPlaying ? 'active' : ''}`}
                style={{ height: 22, padding: '0 8px', flexShrink: 0 }}
                onClick={() => setPreviewPlaying((v) => !v)}
                title={previewPlaying ? (language === 'zh-CN' ? '暂停预览' : 'Pause preview') : (language === 'zh-CN' ? '播放预览' : 'Play preview')}
              >
                {previewPlaying ? '⏸' : '▶'}
              </button>
              <span className="mono" style={{ fontSize: 10, color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                {isReframed ? wb.exportDragReframeHint : wb.exportPreviewHint}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, totalDur)}
                step={0.04}
                value={previewTime}
                onChange={(e) => {
                  setPreviewPlaying(false)
                  setPreviewTime(Number(e.target.value))
                }}
                style={{ flex: 1 }}
              />
              <span className="mono" style={{ fontSize: 10, color: 'var(--text-dim)', minWidth: 68, textAlign: 'right' }}>
                {previewTime.toFixed(1)}s / {totalDur.toFixed(1)}s
              </span>
            </div>
          </div>
        )}

        {/* Inline Filename + Remembered Export Directory + Overwrite Warning */}
        {format !== 'fcpxml' && format !== 'srt' && format !== 'vtt' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="param-row" style={{ gridTemplateColumns: '108px 1fr auto' }}>
              <span style={{ color: 'var(--text-dim)' }}>{language === 'zh-CN' ? '文件名' : 'Filename'}</span>
              <input
                type="text"
                className="inspector-input mono"
                value={exportFilename}
                onChange={(e) => setExportFilename(e.target.value)}
                placeholder="DirectCut_Export"
              />
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>.{format}</span>
            </div>
            <div className="param-row" style={{ gridTemplateColumns: '108px 1fr auto' }}>
              <span style={{ color: 'var(--text-dim)' }}>{language === 'zh-CN' ? '保存位置' : 'Location'}</span>
              <span
                className="mono"
                title={exportDir || (language === 'zh-CN' ? '导出时选择目录' : 'Choose folder on export')}
                style={{
                  fontSize: 11,
                  color: exportDir ? 'var(--text)' : 'var(--text-faint)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  padding: '4px 6px',
                  borderRadius: 5,
                  background: 'var(--field)',
                  border: '1px solid var(--stroke)'
                }}
              >
                {exportDir || (language === 'zh-CN' ? '导出时询问路径…' : 'Ask on export…')}
              </span>
              <button type="button" className="tool-btn" onClick={() => void handlePickExportDir()}>
                {language === 'zh-CN' ? '更改…' : 'Browse…'}
              </button>
            </div>
            {targetExists && (
              <div
                style={{
                  fontSize: 11,
                  padding: '5px 8px',
                  borderRadius: 5,
                  background: 'rgba(245, 166, 35, 0.14)',
                  border: '1px solid rgba(245, 166, 35, 0.55)',
                  color: '#f5c542'
                }}
              >
                {language === 'zh-CN'
                  ? '⚠ 目标目录中已存在同名文件，开始导出将直接覆写原文件。'
                  : '⚠ A file with this name already exists at the destination and will be overwritten.'}
              </div>
            )}
          </div>
        )}

        {/* FCPXML 1.10 Summary Card */}
        {format === 'fcpxml' && (
          <div className="export-fcpxml-card mono">
            <div style={{ fontWeight: 600, marginBottom: 4, color: 'var(--text)' }}>{wb.exportFcpxmlSummary}</div>
            <div>
              {project.width}×{project.height} · {project.fps} fps · {totalDur.toFixed(2)}s
            </div>
            <div>
              V: {project.videoTracks.length} · A: {project.audioTracks.length} · Clips: {project.clips.length} · Transitions: {transitionCount} · Markers: {project.markers?.length ?? 0}
            </div>
          </div>
        )}

        <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
          <span style={{ color: 'var(--text-dim)' }}>{ex.exportFormat}</span>
          <select
            className="search-box"
            style={{ margin: 0 }}
            value={format}
            onChange={(e) => handleFormatChange(e.target.value as ExportFormatUI)}
          >
            <option value="mp4">{ex.exportFmtMp4}</option>
            <option value="mov">{ex.exportFmtMov}</option>
            <option value="wav">{ex.exportFmtWav}</option>
            <option value="fcpxml">{ex.exportFmtFcpxml}</option>
            <option value="srt">{ex.exportFmtSrt}</option>
            <option value="vtt">{ex.exportFmtVtt}</option>
          </select>
        </div>

        {isVideoContainer && (
          <>
            <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{ex.exportShape}</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={shape}
                onChange={(e) => setShape(e.target.value as ExportShape)}
              >
                <option value="original">{ex.exportShapeOriginal} ({project.width}×{project.height})</option>
                <option value="vertical">{ex.exportShapeVertical}</option>
                <option value="square">{ex.exportShapeSquare}</option>
                <option value="portrait">{ex.exportShapePortrait}</option>
              </select>
            </div>

            <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{ex.exportResolution}</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={heightIdx}
                onChange={(e) => setHeightIdx(Number(e.target.value))}
              >
                {heightPresets.map((p, i) => {
                  const d = computeDimensions(project, shape, p.h)
                  return (
                    <option key={p.label} value={i}>
                      {p.label} ({d.w}×{d.h})
                    </option>
                  )
                })}
              </select>
            </div>

            <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{ex.exportCodec}</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={codec}
                onChange={(e) => setCodec(e.target.value as ExportCodecUI)}
              >
                {format === 'mov' ? (
                  <>
                    <option value="prores422hq">{ex.exportCodecProRes422HQ}</option>
                    <option value="prores4444">{ex.exportCodecProRes4444}</option>
                    <option value="hevc10">{ex.exportCodecHevc10}</option>
                  </>
                ) : (
                  <>
                    <option value="h264">{ex.exportCodecH264}</option>
                    <option value="hevc">{ex.exportCodecHevc}</option>
                    <option value="hevc10">{ex.exportCodecHevc10}</option>
                  </>
                )}
              </select>
            </div>

            <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{wb.exportQuality}</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={quality}
                onChange={(e) => setQuality(e.target.value as ExportQualityUI)}
              >
                <option value="high">{wb.exportQualityHigh}</option>
                <option value="web">{wb.exportQualityWeb}</option>
              </select>
            </div>

            {supportsHdrColorSpace && (
              <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
                <span style={{ color: 'var(--text-dim)' }}>{ex.exportColorSpace}</span>
                <select
                  className="search-box"
                  style={{ margin: 0 }}
                  value={colorSpace}
                  onChange={(e) => setColorSpace(e.target.value as ExportColorSpaceUI)}
                >
                  <option value="sdr">{ex.exportCsSdr}</option>
                  <option value="hlg">{ex.exportCsHlg}</option>
                  <option value="pq">{ex.exportCsPq}</option>
                </select>
              </div>
            )}

            {isReframed && (
              <>
                <div className="param-row" style={{ gridTemplateColumns: '108px 1fr 44px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>{ex.exportReframeX}</span>
                  <input type="range" min={0} max={1} step={0.01} value={reframeX} onChange={(e) => setReframeX(Number(e.target.value))} />
                  <span className="param-val mono">{Math.round(reframeX * 100)}%</span>
                </div>
                <div className="param-row" style={{ gridTemplateColumns: '108px 1fr 44px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>{ex.exportReframeY}</span>
                  <input type="range" min={0} max={1} step={0.01} value={reframeY} onChange={(e) => setReframeY(Number(e.target.value))} />
                  <span className="param-val mono">{Math.round(reframeY * 100)}%</span>
                </div>
              </>
            )}

            <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{language === 'zh-CN' ? '字幕引擎' : 'Subtitle Engine'}</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={subtitleEngine}
                onChange={(e) => setSubtitleEngine(e.target.value as 'native' | 'ffmpeg_ass')}
              >
                <option value="native">{language === 'zh-CN' ? '原生 GPU Canvas 字幕' : 'Native GPU Canvas'}</option>
                <option value="ffmpeg_ass">{language === 'zh-CN' ? 'FFmpeg libass 映画烧录' : 'FFmpeg libass Burn-in'}</option>
              </select>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12 }}>
                <input type="checkbox" checked={upscaleFsr1} onChange={(e) => setUpscaleFsr1(e.target.checked)} />
                <span>{ex.exportFsr1}</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12 }}>
                <input type="checkbox" checked={ffmpegLimiter} onChange={(e) => setFfmpegLimiter(e.target.checked)} />
                <span>{language === 'zh-CN' ? 'FFmpeg 真峰值限幅 (alimiter)' : 'FFmpeg True-Peak Limiter'}</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12 }}>
                <input type="checkbox" checked={noAudio} onChange={(e) => setNoAudio(e.target.checked)} />
                <span>{wb.exportNoAudio}</span>
              </label>
            </div>
          </>
        )}

        {format !== 'fcpxml' && format !== 'srt' && format !== 'vtt' && !noAudio && (
          <div className="param-row" style={{ gridTemplateColumns: '108px 1fr' }}>
            <span style={{ color: 'var(--text-dim)' }}>{ex.exportLoudness}</span>
            <select
              className="search-box"
              style={{ margin: 0 }}
              value={loudnessIdx}
              onChange={(e) => setLoudnessIdx(Number(e.target.value))}
            >
              {loudnessPresets.map((p, i) => (
                <option key={p.label} value={i}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {format !== 'fcpxml' && format !== 'srt' && format !== 'vtt' && hasRange && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12 }}>
            <input type="checkbox" checked={rangeOnly} onChange={(e) => setRangeOnly(e.target.checked)} />
            <span>{ex.exportRangeOnly}</span>
          </label>
        )}

        {statusMsg && (
          <div
            className="mono"
            style={{
              fontSize: 11,
              padding: '8px 10px',
              borderRadius: 6,
              background: 'var(--field)',
              border: '1px solid var(--stroke)',
              color: 'var(--text-dim)',
              wordBreak: 'break-all'
            }}
          >
            {statusMsg}
          </div>
        )}

        {qaReport && (
          <div className={`export-qa-card mono ${qaReport.passed ? 'pass' : 'warn'}`} data-testid="export-qa-report">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong>
                {language === 'zh-CN' ? '成片 QA 体检' : 'Export QA Report'}: {qaReport.score}/100
              </strong>
              <span className={`version-kind-badge ${qaReport.passed ? 'auto' : 'manual'}`}>
                {qaReport.passed ? 'PASS' : 'CHECK'}
              </span>
            </div>
            {qaReport.issues.length === 0 ? (
              <div style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                {language === 'zh-CN'
                  ? '零黑帧 / 零静帧 / 零削波 / 参数与响度全部达标。'
                  : 'Zero black/freeze frames, zero clipping, specs & loudness passed.'}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11 }}>
                {qaReport.issues.slice(0, 6).map((iss, idx) => (
                  <div key={idx} style={{ color: iss.severity === 'error' ? '#ff6b5b' : '#f59e0b' }}>
                    [{iss.code || iss.severity}] {iss.message}
                    {typeof iss.time === 'number' ? ` @ ${iss.time.toFixed(2)}s` : ''}
                  </div>
                ))}
              </div>
            )}
            {qaReport.contactSheetDataUrl && (
              <img
                src={qaReport.contactSheetDataUrl}
                alt="Export QA Cut Contact Sheet"
                style={{ width: '100%', borderRadius: 4, marginTop: 6, border: '1px solid var(--stroke)' }}
              />
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <div>
            {(lastExportedPath || targetExists) && isVideoContainer && (
              <button
                type="button"
                className="tool-btn mono"
                data-testid="export-run-qa"
                disabled={exporting || qaBusy}
                onClick={() => void runExportQa()}
                title={language === 'zh-CN' ? '扫描黑帧/静帧/静音/削波与参数偏差' : 'Run FFmpeg + BS.1770-4 export QA scan'}
              >
                {qaBusy
                  ? language === 'zh-CN'
                    ? 'QA 体检中…'
                    : 'Running QA…'
                  : language === 'zh-CN'
                    ? '✓ 成片 QA 体检'
                    : '✓ Verify Export QA'}
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="pill-btn" onClick={onClose} disabled={exporting || qaBusy}>
              {tr.close}
            </button>
            <button className="pill-btn prominent" onClick={handleExport} disabled={exporting || qaBusy}>
              {exporting
                ? ex.exporting
                : format === 'fcpxml'
                  ? 'FCPXML…'
                  : format === 'srt'
                    ? 'SRT…'
                    : format === 'vtt'
                      ? 'VTT…'
                      : ex.exportAction}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
