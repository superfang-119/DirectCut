// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CREW_ROLE_DEFAULTS,
  type CrewDeskSession,
  type CrewDraftComparisonResult,
  type CrewDraftDiffSummary,
  type CrewPresetId,
  type CrewProjectMetrics,
  type CrewQueuedPrompt,
  type CrewRole,
  type CrewSendPromptOptions,
  type CrewSendPromptResult,
  type CrewSpawnDeskOptions,
  type CrewTurnSummary
} from '../../shared/agentCrewTypes'
import type {
  CrewInboxItem,
  CrewMemorySnapshot,
  DirectorNote
} from '../../shared/agentCrewTypes'
import type { StudioByoaAgentInfo, StudioByoaStreamEvent } from '../../shared/telaIpcTypes'
import { getSharedGpuSerialMutex } from '../gpuSerialMutex'
import { discoverLocalByoaAgents, resolveWindowsCliSpawn } from './byoaAgents'

export interface AgentCrewBridgeDeps {
  getMcpEndpoint: () => string
  getWorkspaceDir: () => string
  callNativeTool: (
    toolName: string,
    args: Record<string, unknown>,
    clientName?: string,
    draftToken?: string
  ) => Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }>
  computeDraftDiff?: (token: string) => Record<string, unknown> | null
  savePreMergeSnapshot?: (label: string) => Promise<void>
  captureProjectMetrics?: () => CrewProjectMetrics | null
  getMemoryPromptSection?: () => string
  discoverAgents?: () => StudioByoaAgentInfo[]
  spawnProcess?: typeof spawn
}

const MAX_EVENTS_PER_DESK = 400
const MAX_SUMMARIES_PER_DESK = 12
const NEEDS_YOU_RE = /PENDING_USER_CONFIRMATION|needs?\s+your\s+confirm|请确认|是否继续|approve\?/i
const INVALID_SESSION_RE = /session.*not found|unknown session|invalid.*resume|cannot resume/i

function killProcessTree(child: ChildProcess): void {
  const pid = child.pid
  try {
    if (process.platform === 'win32' && pid) {
      execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], {
        stdio: 'ignore',
        timeout: 5000
      })
      return
    }
    child.kill('SIGTERM')
  } catch {
    try {
      child.kill()
    } catch {
      // ignore
    }
  }
}

function parseCrewLine(
  agentId: string,
  rawLine: string,
  model?: string
): { evt: StudioByoaStreamEvent; sessionId?: string; toolName?: string } {
  const now = new Date().toISOString()
  const trimmed = rawLine.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      const sidRaw = obj.session_id ?? obj.sessionId ?? obj.conversation_id ?? obj.thread_id
      const sessionId = typeof sidRaw === 'string' && sidRaw.trim() ? sidRaw.trim() : undefined
      const typ = String(obj.type || '')
      if (typ.includes('tool') || obj.tool_name || obj.name) {
        const toolName = String(obj.tool_name || obj.name || typ || trimmed)
        return {
          sessionId,
          toolName,
          evt: {
            type: 'tool',
            agentId,
            model,
            text: toolName,
            timestamp: now
          }
        }
      }
      if (typeof obj.text === 'string' && obj.text.trim()) {
        return {
          sessionId,
          evt: { type: 'assistant', agentId, model, text: obj.text, timestamp: now }
        }
      }
      if (obj.message && typeof obj.message === 'object') {
        const msg = obj.message as Record<string, unknown>
        if (typeof msg.content === 'string') {
          return {
            sessionId,
            evt: { type: 'assistant', agentId, model, text: msg.content, timestamp: now }
          }
        }
      }
      if (sessionId) {
        return {
          sessionId,
          evt: { type: 'log', agentId, model, text: rawLine, timestamp: now }
        }
      }
    } catch {
      // fall through as plain log line
    }
  }
  return { evt: { type: 'log', agentId, model, text: rawLine, timestamp: now } }
}

export interface CrewCliMcpBindOptions {
  mcpEndpointUrl?: string
  claudeMcpConfigPath?: string
}

export function buildCrewCliArgs(
  agentId: string,
  model: string,
  fullPrompt: string,
  sessionId?: string,
  mcpBind?: CrewCliMcpBindOptions
): string[] {
  const sid = (sessionId || '').trim()
  const epUrl = (mcpBind?.mcpEndpointUrl || '').trim()
  if (agentId === 'codex') {
    const args = sid
      ? ['exec', 'resume', sid, '--json', '--skip-git-repo-check']
      : ['exec', '--json', '--skip-git-repo-check']
    if (epUrl) {
      const safeTomlUrl = epUrl.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      args.push('-c', `mcp_servers.directcut.url="${safeTomlUrl}"`)
    }
    if (model) args.push('-m', model)
    args.push(fullPrompt)
    return args
  }
  if (agentId === 'claude') {
    const args = ['-p', fullPrompt, '--output-format', 'stream-json', '--verbose']
    if (mcpBind?.claudeMcpConfigPath) {
      args.push('--mcp-config', mcpBind.claudeMcpConfigPath)
    }
    if (sid) args.push('--resume', sid)
    if (model) args.push('--model', model)
    return args
  }
  if (agentId === 'agy') {
    const args = ['--output-format', 'stream-json', '-p', fullPrompt]
    if (model) args.push('--model', model)
    return args
  }
  if (agentId === 'dsh') {
    return ['--profile', 'headless', fullPrompt]
  }
  if (agentId === 'gemini' || agentId === 'kimi') {
    const args = ['-p', fullPrompt]
    if (model) args.push('-m', model)
    return args
  }
  return [fullPrompt]
}

