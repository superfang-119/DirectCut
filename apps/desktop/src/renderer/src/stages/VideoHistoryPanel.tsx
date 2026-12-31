// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StudioIcon } from '../components/Icons'
import { PromptTextInput } from '../components/PromptInput'
import type { AppLanguage } from '../i18n'
import { useStudioI18n } from '../i18nStudio'
import { buildMediaUrl } from '../studio/studioTypes'
import { StageToolbar } from '../shell/StageToolbar'
import {
  filterVideoHistory,
  formatVideoEngineLabel,
  VIDEO_HISTORY_CHANGED_EVENT,
  VIDEO_TASK_MODES,
  type VideoGeneratorFormSnapshot,
  type VideoHistoryEntry,
  type VideoHistoryTaskFilter
} from '../../../shared/videoHistoryModel'
import { modeLabelKeyFor } from './videoStageTypes'

export interface VideoHistoryPanelProps {
  language: AppLanguage
  onNavigateToGenerator: (payload: { form: VideoGeneratorFormSnapshot }) => void
  onOpenWorkbench?: (shotId: string) => void
  onSendVideoToTimeline?: (filePath: string) => Promise<void> | void
  onNotify: (msg: string, err?: boolean) => void
}

export const VideoHistoryPanel: React.FC<VideoHistoryPanelProps> = ({
  language,
  onNavigateToGenerator,
  onOpenWorkbench,
  onSendVideoToTimeline,
  onNotify
}) => {
  const { t } = useStudioI18n()
  const [items, setItems] = useState<VideoHistoryEntry[]>([])
  const [storageBackend, setStorageBackend] = useState<'sqlite' | 'json' | ''>('')
  const [taskFilter, setTaskFilter] = useState<VideoHistoryTaskFilter>('all')
  const [query, setQuery] = useState('')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [copied, setCopied] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const reload = useCallback(async () => {
    const api = window.directCut?.videoHistory
    if (!api) return
    try {
      const res = await api.list()
      if (res?.ok) {
        setItems(Array.isArray(res.items) ? res.items : [])
        if (res.backend) setStorageBackend(res.backend)
      }
    } catch {
      // Keep current list on transient IPC failure.
    }
  }, [])

  useEffect(() => {
    void reload()
    const onChanged = () => void reload()
    window.addEventListener(VIDEO_HISTORY_CHANGED_EVENT, onChanged)
    return () => {
      window.removeEventListener(VIDEO_HISTORY_CHANGED_EVENT, onChanged)
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current)
    }
  }, [reload])

  const filtered = useMemo(
    () => filterVideoHistory(items, { task: taskFilter, query, favoriteOnly }),
    [favoriteOnly, items, query, taskFilter]
  )
  const active = filtered.find((item) => item.id === selectedId) || filtered[0] || null

  const formatTime = (ts: number) => {
    const d = new Date(ts)
    return d.toLocaleString(language === 'zh-CN' ? 'zh-CN' : 'en-US', {
      hour12: false,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  }

  const handleFavorite = async (item: VideoHistoryEntry) => {
    const api = window.directCut?.videoHistory
    if (!api) return
    const res = await api.setFavorite(item.id, !item.favorite)
    if (res?.ok) setItems(res.items || [])
  }

  const handleDelete = async (item: VideoHistoryEntry) => {
    const api = window.directCut?.videoHistory
    if (!api) return
    const res = await api.remove(item.id)
    if (res?.ok) {
      setItems(res.items || [])
      if (selectedId === item.id) setSelectedId('')
    }
  }

  const handleClear = async () => {
    if (!confirmClear) {
      setConfirmClear(true)
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current)
      clearTimerRef.current = setTimeout(() => setConfirmClear(false), 3500)
      return
    }
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current)
    setConfirmClear(false)
    const res = await window.directCut?.videoHistory?.clear()
    if (res?.ok) {
      setItems([])
      setSelectedId('')
    }
  }

  const handleCopyPrompt = async (item: VideoHistoryEntry) => {
    await window.directCut?.copyText?.(item.prompt)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="dc-stage-page ih-page vid-lib-page" data-testid="stage-view-video-history">
      <StageToolbar
        testId="video-history-toolbar"
        left={
          <span className="img-lib-toolbar-info">
            <strong>{t('videoHistoryTitle')}</strong>
            <span className="img-lib-count-pill" data-testid="video-history-count">{t('videoHistoryCount', { count: items.length })}</span>
            {storageBackend && <span className="ih-storage-badge" data-testid="video-history-backend">{storageBackend.toUpperCase()}</span>}
          </span>
        }
        right={
          <div className="img-lib-toolbar-actions">
            <button type="button" className="tool-btn" data-testid="btn-video-history-refresh" onClick={() => void reload()}>
              <StudioIcon name="refresh" size={12} /> {t('videoHistoryRefreshBtn')}
            </button>
            <button
              type="button"
              className={`tool-btn ${confirmClear ? 'ih-danger-outline' : ''}`}
              data-testid="btn-video-history-clear"
              data-confirm={confirmClear ? '1' : '0'}
              disabled={items.length === 0}
              onClick={() => void handleClear()}
            >
              <StudioIcon name="trash" size={12} /> {confirmClear ? t('videoHistoryConfirmClearBtn') : t('videoHistoryClearBtn')}
            </button>
          </div>
        }
      />

      <div className="ih-body">
        <div className="ih-main">
          <div className="ih-filterbar">
            <div className="ih-search">
              <PromptTextInput
                data-testid="video-history-search"
                lang={language}
                value={query}
                placeholder={t('videoHistorySearchPlaceholder')}
                onChange={setQuery}
              />
            </div>
            <div className="ih-chips">
              <button
                type="button"
                className={`ih-chip ${taskFilter === 'all' ? 'is-active' : ''}`}
                data-testid="video-history-task"
                data-task-id="all"
                onClick={() => setTaskFilter('all')}
              >
                {t('videoHistoryFilterAll')}
              </button>
              {VIDEO_TASK_MODES.map((tk) => (
                <button
                  key={tk}
                  type="button"
                  className={`ih-chip ${taskFilter === tk ? 'is-active' : ''}`}
                  data-testid="video-history-task"
                  data-task-id={tk}
                  onClick={() => setTaskFilter(tk)}
                >
                  {t(modeLabelKeyFor(tk))}
                </button>
              ))}
              <button
                type="button"
                className={`ih-chip ${favoriteOnly ? 'is-active' : ''}`}
                data-testid="btn-video-history-fav-only"
                aria-pressed={favoriteOnly}
                onClick={() => setFavoriteOnly((v) => !v)}
              >
                <StudioIcon name="star" size={11} /> {t('videoHistoryFavOnlyBtn')}
              </button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="img-lib-empty" data-testid="video-history-empty">
              <StudioIcon name="clock" size={28} />
              <p>{t('videoHistoryEmpty')}</p>
            </div>
          ) : (
            <div className="ih-grid" data-testid="video-history-grid">
              {filtered.map((item) => {
                const selected = active?.id === item.id
                return (
                  <article
                    key={item.id}
                    className={`ih-card ${selected ? 'is-selected' : ''}`}
                    data-testid="video-history-card"
                    data-history-id={item.id}
                    data-task={item.task}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <div className="ih-thumb-wrap" style={{ position: 'relative' }}>
                      <video className="vid-card-media" src={buildMediaUrl(item.outputPath)} muted preload="metadata" />
                      <span className="ih-task-badge">{t(modeLabelKeyFor(item.task))}</span>
                      <button
                        type="button"
                        className={`ih-fav-star ${item.favorite ? 'is-on' : ''}`}
                        data-testid="video-history-fav"
                        data-history-id={item.id}
                        aria-pressed={item.favorite}
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleFavorite(item)
                        }}
                      >
                        <StudioIcon name="star" size={13} />
                      </button>
                    </div>
                    <div className="ih-card-body">
                      <div className="ih-card-title" title={item.name}>{item.name}</div>
                      <div className="ih-card-prompt">{item.prompt || t('videoHistoryNoPrompt')}</div>
                      <div className="ih-card-meta">
                        <span>{item.durationSec.toFixed(1)}s</span>
                        {item.wallSec > 0 && (
                          <span className="ih-wall-pill" data-testid="video-history-wall-badge" data-sec={item.wallSec}>
                            {item.wallSec.toFixed(2)}s
                          </span>
                        )}
                        <span>{formatTime(item.createdAt)}</span>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
          <div className="img-lib-footer-note">{t('videoHistoryNote')}</div>
        </div>

        <aside className="ih-detail" data-testid="video-history-detail">
          <div className="img-lib-detail-title">{t('videoHistoryDetailTitle')}</div>
          {active ? (
            <>
              <div className="ih-detail-preview">
                <video
                  key={active.outputPath}
                  controls
                  data-testid="video-history-preview-video"
                  src={buildMediaUrl(active.outputPath)}
                />
              </div>
              <div className="ih-detail-name">{active.name}</div>
              <div className="ih-detail-sub">{formatVideoEngineLabel(active.model)} · {t(modeLabelKeyFor(active.task))} · {formatTime(active.createdAt)}</div>
              <div className="ih-meta-grid">
                <span>{t('videoHistorySizeLabel')}: {active.width}×{active.height}</span>
                <span>{t('videoHistoryRatioLabel')}: {active.aspectRatio}</span>
                <span>{t('videoHistoryDurationLabel')}: {active.durationSec.toFixed(2)}s</span>
                {active.seed > 0 && <span>{t('videoHistorySeedLabel')}: {active.seed}</span>}
                {active.steps > 0 && <span>{t('videoHistoryStepsLabel')}: {active.steps}</span>}
                {active.wallSec > 0 && <span>{t('videoHistoryWallTimeLabel')}: {active.wallSec.toFixed(2)}s</span>}
              </div>
              <div className="img-lib-field-block">
                <label>{t('videoPromptLabel')}</label>
                <div className="ih-prompt-box" data-testid="video-history-prompt-text">{active.prompt || t('videoHistoryNoPrompt')}</div>
              </div>
              <div className="ih-detail-actions">
                <button
                  type="button"
                  className="btn btn-sm uxsa-btn-strong"
                  data-testid="btn-video-history-restore"
                  onClick={() => {
                    onNavigateToGenerator({ form: active.form })
                    onNotify(t('videoHistoryRestoredToast'), false)
                  }}
                >
                  <StudioIcon name="return" size={12} /> {t('videoHistoryRestoreBtn')}
                </button>
                <div className="ih-btn-pair">
                  <button type="button" className="btn btn-xs" data-testid="btn-video-history-copy-prompt" onClick={() => void handleCopyPrompt(active)}>
                    <StudioIcon name="clipboard" size={11} /> {copied ? t('videoCopiedBtn') : t('videoHistoryCopyPromptBtn')}
                  </button>
                  <button
                    type="button"
                    className={`btn btn-xs ${active.favorite ? 'ih-active-outline' : ''}`}
                    data-testid="btn-video-history-fav-toggle"
                    aria-pressed={active.favorite}
                    onClick={() => void handleFavorite(active)}
                  >
                    <StudioIcon name="star" size={11} /> {active.favorite ? t('videoHistoryUnfavBtn') : t('videoHistoryFavBtn')}
                  </button>
                </div>
                {onSendVideoToTimeline && (
                  <button type="button" className="btn btn-xs" data-testid="btn-video-history-timeline" onClick={() => void onSendVideoToTimeline(active.outputPath)}>
                    <StudioIcon name="film" size={11} /> {t('videoHistoryToTimelineBtn')}
                  </button>
                )}
                {active.shotId && onOpenWorkbench && (
                  <button type="button" className="btn btn-xs" data-testid="btn-video-history-workbench" onClick={() => onOpenWorkbench(active.shotId)}>
                    <StudioIcon name="clapper" size={11} /> {t('videoHistoryWorkbenchBtn')}
                  </button>
                )}
                <button type="button" className="btn btn-xs ih-danger-btn" data-testid="btn-video-history-delete" onClick={() => void handleDelete(active)}>
                  <StudioIcon name="trash" size={11} /> {t('videoHistoryDeleteBtn')}
                </button>
              </div>
            </>
          ) : (
            <div className="img-lib-field-hint">{t('videoHistoryEmpty')}</div>
          )}
        </aside>
      </div>
    </div>
  )
}
