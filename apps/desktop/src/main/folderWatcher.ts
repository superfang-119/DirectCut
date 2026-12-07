import { existsSync, readdirSync, realpathSync, statSync, watch, type FSWatcher } from 'fs'
import { extname, join, resolve } from 'path'

export const WATCHED_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.m4v',
  '.avi',
  '.ts',
  '.mts',
  '.m2ts',
  '.wav',
  '.mp3',
  '.aac',
  '.flac',
  '.m4a',
  '.ogg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.bmp'
])

export function isSupportedMediaFilePath(filePath: string): boolean {
  if (!filePath || typeof filePath !== 'string') return false
  return WATCHED_MEDIA_EXTENSIONS.has(extname(filePath).toLowerCase())
}

export interface WatchedFolderDescriptor {
  id: string
  name: string
  diskPath: string
}

export interface DiskFolderScanResult {
  folderId: string
  name: string
  diskPath: string
  exists: boolean
  files: string[]
}

export interface DiskFolderChangedEvent {
  folderId: string
  name: string
  diskPath: string
  exists: boolean
  files: string[]
  timestamp: number
}

const MAX_SCAN_DEPTH = 8
const MAX_SCAN_FILES = 5000
const DEBOUNCE_MS = 400

function normalizeDiskDir(raw: string): string {
  const trimmed = (raw || '').trim()
  if (!trimmed) return ''
  try {
    return resolve(trimmed)
  } catch {
    return ''
  }
}

export function scanMediaFilesInDiskDir(rawDir: string): { exists: boolean; files: string[] } {
  const root = normalizeDiskDir(rawDir)
  if (!root || !existsSync(root)) return { exists: false, files: [] }
  try {
    if (!statSync(root).isDirectory()) return { exists: false, files: [] }
  } catch {
    return { exists: false, files: [] }
  }

  const out: string[] = []
  const visitedDirs = new Set<string>()

  const walk = (dir: string, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH || out.length >= MAX_SCAN_FILES) return
    let canonical = dir
    try {
      canonical = realpathSync(dir)
    } catch {
      // keep lexical path if realpath fails
    }
    const key = process.platform === 'win32' ? canonical.toLowerCase() : canonical
    if (visitedDirs.has(key)) return
    visitedDirs.add(key)

    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    entries.sort((a, b) => a.localeCompare(b))
    for (const name of entries) {
      if (out.length >= MAX_SCAN_FILES) break
      if (!name || name.startsWith('.') || name === 'node_modules' || name === '__pycache__') continue
      const full = join(dir, name)
      try {
        const st = statSync(full)
        if (st.isDirectory()) {
          walk(full, depth + 1)
        } else if (st.isFile() && st.size > 0 && isSupportedMediaFilePath(full)) {
          out.push(full.replace(/\\/g, '/'))
        }
      } catch {
        // skip unreadable entries
      }
    }
  }

  walk(root, 0)
  return { exists: true, files: out }
}

interface ActiveWatchSlot {
  id: string
  name: string
  diskPath: string
  watcher: FSWatcher | null
  debounceTimer: NodeJS.Timeout | null
}

/**
 * Bidirectional disk-folder watcher for `MediaFolder.diskPath`.
 * Debounces OS fs.watch bursts (400ms), filters strictly for media extensions,
 * and guarantees 100% FSWatcher teardown on project switch, folder removal, and app exit.
 */
export class DesktopFolderWatcher {
  private slots = new Map<string, ActiveWatchSlot>()
  private onChanged: (ev: DiskFolderChangedEvent) => void

  constructor(onChanged: (ev: DiskFolderChangedEvent) => void) {
    this.onChanged = onChanged
  }

  private closeSlot(slot: ActiveWatchSlot): void {
    if (slot.debounceTimer) {
      clearTimeout(slot.debounceTimer)
      slot.debounceTimer = null
    }
    if (slot.watcher) {
      try {
        slot.watcher.close()
      } catch {
        // ignore close error
      }
      slot.watcher = null
    }
  }

  private scheduleEmit(folderId: string): void {
    const slot = this.slots.get(folderId)
    if (!slot) return
    if (slot.debounceTimer) clearTimeout(slot.debounceTimer)
    slot.debounceTimer = setTimeout(() => {
      slot.debounceTimer = null
      const live = this.slots.get(folderId)
      if (!live) return
      const scan = scanMediaFilesInDiskDir(live.diskPath)
      this.onChanged({
        folderId: live.id,
        name: live.name,
        diskPath: live.diskPath,
        exists: scan.exists,
        files: scan.files,
        timestamp: Date.now()
      })
    }, DEBOUNCE_MS)
  }

