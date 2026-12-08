import { app } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import {
  buildClaudeCliArgs,
  buildMultimodalImageFollowupMessage,
  buildPrefixCachedSystemPrompt,
  compactConversationMessages,
  countClaudeStreamToolDelta,
  createAutoVerifyStateMachine,
  externalizeOversizedToolResult,
  extractMcpToolPayload,
  isLikelyVisionCapableModel,
  STATIC_EDITOR_SYSTEM_PREFIX,
  type ExtractedMcpImage,
  type OrchestratorChatMessage
} from '../shared/magicLoopHelpers'
import { writeFileAtomic } from '../shared/agentConfigHelpers'
import { resolveCliExecutable } from './agentConnect'
import { getNativeAddon, type NativeMcpDispatchResult } from './nativeBridge'
import {
  normalizeSwarmEvent,
  resolveAgentColor,
  type MagicDagTask,
  type MagicGhostClip,
  type MagicShowOp,
  type MagicShowPlan,
  type MagicStageEvent,
  type MagicStageState,
  type SwarmEvent,
  type SwarmZone
} from './mcpServer'

export type MagicEffort = 'low' | 'medium' | 'high'

export type MagicProviderKind =
  | 'auto'
  | 'fastpath'
  | 'claude-cli'
  | 'codex-cli'
  | 'ollama'
  | 'lmstudio'
  | 'openai'

export interface MagicConfig {
  provider: MagicProviderKind
  baseUrl: string
  apiKey: string
  model: string
  previewInDraft: boolean
  swarmEnabled: boolean
  effort?: MagicEffort
  /** Optional vision sidecar model for text-only primary models when inspecting frames */
  visionModel?: string
  visionBaseUrl?: string
  visionApiKey?: string
}

export interface DetectedLocalModels {
  ollama: string[]
  lmstudio: string[]
  claudeCli: boolean
  codexCli: boolean
  recommended?: {
    provider: 'ollama' | 'lmstudio' | 'claude-cli' | 'codex-cli'
    baseUrl: string
    model: string
  }
}

export interface MagicRunRequest {
  prompt: string
  playhead: number
  selectedClipId?: string
  previewInDraft?: boolean
  effort?: MagicEffort
}

export interface MagicDraftDiff {
  added: Array<Record<string, unknown>>
  modified: Array<Record<string, unknown>>
  removed: Array<Record<string, unknown>>
  planOps?: MagicShowOp[]
  ghostClips?: MagicGhostClip[]
  baseRoomJson?: string
  finalRoomJson?: string
  summary?: string
  [key: string]: unknown
}

export interface MagicStepOutput {
  tool: string
  label: string
  ok: boolean
  text: string
}

export interface MagicAuthRequired {
  provider: 'claude-cli' | 'codex-cli' | 'api'
  message: string
}

export interface MagicRunResult {
  ok: boolean
  mode: 'fastpath' | 'llm' | 'none'
  route?: string
  reply: string
  needsConfig?: boolean
  authRequired?: MagicAuthRequired
  appliedImmediately?: boolean
  aborted?: boolean
  draftToken?: string
  diff?: MagicDraftDiff
  showPlan?: MagicShowPlan
  dag?: { tasks: MagicDagTask[] }
  stepOutputs?: MagicStepOutput[]
  resolvedMentions?: Record<string, unknown>
}

export interface MagicDispatchCallbacks {
  onProjectMutated: (roomJson: string) => void
  onPlaybackChanged: (action: string, time: number) => void
  onUiStatePatched: (patch: Record<string, unknown>) => void
  onProjectMetaChanged: (title: string, filePath: string) => void
  onSwarmEvent: (ev: SwarmEvent) => void
  onMagicStage?: (ev: MagicStageEvent) => void
  getMcpEndpoint?: () => string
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
  dag?: { tasks?: MagicDagTask[] }
  resolvedMentions?: Record<string, unknown>
}

const DEFAULT_CONFIG: MagicConfig = {
  provider: 'auto',
  baseUrl: '',
  apiKey: '',
  model: '',
  previewInDraft: true,
  swarmEnabled: true,
  effort: 'medium',
  visionModel: '',
  visionBaseUrl: '',
  visionApiKey: ''
}

export type LocalBrainIntent =
  | 'auto_edit'
  | 'choreograph'
  | 'beat_sync'
  | 'keep_only'
  | 'take_out'
  | 'reorder'
  | 'grade'
  | 'captions'
  | 'title'
  | 'zoom'
  | 'ramp'
  | 'sfx'
  | 'unknown'

export interface LocalBrainIntentSlots {
  intent: LocalBrainIntent
  targets?: string[]
  exclude?: string[]
  range?: [number, number]
  look?: string
  target_duration?: number
  direction?: string
  text?: string
  criterion?: string
  effort?: MagicEffort
}

const VALID_LOCAL_BRAIN_INTENTS = new Set<LocalBrainIntent>([
  'auto_edit',
  'choreograph',
  'beat_sync',
  'keep_only',
  'take_out',
  'reorder',
  'grade',
  'captions',
  'title',
  'zoom',
  'ramp',
  'sfx',
  'unknown'
])

export const LOCAL_BRAIN_OLLAMA_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['intent'],
  properties: {
    intent: {
      type: 'string',
      enum: Array.from(VALID_LOCAL_BRAIN_INTENTS)
    },
    targets: { type: 'array', items: { type: 'string' } },
    exclude: { type: 'array', items: { type: 'string' } },
    range: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
    look: { type: 'string' },
    target_duration: { type: 'number' },
    direction: { type: 'string' },
    text: { type: 'string' },
    criterion: { type: 'string' },
    effort: { type: 'string', enum: ['low', 'medium', 'high'] }
  }
}

export function sanitizeLocalBrainSlots(raw: unknown, fallbackEffort: MagicEffort): LocalBrainIntentSlots | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const intent = typeof obj.intent === 'string' ? (obj.intent.trim().toLowerCase() as LocalBrainIntent) : 'unknown'
  if (!VALID_LOCAL_BRAIN_INTENTS.has(intent)) return null
  const out: LocalBrainIntentSlots = {
    intent,
    effort: normalizeEffort(obj.effort ?? fallbackEffort)
  }
  if (Array.isArray(obj.targets)) {
    const clean = obj.targets.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    if (clean.length > 0) out.targets = clean
  }
  if (Array.isArray(obj.exclude)) {
    const clean = obj.exclude.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
    if (clean.length > 0) out.exclude = clean
  }
  if (Array.isArray(obj.range) && obj.range.length === 2) {
    const a = Number(obj.range[0])
    const b = Number(obj.range[1])
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b > a) {
      out.range = [a, b]
    }
  }
  if (typeof obj.look === 'string' && obj.look.trim()) out.look = obj.look.trim()
  if (typeof obj.target_duration === 'number' && Number.isFinite(obj.target_duration) && obj.target_duration > 0) {
    out.target_duration = obj.target_duration
  }
  if (typeof obj.direction === 'string' && obj.direction.trim()) out.direction = obj.direction.trim()
  if (typeof obj.text === 'string' && obj.text.trim()) out.text = obj.text.trim()
  if (typeof obj.criterion === 'string' && obj.criterion.trim()) out.criterion = obj.criterion.trim()
  return out
}

