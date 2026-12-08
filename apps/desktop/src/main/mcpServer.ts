import http from 'http'
import { randomUUID } from 'crypto'
import { isClaudeAppDisconnected } from './agentConnect'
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

export type SwarmPhase = 'start' | 'thinking' | 'acting' | 'done' | 'error'

export type SwarmActionKind =
  | 'place'
  | 'trim_head'
  | 'trim_tail'
  | 'move'
  | 'blade'
  | 'remove'
  | 'grade'
  | 'look'
  | 'transition'
  | 'fade_in'
  | 'fade_out'
  | 'gain'
  | 'type'
  | 'analyze'
  | 'inspect'
  | 'sequence'
  | 'other'

export interface SwarmGradeDelta {
  look?: string
  exposure?: number
  contrast?: number
  saturation?: number
}

export interface SwarmEvent {
  id: string
  timestamp: number
  agent: string
  color?: string
  tool: string
  zone: SwarmZone
  icon: string
  label: string
  activityText?: string
  draft?: boolean
  phase?: SwarmPhase
  actionKind?: SwarmActionKind
  targetClipIds?: string[]
  targetAssetId?: string
  targetTrack?: string
  fromTime?: number
  toTime?: number
  duration?: number
  transitionKind?: 'dissolve' | 'dipToBlack' | 'wipe' | 'none'
  gradeDelta?: SwarmGradeDelta
  typedText?: string
  gainDb?: number
  fadeSec?: number
}

export interface MagicGhostClip {
  id: string
  trackID: string
  trackName?: string
  kind: 'video' | 'audio' | 'image' | 'solid' | 'text'
  start: number
  duration: number
  linkID?: string
  assetID?: string
  name?: string
}

export interface MagicShowOp {
  id?: string
  kind: SwarmActionKind
  clipId?: string
  targetClipIds?: string[]
  assetId?: string
  trackID?: string
  trackName?: string
  clipKind?: 'video' | 'audio' | 'image' | 'solid' | 'text'
  name?: string
  linkID?: string
  fromTime?: number
  toTime?: number
  start?: number
  duration?: number
  sourceStart?: number
  transitionKind?: 'dissolve' | 'dipToBlack' | 'wipe' | 'none'
  gradeDelta?: SwarmGradeDelta
  typedText?: string
  gainDb?: number
  fadeSec?: number
  label?: string
}

export interface MagicDagTask {
  id: string
  after: string[]
  wave: number
  tool: string
  args?: Record<string, unknown>
  label?: string
}

export interface MagicShowPlan {
  id: string
  agent: string
  color: string
  summary: string
  detail?: string
  baseRoomJson: string
  finalRoomJson: string
  draftToken?: string
  ops: MagicShowOp[]
  ghostClips: MagicGhostClip[]
  dag?: { tasks: MagicDagTask[] }
  source?: 'magic' | 'auto_edit' | 'draft' | 'mcp'
}

export type MagicStageState =
  | 'idle'
  | 'looking'
  | 'analyzing'
  | 'thinking'
  | 'editing'
  | 'done'
  | 'aborted'

export interface MagicStageNote {
  agent: string
  text: string
  detail: string
  changed: boolean
}

export interface MagicStageEvent {
  state: MagicStageState
  worker: string
  color: string
  activity?: string
  focusAssetId?: string
  progress?: { done: number; total: number }
  ghostClips?: MagicGhostClip[]
  showPlan?: MagicShowPlan
  note?: MagicStageNote
}

