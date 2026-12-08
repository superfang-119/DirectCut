/**
 * Cross-platform atomic config helpers for all 6 DirectCut MCP agent clients:
 *   1. Claude Code     (~/.claude.json)
 *   2. Codex CLI/App   (~/.codex/config.toml)
 *   3. Claude Desktop  (OS AppData/Application Support/config Claude/claude_desktop_config.json)
 *   4. Cursor          (~/.cursor/mcp.json)
 *   5. Antigravity     (~/.gemini/antigravity/mcp_config.json)
 *   6. Windsurf        (~/.codeium/windsurf/mcp_config.json)
 *
 * Pure Node stdlib only (no Electron import) so Node unit tests verify all 6 paths & atomic writes directly.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type AgentClientId =
  | 'claudeCode'
  | 'codex'
  | 'claudeDesktop'
  | 'cursor'
  | 'antigravity'
  | 'windsurf'

export const ALL_AGENT_CLIENT_IDS: readonly AgentClientId[] = [
  'claudeCode',
  'codex',
  'claudeDesktop',
  'cursor',
  'antigravity',
  'windsurf'
] as const

export interface AgentPathEnv {
  platform: NodeJS.Platform
  homeDir: string
  appData?: string
}

export function resolveAgentConfigPath(id: AgentClientId, env: AgentPathEnv): string {
  const { platform, homeDir, appData } = env
  switch (id) {
    case 'claudeCode':
      return join(homeDir, '.claude.json')
    case 'codex':
      return join(homeDir, '.codex', 'config.toml')
    case 'claudeDesktop': {
      if (platform === 'win32') {
        const base = appData || join(homeDir, 'AppData', 'Roaming')
        return join(base, 'Claude', 'claude_desktop_config.json')
      }
      if (platform === 'darwin') {
        return join(homeDir, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      }
      return join(homeDir, '.config', 'Claude', 'claude_desktop_config.json')
    }
    case 'cursor':
      return join(homeDir, '.cursor', 'mcp.json')
    case 'antigravity':
      return join(homeDir, '.gemini', 'antigravity', 'mcp_config.json')
    case 'windsurf':
      return join(homeDir, '.codeium', 'windsurf', 'mcp_config.json')
  }
}

/**
 * Atomic file write via same-directory `.tmp.<pid>.<ts>` + `renameSync` so a crash or concurrent
 * reader never observes half-written JSON/TOML configs.
 */
export function writeFileAtomic(targetPath: string, content: string): void {
  mkdirSync(dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`
  try {
    writeFileSync(tmpPath, content, 'utf8')
    renameSync(tmpPath, targetPath)
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath)
    } catch {
      // ignore cleanup error
    }
    throw err
  }
}

export function isJsonMcpServerRegistered(cfgPath: string): boolean {
  if (!existsSync(cfgPath)) return false
  try {
    const json = JSON.parse(readFileSync(cfgPath, 'utf8')) as { mcpServers?: Record<string, unknown> }
    return Boolean(json.mcpServers?.directcut || json.mcpServers?.openeditroom)
  } catch {
    return false
  }
}

export function upsertJsonMcpServerAtomic(
  cfgPath: string,
  serverEntry: Record<string, unknown>
): void {
  let data: Record<string, unknown> = {}
  if (existsSync(cfgPath)) {
    const raw = readFileSync(cfgPath, 'utf8').trim()
    if (raw) {
      data = JSON.parse(raw) as Record<string, unknown>
    }
  }
  const servers =
    data.mcpServers && typeof data.mcpServers === 'object'
      ? { ...(data.mcpServers as Record<string, unknown>) }
      : {}
  delete servers.openeditroom
  servers.directcut = serverEntry
  data.mcpServers = servers
  writeFileAtomic(cfgPath, JSON.stringify(data, null, 2) + '\n')
}

export function removeJsonMcpServerAtomic(cfgPath: string): boolean {
  if (!existsSync(cfgPath)) return false
  const raw = readFileSync(cfgPath, 'utf8').trim()
  if (!raw) return false
  const data = JSON.parse(raw) as { mcpServers?: Record<string, unknown> }
  if (!data.mcpServers || (!('directcut' in data.mcpServers) && !('openeditroom' in data.mcpServers))) {
    return false
  }
  delete data.mcpServers.directcut
  delete data.mcpServers.openeditroom
  writeFileAtomic(cfgPath, JSON.stringify(data, null, 2) + '\n')
  return true
}
