/**
 * Pure, dependency-free AI orchestration helpers for DirectCut v2.0.0:
 * 1. Prefix-cache-preserving System Prompt builder (static guidelines first, dynamic context & user request last)
 * 2. Claude CLI defense-in-depth disallowed built-in tools & streaming idle-timeout config
 * 3. 3-Layer Context Compaction (micro-stubbing + regex UUID/path preservation + redacted externalized artifacts)
 * 4. Autonomous Self-Verification State Machine (enforces read/visual verify after mutations before sign-off)
 * 5. Multimodal frame extraction & text-only-model vision sidecar prompt builder
 */

export const CLAUDE_CLI_DISALLOWED_BUILTIN_TOOLS: readonly string[] = [
  'Bash',
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch',
  'Task',
  'Agent'
] as const

export const CLAUDE_CLI_DISALLOWED_MCP_TOOLS: readonly string[] = [
  'mcp__directcut-builtin__export',
  'mcp__directcut-builtin__save_project'
] as const

/**
 * Builds hardened Claude Code CLI arguments:
 * - Strict isolated MCP config pointing solely to `directcut-builtin`
 * - Blocks all 10 high-risk built-in filesystem/shell/agent tools + destructive MCP export/save
 */
export function buildClaudeCliArgs(opts: {
  mcpUrl: string
  effort: 'low' | 'medium' | 'high'
  modelOverride?: string
}): string[] {
  const mcpConfig = JSON.stringify({
    mcpServers: {
      'directcut-builtin': { type: 'http', url: opts.mcpUrl }
    }
  })
  const args: string[] = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--mcp-config',
    mcpConfig,
    '--strict-mcp-config',
    '--permission-mode',
    'dontAsk',
    '--allowedTools',
    'mcp__directcut-builtin',
    '--disallowedTools',
    ...CLAUDE_CLI_DISALLOWED_BUILTIN_TOOLS,
    ...CLAUDE_CLI_DISALLOWED_MCP_TOOLS,
    '--effort',
    opts.effort
  ]
  const cleanModel = (opts.modelOverride || '').trim()
  if (cleanModel && cleanModel.toLowerCase() !== 'claude') {
    args.push('--model', cleanModel)
  }
  return args
}

/**
 * Stable static system instruction prefix (never interpolated with dynamic request text!)
 * so OpenAI / Anthropic / Ollama KV Prefix Cache hits cleanly across turns and runs.
 */
