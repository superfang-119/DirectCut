import React, { useEffect, useRef, useState } from 'react'
import type { AudioTrackMeter } from '../../../preload/index.d'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import type { Clip, Project, Track } from '../types/project'
import { CAPTION_ROW_H } from '../utils/timelineLayout'
import { BladeIcon, SelectIcon } from './Icons'

export { CAPTION_ROW_H }

export interface OrderedTrackLabel {
  track: Track
  label: string
  index: number
}

// Zero-React-re-render per-track LED meter painter (driven directly by App's 60fps audio/scrub poll).
const trackMeterCanvasMap = new Map<string, HTMLCanvasElement>()

export function paintPerTrackLedMeters(tracks?: Record<string, AudioTrackMeter> | null): void {
  for (const [trackId, canvas] of trackMeterCanvasMap.entries()) {
    const ctx = canvas.getContext('2d')
    if (!ctx) continue
    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = 'rgba(255,255,255,0.06)'
    ctx.fillRect(0, 0, w, h)

    const m = tracks?.[trackId]
    const drawBar = (peak: number, x: number, bw: number, clipped: boolean): void => {
      const db = peak > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(peak))) : -60
      const norm = Math.max(0, Math.min(1, (db + 60) / 60))
      const segs = 9
      const activeSegs = norm > 0.01 ? Math.max(1, Math.round(norm * segs)) : 0
      const segH = (h - 2) / segs
      for (let i = 0; i < segs; i++) {
        const sy = h - 1 - (i + 1) * segH
        const lit = i < activeSegs
        if (!lit) {
          ctx.fillStyle = 'rgba(255,255,255,0.08)'
        } else if (i >= segs - 1 || (clipped && i >= segs - 2)) {
          ctx.fillStyle = '#ff3b30'
        } else if (i >= segs - 3) {
          ctx.fillStyle = '#f5c542'
        } else {
          ctx.fillStyle = '#38d37b'
        }
        ctx.fillRect(x, Math.round(sy) + 0.5, bw, Math.max(1.5, segH - 1.2))
      }
    }

    const halfW = Math.max(2, Math.floor((w - 1) / 2))
    drawBar(m?.peakL ?? 0, 0, halfW, Boolean(m?.clipped))
    drawBar(m?.peakR ?? m?.peakL ?? 0, halfW + 1, w - halfW - 1, Boolean(m?.clipped))
  }
}

function fmtShortSec(sec: number): string {
  const s = Math.max(0, sec)
  const m = Math.floor(s / 60)
  const r = s - m * 60
  return m > 0 ? `${m}:${r.toFixed(1).padStart(4, '0')}` : `${r.toFixed(1)}s`
}

interface TimelineToolbarProps {
  language: AppLanguage
  tool: 'select' | 'blade' | 'slip'
  hasSelection: boolean
  silenceCutBusy: boolean
  timelinePps: number
  stripMode: boolean
  snapOn: boolean
  stickyOn: boolean
  carryOverlays?: boolean
  skimOn: boolean
  audioScrubOn?: boolean
  showSafeZones?: boolean
  inPoint?: number
  outPoint?: number
  totalDuration: number
  onSelectTool: (t: 'select' | 'blade' | 'slip') => void
  onSplit: () => void
  onDelete: () => void
  onUndo: () => void
  onRedo: () => void
  onAddTitle: () => void
  onAddSolid: () => void
  onAddTrack: (kind: 'video' | 'audio') => void
  onCloseGaps: () => void
  onCutSilences: () => void
  onPpsChange: (nextPps: number) => void
  onZoomFit: () => void
  onToggleStrip: () => void
  onToggleSnap: () => void
  onToggleSticky: () => void
  onToggleCarryOverlays?: () => void
  onToggleSkim: () => void
  onToggleAudioScrub?: () => void
  onToggleSafeZones?: () => void
  onSeekTo?: (sec: number) => void
  onClearInOut?: () => void
}

