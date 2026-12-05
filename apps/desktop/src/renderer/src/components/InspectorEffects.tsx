import React, { useState } from 'react'
import type {
  ChromaKey,
  Clip,
  ClipMask,
  ClipTransform,
  ColorGrade,
  HueSaturation,
  LevelsAdjust,
  SpeedRamp,
  VoiceIsolation
} from '../types/project'
import { CurveEditor, type CurveHandle } from './CurveEditor'

const BUILTIN_LOOKS = [
  'Warm film',
  'Golden hour',
  'Film print',
  'Teal and orange',
  'Pastel',
  'Bleach bypass',
  'Mono',
  'Cool night'
]

const HUE_RANGES = [
  { id: 'master', label: 'All' },
  { id: 'reds', label: 'R' },
  { id: 'yellows', label: 'Y' },
  { id: 'greens', label: 'G' },
  { id: 'cyans', label: 'C' },
  { id: 'blues', label: 'B' },
  { id: 'magentas', label: 'M' }
]

interface InspectorEffectsProps {
  clip: Clip
  grade: ColorGrade
  histogram64: number[]
  onUpdateGrade: (patch: Partial<ColorGrade>) => void
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onCommit: () => void
}

export const InspectorEffects: React.FC<InspectorEffectsProps> = ({
  clip,
  grade,
  histogram64,
  onUpdateGrade,
  onUpdateClipLive,
  onCommit
}) => {
  const [hueRange, setHueRange] = useState<string>('master')
  const isVisual = clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'solid'
  const hasAudio = clip.kind === 'video' || clip.kind === 'audio'

  const isCustomCube = Boolean(grade.look && !BUILTIN_LOOKS.includes(grade.look))
  const levels: LevelsAdjust = clip.levels ?? { on: false, black: 0, white: 255, midtones: 0.5 }
  const hueSat: HueSaturation = clip.hueSaturation ?? { on: false, shifts: {} }
  const activeShift = hueSat.shifts[hueRange] ?? { hue: 0, saturation: 0, lightness: 0 }
  const chroma: ChromaKey = clip.greenScreen ?? { on: false, blue: false, threshold: 40, feather: 10 }
  const mask: ClipMask = clip.mask ?? {
    on: false,
    x: 0.5,
    y: 0.5,
    width: 0.65,
    height: 0.65,
    feather: 12,
    corners: 16,
    shadow: 20
  }
  const tf: ClipTransform = clip.transform ?? { scale: 1, x: 0, y: 0 }
  const voiceIso: VoiceIsolation = clip.voiceIsolation ?? { on: false, amount: 85 }

  const updateHueShift = (patch: Partial<{ hue: number; saturation: number; lightness: number }>): void => {
    const nextShift = { ...activeShift, ...patch }
    const nextShifts = { ...hueSat.shifts, [hueRange]: nextShift }
    onUpdateClipLive({ hueSaturation: { on: true, shifts: nextShifts } })
  }

  const updateLevels = (patch: Partial<LevelsAdjust>): void => {
    const next = { ...levels, ...patch }
    if (next.white <= next.black) next.white = Math.min(255, next.black + 1)
    onUpdateClipLive({ levels: next })
  }

  const updateMask = (patch: Partial<ClipMask>): void => {
    onUpdateClipLive({ mask: { ...mask, ...patch } })
  }

  const updateChroma = (patch: Partial<ChromaKey>): void => {
    onUpdateClipLive({ greenScreen: { ...chroma, ...patch } })
  }

  const updateTransform = (patch: Partial<ClipTransform>): void => {
    onUpdateClipLive({ transform: { ...tf, ...patch } })
  }

  const handlePickCube = async (): Promise<void> => {
    const path = await window.openEditroom?.openCubeDialog()
    if (path) {
      onUpdateGrade({ look: path, lookIntensity: grade.lookIntensity || 1 })
      onCommit()
    }
  }

  // ZoomMove 76pt curve handles
  const zoom = tf.zoom
  const zoomHandles: CurveHandle[] = zoom
    ? [
        { id: 'p1', x: zoom.p1 / Math.max(0.05, clip.duration), y: zoom.mode === 'out' ? 0.85 : 0.15 },
        { id: 'p2', x: zoom.p2 / Math.max(0.05, clip.duration), y: 0.85 },
        { id: 'p3', x: zoom.p3 / Math.max(0.05, clip.duration), y: zoom.mode === 'in' ? 0.85 : 0.85 },
        { id: 'p4', x: zoom.p4 / Math.max(0.05, clip.duration), y: zoom.mode === 'in' ? 0.85 : 0.15 }
      ]
    : []

  // SpeedRamp 76pt curve handles (normalized against 0.25x .. 4.0x)
  const ramp = clip.ramp
  const speedToNorm = (sp: number): number => Math.max(0, Math.min(1, (sp - 0.25) / 3.75))
  const normToSpeed = (ny: number): number => Math.round((0.25 + ny * 3.75) * 20) / 20
  const rampSpan = Math.max(0.1, clip.duration * Math.max(0.25, clip.speed))
  const rampHandles: CurveHandle[] = ramp
    ? [
        { id: 'inFrom', x: Math.min(1, Math.max(0, (ramp.inFrom - clip.sourceStart) / rampSpan)), y: speedToNorm(ramp.startSpeed) },
        { id: 'inTo', x: Math.min(1, Math.max(0, (ramp.inTo - clip.sourceStart) / rampSpan)), y: speedToNorm(clip.speed) },
        { id: 'outFrom', x: Math.min(1, Math.max(0, (ramp.outFrom - clip.sourceStart) / rampSpan)), y: speedToNorm(clip.speed) },
        { id: 'outTo', x: Math.min(1, Math.max(0, (ramp.outTo - clip.sourceStart) / rampSpan)), y: speedToNorm(ramp.endSpeed) }
      ]
    : []

  const maxHist = Math.max(0.001, ...histogram64)

  return (
    <>
      {isVisual && (
        <>
          {/* Look & .cube 3D LUT */}
          <div>
            <div className="section-label" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between' }}>
              <span>LOOK &amp; 3D LUT</span>
              <button className="tool-btn" style={{ height: 18, fontSize: 10, padding: '0 6px' }} onClick={() => void handlePickCube()}>
                +.cube
              </button>
            </div>
            <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>Look</span>
              <select
                className="search-box"
                style={{ margin: 0, height: 24, fontSize: 11 }}
                value={isCustomCube ? '__cube__' : (grade.look ?? '')}
                onChange={(e) => {
                  const val = e.target.value
                  if (val === '__cube__') return
                  onUpdateGrade({ look: val || undefined })
                  onCommit()
                }}
              >
                <option value="">None (Rec.709)</option>
                {BUILTIN_LOOKS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
                {isCustomCube && (
                  <option value="__cube__">
                    LUT: {grade.look?.split(/[\\/]/).pop()}
                  </option>
                )}
              </select>
            </div>
            {grade.look && (
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>Intensity</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={grade.lookIntensity}
                  onChange={(e) => onUpdateGrade({ lookIntensity: Number(e.target.value) })}
                  onMouseUp={onCommit}
                />
                <span className="param-val mono">{Math.round(grade.lookIntensity * 100)}%</span>
              </div>
            )}
          </div>

          {/* Levels + Live 64-bin Histogram */}
          <div>
            <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>LEVELS (64-BIN)</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={levels.on}
                  onChange={(e) => {
                    updateLevels({ on: e.target.checked })
                    onCommit()
                  }}
                />
                On
              </label>
            </div>
            <div
              style={{
                height: 46,
                borderRadius: 5,
                background: 'var(--field)',
                border: '1px solid var(--stroke)',
                display: 'flex',
                alignItems: 'flex-end',
                gap: 1,
                padding: '4px 3px 0',
                marginBottom: 6,
                position: 'relative',
                overflow: 'hidden'
              }}
              title="Live 64-bin Rec.709 luma histogram from GPU compositor"
            >
              {(histogram64.length === 64 ? histogram64 : new Array(64).fill(0.05)).map((v, idx) => (
                <div
                  key={idx}
                  style={{
                    flex: 1,
                    height: `${Math.max(4, Math.round((v / maxHist) * 100))}%`,
                    background: 'var(--text-dim)',
                    opacity: levels.on ? 0.72 : 0.3,
                    borderRadius: '1px 1px 0 0'
                  }}
                />
              ))}
              {levels.on && (
                <>
                  <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${(levels.black / 255) * 100}%`, width: 1, background: '#ff6b4a' }} />
                  <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${(levels.white / 255) * 100}%`, width: 1, background: '#ffffff' }} />
                </>
              )}
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Black</span>
              <input
                type="range"
                min={0}
                max={240}
                step={1}
                value={levels.black}
                onChange={(e) => updateLevels({ on: true, black: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{Math.round(levels.black)}</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Midtones</span>
              <input
                type="range"
                min={0.05}
                max={0.95}
                step={0.01}
                value={levels.midtones}
                onChange={(e) => updateLevels({ on: true, midtones: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{levels.midtones.toFixed(2)}</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>White</span>
              <input
                type="range"
                min={15}
                max={255}
                step={1}
                value={levels.white}
                onChange={(e) => updateLevels({ on: true, white: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{Math.round(levels.white)}</span>
            </div>
          </div>

          {/* 7-Range Hue / Saturation */}
          <div>
            <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>HUE / SATURATION</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={hueSat.on}
                  onChange={(e) => {
                    onUpdateClipLive({ hueSaturation: { ...hueSat, on: e.target.checked } })
                    onCommit()
                  }}
                />
                On
              </label>
            </div>
            <div style={{ display: 'flex', gap: 3, marginBottom: 6 }}>
              {HUE_RANGES.map((r) => (
                <button
                  key={r.id}
                  className={`tool-btn ${hueRange === r.id ? 'active' : ''}`}
                  style={{ flex: 1, height: 20, fontSize: 10, padding: 0 }}
                  onClick={() => setHueRange(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Hue</span>
              <input
                type="range"
                min={-180}
                max={180}
                step={1}
                value={activeShift.hue}
                onChange={(e) => updateHueShift({ hue: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{Math.round(activeShift.hue)}°</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Sat</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={activeShift.saturation}
                onChange={(e) => updateHueShift({ saturation: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{Math.round(activeShift.saturation)}</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Light</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={activeShift.lightness}
                onChange={(e) => updateHueShift({ lightness: Number(e.target.value) })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{Math.round(activeShift.lightness)}</span>
            </div>
          </div>

          {/* Green / Blue Screen Chroma Key */}
          <div>
            <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>CHROMA KEY</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={chroma.on}
                  onChange={(e) => {
                    updateChroma({ on: e.target.checked })
                    onCommit()
                  }}
                />
                On
              </label>
            </div>
            {chroma.on && (
              <>
                <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
                  <button
                    className={`tool-btn ${!chroma.blue ? 'active' : ''}`}
                    style={{ flex: 1, height: 22, fontSize: 11 }}
                    onClick={() => {
                      updateChroma({ blue: false })
                      onCommit()
                    }}
                  >
                    Green Screen
                  </button>
                  <button
                    className={`tool-btn ${chroma.blue ? 'active' : ''}`}
                    style={{ flex: 1, height: 22, fontSize: 11 }}
                    onClick={() => {
                      updateChroma({ blue: true })
                      onCommit()
                    }}
                  >
                    Blue Screen
                  </button>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>Threshold</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={chroma.threshold}
                    onChange={(e) => updateChroma({ threshold: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <span className="param-val mono">{Math.round(chroma.threshold)}</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>Feather</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={chroma.feather}
                    onChange={(e) => updateChroma({ feather: Number(e.target.value) })}
                    onMouseUp={onCommit}
                  />
                  <span className="param-val mono">{Math.round(chroma.feather)}</span>
                </div>
              </>
            )}
          </div>

          {/* Rounded Feather Mask */}
          <div>
            <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>MASK (SDF ROUNDED)</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={mask.on}
                  onChange={(e) => {
                    updateMask({ on: e.target.checked })
                    onCommit()
                  }}
                />
                On
              </label>
            </div>
            {mask.on && (
              <>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>Width</span>
                  <input type="range" min={0.05} max={1.5} step={0.01} value={mask.width} onChange={(e) => updateMask({ width: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.width * 100)}%</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>Height</span>
                  <input type="range" min={0.05} max={1.5} step={0.01} value={mask.height} onChange={(e) => updateMask({ height: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.height * 100)}%</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>Corners</span>
                  <input type="range" min={0} max={100} step={1} value={mask.corners} onChange={(e) => updateMask({ corners: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.corners)}%</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>Feather</span>
                  <input type="range" min={0} max={150} step={1} value={mask.feather} onChange={(e) => updateMask({ feather: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.feather)}</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>Shadow</span>
                  <input type="range" min={0} max={100} step={1} value={mask.shadow} onChange={(e) => updateMask({ shadow: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.shadow)}</span>
                </div>
              </>
            )}
          </div>

          {/* Transform + 76pt Zoom Curve */}
          <div>
            <div className="section-label" style={{ marginBottom: 6 }}>TRANSFORM &amp; ZOOM CURVE</div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Scale</span>
              <input type="range" min={0.1} max={4} step={0.02} value={tf.scale} onChange={(e) => updateTransform({ scale: Number(e.target.value) })} onMouseUp={onCommit} />
              <span className="param-val mono">{tf.scale.toFixed(2)}×</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Pos X</span>
              <input type="range" min={-1} max={1} step={0.01} value={tf.x} onChange={(e) => updateTransform({ x: Number(e.target.value) })} onMouseUp={onCommit} />
              <span className="param-val mono">{tf.x.toFixed(2)}</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Pos Y</span>
              <input type="range" min={-1} max={1} step={0.01} value={tf.y} onChange={(e) => updateTransform({ y: Number(e.target.value) })} onMouseUp={onCommit} />
              <span className="param-val mono">{tf.y.toFixed(2)}</span>
            </div>
            <div style={{ display: 'flex', gap: 3, margin: '6px 0' }}>
              {(['off', 'in', 'in_out', 'out'] as const).map((m) => (
                <button
                  key={m}
                  className={`tool-btn ${(zoom?.mode ?? 'off') === m ? 'active' : ''}`}
                  style={{ flex: 1, height: 20, fontSize: 10, padding: 0 }}
                  onClick={() => {
                    if (m === 'off') {
                      updateTransform({ zoom: undefined })
                    } else {
                      const d = Math.max(0.2, clip.duration)
                      const span = Math.min(d * 0.3, 1.5)
                      updateTransform({
                        scale: tf.scale <= 1.01 ? 1.35 : tf.scale,
                        zoom: {
                          mode: m,
                          from: 1.0,
                          p1: m === 'out' ? 0 : 0,
                          p2: m === 'out' ? 0 : span,
                          p3: m === 'in' ? d : Math.max(span, d - span),
                          p4: d,
                          smooth: true
                        }
                      })
                    }
                    onCommit()
                  }}
                >
                  {m === 'in_out' ? 'In/Out' : m.toUpperCase()}
                </button>
              ))}
            </div>
            {zoom && (
              <CurveEditor
                height={76}
                handles={zoomHandles}
                smooth={zoom.smooth}
                baselineY={0.15}
                yLabels={[`${tf.scale.toFixed(2)}×`, `${(zoom.from ?? 1).toFixed(2)}×`]}
                onChange={(id, nx) => {
                  const t = nx * clip.duration
                  const next = { ...zoom }
                  if (id === 'p1') next.p1 = Math.min(t, next.p2)
                  else if (id === 'p2') next.p2 = Math.max(next.p1, Math.min(t, next.p3))
                  else if (id === 'p3') next.p3 = Math.max(next.p2, Math.min(t, next.p4))
                  else if (id === 'p4') next.p4 = Math.max(next.p3, t)
                  updateTransform({ zoom: next })
                }}
                onCommit={onCommit}
              />
            )}
          </div>
        </>
      )}

      {/* Speed & 76pt SpeedRamp Curve */}
      {(clip.kind === 'video' || clip.kind === 'audio') && (
        <div>
          <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>SPEED &amp; RAMP</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={Boolean(ramp)}
                onChange={(e) => {
                  if (e.target.checked) {
                    const s0 = clip.sourceStart
                    const sr: SpeedRamp = {
                      inFrom: s0,
                      inTo: s0 + rampSpan * 0.25,
                      outFrom: s0 + rampSpan * 0.75,
                      outTo: s0 + rampSpan,
                      startSpeed: 1.0,
                      endSpeed: 1.0
                    }
                    onUpdateClipLive({ ramp: sr })
                  } else {
                    onUpdateClipLive({ ramp: undefined })
                  }
                  onCommit()
                }}
              />
              Ramp
            </label>
          </div>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>Speed</span>
            <input
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={clip.speed}
              onChange={(e) => onUpdateClipLive({ speed: Number(e.target.value) })}
              onMouseUp={onCommit}
            />
            <span className="param-val mono">{clip.speed.toFixed(2)}×</span>
          </div>
          {ramp && (
            <CurveEditor
              height={76}
              handles={rampHandles}
              smooth
              baselineY={speedToNorm(1.0)}
              yLabels={['4.0×', '0.25×']}
              onChange={(id, nx, ny) => {
                const srcT = clip.sourceStart + nx * rampSpan
                const sp = normToSpeed(ny)
                const next: SpeedRamp = { ...ramp }
                if (id === 'inFrom') {
                  next.inFrom = Math.min(srcT, next.inTo)
                  next.startSpeed = sp
                } else if (id === 'inTo') {
                  next.inTo = Math.max(next.inFrom, Math.min(srcT, next.outFrom))
                  onUpdateClipLive({ speed: sp, ramp: next })
                  return
                } else if (id === 'outFrom') {
                  next.outFrom = Math.max(next.inTo, Math.min(srcT, next.outTo))
                  onUpdateClipLive({ speed: sp, ramp: next })
                  return
                } else if (id === 'outTo') {
                  next.outTo = Math.max(next.outFrom, srcT)
                  next.endSpeed = sp
                }
                onUpdateClipLive({ ramp: next })
              }}
              onCommit={onCommit}
            />
          )}
        </div>
      )}

      {/* Voice Isolation (7-Stage Studio Vocal Polish) */}
      {hasAudio && (
        <div>
          <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>VOICE ISOLATION</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={voiceIso.on}
                onChange={(e) => {
                  onUpdateClipLive({ voiceIsolation: { ...voiceIso, on: e.target.checked } })
                  onCommit()
                }}
              />
              On
            </label>
          </div>
          {voiceIso.on && (
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>Amount</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={voiceIso.amount}
                onChange={(e) => onUpdateClipLive({ voiceIsolation: { on: true, amount: Number(e.target.value) } })}
                onMouseUp={onCommit}
              />
              <span className="param-val mono">{Math.round(voiceIso.amount)}%</span>
            </div>
          )}
        </div>
      )}
    </>
  )
}
