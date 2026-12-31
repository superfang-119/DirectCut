// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import http from 'http'
import { randomUUID } from 'crypto'
import {
  MCP_SSOT_TOOLS,
  MCP_SSOT_TOOL_COUNT,
  MCP_SSOT_TOOL_MAP,
  resolveMcpToolAlias
} from '../shared/mcpGeneratedCatalog'
import type {
  MagicDagTask,
  MagicGhostClip,
  MagicShowOp,
  MagicShowPlan,
  MagicStageEvent,
  MagicStageNote,
  MagicStageState,
  SwarmActionKind,
  SwarmEvent,
  SwarmGradeDelta,
  SwarmPhase,
  SwarmZone
} from '../shared/desktopContracts'
import { isClaudeAppDisconnected } from './agentConnect'
import {
  getSharedGpuSerialMutex,
  shouldAcquireLocalGpuLock,
  waitForNativeRenderIdleIfNeeded
} from './gpuSerialMutex'
import { ensureNativeAddonAsync, getLoadedNativeAddon, markNativeProjectTouched } from './nativeBridge'
import { projectSyncGate } from './projectSyncGate'

export type {
  MagicDagTask,
  MagicGhostClip,
  MagicShowOp,
  MagicShowPlan,
  MagicStageEvent,
  MagicStageNote,
  MagicStageState,
  SwarmActionKind,
  SwarmEvent,
  SwarmGradeDelta,
  SwarmPhase,
  SwarmZone
}

const MCP_EDIT_ONLY_GROUPS = 'edit,media,export,system'
const MCP_EDIT_ONLY_TOOL_COUNT = MCP_SSOT_TOOLS.filter((t) => t.group !== 'studio').length

/**
 * Checks whether `toolName` (including legacy aliases) is permitted under an explicit `?groups=...` query scope.
 * Returns null if allowed, or the resolved tool group name if denied.
 */
