// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useMemo, useState } from 'react'
import type { ProjectImportReport } from '../../../preload/index.d'
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { AppLanguage } from '../i18n'
import type { Project } from '../types/project'
import {
  groupImportWarnings,
  resolveImportWarningLocation,
  type ImportWarningLocation
} from './capcutInterchangeModel'

export interface ProjectImportReportModalProps {
  report: ProjectImportReport
  project: Project
  language: AppLanguage
  onClose: () => void
  onLocate: (location: ImportWarningLocation) => Promise<boolean> | boolean
}

const FEATURE_LABELS: Record<string, { zh: string; en: string }> = {
  videos: { zh: '视频素材', en: 'Video materials' },
  audios: { zh: '音频素材', en: 'Audio materials' },
  texts: { zh: '文本素材', en: 'Text materials' },
  plain_text: { zh: '纯文本映射', en: 'Plain text fallback' },
  text_range_styles: { zh: '文本局部样式', en: 'Text range styles' },
  material_animations: { zh: '文字动画', en: 'Text animations' },
  common_keyframes: { zh: '公共关键帧', en: 'Common keyframes' },
  transitions: { zh: '转场', en: 'Transitions' },
  masks: { zh: '蒙版', en: 'Masks' },
  common_masks: { zh: '蒙版引用', en: 'Mask references' },
  audio_fades: { zh: '音频淡化', en: 'Audio fades' },
  speed: { zh: '速度曲线', en: 'Speed curves' },
  video_effects: { zh: '视频特效', en: 'Video effects' },
  effects: { zh: '效果材料', en: 'Effect materials' },
  filters: { zh: '滤镜', en: 'Filters' },
  segment_duration: { zh: '片段时长', en: 'Segment duration' },
  opacity: { zh: '不透明度', en: 'Opacity' },
  path_recovery: { zh: '路径恢复', en: 'Path recovery' },
  other: { zh: '其他', en: 'Other' }
}