function summarizeDiffPayload(
  raw: Record<string, unknown> | null,
  deskId?: string,
  token?: string
): CrewDraftDiffSummary {
  if (!raw || raw.ok === false) {
    return {
      ok: false,
      deskId,
      token,
      addedCount: 0,
      removedCount: 0,
      modifiedCount: 0,
      durationDeltaSec: 0,
      error: typeof raw?.error === 'string' ? raw.error : 'Draft diff unavailable'
    }
  }
  const added = Array.isArray(raw.added) ? raw.added : []
  const removed = Array.isArray(raw.removed) ? raw.removed : []
  const modified = Array.isArray(raw.modified) ? raw.modified : []
  const ghostClips = Array.isArray(raw.ghostClips)
    ? (raw.ghostClips as Array<Record<string, unknown>>)
    : undefined
  const durationDeltaSec =
    typeof raw.duration_delta === 'number'
      ? raw.duration_delta
      : typeof raw.durationDeltaSec === 'number'
        ? raw.durationDeltaSec
        : 0
  return {
    ok: true,
    deskId,
    token,
    addedCount: added.length,
    removedCount: removed.length,
    modifiedCount: modified.length,
    durationDeltaSec,
    raw,
    ghostClips
  }
}

function buildTurnSummaryHeadline(summary: Omit<CrewTurnSummary, 'headline'>): string {
  const parts: string[] = []
  if (summary.toolCalls.length > 0) parts.push(`${summary.toolCalls.length} tool(s)`)
  if (typeof summary.clipsDelta === 'number' && summary.clipsDelta !== 0) {
    parts.push(`clips ${summary.clipsDelta > 0 ? '+' : ''}${summary.clipsDelta}`)
  }
  if (typeof summary.captionsDelta === 'number' && summary.captionsDelta !== 0) {
    parts.push(`captions ${summary.captionsDelta > 0 ? '+' : ''}${summary.captionsDelta}`)
  }
  if (typeof summary.shotsDelta === 'number' && summary.shotsDelta !== 0) {
    parts.push(`shots ${summary.shotsDelta > 0 ? '+' : ''}${summary.shotsDelta}`)
  }
  if (typeof summary.durationDeltaSec === 'number' && Math.abs(summary.durationDeltaSec) >= 0.01) {
    parts.push(`dur ${summary.durationDeltaSec > 0 ? '+' : ''}${summary.durationDeltaSec.toFixed(2)}s`)
  }
  const sec = (summary.durationMs / 1000).toFixed(1)
  return parts.length > 0
    ? `Turn #${summary.turnIndex} (${sec}s): ${parts.join(' · ')}`
    : `Turn #${summary.turnIndex} finished in ${sec}s`
}

export class AgentCrewManager {
  readonly maxActiveDesks: number
  private deps: AgentCrewBridgeDeps
  private desks = new Map<string, CrewDeskSession>()
  private children = new Map<string, ChildProcess>()
  private lastProjectSummaryByDesk = new Map<string, string>()
  private seq = 0
  private queueSeq = 0
  private listeners = new Set<(desks: CrewDeskSession[]) => void>()
  private eventListeners = new Set<(deskId: string, evt: StudioByoaStreamEvent) => void>()

  constructor(deps: AgentCrewBridgeDeps, maxActiveDesks?: number) {
    this.deps = deps
    const envMax = Number.parseInt(process.env.DIRECTCUT_MAX_CREW_DESKS || '4', 10)
    const fallback = Number.isFinite(envMax) && envMax >= 1 ? envMax : 4
    this.maxActiveDesks =
      typeof maxActiveDesks === 'number' && Number.isFinite(maxActiveDesks) && maxActiveDesks >= 1
        ? Math.floor(maxActiveDesks)
        : fallback
  }

  configure(deps: AgentCrewBridgeDeps): void {
    this.deps = deps
  }

