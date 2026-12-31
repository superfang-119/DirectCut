// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import { StudioIcon } from '../../../components/Icons'
import { useStudioI18n, type StudioTranslationKey, type UILanguage } from '../../../i18nStudio'
import type { CanvasRunBlockReason, CanvasRunReviewRow } from './canvasPortsAndLayout'
import { canConfirmCanvasRun, type CanvasAuditFinding, type CanvasAuditReport } from './canvasAuditModel'
import type { StudioShot } from '../../studioTypes'
import { collectCanvasRunEstimateRequests, summarizeRenderEtaResults, type CanvasRunEstimateSummary } from './canvasRunEstimate'

export interface CanvasRunReviewConfirmPayload {
  patches: Array<{ shotId: string; patch: Record<string, unknown> }>
  shotIdsToRun: string[]
}

export interface CanvasRunReviewModalProps {
  rows: CanvasRunReviewRow[]
  shots: StudioShot[]
  audit: CanvasAuditReport | null
  auditFailed?: boolean
  lang?: UILanguage
  onCancel: () => void
  onConfirm: (payload: CanvasRunReviewConfirmPayload) => void
  onLocateNode: (nodeId: string) => void
  onFixAudit: (finding: CanvasAuditFinding) => void
}

const ACCENT_OUTLINE_STYLE: React.CSSProperties = {
  background:
    'linear-gradient(135deg, color-mix(in srgb, var(--accent) 24%, var(--panel)), color-mix(in srgb, var(--accent) 14%, var(--raised)))',
  border: '1px solid var(--accent)',
  color: 'var(--text)'
}

function blockReasonKey(reason?: CanvasRunBlockReason): StudioTranslationKey {
  switch (reason) {
    case 'missing_first_frame':
      return 'canvasReviewReasonFirstFrame'
    case 'missing_refs':
      return 'canvasReviewReasonRefs'
    case 'missing_motion':
      return 'canvasReviewReasonMotion'
    case 'incompatible_engine':
      return 'canvasReviewReasonEngine'
    default:
      return 'canvasReviewReasonPrompt'
  }
}

function auditFindingKey(finding: CanvasAuditFinding): StudioTranslationKey {
  switch (finding.code) {
    case 'missing_reference': return 'canvasAuditMissingReference'
    case 'dangling_edge': return 'canvasAuditDangling'
    case 'incompatible_model_mode': return 'canvasAuditIncompatible'
    case 'aspect_ratio_mismatch': return 'canvasAuditAspectRatio'
    case 'duration_mismatch': return 'canvasAuditDuration'
    case 'media_missing': return 'canvasAuditMediaMissing'
    case 'media_unreadable': return 'canvasAuditMediaUnreadable'
    case 'incompatible_reference_type': return 'canvasAuditIncompatibleReferenceType'
    case 'cycle_detected': return 'canvasAuditCycle'
  }
}

