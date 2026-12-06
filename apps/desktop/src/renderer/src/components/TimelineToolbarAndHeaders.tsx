import React from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { Clip, Project, Track } from '../types/project'
import { BladeIcon, SelectIcon } from './Icons'

export interface OrderedTrackLabel {
  track: Track
  label: string
  index: number
}

interface TimelineToolbarProps {
  language: AppLanguage
  tool: 'select' | 'blade'
  hasSelection: boolean
  silenceCutBusy: boolean
  timelinePps: number
  stripMode: boolean
  snapOn: boolean
  stickyOn: boolean
  onSelectTool: (t: 'select' | 'blade') => void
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
  onToggleSticky
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

  return (
    <div className="timeline-toolbar">
      <div className="tool-group">
        <button className={`tool-btn ${tool === 'select' ? 'active' : ''}`} onClick={() => onSelectTool('select')} title={`${ex.scSelectBlade} (V)`}>
          <SelectIcon />
        </button>
        <button className={`tool-btn ${tool === 'blade' ? 'active' : ''}`} onClick={() => onSelectTool('blade')} title={`${ex.scSelectBlade} (C)`}>
          <BladeIcon />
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

        <button className="tool-btn" data-magic-anchor="add-title" onClick={onAddTitle} title={tr.addTitle}>
          {tr.addTitle}
        </button>
        <button className="tool-btn" data-magic-anchor="add-solid" onClick={onAddSolid} title={tr.addSolid}>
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
        <button className={`tool-btn ${stripMode ? 'active' : ''}`} onClick={onToggleStrip}>{tr.strip}</button>
        <button className={`tool-btn ${snapOn ? 'active' : ''}`} onClick={onToggleSnap} title={`${tr.snap} (S)`}>{tr.snap}</button>
        <button className={`tool-btn ${stickyOn ? 'active' : ''}`} onClick={onToggleSticky} title={`${tr.sticky} (R)`}>{tr.sticky}</button>
      </div>
    </div>
  )
})

TimelineToolbar.displayName = 'TimelineToolbar'

interface TrackHeadersProps {
  orderedTrackLabels: OrderedTrackLabel[]
  clips: Clip[]
  a1TrackId?: string
  onMutateProject: (fn: (prev: Project) => Project) => void
  onDeleteTrack: (track: Track) => void
}

export const TrackHeaders: React.FC<TrackHeadersProps> = React.memo(({
  orderedTrackLabels,
  clips,
  a1TrackId,
  onMutateProject,
  onDeleteTrack
}) => {
  return (
    <div className="track-headers">
      {orderedTrackLabels.map(({ track, label, index }) => {
        const isEmpty = !clips.some((c) => c.trackID === track.id)
        const canDelete = index > 0 && (isEmpty || index >= 2)
        const isDucked = Boolean(track.duckUnder)

        return (
          <div key={track.id} className={`track-header-row ${track.locked ? 'locked' : ''}`}>
            <span className="mono" style={{ fontWeight: 600, color: track.locked ? 'var(--accent)' : 'var(--text-dim)', fontSize: 11 }}>
              {label}
            </span>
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
                  {index > 0 && a1TrackId && (
                    <button
                      type="button"
                      className={`track-btn ${isDucked ? 'duck-on' : ''}`}
                      onClick={() =>
                        onMutateProject((prev) => ({
                          ...prev,
                          audioTracks: prev.audioTracks.map((t) =>
                            t.id === track.id
                              ? { ...t, duckUnder: t.duckUnder ? undefined : a1TrackId, duckDB: t.duckDB || -12 }
                              : t
                          )
                        }))
                      }
                      title={isDucked ? `Duck (${track.duckDB}dB)` : 'Auto-duck under A1'}
                    >
                      Duck
                    </button>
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
                  {track.hidden ? 'Off' : 'Eye'}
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
                L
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
