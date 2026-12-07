import React, { useMemo, useRef, useState } from 'react'
import { clampTransformOffsets, type Clip, type ClipMask, type ClipTransform } from '../types/project'

interface ViewerOverlayProps {
  width: number
  height: number
  selectedClip: Clip | null
  showGuides: boolean
  overlayEnabled: boolean
  onUpdateClipLive: (patch: Partial<Clip>) => void
  onCommit: () => void
  labels?: {
    guides: string
    overlay: string
    maskMode: string
    transformMode: string
    resetHint: string
  }
}

type DragKind =
  | { kind: 'text-move'; startX: number; startY: number; initX: number; initY: number }
  | { kind: 'tf-move'; startX: number; startY: number; initX: number; initY: number }
  | { kind: 'tf-scale'; startX: number; startY: number; cx: number; cy: number; initScale: number; initDist: number }
  | { kind: 'mask-move'; startX: number; startY: number; initX: number; initY: number; scale: number }
  | {
      kind: 'mask-resize'
      corner: 'nw' | 'ne' | 'sw' | 'se'
      startX: number
      startY: number
      initW: number
      initH: number
      scale: number
    }

const SNAP_EPS = 0.015

export const ViewerOverlay: React.FC<ViewerOverlayProps> = ({
  width,
  height,
  selectedClip,
  showGuides,
  overlayEnabled,
  onUpdateClipLive,
  onCommit,
  labels
}) => {
  const [preferMask, setPreferMask] = useState(true)
  const [snapState, setSnapState] = useState<{ cx: boolean; cy: boolean }>({ cx: false, cy: false })
  const [squareSnap, setSquareSnap] = useState(false)
  const [hudBadge, setHudBadge] = useState<string>('')
  const dragRef = useRef<DragKind | null>(null)

  const clip = selectedClip
  const isText = clip?.kind === 'text'
  const isVisual = clip ? clip.kind === 'video' || clip.kind === 'image' || clip.kind === 'solid' : false
  const hasMask = Boolean(isVisual && clip?.mask?.on)
  const activeMode: 'none' | 'text' | 'mask' | 'transform' = !overlayEnabled || !clip
    ? 'none'
    : isText
      ? 'text'
      : hasMask && preferMask
        ? 'mask'
        : isVisual
          ? 'transform'
          : 'none'

  const tf: ClipTransform = useMemo(
    () => clip?.transform ?? { scale: 1, x: 0, y: 0 },
    [clip?.transform]
  )
  const mask: ClipMask = useMemo(
    () =>
      clip?.mask ?? {
        on: false,
        x: 0.5,
        y: 0.5,
        width: 0.65,
        height: 0.65,
        feather: 12,
        corners: 16,
        shadow: 20
      },
    [clip?.mask]
  )

  const startPointerSession = (
    e: React.PointerEvent,
    drag: DragKind,
    onMoveFn: (ev: PointerEvent) => void
  ): void => {
    e.preventDefault()
    e.stopPropagation()
    dragRef.current = drag
    const handleMove = (ev: PointerEvent): void => {
      if (!dragRef.current) return
      onMoveFn(ev)
    }
    const handleUp = (): void => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleUp)
      dragRef.current = null
      setSnapState({ cx: false, cy: false })
      setSquareSnap(false)
      setHudBadge('')
      onCommit()
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleUp)
  }

  // Compute screen box in CSS px matching composite_layer.wgsl & text_renderer.cpp exact coordinate math.
  const tfScale = Math.max(0.1, tf.scale || 1)
  const tfCx = (0.5 + (tf.x || 0)) * width
  const tfCy = (0.5 + (tf.y || 0)) * height
  const tfW = width * tfScale
  const tfH = height * tfScale

  const maskCx = (0.5 + (tf.x || 0) + (mask.x - 0.5) * tfScale) * width
  const maskCy = (0.5 + (tf.y || 0) + (mask.y - 0.5) * tfScale) * height
  const maskW = Math.max(24, mask.width * tfScale * width)
  const maskH = Math.max(24, mask.height * tfScale * height)
  const maskRotDeg = mask.rotation ?? 0
  const maskRotRad = (maskRotDeg * Math.PI) / 180

  const textCx = (clip?.text.x ?? 0.5) * width
  const textCy = (clip?.text.y ?? 0.5) * height
  const estTextW = Math.max(96, Math.min(width * 0.88, ((clip?.text.string.length ?? 6) * (clip?.text.size ?? 80) * 0.55 * width) / 1920 + 28))
  const estTextH = Math.max(32, Math.min(height * 0.5, ((clip?.text.size ?? 80) * 1.45 * height) / 1080 + 16))

  const onTextPointerDown = (e: React.PointerEvent): void => {
    if (!clip || clip.kind !== 'text') return
    const initX = clip.text.x
    const initY = clip.text.y
    const startX = e.clientX
    const startY = e.clientY
    startPointerSession(e, { kind: 'text-move', startX, startY, initX, initY }, (ev) => {
      let nx = Math.max(0.04, Math.min(0.96, initX + (ev.clientX - startX) / Math.max(1, width)))
      let ny = Math.max(0.06, Math.min(0.94, initY + (ev.clientY - startY) / Math.max(1, height)))
      const sx = !ev.altKey && Math.abs(nx - 0.5) < SNAP_EPS
      const sy = !ev.altKey && Math.abs(ny - 0.5) < SNAP_EPS
      if (sx) nx = 0.5
      if (sy) ny = 0.5
      setSnapState({ cx: sx, cy: sy })
      setHudBadge(`X ${Math.round(nx * 100)}% · Y ${Math.round(ny * 100)}%`)
      onUpdateClipLive({ text: { ...clip.text, x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) } })
    })
  }

  const onTransformMoveDown = (e: React.PointerEvent): void => {
    if (!clip) return
    const initX = tf.x || 0
    const initY = tf.y || 0
    const startX = e.clientX
    const startY = e.clientY
    const maxOff = !hasMask && tfScale > 1.0001 ? (tfScale - 1) * 0.5 : 1.0
    startPointerSession(e, { kind: 'tf-move', startX, startY, initX, initY }, (ev) => {
      let nx = Math.max(-maxOff, Math.min(maxOff, initX + (ev.clientX - startX) / Math.max(1, width)))
      let ny = Math.max(-maxOff, Math.min(maxOff, initY + (ev.clientY - startY) / Math.max(1, height)))
      const sx = !ev.altKey && Math.abs(nx) < SNAP_EPS
      const sy = !ev.altKey && Math.abs(ny) < SNAP_EPS
      if (sx) nx = 0
      if (sy) ny = 0
      const clampedTf = clampTransformOffsets(
        {
          ...tf,
          x: Number(nx.toFixed(4)),
          y: Number(ny.toFixed(4))
        },
        hasMask
      )
      setSnapState({ cx: sx, cy: sy })
      setHudBadge(`${tfScale.toFixed(2)}× · (${clampedTf.x.toFixed(2)}, ${clampedTf.y.toFixed(2)})`)
      onUpdateClipLive({ transform: clampedTf })
    })
  }

  const onTransformScaleDown = (e: React.PointerEvent): void => {
    if (!clip) return
    const overlayEl = (e.currentTarget as HTMLElement).closest('.viewer-overlay') as HTMLElement | null
    const rect = overlayEl?.getBoundingClientRect()
    const cx = (rect?.left ?? 0) + tfCx
    const cy = (rect?.top ?? 0) + tfCy
    const initDist = Math.max(16, Math.hypot(e.clientX - cx, e.clientY - cy))
    const initScale = tfScale
    startPointerSession(
      e,
      { kind: 'tf-scale', startX: e.clientX, startY: e.clientY, cx, cy, initScale, initDist },
      (ev) => {
        const curDist = Math.max(8, Math.hypot(ev.clientX - cx, ev.clientY - cy))
        let nextScale = Math.max(0.15, Math.min(4.0, initScale * (curDist / initDist)))
        if (!ev.altKey && Math.abs(nextScale - 1.0) < 0.03) nextScale = 1.0
        const clampedTf = clampTransformOffsets({ ...tf, scale: Number(nextScale.toFixed(3)) }, hasMask)
        setHudBadge(`Scale ${clampedTf.scale.toFixed(2)}×`)
        onUpdateClipLive({ transform: clampedTf })
      }
    )
  }

  const onMaskMoveDown = (e: React.PointerEvent): void => {
    if (!clip) return
    const initX = mask.x
    const initY = mask.y
    const startX = e.clientX
    const startY = e.clientY
    startPointerSession(e, { kind: 'mask-move', startX, startY, initX, initY, scale: tfScale }, (ev) => {
      let nx = Math.max(0.05, Math.min(0.95, initX + (ev.clientX - startX) / Math.max(1, width * tfScale)))
      let ny = Math.max(0.05, Math.min(0.95, initY + (ev.clientY - startY) / Math.max(1, height * tfScale)))
      const sx = !ev.altKey && Math.abs(nx - 0.5) < SNAP_EPS
      const sy = !ev.altKey && Math.abs(ny - 0.5) < SNAP_EPS
      if (sx) nx = 0.5
      if (sy) ny = 0.5
      setSnapState({ cx: sx, cy: sy })
      setHudBadge(`Mask (${Math.round(nx * 100)}%, ${Math.round(ny * 100)}%)`)
      onUpdateClipLive({ mask: { ...mask, on: true, x: Number(nx.toFixed(4)), y: Number(ny.toFixed(4)) } })
    })
  }

  const onMaskCornerDown = (corner: 'nw' | 'ne' | 'sw' | 'se') => (e: React.PointerEvent): void => {
    if (!clip) return
    const initW = mask.width
    const initH = mask.height
    const startX = e.clientX
    const startY = e.clientY
    const signX = corner === 'ne' || corner === 'se' ? 1 : -1
    const signY = corner === 'sw' || corner === 'se' ? 1 : -1
    const cosInv = Math.cos(-maskRotRad)
    const sinInv = Math.sin(-maskRotRad)
    startPointerSession(
      e,
      { kind: 'mask-resize', corner, startX, startY, initW, initH, scale: tfScale },
      (ev) => {
        const rawDx = ev.clientX - startX
        const rawDy = ev.clientY - startY
        // Inverse-rotate pointer delta into mask local frame when mask.rotation != 0
        const locDx = rawDx * cosInv - rawDy * sinInv
        const locDy = rawDx * sinInv + rawDy * cosInv
        const dx = (locDx * signX * 2) / Math.max(1, width * tfScale)
        const dy = (locDy * signY * 2) / Math.max(1, height * tfScale)
        let nw = Math.max(0.06, Math.min(1.0, initW + dx))
        let nh = Math.max(0.06, Math.min(1.0, initH + dy))
        const denomW = Math.max(1, width * tfScale)
        const denomH = Math.max(1, height * tfScale)
        const curPxW = nw * denomW
        const curPxH = nh * denomH
        let snappedSq = false
        if (!ev.altKey && Math.abs(curPxW - curPxH) <= 6) {
          const sqPx = Math.min(Math.min(denomW, denomH), Math.max(24, (curPxW + curPxH) * 0.5))
          nw = Math.max(0.06, Math.min(1.0, sqPx / denomW))
          nh = Math.max(0.06, Math.min(1.0, sqPx / denomH))
          snappedSq = true
        }
        setSquareSnap(snappedSq)
        setHudBadge(
          snappedSq
            ? `Mask ${Math.round(nw * 100)}% × ${Math.round(nh * 100)}% · 1:1`
            : `Mask ${Math.round(nw * 100)}% × ${Math.round(nh * 100)}%`
        )
        onUpdateClipLive({ mask: { ...mask, on: true, width: Number(nw.toFixed(4)), height: Number(nh.toFixed(4)) } })
      }
    )
  }

  const resetActiveOverlay = (): void => {
    if (!clip) return
    if (activeMode === 'text') {
      onUpdateClipLive({ text: { ...clip.text, x: 0.5, y: 0.5 } })
      onCommit()
    } else if (activeMode === 'mask') {
      onUpdateClipLive({ mask: { ...mask, on: true, x: 0.5, y: 0.5, width: 0.65, height: 0.65 } })
      onCommit()
    } else if (activeMode === 'transform') {
      onUpdateClipLive({ transform: { ...tf, scale: 1, x: 0, y: 0 } })
      onCommit()
    }
  }

  return (
    <div className="viewer-overlay" style={{ width, height }}>
      {/* Safe Area (90% Title Safe) & Rule of Thirds Grid */}
      {showGuides && (
        <div className="viewer-guides-layer" aria-hidden="true">
          <div className="viewer-safe-rect" />
          <div className="viewer-third-v" style={{ left: '33.333%' }} />
          <div className="viewer-third-v" style={{ left: '66.666%' }} />
          <div className="viewer-third-h" style={{ top: '33.333%' }} />
          <div className="viewer-third-h" style={{ top: '66.666%' }} />
          <div className="viewer-crosshair-v" />
          <div className="viewer-crosshair-h" />
        </div>
      )}

      {/* Dynamic Center Snap Alignment Lines */}
      {snapState.cx && <div className="viewer-snap-line-v" />}
      {snapState.cy && <div className="viewer-snap-line-h" />}

      {/* Text Direct Drag Box */}
      {activeMode === 'text' && (
        <div
          className="viewer-box viewer-box-text"
          style={{
            left: textCx - estTextW / 2,
            top: textCy - estTextH / 2,
            width: estTextW,
            height: estTextH
          }}
          onPointerDown={onTextPointerDown}
          onDoubleClick={resetActiveOverlay}
          title={labels?.resetHint ?? 'Drag to position title · Alt disables snap · Double-click to center'}
        >
          <span className="viewer-center-dot" />
        </div>
      )}

      {/* Transform Direct Drag & 4-Corner Scale Box */}
      {activeMode === 'transform' && (
        <div
          className="viewer-box viewer-box-transform"
          style={{
            left: tfCx - tfW / 2,
            top: tfCy - tfH / 2,
            width: tfW,
            height: tfH
          }}
          onPointerDown={onTransformMoveDown}
          onDoubleClick={resetActiveOverlay}
          title={labels?.resetHint ?? 'Drag to move · Drag corners to scale · Double-click to reset'}
        >
          <span className="viewer-center-dot" />
          <button type="button" className="viewer-handle nw" onPointerDown={onTransformScaleDown} />
          <button type="button" className="viewer-handle ne" onPointerDown={onTransformScaleDown} />
          <button type="button" className="viewer-handle sw" onPointerDown={onTransformScaleDown} />
          <button type="button" className="viewer-handle se" onPointerDown={onTransformScaleDown} />
        </div>
      )}

      {/* Rounded Mask Direct Drag & Resize Box */}
      {activeMode === 'mask' && (
        <div
          className="viewer-box viewer-box-mask"
          style={{
            left: maskCx - maskW / 2,
            top: maskCy - maskH / 2,
            width: maskW,
            height: maskH,
            borderRadius: `${Math.round((Math.min(maskW, maskH) * 0.5 * Math.min(100, mask.corners)) / 100)}px`,
            transform: Math.abs(maskRotDeg) > 1e-3 ? `rotate(${maskRotDeg}deg)` : undefined,
            borderColor: squareSnap ? '#f5c542' : undefined,
            boxShadow: squareSnap ? '0 0 0 1px rgba(245, 197, 66, 0.6)' : undefined
          }}
          onPointerDown={onMaskMoveDown}
          onDoubleClick={resetActiveOverlay}
          title={labels?.resetHint ?? 'Drag mask center or corners · Double-click to reset'}
        >
          <span className="viewer-center-dot" />
          <button type="button" className="viewer-handle nw" onPointerDown={onMaskCornerDown('nw')} />
          <button type="button" className="viewer-handle ne" onPointerDown={onMaskCornerDown('ne')} />
          <button type="button" className="viewer-handle sw" onPointerDown={onMaskCornerDown('sw')} />
          <button type="button" className="viewer-handle se" onPointerDown={onMaskCornerDown('se')} />
        </div>
      )}

      {/* Mode switcher pill when a clip has both Mask & Transform */}
      {overlayEnabled && hasMask && (
        <div className="viewer-mode-chip" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`viewer-chip-btn ${preferMask ? 'active' : ''}`}
            onClick={() => setPreferMask(true)}
          >
            {labels?.maskMode ?? 'Mask'}
          </button>
          <button
            type="button"
            className={`viewer-chip-btn ${!preferMask ? 'active' : ''}`}
            onClick={() => setPreferMask(false)}
          >
            {labels?.transformMode ?? 'Transform'}
          </button>
        </div>
      )}

      {/* Live drag telemetry HUD */}
      {hudBadge && <div className="viewer-hud-badge mono">{hudBadge}</div>}
    </div>
  )
}