export const TimelineToolbar: React.FC<TimelineToolbarProps> = React.memo(({
  language,
  tool,
  hasSelection,
  silenceCutBusy,
  timelinePps,
  stripMode,
  snapOn,
  stickyOn,
  carryOverlays = false,
  skimOn,
  audioScrubOn = true,
  showSafeZones = false,
  inPoint,
  outPoint,
  totalDuration,
  onSelectTool,
  onSplit,
  onDelete,
  onUndo,
  onRedo,
  onAddTitle,
  onAddSolid,
  onAddTrack,
  onCloseGaps,
  onCutSilences,
  onPpsChange,
  onZoomFit,
  onToggleStrip,
  onToggleSnap,
  onToggleSticky,
  onToggleCarryOverlays,
  onToggleSkim,
  onToggleAudioScrub,
  onToggleSafeZones,
  onSeekTo,
  onClearInOut
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const hasRange = inPoint !== undefined || outPoint !== undefined
  const rangeIn = inPoint ?? 0
  const rangeOut = outPoint ?? totalDuration
  const rangeDur = Math.max(0, rangeOut - rangeIn)

  return (
    <div className="timeline-toolbar">
      <div className="tool-group">
        <button className={`tool-btn ${tool === 'select' ? 'active' : ''}`} onClick={() => onSelectTool('select')} title={`${ex.scSelectBlade} (V)`}>
          <SelectIcon />
        </button>
        <button className={`tool-btn ${tool === 'blade' ? 'active' : ''}`} onClick={() => onSelectTool('blade')} title={`${ex.scSelectBlade} (C)`}>
          <BladeIcon />
        </button>
        <button
          className={`tool-btn mono ${tool === 'slip' ? 'active' : ''}`}
          data-testid="tool-slip"
          onClick={() => onSelectTool('slip')}
          title={language === 'zh-CN' ? '滑移编辑工具 (Y) — 固定入出位置滑动源素材区间' : 'Slip Tool (Y) — Slide source window keeping timeline bounds fixed'}
        >
          ⇄ Slip
        </button>
        <button className="tool-btn" onClick={onSplit} title={`${ex.scSplit} (B)`}>
          {tr.split}
        </button>
        <button
          className="tool-btn"
          disabled={!hasSelection}
          onClick={onDelete}
          title={`${ex.scDeleteRipple} (Del / Shift+Del)`}
        >
          {tr.deleteBtn}
        </button>
        <button className="tool-btn" onClick={onUndo} title={`${tr.undo} (Ctrl+Z)`}>{tr.undo}</button>
        <button className="tool-btn" onClick={onRedo} title={`${tr.redo} (Ctrl+Shift+Z)`}>{tr.redo}</button>

        <span className="tool-sep" />

        <button
          className="tool-btn"
          data-magic-anchor="add-title"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-directcut-generator', 'text')
            e.dataTransfer.effectAllowed = 'copy'
          }}
          onClick={onAddTitle}
          title={language === 'zh-CN' ? `${tr.addTitle}（点击添加或直接拖至时间轴）` : `${tr.addTitle} (Click or drag to timeline)`}
        >
          {tr.addTitle}
        </button>
        <button
          className="tool-btn"
          data-magic-anchor="add-solid"
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-directcut-generator', 'solid')
            e.dataTransfer.effectAllowed = 'copy'
          }}
          onClick={onAddSolid}
          title={language === 'zh-CN' ? `${tr.addSolid}（点击添加或直接拖至时间轴）` : `${tr.addSolid} (Click or drag to timeline)`}
        >
          {tr.addSolid}
        </button>
        <button className="tool-btn mono" onClick={() => onAddTrack('video')} title="+ V">
          + V
        </button>
        <button className="tool-btn mono" onClick={() => onAddTrack('audio')} title="+ A">
          + A
        </button>
        <button className="tool-btn" onClick={onCloseGaps} title={tr.closeGaps}>
          {tr.closeGaps}
        </button>
        <button
          className="tool-btn"
          disabled={silenceCutBusy}
          onClick={onCutSilences}
          title={tr.ctxCutSilences}
        >
          {silenceCutBusy ? tr.cutting : tr.cutSilences}
        </button>

        {hasRange && (
          <div className="range-readout mono" title="In / Out Range">
            <button
              type="button"
              className="range-readout-btn"
              onClick={() => onSeekTo?.(rangeIn)}
            >
              I {fmtShortSec(rangeIn)}
            </button>
            <span style={{ opacity: 0.45 }}>–</span>
            <button
              type="button"
              className="range-readout-btn"
              onClick={() => onSeekTo?.(rangeOut)}
            >
              O {fmtShortSec(rangeOut)}
            </button>
            <span className="range-readout-dur">({fmtShortSec(rangeDur)})</span>
            <button
              type="button"
              className="range-readout-clear"
              onClick={() => onClearInOut?.()}
              title="Clear In / Out (X)"
            >
              ×
            </button>
          </div>
        )}
      </div>

      <div className="tool-group">
        <div className="timeline-zoom-group" title={`${ex.scZoomFit} (Ctrl+Wheel / Z)`}>
          <button
            type="button"
            className="tool-btn mono"
            style={{ padding: '0 6px' }}
            onClick={() => onPpsChange(Math.max(12, Math.round(timelinePps / 1.35)))}
            title="Zoom Out"
          >
            −
          </button>
          <input
            type="range"
            className="timeline-zoom-slider"
            min={12}
            max={360}
            step={2}
            value={Math.min(360, Math.round(timelinePps))}
            onChange={(e) => onPpsChange(Number(e.target.value))}
          />
          <button
            type="button"
            className="tool-btn mono"
            style={{ padding: '0 6px' }}
            onClick={() => onPpsChange(Math.min(600, Math.round(timelinePps * 1.35)))}
            title="Zoom In"
          >
            +
          </button>
          <button
            type="button"
            className="tool-btn"
            onClick={onZoomFit}
            title={`${tr.fit} (Z)`}
          >
            {tr.fit}
          </button>
        </div>
        <span className="tool-sep" />
        <button className={`tool-btn ${skimOn ? 'active' : ''}`} onClick={onToggleSkim} title={`${wb.scSkim} (K)`}>
          {wb.skimToggle}
        </button>
        {onToggleSafeZones && (
          <button
            className={`tool-btn ${showSafeZones ? 'active' : ''}`}
            data-testid="toggle-safe-zones"
            onClick={onToggleSafeZones}
            title={language === 'zh-CN' ? '显示/隐藏 18×32 人脸避让安全区绿框' : 'Toggle 18×32 Face-Safe Zone Overlay'}
          >
            {language === 'zh-CN' ? '安全区' : 'Safe'}
          </button>
        )}
        {onToggleAudioScrub && (
          <button
            className={`tool-btn ${audioScrubOn ? 'active' : ''}`}
            onClick={onToggleAudioScrub}
            title={language === 'zh-CN' ? '音频擦洗发声 (Shift+S)' : 'Audio Scrubbing (Shift+S)'}
          >
            {language === 'zh-CN' ? '擦洗音' : 'Scrub ♪'}
          </button>
        )}
        <button className={`tool-btn ${stripMode ? 'active' : ''}`} onClick={onToggleStrip}>{tr.strip}</button>
        <button className={`tool-btn ${snapOn ? 'active' : ''}`} onClick={onToggleSnap} title={`${tr.snap} (S)`}>{tr.snap}</button>
        <button className={`tool-btn ${stickyOn ? 'active' : ''}`} onClick={onToggleSticky} title={`${tr.sticky} (R)`}>{tr.sticky}</button>
        {onToggleCarryOverlays && (
          <button
            className={`tool-btn ${carryOverlays ? 'active' : ''}`}
            onClick={onToggleCarryOverlays}
            title={
              language === 'zh-CN'
                ? '携带叠层：移动或磁性裁边主轨片段时同步携带上方标题/贴片叠加层'
                : 'Carry Overlays: move or magnetic-trim upper-track titles/B-roll together with main clips'
            }
          >
            {language === 'zh-CN' ? '带叠层' : 'Carry'}
          </button>
        )}
      </div>
    </div>
  )
})