async function extractLocalBrainSlotsViaOllama(
  prompt: string,
  baseUrl: string,
  model: string,
  effort: MagicEffort,
  parentSignal: AbortSignal
): Promise<LocalBrainIntentSlots | null> {
  const root = baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '')
  const chatUrl = `${root}/api/chat`
  const ac = new AbortController()
  const onParentAbort = (): void => ac.abort()
  parentSignal.addEventListener('abort', onParentAbort, { once: true })
  const timer = setTimeout(() => ac.abort(), 8000)
  try {
    const resp = await fetch(chatUrl, {
      method: 'POST',
      signal: ac.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        format: LOCAL_BRAIN_OLLAMA_SCHEMA,
        options: { temperature: 0 },
        messages: [
          {
            role: 'system',
            content:
              'You are DirectCut LocalBrain intent slot extractor. Convert the user video-editing instruction into strict JSON matching the schema. Use intent="unknown" if ambiguous.'
          },
          { role: 'user', content: prompt }
        ]
      })
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as { message?: { content?: string }; response?: string }
    const content = data?.message?.content ?? data?.response ?? ''
    if (!content.trim()) return null
    const parsed = JSON.parse(content) as unknown
    return sanitizeLocalBrainSlots(parsed, effort)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    parentSignal.removeEventListener('abort', onParentAbort)
  }
}

function normalizeEffort(val: unknown): MagicEffort {
  return val === 'low' || val === 'high' ? val : 'medium'
}

function isAuthFailureText(text: string): boolean {
  const s = (text || '').toLowerCase()
  return (
    /\b401\b/.test(s) ||
    s.includes('unauthorized') ||
    s.includes('not logged in') ||
    s.includes('please login') ||
    s.includes('please log in') ||
    s.includes('login required') ||
    s.includes('invalid api key') ||
    s.includes('incorrect api key') ||
    s.includes('authentication_error') ||
    s.includes('authentication failed') ||
    s.includes('expired token')
  )
}

export async function launchMagicCliLogin(provider: 'claude-cli' | 'codex-cli'): Promise<{ ok: boolean; message: string }> {
  const cmdName = provider === 'claude-cli' ? 'claude' : 'codex'
  const binPath = await resolveCliExecutable(cmdName)
  if (!binPath) {
    return { ok: false, message: `${cmdName} CLI not found on PATH` }
  }
  if (/[\r\n\0]/.test(binPath)) {
    return { ok: false, message: `Invalid ${cmdName} executable path` }
  }
  const loginSubcmd = 'login'
  try {
    if (process.platform === 'win32') {
      // Pass executable path strictly via env var to eliminate cmd/PowerShell quoting & injection hazards
      const child = spawn('powershell.exe', ['-NoExit', '-Command', '& $env:OER_CLI_BIN login'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        env: { ...process.env, OER_CLI_BIN: binPath }
      })
      child.unref()
      return { ok: true, message: `Opened terminal for ${cmdName} ${loginSubcmd}` }
    }
    if (process.platform === 'darwin') {
      const shBin = `'${binPath.replace(/'/g, "'\\''")}'`
      const shCmd = `${shBin} ${loginSubcmd}`
      const appleEscaped = shCmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      const script = `tell application "Terminal" to do script "${appleEscaped}"`
      const child = spawn('osascript', ['-e', script], { detached: true, stdio: 'ignore' })
      child.unref()
      return { ok: true, message: `Opened Terminal for ${cmdName} ${loginSubcmd}` }
    }
    const child = spawn('x-terminal-emulator', ['-e', binPath, loginSubcmd], { detached: true, stdio: 'ignore' })
    child.unref()
    return { ok: true, message: `Opened terminal for ${cmdName} ${loginSubcmd}` }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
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
      swarmEnabled: typeof raw.swarmEnabled === 'boolean' ? raw.swarmEnabled : true,
      effort: normalizeEffort(raw.effort),
      visionModel: typeof raw.visionModel === 'string' ? raw.visionModel : '',
      visionBaseUrl: typeof raw.visionBaseUrl === 'string' ? raw.visionBaseUrl : '',
      visionApiKey: typeof raw.visionApiKey === 'string' ? raw.visionApiKey : ''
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
  const [ollamaRes, lmsRes, claudeBin, codexBin] = await Promise.all([
    fetchJsonWithTimeout('http://127.0.0.1:11434/api/tags', 1500),
    fetchJsonWithTimeout('http://127.0.0.1:1234/v1/models', 1500),
    resolveCliExecutable('claude'),
    resolveCliExecutable('codex')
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

  const claudeCli = Boolean(claudeBin)
  const codexCli = Boolean(codexBin)

  let recommended: DetectedLocalModels['recommended']
  if (ollama.length > 0) {
    recommended = { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: ollama[0] }
  } else if (lmstudio.length > 0) {
    recommended = { provider: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', model: lmstudio[0] }
  } else if (claudeCli) {
    recommended = { provider: 'claude-cli', baseUrl: '', model: 'claude' }
  } else if (codexCli) {
    recommended = { provider: 'codex-cli', baseUrl: '', model: 'codex' }
  }

  return { ollama, lmstudio, claudeCli, codexCli, recommended }
}

function extractMcpToolText(responseJson: string): { ok: boolean; text: string; images: ExtractedMcpImage[] } {
  return extractMcpToolPayload(responseJson)
}

let activeRunAbort: AbortController | null = null
let activeCliChild: ChildProcess | null = null
let activeRunDraftToken = ''
let activeRunWorker = 'Magic AI'
let activeRunColor = '#F59E0B'
let activeRunSummary = ''
let activeRunDetail = ''

function killActiveCliChild(): void {
  if (!activeCliChild) return
  try {
    activeCliChild.kill('SIGTERM')
  } catch {
    // ignore
  }
  activeCliChild = null
}

export function abortMagic(cb?: MagicDispatchCallbacks): { ok: boolean; aborted: boolean } {
  let didAbort = false
  if (activeCliChild) {
    killActiveCliChild()
    didAbort = true
  }
  if (activeRunAbort) {
    activeRunAbort.abort()
    activeRunAbort = null
    didAbort = true
  }
  if (activeRunDraftToken) {
    const addon = getNativeAddon()
    addon?.discardDraft?.(activeRunDraftToken)
    activeRunDraftToken = ''
    didAbort = true
  }
  cb?.onMagicStage?.({
    state: 'aborted',
    worker: activeRunWorker,
    color: activeRunColor,
    activity: 'Canceled'
  })
  return { ok: true, aborted: didAbort }
}

function applyNativeSideEffects(
  res: NativeMcpDispatchResult,
  cb: MagicDispatchCallbacks,
  fallbackZone?: string,
  fallbackLabel?: string
): SwarmEvent | null {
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
      const raw = JSON.parse(res.swarmEventJson) as Partial<SwarmEvent>
      const ev = normalizeSwarmEvent(
        {
          ...raw,
          zone: (fallbackZone || raw.zone || 'timeline') as SwarmZone,
          label: fallbackLabel || raw.label || raw.tool || 'Edit'
        },
        'Magic AI'
      )
      if (!ev.draft && ev.tool !== 'draft_session') {
        cb.onSwarmEvent(ev)
      }
      return ev
    } catch {
      // ignore
    }
  }
  return null
}

function callNativeMcpTool(
  tool: string,
  args: Record<string, unknown>,
  draftToken: string,
  cb: MagicDispatchCallbacks,
  fallbackZone?: string,
  fallbackLabel?: string
): { ok: boolean; text: string; images: ExtractedMcpImage[]; swarmEvent: SwarmEvent | null } {
  const addon = getNativeAddon()
  if (!addon?.mcpDispatch) return { ok: false, text: 'Native MCP engine not loaded.', images: [], swarmEvent: null }
  const reqBody = JSON.stringify({
    jsonrpc: '2.0',
    id: Date.now(),
    method: 'tools/call',
    params: { name: tool, arguments: args }
  })
  const res = addon.mcpDispatch(reqBody, 'Magic AI', draftToken)
  const swarmEvent = applyNativeSideEffects(res, cb, fallbackZone, fallbackLabel)
  return { ...extractMcpToolText(res.responseJson), swarmEvent }
}

async function describeImagesWithVisionSidecar(
  toolName: string,
  images: ExtractedMcpImage[],
  cfg: MagicConfig,
  primaryEndpoint: { baseUrl: string; apiKey: string },
  parentSignal: AbortSignal
): Promise<string | null> {
  const visionModel = (cfg.visionModel || '').trim()
  if (!visionModel || images.length === 0) return null
  const baseUrl = ((cfg.visionBaseUrl || '').trim() || primaryEndpoint.baseUrl).replace(/\/+$/, '')
  const apiKey = (cfg.visionApiKey || '').trim() || primaryEndpoint.apiKey || 'local'

  const ac = new AbortController()
  const onParent = (): void => ac.abort()
  parentSignal.addEventListener('abort', onParent, { once: true })
  const timer = setTimeout(() => ac.abort(), 30000)
  try {
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: ac.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: visionModel,
        temperature: 0.1,
        max_tokens: 400,
        messages: [
          {
            role: 'system',
            content:
              'You are a concise visual evidence sidecar for DirectCut video editor. Describe objective visual facts only: subject framing, lighting/color cast, exposure/clipping, text/subtitle readability & safe-zone margins, black frames, or jump cuts in 2-4 crisp bullet lines.'
          },
          buildMultimodalImageFollowupMessage(toolName, images)
        ]
      })
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const text = data.choices?.[0]?.message?.content?.trim()
    return text ? `[Vision Sidecar (${visionModel}) on ${toolName}]:\n${text}` : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    parentSignal.removeEventListener('abort', onParent)
  }
}

