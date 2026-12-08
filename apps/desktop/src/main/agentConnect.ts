import { app } from 'electron'
import { execFile } from 'child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join, resolve } from 'path'
import { promisify } from 'util'
import { getBrandEnv } from '../shared/brand'
import {
  isJsonMcpServerRegistered,
  removeJsonMcpServerAtomic,
  resolveAgentConfigPath,
  upsertJsonMcpServerAtomic,
  writeFileAtomic,
  type AgentClientId
} from '../shared/agentConfigHelpers'

export type { AgentClientId }

const execFileAsync = promisify(execFile)

export interface AgentClientStatus {
  id: AgentClientId
  title: string
  transport: 'http' | 'stdio'
  installed: boolean
  connected: boolean
  configPath: string
  note: string
}

function pathEnv() {
  return {
    platform: process.platform,
    homeDir: homedir(),
    appData: process.env.APPDATA
  }
}

export function locateCliBinary(): string {
  const envCli = getBrandEnv('CLI_BIN')
  if (envCli && existsSync(envCli)) return envCli
  const exeName = process.platform === 'win32' ? 'directcut-cli.exe' : 'directcut-cli'
  const candidates = [
    resolve(app.getAppPath(), '..', '..', 'native', 'build', 'cli', 'Release', exeName),
    resolve(app.getAppPath(), '..', '..', 'native', 'build', 'cli', exeName),
    resolve(process.resourcesPath, 'native', exeName)
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return candidates[0]
}

function clientConfigPath(id: AgentClientId): string {
  return resolveAgentConfigPath(id, pathEnv())
}

function agentConnectPrefsPath(): string {
  return join(app.getPath('userData'), 'agent-connect.json')
}

export function isClaudeAppDisconnected(): boolean {
  try {
    const p = agentConnectPrefsPath()
    if (!existsSync(p)) return false
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as { claudeAppOff?: boolean }
    return Boolean(parsed.claudeAppOff)
  } catch {
    return false
  }
}

export function setClaudeAppDisconnected(off: boolean): void {
  try {
    const p = agentConnectPrefsPath()
    const cur = existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>) : {}
    cur.claudeAppOff = Boolean(off)
    writeFileAtomic(p, JSON.stringify(cur, null, 2) + '\n')
  } catch {
    // ignore preference persistence errors
  }
}

export function locateDesktopExe(): string {
  if (app.isPackaged) return process.execPath
  const packagedName = process.platform === 'win32' ? 'DirectCut.exe' : 'DirectCut'
  const devDistCandidates = [
    resolve(app.getAppPath(), 'dist', 'win-unpacked', packagedName),
    resolve(app.getAppPath(), 'release', 'win-unpacked', packagedName)
  ]
  for (const cand of devDistCandidates) {
    if (existsSync(cand)) return cand
  }
  return process.execPath
}

function buildBridgeLaunchArgs(from: 'codex' | 'claude-app'): string[] {
  const desktopExe = locateDesktopExe()
  if (app.isPackaged || desktopExe !== process.execPath) {
    return ['--mcp', '--from', from, '--launch', desktopExe]
  }
  return ['--mcp', '--from', from]
}

export async function resolveCliExecutable(cmd: 'claude' | 'codex'): Promise<string | null> {
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which'
    const { stdout } = await execFileAsync(finder, [cmd], { timeout: 3000 })
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length === 0) return null
    if (process.platform === 'win32') {
      const preferred = lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ?? lines[0]
      return preferred || null
    }
    return lines[0] || null
  } catch {
    return null
  }
}

async function hasCommand(cmd: string): Promise<boolean> {
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which'
    await execFileAsync(finder, [cmd], { timeout: 3000 })
    return true
  } catch {
    return false
  }
}

function isCodexConnected(): boolean {
  const path = clientConfigPath('codex')
  if (!existsSync(path)) return false
  try {
    const txt = readFileSync(path, 'utf8')
    return /\[mcp_servers\.(?:directcut|openeditroom)\]/i.test(txt)
  } catch {
    return false
  }
}

