// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useState } from 'react'
import { ModalShell } from '../../components/ui/ModalShell'
import { PromptTextarea } from '../../components/PromptInput'
import { StudioIcon } from '../../components/Icons'
import { useStudioI18n, type UILanguage } from '../../i18nStudio'

interface ScriptAct {
  id: string
  title: string
  dramaticPurpose: string
  targetDurationSec: number
  shotIds: string[]
}

interface ScriptShot {
  id: string
  code: string
  title: string
  actId: string
  sceneId: string
  characterIds: string[]
  visualPrompt: string
  prompt: string
  dialogue: string
  speaker?: string
  mode?: string
  durationSec: number
  frames: number
  fps: number
  refNames?: string[]
  audioPrompt?: string
}

interface ScriptBreakdown {
  globalBible: {
    title: string
    aspectRatio: string
    visualStyleLock: string
    characters: Array<Record<string, unknown>>
    scenes: Array<Record<string, unknown>>
    props: Array<Record<string, unknown>>
  }
  acts: ScriptAct[]
  shots: ScriptShot[]
  targetDurationSec: number
}

interface ScriptAudit {
  ok: boolean
  errorCount: number
  warningCount: number
  mainDurationSec: number
  findings: Array<{ code: string; messageKey: string; params: Record<string, unknown> }>
}

interface BreakdownResponse {
  breakdown?: ScriptBreakdown
  audit?: ScriptAudit
  error?: string
}

export interface ScriptBreakdownModalProps {
  open: boolean
  lang?: UILanguage
  projectTitle?: string
  onClose: () => void
  onApplied: () => Promise<void> | void
}

