import { app } from 'electron'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { getNativeAddon, type NativeMcpDispatchResult } from './nativeBridge'
import type { SwarmEvent, SwarmZone } from './mcpServer'

export type MagicProviderKind = 'auto' | 'fastpath' | 'ollama' | 'lmstudio' | 'openai'

export interface MagicConfig {
  provider: MagicProviderKind
  baseUrl: string
  apiKey: string
  model: string
  previewInDraft: boolean
  swarmEnabled: boolean
}

export interface DetectedLocalModels {
  ollama: string[]
  lmstudio: string[]
  recommended?: {
    provider: 'ollama' | 'lmstudio'
    baseUrl: string
    model: string
  }
}

export interface MagicRunRequest {
  prompt: string
  playhead: number
  selectedClipId?: string
  previewInDraft?: boolean
}

export interface MagicDraftDiff {
  added: Array<Record<string, unknown>>
  modified: Array<Record<string, unknown>>
  removed: Array<Record<string, unknown>>
  summary?: string
  [key: string]: unknown
}

export interface MagicStepOutput {
  tool: string
  label: string
  ok: boolean
  text: string
}

export interface MagicRunResult {
  ok: boolean
  mode: 'fastpath' | 'llm' | 'none'
  route?: string
  reply: string
  needsConfig?: boolean
  appliedImmediately?: boolean
  draftToken?: string
  diff?: MagicDraftDiff
  stepOutputs?: MagicStepOutput[]
  resolvedMentions?: Record<string, unknown>
}

export interface MagicDispatchCallbacks {
  onProjectMutated: (roomJson: string) => void
  onPlaybackChanged: (action: string, time: number) => void
  onUiStatePatched: (patch: Record<string, unknown>) => void
  onProjectMetaChanged: (title: string, filePath: string) => void
  onSwarmEvent: (ev: SwarmEvent) => void
}

interface FastPathStep {
  tool: string
  arguments: Record<string, unknown>
  swarmZone?: string
  swarmLabel?: string
}

interface FastPathPlan {
  matched: boolean
  route?: string
  summary?: string
  mutatesProject?: boolean
  steps?: FastPathStep[]
  resolvedMentions?: Record<string, unknown>
}

const DEFAULT_CONFIG: MagicConfig = {
  provider: 'auto',
  baseUrl: '',
  apiKey: '',
  model: '',
  previewInDraft: true,
  swarmEnabled: true
}

function configPath(): string {
  return join(app.getPath('userData'), 'magic-config.json')
}