export async function getAgentClientsStatus(): Promise<AgentClientStatus[]> {
  const [claudeCliInstalled, codexCliInstalled, cursorCliInstalled, windsurfCliInstalled] = await Promise.all([
    hasCommand('claude'),
    hasCommand('codex'),
    hasCommand('cursor'),
    hasCommand('windsurf')
  ])

  const claudeCodePath = clientConfigPath('claudeCode')
  const codexPath = clientConfigPath('codex')
  const claudeDeskPath = clientConfigPath('claudeDesktop')
  const cursorPath = clientConfigPath('cursor')
  const antigravityPath = clientConfigPath('antigravity')
  const windsurfPath = clientConfigPath('windsurf')

  return [
    {
      id: 'claudeCode',
      title: 'Claude Code',
      transport: 'http',
      installed: claudeCliInstalled || existsSync(claudeCodePath),
      connected: isJsonMcpServerRegistered(claudeCodePath),
      configPath: claudeCodePath,
      note: 'Streamable HTTP (http://127.0.0.1:47920/mcp)'
    },
    {
      id: 'codex',
      title: 'Codex CLI / App',
      transport: 'stdio',
      installed: codexCliInstalled || existsSync(dirname(codexPath)),
      connected: isCodexConnected(),
      configPath: codexPath,
      note: 'Stdio Bridge (directcut-cli --mcp --from codex)'
    },
    {
      id: 'claudeDesktop',
      title: 'Claude Desktop',
      transport: 'stdio',
      installed: existsSync(dirname(claudeDeskPath)),
      connected: !isClaudeAppDisconnected() && isJsonMcpServerRegistered(claudeDeskPath),
      configPath: claudeDeskPath,
      note: 'Stdio Bridge (directcut-cli --mcp --from claude-app)'
    },
    {
      id: 'cursor',
      title: 'Cursor',
      transport: 'http',
      installed: cursorCliInstalled || existsSync(dirname(cursorPath)),
      connected: isJsonMcpServerRegistered(cursorPath),
      configPath: cursorPath,
      note: 'Streamable HTTP (~/.cursor/mcp.json)'
    },
    {
      id: 'antigravity',
      title: 'Antigravity',
      transport: 'http',
      installed: existsSync(dirname(antigravityPath)),
      connected: isJsonMcpServerRegistered(antigravityPath),
      configPath: antigravityPath,
      note: 'Streamable HTTP (~/.gemini/antigravity/mcp_config.json)'
    },
    {
      id: 'windsurf',
      title: 'Windsurf',
      transport: 'http',
      installed: windsurfCliInstalled || existsSync(dirname(windsurfPath)),
      connected: isJsonMcpServerRegistered(windsurfPath),
      configPath: windsurfPath,
      note: 'Streamable HTTP (~/.codeium/windsurf/mcp_config.json)'
    }
  ]
}

function tomlEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export async function connectAgentClient(
  id: AgentClientId,
  endpoint: string
): Promise<{ ok: boolean; message: string }> {
  const cliPath = locateCliBinary()
  try {
    if (id === 'claudeCode') {
      const cfgPath = clientConfigPath('claudeCode')
      const hasCli = await hasCommand('claude')
      if (hasCli) {
        const bin = process.platform === 'win32' ? 'claude.cmd' : 'claude'
        try {
          await execFileAsync(bin, ['mcp', 'add', '--scope', 'user', '--transport', 'http', 'directcut', endpoint], {
            timeout: 10000
          })
          try {
            await execFileAsync(bin, ['mcp', 'remove', 'openeditroom', '-s', 'user'], { timeout: 6000 })
          } catch {
            // ignore if legacy entry is absent
          }
          try {
            if (existsSync(cfgPath)) {
              const legacyJson = JSON.parse(readFileSync(cfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> }
              if (legacyJson.mcpServers && 'openeditroom' in legacyJson.mcpServers) {
                delete legacyJson.mcpServers.openeditroom
                writeFileAtomic(cfgPath, JSON.stringify(legacyJson, null, 2) + '\n')
              }
            }
          } catch {
            // ignore optional cleanup failure
          }
          return { ok: true, message: 'Connected via `claude mcp add`.' }
        } catch {
          // Fall back to direct atomic ~/.claude.json merge
        }
      }
      upsertJsonMcpServerAtomic(cfgPath, { type: 'http', url: endpoint })
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'codex') {
      const cfgPath = clientConfigPath('codex')
      const bridgeArgs = buildBridgeLaunchArgs('codex')
      mkdirSync(dirname(cfgPath), { recursive: true })
      const backupPath = join(dirname(cfgPath), 'config.toml.before-directcut')
      if (existsSync(cfgPath) && !existsSync(backupPath)) {
        try {
          copyFileSync(cfgPath, backupPath)
        } catch {
          // ignore backup permission error
        }
      }
      const cur = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8') : ''
      const stripped = cur
        .replace(/\n?\[mcp_servers\.(?:directcut|openeditroom)\][\s\S]*?(?=\n\[|$)/gi, '')
        .trimEnd()
      const argsToml = bridgeArgs.map((a) => `"${tomlEscape(a)}"`).join(', ')
      const block = [
        '[mcp_servers.directcut]',
        `command = "${tomlEscape(cliPath)}"`,
        `args = [${argsToml}]`,
        'tool_timeout_sec = 300',
        'startup_timeout_sec = 30'
      ].join('\n')
      const next = (stripped ? stripped + '\n\n' : '') + block + '\n'
      writeFileAtomic(cfgPath, next)
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'claudeDesktop') {
      setClaudeAppDisconnected(false)
      const cfgPath = clientConfigPath('claudeDesktop')
      const bridgeArgs = buildBridgeLaunchArgs('claude-app')
      upsertJsonMcpServerAtomic(cfgPath, { command: cliPath, args: bridgeArgs })
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'cursor') {
      const cfgPath = clientConfigPath('cursor')
      upsertJsonMcpServerAtomic(cfgPath, { url: endpoint })
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'antigravity') {
      const cfgPath = clientConfigPath('antigravity')
      upsertJsonMcpServerAtomic(cfgPath, { serverUrl: endpoint, url: endpoint })
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'windsurf') {
      const cfgPath = clientConfigPath('windsurf')
      upsertJsonMcpServerAtomic(cfgPath, { serverUrl: endpoint, url: endpoint })
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    return { ok: false, message: 'Unknown client' }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}

export async function disconnectAgentClient(id: AgentClientId): Promise<{ ok: boolean; message: string }> {
  try {
    if (id === 'claudeCode') {
      let removedViaCli = false
      const claudeBin = await resolveCliExecutable('claude')
      if (claudeBin) {
        for (const srvName of ['directcut', 'openeditroom']) {
          try {
            if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(claudeBin)) {
              await execFileAsync('cmd.exe', ['/d', '/s', '/c', claudeBin, 'mcp', 'remove', '--scope', 'user', srvName], {
                timeout: 10000
              })
            } else {
              await execFileAsync(claudeBin, ['mcp', 'remove', '--scope', 'user', srvName], {
                timeout: 10000
              })
            }
            removedViaCli = true
          } catch {
            // Fall back to cleaning ~/.claude.json directly
          }
        }
      }
      try {
        removeJsonMcpServerAtomic(clientConfigPath('claudeCode'))
      } catch {
        // ignore json cleanup error if CLI already succeeded
      }
      return {
        ok: true,
        message: removedViaCli ? 'Disconnected via `claude mcp remove`.' : 'Disconnected Claude Code.'
      }
    }

    if (id === 'codex') {
      const cfgPath = clientConfigPath('codex')
      if (existsSync(cfgPath)) {
        const cur = readFileSync(cfgPath, 'utf8')
        const next =
          cur.replace(/\n?\[mcp_servers\.(?:directcut|openeditroom)\][\s\S]*?(?=\n\[|$)/gi, '').trimEnd() + '\n'
        writeFileAtomic(cfgPath, next)
      }
      return { ok: true, message: 'Disconnected Codex.' }
    }

    if (id === 'claudeDesktop') {
      setClaudeAppDisconnected(true)
      removeJsonMcpServerAtomic(clientConfigPath('claudeDesktop'))
      return { ok: true, message: 'Disconnected Claude Desktop.' }
    }

    if (id === 'cursor' || id === 'antigravity' || id === 'windsurf') {
      removeJsonMcpServerAtomic(clientConfigPath(id))
      return { ok: true, message: `Disconnected ${id}.` }
    }

    return { ok: false, message: 'Unknown client' }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}