export function resolveAgentColor(name: string): string {
  const low = (name || '').toLowerCase()
  if (low.includes('claude')) return '#D97757'
  if (low.includes('codex') || low.includes('chatgpt') || low.includes('openai')) return '#10A37F'
  if (low.includes('antigravity')) return '#4EA1FF'
  if (low.includes('magic') || low.includes('auto edit') || low === 'local') return '#F59E0B'
  // 32-bit FNV-1a -> golden-angle HSB (s=0.68, v=0.96)
  let h = 2166136261 >>> 0
  for (let i = 0; i < low.length; i++) {
    h ^= low.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  const hue = ((h % 360000) * 0.61803398875) % 360
  const s = 0.68
  const v = 0.96
  const c = v * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = v - c
  let r = 0
  let g = 0
  let b = 0
  if (hue < 60) [r, g, b] = [c, x, 0]
  else if (hue < 120) [r, g, b] = [x, c, 0]
  else if (hue < 180) [r, g, b] = [0, c, x]
  else if (hue < 240) [r, g, b] = [0, x, c]
  else if (hue < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const hex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round((n + m) * 255)))
      .toString(16)
      .toUpperCase()
      .padStart(2, '0')
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

export function normalizeSwarmEvent(raw: Partial<SwarmEvent>, fallbackAgent: string): SwarmEvent {
  const agent = raw.agent || fallbackAgent || 'Agent'
  const zone = (raw.zone || 'timeline') as SwarmZone
  const ev: SwarmEvent = {
    id: raw.id || randomUUID(),
    timestamp: raw.timestamp || Date.now(),
    agent,
    color: raw.color || resolveAgentColor(agent),
    tool: raw.tool || '',
    zone,
    icon: raw.icon || 'edit',
    label: raw.label || raw.tool || 'Edit',
    draft: Boolean(raw.draft),
    phase: raw.phase || 'acting'
  }
  if (raw.activityText) ev.activityText = raw.activityText
  if (raw.actionKind) ev.actionKind = raw.actionKind
  if (Array.isArray(raw.targetClipIds) && raw.targetClipIds.length > 0) ev.targetClipIds = raw.targetClipIds
  if (raw.targetAssetId) ev.targetAssetId = raw.targetAssetId
  if (raw.targetTrack) ev.targetTrack = raw.targetTrack
  if (typeof raw.fromTime === 'number') ev.fromTime = raw.fromTime
  if (typeof raw.toTime === 'number') ev.toTime = raw.toTime
  if (typeof raw.duration === 'number') ev.duration = raw.duration
  if (raw.transitionKind) ev.transitionKind = raw.transitionKind
  if (raw.gradeDelta && typeof raw.gradeDelta === 'object') ev.gradeDelta = raw.gradeDelta
  if (typeof raw.typedText === 'string') ev.typedText = raw.typedText
  if (typeof raw.gainDb === 'number') ev.gainDb = raw.gainDb
  if (typeof raw.fadeSec === 'number') ev.fadeSec = raw.fadeSec
  return ev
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

export interface DesktopMcpToolResult {
  ok: boolean
  data: Record<string, unknown>
}

export interface DesktopMcpAugmentResult {
  data: Record<string, unknown>
  /** When true (e.g. a live desktop export job resolved an error returned by the headless native queue), clears result.isError. */
  clearError?: boolean
}

export interface DesktopMcpToolDelegate {
  interceptToolCall?: (
    toolName: string,
    args: Record<string, unknown>,
    ctx: { clientName: string; draftToken: string }
  ) => Promise<DesktopMcpToolResult | null>
  augmentToolResult?: (
    toolName: string,
    args: Record<string, unknown>,
    nativeData: Record<string, unknown> | null,
    nativeIsError: boolean,
    ctx: { clientName: string; draftToken: string }
  ) => Promise<DesktopMcpAugmentResult | null>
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
  private draftOwners = new Map<string, string>()
  private logs: McpActivityLog[] = []
  private cachedToolCount: number | null = null
  private toolDelegate: DesktopMcpToolDelegate | null = null
  private static readonly MAX_CLIENTS = 64
  private static readonly MAX_DRAFT_OWNERS = 64
  private static readonly MAX_BODY_BYTES = 32 * 1024 * 1024

  private pruneClientsIfNeeded(): void {
    while (this.clients.size > DesktopMcpServer.MAX_CLIENTS) {
      let oldestKey: string | null = null
      let oldestTs = Infinity
      for (const [k, info] of this.clients.entries()) {
        if (info.lastSeen < oldestTs) {
          oldestTs = info.lastSeen
          oldestKey = k
        }
      }
      if (!oldestKey) break
      this.clients.delete(oldestKey)
    }
  }

  private trackDraftOwner(token: string, owner: string): void {
    if (!token) return
    if (this.draftOwners.has(token)) this.draftOwners.delete(token)
    this.draftOwners.set(token, owner)
    while (this.draftOwners.size > DesktopMcpServer.MAX_DRAFT_OWNERS) {
      const firstKey = this.draftOwners.keys().next().value
      if (!firstKey) break
      this.draftOwners.delete(firstKey)
    }
  }

  constructor(
    private readonly onProjectMutated: (roomJson: string) => void,
    private readonly onPlaybackChanged: (action: string, time: number) => void,
    private readonly onStatusChanged: (status: McpServerStatus) => void,
    private readonly onUiStatePatched?: (patch: Record<string, unknown>) => void,
    private readonly onProjectMetaChanged?: (title: string, filePath: string) => void,
    private readonly onSwarmEvent?: (ev: SwarmEvent) => void,
    private readonly onMagicStage?: (ev: MagicStageEvent) => void
  ) {}

  start(preferredPort = DesktopMcpServer.DEFAULT_PORT): void {
    if (this.server) return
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
    // Keep loopback HTTP listener alive even when external agents are disabled so internal
    // Magic ?draft=<token> sessions (Claude Code / Codex CLI) continue working uninterrupted.
    if (!this.server) this.start()
    this.emitStatus()
    return this.getStatus()
  }

  setToolDelegate(delegate: DesktopMcpToolDelegate | null): void {
    this.toolDelegate = delegate
  }

  private resolveToolCount(): number {
    if (this.cachedToolCount !== null) return this.cachedToolCount
    try {
      const addon = getNativeAddon()
      if (addon?.mcpToolList) {
        const list = JSON.parse(addon.mcpToolList())
        if (Array.isArray(list) && list.length > 0) {
          this.cachedToolCount = list.length
          return this.cachedToolCount
        }
      }
    } catch {
      // fallback
    }
    return 77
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
        this.problem = `Port ${portNumber} is busy (another DirectCut instance?); fell back to an ephemeral port.`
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
      console.log(`[DirectCut] MCP Server listening at http://127.0.0.1:${this.port}/mcp (${this.resolveToolCount()} tools)`)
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

    const parsedReqUrl = new URL(rawUrl, 'http://127.0.0.1')
    const reqDraftToken = parsedReqUrl.searchParams.get('draft') || ''
    if (!this.enabled) {
      // With external AI Agents off, only permit active internal Magic ?draft=<token> runs.
      const addon = getNativeAddon()
      let validDraft = false
      if (reqDraftToken && addon?.computeDraftDiff) {
        try {
          const diff = JSON.parse(addon.computeDraftDiff(reqDraftToken)) as { ok?: boolean }
          validDraft = Boolean(diff.ok)
        } catch {
          validDraft = false
        }
      }
      if (!validDraft) {
        res.writeHead(403, { 'Content-Type': 'application/json', Connection: 'close' })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32001, message: 'DirectCut external AI agents are currently disabled.' }
          })
        )
        return
      }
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
    let rejectedTooLarge = false
    req.on('data', (chunk: Buffer) => {
      if (rejectedTooLarge) return
      total += chunk.length
      if (total > DesktopMcpServer.MAX_BODY_BYTES) {
        rejectedTooLarge = true
        chunks.length = 0
        if (!res.headersSent) {
          res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' })
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32600, message: 'Payload Too Large (max 32 MB)' }
            })
          )
        }
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (rejectedTooLarge) return
      const body = Buffer.concat(chunks).toString('utf8')
      void this.dispatchBody(rawUrl, req.headers, body, res).catch((err) => {
        if (!res.headersSent) {
          const msg = err instanceof Error ? err.message : String(err)
          res.writeHead(500, { 'Content-Type': 'application/json', Connection: 'close' })
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: null,
              error: { code: -32603, message: `Desktop MCP internal error: ${msg}` }
            })
          )
        }
      })
    })
  }

  private async dispatchBody(
    rawUrl: string,
    headers: http.IncomingHttpHeaders,
    body: string,
    res: http.ServerResponse
  ): Promise<void> {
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
    const fromHeader = String(headers['x-directcut-from'] || headers['x-editroom-from'] || '')
      .trim()
      .toLowerCase()
    if (fromHeader === 'claude-app' && !draftToken && isClaudeAppDisconnected()) {
      if (parsed?.id === undefined) {
        res.writeHead(202, { Connection: 'close' })
        res.end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id ?? null,
          error: {
            code: -32001,
            message: 'DirectCut is disconnected from Claude Desktop. Reconnect Claude in Settings > AI Agents.'
          }
        })
      )
      return
    }

    const method = typeof parsed?.method === 'string' ? parsed.method : ''
    let sessionId = typeof headers['mcp-session-id'] === 'string' ? headers['mcp-session-id'] : ''
    let clientName = 'Agent'

    if (method === 'initialize') {
      sessionId = randomUUID().toUpperCase()
      const params = (parsed?.params as Record<string, unknown>) || {}
      const info = (params.clientInfo as Record<string, unknown>) || {}
      clientName = normalizeClientName(typeof info.name === 'string' ? info.name : 'Agent')
      this.clients.set(sessionId, { id: sessionId, name: clientName, lastSeen: Date.now(), calls: 0 })
      this.pruneClientsIfNeeded()
    } else if (sessionId) {
      const existing = this.clients.get(sessionId)
      if (existing) {
        existing.lastSeen = Date.now()
        clientName = existing.name
      } else if (!draftToken) {
        this.clients.set(sessionId, { id: sessionId, name: 'Agent', lastSeen: Date.now(), calls: 0 })
        this.pruneClientsIfNeeded()
      }
    }
    if (draftToken && clientName === 'Agent') {
      const owner = this.draftOwners.get(draftToken)
      if (owner) clientName = owner
    }

    let toolName = ''
    let toolArgs: Record<string, unknown> = {}
    if (method === 'tools/call') {
      const params = (parsed?.params as Record<string, unknown>) || {}
      toolName = typeof params.name === 'string' ? params.name : ''
      toolArgs = (params.arguments as Record<string, unknown>) || {}
    }

    // Desktop-exclusive / bidirectional Electron tool interception (tabs, shortcuts, updater, magic config)
    if (method === 'tools/call' && toolName && !draftToken && this.toolDelegate?.interceptToolCall) {
      let intercepted: DesktopMcpToolResult | null = null
      try {
        intercepted = await this.toolDelegate.interceptToolCall(toolName, toolArgs, { clientName, draftToken })
      } catch (err) {
        intercepted = {
          ok: false,
          data: { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      }
      if (intercepted) {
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
          ok: intercepted.ok
        })
        if (this.logs.length > 30) this.logs.length = 30
        this.emitStatus()

        if (parsed?.id === undefined) {
          res.writeHead(202, { Connection: 'close' })
          res.end()
          return
        }
        const rpcResp = JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(intercepted.data) }],
            ...(intercepted.ok ? {} : { isError: true })
          }
        })
        const outHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(rpcResp, 'utf8')),
          Connection: 'close'
        }
        if (sessionId) outHeaders['Mcp-Session-Id'] = sessionId
        res.writeHead(200, outHeaders)
        res.end(rpcResp)
        return
      }
    }

    const result = addon.mcpDispatch(body, clientName, draftToken)

    if (method === 'tools/call') {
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

    let parsedSwarm: SwarmEvent | null = null
    if (result.swarmEventJson) {
      try {
        parsedSwarm = normalizeSwarmEvent(
          JSON.parse(result.swarmEventJson) as Partial<SwarmEvent>,
          clientName
        )
      } catch {
        // ignore invalid swarm payload
      }
    }

    const isDraftFlow = Boolean(draftToken) || toolName === 'draft_session'
    let deferredMutationToShow = false

    // Emit non-blocking Editroom-style MagicThinking / MagicShow stage events for external draft sessions.
    if (this.onMagicStage && method === 'tools/call') {
      const color = parsedSwarm?.color || resolveAgentColor(clientName)

      if (draftToken) {
        const readTools = new Set(['list_media', 'search_media', 'get_project', 'get_workspace_state'])
        const analyzeTools = new Set(['analyze_media', 'look_at_media', 'get_transcript', 'transcribe_media', 'note_media'])
        let stageState: MagicStageState = 'thinking'
        if (readTools.has(toolName)) stageState = 'looking'
        else if (analyzeTools.has(toolName)) stageState = 'analyzing'

        let ghostClips: MagicGhostClip[] | undefined
        if (stageState === 'thinking' && addon.computeDraftDiff) {
          try {
            const diffObj = JSON.parse(addon.computeDraftDiff(draftToken)) as { ghostClips?: MagicGhostClip[] }
            if (Array.isArray(diffObj.ghostClips) && diffObj.ghostClips.length > 0) {
              ghostClips = diffObj.ghostClips
            }
          } catch {
            // ignore
          }
        }
        this.onMagicStage({
          state: stageState,
          worker: clientName,
          color,
          activity: parsedSwarm?.activityText || parsedSwarm?.label || toolName,
          ...(parsedSwarm?.targetAssetId ? { focusAssetId: parsedSwarm.targetAssetId } : {}),
          ...(ghostClips ? { ghostClips } : {})
        })
      } else if (toolName === 'draft_session') {
        const action = typeof toolArgs.action === 'string' ? toolArgs.action : ''
        const argTok = typeof toolArgs.token === 'string' ? toolArgs.token : ''
        if (action === 'open') {
          try {
            const respObj = JSON.parse(result.responseJson) as {
              result?: { content?: Array<{ text?: string }> }
            }
            const txt = respObj.result?.content?.[0]?.text
            if (txt) {
              const opened = JSON.parse(txt) as { token?: string }
              if (opened.token) this.trackDraftOwner(opened.token, clientName)
            }
          } catch {
            // ignore
          }
          this.onMagicStage({
            state: 'looking',
            worker: clientName,
            color,
            activity: `${clientName} opened draft sandbox`
          })
        } else if (action === 'discard') {
          if (argTok) this.draftOwners.delete(argTok)
          this.onMagicStage({ state: 'idle', worker: clientName, color })
        } else if (action === 'commit' && result.committedShowDiffJson) {
          if (argTok) this.draftOwners.delete(argTok)
          try {
            const diffObj = JSON.parse(result.committedShowDiffJson) as {
              baseRoomJson?: string
              finalRoomJson?: string
              planOps?: MagicShowOp[]
              ghostClips?: MagicGhostClip[]
            }
            const ops = Array.isArray(diffObj.planOps) ? diffObj.planOps : []
            const ghosts = Array.isArray(diffObj.ghostClips) ? diffObj.ghostClips : []
            if (diffObj.baseRoomJson && diffObj.finalRoomJson && ops.length > 0) {
              const showPlan: MagicShowPlan = {
                id: randomUUID(),
                agent: clientName,
                color,
                summary: `${clientName} applied ${ops.length} edit(s)`,
                detail: `${clientName} · MCP Draft`,
                baseRoomJson: diffObj.baseRoomJson,
                finalRoomJson: diffObj.finalRoomJson,
                ops,
                ghostClips: ghosts,
                source: 'mcp'
              }
              deferredMutationToShow = true
              this.onMagicStage({
                state: 'editing',
                worker: clientName,
                color,
                activity: 'Applying edits...',
                ghostClips: ghosts,
                showPlan,
                note: {
                  agent: clientName,
                  text: showPlan.summary,
                  detail: showPlan.detail || clientName,
                  changed: true
                }
              })
            } else {
              this.onMagicStage({
                state: 'done',
                worker: clientName,
                color,
                note: { agent: clientName, text: `${clientName} committed draft`, detail: 'MCP', changed: Boolean(result.liveProjectMutated) }
              })
            }
          } catch {
            this.onMagicStage({ state: 'idle', worker: clientName, color })
          }
        }
      } else if (
        toolName === 'case_library' &&
        toolArgs.action === 'load' &&
        Boolean(toolArgs.animate) &&
        result.committedShowDiffJson
      ) {
        try {
          const diffObj = JSON.parse(result.committedShowDiffJson) as {
            caseId?: string
            baseRoomJson?: string
            finalRoomJson?: string
            planOps?: MagicShowOp[]
            ghostClips?: MagicGhostClip[]
          }
          const ops = Array.isArray(diffObj.planOps) ? diffObj.planOps : []
          const ghosts = Array.isArray(diffObj.ghostClips) ? diffObj.ghostClips : []
          const caseLabel = diffObj.caseId || (typeof toolArgs.case_id === 'string' ? toolArgs.case_id : 'case')
          if (diffObj.baseRoomJson && diffObj.finalRoomJson && ops.length > 0) {
            const showPlan: MagicShowPlan = {
              id: randomUUID(),
              agent: clientName,
              color,
              summary: `${clientName} replayed ${caseLabel} (${ops.length} edits)`,
              detail: `${clientName} · Case Library`,
              baseRoomJson: diffObj.baseRoomJson,
              finalRoomJson: diffObj.finalRoomJson,
              ops,
              ghostClips: ghosts,
              source: 'mcp'
            }
            deferredMutationToShow = true
            this.onMagicStage({
              state: 'editing',
              worker: clientName,
              color,
              activity: `Replaying ${caseLabel}...`,
              ghostClips: ghosts,
              showPlan,
              note: {
                agent: clientName,
                text: showPlan.summary,
                detail: showPlan.detail || clientName,
                changed: true
              }
            })
          }
        } catch {
          // fall through to normal project mutation
        }
      }
    }

    if (result.liveProjectMutated && result.updatedRoomJson && !deferredMutationToShow) {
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
    if (parsedSwarm && !isDraftFlow && !deferredMutationToShow) {
      this.onSwarmEvent?.(parsedSwarm)
    }

    this.emitStatus()

    if (result.isNotification) {
      res.writeHead(202, { Connection: 'close' })
      res.end()
      return
    }

    let payload = result.responseJson
    if (method === 'tools/call' && toolName && this.toolDelegate?.augmentToolResult) {
      try {
        const respObj = JSON.parse(payload) as {
          result?: { isError?: boolean; content?: Array<{ type?: string; text?: string }> }
        }
        const firstText = respObj.result?.content?.[0]?.text
        let nativeData: Record<string, unknown> | null = null
        if (typeof firstText === 'string' && firstText.trim().startsWith('{')) {
          try {
            nativeData = JSON.parse(firstText) as Record<string, unknown>
          } catch {
            nativeData = null
          }
        }
        const augmented = await this.toolDelegate.augmentToolResult(
          toolName,
          toolArgs,
          nativeData,
          Boolean(respObj.result?.isError),
          { clientName, draftToken }
        )
        if (augmented && respObj.result && Array.isArray(respObj.result.content) && respObj.result.content[0]) {
          respObj.result.content[0].text = JSON.stringify(augmented.data)
          if (augmented.clearError) {
            delete respObj.result.isError
          }
          payload = JSON.stringify(respObj)
        }
      } catch {
        // preserve native payload on augmentation error
      }
    }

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
