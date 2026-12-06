import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'

export type ContextMenuItem =
  | { type: 'separator' }
  | {
      type?: 'item'
      label: string
      shortcut?: string
      checked?: boolean
      disabled?: boolean
      danger?: boolean
      onSelect: () => void
    }

interface ContextMenuProps {
  x: number
  y: number
  items: ContextMenuItem[]
  onClose: () => void
}

export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, items, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const pad = 8
    const left = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad))
    const top = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad))
    setPos({ left, top })
  }, [x, y, items])

  useEffect(() => {
    const handleDown = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    const handleScroll = (): void => onClose()
    window.addEventListener('mousedown', handleDown, true)
    window.addEventListener('keydown', handleKey)
    window.addEventListener('blur', handleScroll)
    return () => {
      window.removeEventListener('mousedown', handleDown, true)
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('blur', handleScroll)
    }
  }, [onClose])

  return (
    <div
      ref={menuRef}
      className="ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, idx) => {
        if (item.type === 'separator') {
          return <div key={`sep-${idx}`} className="ctx-sep" />
        }
        return (
          <button
            key={`${item.label}-${idx}`}
            type="button"
            disabled={item.disabled}
            className={`ctx-item ${item.danger ? 'danger' : ''}`}
            onClick={() => {
              if (item.disabled) return
              item.onSelect()
              onClose()
            }}
          >
            <span className="ctx-item-left">
              <span className="ctx-check">{item.checked ? '✓' : ''}</span>
              <span>{item.label}</span>
            </span>
            {item.shortcut && <span className="ctx-shortcut mono">{item.shortcut}</span>}
          </button>
        )
      })}
    </div>
  )
}
