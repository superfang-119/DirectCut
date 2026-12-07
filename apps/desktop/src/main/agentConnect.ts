import { app } from 'electron'
import { execFile } from 'child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { dirname, join, resolve } from 'path'
import { promisify } from 'util'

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
  const exeName = process.platform === 'win32' ? 'openeditroom-cli.exe' : 'openeditroom-cli'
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

export function locateDesktopExe(): string {
  if (app.isPackaged) return process.execPath
  return process.execPath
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
    return /\[mcp_servers\.openeditroom\]/i.test(txt)
  } catch {
    return false
  }
}

function isClaudeDesktopConnected(): boolean {
  const path = claudeDesktopConfigPath()
  if (!existsSync(path)) return false
  try {
    const json = JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, unknown> }
    return Boolean(json.mcpServers?.openeditroom)
  } catch {
    return false
  }
}

function isClaudeCodeConnected(): boolean {
  const path = claudeCodeConfigPath()
  if (!existsSync(path)) return false
  try {
    const json = JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, unknown> }
    return Boolean(json.mcpServers?.openeditroom)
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
      note: 'Stdio Bridge (openeditroom-cli --mcp --from codex)'
    },
    {
      id: 'claudeDesktop',
      title: 'Claude Desktop',
      transport: 'stdio',
      installed: claudeDeskDirExists,
      connected: isClaudeDesktopConnected(),
      configPath: claudeDesktopConfigPath(),
      note: 'Stdio Bridge (openeditroom-cli --mcp --from claude-app)'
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
          await execFileAsync(bin, ['mcp', 'add', '--scope', 'user', '--transport', 'http', 'openeditroom', endpoint], {
            timeout: 10000
          })
          return { ok: true, message: 'Connected via `claude mcp add`.' }
        } catch {
          // Fall back to direct ~/.claude.json merge
        }
      }
      const cfgPath = claudeCodeConfigPath()
      const data = existsSync(cfgPath) ? (JSON.parse(readFileSync(cfgPath, 'utf8')) as Record<string, unknown>) : {}
      const servers = ((data.mcpServers as Record<string, unknown>) || {})
      servers.openeditroom = { type: 'http', url: endpoint }
      data.mcpServers = servers
      writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'codex') {
      const cfgPath = codexConfigPath()
      const desktopExe = locateDesktopExe()
      mkdirSync(dirname(cfgPath), { recursive: true })
      const backupPath = join(dirname(cfgPath), 'config.toml.before-editroom')
      if (existsSync(cfgPath) && !existsSync(backupPath)) {
        try {
          copyFileSync(cfgPath, backupPath)
        } catch {
          // ignore backup permission error
        }
      }
      const cur = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8') : ''
      const stripped = cur.replace(/\n?\[mcp_servers\.openeditroom\][\s\S]*?(?=\n\[|$)/gi, '').trimEnd()
      const block = [
        '[mcp_servers.openeditroom]',
        `command = "${tomlEscape(cliPath)}"`,
        `args = ["--mcp", "--from", "codex", "--launch", "${tomlEscape(desktopExe)}"]`,
        'tool_timeout_sec = 300',
        'startup_timeout_sec = 30'
      ].join('\n')
      const next = (stripped ? stripped + '\n\n' : '') + block + '\n'
      writeFileSync(cfgPath, next, 'utf8')
      return { ok: true, message: `Updated ${cfgPath}` }
    }

    if (id === 'claudeDesktop') {
      const cfgPath = claudeDesktopConfigPath()
      const desktopExe = locateDesktopExe()
      mkdirSync(dirname(cfgPath), { recursive: true })
      const data = existsSync(cfgPath) ? (JSON.parse(readFileSync(cfgPath, 'utf8')) as Record<string, unknown>) : {}
      const servers = ((data.mcpServers as Record<string, unknown>) || {})
      servers.openeditroom = {
        command: cliPath,
        args: ['--mcp', '--from', 'claude-app', '--launch', desktopExe]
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
      const cfgPath = claudeCodeConfigPath()
      if (existsSync(cfgPath)) {
        const data = JSON.parse(readFileSync(cfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> }
        if (data.mcpServers) {
          delete data.mcpServers.openeditroom
          writeFileSync(cfgPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
        }
      }
      return { ok: true, message: 'Disconnected Claude Code.' }
    }

    if (id === 'codex') {
      const cfgPath = codexConfigPath()
      if (existsSync(cfgPath)) {
        const cur = readFileSync(cfgPath, 'utf8')
        const next = cur.replace(/\n?\[mcp_servers\.openeditroom\][\s\S]*?(?=\n\[|$)/gi, '').trimEnd() + '\n'
        writeFileSync(cfgPath, next, 'utf8')
      }
      return { ok: true, message: 'Disconnected Codex.' }
    }

    if (id === 'claudeDesktop') {
      const cfgPath = claudeDesktopConfigPath()
      if (existsSync(cfgPath)) {
        const data = JSON.parse(readFileSync(cfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> }
        if (data.mcpServers) {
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