export const CanvasRunReviewModal: React.FC<CanvasRunReviewModalProps> = ({
  rows,
  shots,
  audit,
  auditFailed = false,
  lang,
  onCancel,
  onConfirm,
  onLocateNode,
  onFixAudit
}) => {
  const { t } = useStudioI18n(lang)
  const [selectedFixes, setSelectedFixes] = useState<Record<string, string>>({})
  const [forceRerun, setForceRerun] = useState<Record<string, boolean>>({})
  const [etaResult, setEtaResult] = useState<CanvasRunEstimateSummary | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  const summary = useMemo(() => {
    let runCount = 0
    let reuseCount = 0
    let blockedCount = 0
    for (const r of rows) {
      if (r.state === 'blocked') {
        const chosen = selectedFixes[r.nodeId]
        if (!chosen) blockedCount += 1
        else if (chosen !== '__skip__') runCount += 1
      } else if (r.state === 'reuse') {
        if (forceRerun[r.nodeId]) runCount += 1
        else reuseCount += 1
      } else {
        runCount += 1
      }
    }
    return { runCount, reuseCount, blockedCount }
  }, [forceRerun, rows, selectedFixes])

  useEffect(() => {
    const fn = window.directCut?.estimateRenderEta
    const requests = collectCanvasRunEstimateRequests(rows, shots, selectedFixes, forceRerun, audit)
    if (!fn || requests.length === 0) {
      setEtaResult(null)
      return
    }
    let cancelled = false
    void Promise.all(requests.map((request) => fn(request)))
      .then((results) => {
        if (!cancelled) setEtaResult(summarizeRenderEtaResults(results))
      })
      .catch(() => {
        if (!cancelled) setEtaResult(null)
      })
    return () => {
      cancelled = true
    }
  }, [audit, forceRerun, rows, selectedFixes, shots])

  const handleAutoFixAll = () => {
    const next: Record<string, string> = { ...selectedFixes }
    for (const r of rows) {
      if (r.state === 'blocked' && r.fixes.length > 0 && !next[r.nodeId]) {
        next[r.nodeId] = r.fixes[0].id
      }
    }
    setSelectedFixes(next)
  }

  const handleConfirm = () => {
    const patches: Array<{ shotId: string; patch: Record<string, unknown> }> = []
    const shotIdsToRun: string[] = []
    for (const r of rows) {
      if (r.state === 'blocked') {
        const chosen = selectedFixes[r.nodeId]
        if (!chosen || chosen === '__skip__') continue
        const fix = r.fixes.find((f) => f.id === chosen)
        if (fix) patches.push({ shotId: r.shotId, patch: fix.patch })
        shotIdsToRun.push(r.shotId)
      } else if (r.state === 'reuse') {
        if (forceRerun[r.nodeId]) shotIdsToRun.push(r.shotId)
      } else {
        shotIdsToRun.push(r.shotId)
      }
    }
    onConfirm({ patches, shotIdsToRun })
  }

  return (
    <div
      className="dc-canvas-review-backdrop"
      data-testid="canvas-run-review-modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <div className="dc-canvas-review-dialog" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dc-canvas-review-header">
          <div>
            <div className="dc-canvas-review-title">{t('canvasReviewTitle')}</div>
            <div className="dc-canvas-review-subtitle">{t('canvasReviewSubtitle')}</div>
          </div>
          <button type="button" className="btn btn-xs" data-testid="btn-run-review-close" onClick={onCancel} aria-label={t('canvasReviewCancel')}>
            ×
          </button>
        </div>

        <div className="dc-canvas-review-summary">
          <span className="dc-canvas-review-pill is-run">{t('canvasReviewSummaryRun', { n: summary.runCount })}</span>
          <span className="dc-canvas-review-pill is-reuse">{t('canvasReviewSummaryReuse', { n: summary.reuseCount })}</span>
          <span className={`dc-canvas-review-pill ${summary.blockedCount > 0 ? 'is-blocked' : ''}`}>
            {t('canvasReviewSummaryBlocked', { n: summary.blockedCount })}
          </span>
          {etaResult && (
            <span className="dc-canvas-review-pill" data-testid="badge-v23-review-eta">
              {`${t('v23GenEtaPrefix')} ~${etaResult.estimatedSec}s (${etaResult.minSec}–${etaResult.maxSec}s)`}
            </span>
          )}
          {summary.blockedCount > 0 && (
            <button
              type="button"
              className="btn btn-xs dc-canvas-review-autofix"
              data-testid="btn-run-review-autofix-all"
              onClick={handleAutoFixAll}
            >
              <StudioIcon name="spark" size={12} />
              <span>{t('canvasReviewAutofixAll')}</span>
            </button>
          )}
        </div>

        <div className="dc-canvas-review-audit" data-testid="canvas-run-audit">
          {!audit ? (
            <span className="dc-canvas-review-reason">{t(auditFailed ? 'canvasReviewAuditFailed' : 'canvasReviewAuditRunning')}</span>
          ) : (
            <>
              <div className="dc-canvas-review-summary">
                <span className={`dc-canvas-review-pill ${audit.errorCount > 0 ? 'is-blocked' : ''}`}>
                  {t('canvasReviewAuditErrors', { n: audit.errorCount })}
                </span>
                <span className="dc-canvas-review-pill">{t('canvasReviewAuditWarnings', { n: audit.warningCount })}</span>
                <span className="dc-canvas-review-pill">{t('canvasReviewAuditDuration', { sec: audit.mainDurationSec.toFixed(2) })}</span>
              </div>
              {audit.findings.map((finding, index) => {
                const findingId = finding.edgeId || finding.nodeId || finding.shotId || String(index)
                return (
                  <div key={findingId} className={`dc-canvas-review-row is-${finding.severity === 'error' ? 'blocked' : 'reuse'}`} data-testid={`canvas-audit-finding-${findingId}`}>
                    <div className="dc-canvas-review-row-main">
                      <span className="dc-canvas-review-row-title">{t(auditFindingKey(finding))}</span>
                      <span className="dc-canvas-review-row-meta">{findingId}</span>
                    </div>
                    <div className="dc-canvas-review-row-fix">
                      {finding.nodeId && (
                        <button type="button" className="btn btn-xs" data-testid={`btn-canvas-audit-locate-${findingId}`} onClick={() => onLocateNode(finding.nodeId!)}>
                          {t('canvasReviewAuditLocate')}
                        </button>
                      )}
                      {finding.fix?.kind === 'disconnect_edge' && (
                        <button type="button" className="btn btn-xs" data-testid={`btn-canvas-audit-fix-${findingId}`} onClick={() => onFixAudit(finding)}>
                          {t('canvasReviewAuditDisconnect')}
                        </button>
                      )}
                      {finding.fix?.kind === 'use_auto_engine' && (
                        <button type="button" className="btn btn-xs" data-testid={`btn-canvas-audit-fix-${findingId}`} onClick={() => onFixAudit(finding)}>
                          {t('canvasReviewAuditAutoEngine')}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </>
          )}
        </div>

        <div className="dc-canvas-review-list">
          {rows.length === 0 ? (
            <div className="dc-canvas-review-empty">{t('canvasReviewEmpty')}</div>
          ) : (
            rows.map((r) => {
              const chosenFix = selectedFixes[r.nodeId] || ''
              const isResolved = r.state !== 'blocked' || Boolean(chosenFix)
              const effState =
                r.state === 'blocked'
                  ? chosenFix === '__skip__'
                    ? 'reuse'
                    : chosenFix
                      ? 'run'
                      : 'blocked'
                  : r.state === 'reuse' && forceRerun[r.nodeId]
                    ? 'run'
                    : r.state

              return (
                <div
                  key={r.nodeId}
                  className={`dc-canvas-review-row is-${effState}`}
                  data-testid={`canvas-review-row-${r.nodeId}`}
                >
                  <div className="dc-canvas-review-row-main">
                    <span className="dc-canvas-review-row-title">{r.label}</span>
                    <span className="dc-canvas-review-row-meta">
                      {r.mode.toUpperCase()} · {r.videoEngine}
                    </span>
                    <span className={`dc-canvas-review-state is-${effState}`}>
                      {effState === 'blocked'
                        ? t('canvasReviewStateBlocked')
                        : effState === 'reuse'
                          ? t('canvasReviewStateReuse')
                          : t('canvasReviewStateRun')}
                    </span>
                  </div>

                  {r.state === 'blocked' && (
                    <div className="dc-canvas-review-row-fix">
                      <span className="dc-canvas-review-reason">{t(blockReasonKey(r.blockReason))}</span>
                      <select
                        className="dc-canvas-dock-select"
                        data-testid={`select-review-fix-${r.nodeId}`}
                        value={chosenFix}
                        onChange={(e) =>
                          setSelectedFixes((prev) => ({
                            ...prev,
                            [r.nodeId]: e.target.value
                          }))
                        }
                      >
                        <option value="">{isResolved ? '' : '—'}</option>
                        {r.fixes.map((fix) => (
                          <option key={fix.id} value={fix.id}>
                            {t(fix.labelKey as StudioTranslationKey)}
                          </option>
                        ))}
                        <option value="__skip__">{t('canvasReviewFixSkip')}</option>
                      </select>
                    </div>
                  )}

                  {r.state === 'reuse' && (
                    <label className="dc-canvas-review-rerun-toggle">
                      <input
                        type="checkbox"
                        checked={Boolean(forceRerun[r.nodeId])}
                        onChange={(e) =>
                          setForceRerun((prev) => ({
                            ...prev,
                            [r.nodeId]: e.target.checked
                          }))
                        }
                      />
                      <span>{t('canvasReviewForceRerun')}</span>
                    </label>
                  )}
                </div>
              )
            })
          )}
        </div>

        <div className="dc-canvas-review-footer">
          <button type="button" className="btn btn-xs" onClick={onCancel}>
            {t('canvasReviewCancel')}
          </button>
          <button
            type="button"
            className="btn btn-xs dc-canvas-hub-btn"
            data-testid="btn-run-review-confirm"
            style={ACCENT_OUTLINE_STYLE}
            disabled={!canConfirmCanvasRun(summary, audit)}
            onClick={handleConfirm}
          >
            <StudioIcon name="play" size={12} />
            <span>{t('canvasReviewConfirm', { n: summary.runCount })}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