export const ScriptBreakdownModal: React.FC<ScriptBreakdownModalProps> = ({ open, lang, projectTitle, onClose, onApplied }) => {
  const { t } = useStudioI18n(lang)
  const [sourceScript, setSourceScript] = useState('')
  const [breakdown, setBreakdown] = useState<ScriptBreakdown | null>(null)
  const [audit, setAudit] = useState<ScriptAudit | null>(null)
  const [tab, setTab] = useState<'global' | 'rhythm' | 'shots'>('global')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setError('')
    setAudit(null)
  }, [open])

  const call = async (action: 'breakdown' | 'audit' | 'build', payload: Record<string, unknown>) => {
    const result = await window.directStudio.callTool<BreakdownResponse>('build_drama_workflow', { action, ...payload })
    if (!result.ok) throw new Error(result.error || result.data?.error || action)
    return result.data || {}
  }

  const handleBreakdown = async () => {
    if (!sourceScript.trim()) {
      setError(t('scriptBreakdownSourceRequired'))
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await call('breakdown', { sourceScript, projectName: projectTitle, shotCount: 4 })
      if (!result.breakdown) throw new Error(t('scriptBreakdownFailed'))
      setBreakdown(result.breakdown)
      setAudit(result.audit || null)
      setTab('global')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleAudit = async () => {
    if (!breakdown) return
    setBusy(true)
    setError('')
    try {
      const result = await call('audit', { breakdown })
      setAudit(result.audit || null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const handleApply = async () => {
    if (!breakdown) return
    setBusy(true)
    setError('')
    try {
      const reviewed = await call('audit', { breakdown })
      if (!reviewed.audit?.ok) {
        setAudit(reviewed.audit || null)
        setError(t('scriptBreakdownResolveErrors'))
        return
      }
      await call('build', { breakdown, confirmApply: true, resetProject: false, projectName: projectTitle })
      await onApplied()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const updateAct = (index: number, patch: Partial<ScriptAct>) => {
    setBreakdown((current) => current ? { ...current, acts: current.acts.map((act, i) => i === index ? { ...act, ...patch } : act) } : current)
    setAudit(null)
  }

  const updateShot = (index: number, patch: Partial<ScriptShot>) => {
    setBreakdown((current) => {
      if (!current) return current
      const shots = current.shots.map((shot, i) => {
        if (i !== index) return shot
        const next = { ...shot, ...patch }
        if (patch.frames !== undefined || patch.fps !== undefined) next.durationSec = next.frames / Math.max(0.001, next.fps)
        next.prompt = next.visualPrompt
        return next
      })
      return { ...current, shots, targetDurationSec: shots.reduce((sum, shot) => sum + shot.durationSec, 0) }
    })
    setAudit(null)
  }

  return (
    <ModalShell open={open} onClose={onClose} busy={busy} ariaLabel={t('scriptBreakdownTitle')} data-testid="modal-script-breakdown" sheetClassName="modal-card" sheetStyle={{ width: 'min(1040px, 94vw)', maxHeight: '88vh', overflowY: 'auto' }}>
      <div className="panel-header">
        <span className="panel-title"><StudioIcon name="layers" size={14} /> {t('scriptBreakdownTitle')}</span>
        <button type="button" className="btn btn-xs" data-testid="btn-script-breakdown-close" onClick={onClose}>{t('commonClose')}</button>
      </div>
      <div style={{ padding: 14, display: 'grid', gap: 12 }}>
        <label style={{ display: 'grid', gap: 6 }}>
          <span>{t('scriptBreakdownSourceLabel')}</span>
          <PromptTextarea value={sourceScript} onChange={setSourceScript} lang={lang} rows={4} data-testid="script-breakdown-source" placeholder={t('scriptBreakdownSourcePlaceholder')} />
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-xs dc-canvas-hub-btn" data-testid="btn-script-breakdown-generate" disabled={busy || !sourceScript.trim()} onClick={() => void handleBreakdown()}>
            <StudioIcon name="spark" size={12} /> {t('scriptBreakdownGenerate')}
          </button>
          <button type="button" className="btn btn-xs" data-testid="btn-script-breakdown-audit" disabled={busy || !breakdown} onClick={() => void handleAudit()}>{t('scriptBreakdownAudit')}</button>
          <button type="button" className="btn btn-xs dc-canvas-hub-btn" data-testid="btn-script-breakdown-apply" disabled={busy || !breakdown || audit?.ok !== true} onClick={() => void handleApply()}>{t('scriptBreakdownApply')}</button>
        </div>
        {error && <div role="alert" style={{ color: 'var(--red)' }}>{error}</div>}
        {audit && (
          <div data-testid="script-breakdown-audit-summary" className="dc-canvas-review-summary">
            <span className={`dc-canvas-review-pill ${audit.errorCount > 0 ? 'is-blocked' : 'is-run'}`}>{t('scriptBreakdownErrorCount', { n: audit.errorCount })}</span>
            <span className="dc-canvas-review-pill">{t('scriptBreakdownRuntime', { sec: audit.mainDurationSec.toFixed(2) })}</span>
          </div>
        )}
        {audit?.findings.map((finding, index) => <div key={`${finding.code}-${index}`} style={{ color: 'var(--red)', fontSize: 12 }}>{finding.code} · {JSON.stringify(finding.params)}</div>)}
        {breakdown && (
          <>
            <div style={{ display: 'flex', gap: 6 }} role="tablist">
              {(['global', 'rhythm', 'shots'] as const).map((id) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} className={`pill-btn ${tab === id ? 'active' : ''}`} data-testid={`script-breakdown-tab-${id}`} onClick={() => setTab(id)}>
                  {t(id === 'global' ? 'scriptBreakdownGlobalTab' : id === 'rhythm' ? 'scriptBreakdownRhythmTab' : 'scriptBreakdownShotsTab')}
                </button>
              ))}
            </div>
            {tab === 'global' && (
              <div style={{ display: 'grid', gap: 10 }} data-testid="script-breakdown-global-table">
                <label>{t('scriptBreakdownProjectTitle')}<input className="input" value={breakdown.globalBible.title} onChange={(event) => setBreakdown({ ...breakdown, globalBible: { ...breakdown.globalBible, title: event.target.value } })} /></label>
                <label>{t('scriptBreakdownStyle')}<input className="input" value={breakdown.globalBible.visualStyleLock} onChange={(event) => setBreakdown({ ...breakdown, globalBible: { ...breakdown.globalBible, visualStyleLock: event.target.value } })} /></label>
                <div>{t('scriptBreakdownAssetCounts', { characters: breakdown.globalBible.characters.length, scenes: breakdown.globalBible.scenes.length, props: breakdown.globalBible.props.length })}</div>
              </div>
            )}
            {tab === 'rhythm' && (
              <div style={{ display: 'grid', gap: 8 }} data-testid="script-breakdown-rhythm-table">
                {breakdown.acts.map((act, index) => (
                  <div key={act.id} style={{ display: 'grid', gridTemplateColumns: '1fr 130px 100px', gap: 8, alignItems: 'center' }}>
                    <input className="input" aria-label={t('scriptBreakdownActTitle')} value={act.title} onChange={(event) => updateAct(index, { title: event.target.value })} />
                    <span>{act.shotIds.join(', ')}</span>
                    <input className="input" aria-label={t('scriptBreakdownActDuration')} type="number" min={0} step={1 / 24} value={act.targetDurationSec} onChange={(event) => updateAct(index, { targetDurationSec: Number(event.target.value) })} />
                  </div>
                ))}
              </div>
            )}
            {tab === 'shots' && (
              <div style={{ display: 'grid', gap: 12 }} data-testid="script-breakdown-shots-table">
                {breakdown.shots.map((shot, index) => (
                  <section key={shot.id} style={{ border: '1px solid var(--stroke)', borderRadius: 8, padding: 10, display: 'grid', gap: 8 }} data-testid={`script-breakdown-shot-${shot.id}`}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px 90px', gap: 8 }}>
                      <input className="input" aria-label={t('scriptBreakdownShotTitle')} value={shot.title} onChange={(event) => updateShot(index, { title: event.target.value })} />
                      <input className="input" aria-label={t('scriptBreakdownFrames')} type="number" min={1} value={shot.frames} onChange={(event) => updateShot(index, { frames: Math.max(1, Math.round(Number(event.target.value))) })} />
                      <input className="input" aria-label={t('scriptBreakdownFps')} type="number" min={1} value={shot.fps} onChange={(event) => updateShot(index, { fps: Number(event.target.value) })} />
                    </div>
                    <PromptTextarea value={shot.visualPrompt} onChange={(visualPrompt) => updateShot(index, { visualPrompt })} lang={lang} rows={3} data-testid={`script-breakdown-prompt-${shot.id}`} />
                    <div className="mono" style={{ fontSize: 11 }}>{shot.actId} · {shot.sceneId} · {shot.characterIds.join(', ')} · {shot.durationSec.toFixed(2)}s</div>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </ModalShell>
  )
}