export const STATIC_EDITOR_SYSTEM_PREFIX: string = [
  'You are the lead film editor inside DirectCut, a professional GPU video editor. ' +
    'Use only the DirectCut MCP tools, and never pause to ask follow-up questions: nobody can answer until you finish. ' +
    'If the user message is not about editing the video (a general question or chat), answer concisely in 1-2 sentences without inspecting media or mutating the timeline.',
  'Work inside the active draft sandbox so the editor can preview or play your changes onto the timeline as a single undo step. ' +
    'If the timeline already has clips, refine and preserve what works instead of wiping and rebuilding unless explicitly asked to start fresh. ' +
    'Use library assets (list_media) plus DirectCut titles, 16 transitions, 18 WGSL FX (set_fx_stack), cubic Bezier keyframes (manage_keyframes), 14 looks, FlexCrop/layouts/pixel-slot (apply_layout_and_reframe), native FFmpeg libavfilter/libass/alimiter/CLI graphs (ffmpeg_filter), safe-zone face avoidance & tracking (track_and_safe_zones), multicam (multicam_edit), audio levels, loudness, transcript editing and declarative timeline.md tools. ' +
    'Only call download_media for royalty-free/CC0 music or SFX when requested or clearly needed with an empty audio library, and always cite source & license at the end.',
  'Professional Editing Workflow (Strictly Follow):',
  '1. Inspect First (Zero Blind Editing): Always call get_project and list_media first. Use search_media to find shots by visual tags or spoken transcript. ' +
    'Use look_at_media or view_contact_sheet to visually inspect frames before cutting or grading, and save observations with note_media so you never guess shot contents. ' +
    'For dialogue/talking-head clips, prefer transcript_edit or script_edit (read -> plan -> apply) to cut pauses, retakes and fillers cleanly while keeping linked audio & video in sync. ' +
    'For subtitles/captions, ALWAYS use set_captions (or import_export_captions) — never spam add_title for captions. Call analyze_media to detect peak moments or song BPM & bar starts.',
  '2. Curate & Story Structure: Reject blurry, dark, shaky, accidental or near-duplicate shots. Sequence with clear narrative arc: strong hook opening, build, best hero moments, and a clean closing beat. Vary framing and favor human faces, emotion and kinetic action.',
  '3. Precision Cutting & Aspect Ratio: Lay main picture back-to-back on V1 with zero black gaps using source_start and duration (or trim_clip). ' +
    'If footage is predominantly vertical and the timeline is empty, set_sequence to 1080x1920 first. Keep subjects inside 90% title-safe margins when reframing (set_transform). ' +
    'With music: place music on A1/A2 from 0, cut on bar starts/beats (tighter cuts on busy bars, breathing room on calm passages), end on a bar beat, duck music under dialogue (set_track duck_under / -12dB), and lower non-dialogue camera sound to about -20 dB (or -60 dB on sped-up clips). ' +
    'Maintain clean broadcast/streaming loudness (-14 LUFS web / -16 LUFS podcast / -23 LUFS broadcast) and avoid clipping above -1 dBTP.',
  '4. Pacing, Speed & Motion: To tighten an edit, open on the strongest moment, trim dead heads/tails, cut dead silences (remove_silences / transcript_edit compress_silences), drop weak repeats and close gaps. ' +
    'Use set_speed (e.g., 4x-20x timelapse) or set_speed_ramp sparingly for kinetic accents and hero slow-motion. Use set_transform zoom/pan sparingly to emphasize subjects or guide screen-recording focus.',
  '5. Grading, Titles & Finishing: Grade only when requested or when shots visibly clash/clip (verify via look_at_media or get_scopes). Apply one cohesive look (list_looks) or balanced set_grade adjustments across matching shots. ' +
    'Only add markers, freeze frames, reverse, solids or titles when requested or clearly justified by the genre (e.g., vlog chapters). Fade music out over the final 2 seconds. Use dissolves or dip-to-black purposefully — never mechanically on every cut.',
  '6. Visual & Structural Verification (Mandatory After Mutations): Before concluding any edit, inspect key frames with get_frame or view_contact_sheet (and project_health_check for structural edits) to verify framing, safe zones, color and zero accidental gaps.',
  '7. Output Style: Reply concisely in the same language as the user (Chinese if the user wrote Chinese) in 1-2 plain sentences summarizing what you built or changed and any missing asset. No raw UUID walls.'
].join('\n\n')

/**
 * Builds the complete prompt strictly ordered for KV Prefix Cache hits:
 *   [1] Static immutable rules prefix (byte-identical across requests)
 *   [2] Dynamic workspace state snapshot
 *   [3] Dynamic user request at the very tail (when embedded for single-stdin CLI runners)
 */
export function buildPrefixCachedSystemPrompt(workspaceCtx: string, userPrompt?: string): string {
  const parts: string[] = [STATIC_EDITOR_SYSTEM_PREFIX]
  const cleanCtx = (workspaceCtx || '').trim()
  if (cleanCtx) {
    parts.push(`--- Dynamic Workspace Snapshot ---\n${cleanCtx}`)
  }
  if (typeof userPrompt === 'string' && userPrompt.trim().length > 0) {
    parts.push(`--- User Request ---\n${userPrompt.trim()}`)
  }
  return parts.join('\n\n')
}

export type MultimodalContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } }

export type OrchestratorChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | MultimodalContentPart[] }
  | {
      role: 'assistant'
      content?: string | null
      tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
    }
  | { role: 'tool'; tool_call_id: string; name: string; content: string }

export interface ExtractedMcpImage {
  mimeType: string
  dataBase64: string
}

