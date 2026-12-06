import React, { useEffect, useRef, useState } from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type {
  ChromaKey,
  Clip,
  ClipMask,
  ClipTransform,
  ColorGrade,
  HueSaturation,
  LevelsAdjust,
  ScopeMode,
  SpeedRamp,
  VideoScopesData,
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
  language: AppLanguage
  histogram64: number[]
  scopes: VideoScopesData | null
  scopeMode: ScopeMode
  onScopeModeChange: (mode: ScopeMode) => void
  onUpdateGrade: (patch: Partial<ColorGrade>) => void
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onCommit: () => void
}

export const InspectorEffects: React.FC<InspectorEffectsProps> = ({
  clip,
  grade,
  language,
  histogram64,
  scopes,
  scopeMode,
  onScopeModeChange,
  onUpdateGrade,
  onUpdateClipLive,
  onCommit
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const [hueRange, setHueRange] = useState<string>('master')
  const scopeCanvasRef = useRef<HTMLCanvasElement>(null)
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

  const maxHist = Math.max(0.001, ...(scopes?.histogram64 ?? histogram64))

  // Draw 3-in-1 real-time Video Scope canvas (Histogram | Luma Waveform | RGB Parade)
  useEffect(() => {
    const canvas = scopeCanvasRef.current
    if (!canvas || !isVisual) return
    const dpr = window.devicePixelRatio || 1
    const cssW = canvas.clientWidth || 280
    const cssH = canvas.clientHeight || 76
    const tw = Math.max(1, Math.round(cssW * dpr))
    const th = Math.max(1, Math.round(cssH * dpr))
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw
      canvas.height = th
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssW, cssH)

    // Subtle darkroom graticule (0 / 50 / 100 IRE)
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = 1
    for (const frac of [0.25, 0.5, 0.75]) {
      const gy = Math.round(cssH * frac) + 0.5
      ctx.beginPath()
      ctx.moveTo(0, gy)
      ctx.lineTo(cssW, gy)
      ctx.stroke()
    }

    if (scopeMode === 'histogram') {
      const bins = scopes?.histogram64?.length === 64 ? scopes.histogram64 : histogram64.length === 64 ? histogram64 : new Array(64).fill(0.05)
      const bw = cssW / 64
      ctx.fillStyle = levels.on ? 'rgba(242,242,240,0.72)' : 'rgba(180,180,176,0.44)'
      for (let i = 0; i < 64; i++) {
        const bh = Math.max(1, (bins[i] / maxHist) * (cssH - 6))
        ctx.fillRect(i * bw, cssH - bh, Math.max(1, bw - 0.7), bh)
      }
      if (levels.on) {
        ctx.fillStyle = '#ff6b4a'
        ctx.fillRect((levels.black / 255) * cssW, 0, 1.5, cssH)
        ctx.fillStyle = '#ffffff'
        ctx.fillRect((levels.white / 255) * cssW, 0, 1.5, cssH)
      }
      return
    }

    if (!scopes) return
    const { cols, rows } = scopes

    if (scopeMode === 'waveform') {
      const cw = cssW / cols
      const ch = cssH / rows
      for (let ry = 0; ry < rows; ry++) {
        const py = cssH - (ry + 1) * ch
        const rowOff = ry * cols
        for (let cx = 0; cx < cols; cx++) {
          const val = scopes.waveformLuma[rowOff + cx]
          if (val === 0) continue
          const a = Math.min(1, val / 255)
          ctx.fillStyle = `rgba(116, 232, 168, ${(0.18 + a * 0.82).toFixed(2)})`
          ctx.fillRect(cx * cw, py, Math.ceil(cw), Math.ceil(ch))
        }
      }
      return
    }

    // RGB Parade: 3 side-by-side channel columns
    const gap = 4
    const panelW = (cssW - gap * 2) / 3
    const panels: Array<{ grid: Uint8Array; color: [number, number, number]; offsetX: number }> = [
      { grid: scopes.paradeR, color: [255, 86, 76], offsetX: 0 },
      { grid: scopes.paradeG, color: [98, 224, 136], offsetX: panelW + gap },
      { grid: scopes.paradeB, color: [86, 168, 255], offsetX: (panelW + gap) * 2 }
    ]
    const cw = panelW / cols
    const ch = cssH / rows
    for (const p of panels) {
      const [cr, cg, cb] = p.color
      for (let ry = 0; ry < rows; ry++) {
        const py = cssH - (ry + 1) * ch
        const rowOff = ry * cols
        for (let cx = 0; cx < cols; cx++) {
          const val = p.grid[rowOff + cx]
          if (val === 0) continue
          const a = Math.min(1, val / 255)
          ctx.fillStyle = `rgba(${cr},${cg},${cb},${(0.18 + a * 0.82).toFixed(2)})`
          ctx.fillRect(p.offsetX + cx * cw, py, Math.max(1, Math.ceil(cw)), Math.max(1, Math.ceil(ch)))
        }
      }
    }
  }, [isVisual, scopeMode, scopes, histogram64, maxHist, levels.on, levels.black, levels.white])

  return (
    <>
      {isVisual && (
        <>
          {/* Look & .cube 3D LUT */}
          <div>
            <div className="section-label" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{ex.secLookLut}</span>
              <div style={{ display: 'flex', gap: 3 }}>
                {grade.look && (
                  <button
                    className="tool-btn"
                    style={{ height: 18, fontSize: 10, padding: '0 6px', color: '#ff6b5b' }}
                    onClick={() => {
                      onUpdateGrade({ look: undefined })
                      onCommit()
                    }}
                    title="Clear active Look / .cube LUT"
                  >
                    ×
                  </button>
                )}
                <button className="tool-btn" style={{ height: 18, fontSize: 10, padding: '0 6px' }} onClick={() => void handlePickCube()}>
                  +.cube
                </button>
              </div>
            </div>
            <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblLook}</span>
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
                <option value="">{ex.lblNoneRec709}</option>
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
                <span style={{ color: 'var(--text-dim)' }}>{ex.lblIntensity}</span>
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

          {/* Levels + 3-in-1 Live Video Scopes (Histogram / Luma Waveform / RGB Parade) */}
          <div>
            <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{ex.secScopesLevels}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div className="scope-mode-tabs">
                  {(
                    [
                      ['histogram', ex.tabHist],
                      ['waveform', ex.tabWave],
                      ['parade', ex.tabParade]
                    ] as const
                  ).map(([modeId, label]) => (
                    <button
                      key={modeId}
                      type="button"
                      className={`scope-tab-btn ${scopeMode === modeId ? 'active' : ''}`}
                      onClick={() => onScopeModeChange(modeId)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={levels.on}
                    onChange={(e) => {
                      updateLevels({ on: e.target.checked })
                      onCommit()
                    }}
                  />
                  Lv
                </label>
              </div>
            </div>
            <div className="scope-canvas-box" title="Live GPU Video Scopes (Histogram / Luma Waveform / RGB Parade)">
              <canvas ref={scopeCanvasRef} className="scope-canvas" />
            </div>
            {scopes && (
              <div className="scope-stats-bar mono">
                <span>Y {Math.round(scopes.stats.meanLuma * 100)}%</span>
                <span>Blk {scopes.stats.clippedBlackPct.toFixed(1)}%</span>
                <span>Wht {scopes.stats.clippedWhitePct.toFixed(1)}%</span>
                <span style={{ color: scopes.stats.colorCast === 'Neutral' ? 'var(--text-dim)' : 'var(--snap)' }}>
                  {scopes.stats.colorCast}
                </span>
              </div>
            )}
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblBlack}</span>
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
              <span style={{ color: 'var(--text-dim)' }}>{tr.midtones}</span>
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
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblWhite}</span>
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
              <span>{ex.secHueSat}</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={hueSat.on}
                  onChange={(e) => {
                    onUpdateClipLive({ hueSaturation: { ...hueSat, on: e.target.checked } })
                    onCommit()
                  }}
                />
                {ex.lblOn}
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
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblHue}</span>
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
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblSat}</span>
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
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblLight}</span>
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
              <span>{ex.secChromaKey}</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={chroma.on}
                  onChange={(e) => {
                    updateChroma({ on: e.target.checked })
                    onCommit()
                  }}
                />
                {ex.lblOn}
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
                    {ex.lblGreenScreen}
                  </button>
                  <button
                    className={`tool-btn ${chroma.blue ? 'active' : ''}`}
                    style={{ flex: 1, height: 22, fontSize: 11 }}
                    onClick={() => {
                      updateChroma({ blue: true })
                      onCommit()
                    }}
                  >
                    {ex.lblBlueScreen}
                  </button>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblThreshold}</span>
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
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblFeather}</span>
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
              <span>{ex.secMask}</span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={mask.on}
                  onChange={(e) => {
                    updateMask({ on: e.target.checked })
                    onCommit()
                  }}
                />
                {ex.lblOn}
              </label>
            </div>
            {mask.on && (
              <>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblWidth}</span>
                  <input type="range" min={0.05} max={1.5} step={0.01} value={mask.width} onChange={(e) => updateMask({ width: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.width * 100)}%</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblHeight}</span>
                  <input type="range" min={0.05} max={1.5} step={0.01} value={mask.height} onChange={(e) => updateMask({ height: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.height * 100)}%</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblCorners}</span>
                  <input type="range" min={0} max={100} step={1} value={mask.corners} onChange={(e) => updateMask({ corners: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.corners)}%</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblFeather}</span>
                  <input type="range" min={0} max={150} step={1} value={mask.feather} onChange={(e) => updateMask({ feather: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.feather)}</span>
                </div>
                <div className="param-row">
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblShadow}</span>
                  <input type="range" min={0} max={100} step={1} value={mask.shadow} onChange={(e) => updateMask({ shadow: Number(e.target.value) })} onMouseUp={onCommit} />
                  <span className="param-val mono">{Math.round(mask.shadow)}</span>
                </div>
              </>
            )}
          </div>

          {/* Transform + 76pt Zoom Curve */}
          <div>
            <div className="section-label" style={{ marginBottom: 6 }}>{ex.secTransformZoom}</div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblScale}</span>
              <input type="range" min={0.1} max={4} step={0.02} value={tf.scale} onChange={(e) => updateTransform({ scale: Number(e.target.value) })} onMouseUp={onCommit} />
              <span className="param-val mono">{tf.scale.toFixed(2)}×</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosX}</span>
              <input type="range" min={-1} max={1} step={0.01} value={tf.x} onChange={(e) => updateTransform({ x: Number(e.target.value) })} onMouseUp={onCommit} />
              <span className="param-val mono">{tf.x.toFixed(2)}</span>
            </div>
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosY}</span>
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
              <>
                <div className="param-row" style={{ gridTemplateColumns: '64px 1fr 48px' }}>
                  <span style={{ color: 'var(--text-dim)' }}>{ex.lblFrom}</span>
                  <input
                    type="range"
                    min={0.5}
                    max={2.5}
                    step={0.02}
                    value={zoom.from ?? 1.0}
                    onChange={(e) => updateTransform({ zoom: { ...zoom, from: Number(e.target.value) } })}
                    onMouseUp={onCommit}
                  />
                  <span className="param-val mono">{(zoom.from ?? 1.0).toFixed(2)}×</span>
                </div>
                <div className="inspector-subrow" style={{ marginBottom: 4 }}>
                  <label className="inspector-check">
                    <input
                      type="checkbox"
                      checked={zoom.smooth}
                      onChange={(e) => {
                        updateTransform({ zoom: { ...zoom, smooth: e.target.checked } })
                        onCommit()
                      }}
                    />
                    <span>{ex.lblSmoothEase}</span>
                  </label>
                </div>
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
              </>
            )}
          </div>
        </>
      )}

      {/* Speed & 76pt SpeedRamp Curve + WSOLA Pitch Preservation */}
      {(clip.kind === 'video' || clip.kind === 'audio') && (
        <div>
          <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{ex.secSpeedRamp}</span>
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
              {ex.lblRamp}
            </label>
          </div>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.lblSpeed}</span>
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
          <div className="inspector-subrow" style={{ marginTop: 4, marginBottom: 4 }}>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={clip.preservePitch !== false}
                onChange={(e) => {
                  onUpdateClipLive({ preservePitch: e.target.checked })
                  onCommit()
                }}
              />
              <span>{ex.lblPreservePitch}</span>
            </label>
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

      {/* Voice Isolation (Ephraim-Malah MMSE-LSA + DeepFilterNet3 Hook) */}
      {hasAudio && (
        <div>
          <div className="section-label" style={{ marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>{ex.secVoiceIso}</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={voiceIso.on}
                onChange={(e) => {
                  onUpdateClipLive({ voiceIsolation: { ...voiceIso, on: e.target.checked } })
                  onCommit()
                }}
              />
              {ex.lblOn}
            </label>
          </div>
          {voiceIso.on && (
            <div className="param-row">
              <span style={{ color: 'var(--text-dim)' }}>{ex.lblAmount}</span>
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