  onDesksChange(listener: (desks: CrewDeskSession[]) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onDeskEvent(listener: (deskId: string, evt: StudioByoaStreamEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => {
      this.eventListeners.delete(listener)
    }
  }

  private emitDesks(): void {
    if (this.listeners.size === 0) return
    const snap = this.listDesks()
    for (const fn of this.listeners) {
      try {
        fn(snap)
      } catch {
        // ignore listener errors
      }
    }
  }

  private cloneDesk(d: CrewDeskSession, eventLimit?: number): CrewDeskSession {
    return {
      ...d,
      queuedPrompts: (d.queuedPrompts || []).map((q) => ({
        ...q,
        ...(q.noteIds ? { noteIds: [...q.noteIds] } : {})
      })),
      turnSummaries: (d.turnSummaries || []).map((s) => ({
        ...s,
        toolCalls: [...s.toolCalls]
      })),
      events: eventLimit ? d.events.slice(-eventLimit) : [...d.events]
    }
  }

  private pushEvent(desk: CrewDeskSession, evt: StudioByoaStreamEvent): void {
    desk.events.push(evt)
    if (desk.events.length > MAX_EVENTS_PER_DESK) {
      desk.events.splice(0, desk.events.length - MAX_EVENTS_PER_DESK)
    }
    desk.updatedAt = Date.now()
    for (const fn of this.eventListeners) {
      try {
        fn(desk.deskId, evt)
      } catch {
        // ignore
      }
    }
    this.emitDesks()
  }

  listAgents(): StudioByoaAgentInfo[] {
    return (this.deps.discoverAgents ?? discoverLocalByoaAgents)()
  }

  listDesks(): CrewDeskSession[] {
    return Array.from(this.desks.values()).map((d) => this.cloneDesk(d, 120))
  }

  getDesk(deskId: string): CrewDeskSession | null {
    const d = this.desks.get(deskId)
    return d ? this.cloneDesk(d) : null
  }

  buildEndpointUrl(mcpGroups: string, deskId: string, draftToken?: string): string {
    const baseRaw = this.deps.getMcpEndpoint() || 'http://127.0.0.1:47920/mcp'
    const base = baseRaw.split('?')[0]
    const qs = new URLSearchParams()
    qs.set('groups', mcpGroups || 'all')
    qs.set('compact', '1')
    qs.set('client', deskId)
    if (draftToken) qs.set('draft', draftToken)
    return `${base}?${qs.toString()}`
  }

  async spawnDesk(opts: CrewSpawnDeskOptions = {}): Promise<{ ok: boolean; desk?: CrewDeskSession; error?: string }> {
    if (this.desks.size >= this.maxActiveDesks) {
      return {
        ok: false,
        error: `MAX_CREW_DESKS_REACHED: maximum ${this.maxActiveDesks} active desks allowed (override via DIRECTCUT_MAX_CREW_DESKS).`
      }
    }

    const role: CrewRole = opts.role && opts.role in CREW_ROLE_DEFAULTS ? opts.role : 'editor'
    const preset = CREW_ROLE_DEFAULTS[role]
    const cleanRequestedId = (opts.deskId || '').trim()
    const deskId = cleanRequestedId || `desk-${role}-${++this.seq}`
    if (this.desks.has(deskId)) {
      return { ok: false, error: `Crew desk already exists: ${deskId}` }
    }

    const isolationMode = opts.isolationMode || preset.isolationMode
    const mcpGroups = (opts.mcpGroups || '').trim() || preset.groups
    const agentId = (opts.agentId || '').trim() || 'codex'
    const model = (opts.model || '').trim()
    const title = (opts.title || '').trim() || `${preset.titleEn} #${this.seq || 1}`

    let draftToken: string | undefined
    if (isolationMode === 'draft' && !opts.skipDraftOpen) {
      const opened = await this.deps.callNativeTool(
        'draft_session',
        { action: 'open', pin: true, owner: deskId },
        deskId,
        ''
      )
      const tok =
        typeof opened.data?.token === 'string' && opened.data.token.trim()
          ? opened.data.token.trim()
          : ''
      if (!opened.ok || !tok) {
        return { ok: false, error: opened.error || 'Failed to open pinned draft sandbox for crew desk' }
      }
      draftToken = tok
    }

    const now = Date.now()
    const desk: CrewDeskSession = {
      deskId,
      title,
      role,
      color: preset.color,
      agentId,
      model,
      mcpGroups,
      isolationMode,
      ...(draftToken ? { draftToken } : {}),
      mcpEndpointUrl: this.buildEndpointUrl(mcpGroups, deskId, draftToken),
      status: 'idle',
      turnCount: 0,
      queuedPrompts: [],
      turnSummaries: [],
      createdAt: now,
      updatedAt: now,
      events: []
    }
    this.desks.set(deskId, desk)
    this.emitDesks()
    return { ok: true, desk: this.cloneDesk(desk) }
  }

  /**
   * One-click spawn of standard 3-desk or 4-desk video crew formations (Script / Render / Edit [+ Race B]).
   * Reuses any already-open desk with the same deskId instead of duplicating or failing.
   */
  async spawnPreset(
    presetId: CrewPresetId = 'h3_3desk_studio',
    opts?: { agentId?: string; model?: string; skipDraftOpen?: boolean }
  ): Promise<{ ok: boolean; presetId: CrewPresetId; desks: CrewDeskSession[]; created: string[]; error?: string }> {
    const specs: Array<{ deskId: string; role: CrewRole; title: string }> = [
      { deskId: 'h3-script-desk', role: 'storyboard', title: '分镜师 · Script' },
      { deskId: 'h3-render-desk', role: 'producer', title: '制片渲染 · Render' },
      { deskId: 'h3-edit-desk', role: 'editor', title: '主剪辑 · Edit' }
    ]
    if (presetId === 'h3_4desk_race') {
      specs.push({ deskId: 'h3-race-b', role: 'race', title: '赛马B版 · Race' })
    }
    const created: string[] = []
    const desks: CrewDeskSession[] = []
    for (const spec of specs) {
      const existing = this.getDesk(spec.deskId)
      if (existing) {
        desks.push(existing)
        continue
      }
      const r = await this.spawnDesk({
        deskId: spec.deskId,
        role: spec.role,
        title: spec.title,
        agentId: opts?.agentId,
        model: opts?.model,
        skipDraftOpen: opts?.skipDraftOpen
      })
      if (!r.ok || !r.desk) {
        return { ok: false, presetId, desks, created, error: r.error || `Failed to spawn ${spec.deskId}` }
      }
      created.push(r.desk.deskId)
      desks.push(r.desk)
    }
    return { ok: true, presetId, desks, created }
  }

  private buildDeskPrompt(desk: CrewDeskSession, rawPrompt: string, projectSummary: string): string {
    const memorySection = this.deps.getMemoryPromptSection?.()?.trim() || ''
    const recentTurns = (desk.turnSummaries || []).slice(-3)
    const gpuLockPath = getSharedGpuSerialMutex().lockFilePath
    const lines = [
      `[DirectCut v3.1.0 Multi-Agent Crew Context]`,
      `- Desk: ${desk.deskId} (${desk.title}) | Role: ${desk.role}`,
      `- Scoped MCP Endpoint: ${desk.mcpEndpointUrl}`,
      `- Scoped Groups (enforced server-side): ${desk.mcpGroups}`,
      `- Isolation: ${desk.isolationMode}${desk.draftToken ? ` (pinned draft=${desk.draftToken})` : ' (live)'}`,
      `- Project Snapshot: ${projectSummary}`,
      `- Tip: Heavy local GPU calls are serialized automatically by GpuSerialMutex${gpuLockPath ? ` (cross-process lock file: ${gpuLockPath})` : ''}; resolve review notes via manage_director_notes(action="resolve"); propose lasting preferences via manage_agent_crew(action="propose_memory").`
    ]
    if (!desk.sessionId && recentTurns.length > 0) {
      lines.push(`- Recent Turns: ${recentTurns.map((t) => t.headline).join(' | ')}`)
    }
    if (memorySection) {
      lines.push('', memorySection)
    }
    lines.push('', 'User / Director Instruction:', rawPrompt)
    return lines.join('\n')
  }

  queuePrompt(
    deskId: string,
    prompt: string,
    noteIds?: string[]
  ): { ok: boolean; queueId?: string; queueLength?: number; desk?: CrewDeskSession; error?: string } {
    const desk = this.desks.get(deskId)
    if (!desk) return { ok: false, error: `Unknown crew desk: ${deskId}` }
    const text = String(prompt || '').trim()
    if (!text) return { ok: false, error: 'prompt is required' }
    if (!desk.queuedPrompts) desk.queuedPrompts = []
    const item: CrewQueuedPrompt = {
      queueId: `q_${++this.queueSeq}_${Date.now().toString(36)}`,
      prompt: text,
      createdAt: Date.now(),
      ...(noteIds && noteIds.length > 0 ? { noteIds: [...noteIds] } : {})
    }
    desk.queuedPrompts.push(item)
    desk.updatedAt = Date.now()
    this.pushEvent(desk, {
      type: 'log',
      agentId: desk.agentId,
      model: desk.model,
      text: `[queued #${desk.queuedPrompts.length}] ${text.slice(0, 140)}`,
      timestamp: new Date().toISOString()
    })
    return {
      ok: true,
      queueId: item.queueId,
      queueLength: desk.queuedPrompts.length,
      desk: this.getDesk(deskId) || undefined
    }
  }

  removeQueuedPrompt(deskId: string, queueId: string): { ok: boolean; desk?: CrewDeskSession; error?: string } {
    const desk = this.desks.get(deskId)
    if (!desk) return { ok: false, error: `Unknown crew desk: ${deskId}` }
    const list = desk.queuedPrompts || []
    const idx = list.findIndex((q) => q.queueId === queueId)
    if (idx < 0) return { ok: false, error: `Unknown queued prompt: ${queueId}` }
    list.splice(idx, 1)
    desk.queuedPrompts = list
    desk.updatedAt = Date.now()
    this.emitDesks()
    return { ok: true, desk: this.getDesk(deskId) || undefined }
  }

  clearQueue(deskId: string): { ok: boolean; removed: number; desk?: CrewDeskSession; error?: string } {
    const desk = this.desks.get(deskId)
    if (!desk) return { ok: false, removed: 0, error: `Unknown crew desk: ${deskId}` }
    const removed = (desk.queuedPrompts || []).length
    desk.queuedPrompts = []
    desk.updatedAt = Date.now()
    this.emitDesks()
    return { ok: true, removed, desk: this.getDesk(deskId) || undefined }
  }

  /**
   * 合并当前工位所有排队消息为一条复合指令：
   * - 若工位正在运行，合并后留在队首等待本回合结束自动消费；
   * - 若工位当前空闲，则立即出队发送执行。
   */
  flushQueue(
    deskId: string,
    opts?: { projectSummary?: string; dryRun?: boolean }
  ): { ok: boolean; mergedCount: number; combinedPrompt: string; dispatched: boolean; desk?: CrewDeskSession; error?: string } {
    const desk = this.desks.get(deskId)
    if (!desk) {
      return { ok: false, mergedCount: 0, combinedPrompt: '', dispatched: false, error: `Unknown crew desk: ${deskId}` }
    }
    const list = desk.queuedPrompts || []
    if (list.length === 0) {
      return { ok: true, mergedCount: 0, combinedPrompt: '', dispatched: false, desk: this.getDesk(deskId) || undefined }
    }
    const mergedCount = list.length
    const combinedPrompt =
      mergedCount === 1
        ? list[0].prompt
        : [
            `[Combined Follow-up Instructions — ${mergedCount} queued item(s)]`,
            ...list.map((q, i) => `${i + 1}. ${q.prompt}`)
          ].join('\n')
    const allNoteIds = Array.from(new Set(list.flatMap((q) => q.noteIds || [])))

    if (this.children.has(deskId)) {
      desk.queuedPrompts = [
        {
          queueId: `q_${++this.queueSeq}_${Date.now().toString(36)}`,
          prompt: combinedPrompt,
          createdAt: Date.now(),
          ...(allNoteIds.length > 0 ? { noteIds: allNoteIds } : {})
        }
      ]
      desk.updatedAt = Date.now()
      this.emitDesks()
      return {
        ok: true,
        mergedCount,
        combinedPrompt,
        dispatched: false,
        desk: this.getDesk(deskId) || undefined
      }
    }

    desk.queuedPrompts = []
    const summary = opts?.projectSummary ?? this.lastProjectSummaryByDesk.get(deskId) ?? ''
    const res = this.sendPrompt(deskId, combinedPrompt, summary, {
      dryRun: opts?.dryRun,
      queueIfBusy: false,
      noteIds: allNoteIds
    })
    return {
      ok: res.ok,
      mergedCount,
      combinedPrompt,
      dispatched: res.ok,
      desk: res.desk,
      error: res.error
    }
  }

  private drainNextQueued(deskId: string): void {
    const desk = this.desks.get(deskId)
    if (!desk || this.children.has(deskId)) return
    if (desk.status === 'needs_you') return
    const next = desk.queuedPrompts?.shift()
    if (!next) return
    desk.updatedAt = Date.now()
    this.emitDesks()
    const summary = this.lastProjectSummaryByDesk.get(deskId) || ''
    this.sendPrompt(deskId, next.prompt, summary, { queueIfBusy: false, noteIds: next.noteIds })
  }

  private spawnTurnProcess(
    desk: CrewDeskSession,
    target: StudioByoaAgentInfo,
    rawPrompt: string,
    projectSummary: string,
    retriedWithoutSession = false
  ): CrewSendPromptResult {
    const model = desk.model || target.defaultModels[0] || ''
    const fullPrompt = this.buildDeskPrompt(desk, rawPrompt, projectSummary)
    const usedSessionId = retriedWithoutSession ? undefined : desk.sessionId
    let tempClaudeMcpCfg = ''
    if (target.id === 'claude' && desk.mcpEndpointUrl) {
      try {
        const safeDesk = desk.deskId.replace(/[^a-zA-Z0-9_-]/g, '_')
        tempClaudeMcpCfg = join(tmpdir(), `directcut_crew_mcp_${safeDesk}_${process.pid}_${Date.now()}.json`)
        writeFileSync(
          tempClaudeMcpCfg,
          JSON.stringify(
            {
              mcpServers: {
                directcut: {
                  type: 'http',
                  url: desk.mcpEndpointUrl
                }
              }
            },
            null,
            2
          ),
          'utf-8'
        )
      } catch {
        tempClaudeMcpCfg = ''
      }
    }
    const cleanupTempMcpCfg = (): void => {
      if (!tempClaudeMcpCfg) return
      const p = tempClaudeMcpCfg
      tempClaudeMcpCfg = ''
      try {
        unlinkSync(p)
      } catch {
        // ignore cleanup error
      }
    }

    const args = buildCrewCliArgs(target.id, model, fullPrompt, usedSessionId, {
      mcpEndpointUrl: desk.mcpEndpointUrl,
      claudeMcpConfigPath: tempClaudeMcpCfg || undefined
    })
    const resolvedSpawn = resolveWindowsCliSpawn(target.resolvedPath, args)
    const wsDir = this.deps.getWorkspaceDir() || process.cwd()
    const spawner = this.deps.spawnProcess ?? spawn
    const startedAt = Date.now()
    const beforeMetrics = this.deps.captureProjectMetrics?.() ?? null
    const turnToolCalls = new Set<string>()
    let stderrAndLogTail = ''
    const gpuLockPath = getSharedGpuSerialMutex().lockFilePath

    try {
      const child = spawner(resolvedSpawn.command, resolvedSpawn.args, {
        cwd: wsDir,
        windowsHide: true,
        shell: resolvedSpawn.shell,
        ...(resolvedSpawn.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
        env: {
          ...process.env,
          DIRECTCUT_MCP_URL: desk.mcpEndpointUrl,
          DIRECTCUT_CREW_DESK_ID: desk.deskId,
          DIRECTCUT_MCP_GROUPS: desk.mcpGroups,
          ...(gpuLockPath ? { DIRECTCUT_GPU_LOCK_FILE: gpuLockPath } : {}),
          ...(desk.draftToken ? { DIRECTCUT_DRAFT_TOKEN: desk.draftToken } : {})
        }
      })
      this.children.set(desk.deskId, child)
      desk.status = 'running'
      desk.childPid = child.pid
      desk.updatedAt = Date.now()
      this.emitDesks()

      let outBuf = ''
      child.stdout?.on('data', (chunk: Buffer) => {
        outBuf += chunk.toString('utf8')
        const lines = outBuf.split(/\r?\n/)
        outBuf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          const parsed = parseCrewLine(target.id, line, model)
          if (parsed.sessionId) desk.sessionId = parsed.sessionId
          if (parsed.toolName) turnToolCalls.add(parsed.toolName)
          stderrAndLogTail = `${stderrAndLogTail}\n${parsed.evt.text}`.slice(-1000)
          if (NEEDS_YOU_RE.test(parsed.evt.text)) {
            desk.status = 'needs_you'
            desk.pendingQuestion = parsed.evt.text.slice(0, 240)
          }
          this.pushEvent(desk, parsed.evt)
        }
      })

      child.stderr?.on('data', (chunk: Buffer) => {
        const line = chunk.toString('utf8').trim()
        if (!line) return
        stderrAndLogTail = `${stderrAndLogTail}\n${line}`.slice(-1000)
        if (NEEDS_YOU_RE.test(line)) {
          desk.status = 'needs_you'
          desk.pendingQuestion = line.slice(0, 240)
        }
        this.pushEvent(desk, {
          type: 'log',
          agentId: target.id,
          model,
          text: line,
          timestamp: new Date().toISOString()
        })
      })

      child.on('error', (err) => {
        cleanupTempMcpCfg()
        this.children.delete(desk.deskId)
        desk.childPid = undefined
        desk.status = 'error'
        this.pushEvent(desk, {
          type: 'error',
          agentId: target.id,
          model,
          text: err.message,
          timestamp: new Date().toISOString()
        })
      })

      child.on('close', (code) => {
        cleanupTempMcpCfg()
        this.children.delete(desk.deskId)
        desk.childPid = undefined

        // If CLI rejected a stale --resume session_id, clear it and transparently retry cold once
        if (code !== 0 && usedSessionId && !retriedWithoutSession && INVALID_SESSION_RE.test(stderrAndLogTail)) {
          desk.sessionId = undefined
          this.pushEvent(desk, {
            type: 'log',
            agentId: target.id,
            model,
            text: '[session expired — retrying with fresh session + recent turn summary]',
            timestamp: new Date().toISOString()
          })
          this.spawnTurnProcess(desk, target, rawPrompt, projectSummary, true)
          return
        }

        const finishedAt = Date.now()
        desk.turnCount = (desk.turnCount || 0) + 1
        const afterMetrics = this.deps.captureProjectMetrics?.() ?? null
        const summaryCore: Omit<CrewTurnSummary, 'headline'> = {
          turnIndex: desk.turnCount,
          startedAt,
          finishedAt,
          durationMs: Math.max(0, finishedAt - startedAt),
          exitCode: code,
          toolCalls: Array.from(turnToolCalls),
          ...(beforeMetrics && afterMetrics
            ? {
                clipsDelta: afterMetrics.clipCount - beforeMetrics.clipCount,
                captionsDelta: afterMetrics.captionCount - beforeMetrics.captionCount,
                shotsDelta: afterMetrics.shotCount - beforeMetrics.shotCount,
                durationDeltaSec: Number((afterMetrics.durationSec - beforeMetrics.durationSec).toFixed(2)),
                ...(typeof afterMetrics.playheadSec === 'number' ? { anchorTimecodeSec: afterMetrics.playheadSec } : {})
              }
            : {})
        }
        const turnSummary: CrewTurnSummary = {
          ...summaryCore,
          headline: buildTurnSummaryHeadline(summaryCore)
        }
        if (!desk.turnSummaries) desk.turnSummaries = []
        desk.turnSummaries.push(turnSummary)
        if (desk.turnSummaries.length > MAX_SUMMARIES_PER_DESK) {
          desk.turnSummaries.splice(0, desk.turnSummaries.length - MAX_SUMMARIES_PER_DESK)
        }

        if (desk.status === 'running') {
          desk.status = code === 0 ? 'done' : 'error'
        }
        this.pushEvent(desk, {
          type: code === 0 ? 'done' : 'error',
          agentId: target.id,
          model,
          text:
            code === 0
              ? `${target.label} completed · ${turnSummary.headline}`
              : `${target.label} exited with code ${code ?? -1}`,
          timestamp: new Date().toISOString()
        })

        if (code === 0 && desk.status !== 'needs_you' && (desk.queuedPrompts?.length || 0) > 0) {
          setTimeout(() => this.drainNextQueued(desk.deskId), 30)
        }
      })

      return { ok: true, desk: this.getDesk(desk.deskId) || undefined }
    } catch (err) {
      cleanupTempMcpCfg()
      desk.status = 'error'
      const msg = err instanceof Error ? err.message : String(err)
      this.pushEvent(desk, {
        type: 'error',
        agentId: target.id,
        model,
        text: msg,
        timestamp: new Date().toISOString()
      })
      return { ok: false, error: msg }
    }
  }

  sendPrompt(
    deskId: string,
    prompt: string,
    projectSummary = '',
    opts?: CrewSendPromptOptions
  ): CrewSendPromptResult {
    const desk = this.desks.get(deskId)
    if (!desk) return { ok: false, error: `Unknown crew desk: ${deskId}` }
    const text = String(prompt || '').trim()
    if (!text) return { ok: false, error: 'prompt is required' }

    if (opts?.agentId) desk.agentId = opts.agentId.trim()
    if (opts?.model !== undefined) desk.model = opts.model.trim()
    if (projectSummary) this.lastProjectSummaryByDesk.set(deskId, projectSummary)

    if (this.children.has(deskId)) {
      if (opts?.queueIfBusy !== false) {
        const q = this.queuePrompt(deskId, text, opts?.noteIds)
        return {
          ok: q.ok,
          queued: true,
          queueId: q.queueId,
          queueLength: q.queueLength,
          desk: q.desk,
          error: q.error
        }
      }
      return { ok: false, error: `Desk ${deskId} is already running a turn` }
    }

    this.pushEvent(desk, {
      type: 'assistant',
      agentId: desk.agentId,
      model: desk.model,
      text: `[prompt] ${text}`,
      timestamp: new Date().toISOString()
    })

    if (opts?.dryRun) {
      desk.status = 'idle'
      desk.updatedAt = Date.now()
      this.emitDesks()
      return { ok: true, desk: this.getDesk(deskId) || undefined }
    }

    const agents = this.listAgents()
    const target = agents.find((a) => a.id === desk.agentId)
    if (!target || !target.installed || !target.resolvedPath) {
      const msg = `Local CLI not detected for agent "${desk.agentId}". You can still drive this desk externally via ${desk.mcpEndpointUrl}.`
      desk.status = 'idle'
      this.pushEvent(desk, {
        type: 'log',
        agentId: desk.agentId,
        model: desk.model,
        text: msg,
        timestamp: new Date().toISOString()
      })
      return { ok: true, desk: this.getDesk(deskId) || undefined, error: msg }
    }

    return this.spawnTurnProcess(desk, target, text, projectSummary || this.lastProjectSummaryByDesk.get(deskId) || '', false)
  }

  cancelDesk(deskId: string): boolean {
    const child = this.children.get(deskId)
    const desk = this.desks.get(deskId)
    if (child) {
      this.children.delete(deskId)
      killProcessTree(child)
    }
    if (desk) {
      desk.childPid = undefined
      if (desk.status === 'running' || desk.status === 'waiting_gpu') {
        desk.status = 'idle'
      }
      desk.updatedAt = Date.now()
      this.emitDesks()
    }
    return Boolean(child || desk)
  }

  flagNeedsYou(deskId: string, question: string): boolean {
    const desk = this.desks.get(deskId)
    if (!desk) return false
    desk.status = 'needs_you'
    desk.pendingQuestion = question.slice(0, 320)
    desk.updatedAt = Date.now()
    this.emitDesks()
    return true
  }

  resolveNeedsYou(
    deskId: string,
    approved: boolean,
    replyText?: string,
    projectSummary = '',
    opts?: { autoContinue?: boolean; dryRun?: boolean }
  ): { ok: boolean; continued?: boolean; desk?: CrewDeskSession; error?: string } {
    const desk = this.desks.get(deskId)
    if (!desk) return { ok: false, error: `Unknown crew desk: ${deskId}` }
    const cleanReply = String(replyText || '').trim()
    const prevQuestion = desk.pendingQuestion || ''
    desk.pendingQuestion = undefined
    desk.status = 'idle'
    this.pushEvent(desk, {
      type: 'assistant',
      agentId: desk.agentId,
      model: desk.model,
      text: cleanReply
        ? `[${approved ? 'approved' : 'declined'} by director] ${cleanReply}`
        : approved
          ? '[approved by director]'
          : '[declined by director]',
      timestamp: new Date().toISOString()
    })

    const shouldContinue = Boolean(cleanReply) || (approved && opts?.autoContinue === true)
    let continued = false
    if (shouldContinue) {
      const followUp = [
        `[Director Reply to Pending Confirmation]`,
        ...(prevQuestion ? [`Previous question: ${prevQuestion}`] : []),
        `Decision: ${approved ? 'APPROVED' : 'DECLINED'}`,
        ...(cleanReply ? [`Director instruction: ${cleanReply}`] : ['Proceed with the pending step.'])
      ].join('\n')
      const sent = this.sendPrompt(deskId, followUp, projectSummary || this.lastProjectSummaryByDesk.get(deskId) || '', {
        dryRun: opts?.dryRun,
        queueIfBusy: true
      })
      continued = sent.ok
    } else if ((desk.queuedPrompts?.length || 0) > 0 && !this.children.has(deskId)) {
      setTimeout(() => this.drainNextQueued(deskId), 30)
    }

    return { ok: true, continued, desk: this.getDesk(deskId) || undefined }
  }

  async compareDrafts(deskIdA?: string, deskIdB?: string): Promise<CrewDraftComparisonResult> {
    const resolveToken = (idOrTok?: string): { deskId?: string; token?: string } => {
      if (!idOrTok) return {}
      const d = this.desks.get(idOrTok)
      if (d?.draftToken) return { deskId: d.deskId, token: d.draftToken }
      return { token: idOrTok }
    }

    const a = resolveToken(deskIdA)
    const b = resolveToken(deskIdB)
    if (!a.token && !b.token) {
      return { ok: false, error: 'No draft token found for compare_drafts' }
    }

    const readDiff = async (item: { deskId?: string; token?: string }): Promise<CrewDraftDiffSummary | undefined> => {
      if (!item.token) return undefined
      if (this.deps.computeDraftDiff) {
        const raw = this.deps.computeDraftDiff(item.token)
        return summarizeDiffPayload(raw, item.deskId, item.token)
      }
      const res = await this.deps.callNativeTool('draft_session', { action: 'diff', token: item.token })
      return summarizeDiffPayload(res.data || null, item.deskId, item.token)
    }

    const [diffA, diffB] = await Promise.all([readDiff(a), readDiff(b)])
    return { ok: true, diffA, diffB }
  }

  async mergeDraft(
    deskId: string,
    opts?: { saveSnapshot?: boolean; discardLoserDeskId?: string }
  ): Promise<{ ok: boolean; diff?: Record<string, unknown>; snapshotSaved?: boolean; error?: string }> {
    const desk = this.desks.get(deskId)
    if (!desk) return { ok: false, error: `Unknown crew desk: ${deskId}` }
    if (!desk.draftToken) return { ok: false, error: `Desk ${deskId} has no draft sandbox to merge` }

    let snapshotSaved = false
    if (opts?.saveSnapshot !== false && this.deps.savePreMergeSnapshot) {
      try {
        await this.deps.savePreMergeSnapshot(`pre-merge-${deskId}`)
        snapshotSaved = true
      } catch {
        // never block merge if snapshot backend is unavailable
      }
    }

    const tok = desk.draftToken
    const res = await this.deps.callNativeTool('draft_session', { action: 'commit', token: tok })
    if (!res.ok) {
      return { ok: false, error: res.error || 'Failed to commit draft sandbox' }
    }
    desk.draftToken = undefined
    desk.status = 'done'
    desk.mcpEndpointUrl = this.buildEndpointUrl(desk.mcpGroups, desk.deskId)
    desk.updatedAt = Date.now()

    if (opts?.discardLoserDeskId && opts.discardLoserDeskId !== deskId) {
      const loser = this.desks.get(opts.discardLoserDeskId)
      if (loser?.draftToken) {
        await this.deps.callNativeTool('draft_session', { action: 'unpin', token: loser.draftToken }).catch(() => null)
        await this.deps.callNativeTool('draft_session', { action: 'discard', token: loser.draftToken }).catch(() => null)
        loser.draftToken = undefined
        loser.mcpEndpointUrl = this.buildEndpointUrl(loser.mcpGroups, loser.deskId)
        loser.updatedAt = Date.now()
      }
    }
    this.emitDesks()
    return {
      ok: true,
      snapshotSaved,
      diff: (res.data?.diff as Record<string, unknown> | undefined) ?? res.data
    }
  }

  async closeDesk(deskId: string): Promise<{ ok: boolean; closed?: string; error?: string }> {
    const desk = this.desks.get(deskId)
    if (!desk) return { ok: false, error: `Unknown crew desk: ${deskId}` }
    this.cancelDesk(deskId)
    if (desk.draftToken) {
      const tok = desk.draftToken
      await this.deps.callNativeTool('draft_session', { action: 'unpin', token: tok }).catch(() => null)
      await this.deps.callNativeTool('draft_session', { action: 'discard', token: tok }).catch(() => null)
    }
    this.desks.delete(deskId)
    this.lastProjectSummaryByDesk.delete(deskId)
    this.emitDesks()
    return { ok: true, closed: deskId }
  }

  disposeAll(): void {
    for (const [, child] of this.children) {
      killProcessTree(child)
    }
    this.children.clear()
  }
}

let sharedCrewManager: AgentCrewManager | null = null

export function buildCrewInboxItems(
  desks: CrewDeskSession[],
  notes: DirectorNote[],
  memory?: CrewMemorySnapshot | null
): CrewInboxItem[] {
  const items: CrewInboxItem[] = []
  for (const d of desks) {
    if (d.status !== 'needs_you') continue
    const q = d.pendingQuestion || ''
    const m = /SPEND_CONFIRMATION_REQUIRED[^:]*:\s*([A-Za-z0-9_-]+)/.exec(q)
    items.push({
      id: `needs:${d.deskId}`,
      kind: 'needs_you',
      title: d.title,
      body: q || 'Waiting for director confirmation',
      createdAt: d.updatedAt,
      deskId: d.deskId,
      deskRole: d.role,
      deskColor: d.color,
      ...(m ? { approvalId: m[1] } : {})
    })
  }
  for (const p of memory?.proposals || []) {
    items.push({
      id: `mem:${p.proposalId}`,
      kind: 'memory_proposal',
      title: p.scope === 'project' ? 'Project Memory Proposal' : 'Global Memory Proposal',
      body: p.reason ? `${p.entry} (${p.reason})` : p.entry,
      createdAt: p.createdAt,
      proposalId: p.proposalId,
      scope: p.scope,
      ...(p.deskId ? { deskId: p.deskId } : {})
    })
  }
  for (const n of notes) {
    if (n.status !== 'open') continue
    items.push({
      id: `note:${n.noteId}`,
      kind: 'open_note',
      title: `${n.stage}${typeof n.timecodeSec === 'number' ? ` @${n.timecodeSec.toFixed(2)}s` : ''}`,
      body: n.comment,
      createdAt: n.createdAt,
      noteId: n.noteId,
      ...(n.deskId ? { deskId: n.deskId } : {}),
      ...(typeof n.timecodeSec === 'number' ? { timecodeSec: n.timecodeSec } : {}),
      ...(n.frameDataUrl ? { framePreviewUrl: n.frameDataUrl } : {}),
      ...(n.annotatedFramePath ? { annotatedFramePath: n.annotatedFramePath } : {}),
      ...(n.roi ? { roi: n.roi } : {})
    })
  }
  const priority: Record<CrewInboxItem['kind'], number> = {
    needs_you: 0,
    memory_proposal: 1,
    open_note: 2
  }
  items.sort((a, b) => priority[a.kind] - priority[b.kind] || b.createdAt - a.createdAt)
  return items
}

export function getSharedAgentCrewManager(deps?: AgentCrewBridgeDeps): AgentCrewManager {
  if (!sharedCrewManager) {
    sharedCrewManager = new AgentCrewManager(
      deps ?? {
        getMcpEndpoint: () => 'http://127.0.0.1:47920/mcp',
        getWorkspaceDir: () => process.cwd(),
        callNativeTool: async () => ({ ok: false, error: 'Crew manager not configured' })
      }
    )
  } else if (deps) {
    sharedCrewManager.configure(deps)
  }
  return sharedCrewManager
}