function checkGroupScopeDenied(toolName: string, groupsQuery: string): { denied: boolean; toolGroup: string } {
  const raw = groupsQuery.trim().toLowerCase()
  if (!raw || raw === 'all' || raw === '*') return { denied: false, toolGroup: '' }
  const allowed = new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  )
  if (allowed.size === 0 || allowed.has('all') || allowed.has('*')) {
    return { denied: false, toolGroup: '' }
  }
  const canonical = resolveMcpToolAlias(toolName)?.targetName || toolName
  const meta = (MCP_SSOT_TOOL_MAP as Record<string, { group?: string } | undefined>)[canonical]
  if (!meta?.group) {
    // Unknown tool names are left to standard JSON-RPC validation downstream
    return { denied: false, toolGroup: '' }
  }
  return { denied: !allowed.has(meta.group.toLowerCase()), toolGroup: meta.group }
}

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
  editOnlyMode?: boolean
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
  shouldAugmentToolResult?: (toolName: string) => boolean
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
  private editOnlyMode = false
  private syncedAddonEditOnly: boolean | null = null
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

  setEditOnlyMode(enabled: boolean): McpServerStatus {
    const next = Boolean(enabled)
    const changed = this.editOnlyMode !== next
    this.editOnlyMode = next
    const addon = getLoadedNativeAddon()
    if (addon?.syncUiState) {
      try {
        addon.syncUiState(JSON.stringify({ edit_only: next }))
        this.syncedAddonEditOnly = next
      } catch {
        // retry lazily when addon becomes available in dispatchBody
      }
    } else {
      this.syncedAddonEditOnly = null
    }
    if (changed) {
      this.cachedToolCount = null
      this.emitStatus()
    }
    return this.getStatus()
  }

  isEditOnlyMode(): boolean {
    return this.editOnlyMode
  }

  private resolveToolCount(): number {
    if (this.editOnlyMode) return MCP_EDIT_ONLY_TOOL_COUNT
    if (this.cachedToolCount !== null) return this.cachedToolCount
    try {
      const addon = getLoadedNativeAddon()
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
    return MCP_SSOT_TOOL_COUNT
  }

  refreshToolCount(): void {
    const prev = this.cachedToolCount
    this.cachedToolCount = null
    const next = this.resolveToolCount()
    if (prev !== next) this.emitStatus()
  }

  getStatus(): McpServerStatus {
    return {
      enabled: this.enabled,
      running: this.running,
      port: this.port,
      endpoint: this.port > 0 ? `http://127.0.0.1:${this.port}/mcp` : `http://127.0.0.1:${DesktopMcpServer.DEFAULT_PORT}/mcp`,
      problem: this.problem,
      toolCount: this.resolveToolCount(),
      editOnlyMode: this.editOnlyMode,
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
    if (!this.enabled && !reqDraftToken) {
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
    const addon = await ensureNativeAddonAsync()
    if (!addon || !addon.mcpDispatch) {
      res.writeHead(503, { 'Content-Type': 'application/json', Connection: 'close' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Native MCP engine not loaded.' } }))
      return
    }
    if (this.syncedAddonEditOnly !== this.editOnlyMode && addon.syncUiState) {
      try {
        addon.syncUiState(JSON.stringify({ edit_only: this.editOnlyMode }))
        this.syncedAddonEditOnly = this.editOnlyMode
      } catch {
        // ignore native sync error
      }
    }

    const parsedUrlPre = new URL(rawUrl, 'http://127.0.0.1')
    const draftTokenPre = parsedUrlPre.searchParams.get('draft') || ''
    if (!this.enabled) {
      let validDraft = false
      if (draftTokenPre && addon.computeDraftDiff) {
        try {
          const diff = JSON.parse(addon.computeDraftDiff(draftTokenPre)) as { ok?: boolean }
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
    const groupsQuery = parsedUrl.searchParams.get('groups') || ''
    const clientQuery = (parsedUrl.searchParams.get('client') || '').trim().slice(0, 64)
    const incAliasesRaw = (parsedUrl.searchParams.get('include_aliases') || '').trim().toLowerCase()
    const includeAliasesQuery = incAliasesRaw === '1' || incAliasesRaw === 'true' || incAliasesRaw === 'yes'
    const compactRaw = (parsedUrl.searchParams.get('compact') || '').trim().toLowerCase()
    const compactQuery = compactRaw === '1' || compactRaw === 'true' || compactRaw === 'yes'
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
      clientName = clientQuery || normalizeClientName(typeof info.name === 'string' ? info.name : 'Agent')
      this.clients.set(sessionId, { id: sessionId, name: clientName, lastSeen: Date.now(), calls: 0 })
      this.pruneClientsIfNeeded()
    } else if (sessionId) {
      const existing = this.clients.get(sessionId)
      if (existing) {
        existing.lastSeen = Date.now()
        clientName = clientQuery || existing.name
        if (clientQuery && existing.name !== clientQuery) existing.name = clientQuery
      } else if (!draftToken) {
        clientName = clientQuery || 'Agent'
        this.clients.set(sessionId, { id: sessionId, name: clientName, lastSeen: Date.now(), calls: 0 })
        this.pruneClientsIfNeeded()
      }
    } else if (clientQuery) {
      clientName = clientQuery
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

    // Hard server-side ?groups= enforcement on tools/call so scoped crew desks cannot bypass tool restrictions
    if (method === 'tools/call' && toolName && groupsQuery) {
      const scopeCheck = checkGroupScopeDenied(toolName, groupsQuery)
      if (scopeCheck.denied) {
        this.logs.unshift({
          time: Date.now(),
          client: clientName,
          method,
          tool: toolName,
          ok: false
        })
        if (this.logs.length > 30) this.logs.length = 30
        this.emitStatus()
        const deniedResp = JSON.stringify({
          jsonrpc: '2.0',
          id: parsed?.id ?? null,
          error: {
            code: -32003,
            message: `GROUP_SCOPE_DENIED: Tool "${toolName}" (group "${scopeCheck.toolGroup}") is not permitted for scoped endpoint groups="${groupsQuery}".`
          }
        })
        const deniedHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(deniedResp, 'utf8')),
          Connection: 'close'
        }
        if (sessionId) deniedHeaders['Mcp-Session-Id'] = sessionId
        res.writeHead(200, deniedHeaders)
        res.end(deniedResp)
        return
      }
    }

    // Desktop-exclusive / bidirectional Electron tool interception (tabs, shortcuts, updater, magic config, crew/notes, spend/eta)
    const toolActionLow = typeof toolArgs.action === 'string' ? toolArgs.action.trim().toLowerCase() : ''
    const allowDraftIntercept =
      toolName === 'manage_agent_crew' ||
      toolName === 'manage_director_notes' ||
      (toolName === 'manage_providers' && (toolActionLow === 'get_budget' || toolActionLow === 'estimate_cost')) ||
      (toolName === 'model_manager' && toolActionLow === 'list_downloads') ||
      (toolName === 'manage_engine' &&
        (toolActionLow === 'estimate_eta' ||
          toolActionLow === 'explain_failure' ||
          toolActionLow === 'list_recipes' ||
          toolActionLow === 'verify_recipe' ||
          toolActionLow === 'list_downloads'))
    if (method === 'tools/call' && toolName && (!draftToken || allowDraftIntercept) && this.toolDelegate?.interceptToolCall) {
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

    // Forward HTTP query ?groups=, ?include_aliases=, and editOnlyMode default filter into JSON-RPC params for tools/list
    // Also re-serialize tools/call when interceptToolCall enriched/mutated toolArgs in-place before returning null
    // (e.g. build_website_sizzle injecting live SSRF-guarded HTML snapshots into args.html).
    let dispatchBodyStr = body
    if (method === 'tools/call' && parsed && toolArgs && typeof parsed.params === 'object' && parsed.params !== null) {
      const nextParams: Record<string, unknown> = { ...(parsed.params as Record<string, unknown>), arguments: toolArgs }
      const nextBodyStr = JSON.stringify({ ...parsed, params: nextParams })
      if (nextBodyStr !== body) {
        dispatchBodyStr = nextBodyStr
      }
    }
    if (method === 'tools/list' && parsed) {
      const prevParams =
        parsed.params && typeof parsed.params === 'object' && !Array.isArray(parsed.params)
          ? (parsed.params as Record<string, unknown>)
          : {}
      const hasExplicitGroups = Boolean(
        groupsQuery || (typeof prevParams.groups === 'string' && prevParams.groups.trim().length > 0)
      )
      const shouldInjectEditOnlyGroups = this.editOnlyMode && !hasExplicitGroups
      if (groupsQuery || includeAliasesQuery || compactQuery || shouldInjectEditOnlyGroups) {
        const nextParams: Record<string, unknown> = { ...prevParams }
        if (groupsQuery && !nextParams.groups) nextParams.groups = groupsQuery
        else if (shouldInjectEditOnlyGroups) nextParams.groups = MCP_EDIT_ONLY_GROUPS
        if (includeAliasesQuery && nextParams.include_aliases === undefined) nextParams.include_aliases = true
        if (compactQuery && nextParams.compact === undefined) nextParams.compact = true
        dispatchBodyStr = JSON.stringify({ ...parsed, params: nextParams })
      }
    }

    const execDispatch = async () => {
      if (method === 'tools/call') await projectSyncGate.waitForIdle({ propagateFailure: toolName !== 'open_project' })
      return addon.mcpDispatchAsync
        ? await addon.mcpDispatchAsync(dispatchBodyStr, clientName, draftToken)
        : addon.mcpDispatch(dispatchBodyStr, clientName, draftToken)
    }

    // Single-GPU serial mutex gate (applies to live AND ?draft= requests; exempts dry-run & remote providers)
    const needsGpuLock = method === 'tools/call' && toolName && shouldAcquireLocalGpuLock(toolName, toolArgs)
    const result = needsGpuLock
      ? await getSharedGpuSerialMutex().runExclusive(
          { holder: clientName, tool: toolName, deskId: clientName },
          async () => {
            const disp = await execDispatch()
            try {
              const parsedResp = JSON.parse(disp.responseJson) as {
                result?: { isError?: boolean; content?: Array<{ text?: string }> }
              }
              const txt = parsedResp.result?.content?.[0]?.text
              const parsedPayload = txt ? (JSON.parse(txt) as Record<string, unknown>) : null
              await waitForNativeRenderIdleIfNeeded(
                toolName,
                toolArgs,
                parsedResp.result?.isError ? null : parsedPayload,
                async () => {
                  const qReq = JSON.stringify({
                    jsonrpc: '2.0',
                    id: 0,
                    method: 'tools/call',
                    params: { name: 'get_job_queue', arguments: {} }
                  })
                  const qRes = addon.mcpDispatchAsync
                    ? await addon.mcpDispatchAsync(qReq, 'GpuMutexPoll', '')
                    : addon.mcpDispatch(qReq, 'GpuMutexPoll', '')
                  const qRpc = JSON.parse(qRes.responseJson) as {
                    result?: { content?: Array<{ text?: string }> }
                  }
                  const qt = qRpc.result?.content?.[0]?.text
                  return qt ? (JSON.parse(qt) as { jobs?: Array<{ status?: string }> }) : null
                }
              )
            } catch {
              // ignore queue poll parse errors; lock releases in finally
            }
            return disp
          }
        )
      : await execDispatch()
    if (result.liveProjectMutated) markNativeProjectTouched()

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
    const shouldAugment =
      method === 'tools/call' &&
      Boolean(toolName) &&
      Boolean(this.toolDelegate?.augmentToolResult) &&
      (!this.toolDelegate?.shouldAugmentToolResult || this.toolDelegate.shouldAugmentToolResult(toolName))
    if (shouldAugment && this.toolDelegate?.augmentToolResult) {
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
