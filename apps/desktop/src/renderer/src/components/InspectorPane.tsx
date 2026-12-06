import React from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import {
  defaultColorGrade,
  type Clip,
  type ColorGrade,
  type Project,
  type ScopeMode
} from '../types/project'
import { ColorWheel } from './ColorWheel'
import { InspectorCaptions } from './InspectorCaptions'
import { InspectorEffects } from './InspectorEffects'
import { SolidInspectorSection, TextInspectorSection } from './InspectorTextSolid'

interface InspectorPaneProps {
  project: Project
  projectTitle: string
  language: AppLanguage
  totalDur: number
  selectedClip: Clip | null
  selectedClipCount: number
  grade: ColorGrade
  scopeMode: ScopeMode
  showInspectorCaptions: boolean
  playheadRef: React.MutableRefObject<number>
  onToggleInspectorCaptions: () => void
  onScopeModeChange: (mode: ScopeMode) => void
  onUpdateSelectedGrade: (patch: Partial<ColorGrade>, immediate?: boolean) => void
  onUpdateSelectedClip: (patch: Partial<Clip>) => void
  onUpdateSelectedClipLive: (patch: Partial<Clip>) => void
  onMutateProject: (fn: (prev: Project) => Project) => void
  onLiveProject: (fn: (prev: Project) => Project) => void
  onCommit: () => void
  onSeek: (t: number) => void
  onToast: (msg: string) => void
}

