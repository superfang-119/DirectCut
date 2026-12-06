import http from 'http'
import { randomUUID } from 'crypto'
import { getNativeAddon } from './nativeBridge'

export interface McpClientInfo {
  id: string
  name: string
  lastSeen: number
  calls: number
  lastTool?: string
}

export interface McpActivityLog {
  time: number
  client: string
  method: string
  tool?: string
  ok: boolean
}

export type SwarmZone = 'media' | 'preview' | 'inspector' | 'timeline' | 'topbar'

export interface SwarmEvent {
  id: string
  timestamp: number
  agent: string
  tool: string
  zone: SwarmZone
  icon: string
  label: string
  draft?: boolean
}

export interface McpServerStatus {
  enabled: boolean
  running: boolean
  port: number
  endpoint: string
  problem: string
  toolCount: number
  clients: McpClientInfo[]
  recentLogs: McpActivityLog[]
}

function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false
  let h = hostHeader.trim().toLowerCase()
  if (h.startsWith('[')) {
    const rb = h.indexOf(']')
    if (rb < 0) return false
    h = h.slice(0, rb + 1)
  } else {
    const colon = h.indexOf(':')
    if (colon >= 0) h = h.slice(0, colon)
  }
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]'
}

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return true
  try {
    const u = new URL(origin)
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1'
  } catch {
    return false
  }
}

function normalizeClientName(raw: string): string {
  const s = raw.toLowerCase()
  if (s.includes('claude')) return 'Claude'
  if (s.includes('codex')) return 'Codex'
  if (s.includes('chatgpt') || s.includes('openai')) return 'ChatGPT'
  if (s.includes('antigravity')) return 'Antigravity'
  return raw.trim() || 'Agent'
}

export class DesktopMcpServer {
  static readonly DEFAULT_PORT = 47920

  private server: http.Server | null = null
  private enabled = true
  private running = false
  private port = 0
  private problem = ''
  private clients = new Map<string, McpClientInfo>()
  private logs: McpActivityLog[] = []

  constructor(
    private readonly onProjectMutated: (roomJson: string) => void,
    private readonly onPlaybackChanged: (action: string, time: number) => void,
    private readonly onStatusChanged: (status: McpServerStatus) => void,
    private readonly onUiStatePatched?: (patch: Record<string, unknown>) => void,
    private readonly onProjectMetaChanged?: (title: string, filePath: string) => void,
    private readonly onSwarmEvent?: (ev: SwarmEvent) => void
  ) {}

  start(preferredPort = DesktopMcpServer.DEFAULT_PORT): void {
    if (this.server || !this.enabled) return
    this.listenOn(preferredPort)
  }

  stop(): void {
    if (this.server) {
      this.server.closeAllConnections?.()
      this.server.close()
      this.server = null
    }
    this.running = false
    this.port = 0
    this.emitStatus()
  }

  setEnabled(next: boolean): McpServerStatus {
    this.enabled = next
    if (next) this.start()
    else this.stop()
    return this.getStatus()
  }

  private resolveToolCount(): number {
    try {
      const addon = getNativeAddon()
      if (addon?.mcpToolList) {
        const list = JSON.parse(addon.mcpToolList())
        if (Array.isArray(list)) return list.length
      }
    } catch {
      // fallback
    }
    return 56
  }

  getStatus(): McpServerStatus {
    return {
      enabled: this.enabled,
      running: this.running,
      port: this.port,
      endpoint: this.port > 0 ? `http://127.0.0.1:${this.port}/mcp` : `http://127.0.0.1:${DesktopMcpServer.DEFAULT_PORT}/mcp`,
      problem: this.problem,
      toolCount: this.resolveToolCount(),
      clients: Array.from(this.clients.values()).sort((a, b) => b.lastSeen - a.lastSeen),
      recentLogs: this.logs.slice(0, 15)
    }
  }

  private emitStatus(): void {
    this.onStatusChanged(this.getStatus())
  }

