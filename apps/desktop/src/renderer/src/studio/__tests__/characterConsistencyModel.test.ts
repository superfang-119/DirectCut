// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  approveReferenceSet,
  replaceCharacterMaster,
  upsertDerivedReference,
  validateReferenceSet,
  type CharacterReferenceState
} from '../characterConsistencyModel.ts'

const refs = [
  { role: 'full_body', view: 'front', path: 'front.png', wardrobeId: 'default', sha256: 'a', stale: false },
  { role: 'full_body', view: 'three_quarter', path: 'three.png', wardrobeId: 'default', sha256: 'b', stale: false },
  { role: 'full_body', view: 'back', path: 'back.png', wardrobeId: 'default', sha256: 'c', stale: false },
  { role: 'identity_face', view: 'neutral_expression', path: 'face.png', wardrobeId: 'default', sha256: 'd', stale: false }
]

const base: CharacterReferenceState = {
  characterId: 'chr-lin',
  masterImagePath: 'master.png',
  masterApproved: false,
  referenceSetRevision: 0,
  referenceAssets: refs
}

describe('character consistency reference set', () => {
  it('requires a master and four current views before approval', () => {
    assert.equal(validateReferenceSet({ ...base, masterImagePath: '' }).ok, false)
    assert.equal(approveReferenceSet(base).ok, true)
    assert.deepEqual(validateReferenceSet({ ...base, referenceAssets: refs.slice(0, 3) }).errors, ['missing_reference_view:neutral_expression'])
    assert.deepEqual(validateReferenceSet({ ...base, referenceAssets: refs.map((ref) => ({ ...ref, stale: true })) }).errors, ['stale_reference_set'])
  })

  it('keeps character identity when derived views and wardrobe references change', () => {
    const approved = approveReferenceSet(base)
    assert.equal(approved.ok, true)
    const withDerived = upsertDerivedReference(approved.state, { ...refs[0], path: 'front-v2.png' })
    assert.equal(withDerived.characterId, 'chr-lin')
    assert.equal(withDerived.referenceSetRevision, 1)
    const withWardrobe = upsertDerivedReference(withDerived, { ...refs[0], wardrobeId: 'summer', path: 'summer.png' })
    assert.equal(withWardrobe.referenceSetRevision, 1)
    assert.equal(withWardrobe.referenceAssets.filter((ref) => ref.wardrobeId === 'summer').length, 1)
  })

  it('invalidates derived views and increments revision when the master changes', () => {
    const approved = approveReferenceSet(base)
    const replaced = replaceCharacterMaster(approved.state, 'master-v2.png')
    assert.equal(replaced.referenceSetRevision, 2)
    assert.equal(replaced.masterApproved, false)
    assert.equal(replaced.masterImagePath, 'master-v2.png')
    assert.equal(replaced.referenceAssets.every((ref) => ref.stale), true)
    assert.equal(validateReferenceSet(replaced).ok, false)
  })

  it('does not increment revision when the same master is reapplied', () => {
    const approved = approveReferenceSet(base)
    const replaced = replaceCharacterMaster(approved.state, 'master.png')
    assert.equal(replaced.referenceSetRevision, 1)
    assert.equal(replaced.masterApproved, true)
    assert.equal(replaced.referenceAssets.some((ref) => ref.stale), false)
  })
})
