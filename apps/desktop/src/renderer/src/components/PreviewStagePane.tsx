import React from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { Clip } from '../types/project'
import { PauseIcon, PlayIcon } from './Icons'
import { ViewerOverlay } from './ViewerOverlay'

interface PreviewStagePaneProps {
  language: AppLanguage
  projectWidth: number
  projectHeight: number
  projectFps: number
  totalDurationFormatted: string
  renderWidth: number
  renderHeight: number
  viewerCssSize: { w: number; h: number }
  selectedClip: Clip | null
  showGuides: boolean
  overlayEnabled: boolean
  isPlaying: boolean
  shuttleRate: number
  viewerStageRef: React.RefObject<HTMLDivElement | null>
  previewCanvasRef: React.RefObject<HTMLCanvasElement | null>
  tcDomRef: React.RefObject<HTMLSpanElement | null>
  meterLRef: React.RefObject<HTMLDivElement | null>
  meterRRef: React.RefObject<HTMLDivElement | null>
  onToggleGuides: () => void
  onToggleOverlay: () => void
  onTogglePlayback: () => void
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onCommit: () => void
}

export const PreviewStagePane: React.FC<PreviewStagePaneProps> = React.memo(({
  language,
  projectWidth,
  projectHeight,
  totalDurationFormatted,
  renderWidth,
  renderHeight,
  viewerCssSize,
  selectedClip,
  showGuides,
  overlayEnabled,
  isPlaying,
  shuttleRate,
  viewerStageRef,
  previewCanvasRef,
  tcDomRef,
  meterLRef,
  meterRRef,
  onToggleGuides,
  onToggleOverlay,
  onTogglePlayback,
  onUpdateClipLive,
  onCommit
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

  return (
    <main className="preview-pane" data-swarm-zone="preview">
      <div ref={viewerStageRef} className="viewer-stage">
        <div className="viewer-stage-controls">
          <button
            type="button"
            className={`tool-btn ${showGuides ? 'active' : ''}`}
            style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
            onClick={onToggleGuides}
            title={ex.guidesBtn}
          >
            ⊞ {ex.guidesBtn}
          </button>
          <button
            type="button"
            className={`tool-btn ${overlayEnabled ? 'active' : ''}`}
            style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
            onClick={onToggleOverlay}
            title={ex.overlayBtn}
          >
            ✥ {ex.overlayBtn}
          </button>
        </div>
        <div
          className="viewer-canvas-wrap"
          data-magic-anchor="viewer"
          style={{ width: viewerCssSize.w, height: viewerCssSize.h }}
        >
          <canvas
            ref={previewCanvasRef}
            width={renderWidth}
            height={renderHeight}
            className="viewer-frame"
            style={{ width: viewerCssSize.w, height: viewerCssSize.h }}
          />
          <ViewerOverlay
            width={viewerCssSize.w}
            height={viewerCssSize.h}
            selectedClip={selectedClip}
            showGuides={showGuides}
            overlayEnabled={overlayEnabled}
            onUpdateClipLive={onUpdateClipLive}
            onCommit={onCommit}
            labels={{
              guides: ex.guidesBtn,
              overlay: ex.overlayBtn,
              maskMode: ex.overlayMask,
              transformMode: ex.overlayTransform,
              resetHint: tr.reset
            }}
          />
        </div>
      </div>

      <div className="transport-bar">
        <div className="transport-tc-group">
          <span ref={tcDomRef} className="timecode-main mono">
            00:00:00:00
          </span>
          <span className="timecode-total mono">/ {totalDurationFormatted}</span>
          {shuttleRate !== 0 && shuttleRate !== 1 && (
            <span className="shuttle-badge mono">{shuttleRate}×</span>
          )}
        </div>

        <button className="play-btn" onClick={onTogglePlayback} title={`${ex.scPlayPause} (Space, J/K/L)`}>
          {isPlaying ? <PauseIcon /> : <PlayIcon />}
        </button>

        <div className="transport-right-group">
          <div className="meter-wrap" title="Master L/R Peak Meter (WASAPI 48kHz)">
            <div className="meter-bar">
              <div ref={meterLRef} className="meter-fill" style={{ height: '0%' }} />
            </div>
            <div className="meter-bar">
              <div ref={meterRRef} className="meter-fill" style={{ height: '0%' }} />
            </div>
          </div>
          <span className="tool-btn active mono transport-res-badge">
            {projectWidth}×{projectHeight}
          </span>
        </div>
      </div>
    </main>
  )
})

PreviewStagePane.displayName = 'PreviewStagePane'
