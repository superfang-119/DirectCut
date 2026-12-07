import React, { useState } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { Project } from '../types/project'

interface ExportModalProps {
  project: Project
  projectName: string
  language: AppLanguage
  onClose: () => void
  onExportEnqueued?: (filename: string) => void
}

type ExportShape = 'original' | 'vertical' | 'square' | 'portrait'
type ExportFormatUI = 'mp4' | 'mov' | 'wav' | 'fcpxml' | 'srt' | 'vtt'
type ExportCodecUI = 'h264' | 'hevc' | 'hevc10' | 'prores422hq' | 'prores4444'
type ExportColorSpaceUI = 'sdr' | 'hlg' | 'pq'

const HEIGHT_VALUES = [0, 2160, 1080, 720] as const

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

export const ExportModal: React.FC<ExportModalProps> = ({
  project,
  projectName,
  language,
  onClose,
  onExportEnqueued
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

  const [format, setFormat] = useState<ExportFormatUI>('mp4')
  const [codec, setCodec] = useState<ExportCodecUI>('h264')
  const [colorSpace, setColorSpace] = useState<ExportColorSpaceUI>('sdr')
  const [shape, setShape] = useState<ExportShape>('original')
  const [heightIdx, setHeightIdx] = useState(0)
  const [reframeX, setReframeX] = useState(0.5)
  const [reframeY, setReframeY] = useState(0.5)
  const [upscaleFsr1, setUpscaleFsr1] = useState(true)
  const [loudnessIdx, setLoudnessIdx] = useState(1) // Default -14 LUFS
  const [rangeOnly, setRangeOnly] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const dialogRef = useDialogA11y(true, onClose, { busy: exporting })

  const heightPresets = [
    { label: ex.exportSource, h: HEIGHT_VALUES[0] },
    { label: '4K (2160p)', h: HEIGHT_VALUES[1] },
    { label: '1080p', h: HEIGHT_VALUES[2] },
    { label: '720p', h: HEIGHT_VALUES[3] }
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

  const handleFormatChange = (nextFmt: ExportFormatUI): void => {
    setFormat(nextFmt)
    if (nextFmt === 'mov' && codec !== 'prores422hq' && codec !== 'prores4444' && codec !== 'hevc10') {
      setCodec('prores422hq')
    } else if (nextFmt === 'mp4' && (codec === 'prores422hq' || codec === 'prores4444')) {
      setCodec('h264')
    }
  }

  const handleExport = async (): Promise<void> => {
    setExporting(true)
    const roomJson = JSON.stringify({ version: 1, project })
    const baseName = projectName.replace(/\.(room|cutplay)$/i, '') || 'OpenEditroom_Export'

    try {
      if (format === 'fcpxml') {
        setStatusMsg('Generating FCPXML 1.10 timeline (Final Cut Pro / DaVinci Resolve)...')
        const res = await window.openEditroom.exportFcpxml(roomJson, baseName, baseName)
        if (res.ok) {
          setStatusMsg(`Exported FCPXML 1.10 to ${res.outputPath}`)
        } else {
          setStatusMsg(res.error === 'Canceled' ? 'Export canceled' : `Export failed: ${res.error}`)
        }
        return
      }

      if (format === 'srt' || format === 'vtt') {
        setStatusMsg(`Generating ${format.toUpperCase()} subtitles (applying caption fixes)...`)
        const res = await window.openEditroom.exportCaptionsDialog(roomJson, format, baseName)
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
        colorSpace: supportsHdrColorSpace ? colorSpace : 'sdr',
        width: isVideoContainer ? dims.w : 0,
        height: isVideoContainer ? dims.h : 0,
        rangeOnly: hasRange && rangeOnly,
        suggestedName: baseName,
        targetLufs,
        reframeX,
        reframeY,
        upscaleFsr1
      }

      if (window.openEditroom.enqueueExport) {
        const queued = await window.openEditroom.enqueueExport(roomJson, exportOpts)
        if (queued.canceled) {
          setStatusMsg(ex.exportCancelled)
          return
        }
        if (queued.ok) {
          const fname = queued.job?.filename || queued.outputPath?.split(/[\\/]/).pop() || `${baseName}.${format}`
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
          : `Encoding ${dims.w}×${dims.h} (${codec.toUpperCase()}${supportsHdrColorSpace && colorSpace !== 'sdr' ? ` · ${colorSpace.toUpperCase()}` : ''}) via wgpu-native WGSL...`
      )
      const res = await window.openEditroom.exportProject(roomJson, exportOpts)
      if (res.ok) {
        const luPart =
          typeof res.measuredLufs === 'number'
            ? ` · ${res.measuredLufs.toFixed(1)} LUFS / ${(res.truePeakDbtp ?? -1).toFixed(2)} dBTP`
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

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={ex.exportTitle}
        className="modal-sheet export-modal"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{ex.exportTitle}</span>
          <button className="tool-btn" onClick={onClose} disabled={exporting} title={tr.close}>
            ✕
          </button>
        </div>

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

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12 }}>
              <input type="checkbox" checked={upscaleFsr1} onChange={(e) => setUpscaleFsr1(e.target.checked)} />
              <span>{ex.exportFsr1}</span>
            </label>
          </>
        )}

        {format !== 'fcpxml' && format !== 'srt' && format !== 'vtt' && (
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

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <button className="pill-btn" onClick={onClose} disabled={exporting}>
            {tr.close}
          </button>
          <button className="pill-btn prominent" onClick={handleExport} disabled={exporting}>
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
  )
}
