// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { execFileSync, spawn, type ChildProcess } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import os from 'os'
import { dirname, join, resolve } from 'path'
import type { StudioByoaAgentInfo, StudioByoaStreamEvent } from '../../shared/telaIpcTypes'
import { detectAllAgentHosts } from './mcpHosts'

const DEFAULT_MCP_URL = 'http://127.0.0.1:47920/mcp'

interface ByoaAgentDef {
  id: string
  label: string
  binaries: string[]
  windowsPaths: string[]
  defaultModels: string[]
  description: string
}

function buildByoaAgentDefs(): ByoaAgentDef[] {
  const localAppData = process.env.LOCALAPPDATA || ''
  const appData = process.env.APPDATA || ''
  const programFiles = process.env.ProgramFiles || ''
  const home = os.homedir()

  return [
    {
      id: 'codex',
      label: 'Codex (GPT-6.3 Astra)',
      binaries: ['codex'],
      windowsPaths: localAppData ? [join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')] : [],
      defaultModels: ['gpt-6.3-astra', 'gpt-6.2-astra', 'gpt-6.1-terra'],
      description: 'OpenAI Codex CLI（GPT-6.3 Astra 多模态读帧 / 3D 理解 / 短剧编排）'
    },
    {
      id: 'agy',
      label: 'Antigravity',
      binaries: ['agy', 'antigravity'],
      windowsPaths: localAppData ? [join(localAppData, 'agy', 'bin', 'agy.EXE')] : [],
      defaultModels: ['gemini-4-neon-high', 'gemini-4-carbon', 'claude-sonnet-5-5-medium'],
      description: 'Antigravity CLI（原生多模态工作流与 MCP 编排）'
    },
    {
      id: 'claude',
      label: 'Claude Code',
      binaries: ['claude'],
      windowsPaths: appData
        ? [join(appData, 'npm', 'claude.cmd'), join(appData, 'npm', 'claude.ps1')]
        : [],
      defaultModels: ['sonnet', 'opus', 'haiku'],
      description: 'Anthropic Claude Code CLI（stream-json 无头执导）'
    },
    {
      id: 'dsh',
      label: 'DeepSeek Harness (DSH)',
      binaries: ['dsh', 'deepseek'],
      windowsPaths: [
        process.env.DIRECTCUT_DSH_EXE || '',
        localAppData ? join(localAppData, 'deepseek-harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd') : ''
      ].filter(Boolean),
      defaultModels: ['deepseek-v4.1-flash', 'deepseek-v4.1', 'deepseek-chat'],
      description: 'DeepSeek Harness (`dsh --profile headless`) 超低成本编剧与分镜调度'
    },
    {
      id: 'workbuddy',
      label: 'WorkBuddy',
      binaries: ['workbuddy'],
      windowsPaths: localAppData ? [join(localAppData, 'WorkBuddy', 'workbuddy.exe')] : [],
      defaultModels: ['default'],
      description: 'WorkBuddy 本地编程与自动化助手'
    },
    {
      id: 'opencode',
      label: 'OpenCode',
      binaries: ['opencode'],
      windowsPaths: appData ? [join(appData, 'npm', 'opencode.cmd')] : [],
      defaultModels: ['anthropic/claude-sonnet-4-5', 'openai/gpt-5'],
      description: 'OpenCode CLI 多模型开放编程 Agent'
    },
    {
      id: 'gemini',
      label: 'Gemini CLI',
      binaries: ['gemini'],
      windowsPaths: appData ? [join(appData, 'npm', 'gemini.cmd')] : [],
      defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
      description: 'Google Gemini CLI 原生多模态推理 Agent'
    },
    {
      id: 'kimi',
      label: 'Kimi Code',
      binaries: ['kimi'],
      windowsPaths: [join(home, '.kimi-code', 'bin', 'kimi.exe')],
      defaultModels: ['kimi-k2', 'kimi-k2-thinking'],
      description: 'Moonshot Kimi Code CLI 长上下文剧作 Agent'
    },
    {
      id: 'cursor',
      label: 'Cursor',
      binaries: ['cursor-agent', 'cursor'],
      windowsPaths: programFiles
        ? [join(programFiles, 'cursor', 'resources', 'app', 'bin', 'cursor.cmd')]
        : [],
      defaultModels: ['default'],
      description: 'Cursor Agent 编辑器与 MCP 宿主'
    }
  ]
}

function resolveBinaryPath(def: ByoaAgentDef): string {
  for (const cand of def.windowsPaths) {
    if (cand && existsSync(cand)) return cand
  }
  for (const bin of def.binaries) {
    try {
      const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
      const out = execFileSync(cmd, [bin], { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] })
      const first = out
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((s) => s && existsSync(s))
      if (first) return first
    } catch {
      // ignore missing binary
    }
  }
  return ''
}

