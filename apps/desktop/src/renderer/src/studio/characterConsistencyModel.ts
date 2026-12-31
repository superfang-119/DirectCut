// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export interface CharacterReferenceAsset {
  role: string
  view: string
  path: string
  wardrobeId: string
  sha256: string
  stale: boolean
}

export interface CharacterReferenceState {
  characterId: string
  masterImagePath: string
  masterApproved: boolean
  referenceSetRevision: number
  referenceAssets: CharacterReferenceAsset[]
}

export interface ReferenceSetValidation {
  ok: boolean
  errors: string[]
}

export interface ReferenceSetApproval extends ReferenceSetValidation {
  state: CharacterReferenceState
}

const REQUIRED_VIEWS = ['front', 'three_quarter', 'back', 'neutral_expression'] as const

export function validateReferenceSet(state: CharacterReferenceState): ReferenceSetValidation {
  const errors: string[] = []
  if (!state.masterImagePath.trim()) errors.push('missing_master')
  for (const view of REQUIRED_VIEWS) {
    if (!state.referenceAssets.some((ref) => ref.view === view && ref.path.trim())) {
      errors.push(`missing_reference_view:${view}`)
    }
  }
  if (state.referenceAssets.some((ref) => ref.stale) && !errors.some((error) => error.startsWith('missing_reference_view:'))) {
    errors.push('stale_reference_set')
  }
  return { ok: errors.length === 0, errors }
}

export function approveReferenceSet(state: CharacterReferenceState): ReferenceSetApproval {
  const validation = validateReferenceSet(state)
  if (!validation.ok) return { ...validation, state }
  return {
    ...validation,
    state: {
      ...state,
      masterApproved: true,
      referenceSetRevision: Math.max(1, state.referenceSetRevision)
    }
  }
}

export function replaceCharacterMaster(state: CharacterReferenceState, masterImagePath: string): CharacterReferenceState {
  const nextPath = masterImagePath.trim()
  if (nextPath === state.masterImagePath.trim()) return { ...state, referenceAssets: state.referenceAssets.map((ref) => ({ ...ref })) }
  return {
    ...state,
    masterImagePath: nextPath,
    masterApproved: false,
    referenceSetRevision: state.referenceSetRevision + 1,
    referenceAssets: state.referenceAssets.map((ref) => ({ ...ref, stale: true }))
  }
}

export function upsertDerivedReference(state: CharacterReferenceState, reference: CharacterReferenceAsset): CharacterReferenceState {
  const next = { ...reference, stale: false }
  const index = state.referenceAssets.findIndex((ref) =>
    ref.role === next.role && ref.view === next.view && ref.wardrobeId === next.wardrobeId
  )
  const referenceAssets = [...state.referenceAssets]
  if (index >= 0) referenceAssets[index] = next
  else referenceAssets.push(next)
  return { ...state, referenceAssets }
}