export function extractMcpToolPayload(responseJson: string): {
  ok: boolean
  text: string
  images: ExtractedMcpImage[]
} {
  try {
    const parsed = JSON.parse(responseJson) as {
      error?: { message?: string }
      result?: {
        isError?: boolean
        content?: Array<{ type?: string; text?: string; data?: string; mimeType?: string }>
      }
    }
    if (parsed.error) return { ok: false, text: parsed.error.message || 'MCP error', images: [] }
    const res = parsed.result
    const isErr = Boolean(res?.isError)
    const content = Array.isArray(res?.content) ? res.content : []
    const texts: string[] = []
    const images: ExtractedMcpImage[] = []
    for (const c of content) {
      if (c.type === 'text' && typeof c.text === 'string') {
        texts.push(c.text)
      } else if (c.type === 'image' && typeof c.data === 'string' && c.data.length > 0) {
        images.push({
          mimeType: typeof c.mimeType === 'string' && c.mimeType.startsWith('image/') ? c.mimeType : 'image/jpeg',
          dataBase64: c.data
        })
      }
    }
    return {
      ok: !isErr,
      text: texts.join('\n') || (images.length > 0 ? `[Rendered ${images.length} image(s)]` : isErr ? 'Tool failed' : 'OK'),
      images
    }
  } catch {
    return { ok: false, text: 'Invalid MCP response', images: [] }
  }
}

export const VISION_MODEL_HINTS = [
  'gpt-4o',
  'gpt-4.1',
  'gpt-5',
  'o1',
  'o3',
  'o4',
  'claude-3',
  'claude-4',
  'claude-sonnet',
  'claude-opus',
  'claude-haiku',
  'gemini',
  'vl',
  'vision',
  'llava',
  'minicpm-v',
  'pixtral',
  'qwen2.5-vl',
  'qwen2-vl',
  'qwen3-vl',
  'gemma3',
  'llama3.2-vision',
  'internvl',
  'glm-4v'
]

export function isLikelyVisionCapableModel(modelName: string): boolean {
  const low = (modelName || '').trim().toLowerCase()
  if (!low) return false
  return VISION_MODEL_HINTS.some((hint) => low.includes(hint))
}

export function buildMultimodalImageFollowupMessage(
  toolName: string,
  images: ExtractedMcpImage[],
  caption?: string
): { role: 'user'; content: MultimodalContentPart[] } {
  const parts: MultimodalContentPart[] = [
    {
      type: 'text',
      text:
        caption ||
        `Visual output from ${toolName} (${images.length} image${images.length > 1 ? 's' : ''}). Inspect framing, exposure, color balance, text safe margins, and cut continuity.`
    }
  ]
  for (const img of images.slice(0, 4)) {
    parts.push({
      type: 'image_url',
      image_url: {
        url: `data:${img.mimeType};base64,${img.dataBase64}`,
        detail: 'auto'
      }
    })
  }
  return { role: 'user', content: parts }
}

/**
 * Redacts API tokens, bearer credentials, and private keys before persisting externalized tool artifacts.
 */
