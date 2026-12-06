import React, { useEffect, useLayoutEffect, useState } from 'react'
import { agentColor, getAnchorRect, type MagicNotePayload } from '../types/magicAnim'

interface MagicNotePopoverProps {
  note: MagicNotePayload | null
  undoLabel: string
  doneLabel: string
  spaceHint: string
  onUndo: () => void
  onDone: () => void
}

export const MagicNotePopover: React.FC<MagicNotePopoverProps> = ({
  note,
  undoLabel,
  doneLabel,
  spaceHint,
  onUndo,
  onDone
}) => {
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 480, top: 48 })

  useLayoutEffect(() => {
    if (!note) return
    const updatePos = (): void => {
      const r = getAnchorRect('magic-button')
      const width = 340
      const vw = window.innerWidth
      if (r) {
        const left = Math.max(12, Math.min(vw - width - 12, r.left + r.width * 0.5 - width * 0.5))
        setPos({ left, top: Math.round(r.bottom + 8) })
      } else {
        setPos({ left: Math.max(12, vw - width - 24), top: 48 })
      }
    }
    updatePos()
    window.addEventListener('resize', updatePos)
    return () => window.removeEventListener('resize', updatePos)
  }, [note])

  useEffect(() => {
    if (!note) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return
      // Escape closes popover; Space intentionally falls through so user can play/pause preview while reviewing!
      if (e.key === 'Escape') {
        e.preventDefault()
        onDone()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [note, onDone])

  if (!note) return null
  const accent = agentColor(note.agent, note.color)

  return (
    <div
      className="magic-note-popover"
      role="status"
      style={{ left: pos.left, top: pos.top }}
    >
      <div className="magic-note-header">
        <div className="magic-note-agent">
          <span className="magic-note-dot" style={{ background: accent }} />
          <span>{note.agent}</span>
        </div>
        <span className="magic-note-space mono">{spaceHint}</span>
      </div>

      <div className="magic-note-body">{note.text}</div>

      {note.detail && <div className="magic-note-detail mono">{note.detail}</div>}

      <div className="magic-note-actions">
        {note.changed && (
          <button
            type="button"
            className="pill-btn"
            onClick={() => {
              onUndo()
              onDone()
            }}
          >
            {undoLabel}
          </button>
        )}
        <button type="button" className="pill-btn prominent" onClick={onDone}>
          {doneLabel}
        </button>
      </div>
    </div>
  )
}