  private listenOn(portNumber: number): void {
    const srv = http.createServer((req, res) => {
      this.handleRequest(req, res)
    })

    srv.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && portNumber !== 0) {
        this.problem = `Port ${portNumber} is busy (another OpenEditroom instance?); fell back to an ephemeral port.`
        this.server = null
        this.listenOn(0)
        return
      }
      this.running = false
      this.problem = err.message
      this.server = null
      this.emitStatus()
    })

    srv.listen(portNumber, '127.0.0.1', () => {
      const addr = srv.address()
      this.server = srv
      this.running = true
      this.port = typeof addr === 'object' && addr ? addr.port : portNumber
      if (portNumber === DesktopMcpServer.DEFAULT_PORT) this.problem = ''
      console.log(`[OpenEditroom] MCP Server listening at http://127.0.0.1:${this.port}/mcp (${this.resolveToolCount()} tools)`)
      this.emitStatus()
    })
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (!isLoopbackHost(req.headers.host) || !isLoopbackOrigin(req.headers.origin as string | undefined)) {
      res.writeHead(403, { Connection: 'close' })
      res.end()
      return
    }

    const rawUrl = req.url || '/'
    if (!rawUrl.startsWith('/mcp')) {
      res.writeHead(404, { Connection: 'close' })
      res.end()
      return
    }

    if (req.method === 'DELETE') {
      const sid = req.headers['mcp-session-id']
      if (typeof sid === 'string') {
        this.clients.delete(sid)
        this.emitStatus()
      }
      res.writeHead(200, { Connection: 'close' })
      res.end()
      return
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE', Connection: 'close' })
      res.end()
      return
    }

    const chunks: Buffer[] = []
    let total = 0
    req.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total <= 32 * 1024 * 1024) chunks.push(chunk)
    })
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8')
      this.dispatchBody(rawUrl, req.headers, body, res)
    })
  }

  private dispatchBody(
    rawUrl: string,
    headers: http.IncomingHttpHeaders,
    body: string,
    res: http.ServerResponse
  ): void {
    const addon = getNativeAddon()
    if (!addon || !addon.mcpDispatch) {
      res.writeHead(503, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Native MCP engine not loaded.' } }))
      return
    }

    let parsed: Record<string, unknown> | null = null
    try {
      parsed = JSON.parse(body) as Record<string, unknown>
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }))
      return
    }

    const parsedUrl = new URL(rawUrl, 'http://127.0.0.1')
    const draftToken = parsedUrl.searchParams.get('draft') || ''
    const method = typeof parsed?.method === 'string' ? parsed.method : ''
    let sessionId = typeof headers['mcp-session-id'] === 'string' ? headers['mcp-session-id'] : ''
    let clientName = 'Agent'

    if (method === 'initialize') {
      sessionId = randomUUID().toUpperCase()
      const params = (parsed?.params as Record<string, unknown>) || {}
      const info = (params.clientInfo as Record<string, unknown>) || {}
      clientName = normalizeClientName(typeof info.name === 'string' ? info.name : 'Agent')
      if (!draftToken) {
        this.clients.set(sessionId, { id: sessionId, name: clientName, lastSeen: Date.now(), calls: 0 })
      }
    } else if (sessionId && !draftToken) {
      const existing = this.clients.get(sessionId)
      if (existing) {
        existing.lastSeen = Date.now()
        clientName = existing.name
      } else {
        this.clients.set(sessionId, { id: sessionId, name: 'Agent', lastSeen: Date.now(), calls: 0 })
      }
    }

    const result = addon.mcpDispatch(body, clientName, draftToken)

    if (method === 'tools/call') {
      const params = (parsed?.params as Record<string, unknown>) || {}
      const toolName = typeof params.name === 'string' ? params.name : ''
      if (sessionId && this.clients.has(sessionId)) {
        const c = this.clients.get(sessionId)!
        c.calls += 1
        c.lastSeen = Date.now()
        c.lastTool = toolName
      }
      this.logs.unshift({
        time: Date.now(),
        client: clientName,
        method,
        tool: toolName,
        ok: !result.parseError
      })
      if (this.logs.length > 30) this.logs.length = 30
    }

    if (result.liveProjectMutated && result.updatedRoomJson) {
      this.onProjectMutated(result.updatedRoomJson)
    }
    if (result.projectMetaChanged) {
      this.onProjectMetaChanged?.(result.projectTitle || 'Untitled.room', result.projectFilePath || '')
    }
    if (result.uiChanged && result.uiPatchJson) {
      try {
        const patch = JSON.parse(result.uiPatchJson) as Record<string, unknown>
        this.onUiStatePatched?.(patch)
      } catch {
        // ignore invalid json
      }
    }
    if (result.playbackChanged) {
      this.onPlaybackChanged(result.playbackAction, result.playbackTime)
    }
    if (result.swarmEventJson && this.onSwarmEvent) {
      try {
        const parsedSwarm = JSON.parse(result.swarmEventJson) as Partial<SwarmEvent>
        const zone = (parsedSwarm.zone || 'timeline') as SwarmZone
        this.onSwarmEvent({
          id: randomUUID(),
          timestamp: Date.now(),
          agent: parsedSwarm.agent || clientName,
          tool: parsedSwarm.tool || '',
          zone,
          icon: parsedSwarm.icon || 'edit',
          label: parsedSwarm.label || parsedSwarm.tool || 'Edit',
          draft: Boolean(parsedSwarm.draft)
        })
      } catch {
        // ignore invalid swarm payload
      }
    }

    this.emitStatus()

    if (result.isNotification) {
      res.writeHead(202, { Connection: 'close' })
      res.end()
      return
    }

    const payload = result.responseJson
    const outHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
      Connection: 'close'
    }
    if (sessionId) outHeaders['Mcp-Session-Id'] = sessionId
    res.writeHead(200, outHeaders)
    res.end(payload)
  }
}
