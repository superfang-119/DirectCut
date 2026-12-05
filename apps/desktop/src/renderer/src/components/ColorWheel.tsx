import React, { useRef } from 'react'
import type { WheelPoint } from '../types/project'

interface ColorWheelProps {
  label: string
  value: WheelPoint
  onChange: (pt: WheelPoint) => void
  onCommit?: () => void
}

const RADIUS = 35

export const ColorWheel: React.FC<ColorWheelProps> = ({ label, value, onChange, onCommit }) => {
  const wheelRef = useRef<HTMLDivElement>(null)

  const updateFromEvent = (clientX: number, clientY: number): void => {
    const rect = wheelRef.current?.getBoundingClientRect()
    if (!rect) return
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2
    let dx = (clientX - cx) / RADIUS
    let dy = (clientY - cy) / RADIUS
    const mag = Math.hypot(dx, dy)
    if (mag > 1) {
      dx /= mag
      dy /= mag
    }
    // 6% center deadzone snaps cleanly back to neutral (matching Editroom InspectorView.swift).
    if (mag < 0.06) {
      dx = 0
      dy = 0
    }
    onChange({ x: Number(dx.toFixed(3)), y: Number(dy.toFixed(3)) })
  }

  const handleMouseDown = (e: React.MouseEvent): void => {
    e.preventDefault()
    updateFromEvent(e.clientX, e.clientY)
    const onMove = (ev: MouseEvent): void => updateFromEvent(ev.clientX, ev.clientY)
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      onCommit?.()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="wheel-item">
      <div
        ref={wheelRef}
        className="color-wheel"
        style={{ cursor: 'crosshair' }}
        title={`${label} (double-click to reset)`}
        onMouseDown={handleMouseDown}
        onDoubleClick={() => {
          onChange({ x: 0, y: 0 })
          onCommit?.()
        }}
      >
        <div
          className="wheel-dot"
          style={{
            left: `${50 + value.x * 42}%`,
            top: `${50 + value.y * 42}%`
          }}
        />
      </div>
      <span style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>{label}</span>
    </div>
  )
}