export const InspectorPane: React.FC<InspectorPaneProps> = React.memo(({
  project,
  projectTitle,
  language,
  totalDur,
  selectedClip,
  selectedClipCount,
  grade,
  scopeMode,
  showInspectorCaptions,
  playheadRef,
  onToggleInspectorCaptions,
  onScopeModeChange,
  onUpdateSelectedGrade,
  onUpdateSelectedClip,
  onUpdateSelectedClipLive,
  onMutateProject,
  onLiveProject,
  onCommit,
  onSeek,
  onToast
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

  const headerTitle =
    selectedClipCount > 1
      ? `${selectedClipCount} ${ex.inspClipsSelected}`
      : selectedClip
        ? selectedClip.kind === 'text'
          ? ex.inspTitle
          : selectedClip.kind === 'solid'
            ? ex.inspSolid
            : project.assets.find((a) => a.id === selectedClip.assetID)?.name ?? ex.inspClip
        : tr.sequence

  const headerBadge = selectedClip
    ? selectedClip.kind === 'text'
      ? ex.inspTitleOverlay
      : selectedClip.kind === 'solid'
        ? ex.inspSolidColor
        : '32³ WGSL LUT'
    : `${project.fps} fps`

  const captionStateLabel = project.captions
    ? project.captions.hidden
      ? `(${ex.inspStateHidden})`
      : `(${ex.inspStateOn})`
    : `(${ex.inspStateOff})`

  return (
    <aside className="inspector-pane" data-swarm-zone="inspector" data-magic-anchor="inspector">
      <div className="pane-header">
        <span className="inspector-header-title" title={headerTitle}>
          {headerTitle}
        </span>
        <span className="mono" style={{ color: 'var(--text-faint)', fontSize: 10, flexShrink: 0 }}>
          {headerBadge}
        </span>
      </div>

      <div className="inspector-body">
        {!selectedClip ? (
          <>
            <div className="inspector-section" style={{ color: 'var(--text-dim)', lineHeight: 1.7 }}>
              <div className="section-label" style={{ marginBottom: 6 }}>{tr.sequence}</div>
              <div className="mono" style={{ fontSize: 11 }}>{ex.inspFrame}: {project.width} × {project.height}</div>
              <div className="mono" style={{ fontSize: 11 }}>{ex.inspRate}: {project.fps} fps</div>
              <div className="mono" style={{ fontSize: 11 }}>{ex.inspClips}: {project.clips.length}</div>
              {(project.inPoint !== undefined || project.outPoint !== undefined) && (
                <div className="mono" style={{ fontSize: 11, color: 'var(--accent)' }}>
                  {ex.inspRange}: {(project.inPoint ?? 0).toFixed(2)}s – {(project.outPoint ?? totalDur).toFixed(2)}s
                </div>
              )}
              <div style={{ fontSize: 11, color: 'var(--text-faint)', marginTop: 6 }}>{tr.noClipHint}</div>
            </div>

            <InspectorCaptions
              project={project}
              projectName={projectTitle}
              language={language}
              playheadRef={playheadRef}
              onMutateProject={onMutateProject}
              onLiveProject={onLiveProject}
              onCommit={onCommit}
              onSeek={onSeek}
              onToast={onToast}
            />
          </>
        ) : (
          <>
            <div>
              <button
                type="button"
                className="inspector-captions-toggle"
                onClick={onToggleInspectorCaptions}
              >
                <span className="section-label" style={{ color: 'inherit' }}>
                  {tr.captions} {captionStateLabel}
                </span>
                <span className="mono" style={{ fontSize: 10 }}>{showInspectorCaptions ? '▾' : '▸'}</span>
              </button>
              {showInspectorCaptions && (
                <div style={{ marginTop: 10 }}>
                  <InspectorCaptions
                    project={project}
                    projectName={projectTitle}
                    language={language}
                    playheadRef={playheadRef}
                    onMutateProject={onMutateProject}
                    onLiveProject={onLiveProject}
                    onCommit={onCommit}
                    onSeek={onSeek}
                    onToast={onToast}
                  />
                </div>
              )}
            </div>

            {selectedClip.kind === 'text' && (
              <TextInspectorSection
                clip={selectedClip}
                language={language}
                onUpdateClipLive={onUpdateSelectedClipLive}
                onCommit={onCommit}
              />
            )}

            {selectedClip.kind === 'solid' && (
              <SolidInspectorSection
                clip={selectedClip}
                language={language}
                onUpdateClipLive={onUpdateSelectedClipLive}
                onCommit={onCommit}
              />
            )}

            {selectedClip.kind !== 'text' && selectedClip.kind !== 'audio' && (
              <>
                <div>
                  <div
                    className="section-label"
                    style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                  >
                    <span>{tr.gradeHeader}</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className={`tool-btn ${grade.off ? 'active' : ''}`}
                        style={{
                          height: 18,
                          fontSize: 10,
                          padding: '0 6px',
                          borderColor: grade.off ? 'var(--accent)' : undefined,
                          color: grade.off ? 'var(--accent)' : undefined
                        }}
                        onClick={() => onUpdateSelectedGrade({ off: !grade.off }, true)}
                        title={tr.abBypass}
                      >
                        {grade.off ? `${tr.abBypass} ${ex.inspStateOff}` : tr.abBypass}
                      </button>
                      <button
                        type="button"
                        className="tool-btn"
                        style={{ height: 18, fontSize: 10, padding: '0 6px' }}
                        onClick={() => onUpdateSelectedGrade(defaultColorGrade(), true)}
                        title={tr.reset}
                      >
                        {tr.reset}
                      </button>
                    </div>
                  </div>
                  <div className="wheels-row">
                    <ColorWheel
                      label={tr.shadows}
                      value={grade.shadows}
                      onChange={(pt) => onUpdateSelectedGrade({ shadows: pt })}
                      onCommit={onCommit}
                    />
                    <ColorWheel
                      label={tr.midtones}
                      value={grade.midtones}
                      onChange={(pt) => onUpdateSelectedGrade({ midtones: pt })}
                      onCommit={onCommit}
                    />
                    <ColorWheel
                      label={tr.highlights}
                      value={grade.highlights}
                      onChange={(pt) => onUpdateSelectedGrade({ highlights: pt })}
                      onCommit={onCommit}
                    />
                  </div>
                </div>

                <div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.exposure}</span>
                    <input
                      type="range"
                      min={-2}
                      max={2}
                      step={0.05}
                      value={grade.exposure}
                      onChange={(e) => onUpdateSelectedGrade({ exposure: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <span className="param-val mono">
                      {grade.exposure >= 0 ? `+${grade.exposure.toFixed(2)}` : grade.exposure.toFixed(2)}
                    </span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.contrast}</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.contrast}
                      onChange={(e) => onUpdateSelectedGrade({ contrast: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <span className="param-val mono">{grade.contrast}</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.saturate}</span>
                    <input
                      type="range"
                      min={-100}
                      max={100}
                      step={1}
                      value={grade.saturation}
                      onChange={(e) => onUpdateSelectedGrade({ saturation: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <span className="param-val mono">{grade.saturation}</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.temp}</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.temperature}
                      onChange={(e) => onUpdateSelectedGrade({ temperature: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <span className="param-val mono">{grade.temperature}</span>
                  </div>
                  <div className="param-row">
                    <span style={{ color: 'var(--text-dim)' }}>{tr.tint}</span>
                    <input
                      type="range"
                      min={-50}
                      max={50}
                      step={1}
                      value={grade.tint}
                      onChange={(e) => onUpdateSelectedGrade({ tint: Number(e.target.value) })}
                      onMouseUp={onCommit}
                    />
                    <span className="param-val mono">{grade.tint}</span>
                  </div>
                </div>
              </>
            )}

            <div>
              <div className="section-label" style={{ marginBottom: 8 }}>{tr.fadeAndTransition}</div>
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>{tr.fadeIn}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.05}
                  value={selectedClip.fadeIn}
                  onChange={(e) => onUpdateSelectedClip({ fadeIn: Number(e.target.value) })}
                />
                <span className="param-val mono">{selectedClip.fadeIn.toFixed(2)}s</span>
              </div>
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>{tr.fadeOut}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.min(5, selectedClip.duration)}
                  step={0.05}
                  value={selectedClip.fadeOut}
                  onChange={(e) => onUpdateSelectedClip({ fadeOut: Number(e.target.value) })}
                />
                <span className="param-val mono">{selectedClip.fadeOut.toFixed(2)}s</span>
              </div>
              {(selectedClip.kind === 'video' || selectedClip.kind === 'audio') && (
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{tr.volume}</span>
                  <input
                    type="range"
                    min={-60}
                    max={12}
                    step={0.5}
                    value={selectedClip.gainDB}
                    onChange={(e) => onUpdateSelectedClip({ gainDB: Number(e.target.value) })}
                  />
                  <span className="param-val mono">{selectedClip.gainDB.toFixed(1)}dB</span>
                </div>
              )}
            </div>

            <InspectorEffects
              clip={selectedClip}
              grade={grade}
              language={language}
              scopeMode={scopeMode}
              onScopeModeChange={onScopeModeChange}
              onUpdateGrade={(patch) => onUpdateSelectedGrade(patch)}
              onUpdateClipLive={onUpdateSelectedClipLive}
              onCommit={onCommit}
            />
          </>
        )}
      </div>
    </aside>
  )
})

InspectorPane.displayName = 'InspectorPane'
