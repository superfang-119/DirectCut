// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { shouldAcceptSaveRevision, shouldClearDirtyAfterSave } from '../../../../shared/saveVersionModel.ts'

describe('Manual-save version guards', () => {
  it('clears dirty only when no edit happened while save was pending', () => {
    assert.equal(shouldClearDirtyAfterSave(12, 12), true)
    assert.equal(shouldClearDirtyAfterSave(12, 13), false)
  })

  it('rejects an older save revision after a newer save was registered', () => {
    assert.equal(shouldAcceptSaveRevision(3, 2), true)
    assert.equal(shouldAcceptSaveRevision(3, 3), true)
    assert.equal(shouldAcceptSaveRevision(2, 3), false)
    assert.equal(shouldAcceptSaveRevision(undefined, 3), true)
  })
})