  watchFolders(entries: WatchedFolderDescriptor[]): { watched: number; activeIds: string[] } {
    const desired = new Map<string, WatchedFolderDescriptor>()
    for (const raw of entries) {
      if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue
      const normDir = normalizeDiskDir(raw.diskPath)
      if (!normDir) continue
      desired.set(raw.id, {
        id: raw.id,
        name: raw.name || normDir,
        diskPath: normDir
      })
    }

    // Teardown removed or retargeted watchers
    for (const [id, slot] of Array.from(this.slots.entries())) {
      const next = desired.get(id)
      const samePath =
        next &&
        (process.platform === 'win32'
          ? slot.diskPath.toLowerCase() === next.diskPath.toLowerCase()
          : slot.diskPath === next.diskPath)
      if (!samePath) {
        this.closeSlot(slot)
        this.slots.delete(id)
      } else if (next) {
        slot.name = next.name
      }
    }

    // Mount new watchers
    for (const [id, desc] of desired.entries()) {
      if (this.slots.has(id)) continue
      if (!existsSync(desc.diskPath)) continue
      try {
        if (!statSync(desc.diskPath).isDirectory()) continue
      } catch {
        continue
      }

      const slot: ActiveWatchSlot = {
        id: desc.id,
        name: desc.name,
        diskPath: desc.diskPath,
        watcher: null,
        debounceTimer: null
      }

      try {
        const recursive = process.platform === 'win32' || process.platform === 'darwin'
        const w = watch(desc.diskPath, { recursive }, () => {
          this.scheduleEmit(desc.id)
        })
        w.on('error', () => {
          // Directory deleted or moved on disk — close broken handle immediately before emitting final scan
          try {
            w.close()
          } catch {
            // ignore close error
          }
          if (slot.watcher === w) slot.watcher = null
          this.scheduleEmit(desc.id)
        })
        slot.watcher = w
        this.slots.set(id, slot)
      } catch {
        // Fallback: try non-recursive watch if recursive failed
        try {
          const w = watch(desc.diskPath, () => {
            this.scheduleEmit(desc.id)
          })
          w.on('error', () => {
            try {
              w.close()
            } catch {
              // ignore close error
            }
            if (slot.watcher === w) slot.watcher = null
            this.scheduleEmit(desc.id)
          })
          slot.watcher = w
          this.slots.set(id, slot)
        } catch {
          this.closeSlot(slot)
        }
      }
    }

    return {
      watched: this.slots.size,
      activeIds: Array.from(this.slots.keys())
    }
  }

  getWatchedFolders(): Array<{ id: string; name: string; diskPath: string; active: boolean }> {
    return Array.from(this.slots.values()).map((s) => ({
      id: s.id,
      name: s.name,
      diskPath: s.diskPath.replace(/\\/g, '/'),
      active: s.watcher !== null
    }))
  }

  addWatchedFolder(entry: WatchedFolderDescriptor): { watched: number; activeIds: string[] } {
    const merged: WatchedFolderDescriptor[] = []
    for (const s of this.slots.values()) {
      if (s.id !== entry.id) {
        merged.push({ id: s.id, name: s.name, diskPath: s.diskPath })
      }
    }
    merged.push(entry)
    return this.watchFolders(merged)
  }

  unwatchFolder(folderId: string): boolean {
    const slot = this.slots.get(folderId)
    if (!slot) return false
    this.closeSlot(slot)
    this.slots.delete(folderId)
    return true
  }

  unwatchAll(): void {
    for (const slot of this.slots.values()) {
      this.closeSlot(slot)
    }
    this.slots.clear()
  }

  syncDiskFolders(entries: WatchedFolderDescriptor[]): DiskFolderScanResult[] {
    const out: DiskFolderScanResult[] = []
    for (const raw of entries) {
      if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue
      const normDir = normalizeDiskDir(raw.diskPath)
      if (!normDir) continue
      const scan = scanMediaFilesInDiskDir(normDir)
      out.push({
        folderId: raw.id,
        name: raw.name || normDir,
        diskPath: normDir,
        exists: scan.exists,
        files: scan.files
      })
    }
    return out
  }
}
