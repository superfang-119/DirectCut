// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * Local generation-history store backed by built-in Node SQLite (node:sqlite DatabaseSync)
 * with an atomic JSON fallback and automatic one-time migration from legacy JSON history.
 * Removing or clearing records never deletes generated media files on disk.
 * Zero Electron top-level imports so pure Node unit tests can exercise it directly.
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  sanitizeImageHistoryEntry,
  upsertImageHistoryEntry,
  MAX_IMAGE_HISTORY_ITEMS,
  type ImageHistoryEntry
} from '../shared/imageHistoryModel'

export type ImageHistoryStorageBackend = 'sqlite' | 'json'

export function resolveImageHistoryPath(overridePath?: string, forceJson = false): string {
  if (overridePath && overridePath.trim()) return overridePath.trim()
  const envOverride = (process.env.DIRECTCUT_IMAGE_HISTORY_PATH || '').trim()
  if (envOverride) return envOverride
  const isolated =
    (process.env.DIRECTCUT_YUE2_CONFIG_PATH || '').trim().toLowerCase() === 'none' ||
    (process.env.DIRECTCUT_TELA_CONFIG_PATH || '').trim().toLowerCase() === 'none'
  const filename = forceJson ? 'image-generation-history.json' : 'image-generation-history.db'
  if (isolated) return join(tmpdir(), `directcut-image-history-${process.pid}.${forceJson ? 'json' : 'db'}`)
  const localAppData = (process.env.LOCALAPPDATA || '').trim()
  if (localAppData) return join(localAppData, 'DirectCut', filename)
  return join(homedir(), '.directcut', filename)
}

interface SqliteCountRow {
  c: number
}

export class ImageHistoryStore {
  private readonly filePath: string
  private readonly maxItems: number
  private readonly backend: ImageHistoryStorageBackend
  private db: DatabaseSync | null = null

  constructor(overridePath?: string, maxItems = MAX_IMAGE_HISTORY_ITEMS, options?: { forceJson?: boolean }) {
    const forceJson = Boolean(options?.forceJson)
    this.filePath = resolveImageHistoryPath(overridePath, forceJson)
    this.maxItems = maxItems
    let backend: ImageHistoryStorageBackend = forceJson ? 'json' : 'sqlite'
    if (!forceJson) {
      try {
        mkdirSync(dirname(this.filePath), { recursive: true })
        const db = new DatabaseSync(this.filePath)
        db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
        db.exec(
          'CREATE TABLE IF NOT EXISTS image_history (' +
            'id TEXT PRIMARY KEY, ' +
            'created_at INTEGER NOT NULL, ' +
            'task TEXT NOT NULL, ' +
            'model TEXT NOT NULL, ' +
            'favorite INTEGER NOT NULL DEFAULT 0, ' +
            'wall_sec REAL NOT NULL DEFAULT 0, ' +
            'payload TEXT NOT NULL' +
            ')'
        )
        db.exec('CREATE INDEX IF NOT EXISTS idx_image_history_created ON image_history(created_at DESC)')
        this.db = db
        this.migrateLegacyJsonIfNeeded()
      } catch {
        try {
          this.db?.close()
        } catch {
          // ignore close error during fallback
        }
        this.db = null
        backend = 'json'
        this.filePath = this.filePath.replace(/\.db$/i, '') + '.json'
      }
    }
    this.backend = backend
  }

  getBackend(): ImageHistoryStorageBackend {
    return this.backend
  }

