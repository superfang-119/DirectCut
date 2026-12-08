/**
 * DirectCut v1.9.0 Shared Project Version Snapshot Store (pure Node stdlib, zero Electron imports).
 *
 * Byte-compatible layout with native C++ `manage_versions` (#77):
 *   <ai_cache_root>/Versions/<projectKey>/
 *     ├── index.json   {"version":1,"projectKey":"...","entries":[...]}
 *     └── <id>.room    {"version":1,"project":{...}}
 *
 * Invariants:
 *   - Manual snapshots (`kind: 'manual'`) are NEVER evicted.
 *   - Auto milestones (`kind: 'auto'`) roll cleanly at `MAX_AUTO_VERSIONS = 30`.
 *   - SHA-256 content deduplication prevents duplicate snapshots when state has not changed.
 *   - Restoring a version automatically saves a pre-restore safety backup first.
 *   - Every write uses atomic `.tmp` + `renameSync`.
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'

const SAFE_VERSION_FILENAME_RE = /^[A-Za-z0-9._-]{1,128}\.room$/

export function isSafeVersionFilename(name: string): boolean {
  if (!name || typeof name !== 'string') return false
  if (name.includes('..') || name.includes('/') || name.includes('\\') || name.includes(':') || name.includes('\0')) {
    return false
  }
  return SAFE_VERSION_FILENAME_RE.test(name)
}

export function resolveSafeVersionFilePath(projectDir: string, fileName: string): string | null {
  if (!isSafeVersionFilename(fileName)) return null
  const baseDir = resolve(projectDir)
  const target = resolve(baseDir, fileName)
  const prefix = baseDir.endsWith(sep) ? baseDir : baseDir + sep
  if (!target.startsWith(prefix)) return null
  return target
}

function writeFileAtomic(targetPath: string, content: string): void {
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

export const MAX_AUTO_VERSIONS = 30

export type VersionSnapshotKind = 'manual' | 'auto'

export interface VersionSnapshotMeta {
  id: string
  name: string
  kind: VersionSnapshotKind
  createdAt: string
  sha256: string
  bytes: number
  clipCount: number
  duration: number
  file: string
}

interface VersionIndexFile {
  version: number
  projectKey: string
  entries: VersionSnapshotMeta[]
}

export interface SaveVersionResult {
  ok: boolean
  project_key: string
  deduplicated: boolean
  snapshot: VersionSnapshotMeta
  total_count: number
}

export interface RestoreVersionResult {
  ok: boolean
  project_key: string
  restored?: VersionSnapshotMeta
  backup_snapshot?: VersionSnapshotMeta
  room_json?: string
  error?: string
}

export interface DeleteVersionResult {
  ok: boolean
  project_key: string
  deleted_id?: string
  remaining_count: number
  error?: string
}

function fnv1a64Hex(str: string): string {
  const bytes = Buffer.from(str, 'utf8')
  let hash = 0xcbf29ce484222325n
  const prime = 0x100000001b3n
  const mask = 0xffffffffffffffffn
  for (let i = 0; i < bytes.length; i++) {
    hash = ((hash ^ BigInt(bytes[i])) * prime) & mask
  }
  return hash.toString(16).padStart(16, '0')
}

/**
 * Computes a deterministic filesystem-safe project key from explicit key, filePath, or title.
 */
