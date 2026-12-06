import React, { useCallback, useEffect, useState } from 'react'
import type { AgentClientStatus, McpServerStatus } from '../../../preload/index.d'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'

interface McpAgentsModalProps {
  status: McpServerStatus | null
  language: AppLanguage
  onStatusChange: (next: McpServerStatus | null) => void
  onClose: () => void
}

export const McpAgentsModal: React.FC<McpAgentsModalProps> = ({ status, language, onStatusChange, onClose }) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const [clients, setClients] = useState<AgentClientStatus[]>([])
  const [cliPath, setCliPath] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [toast, setToast] = useState<string>('')
  const dialogRef = useDialogA11y(true, onClose, { busy: Boolean(busyId) })

  const refresh = useCallback(async () => {
    if (!window.openEditroom) return
    const [st, ag, cli] = await Promise.all([
      window.openEditroom.getMcpStatus(),
      window.openEditroom.getAgentClients(),
      window.openEditroom.getCliPath()
    ])
    onStatusChange(st)
    setClients(ag)
    setCliPath(cli)
  }, [onStatusChange])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const endpoint = status?.endpoint || 'http://127.0.0.1:47920/mcp'

  const stdioSnippet = JSON.stringify(
    {
      mcpServers: {
        openeditroom: {
          command: cliPath || 'openeditroom-cli.exe',
          args: ['--mcp']
        }
      }
    },
    null,
    2
  )

  const handleToggleServer = async (): Promise<void> => {
    if (!window.openEditroom || !status) return
    const next = await window.openEditroom.setMcpEnabled(!status.enabled)
    onStatusChange(next)
  }

  const handleToggleClient = async (c: AgentClientStatus): Promise<void> => {
    if (!window.openEditroom) return
    setBusyId(c.id)
    setToast('')
    try {
      const res = c.connected
        ? await window.openEditroom.disconnectAgentClient(c.id)
        : await window.openEditroom.connectAgentClient(c.id)
      setToast(res.message)
      await refresh()
    } finally {
      setBusyId(null)
    }
  }

  const handleCopy = async (label: string, text: string): Promise<void> => {
    await window.openEditroom?.copyText(text)
    setToast(`✓ ${label}`)
  }

  return (
    <div className="modal-backdrop" onClick={() => { if (!busyId) onClose() }}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={ex.mcpTitle}
        className="modal-sheet mcp-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>{ex.mcpTitle}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
              {ex.mcpSubtitle} ({status?.toolCount ?? 65} MCP)
            </div>
          </div>
          <button className="tool-btn" onClick={onClose} title={tr.close}>
            ✕
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '10px 12px',
            background: 'var(--panel)',
            border: '1px solid var(--stroke)',
            borderRadius: 8
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span className={`gpu-dot ${status?.running ? '' : 'warn'}`} />
            <div style={{ minWidth: 0 }}>
              <div className="mono" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {endpoint}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                {status?.running
                  ? `Online · ${status.toolCount} MCP Tools · Host/Origin DNS-Rebinding Guard`
                  : status?.problem || ex.mcpStopped}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            <button className="tool-btn" onClick={() => void handleCopy(ex.mcpCopyUrl, endpoint)}>
              {ex.mcpCopyUrl}
            </button>
            <button
              className={`tool-btn ${status?.enabled ? 'active' : ''}`}
              onClick={() => void handleToggleServer()}
            >
              {status?.enabled ? ex.mcpEnabled : ex.mcpDisabled}
            </button>
          </div>
        </div>

        <div>
          <div className="section-label" style={{ marginBottom: 8 }}>
            {ex.mcpOneClickSetup}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {clients.map((c) => (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '9px 12px',
                  background: 'var(--panel)',
                  border: '1px solid var(--stroke)',
                  borderRadius: 8
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span>{c.title}</span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        padding: '1px 6px',
                        borderRadius: 4,
                        background: c.connected ? 'rgba(46,204,113,0.18)' : 'var(--field)',
                        color: c.connected ? '#2ecc71' : 'var(--text-dim)'
                      }}
                    >
                      {c.connected ? ex.mcpConnected : c.installed ? ex.mcpReady : ex.mcpNotDetected}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--text-faint)', marginTop: 2, wordBreak: 'break-all' }}>
                    {c.note}
                  </div>
                </div>
                <button
                  className={`pill-btn ${c.connected ? '' : 'prominent'}`}
                  disabled={busyId === c.id}
                  onClick={() => void handleToggleClient(c)}
                >
                  {busyId === c.id ? '...' : c.connected ? ex.mcpDisconnect : ex.mcpConnect}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span className="section-label">{ex.mcpStdioTitle}</span>
            <button className="tool-btn" onClick={() => void handleCopy(ex.mcpCopyJson, stdioSnippet)}>
              {ex.mcpCopyJson}
            </button>
          </div>
          <pre
            className="mono"
            style={{
              margin: 0,
              padding: 10,
              fontSize: 11,
              background: 'var(--field)',
              border: '1px solid var(--stroke)',
              borderRadius: 6,
              overflowX: 'auto',
              color: 'var(--text-dim)'
            }}
          >
            {stdioSnippet}
          </pre>
        </div>

        {status && status.recentLogs.length > 0 && (
          <div>
            <div className="section-label" style={{ marginBottom: 6 }}>
              {ex.mcpRecentActivity}
            </div>
            <div
              className="mono"
              style={{
                background: 'var(--field)',
                border: '1px solid var(--stroke)',
                borderRadius: 6,
                padding: '6px 10px',
                maxHeight: 120,
                overflowY: 'auto',
                fontSize: 11
              }}
            >
              {status.recentLogs.map((log, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                  <span>
                    <strong style={{ color: 'var(--accent)' }}>{log.client}</strong> → {log.tool || log.method}
                  </span>
                  <span style={{ color: 'var(--text-faint)' }}>
                    {new Date(log.time).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {toast && (
          <div style={{ fontSize: 11, color: '#2ecc71', padding: '4px 2px' }}>
            {toast}
          </div>
        )}
      </div>
    </div>
  )
}
