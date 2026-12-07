import React, { useRef } from 'react'

interface ZoomScrollBarProps {
  totalDuration: number
  pps: number
  scrollX: number
  viewportWidth: number
  onPpsChange: (nextPps: number) => void
  onScrollXChange: (nextScrollX: number) => void
}

/**
 * Editroom / Premiere 风格底部双握把缩放滚动条：
 * - 拖动中间滑块水平滚屏
 * - 拖动左/右两端握把实时调整时间轴缩放倍率 (pps)
 */
export const ZoomScrollBar: React.FC<ZoomScrollBarProps> = React.memo(({
  totalDuration,
  pps,
  scrollX,
  viewportWidth,
  onPpsChange,
  onScrollXChange
}) => {
  const trackRef = useRef<HTMLDivElement>(null)
  const safeVp = Math.max(200, viewportWidth)
  const contentDuration = Math.max(totalDuration + 10, (scrollX + safeVp) / Math.max(12, pps))
  const totalPx = Math.max(safeVp, contentDuration * pps)

  const startFrac = Math.max(0, Math.min(0.95, scrollX / totalPx))
  const visFrac = Math.max(0.06, Math.min(1 - startFrac, safeVp / totalPx))
  const endFrac = Math.min(1, startFrac + visFrac)

  const startDrag = (mode: 'pan' | 'left' | 'right', e: React.MouseEvent): void => {
    e.preventDefault()
    e.stopPropagation()
    const bar = trackRef.current
    if (!bar) return
    const barW = Math.max(80, bar.clientWidth)
    const startClientX = e.clientX
    const origStartSec = scrollX / pps
    const origEndSec = (scrollX + safeVp) / pps
    const origContentDur = contentDuration

    const onMove = (ev: MouseEvent): void => {
      const dxFrac = (ev.clientX - startClientX) / barW
      const dxSec = dxFrac * origContentDur

      if (mode === 'pan') {
        const nextStartSec = Math.max(0, Math.min(origContentDur - (origEndSec - origStartSec), origStartSec + dxSec))
        onScrollXChange(Math.max(0, nextStartSec * pps))
      } else if (mode === 'left') {
        const minSpan = safeVp / 600
        const maxSpan = safeVp / 12
        const nextStartSec = Math.max(0, Math.min(origEndSec - minSpan, origStartSec + dxSec))
        const span = Math.max(minSpan, Math.min(maxSpan, origEndSec - nextStartSec))
        const nextPps = Math.max(12, Math.min(600, safeVp / span))
        onPpsChange(nextPps)
        onScrollXChange(Math.max(0, (origEndSec - span) * nextPps))
      } else {
        const minSpan = safeVp / 600
        const maxSpan = safeVp / 12
        const nextEndSec = Math.max(origStartSec + minSpan, origEndSec + dxSec)
        const span = Math.max(minSpan, Math.min(maxSpan, nextEndSec - origStartSec))
        const nextPps = Math.max(12, Math.min(600, safeVp / span))
        onPpsChange(nextPps)
        onScrollXChange(Math.max(0, origStartSec * nextPps))
      }
    }

    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div className="tl-zoom-scrollbar-wrap">
      <div ref={trackRef} className="tl-zoom-scrollbar-track">
        <div
          className="tl-zoom-scrollbar-thumb"
          style={{
            left: `${startFrac * 100}%`,
            width: `${Math.max(6, (endFrac - startFrac) * 100)}%`
          }}
          onMouseDown={(e) => startDrag('pan', e)}
        >
          <span
            className="tl-zoom-handle tl-zoom-handle-l"
            onMouseDown={(e) => startDrag('left', e)}
          />
          <span
            className="tl-zoom-handle tl-zoom-handle-r"
            onMouseDown={(e) => startDrag('right', e)}
          />
        </div>
      </div>
    </div>
  )
})

ZoomScrollBar.displayName = 'ZoomScrollBar'

interface RowScaleBarProps {
  rowHeight: number
  title: string
  onChange: (nextHeight: number) => void
}

/**
 * 右侧紧凑垂直轨道行高调节条（42px .. 88px）
 */
export const RowScaleBar: React.FC<RowScaleBarProps> = React.memo(({ rowHeight, title, onChange }) => {
  const trackRef = useRef<HTMLDivElement>(null)
  const MIN_H = 42
  const MAX_H = 88
  const norm = Math.max(0, Math.min(1, (rowHeight - MIN_H) / (MAX_H - MIN_H)))

  const updateFromClientY = (clientY: number): void => {
    const el = trackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const t = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(20, rect.height)))
    onChange(Math.round(MIN_H + t * (MAX_H - MIN_H)))
  }

  return (
    <div
      className="tl-row-scale-bar"
      title={`${title}: ${rowHeight}px`}
      onMouseDown={(e) => {
        e.preventDefault()
        updateFromClientY(e.clientY)
        const onMove = (ev: MouseEvent): void => updateFromClientY(ev.clientY)
        const onUp = (): void => {
          window.removeEventListener('mousemove', onMove)
          window.removeEventListener('mouseup', onUp)
        }
        window.addEventListener('mousemove', onMove)
        window.addEventListener('mouseup', onUp)
      }}
      onDoubleClick={() => onChange(56)}
    >
      <div ref={trackRef} className="tl-row-scale-track">
        <div className="tl-row-scale-fill" style={{ height: `${Math.round(norm * 100)}%` }} />
        <div className="tl-row-scale-knob" style={{ bottom: `calc(${norm * 100}% - 4px)` }} />
      </div>
    </div>
  )
})

RowScaleBar.displayName = 'RowScaleBar'
