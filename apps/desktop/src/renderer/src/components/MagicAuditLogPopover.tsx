import React, { useEffect, useRef, useState } from 'react'
import type { AppLanguage } from '../i18n'
import type { MagicHistoryEntry } from '../types/project'

interface MagicAuditLogPopoverProps {
  language: AppLanguage
  history: MagicHistoryEntry[]
  onRollbackSession: (entry: MagicHistoryEntry) => void
}

function formatClock(ts: number): string {
  const d = new Date(ts)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, '0')).join(':')
}

export const MagicAuditLogPopover: React.FC<MagicAuditLogPopoverProps> = ({
  language,
  history,
  onRollbackSession
}) => {
  const zh = language === 'zh-CN'
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  if (!history || history.length === 0) return null

  return (
    <div ref={wrapRef} className="magic-audit-wrap">
      <button
        type="button"
        data-testid="top-bar-ai-audit"
        className={`tool-btn mono ${open ? 'active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={zh ? 'AI 会话审计日志与整会话回滚' : 'AI session audit log & 1-click rollback'}
      >
        {zh ? `AI 记录 (${history.length})` : `AI Log (${history.length})`}
      </button>
      {open && (
        <div className="magic-audit-popover" data-shortcut-surface="modal">
          <div className="magic-audit-head">
            <span style={{ fontWeight: 600, fontSize: 12 }}>
              {zh ? 'AI 会话审计与回滚' : 'AI Session Audit Log'}
            </span>
            <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
              {history.length}
            </span>
          </div>
          <div className="magic-audit-list">
            {history.slice(0, 12).map((entry) => (
              <div key={entry.id} className="magic-audit-item">
                <div className="magic-audit-item-top">
                  <span className="magic-mode-badge mono">{entry.mode || 'magic'}</span>
                  <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                    {formatClock(entry.time)}
                  </span>
                  {typeof entry.changedCount === 'number' && entry.changedCount > 0 && (
                    <span className="mono" style={{ fontSize: 10, color: 'var(--accent)' }}>
                      {entry.changedCount} ops
                    </span>
                  )}
                </div>
                <div className="magic-audit-prompt" title={entry.prompt}>
                  {entry.prompt}
                </div>
                {entry.summary && (
                  <div className="magic-audit-summary" title={entry.summary}>
                    {entry.summary}
                  </div>
                )}
                {entry.beforeRoomJson && (
                  <div style={{ marginTop: 4, display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => {
                        setOpen(false)
                        onRollbackSession(entry)
                      }}
                    >
                      {zh ? '↩ 回滚此会话前状态' : '↩ Rollback Session'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
