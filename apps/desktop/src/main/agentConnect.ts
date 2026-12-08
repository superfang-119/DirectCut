import { app } from 'electron'
import { execFile } from 'child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join, resolve } from 'path'
import { promisify } from 'util'
import { getBrandEnv } from '../shared/brand'

const execFileAsync = promisify(execFile)

export type AgentClientId = 'claudeCode' | 'codex' | 'claudeDesktop'

export interface AgentClientStatus {
  id: AgentClientId
  title: string
  transport: 'http' | 'stdio'
  installed: boolean
  connected: boolean
  configPath: string
  note: string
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

function codexConfigPath(): string {
  return join(homedir(), '.codex', 'config.toml')
}

function claudeDesktopConfigPath(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    return join(appData, 'Claude', 'claude_desktop_config.json')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
  }
  return join(homedir(), '.config', 'Claude', 'claude_desktop_config.json')
}

function claudeCodeConfigPath(): string {
  return join(homedir(), '.claude.json')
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
    mkdirSync(dirname(p), { recursive: true })
    const cur = existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>) : {}
    cur.claudeAppOff = Boolean(off)
    writeFileSync(p, JSON.stringify(cur, null, 2) + '\n', 'utf8')
  } catch {
    // ignore preference persistence errors
  }
}

export function locateDesktopExe(): string {
  if (app.isPackaged) return process.execPath
  // In development mode, prefer an existing packaged executable if present, otherwise return Electron binary.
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
  // Unpackaged Electron dev mode: avoid launching bare Electron shell without app entry.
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
      const preferred =
        lines.find((l) => /\.(exe|cmd|bat)$/i.test(l)) ??
        lines[0]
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
  const path = codexConfigPath()
  if (!existsSync(path)) return false
  try {
    const txt = readFileSync(path, 'utf8')
    return /\[mcp_servers\.(?:directcut|openeditroom)\]/i.test(txt)
  } catch {
    return false
  }
}

function isClaudeDesktopConnected(): boolean {
  if (isClaudeAppDisconnected()) return false
  const path = claudeDesktopConfigPath()
  if (!existsSync(path)) return false
  try {
    const json = JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, unknown> }
    return Boolean(json.mcpServers?.directcut || json.mcpServers?.openeditroom)
  } catch {
    return false
  }
}

function isClaudeCodeConnected(): boolean {
  const path = claudeCodeConfigPath()
  if (!existsSync(path)) return false
  try {
    const json = JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, unknown> }
    return Boolean(json.mcpServers?.directcut || json.mcpServers?.openeditroom)
  } catch {
    return false
  }
}

