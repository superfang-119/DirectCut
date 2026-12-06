import React, { useState } from 'react'
import type { Project } from '../types/project'

interface ExportModalProps {
  project: Project
  projectName: string
  onClose: () => void
}

type ExportShape = 'original' | 'vertical' | 'square' | 'portrait'

const HEIGHT_PRESETS = [
  { label: 'Source', h: 0 },
  { label: '4K (2160p)', h: 2160 },
  { label: '1080p', h: 1080 },
  { label: '720p', h: 720 }
]

const LOUDNESS_PRESETS = [
  { label: 'Off (Original mix)', lufs: null as number | null },
  { label: 'YouTube / Bilibili (-14 LUFS · -1 dBTP)', lufs: -14 },
  { label: 'Apple Podcasts (-16 LUFS · -1 dBTP)', lufs: -16 },
  { label: 'Broadcast EBU R128 (-23 LUFS · -1 dBTP)', lufs: -23 }
]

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

export const ExportModal: React.FC<ExportModalProps> = ({ project, projectName, onClose }) => {
  const [format, setFormat] = useState<'mp4' | 'wav' | 'fcpxml' | 'srt' | 'vtt'>('mp4')
  const [codec, setCodec] = useState<'h264' | 'hevc'>('h264')
  const [shape, setShape] = useState<ExportShape>('original')
  const [heightIdx, setHeightIdx] = useState(0)
  const [reframeX, setReframeX] = useState(0.5)
  const [reframeY, setReframeY] = useState(0.5)
  const [upscaleFsr1, setUpscaleFsr1] = useState(true)
  const [loudnessIdx, setLoudnessIdx] = useState(1) // Default YouTube -14 LUFS
  const [rangeOnly, setRangeOnly] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const hasRange = project.inPoint !== undefined || project.outPoint !== undefined
  const dims = computeDimensions(project, shape, HEIGHT_PRESETS[heightIdx].h)
  const isReframed = shape !== 'original'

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

      const targetLufs = LOUDNESS_PRESETS[loudnessIdx].lufs
      setStatusMsg(
        format === 'wav'
          ? 'Mastering 48kHz 24-bit WAV via ITU-R BS.1770-4 + 4× True-Peak Limiter...'
          : `Encoding ${dims.w}×${dims.h} via wgpu-native WGSL${upscaleFsr1 ? ' + FSR 1.0' : ''} + FFmpeg...`
      )
      const res = await window.openEditroom.exportProject(roomJson, {
        format,
        codec,
        width: format === 'mp4' ? dims.w : 0,
        height: format === 'mp4' ? dims.h : 0,
        rangeOnly: hasRange && rangeOnly,
        suggestedName: baseName,
        targetLufs,
        reframeX,
        reframeY,
        upscaleFsr1
      })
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
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.68)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose()
      }}
    >
      <div
        style={{
          width: 470,
          background: 'var(--sheet)',
          border: '1px solid var(--stroke)',
          borderRadius: 12,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxShadow: '0 24px 64px rgba(0,0,0,0.6)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>Export &amp; Mastering</span>
          <button className="tool-btn" onClick={onClose} disabled={exporting}>
            ✕
          </button>
        </div>

        <div className="param-row" style={{ gridTemplateColumns: '104px 1fr' }}>
          <span style={{ color: 'var(--text-dim)' }}>Format</span>
          <select
            className="search-box"
            style={{ margin: 0 }}
            value={format}
            onChange={(e) => setFormat(e.target.value as 'mp4' | 'wav' | 'fcpxml' | 'srt' | 'vtt')}
          >
            <option value="mp4">MP4 Video (NVENC / QSV / AMF + AAC)</option>
            <option value="wav">WAV Audio (48kHz 24-bit Stereo PCM)</option>
            <option value="fcpxml">FCPXML 1.10 (Final Cut Pro / DaVinci Resolve)</option>
            <option value="srt">SRT Subtitles (.srt)</option>
            <option value="vtt">WebVTT Subtitles (.vtt)</option>
          </select>
        </div>

        {format === 'mp4' && (
          <>
            <div className="param-row" style={{ gridTemplateColumns: '104px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>Shape</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={shape}
                onChange={(e) => setShape(e.target.value as ExportShape)}
              >
                <option value="original">Original ({project.width}×{project.height})</option>
                <option value="vertical">Vertical 9:16 (Shorts / Reels / Douyin)</option>
                <option value="square">Square 1:1</option>
                <option value="portrait">Portrait 4:5 (X / Instagram)</option>
              </select>
            </div>

            <div className="param-row" style={{ gridTemplateColumns: '104px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>Resolution</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={heightIdx}
                onChange={(e) => setHeightIdx(Number(e.target.value))}
              >
                {HEIGHT_PRESETS.map((p, i) => {
                  const d = computeDimensions(project, shape, p.h)
                  return (
                    <option key={p.label} value={i}>
                      {p.label} ({d.w}×{d.h})
                    </option>
                  )
                })}
              </select>
            </div>

            <div className="param-row" style={{ gridTemplateColumns: '104px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>Codec</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={codec}
                onChange={(e) => setCodec(e.target.value as 'h264' | 'hevc')}
              >
                <option value="h264">H.264 (Maximum compatibility)</option>
                <option value="hevc">HEVC / H.265 (Smaller file size)</option>
              </select>
            </div>

            {isReframed && (
              <>
                <div className="param-row" style={{ gridTemplateColumns: '104px 1fr 44px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>Reframe X</span>
                  <input type="range" min={0} max={1} step={0.01} value={reframeX} onChange={(e) => setReframeX(Number(e.target.value))} />
                  <span className="param-val mono">{Math.round(reframeX * 100)}%</span>
                </div>
                <div className="param-row" style={{ gridTemplateColumns: '104px 1fr 44px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>Reframe Y</span>
                  <input type="range" min={0} max={1} step={0.01} value={reframeY} onChange={(e) => setReframeY(Number(e.target.value))} />
                  <span className="param-val mono">{Math.round(reframeY * 100)}%</span>
                </div>
              </>
            )}

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-dim)', cursor: 'pointer', fontSize: 12 }}>
              <input type="checkbox" checked={upscaleFsr1} onChange={(e) => setUpscaleFsr1(e.target.checked)} />
              <span>AMD FidelityFX FSR 1.0 GPU upscale (EASU + RCAS) when enlarging</span>
            </label>
          </>
        )}

        {format !== 'fcpxml' && format !== 'srt' && format !== 'vtt' && (
          <div className="param-row" style={{ gridTemplateColumns: '104px 1fr' }}>
            <span style={{ color: 'var(--text-dim)' }}>Loudness</span>
            <select
              className="search-box"
              style={{ margin: 0 }}
              value={loudnessIdx}
              onChange={(e) => setLoudnessIdx(Number(e.target.value))}
            >
              {LOUDNESS_PRESETS.map((p, i) => (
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
            <span>Export In / Out range only</span>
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
            Close
          </button>
          <button className="pill-btn prominent" onClick={handleExport} disabled={exporting}>
            {exporting
              ? 'Exporting…'
              : format === 'fcpxml'
                ? 'Export FCPXML…'
                : format === 'srt'
                  ? 'Export SRT…'
                  : format === 'vtt'
                    ? 'Export VTT…'
                    : 'Export…'}
          </button>
        </div>
      </div>
    </div>
  )
}
