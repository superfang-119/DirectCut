import React, { useCallback, useEffect, useState } from 'react'
import type { AgentClientStatus, McpServerStatus } from '../../../preload/index.d'

interface McpAgentsModalProps {
  status: McpServerStatus | null
  onStatusChange: (next: McpServerStatus | null) => void
  onClose: () => void
}

export const McpAgentsModal: React.FC<McpAgentsModalProps> = ({ status, onStatusChange, onClose }) => {
  const [clients, setClients] = useState<AgentClientStatus[]>([])
  const [cliPath, setCliPath] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [toast, setToast] = useState<string>('')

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
    setToast(`Copied ${label}`)
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.68)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 100
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 560,
          maxHeight: '86vh',
          overflowY: 'auto',
          background: 'var(--bg-panel)',
          border: '1px solid var(--border-strong)',
          borderRadius: 10,
          padding: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          boxShadow: '0 24px 64px rgba(0,0,0,0.6)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>AI Agents &amp; MCP Platform</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
              Local loopback-only Streamable HTTP server with {status?.toolCount ?? 62} full-software control tools
            </div>
          </div>
          <button className="tool-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            background: 'var(--bg-elevated)',
            border: '1px solid var(--border)',
            borderRadius: 8
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className={`gpu-dot ${status?.running ? '' : 'warn'}`} />
            <div>
              <div className="mono" style={{ fontSize: 12 }}>
                {endpoint}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                {status?.running
                  ? `Online · ${status.toolCount} MCP Tools · Host/Origin DNS-Rebinding Guard`
                  : status?.problem || 'Stopped'}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="tool-btn" onClick={() => void handleCopy('HTTP endpoint', endpoint)}>
              Copy URL
            </button>
            <button
              className={`tool-btn ${status?.enabled ? 'active' : ''}`}
              onClick={() => void handleToggleServer()}
            >
              {status?.enabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>

        <div>
          <div className="section-label" style={{ marginBottom: 8 }}>
            ONE-CLICK WINDOWS CLIENT SETUP
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {clients.map((c) => (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  background: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  borderRadius: 8
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span>{c.title}</span>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        padding: '1px 6px',
                        borderRadius: 4,
                        background: c.connected ? 'rgba(46,204,113,0.18)' : 'var(--bg-panel)',
                        color: c.connected ? '#2ecc71' : 'var(--text-dim)'
                      }}
                    >
                      {c.connected ? 'Connected' : c.installed ? 'Ready' : 'Not Detected'}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--text-faint)', marginTop: 2 }}>
                    {c.note}
                  </div>
                </div>
                <button
                  className={`pill-btn ${c.connected ? '' : 'prominent'}`}
                  disabled={busyId === c.id}
                  onClick={() => void handleToggleClient(c)}
                >
                  {busyId === c.id ? '...' : c.connected ? 'Disconnect' : 'Connect'}
                </button>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span className="section-label">ANTIGRAVITY / CURSOR / GENERIC STDIO CONFIG</span>
            <button className="tool-btn" onClick={() => void handleCopy('Stdio MCP JSON', stdioSnippet)}>
              Copy JSON
            </button>
          </div>
          <pre
            className="mono"
            style={{
              margin: 0,
              padding: 10,
              fontSize: 11,
              background: 'var(--bg-app)',
              border: '1px solid var(--border)',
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
              RECENT AGENT TOOL ACTIVITY
            </div>
            <div
              className="mono"
              style={{
                background: 'var(--bg-app)',
                border: '1px solid var(--border)',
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