function parseDraftDiff(token: string): MagicDraftDiff {
  const addon = getNativeAddon()
  if (!addon?.computeDraftDiff || !token) return { added: [], modified: [], removed: [], planOps: [], ghostClips: [] }
  try {
    const parsed = JSON.parse(addon.computeDraftDiff(token)) as Partial<MagicDraftDiff>
    return {
      ...parsed,
      added: Array.isArray(parsed.added) ? parsed.added : [],
      modified: Array.isArray(parsed.modified) ? parsed.modified : [],
      removed: Array.isArray(parsed.removed) ? parsed.removed : [],
      planOps: Array.isArray(parsed.planOps) ? parsed.planOps : [],
      ghostClips: Array.isArray(parsed.ghostClips) ? parsed.ghostClips : []
    }
  } catch {
    return { added: [], modified: [], removed: [], planOps: [], ghostClips: [] }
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
  if (cfg.provider === 'fastpath' || cfg.provider === 'claude-cli' || cfg.provider === 'codex-cli') return null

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
  if (detected.recommended && (detected.recommended.provider === 'ollama' || detected.recommended.provider === 'lmstudio')) {
    return {
      baseUrl: detected.recommended.baseUrl,
      apiKey: 'local',
      model: detected.recommended.model,
      label: `${detected.recommended.provider === 'ollama' ? 'Ollama' : 'LM Studio'} (${detected.recommended.model})`
    }
  }
  return null
}

async function resolveLocalCliAgent(
  cfg: MagicConfig
): Promise<{ kind: 'claude' | 'codex'; binPath: string; label: string } | null> {
  if (cfg.provider === 'fastpath' || cfg.provider === 'ollama' || cfg.provider === 'lmstudio' || cfg.provider === 'openai') {
    return null
  }
  if (cfg.provider === 'claude-cli') {
    const bin = await resolveCliExecutable('claude')
    return bin ? { kind: 'claude', binPath: bin, label: 'Claude Code CLI' } : null
  }
  if (cfg.provider === 'codex-cli') {
    const bin = await resolveCliExecutable('codex')
    return bin ? { kind: 'codex', binPath: bin, label: 'Codex CLI' } : null
  }
  // 'auto' fallback: use locally logged-in Claude Code or Codex CLI with zero API key required.
  const claudeBin = await resolveCliExecutable('claude')
  if (claudeBin) return { kind: 'claude', binPath: claudeBin, label: 'Claude Code CLI' }
  const codexBin = await resolveCliExecutable('codex')
  if (codexBin) return { kind: 'codex', binPath: codexBin, label: 'Codex CLI' }
  return null
}

function buildProfessionalEditorSystemPrompt(workspaceCtx: string, prompt: string): string {
  return buildPrefixCachedSystemPrompt(workspaceCtx, prompt)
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

function spawnCliSafe(binPath: string, args: string[], cwd: string): ChildProcess {
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(binPath)) {
    return spawn('cmd.exe', ['/d', '/s', '/c', binPath, ...args], {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })
  }
  return spawn(binPath, args, {
    cwd,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
}

async function runLocalCliAgent(
  cli: { kind: 'claude' | 'codex'; binPath: string; label: string },
  brief: string,
  mcpUrl: string,
  modelOverride: string,
  effort: MagicEffort,
  runAbort: AbortController,
  emitStage: (ev: Omit<MagicStageEvent, 'worker' | 'color'> & { worker?: string; color?: string }) => void
): Promise<{ ok: boolean; reply: string; error?: string; steps: MagicStepOutput[] }> {
  const magicDir = join(app.getPath('userData'), 'Magic')
  mkdirSync(magicDir, { recursive: true })

  const args: string[] = []
  if (cli.kind === 'claude') {
    args.push(...buildClaudeCliArgs({ mcpUrl, effort, modelOverride }))
  } else {
    args.push(
      'exec',
      '--json',
      '--ephemeral',
      '--skip-git-repo-check',
      '-s',
      'read-only',
      '-C',
      magicDir,
      '-c',
      `mcp_servers.directcut.url="${mcpUrl}"`,
      '-c',
      'mcp_servers.directcut.tool_timeout_sec=300',
      '-c',
      'mcp_servers.directcut.startup_timeout_sec=30',
      '-c',
      'approval_policy="never"',
      '-c',
      `model_reasoning_effort="${effort}"`
    )
    if (modelOverride.trim() && modelOverride.trim().toLowerCase() !== 'codex') {
      args.push('-m', modelOverride.trim())
    }
    args.push('-')
  }

  return await new Promise((resolvePromise) => {
    const child = spawnCliSafe(cli.binPath, args, magicDir)
    activeCliChild = child

    let stdoutBuf = ''
    let stderrText = ''
    let lastMessage = ''
    let failureMsg = ''
    const steps: MagicStepOutput[] = []

    const onAbort = (): void => {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }
    runAbort.signal.addEventListener('abort', onAbort, { once: true })

    // Streaming idle timeout (90s idle; suspended while an MCP tool call is in-flight; 15m hard ceiling)
    const IDLE_TIMEOUT_MS = 90_000
    const MAX_WALL_MS = 15 * 60_000
    let inFlightToolCalls = 0
    let idleTimer: NodeJS.Timeout | null = null

    const clearIdleTimer = (): void => {
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
    }

    const resetIdleTimer = (): void => {
      clearIdleTimer()
      if (inFlightToolCalls > 0) return
      idleTimer = setTimeout(() => {
        failureMsg = `${cli.label} timed out after 90s idle.`
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore
        }
      }, IDLE_TIMEOUT_MS)
    }

    resetIdleTimer()
    const hardWallTimer = setTimeout(() => {
      failureMsg = `${cli.label} reached 15m safety ceiling.`
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }, MAX_WALL_MS)

    const processLine = (line: string): void => {
      const trimmed = line.trim()
      if (!trimmed) return
      let json: Record<string, unknown>
      try {
        json = JSON.parse(trimmed) as Record<string, unknown>
      } catch {
        return
      }
      if (cli.kind === 'claude') {
        const typ = String(json.type || '')
        const toolDelta = countClaudeStreamToolDelta(json)
        if (toolDelta.resetToZero) {
          inFlightToolCalls = 0
        } else if (toolDelta.delta !== 0) {
          inFlightToolCalls = Math.max(0, inFlightToolCalls + toolDelta.delta)
          if (inFlightToolCalls > 0) clearIdleTimer()
        }
        if (typ === 'result') {
          if (typeof json.result === 'string' && json.result.trim()) lastMessage = json.result.trim()
          if (json.is_error === true || (typeof json.subtype === 'string' && json.subtype !== 'success')) {
            failureMsg = lastMessage || `Claude CLI error (${String(json.subtype || 'error')})`
          }
        } else if (typ === 'assistant') {
          const msg = json.message as { content?: Array<Record<string, unknown>> } | undefined
          const content = Array.isArray(msg?.content) ? msg.content : []
          for (const block of content) {
            if (block.type === 'tool_use' && typeof block.name === 'string') {
              const cleanTool = block.name.replace(/^mcp__(?:directcut-builtin|directcut|openeditroom)__/, '')
              steps.push({ tool: cleanTool, label: cleanTool, ok: true, text: 'CLI tool call' })
              emitStage({ state: 'thinking', activity: `${cli.label}: ${cleanTool}` })
            } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
              lastMessage = block.text.trim()
            }
          }
        }
      } else {
        const typ = String(json.type || '')
        const item = (json.item as Record<string, unknown> | undefined) || {}
        const itemType = String(item.type || '')
        if (typ === 'item.started' && itemType === 'mcp_tool_call') {
          inFlightToolCalls += 1
          clearIdleTimer()
          const toolName = String(item.tool || 'mcp')
          steps.push({ tool: toolName, label: toolName, ok: true, text: 'CLI tool call' })
          emitStage({ state: 'thinking', activity: `${cli.label}: ${toolName}` })
        } else if (typ === 'item.completed' && itemType === 'mcp_tool_call') {
          inFlightToolCalls = Math.max(0, inFlightToolCalls - 1)
        } else if (typ === 'item.completed' && itemType === 'agent_message') {
          if (typeof item.text === 'string' && item.text.trim()) lastMessage = item.text.trim()
        } else if (typ === 'turn.failed') {
          const errObj = json.error as { message?: string } | undefined
          failureMsg = errObj?.message || 'Codex CLI stopped.'
        } else if (typ === 'error' && typeof json.message === 'string') {
          failureMsg = json.message
        }
      }
      resetIdleTimer()
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      resetIdleTimer()
      stdoutBuf += chunk.toString('utf8')
      let nl = stdoutBuf.indexOf('\n')
      while (nl >= 0) {
        const line = stdoutBuf.slice(0, nl)
        stdoutBuf = stdoutBuf.slice(nl + 1)
        processLine(line)
        nl = stdoutBuf.indexOf('\n')
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      resetIdleTimer()
      if (stderrText.length < 4000) stderrText += chunk.toString('utf8')
    })

    child.on('error', (err) => {
      clearIdleTimer()
      clearTimeout(hardWallTimer)
      runAbort.signal.removeEventListener('abort', onAbort)
      if (activeCliChild === child) activeCliChild = null
      resolvePromise({ ok: false, reply: '', error: err.message, steps })
    })

    child.on('close', (code) => {
      clearIdleTimer()
      clearTimeout(hardWallTimer)
      runAbort.signal.removeEventListener('abort', onAbort)
      if (activeCliChild === child) activeCliChild = null
      if (stdoutBuf.trim()) processLine(stdoutBuf)
      if (runAbort.signal.aborted) {
        resolvePromise({ ok: false, reply: 'Canceled.', error: 'ABORTED', steps })
        return
      }
      if (failureMsg) {
        resolvePromise({ ok: false, reply: lastMessage, error: failureMsg, steps })
        return
      }
      if (code !== 0 && !lastMessage) {
        resolvePromise({
          ok: false,
          reply: '',
          error: stderrText.trim().slice(0, 400) || `${cli.label} exited with code ${code}`,
          steps
        })
        return
      }
      resolvePromise({ ok: true, reply: lastMessage || `${cli.label} completed.`, steps })
    })

    try {
      child.stdin?.write(brief, 'utf8')
      child.stdin?.end()
    } catch {
      // ignore closed pipe
    }
  })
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
  const effort = normalizeEffort(req.effort ?? cfg.effort)
  const playhead = Number.isFinite(req.playhead) ? Math.max(0, req.playhead) : 0
  const selectedClipId = req.selectedClipId || ''

  // Cancel any prior in-flight Magic session cleanly.
  if (activeRunAbort) {
    activeRunAbort.abort()
    activeRunAbort = null
  }
  if (activeRunDraftToken) {
    addon.discardDraft?.(activeRunDraftToken)
    activeRunDraftToken = ''
  }

  const runAbort = new AbortController()
  activeRunAbort = runAbort
  activeRunWorker = 'Magic AI'
  activeRunColor = resolveAgentColor('Magic AI')
  activeRunSummary = ''
  activeRunDetail = ''
  const startedAt = Date.now()

  const emitStage = (ev: Omit<MagicStageEvent, 'worker' | 'color'> & { worker?: string; color?: string }): void => {
    cb.onMagicStage?.({
      ...ev,
      worker: ev.worker || activeRunWorker,
      color: ev.color || activeRunColor
    })
  }

  const formatElapsed = (): string => {
    const ms = Math.max(1, Date.now() - startedAt)
    return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
  }

  emitStage({ state: 'looking', activity: 'Looking at project...' })

  // Tier 1: Zero-latency C++ deterministic fast-path (< 5ms, 0 LLM tokens)
  let plan: FastPathPlan = { matched: false }
  try {
    plan = JSON.parse(addon.planMagicFastPath(prompt, playhead, selectedClipId, effort)) as FastPathPlan
  } catch {
    plan = { matched: false }
  }
  // Tier 1.5 (LocalBrain): Ollama strict JSON Schema slot extraction -> C++ deterministic compileIntentSlots DAG
  let planSourceLabel = 'Fast-Path'
  if (!plan.matched && cfg.provider === 'ollama' && addon.compileIntentSlots) {
    const ollamaEndpoint = await resolveLlmEndpoint(cfg)
    if (ollamaEndpoint && !runAbort.signal.aborted) {
      emitStage({ state: 'thinking', activity: `LocalBrain (${ollamaEndpoint.model}) extracting intent slots...` })
      const slots = await extractLocalBrainSlotsViaOllama(
        prompt,
        ollamaEndpoint.baseUrl,
        ollamaEndpoint.model,
        effort,
        runAbort.signal
      )
      if (slots && slots.intent !== 'unknown' && !runAbort.signal.aborted) {
        try {
          const slotsStr = JSON.stringify(slots)
          // Primary signature mirrors `planMagicFastPath(slotsJson, playhead, selectedClipId, effort)`
          let compiledRaw = addon.compileIntentSlots(slotsStr, playhead, selectedClipId, effort)
          let compiled = JSON.parse(compiledRaw) as FastPathPlan
          if (!compiled.matched) {
            // Fallback in case native binding expects `(projectJson, slotsJson)`
            compiledRaw = addon.compileIntentSlots('', slotsStr)
            compiled = JSON.parse(compiledRaw) as FastPathPlan
          }
          if (compiled.matched && Array.isArray(compiled.steps) && compiled.steps.length > 0) {
            plan = compiled
            planSourceLabel = `LocalBrain · ${ollamaEndpoint.model}`
          }
        } catch {
          // fall back seamlessly to standard LLM tool loop
        }
      }
    }
  }

  const planDag =
    plan.dag && Array.isArray(plan.dag.tasks) && plan.dag.tasks.length > 0
      ? { tasks: plan.dag.tasks }
      : undefined

  if (plan.matched && Array.isArray(plan.steps) && plan.steps.length > 0) {
    const canSandbox = Boolean(plan.mutatesProject && addon.openDraft && addon.commitDraft)
    const shouldHoldDraft = Boolean(canSandbox && useDraft)
    const draftToken = canSandbox ? addon.openDraft!() : ''
    if (shouldHoldDraft && draftToken) activeRunDraftToken = draftToken
    const stepOutputs: MagicStepOutput[] = []
    let allOk = true

    for (let i = 0; i < plan.steps.length; i++) {
      if (runAbort.signal.aborted) {
        if (draftToken) addon.discardDraft?.(draftToken)
        activeRunDraftToken = ''
        if (activeRunAbort === runAbort) activeRunAbort = null
        return { ok: false, aborted: true, mode: 'fastpath', reply: 'Canceled.' }
      }
      const step = plan.steps[i]
      emitStage({
        state: 'analyzing',
        activity: step.swarmLabel || step.tool,
        progress: { done: i, total: plan.steps.length }
      })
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

    if (activeRunAbort === runAbort) activeRunAbort = null
    const detail = `${formatElapsed()} · ${planSourceLabel}`
    activeRunSummary = plan.summary || `${planSourceLabel} edit`
    activeRunDetail = detail

    if (draftToken) {
      const diff = parseDraftDiff(draftToken)
      if (!allOk && !hasDiffChanges(diff)) {
        addon.discardDraft?.(draftToken)
        activeRunDraftToken = ''
        emitStage({ state: 'idle' })
        return {
          ok: false,
          mode: 'fastpath',
          route: plan.route,
          reply: stepOutputs.map((s) => `${s.label}: ${s.text}`).join('\n'),
          stepOutputs,
          resolvedMentions: plan.resolvedMentions
        }
      }

      if (shouldHoldDraft) {
        emitStage({
          state: 'thinking',
          activity: plan.summary || 'Plan ready — review draft',
          ghostClips: diff.ghostClips || []
        })
        return {
          ok: allOk,
          mode: 'fastpath',
          route: plan.route,
          reply: `${plan.summary || '快路径计划已就绪'}（隔离沙箱预览，点击 Apply 正式写入时间轴）`,
          draftToken,
          diff,
          dag: planDag,
          stepOutputs,
          resolvedMentions: plan.resolvedMentions
        }
      }

      // Deferred draft commit when MagicShow is enabled: play the show first and only commit to C++ when show finishes!
      const deferredShow = prepareDeferredDraftShow(draftToken, diff, cfg.swarmEnabled, cb, {
        summary: plan.summary || 'Applied fast-path edits',
        detail,
        source: 'magic',
        dag: planDag
      })
      if (deferredShow) {
        return {
          ok: allOk,
          mode: 'fastpath',
          route: plan.route,
          reply: plan.summary || 'Fast-path edits ready',
          appliedImmediately: true,
          showPlan: deferredShow,
          dag: planDag,
          stepOutputs,
          resolvedMentions: plan.resolvedMentions
        }
      }

      const committed = commitMagicDraft(draftToken, cb, {
        summary: plan.summary || 'Applied fast-path edits',
        detail,
        source: 'magic',
        skipShow: true
      })
      return {
        ok: allOk && committed.ok,
        mode: 'fastpath',
        route: plan.route,
        reply: plan.summary || 'Fast-path edits applied',
        appliedImmediately: true,
        showPlan: committed.showPlan ? { ...committed.showPlan, ...(planDag ? { dag: planDag } : {}) } : undefined,
        dag: planDag,
        stepOutputs,
        resolvedMentions: plan.resolvedMentions
      }
    }

    const extraSummary =
      !plan.mutatesProject && stepOutputs.length === 1 && stepOutputs[0].text.length <= 280
        ? `\n${stepOutputs[0].text}`
        : ''
    emitStage({
      state: 'done',
      note: {
        agent: 'Magic AI',
        text: plan.summary || 'Done',
        detail,
        changed: Boolean(plan.mutatesProject)
      }
    })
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

  // Tier 2A: Keyless Local Subscription CLI Agent (Claude Code CLI `claude -p` / Codex CLI `codex exec`)
  const endpoint = await resolveLlmEndpoint(cfg)
  if (runAbort.signal.aborted) {
    if (activeRunAbort === runAbort) activeRunAbort = null
    return { ok: false, aborted: true, mode: 'none', reply: 'Canceled.' }
  }

  if (!endpoint) {
    const localCli = await resolveLocalCliAgent(cfg)
    if (runAbort.signal.aborted) {
      if (activeRunAbort === runAbort) activeRunAbort = null
      return { ok: false, aborted: true, mode: 'none', reply: 'Canceled.' }
    }
    if (localCli) {
      const mcpBase = cb.getMcpEndpoint?.() || 'http://127.0.0.1:47920/mcp'
      const canSandbox = Boolean(addon.openDraft && addon.commitDraft)
      const shouldHoldDraft = Boolean(canSandbox && useDraft)
      const draftToken = canSandbox ? addon.openDraft!() : ''
      if (draftToken) activeRunDraftToken = draftToken
      activeRunWorker = localCli.kind === 'claude' ? 'Claude' : 'Codex'
      activeRunColor = resolveAgentColor(activeRunWorker)
      emitStage({ state: 'thinking', activity: `Thinking with ${localCli.label}...` })

      const workspaceCtx = summarizeWorkspaceForPrompt(playhead, selectedClipId, plan.resolvedMentions || {})
      const brief = buildProfessionalEditorSystemPrompt(workspaceCtx, prompt)
      const mcpUrl = draftToken ? `${mcpBase}?draft=${encodeURIComponent(draftToken)}` : mcpBase
      const cliRes = await runLocalCliAgent(localCli, brief, mcpUrl, cfg.model, effort, runAbort, emitStage)
      if (activeRunAbort === runAbort) activeRunAbort = null

      if (cliRes.error === 'ABORTED' || runAbort.signal.aborted) {
        if (draftToken) addon.discardDraft?.(draftToken)
        activeRunDraftToken = ''
        emitStage({ state: 'aborted', activity: 'Canceled' })
        return { ok: false, aborted: true, mode: 'llm', reply: 'Canceled.' }
      }
      if (!cliRes.ok) {
        if (draftToken) addon.discardDraft?.(draftToken)
        activeRunDraftToken = ''
        emitStage({ state: 'idle' })
        const errMsg = cliRes.error || 'CLI execution failed'
        const needsAuth = isAuthFailureText(errMsg) || isAuthFailureText(cliRes.reply)
        return {
          ok: false,
          mode: 'llm',
          reply: `${localCli.label}: ${errMsg}`,
          ...(needsAuth
            ? {
                authRequired: {
                  provider: localCli.kind === 'claude' ? 'claude-cli' : 'codex-cli',
                  message: errMsg
                }
              }
            : {})
        }
      }

      const detail = `${formatElapsed()} · ${localCli.label}`
      activeRunSummary = cliRes.reply || `${localCli.label} completed`
      activeRunDetail = detail

      if (draftToken) {
        const diff = parseDraftDiff(draftToken)
        if (hasDiffChanges(diff)) {
          if (shouldHoldDraft) {
            emitStage({
              state: 'thinking',
              activity: 'Plan ready — review draft',
              ghostClips: diff.ghostClips || []
            })
            return {
              ok: true,
              mode: 'llm',
              reply: cliRes.reply || `${localCli.label} draft ready`,
              draftToken,
              diff,
              stepOutputs: cliRes.steps,
              resolvedMentions: plan.resolvedMentions
            }
          }
          const deferredShow = prepareDeferredDraftShow(draftToken, diff, cfg.swarmEnabled, cb, {
            summary: activeRunSummary,
            detail,
            source: 'magic'
          })
          if (deferredShow) {
            return {
              ok: true,
              mode: 'llm',
              reply: activeRunSummary,
              appliedImmediately: true,
              showPlan: deferredShow,
              stepOutputs: cliRes.steps,
              resolvedMentions: plan.resolvedMentions
            }
          }
          const committed = commitMagicDraft(draftToken, cb, {
            summary: activeRunSummary,
            detail,
            source: 'magic',
            skipShow: true
          })
          return {
            ok: committed.ok,
            mode: 'llm',
            reply: activeRunSummary,
            appliedImmediately: true,
            showPlan: committed.showPlan,
            stepOutputs: cliRes.steps,
            resolvedMentions: plan.resolvedMentions
          }
        }
        addon.discardDraft?.(draftToken)
        activeRunDraftToken = ''
      }

      emitStage({
        state: 'done',
        note: { agent: activeRunWorker, text: activeRunSummary, detail, changed: false }
      })
      return {
        ok: true,
        mode: 'llm',
        reply: activeRunSummary,
        appliedImmediately: true,
        stepOutputs: cliRes.steps,
        resolvedMentions: plan.resolvedMentions
      }
    }

    if (activeRunAbort === runAbort) activeRunAbort = null
    emitStage({ state: 'idle' })
    return {
      ok: false,
      mode: 'none',
      needsConfig: true,
      resolvedMentions: plan.resolvedMentions,
      reply:
        'No deterministic fast-path match, and no local Ollama / LM Studio, Claude/Codex CLI, or API endpoint is configured.\n' +
        '1) Click Model Settings to detect Ollama / LM Studio / Claude CLI / Codex CLI or enter an OpenAI-compatible API;\n' +
        '2) Connect an external MCP agent to http://127.0.0.1:47920/mcp;\n' +
        '3) Or try a local Fast-Path command.'
    }
  }

  // Tier 2B: OpenAI-Compatible Function Calling Loop (Ollama / LM Studio / OpenAI / DeepSeek / OpenRouter)
  activeRunWorker = endpoint.model || 'Magic AI'
  activeRunColor = resolveAgentColor(endpoint.model || 'Magic AI')
  emitStage({ state: 'thinking', activity: `Thinking with ${endpoint.model}...` })

  const tools = buildOpenAiTools()
  const canSandbox = Boolean(addon.openDraft && addon.commitDraft)
  const shouldHoldDraft = Boolean(canSandbox && useDraft)
  const draftToken = canSandbox ? addon.openDraft!() : ''
  if (draftToken) activeRunDraftToken = draftToken
  const stepOutputs: MagicStepOutput[] = []
  const workspaceCtx = summarizeWorkspaceForPrompt(playhead, selectedClipId, plan.resolvedMentions || {})

  // Prefix-cache-preserving message layout:
  // [0] Pure static system prompt (byte-identical across runs for maximum KV prefix cache hits)
  // [1] Dynamic workspace snapshot + user request at the tail
  let messages: OrchestratorChatMessage[] = [
    {
      role: 'system',
      content: STATIC_EDITOR_SYSTEM_PREFIX
    },
    {
      role: 'user',
      content: `--- Dynamic Workspace Snapshot ---\n${workspaceCtx}\n\n--- User Request ---\n${prompt}`
    }
  ]

  const artifactDir = join(app.getPath('userData'), 'Magic', 'artifacts')
  const persistArtifact = (artifactId: string, redactedContent: string): string => {
    try {
      const target = join(artifactDir, `${artifactId}.txt`)
      writeFileAtomic(target, redactedContent)
      return artifactId
    } catch {
      return artifactId
    }
  }

  const autoVerify = createAutoVerifyStateMachine()
  const primarySupportsVision = isLikelyVisionCapableModel(endpoint.model)
  const readTools = new Set(['list_media', 'search_media', 'get_project', 'get_workspace_state'])
  const analyzeTools = new Set([
    'analyze_media',
    'look_at_media',
    'get_frame',
    'view_contact_sheet',
    'get_scopes',
    'get_transcript',
    'transcribe_media',
    'note_media',
    'verify_export_qa',
    'project_health_check'
  ])

  let finalReply = ''
  try {
    for (let turn = 0; turn < 12; turn++) {
      if (runAbort.signal.aborted) throw new Error('ABORTED')

      // 3-Layer Context Compaction before each LLM turn (UUID/path preservation + redacted externalized artifacts)
      const compacted = compactConversationMessages(messages, {
        keepRecentTools: 4,
        artifactThresholdChars: 3200,
        artifactPreviewChars: 900,
        writeArtifact: persistArtifact
      })
      messages = compacted.messages

      const timeoutCtrl = new AbortController()
      const timeoutId = setTimeout(() => timeoutCtrl.abort(), 60000)
      const onUserAbort = (): void => timeoutCtrl.abort()
      runAbort.signal.addEventListener('abort', onUserAbort, { once: true })

      let resp: Response
      try {
        resp = await fetch(`${endpoint.baseUrl}/chat/completions`, {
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
          signal: timeoutCtrl.signal
        })
      } finally {
        clearTimeout(timeoutId)
        runAbort.signal.removeEventListener('abort', onUserAbort)
      }

      if (runAbort.signal.aborted) throw new Error('ABORTED')

      if (!resp.ok) {
        const errBody = (await resp.text()).slice(0, 300)
        if (draftToken) addon.discardDraft?.(draftToken)
        activeRunDraftToken = ''
        if (activeRunAbort === runAbort) activeRunAbort = null
        emitStage({ state: 'idle' })
        const isAuthErr = resp.status === 401 || resp.status === 403 || isAuthFailureText(errBody)
        return {
          ok: false,
          mode: 'llm',
          reply: `${endpoint.label} 请求失败 (HTTP ${resp.status}): ${errBody}`,
          ...(isAuthErr
            ? {
                authRequired: {
                  provider: 'api',
                  message: `HTTP ${resp.status}: ${errBody || 'Authentication required'}`
                }
              }
            : {})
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
        const verifyDecision = autoVerify.evaluateBeforeFinish()
        if (verifyDecision.needsVerification && verifyDecision.reminderMessage && turn < 10) {
          messages.push({ role: 'assistant', content: msg.content ?? '' })
          messages.push({ role: 'user', content: verifyDecision.reminderMessage })
          emitStage({ state: 'analyzing', activity: 'Self-verifying edits (frame & health check)...' })
          continue
        }
        finalReply = (msg.content || '').trim()
        break
      }

      messages.push({
        role: 'assistant',
        content: msg.content ?? null,
        tool_calls: toolCalls
      })

      const pendingVisualEvidence: Array<{ tool: string; images: ExtractedMcpImage[] }> = []

      for (let ti = 0; ti < toolCalls.length; ti++) {
        if (runAbort.signal.aborted) throw new Error('ABORTED')
        const tc = toolCalls[ti]
        let parsedArgs: Record<string, unknown> = {}
        try {
          parsedArgs = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {}
        } catch {
          parsedArgs = {}
        }
        const out = callNativeMcpTool(tc.function.name, parsedArgs, draftToken, cb)
        autoVerify.recordToolCall(tc.function.name, parsedArgs, out.ok)
        stepOutputs.push({
          tool: tc.function.name,
          label: out.swarmEvent?.label || tc.function.name,
          ok: out.ok,
          text: out.text.slice(0, 300)
        })
        const extPayload = externalizeOversizedToolResult(tc.function.name, out.text, {
          artifactThresholdChars: 3200,
          artifactPreviewChars: 900,
          writeArtifact: persistArtifact
        })
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: tc.function.name,
          content: extPayload.content
        })
        if (out.images.length > 0) {
          pendingVisualEvidence.push({ tool: tc.function.name, images: out.images })
        }

        let nextState: MagicStageState = 'thinking'
        if (readTools.has(tc.function.name)) nextState = 'looking'
        else if (analyzeTools.has(tc.function.name)) nextState = 'analyzing'
        const interimGhosts = draftToken && nextState === 'thinking' ? parseDraftDiff(draftToken).ghostClips : undefined
        emitStage({
          state: nextState,
          activity: out.swarmEvent?.activityText || out.swarmEvent?.label || tc.function.name,
          ...(out.swarmEvent?.targetAssetId ? { focusAssetId: out.swarmEvent.targetAssetId } : {}),
          progress: { done: ti + 1, total: toolCalls.length },
          ...(interimGhosts && interimGhosts.length > 0 ? { ghostClips: interimGhosts } : {})
        })
      }

      // Pass multimodal images directly to vision-capable primary models, or translate via configured vision sidecar
      for (const vis of pendingVisualEvidence) {
        if (primarySupportsVision) {
          messages.push(buildMultimodalImageFollowupMessage(vis.tool, vis.images))
        } else if (cfg.visionModel?.trim()) {
          emitStage({ state: 'analyzing', activity: `Vision sidecar (${cfg.visionModel.trim()}) inspecting ${vis.tool}...` })
          const desc = await describeImagesWithVisionSidecar(vis.tool, vis.images, cfg, endpoint, runAbort.signal)
          if (desc) {
            messages.push({ role: 'user', content: desc })
          }
        }
      }
    }
  } catch (err) {
    if (draftToken) addon.discardDraft?.(draftToken)
    activeRunDraftToken = ''
    if (activeRunAbort === runAbort) activeRunAbort = null
    if (runAbort.signal.aborted || (err instanceof Error && err.message === 'ABORTED')) {
      emitStage({ state: 'aborted', activity: 'Canceled' })
      return { ok: false, aborted: true, mode: 'llm', reply: 'Canceled.' }
    }
    emitStage({ state: 'idle' })
    return {
      ok: false,
      mode: 'llm',
      reply: `${endpoint.label} 调用异常：${err instanceof Error ? err.message : String(err)}`
    }
  }

  if (activeRunAbort === runAbort) activeRunAbort = null
  const detail = `${formatElapsed()} · ${endpoint.label}`
  activeRunSummary = finalReply || `${endpoint.label} completed ${stepOutputs.length} step(s)`
  activeRunDetail = detail

  if (draftToken) {
    const diff = parseDraftDiff(draftToken)
    if (hasDiffChanges(diff)) {
      if (shouldHoldDraft) {
        emitStage({
          state: 'thinking',
          activity: 'Plan ready — review draft',
          ghostClips: diff.ghostClips || []
        })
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
      const deferredShow = prepareDeferredDraftShow(draftToken, diff, cfg.swarmEnabled, cb, {
        summary: activeRunSummary,
        detail,
        source: 'magic'
      })
      if (deferredShow) {
        return {
          ok: true,
          mode: 'llm',
          reply: finalReply || `${endpoint.label} (${stepOutputs.length} steps)`,
          appliedImmediately: true,
          showPlan: deferredShow,
          stepOutputs,
          resolvedMentions: plan.resolvedMentions
        }
      }
      const committed = commitMagicDraft(draftToken, cb, {
        summary: activeRunSummary,
        detail,
        source: 'magic',
        skipShow: true
      })
      return {
        ok: committed.ok,
        mode: 'llm',
        reply: finalReply || `${endpoint.label} (${stepOutputs.length} steps)`,
        appliedImmediately: true,
        showPlan: committed.showPlan,
        stepOutputs,
        resolvedMentions: plan.resolvedMentions
      }
    }
    addon.discardDraft?.(draftToken)
    activeRunDraftToken = ''
  }

  emitStage({
    state: 'done',
    note: {
      agent: activeRunWorker,
      text: finalReply || `${endpoint.label} completed (${stepOutputs.length} steps)`,
      detail,
      changed: false
    }
  })
  return {
    ok: true,
    mode: 'llm',
    reply: finalReply || `${endpoint.label} (${stepOutputs.length} steps)`,
    appliedImmediately: true,
    stepOutputs,
    resolvedMentions: plan.resolvedMentions
  }
}

function prepareDeferredDraftShow(
  token: string,
  diff: MagicDraftDiff,
  swarmEnabled: boolean,
  cb: MagicDispatchCallbacks,
  meta: { summary: string; detail: string; source: MagicShowPlan['source']; dag?: { tasks: MagicDagTask[] } }
): MagicShowPlan | null {
  if (!swarmEnabled || !cb.onMagicStage) return null
  const ops = Array.isArray(diff.planOps) ? diff.planOps : []
  const ghosts = Array.isArray(diff.ghostClips) ? diff.ghostClips : []
  if (!diff.baseRoomJson || !diff.finalRoomJson || ops.length === 0) return null

  activeRunDraftToken = token
  const showPlan: MagicShowPlan = {
    id: randomUUID(),
    agent: activeRunWorker,
    color: activeRunColor,
    summary: meta.summary,
    detail: meta.detail,
    baseRoomJson: diff.baseRoomJson,
    finalRoomJson: diff.finalRoomJson,
    draftToken: token,
    ops,
    ghostClips: ghosts,
    ...(meta.dag ? { dag: meta.dag } : {}),
    source: meta.source
  }
  cb.onMagicStage({
    state: 'editing',
    worker: activeRunWorker,
    color: activeRunColor,
    activity: 'Applying edits...',
    ghostClips: ghosts,
    showPlan,
    note: {
      agent: activeRunWorker,
      text: meta.summary,
      detail: meta.detail,
      changed: true
    }
  })
  return showPlan
}

export function commitMagicDraft(
  token: string,
  cb: MagicDispatchCallbacks,
  meta?: { summary?: string; detail?: string; source?: MagicShowPlan['source']; skipShow?: boolean }
): { ok: boolean; roomJson?: string; showPlan?: MagicShowPlan } {
  const addon = getNativeAddon()
  if (!addon?.commitDraft || !token) return { ok: false }
  const res = addon.commitDraft(token)
  if (activeRunDraftToken === token) activeRunDraftToken = ''

  let showPlan: MagicShowPlan | undefined
  if (res.ok && res.updatedRoomJson) {
    const ops = (Array.isArray(res.planOps) ? res.planOps : []) as unknown as MagicShowOp[]
    const ghosts = (Array.isArray(res.ghostClips) ? res.ghostClips : []) as unknown as MagicGhostClip[]
    const summary = meta?.summary || activeRunSummary || `Applied ${ops.length || 1} edit(s)`
    const detail = meta?.detail || activeRunDetail || activeRunWorker
    let deferredMutationToShow = false
    if (!meta?.skipShow && res.baseRoomJson && res.finalRoomJson && ops.length > 0 && cb.onMagicStage) {
      showPlan = {
        id: randomUUID(),
        agent: activeRunWorker,
        color: activeRunColor,
        summary,
        detail,
        baseRoomJson: res.baseRoomJson,
        finalRoomJson: res.finalRoomJson,
        ops,
        ghostClips: ghosts,
        source: meta?.source || 'draft'
      }
      deferredMutationToShow = true
      cb.onMagicStage({
        state: 'editing',
        worker: activeRunWorker,
        color: activeRunColor,
        activity: 'Applying edits...',
        ghostClips: ghosts,
        showPlan,
        note: {
          agent: activeRunWorker,
          text: summary,
          detail,
          changed: true
        }
      })
    } else if (!meta?.skipShow) {
      cb.onMagicStage?.({
        state: 'done',
        worker: activeRunWorker,
        color: activeRunColor,
        note: {
          agent: activeRunWorker,
          text: summary,
          detail,
          changed: true
        }
      })
    }

    if (!deferredMutationToShow && !meta?.skipShow) {
      cb.onProjectMutated(res.updatedRoomJson)
      cb.onSwarmEvent(
        normalizeSwarmEvent(
          {
            agent: activeRunWorker,
            color: activeRunColor,
            tool: 'commit_draft',
            zone: 'timeline',
            icon: 'edit',
            label: 'Applied Draft',
            activityText: summary,
            phase: 'done',
            draft: false
          },
          'Magic AI'
        )
      )
    }
  }
  return { ok: res.ok, roomJson: res.updatedRoomJson, showPlan }
}

export function discardMagicDraft(token: string, cb?: MagicDispatchCallbacks): boolean {
  const addon = getNativeAddon()
  if (activeRunDraftToken === token) activeRunDraftToken = ''
  cb?.onMagicStage?.({ state: 'idle', worker: activeRunWorker, color: activeRunColor })
  if (!addon?.discardDraft || !token) return false
  return addon.discardDraft(token)
}
