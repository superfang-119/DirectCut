import React, { useEffect, useRef, useState } from 'react'
import type { ExportQueueJob } from '../../../preload/index.d'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'

interface ExportProgressPillProps {
  jobs: ExportQueueJob[]
  language: AppLanguage
  onCancelJob: (jobId: string) => void
  onShowInFolder: (filePath: string) => void
  onClearFinished: () => void
}

function formatEta(etaSec?: number): string {
  if (typeof etaSec !== 'number' || !Number.isFinite(etaSec) || etaSec <= 0.4) return ''
  const s = Math.ceil(etaSec)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}m${String(rem).padStart(2, '0')}s`
}

export const ExportProgressPill: React.FC<ExportProgressPillProps> = React.memo(({
  jobs,
  language,
  onCancelJob,
  onShowInFolder,
  onClearFinished
}) => {
  const ex = getExtraTranslations(language)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (jobs.length === 0) return null

  const running = jobs.find((j) => j.status === 'running')
  const queuedCount = jobs.filter((j) => j.status === 'queued').length
  const latest = running ?? jobs[0]
  const hasFinished = jobs.some((j) => j.status === 'done' || j.status === 'failed' || j.status === 'cancelled')

  const pct = Math.round(Math.max(0, Math.min(1, latest.progress)) * 100)
  const radius = 6
  const circ = 2 * Math.PI * radius
  const dashOffset = circ * (1 - Math.max(0.04, Math.min(1, latest.progress)))
  const etaStr = running ? formatEta(running.etaSec) : ''

  return (
    <div ref={wrapRef} className="export-pill-wrap">
      {running || queuedCount > 0 ? (
        <div className="export-pill running">
          <button
            type="button"
            className="export-pill-main"
            onClick={() => setOpen((v) => !v)}
            title={`${running?.filename ?? latest.filename} (${pct}%)`}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" className="export-ring-svg" aria-hidden="true">
              <circle cx="8" cy="8" r={radius} className="export-ring-bg" />
              <circle
                cx="8"
                cy="8"
                r={radius}
                className="export-ring-fg"
                strokeDasharray={circ}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <span className="mono export-pill-pct">{pct}%</span>
            {etaStr && <span className="mono export-pill-eta">{etaStr}</span>}
            {queuedCount > 0 && (
              <span className="mono export-pill-queued">+{queuedCount}</span>
            )}
          </button>
          {running && (
            <button
              type="button"
              className="export-pill-x"
              onClick={(e) => {
                e.stopPropagation()
                onCancelJob(running.jobId)
              }}
              title={ex.exportCancelJob}
            >
              ×
            </button>
          )}
        </div>
      ) : latest.status === 'done' ? (
        <div className="export-pill done">
          <button
            type="button"
            className="export-pill-main"
            onClick={() => onShowInFolder(latest.outputPath)}
            title={`${ex.exportShowInFolder}: ${latest.outputPath}`}
          >
            <span className="export-done-dot" />
            <span className="export-pill-label">{ex.exportShowInFolder}</span>
          </button>
          <button
            type="button"
            className="export-pill-x"
            onClick={() => setOpen((v) => !v)}
            title={ex.exportQueueTitle}
          >
            ▾
          </button>
        </div>
      ) : (
        <div className={`export-pill ${latest.status}`}>
          <button
            type="button"
            className="export-pill-main"
            onClick={() => setOpen((v) => !v)}
            title={latest.error || latest.filename}
          >
            <span className="export-pill-label">
              {latest.status === 'failed' ? ex.exportFailed : ex.exportCancelled}
            </span>
          </button>
          <button
            type="button"
            className="export-pill-x"
            onClick={() => onClearFinished()}
            title={ex.exportClearFinished}
          >
            ×
          </button>
        </div>
      )}

      {open && (
        <div className="export-queue-popover" role="dialog" aria-label={ex.exportQueueTitle}>
          <div className="export-queue-header">
            <span className="export-queue-title">{ex.exportQueueTitle}</span>
            {hasFinished && (
              <button
                type="button"
                className="tool-btn"
                style={{ height: 20, fontSize: 10, padding: '0 6px' }}
                onClick={() => {
                  onClearFinished()
                  if (!running && queuedCount === 0) setOpen(false)
                }}
              >
                {ex.exportClearFinished}
              </button>
            )}
          </div>
          <div className="export-queue-list">
            {jobs.map((job) => {
              const jobPct = Math.round(Math.max(0, Math.min(1, job.progress)) * 100)
              const jobEta = job.status === 'running' ? formatEta(job.etaSec) : ''
              const jobLufs = typeof job.measuredLufs === 'number' ? job.measuredLufs : job.loudnessLufs
              const statusText =
                job.status === 'queued'
                  ? ex.exportQueued
                  : job.status === 'running'
                    ? `${ex.exportRunning} ${jobPct}%${jobEta ? ` · ${jobEta}` : ''}`
                    : job.status === 'done'
                      ? `${ex.exportDone}${typeof jobLufs === 'number' ? ` · ${jobLufs.toFixed(1)} LUFS` : ''}${typeof job.truePeakDbtp === 'number' ? ` · ${job.truePeakDbtp.toFixed(1)} dBTP` : ''}`
                      : job.status === 'failed'
                        ? `${ex.exportFailed}${job.error ? `: ${job.error}` : ''}`
                        : ex.exportCancelled

              return (
                <div key={job.jobId} className={`export-queue-item ${job.status}`}>
                  <div className="export-queue-row">
                    <span className="export-queue-name" title={job.outputPath}>
                      {job.filename}
                    </span>
                    <div className="export-queue-actions">
                      {(job.status === 'running' || job.status === 'queued') && (
                        <button
                          type="button"
                          className="tool-btn"
                          style={{ height: 20, fontSize: 10, padding: '0 6px' }}
                          onClick={() => onCancelJob(job.jobId)}
                        >
                          {ex.exportCancelJob}
                        </button>
                      )}
                      {job.status === 'done' && (
                        <button
                          type="button"
                          className="tool-btn active"
                          style={{ height: 20, fontSize: 10, padding: '0 7px' }}
                          onClick={() => onShowInFolder(job.outputPath)}
                        >
                          {ex.exportShowInFolder}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="export-queue-meta mono">
                    <span>
                      {job.format.toUpperCase()}
                      {job.width > 0 && job.height > 0 ? ` · ${job.width}×${job.height}` : ''}
                      {job.encoder ? ` · ${job.encoder}` : ''}
                    </span>
                    <span>{statusText}</span>
                  </div>
                  {(job.status === 'running' || job.status === 'queued') && (
                    <div className="export-queue-bar">
                      <div className="export-queue-bar-fill" style={{ width: `${jobPct}%` }} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
})

ExportProgressPill.displayName = 'ExportProgressPill'
