import React, { useCallback, useEffect, useState } from 'react'
import type { HealthCheckReport, HealthIssue } from '../../../preload/index.d'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { Project } from '../types/project'

interface HealthCheckModalProps {
  project: Project
  language: AppLanguage
  onApplyFixedProject: (nextProject: Project, summaryMsg: string) => void
  onClose: () => void
}

function scoreColor(score: number): string {
  if (score >= 85) return '#46d997'
  if (score >= 60) return '#f2c14e'
  return '#ff6b5b'
}

function severityBadgeStyle(severity: HealthIssue['severity']): React.CSSProperties {
  if (severity === 'error') {
    return { background: 'rgba(255, 92, 74, 0.2)', color: '#ff6b5b', borderColor: 'rgba(255, 92, 74, 0.45)' }
  }
  if (severity === 'warning') {
    return { background: 'rgba(242, 193, 78, 0.18)', color: '#f2c14e', borderColor: 'rgba(242, 193, 78, 0.45)' }
  }
  return { background: 'rgba(91, 155, 240, 0.18)', color: '#6ba8f8', borderColor: 'rgba(91, 155, 240, 0.45)' }
}

export const HealthCheckModal: React.FC<HealthCheckModalProps> = ({
  project,
  language,
  onApplyFixedProject,
  onClose
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

  const [report, setReport] = useState<HealthCheckReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [fixing, setFixing] = useState(false)
  const [error, setError] = useState('')
  const [checkLoudness, setCheckLoudness] = useState(false)
  const [pruneUnused, setPruneUnused] = useState(false)
  const [statusMsg, setStatusMsg] = useState('')

  const runScan = useCallback(
    async (withLoudness: boolean) => {
      if (!window.openEditroom?.runProjectHealthCheck) {
        setError('Health check bridge unavailable')
        return
      }
      setLoading(true)
      setError('')
      try {
        const roomJson = JSON.stringify({ version: 1, project })
        const res = await window.openEditroom.runProjectHealthCheck(roomJson, {
          auto_fix: false,
          check_loudness: withLoudness
        })
        if (res.ok && res.report) {
          setReport(res.report)
        } else {
          setError(res.error || 'Health scan failed')
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [project]
  )

  useEffect(() => {
    void runScan(checkLoudness)
  }, [runScan, checkLoudness])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !fixing) {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fixing, onClose])

  const handleAutoFix = async (fixCodes?: string[]): Promise<void> => {
    if (!window.openEditroom?.runProjectHealthCheck || fixing) return
    setFixing(true)
    setError('')
    setStatusMsg('')
    try {
      const roomJson = JSON.stringify({ version: 1, project })
      const res = await window.openEditroom.runProjectHealthCheck(roomJson, {
        auto_fix: true,
        fix_codes: fixCodes,
        prune_unused_media: Boolean(pruneUnused || fixCodes?.includes('UNUSED_MEDIA')),
        check_loudness: checkLoudness
      })
      if (!res.ok) {
        setError(res.error || 'Auto fix failed')
        return
      }
      if (res.report) setReport(res.report)
      if (res.roomJson) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        const actions = res.report?.fixed_actions ?? []
        const msg = actions.length > 0 ? `Health fixed: ${actions.join(', ')}` : 'Health auto-fix applied'
        setStatusMsg(msg)
        onApplyFixedProject(nextProj, msg)
      } else {
        setStatusMsg('No auto-fixable changes needed')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setFixing(false)
    }
  }

  const handleRelinkFile = async (assetId: string): Promise<void> => {
    if (!window.openEditroom?.relinkMediaFileDialog || fixing) return
    setFixing(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await window.openEditroom.relinkMediaFileDialog(assetId)
      if (res.canceled) return
      if (!res.ok) {
        setError(res.error || 'Relink failed')
        return
      }
      if (res.roomJson) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        const msg = `${ex.relinkFile}: ${res.relinkedCount ?? 1} OK`
        setStatusMsg(msg)
        onApplyFixedProject(nextProj, msg)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setFixing(false)
    }
  }

  const handleRelinkFolder = async (): Promise<void> => {
    if (!window.openEditroom?.relinkMediaDirDialog || fixing) return
    setFixing(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await window.openEditroom.relinkMediaDirDialog()
      if (res.canceled) return
      if (!res.ok) {
        setError(res.error || 'Relink folder failed')
        return
      }
      if (res.roomJson && (res.relinkedCount ?? 0) > 0) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        const msg = `${ex.relinkFolder}: ${res.relinkedCount} OK`
        setStatusMsg(msg)
        onApplyFixedProject(nextProj, msg)
      } else {
        setStatusMsg(`${ex.relinkFolder}: 0 matched`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setFixing(false)
    }
  }

  const score = report ? Math.max(0, Math.min(100, Math.round(report.score))) : 100
  const issues = report?.issues ?? []
  const fixableCount = report?.summary?.auto_fixable ?? issues.filter((i) => i.auto_fixable).length
  const hasMissingMedia = issues.some((i) => i.code === 'MISSING_MEDIA')

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !fixing) onClose()
      }}
    >
      <div className="modal-sheet health-sheet">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{ex.healthTitle}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{ex.healthSubtitle}</div>
          </div>
          <button className="tool-btn" onClick={onClose} disabled={fixing} title={`${tr.close} (Esc)`}>
            ✕
          </button>
        </div>

        <div className="health-score-card">
          <div className="health-score-ring mono" style={{ borderColor: scoreColor(score), color: scoreColor(score) }}>
            {loading ? '…' : score}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              {loading
                ? ex.healthScanning
                : issues.length === 0
                  ? ex.healthAllClear
                  : `${issues.length} ${ex.healthItemsFound}`}
            </div>
            <div className="health-summary-pills mono">
              <span style={{ color: '#ff6b5b' }}>{ex.healthErrors}: {report?.summary?.errors ?? 0}</span>
              <span style={{ color: '#f2c14e' }}>{ex.healthWarnings}: {report?.summary?.warnings ?? 0}</span>
              <span style={{ color: '#6ba8f8' }}>{ex.healthInfo}: {report?.summary?.info ?? 0}</span>
              <span style={{ color: '#46d997' }}>{ex.healthAutoFixable}: {fixableCount}</span>
            </div>
            {report?.loudness && typeof report.loudness.integrated_lufs === 'number' && (
              <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)', marginTop: 4 }}>
                {ex.exportLoudness}: {report.loudness.integrated_lufs.toFixed(1)} LUFS · True Peak:{' '}
                {(report.loudness.true_peak_dbtp ?? -1).toFixed(2)} dBTP
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            {hasMissingMedia && (
              <button className="tool-btn active" disabled={loading || fixing} onClick={() => void handleRelinkFolder()}>
                {ex.relinkFolder}
              </button>
            )}
            <button className="tool-btn" disabled={loading || fixing} onClick={() => void runScan(checkLoudness)}>
              {ex.healthRescan}
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={checkLoudness}
              onChange={(e) => setCheckLoudness(e.target.checked)}
              disabled={loading || fixing}
            />
            <span>{ex.healthIncludeLoudness}</span>
          </label>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={pruneUnused}
              onChange={(e) => setPruneUnused(e.target.checked)}
              disabled={fixing}
            />
            <span>{ex.healthAllowPrune}</span>
          </label>
        </div>

        <div className="health-issue-list">
          {error && (
            <div className="mono" style={{ color: '#ff6b5b', fontSize: 11, padding: '8px 10px' }}>
              {error}
            </div>
          )}
          {!loading && !error && issues.length === 0 && (
            <div style={{ textAlign: 'center', color: 'var(--text-faint)', padding: '22px 10px' }}>
              {ex.healthEmptyOk}
            </div>
          )}
          {issues.map((issue) => (
            <div key={issue.id} className="health-issue-row">
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                  <span className="health-sev-badge mono" style={severityBadgeStyle(issue.severity)}>
                    {issue.severity.toUpperCase()}
                  </span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                    {issue.code}
                  </span>
                  {issue.targets && issue.targets.length > 0 && (
                    <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                      ({issue.targets.length})
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text)', lineHeight: 1.4 }}>{issue.message}</div>
              </div>
              {issue.code === 'MISSING_MEDIA' && issue.targets && issue.targets.length > 0 && (
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="tool-btn active"
                    disabled={fixing}
                    onClick={() => void handleRelinkFile(issue.targets![0])}
                  >
                    {ex.relinkFile}
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    disabled={fixing}
                    onClick={() => void handleRelinkFolder()}
                  >
                    {ex.relinkFolder}
                  </button>
                </div>
              )}
              {issue.auto_fixable && (
                <button
                  type="button"
                  className="tool-btn active"
                  disabled={fixing}
                  onClick={() => void handleAutoFix([issue.code])}
                  title={issue.fix_action || `${ex.healthFix} ${issue.code}`}
                >
                  {ex.healthFix}
                </button>
              )}
            </div>
          ))}
        </div>

        {statusMsg && (
          <div className="mono" style={{ fontSize: 11, color: '#46d997' }}>
            {statusMsg}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="pill-btn" onClick={onClose} disabled={fixing}>
            {tr.close}
          </button>
          <button
            className="pill-btn prominent"
            disabled={fixing || loading || fixableCount === 0}
            onClick={() => void handleAutoFix(undefined)}
          >
            {fixing ? ex.healthFixing : `${ex.healthFixAll} (${fixableCount})`}
          </button>
        </div>
      </div>
    </div>
  )
}