export interface ResolvedCliSpawnSpec {
  command: string
  args: string[]
  shell: boolean
  windowsVerbatimArguments?: boolean
  resolvedVia: 'direct' | 'node_shim' | 'exe_shim' | 'cmd_comspec'
}

function findNodeExecutableForShim(shimDir: string): string {
  const localNode = join(shimDir, 'node.exe')
  if (existsSync(localNode)) return localNode
  try {
    const isWindowsHost = process.platform === 'win32'
    const out = execFileSync(isWindowsHost ? 'where.exe' : 'which', [isWindowsHost ? 'node.exe' : 'node'], {
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const hit = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s && existsSync(s))
    if (hit) return hit
  } catch {
    // ignore
  }
  return ''
}

function quoteCmdArgForWindows(arg: string): string {
  if (!arg) return '""'
  const clean = arg.replace(/\r?\n/g, ' ')
  if (!/[\s"&|<>^()!%]/.test(clean)) return clean
  return `"${clean.replace(/"/g, '""')}"`
}

/**
 * Resolves a local CLI executable + arguments so Windows `.cmd`/`.bat` shims
 * (claude.cmd, gemini.cmd, opencode.cmd, dsh.cmd, cursor.cmd) never fail with
 * Node 20+ `spawn EINVAL` under `shell: false`.
 *
 * Strategy:
 * 1. Parse npm `.cmd` wrappers to extract the underlying Node.js entrypoint (`*.js|mjs|cjs`)
 *    and launch `node.exe <script> ...args` directly (`shell: false`, zero escaping/length hazards).
 * 2. Parse `.cmd` wrappers referencing a direct sibling `.exe` binary when possible.
 * 3. Safe fallback via `ComSpec` (`cmd.exe /d /s /c ...`, `shell: false`).
 */
export function resolveWindowsCliSpawn(
  exePath: string,
  args: string[],
  platform: NodeJS.Platform = process.platform
): ResolvedCliSpawnSpec {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(exePath)) {
    return { command: exePath, args, shell: false, resolvedVia: 'direct' }
  }

  const shimDir = dirname(exePath)
  try {
    if (existsSync(exePath)) {
      const content = readFileSync(exePath, 'utf8')
      // Match npm standard shim: "%dp0%\node_modules\...\cli.js" or "%~dp0\...\index.mjs"
      const jsMatches = Array.from(
        content.matchAll(/(?:%~?dp0%?[\\/]+|\.[\\/]+)([^"\r\n]+?\.(?:mjs|cjs|js))/gi)
      )
      for (const m of jsMatches) {
        const rel = m[1].replace(/\\/g, '/').replace(/^\/+/, '')
        const candidate = resolve(shimDir, rel)
        if (existsSync(candidate)) {
          const nodeExe = findNodeExecutableForShim(shimDir)
          if (nodeExe) {
            return {
              command: nodeExe,
              args: [candidate, ...args],
              shell: false,
              resolvedVia: 'node_shim'
            }
          }
        }
      }
      // Match direct relative .exe launch inside wrapper when no extra wrapper flags are required
      const exeMatch = /(?:%~?dp0%?[\\/]+)([^"\r\n]+?\.exe)/i.exec(content)
      if (exeMatch && !/ELECTRON_RUN_AS_NODE/i.test(content)) {
        const relExe = exeMatch[1].replace(/\\/g, '/').replace(/^\/+/, '')
        const candExe = resolve(shimDir, relExe)
        if (existsSync(candExe) && !/node\.exe$/i.test(candExe)) {
          return {
            command: candExe,
            args,
            shell: false,
            resolvedVia: 'exe_shim'
          }
        }
      }
    }
  } catch {
    // fall through to ComSpec fallback
  }

  const comspec = process.env.ComSpec || 'cmd.exe'
  const cmdLine = `"${quoteCmdArgForWindows(exePath)}${args.length ? ' ' + args.map(quoteCmdArgForWindows).join(' ') : ''}"`
  return {
    command: comspec,
    args: ['/d', '/s', '/c', cmdLine],
    shell: false,
    windowsVerbatimArguments: true,
    resolvedVia: 'cmd_comspec'
  }
}

export function discoverLocalByoaAgents(): StudioByoaAgentInfo[] {
  const hostStatuses = detectAllAgentHosts()
  return buildByoaAgentDefs().map((def) => {
    const resolvedPath = resolveBinaryPath(def)
    const hs = hostStatuses.find((h) => h.host === def.id)
    return {
      id: def.id,
      label: def.label,
      binary: def.binaries[0],
      installed: Boolean(resolvedPath),
      resolvedPath,
      defaultModels: def.defaultModels,
      mcpConfigured: Boolean(hs?.configured),
      mcpTransport: hs?.transportMode || '',
      description: def.description
    }
  })
}

let activeChild: ChildProcess | null = null
let activeAgentId = ''

export function cancelByoaDirectorTurn(): boolean {
  if (!activeChild) return false
  const pid = activeChild.pid
  try {
    if (process.platform === 'win32' && pid) {
      execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', timeout: 5000 })
    } else {
      activeChild.kill('SIGTERM')
    }
  } catch {
    try {
      activeChild.kill()
    } catch {
      // ignore
    }
  }
  activeChild = null
  return true
}

function buildDirectorPrompt(rawPrompt: string, mcpUrl: string, projectSummary: string): string {
  return [
    `[DirectCut Unified AI Production & Editing BYOA Director Context]`,
    `- Live DirectCut MCP Endpoint: ${mcpUrl} (service: directcut, unified Studio + Editor MCP tools)`,
    `- Read directcut://skills/drama-byoa (or directstudio://skills/drama-byoa) & project state first.`,
    `- Current Project Snapshot: ${projectSummary}`,
    `- Available Pipeline: manage_engine(action='status') -> build_drama_workflow -> generate_asset_image -> generate_speech -> apply_lip_sync -> render_shot_draft/batch_render_shots -> look_at_media(includeImage=true) -> studio_shots_to_timeline -> set_captions -> export.`,
    ``,
    `User Director Instruction:`,
    rawPrompt
  ].join('\n')
}

function parseLineToEvent(agentId: string, rawLine: string, model?: string): StudioByoaStreamEvent {
  const now = new Date().toISOString()
  const trimmed = rawLine.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      const typ = String(obj.type || '')
      if (typ.includes('tool') || obj.tool_name || obj.name) {
        return {
          type: 'tool',
          agentId,
          model,
          text: String(obj.tool_name || obj.name || typ || trimmed),
          timestamp: now
        }
      }
      if (typeof obj.text === 'string' && obj.text.trim()) {
        return { type: 'assistant', agentId, model, text: obj.text, timestamp: now }
      }
      if (obj.message && typeof obj.message === 'object') {
        const msg = obj.message as Record<string, unknown>
        if (typeof msg.content === 'string') {
          return { type: 'assistant', agentId, model, text: msg.content, timestamp: now }
        }
      }
    } catch {
      // fall through as plain log line
    }
  }
  return { type: 'log', agentId, model, text: rawLine, timestamp: now }
}

export function runByoaDirectorTurn(
  opts: {
    agentId: string
    model?: string
    prompt: string
    mcpUrl: string
    workspaceDir: string
    projectSummary: string
  },
  emit: (evt: StudioByoaStreamEvent) => void
): { ok: boolean; error?: string } {
  if (activeChild) {
    return { ok: false, error: `已有正在运行的 BYOA 回合 (${activeAgentId})，请先停止或等待完成` }
  }
  const agents = discoverLocalByoaAgents()
  const target = agents.find((a) => a.id === opts.agentId)
  if (!target) {
    return { ok: false, error: `未找到 Agent: ${opts.agentId}` }
  }
  const mcpUrl = opts.mcpUrl || DEFAULT_MCP_URL
  if (!target.installed || !target.resolvedPath) {
    return { ok: false, error: `本机未检测到 ${target.label} 可执行文件，仍可通过 HTTP (:47920/mcp) 外部接入。` }
  }

  const fullPrompt = buildDirectorPrompt(opts.prompt, mcpUrl, opts.projectSummary)
  const model = (opts.model || '').trim() || target.defaultModels[0] || ''
  const cmd = target.resolvedPath
  let args: string[] = []

  if (target.id === 'codex') {
    args = ['exec', '--json', '--skip-git-repo-check']
    if (model) args.push('-m', model)
    args.push(fullPrompt)
  } else if (target.id === 'claude') {
    args = ['-p', fullPrompt, '--output-format', 'stream-json', '--verbose']
    if (model) args.push('--model', model)
  } else if (target.id === 'agy') {
    args = ['--output-format', 'stream-json', '-p', fullPrompt]
    if (model) args.push('--model', model)
  } else if (target.id === 'dsh') {
    args = ['--profile', 'headless', fullPrompt]
  } else if (target.id === 'gemini' || target.id === 'kimi') {
    args = ['-p', fullPrompt]
  } else if (target.id === 'opencode') {
    args = ['run', fullPrompt]
  } else {
    args = [fullPrompt]
  }

  // On Windows, resolve .cmd/.bat/.ps1 shims safely without triggering Node 20+ spawn EINVAL
  let spawnCmd = cmd
  let spawnArgs = args
  let spawnVerbatim = false
  if (process.platform === 'win32' && cmd.toLowerCase().endsWith('.ps1')) {
    spawnCmd = 'powershell.exe'
    spawnArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', cmd, ...args]
  } else {
    const resolved = resolveWindowsCliSpawn(cmd, args)
    spawnCmd = resolved.command
    spawnArgs = resolved.args
    spawnVerbatim = Boolean(resolved.windowsVerbatimArguments)
  }

  activeAgentId = target.id
  emit({
    type: 'start',
    agentId: target.id,
    model,
    text: `已启动 ${target.label}${model ? ` [${model}]` : ''} 执导当前工程 (${mcpUrl})`,
    timestamp: new Date().toISOString()
  })

  const child = spawn(spawnCmd, spawnArgs, {
    cwd: opts.workspaceDir || process.cwd(),
    shell: false,
    windowsHide: true,
    ...(spawnVerbatim ? { windowsVerbatimArguments: true } : {}),
    env: {
      ...process.env,
      DIRECTCUT_MCP_URL: mcpUrl,
      DIRECTSTUDIO_MCP_URL: mcpUrl
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  activeChild = child

  let outBuf = ''
  let errBuf = ''

  const flushLines = (chunk: Buffer, isErr: boolean): void => {
    const text = chunk.toString('utf8')
    if (isErr) errBuf += text
    else outBuf += text
    const buf = isErr ? errBuf : outBuf
    const lines = buf.split(/\r?\n/)
    const rem = lines.pop() || ''
    if (isErr) errBuf = rem
    else outBuf = rem
    for (const ln of lines) {
      if (!ln.trim()) continue
      emit(parseLineToEvent(target.id, ln, model))
    }
  }

  child.stdout?.on('data', (c: Buffer) => flushLines(c, false))
  child.stderr?.on('data', (c: Buffer) => flushLines(c, true))

  child.on('error', (err) => {
    activeChild = null
    emit({
      type: 'error',
      agentId: target.id,
      model,
      text: `进程启动失败: ${err.message}`,
      timestamp: new Date().toISOString()
    })
  })

  child.on('close', (code) => {
    if (outBuf.trim()) emit(parseLineToEvent(target.id, outBuf, model))
    if (errBuf.trim()) {
      emit({ type: 'log', agentId: target.id, model, text: errBuf.trim(), timestamp: new Date().toISOString() })
    }
    activeChild = null
    emit({
      type: 'done',
      agentId: target.id,
      model,
      exitCode: typeof code === 'number' ? code : -1,
      text: `BYOA 执导回合结束 (exit=${code ?? -1})`,
      timestamp: new Date().toISOString()
    })
  })

  return { ok: true }
}
