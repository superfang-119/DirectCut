// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectSaveCoordinator, saveTextFileAtomic } from '../projectFileSave.ts'

describe('Project file atomic saves and revision ordering', () => {
  it('preserves the original project when temporary writing fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-save-atomic-'))
    const target = join(dir, 'demo.dcut')
    try {
      writeFileSync(target, 'original-project')
      await assert.rejects(
        saveTextFileAtomic(target, 'new-project', {
          writeFile: async () => { throw new Error('ENOSPC: simulated disk full') }
        }),
        /ENOSPC/
      )
      assert.equal(readFileSync(target, 'utf8'), 'original-project')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves the original project when atomic replacement fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-save-rename-'))
    const target = join(dir, 'demo.dcut')
    try {
      writeFileSync(target, 'original-project')
      await assert.rejects(
        saveTextFileAtomic(target, 'new-project', {
          rename: async () => { throw new Error('EPERM: simulated replace failure') }
        }),
        /EPERM/
      )
      assert.equal(readFileSync(target, 'utf8'), 'original-project')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('serializes same-path writes and rejects an older revision', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dc-save-order-'))
    const target = join(dir, 'demo.dcut')
    const saves = new ProjectSaveCoordinator()
    try {
      const [first, second, stale] = await Promise.all([
        saves.save(target, 'revision-1', 1),
        saves.save(target, 'revision-2', 2),
        saves.save(target, 'stale-revision-1', 1)
      ])
      assert.equal(first.skippedStale, undefined)
      assert.equal(second.skippedStale, undefined)
      assert.equal(stale.skippedStale, true)
      assert.equal(readFileSync(target, 'utf8'), 'revision-2')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