  getFilePath(): string {
    return this.filePath
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close()
      } catch {
        // already closed
      }
      this.db = null
    }
  }

  private migrateLegacyJsonIfNeeded(): void {
    if (!this.db) return
    const legacyPath = this.filePath.replace(/\.db$/i, '') + '.json'
    if (legacyPath === this.filePath || !existsSync(legacyPath)) return
    const countRow = this.db.prepare('SELECT COUNT(*) AS c FROM image_history').get() as unknown as SqliteCountRow
    if (Number(countRow.c) > 0) return
    try {
      const parsed = JSON.parse(readFileSync(legacyPath, 'utf-8')) as { items?: unknown[] } | unknown[]
      const rawItems = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : []
      const items = rawItems.map(sanitizeImageHistoryEntry).filter((x): x is ImageHistoryEntry => Boolean(x))
      if (items.length > 0) {
        this.db.exec('BEGIN')
        try {
          const stmt = this.db.prepare(
            'INSERT OR REPLACE INTO image_history (id, created_at, task, model, favorite, wall_sec, payload) VALUES (?, ?, ?, ?, ?, ?, ?)'
          )
          for (const item of items) {
            stmt.run(item.id, item.createdAt, item.task, item.model, item.favorite ? 1 : 0, item.wallSec, JSON.stringify(item))
          }
          this.db.exec('COMMIT')
        } catch (err) {
          this.db.exec('ROLLBACK')
          throw err
        }
      }
      renameSync(legacyPath, `${legacyPath}.migrated`)
    } catch {
      // Keep legacy file intact on migration failure; history reads from SQLite anyway.
    }
  }

  private readJson(): ImageHistoryEntry[] {
    if (!existsSync(this.filePath)) return []
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8')) as { items?: unknown[] } | unknown[]
      const rawItems = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : []
      const clean: ImageHistoryEntry[] = []
      for (const raw of rawItems) {
        const item = sanitizeImageHistoryEntry(raw)
        if (item) clean.push(item)
      }
      return clean.sort((a, b) => b.createdAt - a.createdAt)
    } catch {
      return []
    }
  }

  private writeJson(items: ImageHistoryEntry[]): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 2), 'utf-8')
    renameSync(tmp, this.filePath)
  }

  list(): ImageHistoryEntry[] {
    if (this.backend === 'json' || !this.db) return this.readJson()
    const rows = this.db.prepare('SELECT payload FROM image_history ORDER BY created_at DESC').all() as unknown as Array<{ payload: string }>
    const out: ImageHistoryEntry[] = []
    for (const row of rows) {
      try {
        const item = sanitizeImageHistoryEntry(JSON.parse(row.payload))
        if (item) out.push(item)
      } catch {
        // Skip malformed payload rows.
      }
    }
    return out
  }

  private pruneSqlite(): void {
    if (!this.db) return
    const total = Number((this.db.prepare('SELECT COUNT(*) AS c FROM image_history').get() as unknown as SqliteCountRow).c)
    if (total <= this.maxItems) return
    const favCount = Number((this.db.prepare('SELECT COUNT(*) AS c FROM image_history WHERE favorite = 1').get() as unknown as SqliteCountRow).c)
    const keepNonFav = Math.max(0, this.maxItems - favCount)
    const nonFavTotal = Number(
      (this.db.prepare('SELECT COUNT(*) AS c FROM image_history WHERE favorite = 0').get() as unknown as SqliteCountRow).c
    )
    if (nonFavTotal > keepNonFav) {
      this.db.prepare(
        'DELETE FROM image_history WHERE favorite = 0 AND id IN (SELECT id FROM image_history WHERE favorite = 0 ORDER BY created_at DESC LIMIT -1 OFFSET ?)'
      ).run(keepNonFav)
    }
  }

  add(entry: ImageHistoryEntry): ImageHistoryEntry[] {
    const clean = sanitizeImageHistoryEntry(entry)
    if (!clean) return this.list()
    if (this.backend === 'json' || !this.db) {
      const next = upsertImageHistoryEntry(this.list(), clean, this.maxItems)
      this.writeJson(next)
      return next
    }
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare('INSERT OR REPLACE INTO image_history (id, created_at, task, model, favorite, wall_sec, payload) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(clean.id, clean.createdAt, clean.task, clean.model, clean.favorite ? 1 : 0, clean.wallSec, JSON.stringify(clean))
      this.pruneSqlite()
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
    return this.list()
  }

  remove(id: string): ImageHistoryEntry[] {
    if (this.backend === 'json' || !this.db) {
      const next = this.list().filter((item) => item.id !== id)
      this.writeJson(next)
      return next
    }
    this.db.prepare('DELETE FROM image_history WHERE id = ?').run(id)
    return this.list()
  }

  setFavorite(id: string, favorite: boolean): ImageHistoryEntry[] {
    if (this.backend === 'json' || !this.db) {
      const next = this.list().map((item) => (item.id === id ? { ...item, favorite: Boolean(favorite) } : item))
      this.writeJson(next)
      return next
    }
    const row = this.db.prepare('SELECT payload FROM image_history WHERE id = ?').get(id) as unknown as { payload?: string } | undefined
    if (row?.payload) {
      try {
        const parsed = { ...(JSON.parse(row.payload) as ImageHistoryEntry), favorite: Boolean(favorite) }
        this.db.prepare('UPDATE image_history SET favorite = ?, payload = ? WHERE id = ?').run(favorite ? 1 : 0, JSON.stringify(parsed), id)
      } catch {
        this.db.prepare('UPDATE image_history SET favorite = ? WHERE id = ?').run(favorite ? 1 : 0, id)
      }
    }
    return this.list()
  }

  clear(): void {
    if (this.backend === 'json' || !this.db) {
      this.writeJson([])
      return
    }
    this.db.exec('DELETE FROM image_history')
  }
}

let sharedImageHistoryStore: ImageHistoryStore | null = null

export function getImageHistoryStore(overridePath?: string): ImageHistoryStore {
  if (overridePath) return new ImageHistoryStore(overridePath)
  if (!sharedImageHistoryStore) sharedImageHistoryStore = new ImageHistoryStore()
  return sharedImageHistoryStore
}

export function closeSharedImageHistoryStore(): void {
  if (sharedImageHistoryStore) {
    sharedImageHistoryStore.close()
    sharedImageHistoryStore = null
  }
}
