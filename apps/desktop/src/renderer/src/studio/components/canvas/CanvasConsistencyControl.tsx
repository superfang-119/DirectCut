// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { StudioIcon } from '../../../components/Icons'
import { useStudioI18n } from '../../../i18nStudio'
import type { StudioAsset, StudioShot } from '../../studioTypes'

interface PresetItem {
  id: string
  labelZh: string
  labelEn: string
  prompt: string
}

interface LockState {
  locked: boolean
  characterIds: string[]
  stylePreset: string
  palettePreset: string
  stylePrompt: string
  voiceBindings: Record<string, string>
  characterPrompts: Record<string, string>
}

const EMPTY_LOCK: LockState = {
  locked: false,
  characterIds: [],
  stylePreset: 'cinematic_realism',
  palettePreset: 'teal_orange',
  stylePrompt: '',
  voiceBindings: {},
  characterPrompts: {}
}

function parseLockPayload(r: unknown): LockState | null {
  const data = (r as { data?: Record<string, unknown> } | null)?.data
  const raw = (data?.lock || (data && 'locked' in data ? data : null)) as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object') return null
  return {
    locked: Boolean(raw.locked),
    characterIds: Array.isArray(raw.characterIds) ? raw.characterIds.filter((x): x is string => typeof x === 'string') : [],
    stylePreset: typeof raw.stylePreset === 'string' ? raw.stylePreset : '',
    palettePreset: typeof raw.palettePreset === 'string' ? raw.palettePreset : '',
    stylePrompt: typeof raw.stylePrompt === 'string' ? raw.stylePrompt : '',
    voiceBindings: (raw.voiceBindings && typeof raw.voiceBindings === 'object' ? raw.voiceBindings : {}) as Record<string, string>,
    characterPrompts: (raw.characterPrompts && typeof raw.characterPrompts === 'object' ? raw.characterPrompts : {}) as Record<string, string>
  }
}

interface ResolvedBinding {
  characterId: string
  assetId: string
  wardrobeId?: string
  referenceSetRevision?: number
  refmodPath?: string
  refs?: Array<{ assetId: string; role?: string }>
}

interface ConsistencyPreview {
  resolvedBindings?: ResolvedBinding[]
  referenceBudget?: { ok?: boolean; code?: string; requested?: number; limit?: number }
  legacyFallback?: boolean
}

interface IdentityAuditResult {
  status?: string
  identityScore?: number
  wardrobeScore?: number
  modelAvailable?: boolean
  voiceAudit?: { status?: string; voiceSimilarity?: number; evaluableSeconds?: number; error?: string }
}

interface RepairPreviewResult {
  ok?: boolean
  code?: string
  dryRun?: boolean
  repairApplied?: boolean
  requiresManualReview?: boolean
  repairError?: string
  repairPlan?: { strategy?: string; attempt?: number; maxAttempts?: number }
}

export interface CanvasConsistencyControlProps {
  assets: StudioAsset[]
  shots?: StudioShot[]
  isZh: boolean
  onChanged?: () => Promise<void> | void
}