TimelineToolbar.displayName = 'TimelineToolbar'

interface TrackHeadersProps {
  language: AppLanguage
  orderedTrackLabels: OrderedTrackLabel[]
  clips: Clip[]
  rowHeight: number
  showCaptionRow: boolean
  onOpenCaptionInspector?: () => void
  onToggleCaptionHidden?: () => void
  onMutateProject: (fn: (prev: Project) => Project) => void
  onLiveProject?: (fn: (prev: Project) => Project) => void
  onCommitLive?: () => void
  onDeleteTrack: (track: Track) => void
  onDropToTrackHeader?: (trackId: string, kind: 'video' | 'audio', dt: DataTransfer) => void
}

const DUCK_DEPTHS = [-6, -12, -18, -24]

export const TrackHeaders: React.FC<TrackHeadersProps> = React.memo(({
  language,
  orderedTrackLabels,
  clips,
  rowHeight,
  showCaptionRow,
  onOpenCaptionInspector,
  onToggleCaptionHidden,
  onMutateProject,
  onLiveProject,
  onCommitLive,
  onDeleteTrack,
  onDropToTrackHeader
}) => {
  const wb = getWaveBTranslations(language)
  const [duckMenuTrackId, setDuckMenuTrackId] = useState<string | null>(null)
  const [dragOverTrackId, setDragOverTrackId] = useState<string | null>(null)
  const duckMenuRef = useRef<HTMLDivElement>(null)

  const audioTrackItems = orderedTrackLabels.filter((o) => o.track.kind === 'audio')

  useEffect(() => {
    if (!duckMenuTrackId) return
    const onDown = (e: MouseEvent): void => {
      if (duckMenuRef.current && !duckMenuRef.current.contains(e.target as Node)) {
        setDuckMenuTrackId(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [duckMenuTrackId])

  const startDragTrackGain = (e: React.MouseEvent, track: Track): void => {
    e.preventDefault()
    const startY = e.clientY
    const startDb = track.gainDB || 0
    const onMove = (ev: MouseEvent): void => {
      const nextDb = Math.max(-36, Math.min(12, Math.round((startDb + (startY - ev.clientY) * 0.25) * 2) / 2))
      const updater = onLiveProject ?? onMutateProject
      updater((prev) => ({
        ...prev,
        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, gainDB: nextDb } : t))
      }))
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      onCommitLive?.()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="track-headers">
      {showCaptionRow && (
        <div className="track-header-row caption-header-row" style={{ height: CAPTION_ROW_H }}>
          <span className="mono" style={{ fontWeight: 700, color: 'var(--accent)', fontSize: 11 }}>
            {wb.capTrackLabel}
          </span>
          <div className="track-controls">
            <button
              type="button"
              className="track-btn"
              onClick={() => onOpenCaptionInspector?.()}
              title={wb.capEditTitle}
            >
              CC
            </button>
            <button
              type="button"
              className="track-btn"
              onClick={() => onToggleCaptionHidden?.()}
              title={language === 'zh-CN' ? '隐藏/显示字幕轨' : 'Hide Captions'}
            >
              👁
            </button>
          </div>
        </div>
      )}

      {orderedTrackLabels.map(({ track, label, index }) => {
        const isEmpty = !clips.some((c) => c.trackID === track.id)
        const canDelete = index > 0 && (isEmpty || index >= 2)
        const isDucked = Boolean(track.duckUnder)
        const duckTargetLabel = audioTrackItems.find((a) => a.track.id === track.duckUnder)?.label
        const gainVal = Number.isFinite(track.gainDB) ? track.gainDB : 0
        const otherAudioTracks = audioTrackItems.filter((a) => a.track.id !== track.id)

        return (
          <div
            key={track.id}
            className={`track-header-row ${track.locked ? 'locked' : ''} ${dragOverTrackId === track.id ? 'drag-over' : ''}`}
            style={{ height: rowHeight }}
            onDragOver={(e) => {
              if (track.locked || !onDropToTrackHeader) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'copy'
              if (dragOverTrackId !== track.id) setDragOverTrackId(track.id)
            }}
            onDragLeave={() => {
              if (dragOverTrackId === track.id) setDragOverTrackId(null)
            }}
            onDrop={(e) => {
              setDragOverTrackId(null)
              if (track.locked || !onDropToTrackHeader) return
              e.preventDefault()
              e.stopPropagation()
              onDropToTrackHeader(track.id, track.kind, e.dataTransfer)
            }}
          >
            <div className="track-header-top">
              <span className="mono" style={{ fontWeight: 600, color: track.locked ? 'var(--accent)' : 'var(--text-dim)', fontSize: 11 }}>
                {label}
              </span>
              {track.kind === 'audio' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <canvas
                    width={7}
                    height={Math.max(20, Math.min(34, rowHeight - 16))}
                    className="track-led-meter"
                    title="Track Peak Meter (L/R)"
                    ref={(el) => {
                      if (el) {
                        trackMeterCanvasMap.set(track.id, el)
                      } else {
                        trackMeterCanvasMap.delete(track.id)
                      }
                    }}
                  />
                  <button
                    type="button"
                    className={`track-gain-pill mono ${Math.abs(gainVal) > 0.05 ? 'modified' : ''}`}
                    onMouseDown={(e) => startDragTrackGain(e, track)}
                    onDoubleClick={() =>
                      onMutateProject((prev) => ({
                        ...prev,
                        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, gainDB: 0 } : t))
                      }))
                    }
                    title={wb.gainLineHint}
                  >
                    {gainVal > 0 ? `+${gainVal.toFixed(0)}` : gainVal.toFixed(0)}dB
                  </button>
                </div>
              )}
            </div>

            <div className="track-controls">
              {track.kind === 'audio' ? (
                <>
                  <button
                    type="button"
                    className={`track-btn ${track.muted ? 'active' : ''}`}
                    onClick={() =>
                      onMutateProject((prev) => ({
                        ...prev,
                        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, muted: !t.muted } : t))
                      }))
                    }
                    title="Mute track"
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.solo ? 'active' : ''}`}
                    onClick={() =>
                      onMutateProject((prev) => ({
                        ...prev,
                        audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, solo: !t.solo } : t))
                      }))
                    }
                    title="Solo track"
                  >
                    S
                  </button>
                  {otherAudioTracks.length > 0 && (
                    <div style={{ position: 'relative' }}>
                      <button
                        type="button"
                        className={`track-btn ${isDucked ? 'duck-on' : ''}`}
                        onClick={() => setDuckMenuTrackId((cur) => (cur === track.id ? null : track.id))}
                        title={
                          isDucked
                            ? `${wb.duckUnderLabel}: ${duckTargetLabel ?? 'A1'} (${track.duckDB} dB)`
                            : wb.duckUnderLabel
                        }
                      >
                        {isDucked ? `${duckTargetLabel ?? 'D'}` : 'Dk'}
                      </button>
                      {duckMenuTrackId === track.id && (
                        <div ref={duckMenuRef} className="track-duck-popover">
                          <div className="track-duck-title">{wb.duckUnderLabel}</div>
                          <button
                            type="button"
                            className={`insp-sec-menu-item ${!track.duckUnder ? 'active' : ''}`}
                            onClick={() => {
                              onMutateProject((prev) => ({
                                ...prev,
                                audioTracks: prev.audioTracks.map((t) =>
                                  t.id === track.id ? { ...t, duckUnder: undefined } : t
                                )
                              }))
                              setDuckMenuTrackId(null)
                            }}
                          >
                            {wb.duckNone}
                          </button>
                          {otherAudioTracks.map((other) => (
                            <button
                              key={other.track.id}
                              type="button"
                              className={`insp-sec-menu-item ${track.duckUnder === other.track.id ? 'active' : ''}`}
                              onClick={() => {
                                onMutateProject((prev) => ({
                                  ...prev,
                                  audioTracks: prev.audioTracks.map((t) =>
                                    t.id === track.id
                                      ? { ...t, duckUnder: other.track.id, duckDB: t.duckDB || -12 }
                                      : t
                                  )
                                }))
                                setDuckMenuTrackId(null)
                              }}
                            >
                              {other.label}
                            </button>
                          ))}
                          {isDucked && (
                            <>
                              <div className="track-duck-title" style={{ marginTop: 4 }}>{wb.duckDepthLabel}</div>
                              <div className="track-duck-depths">
                                {DUCK_DEPTHS.map((d) => (
                                  <button
                                    key={d}
                                    type="button"
                                    className={`tool-btn mono ${(track.duckDB || -12) === d ? 'active' : ''}`}
                                    style={{ height: 19, fontSize: 10, padding: '0 5px' }}
                                    onClick={() => {
                                      onMutateProject((prev) => ({
                                        ...prev,
                                        audioTracks: prev.audioTracks.map((t) =>
                                          t.id === track.id ? { ...t, duckDB: d } : t
                                        )
                                      }))
                                    }}
                                  >
                                    {d}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className={`track-btn ${track.hidden ? 'active' : ''}`}
                  onClick={() =>
                    onMutateProject((prev) => ({
                      ...prev,
                      videoTracks: prev.videoTracks.map((t) => (t.id === track.id ? { ...t, hidden: !t.hidden } : t))
                    }))
                  }
                  title={track.hidden ? 'Show track' : 'Hide track'}
                >
                  {track.hidden ? '⊘' : '👁'}
                </button>
              )}

              <button
                type="button"
                className={`track-btn ${track.locked ? 'locked-on' : ''}`}
                onClick={() =>
                  onMutateProject((prev) =>
                    track.kind === 'video'
                      ? { ...prev, videoTracks: prev.videoTracks.map((t) => (t.id === track.id ? { ...t, locked: !t.locked } : t)) }
                      : { ...prev, audioTracks: prev.audioTracks.map((t) => (t.id === track.id ? { ...t, locked: !t.locked } : t)) }
                  )
                }
                title={track.locked ? 'Unlock track' : 'Lock track'}
              >
                🔒
              </button>

              {index > 0 && (
                <button
                  type="button"
                  className="track-btn danger-hover"
                  disabled={!canDelete}
                  onClick={() => onDeleteTrack(track)}
                  title={label}
                >
                  ×
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
})

TrackHeaders.displayName = 'TrackHeaders'