export function computeProjectVersionKey(projectKeyOrPath?: string, fallbackTitle = 'Untitled'): string {
  const raw = (projectKeyOrPath || '').trim()
  if (raw && /^[A-Za-z0-9._-]{3,64}$/.test(raw) && !raw.includes('..')) {
    return raw
  }
  const basis = raw || fallbackTitle || 'Untitled'
  const norm = basis.replace(/\\/g, '/').toLowerCase()
  const baseSlug =
    (norm.split('/').pop() || 'project')
      .replace(/\.(?:room|dcut|cutplay)$/i, '')
      .replace(/[^a-z0-9_-]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24) || 'project'
  return `${baseSlug}_${fnv1a64Hex(norm)}`
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

function summarizeRoomMetrics(roomJson: string): { clipCount: number; duration: number } {
  try {
    const parsed = JSON.parse(roomJson) as {
      project?: { clips?: Array<{ start?: number; duration?: number }> }
      clips?: Array<{ start?: number; duration?: number }>
    }
    const clips = Array.isArray(parsed.project?.clips)
      ? parsed.project!.clips
      : Array.isArray(parsed.clips)
        ? parsed.clips
        : []
    let maxEnd = 0
    for (const c of clips) {
      const end = (Number(c?.start) || 0) + (Number(c?.duration) || 0)
      if (end > maxEnd) maxEnd = end
    }
    return { clipCount: clips.length, duration: Number(maxEnd.toFixed(2)) }
  } catch {
    return { clipCount: 0, duration: 0 }
  }
}

function normalizeEntry(raw: Record<string, unknown>): VersionSnapshotMeta | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  const sha256 = typeof raw.sha256 === 'string' ? raw.sha256.trim() : ''
  if (!id || !sha256) return null
  const createdAt =
    typeof raw.createdAt === 'string' && raw.createdAt
      ? raw.createdAt
      : typeof raw.created_at === 'string' && raw.created_at
        ? raw.created_at
        : new Date().toISOString()
  const rawFile = typeof raw.file === 'string' && raw.file.trim() ? raw.file.trim() : `${id}.room`
  if (!isSafeVersionFilename(rawFile)) return null
  const file = rawFile
  const clipCount = Number(raw.clipCount ?? raw.clip_count ?? 0)
  const duration = Number(raw.duration ?? raw.duration_sec ?? 0)
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : id,
    kind: raw.kind === 'manual' ? 'manual' : 'auto',
    createdAt,
    sha256,
    bytes: Number(raw.bytes) || 0,
    clipCount: Number.isFinite(clipCount) ? clipCount : 0,
    duration: Number.isFinite(duration) ? duration : 0,
    file
  }
}

export class FileVersionStore {
  private readonly versionsRoot: string
  private readonly maxAuto: number

  constructor(aiCacheRoot: string, maxAuto = MAX_AUTO_VERSIONS) {
    this.versionsRoot = join(aiCacheRoot, 'Versions')
    this.maxAuto = Math.max(1, maxAuto)
  }

  getProjectDir(projectKey: string): string {
    const safeKey = computeProjectVersionKey(projectKey)
    return join(this.versionsRoot, safeKey)
  }

  private readIndex(projectKey: string): { safeKey: string; dir: string; indexPath: string; index: VersionIndexFile } {
    const safeKey = computeProjectVersionKey(projectKey)
    const dir = join(this.versionsRoot, safeKey)
    const indexPath = join(dir, 'index.json')
    let entries: VersionSnapshotMeta[] = []
    if (existsSync(indexPath)) {
      try {
        const raw = JSON.parse(readFileSync(indexPath, 'utf8')) as {
          entries?: unknown[]
          snapshots?: unknown[]
        }
        const list = Array.isArray(raw.entries)
          ? raw.entries
          : Array.isArray(raw.snapshots)
            ? raw.snapshots
            : []
        entries = list
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .map(normalizeEntry)
          .filter((e): e is VersionSnapshotMeta => Boolean(e))
      } catch {
        entries = []
      }
    }
    entries.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    return {
      safeKey,
      dir,
      indexPath,
      index: { version: 1, projectKey: safeKey, entries }
    }
  }

  private writeIndex(indexPath: string, index: VersionIndexFile): void {
    writeFileAtomic(indexPath, JSON.stringify(index, null, 2) + '\n')
  }

  list(projectKey: string): { ok: true; project_key: string; versions: VersionSnapshotMeta[]; count: number } {
    const { safeKey, dir, index } = this.readIndex(projectKey)
    const existing = index.entries.filter((s) => {
      const p = resolveSafeVersionFilePath(dir, s.file)
      return Boolean(p && existsSync(p))
    })
    return {
      ok: true,
      project_key: safeKey,
      versions: existing,
      count: existing.length
    }
  }