export const CanvasConsistencyControl: React.FC<CanvasConsistencyControlProps> = ({ assets, shots = [], isZh, onChanged }) => {
  const { t } = useStudioI18n()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const [selectedShotId, setSelectedShotId] = useState('')
  const [preview, setPreview] = useState<ConsistencyPreview | null>(null)
  const [identityAudits, setIdentityAudits] = useState<{ [key: string]: IdentityAuditResult }>({})
  const [repairResult, setRepairResult] = useState<RepairPreviewResult | null>(null)
  const [qaBusy, setQaBusy] = useState(false)
  const previewSeqRef = useRef(0)
  const [lock, setLock] = useState<LockState>(EMPTY_LOCK)
  const [styles, setStyles] = useState<PresetItem[]>([])
  const [palettes, setPalettes] = useState<PresetItem[]>([])
  const [busy, setBusy] = useState(false)
  const btnRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    void window.directStudio?.callTool('manage_consistency_lock', { action: 'get' }).then((r) => {
      const parsed = parseLockPayload(r)
      if (parsed) setLock(parsed)
    }).catch(() => null)
    void window.directStudio?.callTool('manage_consistency_lock', { action: 'presets' }).then((r) => {
      const data = (r as { data?: Record<string, unknown> } | null)?.data
      if (Array.isArray(data?.stylePresets)) setStyles(data.stylePresets as PresetItem[])
      if (Array.isArray(data?.palettePresets)) setPalettes(data.palettePresets as PresetItem[])
    }).catch(() => null)
  }, [])

  useEffect(() => {
    if (selectedShotId && shots.some((shot) => shot.id === selectedShotId)) return
    setSelectedShotId(shots[0]?.id || '')
  }, [shots, selectedShotId])

  useEffect(() => {
    if (!open) return
    const seq = ++previewSeqRef.current
    void window.directStudio?.callTool('manage_consistency_lock', {
      action: 'preview',
      ...lock,
      ...(selectedShotId ? { shotId: selectedShotId } : { mode: 'ref2va', prompt: 'Character consistency preview' })
    }).then((result) => {
      if (seq !== previewSeqRef.current || !result.ok) return
      setPreview((result.data || {}) as ConsistencyPreview)
    }).catch(() => null)
    return () => { ++previewSeqRef.current }
  }, [open, selectedShotId, lock, shots])

  const charAssets = useMemo(
    () => assets.filter((a) => a.kind !== 'audio' && a.kind !== 'refmod'),
    [assets]
  )

  const togglePopover = useCallback(() => {
    if (!open && btnRef.current) {
      const r = btnRef.current.getBoundingClientRect()
      setPos({ left: Math.max(12, Math.min(r.right - 320, window.innerWidth - 340)), top: Math.max(12, Math.min(r.bottom + 6, window.innerHeight - 620)) })
      void window.directStudio?.callTool('manage_consistency_lock', { action: 'get' }).then((res) => {
        const parsed = parseLockPayload(res)
        if (parsed) setLock(parsed)
      }).catch(() => null)
    }
    setOpen((v) => !v)
  }, [open])

  const toggleChar = (id: string) => {
    setLock((prev) => ({
      ...prev,
      characterIds: prev.characterIds.includes(id) ? prev.characterIds.filter((x) => x !== id) : [...prev.characterIds, id]
    }))
  }

  const handleSave = async () => {
    if (busy) return
    setBusy(true)
    try {
      await window.directStudio?.callTool('manage_consistency_lock', {
        action: 'set',
        locked: lock.locked,
        characterIds: lock.characterIds,
        stylePreset: lock.stylePreset,
        palettePreset: lock.palettePreset,
        stylePrompt: lock.stylePrompt
      })
      await onChanged?.()
      setOpen(false)
    } catch {
      // Keep popover open on failure.
    } finally {
      setBusy(false)
    }
  }

  const handleClear = async () => {
    if (busy) return
    setBusy(true)
    try {
      await window.directStudio?.callTool('manage_consistency_lock', { action: 'clear' })
      setLock(EMPTY_LOCK)
      await onChanged?.()
      setOpen(false)
    } catch {
      // ignore
    } finally {
      setBusy(false)
    }
  }

  const handleIdentityAudit = async () => {
    if (!selectedShotId || qaBusy) return
    setQaBusy(true)
    try {
      const result = await window.directStudio?.callTool('manage_takes', {
        shotId: selectedShotId, action: 'rank', identityAudit: true, identityMaxFrames: 3
      })
      const data = (result?.data || {}) as { identityAudits?: { [key: string]: IdentityAuditResult } }
      setIdentityAudits(data.identityAudits || {})
    } finally {
      setQaBusy(false)
    }
  }

  const handleRepair = async (applyRepair: boolean) => {
    if (!selectedShotId || qaBusy) return
    setQaBusy(true)
    try {
      const result = await window.directStudio?.callTool('manage_takes', {
        shotId: selectedShotId,
        action: 'review_memory',
        issues: [{ kind: 'identity', severity: 'warning', message: 'Manual consistency review' }],
        applyRepair,
        maxAttempts: 2
      })
      setRepairResult((result?.data || {}) as RepairPreviewResult)
    } finally {
      setQaBusy(false)
    }
  }

  const presetLabel = (item: PresetItem) => (isZh ? item.labelZh : item.labelEn)

  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <button
        ref={btnRef}
        type="button"
        className={`tool-btn ${lock.locked ? 'active' : ''}`}
        data-testid="btn-canvas-consistency-lock"
        data-locked={lock.locked ? '1' : '0'}
        aria-pressed={lock.locked}
        onClick={togglePopover}
      >
        <StudioIcon name="scale" size={12} /> {t('cvLockBtn')}
        {lock.locked ? ` (${t('cvLockBadgeOn')})` : ''}
      </button>
      {open && pos && createPortal(
        <div
          className="vid-panel"
          data-testid="canvas-consistency-popover"
          style={{
            position: 'fixed',
            left: pos.left,
            top: pos.top,
            zIndex: 3000,
            width: 320,
            maxHeight: 'calc(100vh - 24px)',
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
            boxShadow: '0 14px 40px rgba(0,0,0,0.35)'
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 700 }}>
            <span>{t('cvLockTitle')}</span>
            <button type="button" className="tool-btn" data-testid="btn-canvas-consistency-close" onClick={() => setOpen(false)}>×</button>
          </div>

          <label className="vid-toggle-item" style={{ fontSize: 11.5 }}>
            <input
              type="checkbox"
              data-testid="consistency-lock-enabled"
              checked={lock.locked}
              onChange={(e) => setLock((p) => ({ ...p, locked: e.target.checked }))}
            />
            {t('cvLockEnableLabel')}
          </label>

          <div className="vid-field">
            <label>{t('cvLockStyleLabel')}</label>
            <select className="select" data-testid="consistency-style-preset" value={lock.stylePreset} onChange={(e) => setLock((p) => ({ ...p, stylePreset: e.target.value }))}>
              <option value="">{t('cvLockNoneOption')}</option>
              {styles.map((s) => <option key={s.id} value={s.id}>{presetLabel(s)}</option>)}
            </select>
          </div>

          <div className="vid-field">
            <label>{t('cvLockPaletteLabel')}</label>
            <select className="select" data-testid="consistency-palette-preset" value={lock.palettePreset} onChange={(e) => setLock((p) => ({ ...p, palettePreset: e.target.value }))}>
              <option value="">{t('cvLockNoneOption')}</option>
              {palettes.map((s) => <option key={s.id} value={s.id}>{presetLabel(s)}</option>)}
            </select>
          </div>

          <div className="vid-field">
            <label>{t('cvLockStylePromptLabel')}</label>
            <input className="input" type="text" data-testid="consistency-style-prompt" value={lock.stylePrompt} placeholder={t('cvLockStylePromptPh')} onChange={(e) => setLock((p) => ({ ...p, stylePrompt: e.target.value }))} />
          </div>

          <div className="vid-field">
            <label>{t('cvLockCharsLabel')}</label>
            {charAssets.length === 0 ? (
              <div className="img-lib-field-hint">{t('cvLockNoChars')}</div>
            ) : (
              <div className="vid-ref-list" style={{ maxHeight: 110 }}>
                {charAssets.slice(0, 24).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className={`vid-ref-chip ${lock.characterIds.includes(a.id) ? 'is-active' : ''}`}
                    data-testid="consistency-char-chip"
                    data-asset-id={a.id}
                    aria-pressed={lock.characterIds.includes(a.id)}
                    onClick={() => toggleChar(a.id)}
                  >
                    <span>{a.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="vid-field" data-testid="consistency-preview">
            <label>{t('cvLockPreviewShot')}</label>
            <select className="select" data-testid="consistency-preview-shot" value={selectedShotId} onChange={(event) => setSelectedShotId(event.target.value)}>
              <option value="">{t('cvLockPreviewSample')}</option>
              {shots.map((shot) => <option key={shot.id} value={shot.id}>{shot.code} · {shot.title}</option>)}
            </select>
            {preview?.legacyFallback && <div style={{ fontSize: 10.5, color: 'var(--yellow)' }}>{t('cvLockLegacyFallback')}</div>}
            <div style={{ display: 'grid', gap: 4 }} data-testid="consistency-resolved-bindings">
              {(preview?.resolvedBindings || []).map((binding) => {
                const asset = assets.find((item) => item.id === binding.assetId)
                return (
                  <div key={`${binding.characterId}-${binding.assetId}`} style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                    {asset?.name || binding.characterId} · {t('cvLockReferenceCount', { n: binding.refs?.length || 0 })}
                    {binding.wardrobeId ? ` · ${binding.wardrobeId}` : ''}
                    {typeof binding.referenceSetRevision === 'number' ? ` · R${binding.referenceSetRevision}` : ''}
                    {binding.refmodPath ? ` · ${t('cvLockRefmod')}` : ''}
                  </div>
                )
              })}
            </div>
            {preview?.referenceBudget && (
              <div
                data-testid="consistency-reference-budget"
                data-ok={preview.referenceBudget.ok ? '1' : '0'}
                style={{ fontSize: 10.5, color: preview.referenceBudget.ok ? 'var(--text-dim)' : 'var(--red)' }}
              >
                {preview.referenceBudget.ok
                  ? t('cvLockBudgetOk', { used: preview.referenceBudget.requested || 0, limit: preview.referenceBudget.limit || 0 })
                  : t('cvLockBudgetError', { used: preview.referenceBudget.requested || 0, limit: preview.referenceBudget.limit || 0 })}
              </div>
            )}
          </div>

          <div className="vid-field">
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn btn-xs" disabled={!selectedShotId || qaBusy} data-testid="consistency-identity-run" onClick={() => void handleIdentityAudit()}>
                {t('cvLockIdentityRun')}
              </button>
              <button type="button" className="btn btn-xs" disabled={!selectedShotId || qaBusy} data-testid="consistency-repair-preview" onClick={() => void handleRepair(false)}>
                {t('cvLockRepairPreview')}
              </button>
              <button type="button" className="btn btn-xs" disabled={!selectedShotId || qaBusy} data-testid="consistency-repair-apply" onClick={() => void handleRepair(true)}>
                {t('cvLockRepairApply')}
              </button>
            </div>
            {Object.keys(identityAudits).length > 0 && (
              <div style={{ display: 'grid', gap: 3 }} data-testid="consistency-identity-result">
                {Object.entries(identityAudits).map(([takeId, audit]) => (
                  <div key={takeId} style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                    {audit.status} · {t('cvLockIdentityScore', { score: Math.round(audit.identityScore || 0) })}
                    {typeof audit.wardrobeScore === 'number' ? ` · ${t('cvLockWardrobeScore', { score: Math.round(audit.wardrobeScore) })}` : ''}
                    {audit.voiceAudit ? ` · ${t('cvLockVoiceScore', { score: Math.round((audit.voiceAudit.voiceSimilarity || 0) * 100) })}` : ''}
                  </div>
                ))}
              </div>
            )}
            {repairResult && (
              <div data-testid="consistency-repair-result" data-code={repairResult.code || ''} style={{ fontSize: 10.5, color: repairResult.code ? 'var(--red)' : 'var(--text-dim)' }}>
                {repairResult.code ? t('cvLockRetryExhausted') : t('cvLockRepairStrategy', {
                  strategy: repairResult.repairPlan?.strategy || '',
                  attempt: repairResult.repairPlan?.attempt || 0,
                  max: repairResult.repairPlan?.maxAttempts || 2
                })}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-xs uxsa-btn-strong" style={{ flex: 1, justifyContent: 'center' }} data-testid="btn-consistency-save" disabled={busy} onClick={() => void handleSave()}>
              {t('cvLockSaveBtn')}
            </button>
            <button type="button" className="btn btn-xs" data-testid="btn-consistency-clear" disabled={busy} onClick={() => void handleClear()}>
              {t('cvLockClearBtn')}
            </button>
          </div>
        </div>,
        document.body
      )}
    </span>
  )
}
