// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AppLanguage } from '../i18n'
import {
  formatViewerAspectLabel,
  VIEWER_ASPECT_PRESETS,
  type AspectPresetItem
} from '../utils/jianyingUiModel'

export { formatViewerAspectLabel, VIEWER_ASPECT_PRESETS }
export type { AspectPresetItem }

interface ViewerAspectPickerProps {
  language: AppLanguage
  width: number
  height: number
  onSelectAspect: (width: number, height: number) => void
}

/** 剪映同款播放器右下角画幅比例一键速切胶囊（16:9 / 9:16 / 1:1 / 4:3 / 4:5 / 4K） */
export const ViewerAspectPicker: React.FC<ViewerAspectPickerProps> = ({
  language,
  width,
  height,
  onSelectAspect
}) => {
  const zh = language === 'zh-CN'
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const toggle = (): void => {
    if (open) {
      setOpen(false)
      return
    }
    const r = btnRef.current?.getBoundingClientRect()
    if (r) {
      const menuW = 176
      const menuH = 205
      const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, r.right - menuW))
      const top = Math.max(8, r.top - menuH - 6)
      setPos({ top, left })
    }
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', () => setOpen(false), { once: true })
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const currentLabel = formatViewerAspectLabel(width, height)

  return (
    <div className="dc-viewer-aspect-wrap">
      <button
        ref={btnRef}
        type="button"
        data-testid="viewer-aspect-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`dc-viewer-aspect-btn mono${open ? ' is-open' : ''}`}
        onClick={toggle}
        title={zh ? `画幅比例：${width}×${height}（点击快速切换横竖屏）` : `Canvas Aspect Ratio: ${width}×${height}`}
      >
        <span>{currentLabel}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              data-testid="viewer-aspect-menu"
              className="dc-viewer-aspect-menu"
              style={{ top: pos.top, left: pos.left }}
            >
              {VIEWER_ASPECT_PRESETS.map((p) => {
                const active = p.width === width && p.height === height
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    data-testid={`viewer-aspect-opt-${p.id}`}
                    className={`dc-viewer-aspect-item${active ? ' active' : ''}`}
                    onClick={() => {
                      onSelectAspect(p.width, p.height)
                      setOpen(false)
                    }}
                  >
                    <span>{p.ratioLabel} · {zh ? p.noteZh : p.noteEn}</span>
                    <span className="dc-viewer-aspect-dim mono">{p.width}×{p.height}</span>
                  </button>
                )
              })}
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