export function redactSensitiveText(raw: string): string {
  return String(raw || '')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}\b/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_API_KEY]')
    .replace(/(["']?(?:api[_-]?key|authorization|token|secret|password)["']?\s*[:=]\s*["']?)([^"'\s,}]{6,})/gi, '$1[REDACTED]')
}

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const SHORT_ID_RE = /\b(?:CLIP|ASSET|TRACK|FOLDER|MARK|VER)[_-][A-Za-z0-9_-]{2,24}\b/g
const FILE_PATH_RE = /(?:[A-Za-z]:\\[^\s"'<>|]{3,160}|\/(?:Users|home|tmp|var|opt|mnt|Volumes)\/[^\s"'<>|]{3,160})/g

/**
 * Extracts entity UUIDs, canonical clip/track IDs, and local paths so compaction never causes ID hallucination.
 */
export function extractCriticalIdentifiers(text: string, maxIds = 24, maxPaths = 8): {
  ids: string[]
  paths: string[]
} {
  const idSet = new Set<string>()
  const addIds = (matches: RegExpMatchArray | null): void => {
    if (!matches) return
    for (const m of matches) {
      if (idSet.size >= maxIds) break
      idSet.add(m)
    }
  }
  addIds(text.match(UUID_RE))
  addIds(text.match(SHORT_ID_RE))

  const pathSet = new Set<string>()
  const pMatches = text.match(FILE_PATH_RE)
  if (pMatches) {
    for (const p of pMatches) {
      if (pathSet.size >= maxPaths) break
      pathSet.add(p.replace(/[.,;)\]]+$/, ''))
    }
  }
  return { ids: Array.from(idSet), paths: Array.from(pathSet) }
}

export interface CompactionOptions {
  /** Keep the most recent N tool messages uncompacted */
  keepRecentTools?: number
  /** Single tool output length above which Layer 3 externalizes to redacted artifact */
  artifactThresholdChars?: number
  /** Max preview chars kept inline when externalizing an artifact */
  artifactPreviewChars?: number
  /** Optional persistence hook for Layer 3 externalized artifact storage */
  writeArtifact?: (artifactId: string, redactedContent: string) => string | void
}

/**
 * Applies Layer 3 (externalize oversized redacted tool output) on arrival for a single tool payload.
 */
export function externalizeOversizedToolResult(
  toolName: string,
  rawText: string,
  opts: Pick<CompactionOptions, 'artifactThresholdChars' | 'artifactPreviewChars' | 'writeArtifact'> = {}
): { content: string; externalizedArtifactId?: string } {
  const threshold = opts.artifactThresholdChars ?? 3200
  const previewLen = opts.artifactPreviewChars ?? 900
  if (rawText.length <= threshold) {
    return { content: rawText }
  }
  const artifactId = `art_${toolName.replace(/[^a-z0-9_-]/gi, '_')}_${rawText.length}_${Math.abs(hashText(rawText)).toString(36)}`
  const redacted = redactSensitiveText(rawText)
  let savedRef = artifactId
  if (opts.writeArtifact) {
    const returned = opts.writeArtifact(artifactId, redacted)
    if (typeof returned === 'string' && returned.trim()) savedRef = returned.trim()
  }
  const { ids, paths } = extractCriticalIdentifiers(rawText)
  const preview = redacted.slice(0, previewLen)
  const missingIds = ids.filter((id) => !preview.includes(id))
  const missingPaths = paths.filter((p) => !preview.includes(p))
  const footer: string[] = [
    `[Artifact ${savedRef} · ${rawText.length} chars truncated & redacted]`
  ]
  if (missingIds.length > 0) footer.push(`preserved_ids=[${missingIds.join(', ')}]`)
  if (missingPaths.length > 0) footer.push(`preserved_paths=[${missingPaths.join(', ')}]`)
  return {
    content: `${preview}\n...\n${footer.join(' | ')}`,
    externalizedArtifactId: artifactId
  }
}

function hashText(s: string): number {
  let h = 2166136261
  for (let i = 0; i < Math.min(s.length, 4096); i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * 3-Layer Context Compaction over conversation messages:
 * - Layer 1: Micro-compacts older tool outputs (beyond `keepRecentTools`) into compact single-line stubs.
 * - Layer 2: Regex-extracts UUIDs, clip/asset IDs and file paths absent from the stub and appends them verbatim.
 * - Layer 3: Externalizes oversized payloads (redacted) via `writeArtifact` callback so tokens stay bounded.
 */
export function compactConversationMessages(
  messages: OrchestratorChatMessage[],
  opts: CompactionOptions = {}
): { messages: OrchestratorChatMessage[]; compactedCount: number; preservedIdCount: number } {
  const keepRecent = opts.keepRecentTools ?? 4
  const toolIndices: number[] = []
  messages.forEach((m, idx) => {
    if (m.role === 'tool') toolIndices.push(idx)
  })
  const cutoffIndex =
    toolIndices.length > keepRecent ? toolIndices[toolIndices.length - keepRecent] : -1

  let compactedCount = 0
  let preservedIdCount = 0

  const next = messages.map((msg, idx): OrchestratorChatMessage => {
    if (msg.role !== 'tool') return msg
    if (cutoffIndex < 0 || idx >= cutoffIndex) {
      // Recent tool message: still apply Layer 3 if oversized
      if (msg.content.length > (opts.artifactThresholdChars ?? 3200)) {
        const ext = externalizeOversizedToolResult(msg.name, msg.content, opts)
        return { ...msg, content: ext.content }
      }
      return msg
    }

    // Already compacted stub
    if (msg.content.startsWith('[compacted ')) return msg

    const raw = msg.content
    const { ids, paths } = extractCriticalIdentifiers(raw)
    let artifactNote = ''
    if (raw.length > (opts.artifactThresholdChars ?? 3200) && opts.writeArtifact) {
      const ext = externalizeOversizedToolResult(msg.name, raw, opts)
      if (ext.externalizedArtifactId) artifactNote = ` artifact=${ext.externalizedArtifactId}`
    }

    const firstLine = raw
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140)
    const missingIds = ids.filter((id) => !firstLine.includes(id))
    const missingPaths = paths.filter((p) => !firstLine.includes(p))
    preservedIdCount += missingIds.length

    const parts = [`[compacted ${msg.name} (${raw.length}B)${artifactNote}] ${firstLine}`]
    if (missingIds.length > 0) parts.push(`ids=[${missingIds.join(',')}]`)
    if (missingPaths.length > 0) parts.push(`paths=[${missingPaths.join(',')}]`)
    compactedCount += 1
    return { ...msg, content: parts.join(' | ') }
  })

  return { messages: next, compactedCount, preservedIdCount }
}

/** Strictly read-only / inspection MCP tools (no mutating sub-actions) */
export const READ_ONLY_MCP_TOOLS = new Set<string>([
  'get_project',
  'get_workspace_state',
  'list_media',
  'search_media',
  'look_at_media',
  'get_frame',
  'view_contact_sheet',
  'get_scopes',
  'get_histogram',
  'measure_loudness',
  'get_transcript',
  'analyze_media',
  'list_looks',
  'verify_export_qa',
  'get_telemetry'
])

/** Multi-action tools and their strictly read-only action values */
const MULTI_ACTION_READONLY_MAP: Readonly<Record<string, ReadonlySet<string>>> = {
  script_edit: new Set(['read', 'plan']),
  transcript_edit: new Set(['get_words']),
  manage_versions: new Set(['list']),
  magic_director: new Set(['plan', 'get_config', 'compile_slots']),
  case_library: new Set(['list']),
  model_manager: new Set(['list', 'status', 'get_status']),
  export_status: new Set(['list', 'status']),
  app_updater: new Set(['status', 'about', 'check']),
  manage_tabs: new Set(['list', 'list_recovery']),
  manage_shortcuts: new Set(['list', 'get']),
  organize_media: new Set(['list_folders', 'list_watched']),
  set_fx_stack: new Set(['list_presets', 'get']),
  manage_keyframes: new Set(['get', 'evaluate']),
  apply_layout_and_reframe: new Set(['list_layouts']),
  track_and_safe_zones: new Set(['analyze_safe_zones']),
  multicam_edit: new Set(['list_groups']),
  ffmpeg_filter: new Set(['inspect_capabilities', 'list_presets'])
}

/** Tools that count as post-mutation self-verification */
export const VERIFICATION_MCP_TOOLS = new Set<string>([
  'get_frame',
  'view_contact_sheet',
  'look_at_media',
  'project_health_check',
  'get_scopes',
  'get_project',
  'verify_export_qa'
])

export interface AutoVerifyState {
  stepSeq: number
  mutationCount: number
  lastMutationStep: number
  lastVerifyStep: number
  mutatedTools: string[]
  nudgedOnce: boolean
}

export interface AutoVerifyDecision {
  needsVerification: boolean
  reminderMessage?: string
}

/**
 * Autonomous self-verification state machine:
 * If the model mutated the timeline and tries to finish without running a visual or structural
 * check after its final mutation, injects one targeted reminder prompting `get_frame` /
 * `view_contact_sheet` / `project_health_check` before concluding.
 */
export function createAutoVerifyStateMachine(): {
  recordToolCall: (toolName: string, args?: Record<string, unknown>, ok?: boolean) => void
  evaluateBeforeFinish: () => AutoVerifyDecision
  snapshot: () => Readonly<AutoVerifyState>
} {
  const state: AutoVerifyState = {
    stepSeq: 0,
    mutationCount: 0,
    lastMutationStep: -1,
    lastVerifyStep: -1,
    mutatedTools: [],
    nudgedOnce: false
  }

  const isMutatingCall = (toolName: string, args?: Record<string, unknown>): boolean => {
    if (READ_ONLY_MCP_TOOLS.has(toolName)) return false
    if (toolName === 'project_health_check') {
      return args?.auto_fix === true
    }
    if (toolName === 'transcript_edit') {
      const act = String(args?.action || '')
      return (act === 'delete_words' || act === 'clean_fillers' || act === 'compress_silences') && args?.dry_run !== true
    }
    const readActions = MULTI_ACTION_READONLY_MAP[toolName]
    if (readActions) {
      const act = String(args?.action || '').trim().toLowerCase()
      if (!act) {
        if (toolName === 'export_status' || toolName === 'model_manager' || toolName === 'app_updater') return false
        return true
      }
      return !readActions.has(act)
    }
    return true
  }

  return {
    recordToolCall(toolName: string, args?: Record<string, unknown>, ok = true): void {
      state.stepSeq += 1
      if (!ok) return
      if (isMutatingCall(toolName, args)) {
        state.mutationCount += 1
        state.lastMutationStep = state.stepSeq
        if (!state.mutatedTools.includes(toolName)) state.mutatedTools.push(toolName)
      } else if (VERIFICATION_MCP_TOOLS.has(toolName)) {
        state.lastVerifyStep = state.stepSeq
      }
    },
    evaluateBeforeFinish(): AutoVerifyDecision {
      if (state.mutationCount > 0 && state.lastVerifyStep < state.lastMutationStep && !state.nudgedOnce) {
        state.nudgedOnce = true
        return {
          needsVerification: true,
          reminderMessage:
            `Before concluding, you made ${state.mutationCount} timeline edit(s) (${state.mutatedTools.join(', ')}) without a post-edit verification check. ` +
            'Call get_frame (or view_contact_sheet) and/or project_health_check now to verify framing, gaps, audio sync, and visual quality, then give your final 1-2 sentence reply.'
        }
      }
      return { needsVerification: false }
    },
    snapshot(): Readonly<AutoVerifyState> {
      return { ...state, mutatedTools: [...state.mutatedTools] }
    }
  }
}

/**
 * Serializes a project snapshot for AI session rollback with `magicHistory` stripped out
 * so nested `beforeRoomJson` strings never grow exponentially O(2^N) across sessions.
 */
export function stripMagicHistoryForRollback(projectOrRoom: unknown): string {
  if (!projectOrRoom || typeof projectOrRoom !== 'object') return ''
  const rawObj = projectOrRoom as Record<string, unknown>
  const projObj =
    rawObj.project && typeof rawObj.project === 'object'
      ? (rawObj.project as Record<string, unknown>)
      : rawObj
  const { magicHistory: _ignored, ...rest } = projObj
  return JSON.stringify({ version: 1, project: rest })
}

/**
 * Computes exact in-flight MCP tool delta for Claude Code `--output-format stream-json` frames.
 * Handles concurrent multi-`tool_use` assistant frames paired with batched multi-`tool_result` user frames.
 */
export function countClaudeStreamToolDelta(json: Record<string, unknown>): {
  resetToZero: boolean
  delta: number
} {
  const typ = String(json.type || '')
  if (typ === 'result') {
    return { resetToZero: true, delta: 0 }
  }
  const msg = json.message as { content?: Array<Record<string, unknown>> } | undefined
  const content = Array.isArray(msg?.content) ? msg.content : []
  if (typ === 'assistant') {
    let uses = 0
    for (const block of content) {
      if (block && block.type === 'tool_use' && typeof block.name === 'string') {
        uses += 1
      }
    }
    return { resetToZero: false, delta: uses }
  }
  if (typ === 'user') {
    let results = 0
    for (const block of content) {
      if (block && block.type === 'tool_result') {
        results += 1
      }
    }
    return { resetToZero: false, delta: results > 0 ? -results : 0 }
  }
  return { resetToZero: false, delta: 0 }
}

/**
 * Pure helper for partial proposal merging: given a base project, a draft final project,
 * and a subset of accepted clip IDs:
 *   1. Expands linked video+audio partners bidirectionally via shared `linkID` so partial apply never creates orphan links or A/V desync.
 *   2. Applies only the closed-set clip additions / edits / removals.
 *   3. Merges referenced `videoTracks`, `audioTracks`, and `assets` from `finalProject` so accepted clips never point to missing tracks/assets.
 */
export function buildPartialProposalProject<
  TClip extends { id: string; linkID?: string; trackID?: string; assetID?: string },
  TProject extends {
    clips: TClip[]
    videoTracks?: Array<{ id: string }>
    audioTracks?: Array<{ id: string }>
    assets?: Array<{ id: string }>
  }
>(
  baseProject: TProject,
  finalProject: TProject,
  acceptedClipIds: ReadonlySet<string>
): TProject {
  const allClips: TClip[] = [...baseProject.clips, ...finalProject.clips]

  // 1. Bidirectional linkID closure: accepting any clip automatically accepts its linked A/V partner(s)
  const effectiveAccepted = new Set<string>(acceptedClipIds)
  const acceptedLinkIds = new Set<string>()
  for (const c of allClips) {
    if (effectiveAccepted.has(c.id) && typeof c.linkID === 'string' && c.linkID) {
      acceptedLinkIds.add(c.linkID)
    }
  }
  if (acceptedLinkIds.size > 0) {
    for (const c of allClips) {
      if (typeof c.linkID === 'string' && acceptedLinkIds.has(c.linkID)) {
        effectiveAccepted.add(c.id)
      }
    }
  }

  const finalById = new Map(finalProject.clips.map((c) => [c.id, c]))
  const nextClips: TClip[] = []
  const handled = new Set<string>()

  // Walk base clips first: keep untouched, apply accepted modifications, drop accepted removals
  for (const baseClip of baseProject.clips) {
    handled.add(baseClip.id)
    const finalClip = finalById.get(baseClip.id)
    if (!finalClip) {
      if (!effectiveAccepted.has(baseClip.id)) {
        nextClips.push(baseClip)
      }
    } else if (effectiveAccepted.has(baseClip.id)) {
      nextClips.push(finalClip)
    } else {
      nextClips.push(baseClip)
    }
  }

  // Append accepted newly added clips from draft
  for (const finalClip of finalProject.clips) {
    if (!handled.has(finalClip.id) && effectiveAccepted.has(finalClip.id)) {
      nextClips.push(finalClip)
    }
  }

  // Merge any tracks/assets referenced by resulting clips so there are zero orphan trackIDs or assetIDs
  const referencedTrackIds = new Set(nextClips.map((c) => c.trackID).filter((x): x is string => Boolean(x)))
  const referencedAssetIds = new Set(nextClips.map((c) => c.assetID).filter((x): x is string => Boolean(x)))

  const mergeById = <T extends { id: string }>(
    baseList: T[] | undefined,
    finalList: T[] | undefined,
    neededIds: ReadonlySet<string>
  ): T[] | undefined => {
    if (!Array.isArray(baseList) && !Array.isArray(finalList)) return undefined
    const out = Array.isArray(baseList) ? [...baseList] : []
    const existing = new Set(out.map((item) => item.id))
    if (Array.isArray(finalList)) {
      for (const item of finalList) {
        if (neededIds.has(item.id) && !existing.has(item.id)) {
          out.push(item)
          existing.add(item.id)
        }
      }
    }
    return out
  }

  const mergedVideoTracks = mergeById(baseProject.videoTracks, finalProject.videoTracks, referencedTrackIds)
  const mergedAudioTracks = mergeById(baseProject.audioTracks, finalProject.audioTracks, referencedTrackIds)
  const mergedAssets = mergeById(baseProject.assets, finalProject.assets, referencedAssetIds)

  return {
    ...baseProject,
    ...(mergedVideoTracks ? { videoTracks: mergedVideoTracks } : {}),
    ...(mergedAudioTracks ? { audioTracks: mergedAudioTracks } : {}),
    ...(mergedAssets ? { assets: mergedAssets } : {}),
    clips: nextClips
  }
}