export async function getAgentClientsStatus(): Promise<AgentClientStatus[]> {
  const claudeCliInstalled = await hasCommand('claude')
  const codexDirExists = existsSync(dirname(codexConfigPath())) || (await hasCommand('codex'))
  const claudeDeskDirExists = existsSync(dirname(claudeDesktopConfigPath()))

  return [
    {
      id: 'claudeCode',
      title: 'Claude Code',
      transport: 'http',
      installed: claudeCliInstalled || existsSync(claudeCodeConfigPath()),
      connected: isClaudeCodeConnected(),
      configPath: claudeCodeConfigPath(),
      note: 'Streamable HTTP (http://127.0.0.1:47920/mcp)'
    },
    {
      id: 'codex',
      title: 'Codex CLI / App',
      transport: 'stdio',
      installed: codexDirExists,
      connected: isCodexConnected(),
      configPath: codexConfigPath(),
      note: 'Stdio Bridge (directcut-cli --mcp --from codex)'
    },
    {
      id: 'claudeDesktop',
      title: 'Claude Desktop',
      transport: 'stdio',
      installed: claudeDeskDirExists,
      connected: isClaudeDesktopConnected(),
      configPath: claudeDesktopConfigPath(),
      note: 'Stdio Bridge (directcut-cli --mcp --from claude-app)'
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
      const hasCli = await hasCommand('claude')
      if (hasCli) {
        const bin = process.platform === 'win32' ? 'claude.cmd' : 'claude'
        try {
          await execFileAsync(bin, ['mcp', 'add', '--scope', 'user', '--transport', 'http', 'directcut', endpoint], {
            timeout: 10000
          })
          // Best-effort cleanup of legacy `openeditroom` entry so upgrades never leave duplicate registrations
          try {
            await execFileAsync(bin, ['mcp', 'remove', 'openeditroom', '-s', 'user'], { timeout: 6000 })
          } catch {
            // ignore if legacy entry is absent
          }
          try {
            const cfgPath = claudeCodeConfigPath()
            if (existsSync(cfgPath)) {
              const legacyJson = JSON.parse(readFileSync(cfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> }
              if (legacyJson.mcpServers && 'openeditroom' in legacyJson.mcpServers) {
                delete legacyJson.mcpServers.openeditroom
                writeFileSync(cfgPath, JSON.stringify(legacyJson, null, 2) + '\n', 'utf8')
              }
            }
          } catch {
            // ignore optional cleanup failure
          }
          return { ok: true, message: 'Connected via `claude mcp add`.' }
        } catch {
          // Fall back to direct ~/.claude.json merge
        }
      }
      const cfgPath = claudeCodeConfigPath()
      const data = existsSync(cfgPath) ? (JSON.parse(readFileSync(cfgPath, 'utf8')) as Record<string, unknown>) : {}
      const servers = ((data.mcpServers as Record<string, unknown>) || {})
      delete servers.openeditroom
      servers.directcut = { type: 'http', url: endpoint }
      data.mcpServers = servers
      writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'codex') {
      const cfgPath = codexConfigPath()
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
      writeFileSync(cfgPath, next, 'utf8')
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'claudeDesktop') {
      setClaudeAppDisconnected(false)
      const cfgPath = claudeDesktopConfigPath()
      const bridgeArgs = buildBridgeLaunchArgs('claude-app')
      mkdirSync(dirname(cfgPath), { recursive: true })
      const data = existsSync(cfgPath) ? (JSON.parse(readFileSync(cfgPath, 'utf8')) as Record<string, unknown>) : {}
      const servers = ((data.mcpServers as Record<string, unknown>) || {})
      delete servers.openeditroom
      servers.directcut = {
        command: cliPath,
        args: bridgeArgs
      }
      data.mcpServers = servers
      writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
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
      const cfgPath = claudeCodeConfigPath()
      if (existsSync(cfgPath)) {
        try {
          const data = JSON.parse(readFileSync(cfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> }
          if (data.mcpServers && ('directcut' in data.mcpServers || 'openeditroom' in data.mcpServers)) {
            delete data.mcpServers.directcut
            delete data.mcpServers.openeditroom
            writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
          }
        } catch {
          // ignore json cleanup error if CLI already succeeded
        }
      }
      return {
        ok: true,
        message: removedViaCli ? 'Disconnected via `claude mcp remove`.' : 'Disconnected Claude Code.'
      }
    }

    if (id === 'codex') {
      const cfgPath = codexConfigPath()
      if (existsSync(cfgPath)) {
        const cur = readFileSync(cfgPath, 'utf8')
        const next =
          cur.replace(/\n?\[mcp_servers\.(?:directcut|openeditroom)\][\s\S]*?(?=\n\[|$)/gi, '').trimEnd() + '\n'
        writeFileSync(cfgPath, next, 'utf8')
      }
      return { ok: true, message: 'Disconnected Codex.' }
    }

    if (id === 'claudeDesktop') {
      setClaudeAppDisconnected(true)
      const cfgPath = claudeDesktopConfigPath()
      if (existsSync(cfgPath)) {
        const data = JSON.parse(readFileSync(cfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> }
        if (data.mcpServers) {
          delete data.mcpServers.directcut
          delete data.mcpServers.openeditroom
          writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
        }
      }
      return { ok: true, message: 'Disconnected Claude Desktop.' }
    }

    return { ok: false, message: 'Unknown client' }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  }
}
