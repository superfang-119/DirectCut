// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import { resolve } from 'node:path'
import { shouldAcceptSaveRevision } from '../shared/saveVersionModel.ts'

export interface AtomicTextFileOptions {
  writeFile?: typeof fsp.writeFile
  rename?: typeof fsp.rename
  unlink?: typeof fsp.unlink
}

export interface ProjectSaveResult {
  ok: true
  savedAt: number
  skippedStale?: boolean
}

export async function saveTextFileAtomic(filePath: string, content: string, options: AtomicTextFileOptions = {}): Promise<void> {
  const writeFile = options.writeFile ?? fsp.writeFile
  const rename = options.rename ?? fsp.rename
  const unlink = options.unlink ?? fsp.unlink
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`
  try {
    await writeFile(tmpPath, content, 'utf8')
    await rename(tmpPath, filePath)
  } catch (error) {
    try {
      await unlink(tmpPath)
    } catch {
      // Preserve the original save error.
    }
    throw error
  }
}

function saveKey(filePath: string): string {
  const absolute = resolve(filePath)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

export class ProjectSaveCoordinator {
  private readonly queues = new Map<string, Promise<void>>()
  private readonly latestRevisions = new Map<string, number>()
  private readonly latestSavedAt = new Map<string, number>()

  async save(filePath: string, content: string, revision?: number): Promise<ProjectSaveResult> {
    const key = saveKey(filePath)
    const latestRevision = this.latestRevisions.get(key)
    if (!shouldAcceptSaveRevision(revision, latestRevision)) {
      return { ok: true, savedAt: this.latestSavedAt.get(key) ?? Date.now(), skippedStale: true }
    }
    if (revision !== undefined) this.latestRevisions.set(key, revision)

    const previous = this.queues.get(key) ?? Promise.resolve()
    const operation = previous.catch(() => {}).then(async () => {
      if (!shouldAcceptSaveRevision(revision, this.latestRevisions.get(key))) return
      await saveTextFileAtomic(filePath, content)
    })
    const tracked = operation.then(() => undefined, () => undefined)
    this.queues.set(key, tracked)
    try {
      await operation
      const savedAt = Date.now()
      this.latestSavedAt.set(key, savedAt)
      return { ok: true, savedAt }
    } finally {
      if (this.queues.get(key) === tracked) this.queues.delete(key)
    }
  }
}
