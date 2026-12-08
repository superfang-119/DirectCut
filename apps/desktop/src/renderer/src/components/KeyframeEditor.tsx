import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  evaluateKeyframes,
  getSegmentBezierHandles,
  KEYFRAME_PROPERTIES,
  type KeyframeEasingKind,
  type KeyframePropertyKey
} from '../../../shared/wave2Catalog'
import type { Clip, KeyframePoint } from '../types/project'

interface KeyframeEditorProps {
  clip: Clip
  language: string
  playheadSec: number
  onUpdateKeyframesLive: (next: Record<string, KeyframePoint[]> | undefined) => void
  onCommit: () => void
}

const SVG_W = 240
const SVG_H = 104
const PAD_L = 8
const PAD_R = 8
const PAD_T = 10
const PAD_B = 12
const PLOT_W = SVG_W - PAD_L - PAD_R
const PLOT_H = SVG_H - PAD_T - PAD_B

export const KeyframeEditor: React.FC<KeyframeEditorProps> = ({
  clip,
  language,
  playheadSec,
  onUpdateKeyframesLive,
  onCommit
}) => {
  const zh = language.toLowerCase().startsWith('zh')
  const [propKey, setPropKey] = useState<KeyframePropertyKey>('scale')
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragCleanupRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    dragCleanupRef.current?.()
    dragCleanupRef.current = null
    setSelectedIdx(null)
  }, [clip.id, propKey])

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.()
      dragCleanupRef.current = null
    }
  }, [])

  const propDef = useMemo(
    () => KEYFRAME_PROPERTIES.find((p) => p.id === propKey) ?? KEYFRAME_PROPERTIES[2],
    [propKey]
  )

  const points: KeyframePoint[] = useMemo(() => {
    const raw = clip.keyframes?.[propKey]
    if (!Array.isArray(raw)) return []
    return [...raw].sort((a, b) => a.time - b.time)
  }, [clip.keyframes, propKey])

  const dur = Math.max(0.1, clip.duration)
  const localTime = Math.max(0, Math.min(dur, playheadSec - clip.start))
  const currentVal = evaluateKeyframes(points, localTime, propDef.defaultValue)

  const toX = (t: number): number => PAD_L + (Math.max(0, Math.min(dur, t)) / dur) * PLOT_W
  const toY = (v: number): number => {
    const span = Math.max(1e-6, propDef.max - propDef.min)
    const n = Math.max(0, Math.min(1, (v - propDef.min) / span))
    return PAD_T + (1 - n) * PLOT_H
  }
  const fromX = (px: number): number => Math.max(0, Math.min(dur, ((px - PAD_L) / PLOT_W) * dur))
  const fromY = (py: number): number => {
    const n = Math.max(0, Math.min(1, 1 - (py - PAD_T) / PLOT_H))
    return propDef.min + n * (propDef.max - propDef.min)
  }

  const writeTrack = (nextPts: KeyframePoint[], commitNow = false): KeyframePoint[] => {
    const sorted = [...nextPts].sort((a, b) => a.time - b.time)
    const nextMap: Record<string, KeyframePoint[]> = { ...(clip.keyframes ?? {}) }
    if (sorted.length === 0) {
      delete nextMap[propKey]
    } else {
      nextMap[propKey] = sorted
    }
    onUpdateKeyframesLive(Object.keys(nextMap).length > 0 ? nextMap : undefined)
    if (commitNow) onCommit()
    return sorted
  }

  const handleAddOrUpdateAtPlayhead = (): void => {
    const t = Number(localTime.toFixed(3))
    const val = Number(currentVal.toFixed(3))
    const idx = points.findIndex((p) => Math.abs(p.time - t) < 0.04)
    if (idx >= 0) {
      const copy = points.map((p, i) => (i === idx ? { ...p, value: val } : p))
      writeTrack(copy, true)
      setSelectedIdx(idx)
      return
    }
    const next = [...points, { time: t, value: val, easing: 'ease_in_out' as KeyframeEasingKind }].sort(
      (a, b) => a.time - b.time
    )
    writeTrack(next, true)
    setSelectedIdx(next.findIndex((p) => Math.abs(p.time - t) < 1e-4))
  }

  const handleDeleteSelected = (): void => {
    if (selectedIdx === null || !points[selectedIdx]) return
    const next = points.filter((_, i) => i !== selectedIdx)
    writeTrack(next, true)
    setSelectedIdx(next.length > 0 ? Math.min(selectedIdx, next.length - 1) : null)
  }

  const curvePath = useMemo(() => {
    if (points.length === 0) return ''
    const samples = 64
    const cmds: string[] = []
    for (let i = 0; i <= samples; i++) {
      const t = (dur * i) / samples
      const v = evaluateKeyframes(points, t, propDef.defaultValue)
      cmds.push(`${i === 0 ? 'M' : 'L'}${toX(t).toFixed(1)},${toY(v).toFixed(1)}`)
    }
    return cmds.join(' ')
  }, [points, dur, propDef])

  const startDragPoint = (idx: number) => (e: React.PointerEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    dragCleanupRef.current?.()
    setSelectedIdx(idx)
    const svg = svgRef.current
    if (!svg || !points[idx]) return
    const rect = svg.getBoundingClientRect()
    const basePoints = points.map((pt) => ({ ...pt }))
    const activeClipId = clip.id
    let draggedObj = basePoints[idx]
    let moved = false
    const move = (ev: PointerEvent): void => {
      if (activeClipId !== clip.id) return
      moved = true
      const px = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * SVG_W
      const py = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * SVG_H
      const nt = Number(fromX(px).toFixed(3))
      const nv = Number(fromY(py).toFixed(3))
      draggedObj = { ...draggedObj, time: nt, value: nv }
      const next = basePoints.map((pt, i) => (i === idx ? draggedObj : pt))
      const sorted = writeTrack(next, false)
      const nextSel = sorted.indexOf(draggedObj)
      if (nextSel >= 0) setSelectedIdx(nextSel)
    }
    const finish = (commit: boolean): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      dragCleanupRef.current = null
      if (commit && moved) onCommit()
    }
    const onUp = (): void => finish(true)
    const onCancel = (): void => finish(false)
    dragCleanupRef.current = () => finish(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const startDragHandle = (segIdx: number, side: 'out' | 'in') => (e: React.PointerEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    dragCleanupRef.current?.()
    const a = points[segIdx]
    const b = points[segIdx + 1]
    const svg = svgRef.current
    if (!a || !b || !svg) return
    const rect = svg.getBoundingClientRect()
    const basePoints = points.map((pt) => ({ ...pt }))
    // Preserve existing segment Bezier equivalents so upgrading ease_in/ease_out/ease_in_out -> bezier never snaps the opposite handle
    const { p1: origP1, p2: origP2 } = getSegmentBezierHandles(a, b)
    const dt = Math.max(1e-4, b.time - a.time)
    const dv = b.value - a.value
    let moved = false
    const move = (ev: PointerEvent): void => {
      moved = true
      const px = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * SVG_W
      const py = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * SVG_H
      const t = fromX(px)
      const v = fromY(py)
      const hx = Number(Math.max(0.02, Math.min(0.98, (t - a.time) / dt)).toFixed(3))
      const hy = Math.abs(dv) > 1e-4 ? Number(Math.max(-0.5, Math.min(1.5, (v - a.value) / dv)).toFixed(3)) : 0.5
      const next = basePoints.map((pt, i) => {
        if (side === 'out' && i === segIdx) {
          return { ...pt, easing: 'bezier' as KeyframeEasingKind, handleOut: [hx, hy] as [number, number] }
        }
        if (side === 'out' && i === segIdx + 1) {
          return { ...pt, handleIn: pt.handleIn ?? ([origP2[0], origP2[1]] as [number, number]) }
        }
        if (side === 'in' && i === segIdx) {
          return {
            ...pt,
            easing: 'bezier' as KeyframeEasingKind,
            handleOut: pt.handleOut ?? ([origP1[0], origP1[1]] as [number, number])
          }
        }
        if (side === 'in' && i === segIdx + 1) {
          return { ...pt, handleIn: [hx, hy] as [number, number] }
        }
        return pt
      })
      writeTrack(next, false)
    }
    const finish = (commit: boolean): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      dragCleanupRef.current = null
      if (commit && moved) onCommit()
    }
    const onUp = (): void => finish(true)
    const onCancel = (): void => finish(false)
    dragCleanupRef.current = () => finish(false)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  const selPt = selectedIdx !== null ? points[selectedIdx] ?? null : null
  const activeCountAll = Object.values(clip.keyframes ?? {}).reduce(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  )

  return (
    <div className="kf-editor" data-testid="keyframe-editor">
      <div className="kf-toolbar">
        <select
          className="search-box"
          style={{ margin: 0, height: 22, fontSize: 10.5, flex: 1, padding: '0 4px' }}
          value={propKey}
          onChange={(e) => {
            setPropKey(e.target.value as KeyframePropertyKey)
            setSelectedIdx(null)
          }}
        >
          {KEYFRAME_PROPERTIES.map((p) => {
            const cnt = clip.keyframes?.[p.id]?.length ?? 0
            return (
              <option key={p.id} value={p.id}>
                {zh ? p.nameZh : p.nameEn}
                {cnt > 0 ? ` (${cnt})` : ''}
              </option>
            )
          })}
        </select>
        <button
          type="button"
          className="tool-btn active"
          style={{ height: 22, fontSize: 10, padding: '0 6px' }}
          onClick={handleAddOrUpdateAtPlayhead}
          title={zh ? '在当前播放头添加/更新关键帧' : 'Add or update keyframe at playhead'}
        >
          ◆ +KF
        </button>
        {points.length > 0 && (
          <button
            type="button"
            className="tool-btn"
            style={{ height: 22, fontSize: 10, padding: '0 5px', color: '#ff6b5b' }}
            onClick={() => {
              writeTrack([], true)
              setSelectedIdx(null)
            }}
            title={zh ? '清空该属性全部关键帧' : 'Clear property keyframes'}
          >
            ×
          </button>
        )}
      </div>

      <svg ref={svgRef} viewBox={`0 0 ${SVG_W} ${SVG_H}`} className="kf-svg">
        {/* Horizontal guide lines */}
        <line x1={PAD_L} y1={PAD_T} x2={SVG_W - PAD_R} y2={PAD_T} stroke="rgba(255,255,255,0.08)" />
        <line x1={PAD_L} y1={PAD_T + PLOT_H * 0.5} x2={SVG_W - PAD_R} y2={PAD_T + PLOT_H * 0.5} stroke="rgba(255,255,255,0.08)" strokeDasharray="2 2" />
        <line x1={PAD_L} y1={SVG_H - PAD_B} x2={SVG_W - PAD_R} y2={SVG_H - PAD_B} stroke="rgba(255,255,255,0.08)" />

        {/* Playhead vertical cursor */}
        <line
          x1={toX(localTime)}
          y1={PAD_T - 2}
          x2={toX(localTime)}
          y2={SVG_H - PAD_B + 2}
          stroke="rgba(245, 197, 66, 0.72)"
          strokeWidth={1}
        />

        {/* Evaluated cubic Bezier curve */}
        {curvePath && (
          <path d={curvePath} fill="none" stroke="var(--accent)" strokeWidth={1.8} strokeLinejoin="round" />
        )}

        {/* Bezier control handles for selected segment */}
        {selectedIdx !== null && points[selectedIdx] && points[selectedIdx + 1] && (() => {
          const a = points[selectedIdx]
          const b = points[selectedIdx + 1]
          const { p1, p2 } = getSegmentBezierHandles(a, b)
          const dt = b.time - a.time
          const dv = b.value - a.value
          const h1x = toX(a.time + p1[0] * dt)
          const h1y = toY(a.value + p1[1] * dv)
          const h2x = toX(a.time + p2[0] * dt)
          const h2y = toY(a.value + p2[1] * dv)
          return (
            <g>
              <line x1={toX(a.time)} y1={toY(a.value)} x2={h1x} y2={h1y} stroke="#38bdf8" strokeWidth={1} strokeDasharray="2 2" />
              <line x1={toX(b.time)} y1={toY(b.value)} x2={h2x} y2={h2y} stroke="#38bdf8" strokeWidth={1} strokeDasharray="2 2" />
              <circle
                cx={h1x}
                cy={h1y}
                r={3.8}
                fill="#0b1118"
                stroke="#38bdf8"
                strokeWidth={1.5}
                style={{ cursor: 'grab' }}
                onPointerDown={startDragHandle(selectedIdx, 'out')}
              />
              <circle
                cx={h2x}
                cy={h2y}
                r={3.8}
                fill="#0b1118"
                stroke="#38bdf8"
                strokeWidth={1.5}
                style={{ cursor: 'grab' }}
                onPointerDown={startDragHandle(selectedIdx, 'in')}
              />
            </g>
          )
        })()}

        {/* Keyframe diamond points */}
        {points.map((pt, idx) => {
          const cx = toX(pt.time)
          const cy = toY(pt.value)
          const active = idx === selectedIdx
          return (
            <rect
              key={`${idx}-${pt.time}`}
              x={cx - 4}
              y={cy - 4}
              width={8}
              height={8}
              transform={`rotate(45 ${cx} ${cy})`}
              fill={active ? '#f5c542' : 'var(--accent)'}
              stroke="#0a0c10"
              strokeWidth={1.2}
              style={{ cursor: 'grab' }}
              onPointerDown={startDragPoint(idx)}
            />
          )
        })}
      </svg>

      <div className="kf-meta mono">
        <span>
          @{localTime.toFixed(2)}s = {currentVal.toFixed(2)}
          {propDef.unit}
        </span>
        <span>
          {zh ? `共 ${activeCountAll} 帧` : `${activeCountAll} total`}
        </span>
      </div>

      {selPt && selectedIdx !== null && (
        <div className="kf-selected-bar">
          <select
            className="search-box"
            style={{ margin: 0, height: 20, fontSize: 10, flex: 1, padding: '0 4px' }}
            value={selPt.easing ?? 'linear'}
            onChange={(e) => {
              const easing = e.target.value as KeyframeEasingKind
              const next = points.map((p, i) => (i === selectedIdx ? { ...p, easing } : p))
              writeTrack(next, true)
            }}
          >
            <option value="linear">{zh ? '线性 Linear' : 'Linear'}</option>
            <option value="ease_in">{zh ? '缓入 Ease In' : 'Ease In'}</option>
            <option value="ease_out">{zh ? '缓出 Ease Out' : 'Ease Out'}</option>
            <option value="ease_in_out">{zh ? '缓入缓出 Ease In-Out' : 'Ease In-Out'}</option>
            <option value="bezier">{zh ? '自定义贝塞尔 Bezier' : 'Cubic Bezier'}</option>
          </select>
          <input
            type="number"
            className="inspector-input mono"
            style={{ width: 60, height: 20, fontSize: 10 }}
            step={propDef.step}
            min={propDef.min}
            max={propDef.max}
            value={Number(selPt.value.toFixed(3))}
            onChange={(e) => {
              const val = Math.max(propDef.min, Math.min(propDef.max, Number(e.target.value) || 0))
              const next = points.map((p, i) => (i === selectedIdx ? { ...p, value: val } : p))
              writeTrack(next, false)
            }}
            onBlur={onCommit}
          />
          <button
            type="button"
            className="tool-btn"
            style={{ height: 20, fontSize: 10, padding: '0 5px', color: '#ff6b5b' }}
            onClick={handleDeleteSelected}
            title={zh ? '删除选中关键帧' : 'Delete selected keyframe'}
          >
            {zh ? '删' : 'Del'}
          </button>
        </div>
      )}
    </div>
  )
}