export const ProjectImportReportModal: React.FC<ProjectImportReportModalProps> = ({
  report,
  project,
  language,
  onClose,
  onLocate
}) => {
  const zh = language === 'zh-CN'
  const dialogRef = useDialogA11y(true, onClose)
  const [lastLocated, setLastLocated] = useState<ImportWarningLocation | null>(null)
  const [locateError, setLocateError] = useState<string | null>(null)
  const [locating, setLocating] = useState(false)

  const groups = useMemo(() => groupImportWarnings(report.warnings), [report.warnings])
  const missingCount = report.missingAssets?.length ?? 0
  const degradedCount = report.degradedCount ?? report.warnings?.length ?? 0
  const rawPreservedCount = report.rawPreservedCount ?? 0

  const stats: Array<{ key: string; label: string; value: string | number }> = [
    { key: 'assetCount', label: zh ? '素材' : 'Assets', value: report.assetCount },
    { key: 'clipCount', label: zh ? '片段' : 'Clips', value: report.clipCount },
    { key: 'captionCount', label: zh ? '字幕' : 'Captions', value: report.captionCount },
    { key: 'missingCount', label: zh ? '缺失素材' : 'Missing assets', value: missingCount },
    { key: 'degradedCount', label: zh ? '降级项' : 'Degraded items', value: degradedCount },
    { key: 'rawPreservedCount', label: zh ? '原文保留字段' : 'Raw-preserved fields', value: rawPreservedCount }
  ]

  const featureLabel = (feature: string): string => {
    const item = FEATURE_LABELS[feature]
    return item ? (zh ? item.zh : item.en) : feature
  }

  const handleLocate = async (location: ImportWarningLocation | null): Promise<void> => {
    if (!location || locating) return
    setLocating(true)
    setLocateError(null)
    try {
      const ok = await onLocate(location)
      if (ok) {
        setLastLocated(location)
      } else {
        setLastLocated(null)
        setLocateError(
          zh
            ? `定位失败：原生播放头未确认定位到 ${location.timeSec.toFixed(2)}s`
            : `Locate failed: native playback did not confirm seek to ${location.timeSec.toFixed(2)}s`
        )
      }
    } catch (err) {
      setLastLocated(null)
      setLocateError(
        `${zh ? '定位异常' : 'Locate error'}: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      setLocating(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="project-import-report-title"
        data-testid="project-import-report-modal"
        className="modal-sheet project-import-report-modal"
      >
        <div className="project-import-report-head">
          <div>
            <h3 id="project-import-report-title" className="project-import-report-title">
              {zh ? '剪映草稿导入报告' : 'CapCut / JianYing Import Report'}
            </h3>
            <div
              className="project-import-report-meta mono"
              data-testid="project-import-report-meta"
              data-variant={report.variant ?? ''}
              data-app-version={report.appVersion ?? ''}
            >
              {zh ? '来源版本' : 'Source variant'}: {report.variant || '—'} · {zh ? 'App 版本' : 'App version'}: {report.appVersion || '—'}
              {report.sourceFile ? ` · ${report.sourceFile}` : ''}
            </div>
          </div>
          <button
            type="button"
            className="tool-btn"
            data-testid="project-import-report-close"
            aria-label={zh ? '关闭导入报告' : 'Close import report'}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="project-import-report-stats" data-testid="project-import-report-summary">
          {stats.map((s) => (
            <div key={s.key} className="project-import-report-stat" data-stat={s.key}>
              <span className="project-import-report-stat-label">{s.label}</span>
              <strong className="project-import-report-stat-value mono">{s.value}</strong>
            </div>
          ))}
        </div>

        <div
          className="mono"
          data-testid="project-import-report-encryption"
          data-l0={report.encryption?.l0 ?? ''}
          data-l1={report.encryption?.l1 ?? ''}
          data-l2={report.encryption?.l2 ?? ''}
          data-l3={report.encryption?.l3 ?? ''}
          style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}
        >
          {zh ? '回读分级' : 'Readback levels'}: L0={report.encryption?.l0 ?? '—'} · L1={report.encryption?.l1 ?? '—'} · L2={report.encryption?.l2 ?? 'unpaired'} · L3={report.encryption?.l3 ?? 'unverified'}
        </div>
        {report.featureMatrix && Object.keys(report.featureMatrix).length > 0 && (
          <div
            data-testid="project-import-report-feature-matrix"
            data-feature-count={Object.keys(report.featureMatrix).length}
            style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 6 }}
          >
            {zh ? '能力矩阵状态' : 'Feature matrix status'}: {Object.entries(report.featureMatrix).map(([k, v]) => `${k}=${String(v)}`).slice(0, 8).join(' · ')}
            {Object.keys(report.featureMatrix).length > 8 ? ` … (+${Object.keys(report.featureMatrix).length - 8})` : ''}
          </div>
        )}
        {(report.otherTimelines?.length ?? 0) > 0 && (
          <div data-testid="project-import-report-other-timelines" data-other-count={report.otherTimelines?.length ?? 0} style={{ fontSize: 12, color: '#f5c542', marginBottom: 6 }}>
            {zh ? `未导入的其他时间线（${report.otherTimelines?.length}）` : `Other timelines not imported (${report.otherTimelines?.length})`}: {report.otherTimelines?.map((t) => t.name || t.id || '').filter(Boolean).join(', ')}
          </div>
        )}

        {missingCount > 0 && (
          <div className="project-import-report-missing">
            <strong>{zh ? '缺失素材路径' : 'Missing asset paths'}</strong>
            <ul>
              {report.missingAssets.map((p, i) => (
                <li key={`${p}-${i}`} className="mono">{p}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="project-import-report-warnings" data-testid="project-import-report-warnings">
          <div className="project-import-report-section-head">
            <span>{zh ? '按功能分组的降级与提示' : 'Warnings grouped by feature'}</span>
            <span className="mono">{groups.length}</span>
          </div>
          {groups.length === 0 ? (
            <div className="project-import-report-empty" data-testid="project-import-report-empty">
              {zh ? '导入过程中没有降级警告。' : 'No degradation warnings were reported during import.'}
            </div>
          ) : (
            groups.map((group) => (
              <section
                key={group.feature}
                className="project-import-report-group"
                data-feature={group.feature}
                data-testid={`import-report-group-${group.feature}`}
                aria-label={featureLabel(group.feature)}
              >
                <header className="project-import-report-group-head">
                  <span>{featureLabel(group.feature)}</span>
                  <code className="mono">{group.feature}</code>
                  <span className="mono project-import-report-group-count">{group.warnings.length}</span>
                </header>
                {group.warnings.map((w, idx) => {
                  const loc = resolveImportWarningLocation(
                    { segmentId: w.segmentId, materialId: w.materialId },
                    project
                  )
                  const locateHint = loc
                    ? loc.kind === 'clip'
                      ? zh
                        ? `选择片段并跳转到 ${loc.timeSec.toFixed(2)}s`
                        : `Select clip and seek to ${loc.timeSec.toFixed(2)}s`
                      : zh
                        ? `跳转到字幕起点 ${loc.timeSec.toFixed(2)}s`
                        : `Seek to caption start ${loc.timeSec.toFixed(2)}s`
                    : zh
                      ? '该警告未关联当前时间线中可定位的片段或字幕'
                      : 'This warning has no matching clip or caption on the current timeline'
                  return (
                    <div
                      key={`${w.code}-${w.segmentId}-${idx}`}
                      className="project-import-report-warning"
                      data-warning-code={w.code}
                      data-segment-id={w.segmentId}
                      data-material-id={w.materialId}
                    >
                      <div className="project-import-report-warning-top">
                        <code className="mono project-import-report-code">{w.code}</code>
                        <span className={`project-import-report-raw-badge${w.rawPreserved ? ' is-raw' : ''}`}>
                          rawPreserved: {String(w.rawPreserved)}
                        </span>
                      </div>
                      <div className="project-import-report-message">{w.message}</div>
                      <div className="project-import-report-ids mono">
                        <span>segmentId: {w.segmentId || '—'}</span>
                        <span>materialId: {w.materialId || '—'}</span>
                      </div>
                      <div className="project-import-report-warning-actions">
                        <button
                          type="button"
                          className="tool-btn mono"
                          data-testid="import-report-locate-btn"
                          data-locatable={loc ? 'true' : 'false'}
                          data-locate-kind={loc?.kind ?? ''}
                          data-locate-time={loc ? String(loc.timeSec) : ''}
                          disabled={!loc || locating}
                          title={locateHint}
                          aria-label={`${zh ? '定位警告' : 'Locate warning'} ${w.code} — ${locateHint}`}
                          onClick={() => void handleLocate(loc)}
                        >
                          {zh ? '定位' : 'Locate'}
                        </button>
                        {!loc && <span className="project-import-report-unlocatable">{locateHint}</span>}
                      </div>
                    </div>
                  )
                })}
              </section>
            ))
          )}
        </div>

        {locateError && (
          <div
            className="project-import-report-locate-error"
            data-testid="project-import-report-locate-error"
            role="alert"
            style={{ fontSize: 11.5, padding: '7px 10px', borderRadius: 6, border: '1px solid rgba(239, 83, 80, 0.55)', color: 'var(--text)' }}
          >
            {locateError}
          </div>
        )}

        {lastLocated && (
          <div
            className="project-import-report-located"
            data-testid="project-import-report-located"
            data-kind={lastLocated.kind}
            data-time={lastLocated.timeSec}
            role="status"
            aria-live="polite"
          >
            {lastLocated.kind === 'clip'
              ? zh
                ? `已选择片段 ${lastLocated.clipId} 并定位到 ${lastLocated.timeSec.toFixed(2)}s`
                : `Selected clip ${lastLocated.clipId} and sought to ${lastLocated.timeSec.toFixed(2)}s`
              : zh
                ? `已定位到字幕 ${lastLocated.captionId} 的起点 ${lastLocated.timeSec.toFixed(2)}s`
                : `Sought to caption ${lastLocated.captionId} at ${lastLocated.timeSec.toFixed(2)}s`}
          </div>
        )}

        <div className="project-import-report-footer">
          <span className="project-import-report-note">
            {zh ? '提示：点击定位后按 Esc 关闭报告可回到时间线查看。' : 'Tip: press Esc after locating to return to the timeline view.'}
          </span>
          <button type="button" className="pill-btn prominent" data-testid="project-import-report-done" onClick={onClose}>
            {zh ? '完成' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  )
}
