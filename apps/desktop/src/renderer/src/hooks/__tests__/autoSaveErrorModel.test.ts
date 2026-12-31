// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const { shouldNotifyAutoSaveError, settleAutoSaveOperation } = await import('../autoSaveErrorModel.ts')

const failure = { filePath: 'C:/project/demo.dcut', message: '磁盘只读', notifiedAt: 1000 }

describe('Auto-save and recovery error notification', () => {
  it('notifies a new failure immediately', () => {
    assert.equal(shouldNotifyAutoSaveError(null, failure, 1000), true)
  })

  it('deduplicates the same file and error for 15 seconds', () => {
    assert.equal(shouldNotifyAutoSaveError(failure, failure, 2000), false)
    assert.equal(shouldNotifyAutoSaveError(failure, failure, 15999), false)
    assert.equal(shouldNotifyAutoSaveError(failure, failure, 16000), true)
  })

  it('reports changed errors and different files without waiting', () => {
    assert.equal(shouldNotifyAutoSaveError(failure, { ...failure, message: '空间不足' }, 2000), true)
    assert.equal(shouldNotifyAutoSaveError(failure, { ...failure, filePath: 'D:/other.dcut' }, 2000), true)
  })

  it('rejects invalid timestamps instead of suppressing a failure forever', () => {
    assert.equal(shouldNotifyAutoSaveError(failure, failure, Number.NaN), true)
  })

  it('deduplicates atomic temporary filenames while retaining different error codes', () => {
    const previous = { ...failure, message: "EPERM: rename 'C:/project/demo.dcut.41.100.tmp' -> 'C:/project/demo.dcut'" }
    const next = { ...failure, message: "EPERM: rename 'C:/project/demo.dcut.42.200.tmp' -> 'C:/project/demo.dcut'" }
    assert.equal(shouldNotifyAutoSaveError(previous, next, 2000), false)
    assert.equal(shouldNotifyAutoSaveError(previous, { ...next, message: next.message.replace('EPERM', 'ENOSPC') }, 2000), true)
  })

  it('deduplicates UUID-based atomic temporary filenames', () => {
    const previous = { ...failure, message: "EPERM: rename 'C:/project/demo.dcut.41.100.01234567-aaaa-bbbb-cccc-ddddeeeeffff.tmp' -> 'C:/project/demo.dcut'" }
    const next = { ...failure, message: "EPERM: rename 'C:/project/demo.dcut.41.100.99999999-aaaa-bbbb-cccc-ddddeeeeffff.tmp' -> 'C:/project/demo.dcut'" }
    assert.equal(shouldNotifyAutoSaveError(previous, next, 2000), false)
  })

  it('routes failed results and rejected save promises to the same error handler', async () => {
    const failures: unknown[] = []
    const savedAt: Array<number | undefined> = []
    await settleAutoSaveOperation(Promise.resolve({ ok: false, error: '磁盘只读' }), (value) => savedAt.push(value), (error) => failures.push(error))
    await settleAutoSaveOperation(Promise.reject(new Error('Disk detached')), (value) => savedAt.push(value), (error) => failures.push(error))
    await settleAutoSaveOperation(Promise.resolve({ ok: true, savedAt: 42 }), (value) => savedAt.push(value), (error) => failures.push(error))
    assert.equal(failures[0], '磁盘只读')
    assert.equal((failures[1] as Error).message, 'Disk detached')
    assert.deepEqual(savedAt, [42])
  })
})
