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

const MD_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g

/**
 * 安全渲染含 Markdown 链接 [label](https://...) 的文本，严格仅允许 http/https 协议。
 */
function renderSafeRichText(text: string): React.ReactNode {
  const nodes: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  MD_LINK_RE.lastIndex = 0
  let keyIdx = 0
  while ((match = MD_LINK_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const label = match[1]
    const href = match[2]
    nodes.push(
      <a
        key={`lnk-${keyIdx++}`}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="magic-note-link"
      >
        {label}
      </a>
    )
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes.length > 0 ? nodes : text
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
      const width = Math.min(316, window.innerWidth - 24)
      const vw = window.innerWidth
      const vh = window.innerHeight
      const viewer = getAnchorRect('viewer')
      if (viewer && viewer.width >= 200) {
        const left = Math.max(
          viewer.left + 10,
          Math.min(viewer.right - width - 10, viewer.left + (viewer.width - width) * 0.5)
        )
        const top = Math.max(48, Math.min(vh - 168, viewer.bottom - 148))
        setPos({ left: Math.round(left), top: Math.round(top) })
        return
      }
      const r = getAnchorRect('magic-button')
      if (r) {
        const left = Math.max(12, Math.min(vw - width - 12, r.left + r.width * 0.5 - width * 0.5))
        setPos({ left: Math.round(left), top: Math.round(r.bottom + 8) })
      } else {
        setPos({ left: Math.round(Math.max(12, vw - width - 24)), top: 48 })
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
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      // Escape and Return close popover; Space intentionally falls through so user can play/pause preview!
      if (e.key === 'Escape' || e.key === 'Enter') {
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

      <div className="magic-note-body">{renderSafeRichText(note.text)}</div>

      {note.detail && <div className="magic-note-detail mono">{renderSafeRichText(note.detail)}</div>}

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