export function loadMagicConfig(): MagicConfig {
  try {
    const p = configPath()
    if (!existsSync(p)) return { ...DEFAULT_CONFIG }
    const raw = JSON.parse(readFileSync(p, 'utf-8')) as Partial<MagicConfig>
    return {
      provider: raw.provider || DEFAULT_CONFIG.provider,
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : '',
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : '',
      model: typeof raw.model === 'string' ? raw.model : '',
      previewInDraft: typeof raw.previewInDraft === 'boolean' ? raw.previewInDraft : true,
      swarmEnabled: typeof raw.swarmEnabled === 'boolean' ? raw.swarmEnabled : true
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export function saveMagicConfig(patch: Partial<MagicConfig>): MagicConfig {
  const next: MagicConfig = { ...loadMagicConfig(), ...patch }
  try {
    const p = configPath()
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, JSON.stringify(next, null, 2), 'utf-8')
  } catch (err) {
    console.error('[Magic] failed to persist magic-config.json:', err)
  }
  return next
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 1500): Promise<unknown | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

export async function detectLocalModels(): Promise<DetectedLocalModels> {
  const [ollamaRes, lmsRes] = await Promise.all([
    fetchJsonWithTimeout('http://127.0.0.1:11434/api/tags', 1500),
    fetchJsonWithTimeout('http://127.0.0.1:1234/v1/models', 1500)
  ])

  const ollama: string[] = []
  if (ollamaRes && typeof ollamaRes === 'object' && Array.isArray((ollamaRes as Record<string, unknown>).models)) {
    for (const m of (ollamaRes as { models: Array<{ name?: string }> }).models) {
      if (typeof m?.name === 'string' && m.name.trim()) ollama.push(m.name.trim())
    }
  }

  const lmstudio: string[] = []
  if (lmsRes && typeof lmsRes === 'object' && Array.isArray((lmsRes as Record<string, unknown>).data)) {
    for (const m of (lmsRes as { data: Array<{ id?: string }> }).data) {
      if (typeof m?.id === 'string' && m.id.trim()) lmstudio.push(m.id.trim())
    }
  }

  let recommended: DetectedLocalModels['recommended']
  if (ollama.length > 0) {
    recommended = { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: ollama[0] }
  } else if (lmstudio.length > 0) {
    recommended = { provider: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', model: lmstudio[0] }
  }

  return { ollama, lmstudio, recommended }
}

function extractMcpToolText(responseJson: string): { ok: boolean; text: string } {
  try {
    const parsed = JSON.parse(responseJson) as {
      error?: { message?: string }
      result?: { isError?: boolean; content?: Array<{ type?: string; text?: string }> }
    }
    if (parsed.error) return { ok: false, text: parsed.error.message || 'MCP error' }
    const res = parsed.result
    const isErr = Boolean(res?.isError)
    const texts = (res?.content || [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text as string)
    return { ok: !isErr, text: texts.join('\n') || (isErr ? 'Tool failed' : 'OK') }
  } catch {
    return { ok: false, text: 'Invalid MCP response' }
  }
}

function applyNativeSideEffects(
  res: NativeMcpDispatchResult,
  cb: MagicDispatchCallbacks,
  fallbackZone?: string,
  fallbackLabel?: string
): void {
  if (res.liveProjectMutated && res.updatedRoomJson) {
    cb.onProjectMutated(res.updatedRoomJson)
  }
  if (res.projectMetaChanged) {
    cb.onProjectMetaChanged(res.projectTitle || 'Untitled.room', res.projectFilePath || '')
  }
  if (res.uiChanged && res.uiPatchJson) {
    try {
      cb.onUiStatePatched(JSON.parse(res.uiPatchJson) as Record<string, unknown>)
    } catch {
      // ignore
    }
  }
  if (res.playbackChanged) {
    cb.onPlaybackChanged(res.playbackAction, res.playbackTime)
  }
  if (res.swarmEventJson) {
    try {
      const sw = JSON.parse(res.swarmEventJson) as Partial<SwarmEvent>
      cb.onSwarmEvent({
        id: randomUUID(),
        timestamp: Date.now(),
        agent: sw.agent || 'Magic AI',
        tool: sw.tool || '',
        zone: (fallbackZone || sw.zone || 'timeline') as SwarmZone,
        icon: sw.icon || 'edit',
        label: fallbackLabel || sw.label || sw.tool || 'Edit',
        draft: Boolean(sw.draft)
      })
    } catch {
      // ignore
    }
  }
}

function callNativeMcpTool(
  tool: string,
  args: Record<string, unknown>,
  draftToken: string,
  cb: MagicDispatchCallbacks,
  fallbackZone?: string,
  fallbackLabel?: string
): { ok: boolean; text: string } {
  const addon = getNativeAddon()
  if (!addon?.mcpDispatch) return { ok: false, text: 'Native MCP engine not loaded.' }
  const reqBody = JSON.stringify({
    jsonrpc: '2.0',
    id: Date.now(),
    method: 'tools/call',
    params: { name: tool, arguments: args }
  })
  const res = addon.mcpDispatch(reqBody, 'Magic AI', draftToken)
  applyNativeSideEffects(res, cb, fallbackZone, fallbackLabel)
  return extractMcpToolText(res.responseJson)
}

function parseDraftDiff(token: string): MagicDraftDiff {
  const addon = getNativeAddon()
  if (!addon?.computeDraftDiff || !token) return { added: [], modified: [], removed: [] }
  try {
    const parsed = JSON.parse(addon.computeDraftDiff(token)) as Partial<MagicDraftDiff>
    return {
      ...parsed,
      added: Array.isArray(parsed.added) ? parsed.added : [],
      modified: Array.isArray(parsed.modified) ? parsed.modified : [],
      removed: Array.isArray(parsed.removed) ? parsed.removed : []
    }
  } catch {
    return { added: [], modified: [], removed: [] }
  }
}

function hasDiffChanges(diff: MagicDraftDiff): boolean {
  return diff.added.length > 0 || diff.modified.length > 0 || diff.removed.length > 0
}

function buildOpenAiTools(): Array<{ type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }> {
  const addon = getNativeAddon()
  if (!addon?.mcpToolList) return []
  try {
    const raw = JSON.parse(addon.mcpToolList()) as Array<{
      name: string
      description?: string
      inputSchema?: Record<string, unknown>
    }>
    const blocked = new Set(['draft_session', 'export', 'export_status', 'download_media'])
    return raw
      .filter((t) => !blocked.has(t.name))
      .map((t) => ({
        type: 'function' as const,
        function: {
          name: t.name,
          description: (t.description || t.name).slice(0, 320),
          parameters: t.inputSchema || { type: 'object', properties: {} }
        }
      }))
  } catch {
    return []
  }
}

async function resolveLlmEndpoint(
  cfg: MagicConfig
): Promise<{ baseUrl: string; apiKey: string; model: string; label: string } | null> {
  if (cfg.provider === 'fastpath') return null

  if (cfg.provider === 'openai') {
    const baseUrl = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
    if (!cfg.model.trim()) return null
    return { baseUrl, apiKey: cfg.apiKey.trim() || 'sk-none', model: cfg.model.trim(), label: `OpenAI (${cfg.model.trim()})` }
  }

  if (cfg.provider === 'ollama') {
    const baseUrl = (cfg.baseUrl || 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
    let model = cfg.model.trim()
    if (!model) {
      const det = await detectLocalModels()
      model = det.ollama[0] || ''
    }
    if (!model) return null
    return { baseUrl, apiKey: cfg.apiKey.trim() || 'ollama', model, label: `Ollama (${model})` }
  }

  if (cfg.provider === 'lmstudio') {
    const baseUrl = (cfg.baseUrl || 'http://127.0.0.1:1234/v1').replace(/\/+$/, '')
    let model = cfg.model.trim()
    if (!model) {
      const det = await detectLocalModels()
      model = det.lmstudio[0] || ''
    }
    if (!model) return null
    return { baseUrl, apiKey: cfg.apiKey.trim() || 'lm-studio', model, label: `LM Studio (${model})` }
  }

  // 'auto': try configured custom endpoint first if model+baseUrl set, otherwise probe local Ollama / LM Studio.
  if (cfg.baseUrl.trim() && cfg.model.trim()) {
    return {
      baseUrl: cfg.baseUrl.trim().replace(/\/+$/, ''),
      apiKey: cfg.apiKey.trim() || 'local',
      model: cfg.model.trim(),
      label: `Custom (${cfg.model.trim()})`
    }
  }
  const detected = await detectLocalModels()
  if (detected.recommended) {
    return {
      baseUrl: detected.recommended.baseUrl,
      apiKey: 'local',
      model: detected.recommended.model,
      label: `${detected.recommended.provider === 'ollama' ? 'Ollama' : 'LM Studio'} (${detected.recommended.model})`
    }
  }
  return null
}

function summarizeWorkspaceForPrompt(playhead: number, selectedClipId: string, resolvedMentions: Record<string, unknown>): string {
  const addon = getNativeAddon()
  let projSummary = '{}'
  if (addon?.mcpDispatch) {
    const r = addon.mcpDispatch(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_project', arguments: {} } }),
      'Magic AI',
      ''
    )
    const ext = extractMcpToolText(r.responseJson)
    if (ext.ok) projSummary = ext.text.slice(0, 6000)
  }
  return [
    `Current playhead: ${playhead.toFixed(2)}s`,
    selectedClipId ? `Selected clip ID: ${selectedClipId}` : 'Selected clip ID: none',
    `Resolved @mentions: ${JSON.stringify(resolvedMentions || {})}`,
    `Current project state:\n${projSummary}`
  ].join('\n')
}

export async function runMagicPrompt(
  req: MagicRunRequest,
  cb: MagicDispatchCallbacks
): Promise<MagicRunResult> {
  const prompt = (req.prompt || '').trim()
  if (!prompt) {
    return { ok: false, mode: 'none', reply: '请输入剪辑指令，例如「加载示例素材」「全片加电影感调色」「在 @playhead 加标题 "夏日海风"」。' }
  }

  const addon = getNativeAddon()
  if (!addon?.planMagicFastPath || !addon.mcpDispatch) {
    return { ok: false, mode: 'none', reply: '原生 C++ 核心尚未加载，无法执行 Magic AI 指令。' }
  }

  const cfg = loadMagicConfig()
  const useDraft = typeof req.previewInDraft === 'boolean' ? req.previewInDraft : cfg.previewInDraft
  const playhead = Number.isFinite(req.playhead) ? Math.max(0, req.playhead) : 0
  const selectedClipId = req.selectedClipId || ''

  // Tier 1: Zero-latency C++ deterministic fast-path (< 5ms, 0 LLM tokens)
  let plan: FastPathPlan = { matched: false }
  try {
    plan = JSON.parse(addon.planMagicFastPath(prompt, playhead, selectedClipId)) as FastPathPlan
  } catch {
    plan = { matched: false }
  }

  if (plan.matched && Array.isArray(plan.steps) && plan.steps.length > 0) {
    const shouldDraft = Boolean(plan.mutatesProject && useDraft && addon.openDraft)
    const draftToken = shouldDraft ? addon.openDraft!() : ''
    const stepOutputs: MagicStepOutput[] = []
    let allOk = true

    for (const step of plan.steps) {
      const out = callNativeMcpTool(
        step.tool,
        step.arguments || {},
        draftToken,
        cb,
        step.swarmZone,
        step.swarmLabel
      )
      stepOutputs.push({
        tool: step.tool,
        label: step.swarmLabel || step.tool,
        ok: out.ok,
        text: out.text
      })
      if (!out.ok) allOk = false
    }

    if (shouldDraft && draftToken) {
      const diff = parseDraftDiff(draftToken)
      if (!allOk && !hasDiffChanges(diff)) {
        addon.discardDraft?.(draftToken)
        return {
          ok: false,
          mode: 'fastpath',
          route: plan.route,
          reply: stepOutputs.map((s) => `${s.label}: ${s.text}`).join('\n'),
          stepOutputs,
          resolvedMentions: plan.resolvedMentions
        }
      }
      return {
        ok: allOk,
        mode: 'fastpath',
        route: plan.route,
        reply: `${plan.summary || '快路径计划已就绪'}（隔离沙箱预览，点击 Apply 正式写入时间轴）`,
        draftToken,
        diff,
        stepOutputs,
        resolvedMentions: plan.resolvedMentions
      }
    }

    const extraSummary =
      !plan.mutatesProject && stepOutputs.length === 1 && stepOutputs[0].text.length <= 280
        ? `\n${stepOutputs[0].text}`
        : ''
    return {
      ok: allOk,
      mode: 'fastpath',
      route: plan.route,
      reply: `${plan.summary || '已完成快路径操作'}${extraSummary}`,
      appliedImmediately: true,
      stepOutputs,
      resolvedMentions: plan.resolvedMentions
    }
  }

  // Tier 2: OpenAI-Compatible Function Calling Loop (Ollama / LM Studio / OpenAI / DeepSeek / OpenRouter)
  const endpoint = await resolveLlmEndpoint(cfg)
  if (!endpoint) {
    return {
      ok: false,
      mode: 'none',
      needsConfig: true,
      resolvedMentions: plan.resolvedMentions,
      reply:
        '该复杂编排指令未命中确定性快路径，且未检测到本地 Ollama / LM Studio 或远程 API 配置。\n' +
        '你可以：① 点击右上角「模型设置」一键探测本地 Ollama / LM Studio 或填入 OpenAI-Compatible API；' +
        '② 直接通过外接 MCP（127.0.0.1:47920/mcp）由 Claude Code / Codex / Antigravity 编排 56 项全能工具；' +
        '③ 使用快捷快路径指令（如「加载示例素材」「一键混剪」「全片电影感」「全部加叠化转场」「开启绿幕抠像」「去黑场」「测响度」）。'
    }
  }

  const tools = buildOpenAiTools()
  const draftToken = useDraft && addon.openDraft ? addon.openDraft() : ''
  const stepOutputs: MagicStepOutput[] = []
  const workspaceCtx = summarizeWorkspaceForPrompt(playhead, selectedClipId, plan.resolvedMentions || {})

  type ChatMsg =
    | { role: 'system' | 'user'; content: string }
    | {
        role: 'assistant'
        content?: string | null
        tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
      }
    | { role: 'tool'; tool_call_id: string; name: string; content: string }

  const messages: ChatMsg[] = [
    {
      role: 'system',
      content:
        'You are Magic AI inside OpenEditroom, a professional GPU video editor. ' +
        'Use the provided MCP tools to fulfill the user request accurately. ' +
        'Always inspect or reference real clip IDs / asset IDs from the project state. ' +
        'Reply concisely in the same language as the user (Chinese if the user wrote Chinese).\n\n' +
        workspaceCtx
    },
    { role: 'user', content: prompt }
  ]

  let finalReply = ''
  try {
    for (let turn = 0; turn < 8; turn++) {
      const resp = await fetch(`${endpoint.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${endpoint.apiKey}`
        },
        body: JSON.stringify({
          model: endpoint.model,
          messages,
          tools,
          tool_choice: 'auto',
          temperature: 0.2
        }),
        signal: AbortSignal.timeout(45000)
      })

      if (!resp.ok) {
        const errBody = (await resp.text()).slice(0, 300)
        if (draftToken) addon.discardDraft?.(draftToken)
        return {
          ok: false,
          mode: 'llm',
          reply: `${endpoint.label} 请求失败 (HTTP ${resp.status}): ${errBody}`
        }
      }

      const data = (await resp.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null
            tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
          }
        }>
      }
      const msg = data.choices?.[0]?.message
      if (!msg) break

      const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : []
      if (toolCalls.length === 0) {
        finalReply = (msg.content || '').trim()
        break
      }

      messages.push({
        role: 'assistant',
        content: msg.content ?? null,
        tool_calls: toolCalls
      })

      for (const tc of toolCalls) {
        let parsedArgs: Record<string, unknown> = {}
        try {
          parsedArgs = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {}
        } catch {
          parsedArgs = {}
        }
        const out = callNativeMcpTool(tc.function.name, parsedArgs, draftToken, cb)
        stepOutputs.push({
          tool: tc.function.name,
          label: tc.function.name,
          ok: out.ok,
          text: out.text.slice(0, 300)
        })
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: out.text.slice(0, 3500)
        })
      }
    }
  } catch (err) {
    if (draftToken) addon.discardDraft?.(draftToken)
    return {
      ok: false,
      mode: 'llm',
      reply: `${endpoint.label} 调用异常：${err instanceof Error ? err.message : String(err)}`
    }
  }

  if (draftToken) {
    const diff = parseDraftDiff(draftToken)
    if (hasDiffChanges(diff)) {
      return {
        ok: true,
        mode: 'llm',
        reply: finalReply || `${endpoint.label} 已生成沙箱修改计划（执行 ${stepOutputs.length} 步工具），请审阅 Diff 后点击 Apply 应用。`,
        draftToken,
        diff,
        stepOutputs,
        resolvedMentions: plan.resolvedMentions
      }
    }
    addon.discardDraft?.(draftToken)
  }

  return {
    ok: true,
    mode: 'llm',
    reply: finalReply || `${endpoint.label} 已完成执行（${stepOutputs.length} 步工具）。`,
    appliedImmediately: true,
    stepOutputs,
    resolvedMentions: plan.resolvedMentions
  }
}

export function commitMagicDraft(
  token: string,
  cb: MagicDispatchCallbacks
): { ok: boolean; roomJson?: string } {
  const addon = getNativeAddon()
  if (!addon?.commitDraft || !token) return { ok: false }
  const res = addon.commitDraft(token)
  if (res.ok && res.updatedRoomJson) {
    cb.onProjectMutated(res.updatedRoomJson)
    cb.onSwarmEvent({
      id: randomUUID(),
      timestamp: Date.now(),
      agent: 'Magic AI',
      tool: 'commit_draft',
      zone: 'timeline',
      icon: 'edit',
      label: 'Applied Draft',
      draft: false
    })
  }
  return { ok: res.ok, roomJson: res.updatedRoomJson }
}

export function discardMagicDraft(token: string): boolean {
  const addon = getNativeAddon()
  if (!addon?.discardDraft || !token) return false
  return addon.discardDraft(token)
}
