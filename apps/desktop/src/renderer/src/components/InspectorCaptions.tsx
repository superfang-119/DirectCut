import React, { useState } from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  defaultCaptionTrack,
  resolveCaptionOutline,
  type CaptionOverride,
  type CaptionTrack,
  type Project
} from '../types/project'
import { hexToRgba, rgbaToHex } from './InspectorTextSolid'

interface InspectorCaptionsProps {
  project: Project
  projectName?: string
  language: AppLanguage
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
  language,
  playheadRef,
  onMutateProject,
  onLiveProject,
  onCommit,
  onSeek,
  onToast
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const [overrideTimeStr, setOverrideTimeStr] = useState('0.00')
  const [overrideText, setOverrideText] = useState('')
  const [fixFrom, setFixFrom] = useState('')
  const [fixTo, setFixTo] = useState('')
  const [asrLang, setAsrLang] = useState<string>('auto')
  const [asrBusy, setAsrBusy] = useState(false)

  const captions: CaptionTrack | undefined = project.captions
  const overrides: CaptionOverride[] = captions?.overrides ?? []
  const fixesEntries = Object.entries(project.captionFixes ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string'
  )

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

  const handleAutoTranscribe = async (): Promise<void> => {
    if (!window.openEditroom?.transcribeMedia || asrBusy) return
    setAsrBusy(true)
    try {
      const roomJson = JSON.stringify({ version: 1, project })
      const res = await window.openEditroom.transcribeMedia(roomJson, {
        language: asrLang,
        vadFallback: true,
        applyToCaptions: true,
        replaceExisting: true
      })
      if (!res?.ok) {
        onToast?.(res?.error || res?.note || 'Auto transcription failed')
        return
      }
      if (res.roomJson) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        onMutateProject(() => nextProj)
        onToast?.(
          `${ex.capAutoTranscribe}: ${res.cueCount ?? 0} cues (${res.backend ?? 'asr'})${res.note ? ` · ${res.note.slice(0, 48)}` : ''}`
        )
      } else {
        onToast?.(res.note || 'No speech detected')
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err))
    } finally {
      setAsrBusy(false)
    }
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
      <div className="section-label" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
        <span>{tr.captions}</span>
        <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={() => void handleImportSubtitles()}
            title="Import .srt or .vtt subtitle file"
          >
            {ex.capImport}
          </button>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={() => void handleExportSubtitles('srt')}
            title="Export captions to .srt"
          >
            {ex.capExport}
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
              {ex.capClear}
            </button>
          )}
          <button
            type="button"
            className={`tool-btn ${captions && !captions.hidden ? 'active' : ''}`}
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={ensureEnabled}
          >
            {!captions ? `+ ${ex.lblOn}` : captions.hidden ? ex.capHide : ex.lblOn}
          </button>
        </div>
      </div>

      {/* Offline ASR Auto-Transcribe Bar */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
        <select
          className="search-box"
          style={{ margin: 0, width: 72, height: 24, fontSize: 10.5, padding: '0 4px', flexShrink: 0 }}
          value={asrLang}
          onChange={(e) => setAsrLang(e.target.value)}
          disabled={asrBusy}
        >
          <option value="auto">{ex.capLangAuto}</option>
          <option value="zh">中文</option>
          <option value="en">EN</option>
          <option value="ja">日本語</option>
          <option value="fr">FR</option>
          <option value="de">DE</option>
          <option value="ko">한국어</option>
        </select>
        <button
          type="button"
          className="tool-btn active"
          style={{ flex: 1, height: 24, fontSize: 10.5, justifyContent: 'center' }}
          disabled={asrBusy}
          onClick={() => void handleAutoTranscribe()}
        >
          {asrBusy ? ex.capTranscribing : `🎙 ${ex.capAutoTranscribe}`}
        </button>
      </div>

      {captions && (
        <>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.capSize}</span>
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
            <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosY}</span>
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
          <div className="inspector-subrow" style={{ marginTop: 2, marginBottom: 6 }}>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={captions.style.highlight}
                onChange={(e) => updateStyleLive({ highlight: e.target.checked }, true)}
              />
              <span>{ex.capWordHighlight}</span>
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
              <span>{ex.capHide}</span>
            </label>
          </div>
          <div className="param-row" style={{ gridTemplateColumns: '76px 30px 1fr' }}>
            <span style={{ color: 'var(--text-dim)' }}>{wb.capTextColor}</span>
            <input
              type="color"
              className="color-picker-input"
              value={rgbaToHex(captions.style.textColor ?? { r: 1, g: 1, b: 1, a: 1 })}
              onChange={(e) => updateStyleLive({ textColor: hexToRgba(e.target.value, 1) })}
              onBlur={onCommit}
            />
            <span className="param-val mono">
              {rgbaToHex(captions.style.textColor ?? { r: 1, g: 1, b: 1, a: 1 }).toUpperCase()}
            </span>
          </div>
          {captions.style.highlight && (
            <div className="param-row" style={{ gridTemplateColumns: '76px 30px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{wb.capHighlightColor}</span>
              <input
                type="color"
                className="color-picker-input"
                value={rgbaToHex(captions.style.highlightColor ?? { r: 1, g: 0.85, b: 0.2, a: 1 })}
                onChange={(e) => updateStyleLive({ highlightColor: hexToRgba(e.target.value, 1) })}
                onBlur={onCommit}
              />
              <span className="param-val mono">
                {rgbaToHex(captions.style.highlightColor ?? { r: 1, g: 0.85, b: 0.2, a: 1 }).toUpperCase()}
              </span>
            </div>
          )}
          {(() => {
            const { enabled: outlineOn, width: outlineW } = resolveCaptionOutline(captions.style)
            return (
              <>
                <div className="param-row">
                  <label className="inspector-check" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={outlineOn}
                      onChange={(e) =>
                        updateStyleLive(
                          e.target.checked
                            ? { outline: true, outlineWidth: outlineW > 0 ? outlineW : 5 }
                            : { outline: false, outlineWidth: 0 },
                          true
                        )
                      }
                    />
                    <span style={{ color: 'var(--text-dim)' }}>{wb.capOutlineWidth}</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={16}
                    step={0.5}
                    value={outlineOn ? outlineW : 0}
                    onChange={(e) => {
                      const nextW = Number(e.target.value)
                      updateStyleLive({ outline: nextW > 0, outlineWidth: nextW })
                    }}
                    onMouseUp={onCommit}
                  />
                  <span className="param-val mono">{(outlineOn ? outlineW : 0).toFixed(1)}px</span>
                </div>
                {outlineOn && outlineW > 0 && (
                  <div className="param-row" style={{ gridTemplateColumns: '76px 30px 1fr', marginBottom: 8 }}>
                    <span style={{ color: 'var(--text-dim)' }}>{wb.capOutlineColor}</span>
                    <input
                      type="color"
                      className="color-picker-input"
                      value={rgbaToHex(captions.style.outlineColor ?? { r: 0, g: 0, b: 0, a: 1 })}
                      onChange={(e) => updateStyleLive({ outlineColor: hexToRgba(e.target.value, 1) })}
                      onBlur={onCommit}
                    />
                    <span className="param-val mono">
                      {rgbaToHex(captions.style.outlineColor ?? { r: 0, g: 0, b: 0, a: 1 }).toUpperCase()}
                    </span>
                  </div>
                )}
              </>
            )
          })()}
        </>
      )}

      {/* Timed Caption Overrides */}
      <div className="caption-subblock">
        <div className="caption-subhead">
          <span>{ex.capTimedOverrides} ({overrides.length})</span>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 6px' }}
            onClick={() => setOverrideTimeStr(playheadRef.current.toFixed(2))}
            title="Capture current playhead time"
          >
            {ex.capAtPlayhead}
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
            placeholder={ex.capOverridePlaceholder}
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
          <span>{ex.capWordFixes} ({fixesEntries.length})</span>
        </div>
        <div className="caption-add-row">
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            value={fixFrom}
            onChange={(e) => setFixFrom(e.target.value)}
            placeholder={ex.capWrongPlaceholder}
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
            placeholder={ex.capRightPlaceholder}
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
