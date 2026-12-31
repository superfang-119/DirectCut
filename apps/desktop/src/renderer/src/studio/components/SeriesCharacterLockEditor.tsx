// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useState } from 'react'
import { PromptTextInput } from '../../components/PromptInput'
import { useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../i18nStudio'
import {
  approveReferenceSet,
  replaceCharacterMaster,
  upsertDerivedReference,
  type CharacterReferenceAsset,
  type CharacterReferenceState
} from '../characterConsistencyModel'

export interface SeriesCharacterLockData {
  id: string
  name: string
  basePrompt?: string
  masterImagePath?: string
  appearanceInvariants?: string[]
  turnaround?: {
    frontPath?: string
    threeQuarterPath?: string
    backPath?: string
    neutralExpressionInsetPath?: string
    background?: string
  }
  consistencyLock?: boolean
  referenceSetRevision?: number
  masterApproved?: boolean
  referenceAssets?: CharacterReferenceAsset[]
  wardrobes?: Array<{ id: string; label: string; filePath?: string; promptFragment?: string; isDefault?: boolean }>
  voiceProfile?: {
    engine?: string
    voiceId?: string
    speakerRefAudio?: string
    voiceDescription?: string
    medianF0Hz?: number
    sampleRate?: number
  }
}

type ViewKey = 'frontPath' | 'threeQuarterPath' | 'backPath' | 'neutralExpressionInsetPath'

const VIEW_TO_TOOL: Record<ViewKey, string> = {
  frontPath: 'front',
  threeQuarterPath: 'three_quarter',
  backPath: 'back',
  neutralExpressionInsetPath: 'neutral_expression'
}

const VIEW_LABEL: Record<ViewKey, StudioTranslationKey> = {
  frontPath: 'characterLockView_front',
  threeQuarterPath: 'characterLockView_three_quarter',
  backPath: 'characterLockView_back',
  neutralExpressionInsetPath: 'characterLockView_neutral_expression'
}

const emptyTurnaround = (): Record<ViewKey, string> => ({
  frontPath: '', threeQuarterPath: '', backPath: '', neutralExpressionInsetPath: ''
})

export const SeriesCharacterLockEditor: React.FC<{
  bibleId: string
  character: SeriesCharacterLockData
  lang?: UILanguage
  onChanged: () => Promise<void>
  onNotify: (message: string, isError?: boolean) => void
}> = ({ bibleId, character, lang, onChanged, onNotify }) => {
  const { t } = useStudioI18n(lang)
  const [invariants, setInvariants] = useState<string[]>(['', '', ''])
  const [turnaround, setTurnaround] = useState<Record<ViewKey, string>>(emptyTurnaround)
  const [referenceState, setReferenceState] = useState<CharacterReferenceState>({
    characterId: character.id, masterImagePath: '', masterApproved: false, referenceSetRevision: 0, referenceAssets: []
  })
  const [locked, setLocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  useEffect(() => {
    const source = character.appearanceInvariants || []
    const nextTurnaround = {
      frontPath: character.turnaround?.frontPath || '',
      threeQuarterPath: character.turnaround?.threeQuarterPath || '',
      backPath: character.turnaround?.backPath || '',
      neutralExpressionInsetPath: character.turnaround?.neutralExpressionInsetPath || ''
    }
    setInvariants([source[0] || '', source[1] || '', source[2] || ''])
    setTurnaround(nextTurnaround)
    const fallbackRefs: CharacterReferenceAsset[] = (Object.keys(VIEW_TO_TOOL) as ViewKey[])
      .filter((key) => nextTurnaround[key])
      .map((key) => ({
        role: key === 'neutralExpressionInsetPath' ? 'identity_face' : 'full_body',
        view: VIEW_TO_TOOL[key],
        path: nextTurnaround[key],
        wardrobeId: '', sha256: '', stale: false
      }))
    setReferenceState({
      characterId: character.id,
      masterImagePath: character.masterImagePath || '',
      masterApproved: Boolean(character.masterApproved),
      referenceSetRevision: character.referenceSetRevision || 0,
      referenceAssets: character.referenceAssets?.length ? character.referenceAssets : fallbackRefs
    })
    setLocked(Boolean(character.consistencyLock))
    setErrors([])
  }, [character.id, character.appearanceInvariants, character.turnaround, character.consistencyLock, character.masterImagePath, character.masterApproved, character.referenceSetRevision, character.referenceAssets])

  const save = async (
    nextTurnaround = turnaround,
    nextReferences = referenceState,
    nextLocked = locked
  ) => {
    setBusy(true)
    setErrors([])
    try {
      const characterPayload = {
        ...character,
        appearanceInvariants: invariants.map((value) => value.trim()),
        turnaround: { ...nextTurnaround, background: 'neutral_studio' },
        consistencyLock: nextLocked,
        masterImagePath: nextReferences.masterImagePath,
        masterApproved: nextReferences.masterApproved,
        referenceSetRevision: nextReferences.referenceSetRevision,
        referenceAssets: nextReferences.referenceAssets
      }
      const saved = await window.directStudio.callTool('manage_series_bible', {
        action: 'upsert_turnaround', bibleId, characterId: character.id, character: characterPayload
      })
      if (!saved.ok) {
        setErrors([saved.error || t('characterLockSaveFailed')])
        onNotify(saved.error || t('characterLockSaveFailed'), true)
        return false
      }
      const compiled = await window.directStudio.callTool<{ errors?: string[] }>('manage_series_bible', {
        action: 'compile_consistency_lock', bibleId, characterId: character.id
      })
      if (compiled.ok && compiled.data?.errors) setErrors(compiled.data.errors)
      setReferenceState(nextReferences)
      await onChanged()
      return true
    } finally {
      setBusy(false)
    }
  }

  const generate = async (view: ViewKey) => {
    setBusy(true)
    try {
      const generated = await window.directStudio.callTool<{ outputPath?: string }>('generate_asset_image', {
        kind: 'character', name: `${character.name}_${VIEW_TO_TOOL[view]}`,
        prompt: character.basePrompt || character.name,
        bibleId, characterId: character.id, turnaroundView: VIEW_TO_TOOL[view], consistencyLock: false
      })
      if (!generated.ok || !generated.data?.outputPath) {
        onNotify(generated.error || t('characterLockGenerateFailed'), true)
        return
      }
      const outputPath = generated.data.outputPath
      const nextTurnaround = { ...turnaround, [view]: outputPath }
      let nextReferences = referenceState
      if (view === 'frontPath' && !nextReferences.masterImagePath) {
        nextReferences = replaceCharacterMaster(nextReferences, outputPath)
      }
      nextReferences = upsertDerivedReference(nextReferences, {
        role: view === 'neutralExpressionInsetPath' ? 'identity_face' : 'full_body',
        view: VIEW_TO_TOOL[view], path: outputPath, wardrobeId: '', sha256: '', stale: false
      })
      setTurnaround(nextTurnaround)
      setReferenceState(nextReferences)
      if (await save(nextTurnaround, nextReferences)) onNotify(t('characterLockGenerated'))
    } finally {
      setBusy(false)
    }
  }

  const chooseMaster = async (view: ViewKey) => {
    const path = turnaround[view]
    if (!path) return
    let next = replaceCharacterMaster(referenceState, path)
    next = upsertDerivedReference(next, {
      role: view === 'neutralExpressionInsetPath' ? 'identity_face' : 'full_body',
      view: VIEW_TO_TOOL[view], path, wardrobeId: '', sha256: '', stale: false
    })
    setReferenceState(next)
    await save(turnaround, next)
  }

  const approve = async () => {
    const approval = approveReferenceSet(referenceState)
    if (!approval.ok) {
      setErrors(approval.errors)
      return
    }
    setReferenceState(approval.state)
    if (await save(turnaround, approval.state)) onNotify(t('characterLockApproved'))
  }

  const staleCount = referenceState.referenceAssets.filter((ref) => ref.stale).length

  return (
    <section style={{ border: '1px solid var(--stroke)', borderRadius: 8, padding: 10, display: 'grid', gap: 8 }} data-testid={`character-lock-${character.id}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <div style={{ fontWeight: 700 }}>{character.name}</div>
        <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }} data-testid={`character-reference-status-${character.id}`}>
          {t('characterLockRevision', { n: referenceState.referenceSetRevision })}
          {referenceState.masterApproved ? ` · ${t('characterLockApprovedStatus')}` : ` · ${t('characterLockDraftStatus')}`}
          {staleCount > 0 ? ` · ${t('characterLockStaleCount', { n: staleCount })}` : ''}
        </div>
      </div>
      {referenceState.masterImagePath && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <img
            src={window.directStudio.mediaUrl(referenceState.masterImagePath)}
            alt={t('characterLockMaster')}
            data-testid={`character-master-image-${character.id}`}
            style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--stroke)' }}
          />
          <div style={{ fontSize: 11, color: 'var(--text-dim)', wordBreak: 'break-all' }}>{referenceState.masterImagePath}</div>
        </div>
      )}
      {invariants.map((value, index) => (
        <PromptTextInput key={index} value={value} onChange={(next) => setInvariants((current) => current.map((item, i) => i === index ? next : item))} lang={lang} data-testid={`character-invariant-${character.id}-${index}`} placeholder={t('characterLockInvariantPlaceholder', { n: index + 1 })} />
      ))}
      {(Object.keys(VIEW_TO_TOOL) as ViewKey[]).map((view) => (
        <div key={view} style={{ display: 'grid', gridTemplateColumns: '110px minmax(100px, 1fr) auto auto', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 11 }}>{t(VIEW_LABEL[view])}</span>
          <input className="input" value={turnaround[view]} onChange={(event) => setTurnaround((current) => ({ ...current, [view]: event.target.value }))} data-testid={`character-view-path-${character.id}-${VIEW_TO_TOOL[view]}`} />
          <button type="button" className="btn btn-xs" disabled={busy || !turnaround[view]} data-testid={`btn-character-master-${character.id}-${VIEW_TO_TOOL[view]}`} onClick={() => void chooseMaster(view)}>{t('characterLockSetMaster')}</button>
          <button type="button" className="btn btn-xs" disabled={busy} data-testid={`btn-character-generate-${character.id}-${VIEW_TO_TOOL[view]}`} onClick={() => void generate(view)}>{t('characterLockGenerate')}</button>
        </div>
      ))}
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input type="checkbox" checked={locked} onChange={(event) => setLocked(event.target.checked)} data-testid={`character-lock-toggle-${character.id}`} />
        <span>{t('characterLockEnable')}</span>
      </label>
      {errors.length > 0 && <div role="alert" style={{ color: 'var(--red)', fontSize: 11 }}>{errors.join(' · ')}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" className="btn btn-xs dc-canvas-hub-btn" disabled={busy} data-testid={`btn-character-lock-save-${character.id}`} onClick={() => void save()}>{t('characterLockSave')}</button>
        <button type="button" className="btn btn-xs dc-canvas-hub-btn" disabled={busy} data-testid={`btn-character-approve-${character.id}`} onClick={() => void approve()}>{t('characterLockApprove')}</button>
      </div>
    </section>
  )
}
