import React, { useState } from 'react'
import {
  defaultCaptionTrack,
  type CaptionOverride,
  type CaptionTrack,
  type Project
} from '../types/project'

interface InspectorCaptionsProps {
  project: Project
  projectName?: string
  playheadRef: React.MutableRefObject<number>
  onMutateProject: (fn: (prev: Project) => Project) => void
  onLiveProject: (fn: (prev: Project) => Project) => void
  onCommit: () => void
  onSeek?: (timeSec: number) => void
  onToast?: (msg: string) => void
}

export const InspectorCaptions: React.FC<InspectorCaptionsProps> = ({
  project,
  projectName = 'Captions',
  playheadRef,
  onMutateProject,
  onLiveProject,
  onCommit,
  onSeek,
  onToast
}) => {
  const [overrideTimeStr, setOverrideTimeStr] = useState('0.00')
  const [overrideText, setOverrideText] = useState('')
  const [fixFrom, setFixFrom] = useState('')
  const [fixTo, setFixTo] = useState('')

  const captions: CaptionTrack | undefined = project.captions
  const overrides: CaptionOverride[] = captions?.overrides ?? []
  const fixesEntries = Object.entries(project.captionFixes ?? {})

  const ensureEnabled = (): void => {
    onMutateProject((prev) => {
      if (prev.captions) {
        return {
          ...prev,
          captions: { ...prev.captions, hidden: !prev.captions.hidden }
        }
      }
      return {
        ...prev,
        captions: defaultCaptionTrack(),
        clips: prev.clips.map((c) => (c.kind === 'audio' ? { ...c, captioned: true } : c))
      }
    })
  }

  const updateStyleLive = (patch: Partial<CaptionTrack['style']>, commit = false): void => {
    onLiveProject((prev) => {
      const cap = prev.captions ?? defaultCaptionTrack()
      return {
        ...prev,
        captions: {
          ...cap,
          style: { ...cap.style, ...patch }
        }
      }
    })
    if (commit) onCommit()
  }

  const handleAddOverride = (): void => {
    const trimmed = overrideText.trim()
    if (!trimmed) return
    const parsedTime = Number(overrideTimeStr)
    const t = Number.isFinite(parsedTime) ? Math.max(0, Math.round(parsedTime * 100) / 100) : Math.round(playheadRef.current * 100) / 100
    onMutateProject((prev) => {
      const cap = prev.captions ?? defaultCaptionTrack()
      const existing = cap.overrides ?? []
      const filtered = existing.filter((o) => Math.abs(o.time - t) > 0.05)
      const nextOverrides = [...filtered, { time: t, text: trimmed }].sort((a, b) => a.time - b.time)
      return {
        ...prev,
        captions: { ...cap, overrides: nextOverrides }
      }
    })
    setOverrideText('')
  }

  const handleRemoveOverride = (time: number): void => {
    onMutateProject((prev) => {
      if (!prev.captions) return prev
      return {
        ...prev,
        captions: {
          ...prev.captions,
          overrides: (prev.captions.overrides ?? []).filter((o) => Math.abs(o.time - time) > 1e-4)
        }
      }
    })
  }

  const handleAddFix = (): void => {
    const wrong = fixFrom.trim()
    const right = fixTo.trim()
    if (!wrong || !right) return
    onMutateProject((prev) => ({
      ...prev,
      captionFixes: { ...(prev.captionFixes ?? {}), [wrong]: right }
    }))
    setFixFrom('')
    setFixTo('')
  }

  const handleRemoveFix = (key: string): void => {
    onMutateProject((prev) => {
      const next = { ...(prev.captionFixes ?? {}) }
      delete next[key]
      return {
        ...prev,
        captionFixes: Object.keys(next).length > 0 ? next : undefined
      }
    })
  }

  const handleImportSubtitles = async (): Promise<void> => {
    if (!window.openEditroom?.importCaptionsDialog) return
    const roomJson = JSON.stringify({ version: 1, project })
    const res = await window.openEditroom.importCaptionsDialog(roomJson, true)
    if (!res?.ok) {
      if (res?.error && res.error !== 'Canceled') onToast?.(`Import captions failed: ${res.error}`)
      return
    }
    if (res.roomJson) {
      try {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        onMutateProject(() => nextProj)
        onToast?.(`Imported ${res.cueCount ?? 0} ${String(res.format || 'srt').toUpperCase()} captions`)
      } catch {
        onToast?.('Failed to parse imported captions')
      }
    }
  }

  const handleExportSubtitles = async (format: 'srt' | 'vtt'): Promise<void> => {
    if (!window.openEditroom?.exportCaptionsDialog) return
    const roomJson = JSON.stringify({ version: 1, project })
    const baseName = projectName.replace(/\.(room|cutplay)$/i, '') || 'OpenEditroom_Captions'
    const res = await window.openEditroom.exportCaptionsDialog(roomJson, format, baseName)
    if (res?.ok) {
      onToast?.(`Exported ${res.cueCount ?? 0} cues to ${format.toUpperCase()}`)
    } else if (res?.error && res.error !== 'Canceled') {
      onToast?.(`Export captions failed: ${res.error}`)
    }
  }

  return (
    <div className="inspector-section">
      <div className="section-label" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>CAPTIONS</span>
        <div style={{ display: 'flex', gap: 3 }}>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={() => void handleImportSubtitles()}
            title="Import .srt or .vtt subtitle file"
          >
            Import
          </button>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={() => void handleExportSubtitles('srt')}
            title="Export captions to .srt"
          >
            Export
          </button>
          {captions && (
            <button
              type="button"
              className="tool-btn"
              style={{ height: 18, fontSize: 10, padding: '0 5px' }}
              onClick={() =>
                onMutateProject((prev) => ({
                  ...prev,
                  captions: undefined,
                  clips: prev.clips.map((c) => (c.captioned ? { ...c, captioned: undefined } : c))
                }))
              }
              title="Remove caption track"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className={`tool-btn ${captions && !captions.hidden ? 'active' : ''}`}
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={ensureEnabled}
          >
            {!captions ? '+ On' : captions.hidden ? 'Hidden' : 'On'}
          </button>
        </div>
      </div>

      {captions && (
        <>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>Size</span>
            <input
              type="range"
              min={28}
              max={140}
              step={1}
              value={captions.style.size}
              onChange={(e) => updateStyleLive({ size: Number(e.target.value) })}
              onMouseUp={onCommit}
            />
            <span className="param-val mono">{Math.round(captions.style.size)}</span>
          </div>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>Pos Y</span>
            <input
              type="range"
              min={0.1}
              max={0.95}
              step={0.01}
              value={captions.style.y}
              onChange={(e) => updateStyleLive({ y: Number(e.target.value) })}
              onMouseUp={onCommit}
            />
            <span className="param-val mono">{Math.round(captions.style.y * 100)}%</span>
          </div>
          <div className="inspector-subrow" style={{ marginTop: 2, marginBottom: 8 }}>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={captions.style.highlight}
                onChange={(e) => updateStyleLive({ highlight: e.target.checked }, true)}
              />
              <span>Word Highlight</span>
            </label>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={captions.hidden}
                onChange={(e) =>
                  onMutateProject((prev) => ({
                    ...prev,
                    captions: prev.captions ? { ...prev.captions, hidden: e.target.checked } : defaultCaptionTrack()
                  }))
                }
              />
              <span>Hide</span>
            </label>
          </div>
        </>
      )}

      {/* Timed Caption Overrides */}
      <div className="caption-subblock">
        <div className="caption-subhead">
          <span>Timed Overrides ({overrides.length})</span>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 6px' }}
            onClick={() => setOverrideTimeStr(playheadRef.current.toFixed(2))}
            title="Capture current playhead time"
          >
            @ Playhead
          </button>
        </div>
        <div className="caption-add-row">
          <input
            type="text"
            className="inspector-input mono"
            style={{ width: 56, flexShrink: 0 }}
            value={overrideTimeStr}
            onChange={(e) => setOverrideTimeStr(e.target.value)}
            placeholder="0.00"
            title="Time in seconds"
          />
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            value={overrideText}
            onChange={(e) => setOverrideText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleAddOverride()
              }
            }}
            placeholder="Override text at time..."
          />
          <button type="button" className="tool-btn active" style={{ height: 24, padding: '0 7px' }} onClick={handleAddOverride}>
            +
          </button>
        </div>
        {overrides.length > 0 && (
          <div className="caption-list">
            {overrides.map((ov) => (
              <div key={`${ov.time}-${ov.text}`} className="caption-list-row">
                <button
                  type="button"
                  className="caption-time-btn mono"
                  onClick={() => onSeek?.(ov.time)}
                  title="Jump to caption time"
                >
                  {ov.time.toFixed(2)}s
                </button>
                <span className="caption-list-text" title={ov.text}>{ov.text}</span>
                <button
                  type="button"
                  className="caption-del-btn"
                  onClick={() => handleRemoveOverride(ov.time)}
                  title="Delete override"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Caption Fixes Dictionary (captionFixes) */}
      <div className="caption-subblock" style={{ marginTop: 8 }}>
        <div className="caption-subhead">
          <span>Word Fixes ({fixesEntries.length})</span>
        </div>
        <div className="caption-add-row">
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            value={fixFrom}
            onChange={(e) => setFixFrom(e.target.value)}
            placeholder="Wrong..."
          />
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            value={fixTo}
            onChange={(e) => setFixTo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleAddFix()
              }
            }}
            placeholder="Right..."
          />
          <button type="button" className="tool-btn active" style={{ height: 24, padding: '0 7px' }} onClick={handleAddFix}>
            +
          </button>
        </div>
        {fixesEntries.length > 0 && (
          <div className="caption-list">
            {fixesEntries.map(([wrong, right]) => (
              <div key={wrong} className="caption-list-row">
                <span className="caption-list-text mono" title={`${wrong} → ${right}`}>
                  {wrong} → {right}
                </span>
                <button
                  type="button"
                  className="caption-del-btn"
                  onClick={() => handleRemoveFix(wrong)}
                  title="Delete fix"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
