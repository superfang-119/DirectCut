// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * Pure cross-process helpers shared between Main MCP desktop bridge, Renderer, and Node unit tests.
 * Zero Electron / DOM imports so Node 22 `--experimental-strip-types` can test every branch directly.
 */

export type MagicEngineMode = 'local' | 'cli' | 'api'
export type MagicEffortLevel = 'low' | 'medium' | 'high'
export type PreviewBackendLabel = 'webgl2-pbo' | 'webgl2' | '2d'

export function mapProviderToMagicEngine(provider?: string): MagicEngineMode {
  if (provider === 'claude-cli' || provider === 'codex-cli') return 'cli'
  if (provider === 'ollama' || provider === 'lmstudio' || provider === 'openai' || provider === 'anthropic') {
    return 'api'
  }
  return 'local'
}

export function mapMagicEngineToProvider(engine: MagicEngineMode, currentProvider?: string): string {
  if (engine === 'local') return 'fastpath'
  if (engine === 'cli') {
    return currentProvider === 'codex-cli' ? 'codex-cli' : 'claude-cli'
  }
  if (currentProvider === 'lmstudio' || currentProvider === 'openai' || currentProvider === 'anthropic') {
    return currentProvider
  }
  return 'ollama'
}

export function normalizeMagicEffort(raw: unknown): MagicEffortLevel {
  return raw === 'low' || raw === 'high' ? raw : 'medium'
}

export function normalizePreviewBackendLabel(raw: unknown): PreviewBackendLabel {
  if (raw === 'webgl2-pbo' || raw === 'webgl2' || raw === '2d') return raw
  return '2d'
}

/**
 * Merges headless C++ export jobs with Electron DesktopExportQueue jobs, deduplicating by `jobId`/`job_id`
 * with live desktop queue records taking precedence.
 */
export function mergeExportQueueSnapshots(
  nativeJobs: Array<Record<string, unknown>>,
  desktopJobs: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>()
  const order: string[] = []

  const pushJob = (raw: Record<string, unknown>, overwrite: boolean): void => {
    const id = String(raw.jobId ?? raw.job_id ?? '').trim()
    if (!id) return
    if (!byId.has(id)) {
      order.push(id)
      byId.set(id, { ...raw, job_id: id, jobId: id })
    } else if (overwrite) {
      byId.set(id, { ...byId.get(id)!, ...raw, job_id: id, jobId: id })
    }
  }

  for (const nj of nativeJobs) {
    if (nj && typeof nj === 'object') pushJob(nj, false)
  }
  for (const dj of desktopJobs) {
    if (dj && typeof dj === 'object') pushJob(dj, true)
  }
  return order.map((id) => byId.get(id)!)
}

export const SHORTCUT_ALIAS_TO_DESKTOP: Readonly<Record<string, string>> = {
  'playback.toggle': 'playPause',
  'playback.stop': 'playPause',
  'playback.back': 'shuttleRev',
  'playback.forward': 'shuttleFwd',
  'playback.stepBack': 'prevFrame',
  'playback.stepForward': 'nextFrame',
  'edit.split': 'split',
  'edit.delete': 'deleteClips',
  'edit.rippleDelete': 'rippleDeleteClips',
  'edit.trimHead': 'rippleTrimHead',
  'edit.trimTail': 'rippleTrimTail',
  'edit.undo': 'undo',
  'edit.redo': 'redo',
  'edit.copy': 'copyClips',
  'edit.cut': 'cutClips',
  'edit.paste': 'pasteClips',
  'edit.duplicate': 'duplicateClips',
  'edit.copyAttrs': 'copyAttrs',
  'edit.pasteAttrs': 'pasteAttrs',
  'edit.copyGrade': 'copyGrade',
  'edit.pasteGrade': 'pasteGrade',
  'tool.select': 'toolSelect',
  'tool.blade': 'toolBlade',
  'tool.slip': 'toolSlip',
  'view.zoomIn': 'zoomIn',
  'view.zoomOut': 'zoomOut',
  'view.zoomFit': 'zoomFit',
  'view.fullscreen': 'toggleFullscreen',
  'view.snap': 'toggleSnap',
  'view.sticky': 'toggleSticky',
  'view.skim': 'toggleSkim',
  'view.marker': 'addMarker',
  'view.inPoint': 'markIn',
  'view.outPoint': 'markOut',
  'file.newTab': 'newTab',
  'file.closeTab': 'closeTab',
  'file.open': 'openProject',
  'file.save': 'saveProject',
  'file.saveAs': 'saveProjectAs',
  'file.import': 'importMedia',
  'file.export': 'openExport',
  'ai.magic': 'toggleMagicBar'
}

export function resolveShortcutActionId(rawId: string, validIds: ReadonlySet<string>): string | null {
  const trimmed = rawId.trim()
  if (!trimmed) return null
  if (validIds.has(trimmed)) return trimmed
  const mapped = SHORTCUT_ALIAS_TO_DESKTOP[trimmed]
  if (mapped && validIds.has(mapped)) return mapped
  const lower = trimmed.toLowerCase()
  for (const [alias, target] of Object.entries(SHORTCUT_ALIAS_TO_DESKTOP)) {
    if (alias.toLowerCase() === lower && validIds.has(target)) return target
  }
  return null
}

export function buildMcpAboutPayload(
  version: string,
  engine: Record<string, unknown> | null,
  toolCount = 154
): Record<string, unknown> {
  return {
    ok: true,
    action: 'about',
    app_name: 'DirectCut',
    name: 'DirectCut',
    version,
    mcp_tools: toolCount,
    license: 'GPL-3.0-or-later OR Commercial (App & Core) / GNU LGPL v3.0 (Dynamically-linked FFmpeg 9.1)',
    commercial_license: 'COMMERCIAL_LICENSE.md',
    third_party_notices: 'THIRD_PARTY_NOTICES.md',
    ffmpeg_lgpl_dynamic: true,
    ffmpeg_compliance: 'Dynamically linked GNU LGPL v3.0 shared FFmpeg libraries (no GPL/libx264/libx265 bundled).',
    repository: 'https://github.com/superfang-119/DirectCut',
    engine: engine ?? { addonLoaded: false, version }
  }
}

/**
 * Deterministic 32-bit djb2 hex fingerprint for fast project-state stale detection (e.g. ProposalCard).
 */
export function computeProjectContentHash(input: string): string {
  let h = 5381
  for (let i = 0; i < input.length; i++) {
    h = (((h << 5) + h) ^ input.charCodeAt(i)) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export type ProjectReadFailureReason = 'missing' | 'unreadable' | 'unsupported'

/**
 * Distinguishes missing files from unreadable/corrupt files so auto-save never overwrites a damaged project.
 */
export function classifyProjectLoadError(err: unknown): ProjectReadFailureReason {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : ''
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'missing'
  return 'unreadable'
}
