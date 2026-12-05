import React, { useState } from 'react'
import type { Project } from '../types/project'

interface ExportModalProps {
  project: Project
  projectName: string
  onClose: () => void
}

const RES_PRESETS = [
  { label: 'Source', w: 0, h: 0 },
  { label: '4K (3840×2160)', w: 3840, h: 2160 },
  { label: '1080p (1920×1080)', w: 1920, h: 1080 },
  { label: '720p (1280×720)', w: 1280, h: 720 },
  { label: 'Vertical 9:16 (1080×1920)', w: 1080, h: 1920 }
]

export const ExportModal: React.FC<ExportModalProps> = ({ project, projectName, onClose }) => {
  const [format, setFormat] = useState<'mp4' | 'wav'>('mp4')
  const [codec, setCodec] = useState<'h264' | 'hevc'>('h264')
  const [resIdx, setResIdx] = useState(0)
  const [rangeOnly, setRangeOnly] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const hasRange = project.inPoint !== undefined || project.outPoint !== undefined

  const handleExport = async (): Promise<void> => {
    setExporting(true)
    setStatusMsg('Encoding via wgpu-native WGSL + FFmpeg hardware pipeline...')
    try {
      const preset = RES_PRESETS[resIdx]
      const roomJson = JSON.stringify({ version: 1, project })
      const baseName = projectName.replace(/\.(room|cutplay)$/i, '') || 'OpenEditroom_Export'
      const res = await window.openEditroom.exportProject(roomJson, {
        format,
        codec,
        width: preset.w,
        height: preset.h,
        rangeOnly: hasRange && rangeOnly,
        suggestedName: baseName
      })
      if (res.ok) {
        setStatusMsg(`Exported successfully (${res.encoder} · ${res.framesWritten} frames · ${res.durationSec.toFixed(2)}s)`)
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
          width: 420,
          background: 'var(--sheet)',
          border: '1px solid var(--stroke)',
          borderRadius: 12,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: '0 24px 64px rgba(0,0,0,0.6)'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>Export Movie</span>
          <button className="tool-btn" onClick={onClose} disabled={exporting}>
            ✕
          </button>
        </div>

        <div className="param-row" style={{ gridTemplateColumns: '100px 1fr' }}>
          <span style={{ color: 'var(--text-dim)' }}>Format</span>
          <select
            className="search-box"
            style={{ margin: 0 }}
            value={format}
            onChange={(e) => setFormat(e.target.value as 'mp4' | 'wav')}
          >
            <option value="mp4">MP4 Video (Hardware NVENC / QSV / AMF)</option>
            <option value="wav">WAV Audio (48kHz 24-bit Stereo PCM)</option>
          </select>
        </div>

        {format === 'mp4' && (
          <>
            <div className="param-row" style={{ gridTemplateColumns: '100px 1fr' }}>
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

            <div className="param-row" style={{ gridTemplateColumns: '100px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>Resolution</span>
              <select
                className="search-box"
                style={{ margin: 0 }}
                value={resIdx}
                onChange={(e) => setResIdx(Number(e.target.value))}
              >
                {RES_PRESETS.map((p, i) => (
                  <option key={p.label} value={i}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        {hasRange && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text-dim)', cursor: 'pointer' }}>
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
              color: 'var(--text-dim)'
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
            {exporting ? 'Exporting…' : 'Export…'}
          </button>
        </div>
      </div>
    </div>
  )
}
