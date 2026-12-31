// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import type { EngineStatusSnapshot } from '../../../../shared/telaEngineTypes'
import type { RenderEtaSource } from '../../../../shared/spendDeskTypes'
import { summarizeRenderEtaResults, type CanvasRunEstimateSummary } from './canvas/canvasRunEstimate'
import { StudioIcon } from '../../components/Icons'
import { useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../i18nStudio'
import { summarizeCreationWorkflow } from '../creationWorkflowModel'
import type { RenderJob, StudioShot } from '../studioTypes'

const ETA_SOURCE_KEYS: Record<RenderEtaSource | 'per_shot_sum', StudioTranslationKey> = {
  exact_median: 'preflightEtaExact',
  work_scaled: 'preflightEtaScaled',
  reference_fallback: 'preflightEtaReference',
  per_shot_sum: 'preflightEtaPerShotSum'
}

function formatBatchEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))}s`
  const minutes = Math.floor(seconds / 60)
  const secs = Math.round(seconds % 60)
  return `~${minutes}m${secs > 0 ? ` ${secs}s` : ''}`
}

export interface CreationBatchBarProps {
  shots: StudioShot[]
  selectedShotIds: string[]
  jobs: RenderJob[]
  telaStatus?: EngineStatusSnapshot | null
  busy?: boolean
  lang?: UILanguage
  onClear: () => void
  onRun: () => void
  onPush: () => void
  onOpenEngineSettings: () => void
}

export const CreationBatchBar: React.FC<CreationBatchBarProps> = ({
  shots,
  selectedShotIds,
  jobs,
  telaStatus,
  busy = false,
  lang,
  onClear,
  onRun,
  onPush,
  onOpenEngineSettings
}) => {
  const { t } = useStudioI18n(lang)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [etaResult, setEtaResult] = useState<CanvasRunEstimateSummary | null>(null)
  const [etaState, setEtaState] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle')
  const selectedShots = useMemo(() => {
    const ids = new Set(selectedShotIds)
    return shots.filter((shot) => ids.has(shot.id))
  }, [selectedShotIds, shots])
  const summary = summarizeCreationWorkflow(shots, jobs, selectedShotIds)
  const selectionKey = selectedShots
    .map((shot) => `${shot.id}:${shot.mode}:${shot.frames}:${shot.steps}:${shot.width}:${shot.height}:${shot.durationSec}:${shot.fps}`)
    .join('|')
  const engineMissing = telaStatus?.configured === false

  useEffect(() => {
    let cancelled = false
    setEtaResult(null)
    if (!detailsOpen || selectedShots.length === 0) {
      setEtaState('idle')
      return
    }
    const estimate = window.directCut?.estimateRenderEta
    if (!estimate) {
      setEtaState('unavailable')
      return
    }
    setEtaState('loading')
    void Promise.all(selectedShots.map((shot) => estimate({
      kind: shot.mode === 'image' ? 'image' : shot.mode === 'upscale_only' ? 'upscale' : 'video',
      mode: shot.mode,
      width: shot.width,
      height: shot.height,
      frames: shot.frames,
      durationSec: shot.durationSec,
      fps: shot.fps,
      takes: 1,
      steps: shot.steps
    }))).then((results) => {
      if (cancelled) return
      if (results.every((result) => result && Number.isFinite(result.estimatedSec) && result.estimatedSec > 0)) {
        setEtaResult(summarizeRenderEtaResults(results))
        setEtaState('ready')
      } else {
        setEtaState('unavailable')
      }
    }).catch(() => {
      if (!cancelled) setEtaState('unavailable')
    })
    return () => {
      cancelled = true
    }
  }, [detailsOpen, selectionKey])

  if (selectedShots.length === 0) return null

  return (
    <section className="creation-batch-bar" data-testid="creation-batch-bar" data-selected-count={selectedShots.length}>
      <div className="creation-batch-summary">
        <span className="creation-batch-count">{t('creationSelectedCount', { count: selectedShots.length })}</span>
        <span>{t('creationSelectedReady', { count: summary.selectedReadyShots })}</span>
        <span>{t('creationSelectedCompare', { count: summary.selectedCompareShots })}</span>
      </div>
      <div className="creation-batch-actions">
        <button type="button" className="btn btn-xs" data-testid="batch-clear-selection" onClick={onClear} disabled={busy}>
          {t('creationClearSelection')}
        </button>
        <button
          type="button"
          className={`btn btn-xs ${detailsOpen ? 'btn-accent' : ''}`}
          data-testid="batch-preflight-toggle"
          aria-expanded={detailsOpen}
          aria-controls="creation-batch-preflight"
          onClick={() => setDetailsOpen((value) => !value)}
        >
          <StudioIcon name="shield" size={12} />
          <span>{t('preflightToggle')}</span>
        </button>
        <button
          type="button"
          className="btn btn-xs"
          data-testid="batch-push-selected"
          disabled={busy || summary.selectedReadyShots === 0}
          onClick={onPush}
        >
          <StudioIcon name="scissors" size={12} />
          <span>{t('creationBatchPush')}</span>
        </button>
        <button
          type="button"
          className="btn btn-xs uxsa-btn-strong"
          data-testid="batch-run-selected"
          disabled={busy || engineMissing}
          title={engineMissing ? t('creationBatchEngineMissing') : t('creationBatchRunTitle')}
          onClick={onRun}
        >
          <StudioIcon name="bolt" size={12} />
          <span>{t('creationBatchRun')}</span>
        </button>
      </div>
      {detailsOpen && (
        <div className="creation-batch-preflight" id="creation-batch-preflight" data-testid="creation-batch-preflight">
          <div className="creation-batch-preflight-grid">
            <div>
              <span>{t('preflightTarget')}</span>
              <b>{t('creationBatchScope', { count: selectedShots.length })}</b>
            </div>
            <div>
              <span>{t('creationBatchExisting')}</span>
              <b>{summary.selectedReadyShots}</b>
            </div>
            <div>
              <span>{t('preflightEngine')}</span>
              <b>
                {telaStatus
                  ? telaStatus.configured
                    ? telaStatus.activeVersion?.version || t('preflightEngineConfigured')
                    : t('preflightEngineMissing')
                  : t('preflightEngineUnknown')}
              </b>
            </div>
            <div data-testid="batch-preflight-eta">
              <span>{t('preflightEta')}</span>
              <b>
                {etaState === 'loading'
                  ? t('preflightEtaLoading')
                  : etaResult
                    ? formatBatchEta(etaResult.estimatedSec)
                    : t('preflightEtaUnknown')}
              </b>
              {etaResult && (
                <small>
                  {t(ETA_SOURCE_KEYS[etaResult.source])}
                  {etaResult.sampleCount > 0 ? ` · ${t('preflightEtaSamples', { count: etaResult.sampleCount })}` : ''}
                </small>
              )}
            </div>
          </div>
          <p>{t('creationBatchNewTakeNote')}</p>
          <p>{t('creationBatchReuseNote')}</p>
          {engineMissing && (
            <button type="button" className="btn btn-xs" data-testid="batch-open-engine" onClick={onOpenEngineSettings}>
              {t('preflightOpenEngine')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