  save(opts: {
    projectKey: string
    roomJson: string
    name?: string
    kind?: VersionSnapshotKind
    nowMs?: number
  }): SaveVersionResult {
    const { safeKey, dir, indexPath, index } = this.readIndex(opts.projectKey)
    mkdirSync(dir, { recursive: true })
    const kind: VersionSnapshotKind = opts.kind === 'manual' ? 'manual' : 'auto'
    const digest = sha256Hex(opts.roomJson)

    // Deduplicate against existing snapshot with identical SHA-256
    const latest = index.entries[0]
    const latestPath = latest ? resolveSafeVersionFilePath(dir, latest.file) : null
    if (latest && latest.sha256 === digest && latestPath && existsSync(latestPath)) {
      const requestedName = (opts.name || '').trim()
      if (kind === 'auto' || (!requestedName && latest.kind === 'manual') || requestedName === latest.name) {
        return {
          ok: true,
          project_key: safeKey,
          deduplicated: true,
          snapshot: latest,
          total_count: index.entries.length
        }
      }
    }

    const nowMs = typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now()
    const iso = new Date(nowMs).toISOString()
    const id = `ver_${nowMs}_${randomUUID().slice(0, 8)}`
    const file = `${id}.room`
    const defaultName =
      kind === 'manual' ? `Snapshot ${iso.slice(11, 19)}` : `Auto Milestone ${iso.slice(11, 19)}`
    const metrics = summarizeRoomMetrics(opts.roomJson)

    const meta: VersionSnapshotMeta = {
      id,
      name: (opts.name || '').trim() || defaultName,
      kind,
      createdAt: iso,
      sha256: digest,
      bytes: Buffer.byteLength(opts.roomJson, 'utf8'),
      clipCount: metrics.clipCount,
      duration: metrics.duration,
      file
    }

    writeFileAtomic(join(dir, file), opts.roomJson)
    index.entries.unshift(meta)

    // Evict oldest AUTO milestones beyond maxAuto; MANUAL snapshots are NEVER evicted
    const autoList = index.entries.filter((s) => s.kind === 'auto')
    if (autoList.length > this.maxAuto) {
      const toEvict = new Set(autoList.slice(this.maxAuto).map((s) => s.id))
      index.entries = index.entries.filter((s) => {
        if (!toEvict.has(s.id)) return true
        try {
          const p = resolveSafeVersionFilePath(dir, s.file)
          if (p && existsSync(p)) unlinkSync(p)
        } catch {
          // ignore unlink error
        }
        return false
      })
    }

    this.writeIndex(indexPath, index)
    return {
      ok: true,
      project_key: safeKey,
      deduplicated: false,
      snapshot: meta,
      total_count: index.entries.length
    }
  }

  restore(opts: {
    projectKey: string
    versionId: string
    currentRoomJson?: string
  }): RestoreVersionResult {
    const { safeKey, dir, index } = this.readIndex(opts.projectKey)
    const target = index.entries.find((s) => s.id === opts.versionId)
    if (!target) {
      return { ok: false, project_key: safeKey, error: `Version not found: ${opts.versionId}` }
    }
    const targetPath = resolveSafeVersionFilePath(dir, target.file)
    if (!targetPath || !existsSync(targetPath)) {
      return { ok: false, project_key: safeKey, error: `Snapshot file missing: ${target.id}` }
    }
    const roomJson = readFileSync(targetPath, 'utf8')

    // Always save a pre-restore safety auto-backup first
    let backupSnapshot: VersionSnapshotMeta | undefined
    if (opts.currentRoomJson && opts.currentRoomJson.trim().length > 0) {
      const backup = this.save({
        projectKey: safeKey,
        roomJson: opts.currentRoomJson,
        name: `Pre-restore backup (${target.name})`,
        kind: 'auto'
      })
      backupSnapshot = backup.snapshot
    }

    return {
      ok: true,
      project_key: safeKey,
      restored: target,
      backup_snapshot: backupSnapshot,
      room_json: roomJson
    }
  }

  delete(projectKey: string, versionId: string): DeleteVersionResult {
    const { safeKey, dir, indexPath, index } = this.readIndex(projectKey)
    const target = index.entries.find((s) => s.id === versionId)
    if (!target) {
      return {
        ok: false,
        project_key: safeKey,
        remaining_count: index.entries.length,
        error: `Version not found: ${versionId}`
      }
    }
    index.entries = index.entries.filter((s) => s.id !== versionId)
    try {
      const p = resolveSafeVersionFilePath(dir, target.file)
      if (p && existsSync(p)) unlinkSync(p)
    } catch {
      // ignore unlink error
    }
    this.writeIndex(indexPath, index)
    return {
      ok: true,
      project_key: safeKey,
      deleted_id: versionId,
      remaining_count: index.entries.length
    }
  }
}
