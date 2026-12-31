// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StudioIcon } from '../components/Icons'
import { PromptTextInput } from '../components/PromptInput'
import type { AppLanguage } from '../i18n'
import { useStudioI18n, type StudioTranslationKey } from '../i18nStudio'
import { buildMediaUrl, type StudioAsset } from '../studio/studioTypes'
import { StageToolbar } from '../shell/StageToolbar'
import {
  filterImageHistory,
  formatImageHistoryModelLabel,
  IMAGE_HISTORY_CHANGED_EVENT,
  type ImageGeneratorFormSnapshot,
  type ImageHistoryEntry,
  type ImageHistoryTask
} from '../../../shared/imageHistoryModel'
import './ImageStage.css'

export interface ImageHistoryPanelProps {
  language: AppLanguage
  studioAssets: StudioAsset[]
  onNavigateToGenerator: (payload: { form?: ImageGeneratorFormSnapshot; assetId?: string }) => void
  onImportImageToTimeline?: (filePath: string) => Promise<void> | void
  onNotify: (msg: string, err?: boolean) => void
}

const TASK_LABEL_KEYS: Record<ImageHistoryTask, StudioTranslationKey> = {
  t2i: 'imgHistoryTaskT2i',
  edit: 'imgHistoryTaskEdit',
  inpaint: 'imgHistoryTaskInpaint',
  upscale: 'imgHistoryTaskUpscale'
}

export const ImageHistoryPanel: React.FC<ImageHistoryPanelProps> = ({
  language,
  studioAssets,
  onNavigateToGenerator,
  onImportImageToTimeline,
  onNotify
}) => {
  const { t } = useStudioI18n()
  const [items, setItems] = useState<ImageHistoryEntry[]>([])
  const [storageBackend, setStorageBackend] = useState<'sqlite' | 'json' | ''>('')
  const [taskFilter, setTaskFilter] = useState<'all' | ImageHistoryTask>('all')
  const [query, setQuery] = useState('')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [compareMode, setCompareMode] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [brokenPaths, setBrokenPaths] = useState<Set<string>>(new Set())
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const reload = useCallback(async () => {
    const api = window.directCut?.imageHistory
    if (!api) return
    try {
      const res = await api.list()
      if (res?.ok) {
        setItems(Array.isArray(res.items) ? res.items : [])
        if (res.backend) setStorageBackend(res.backend)
      }
    } catch {
      // Keep existing items on transient IPC failure.
    }
  }, [])

  useEffect(() => {
    void reload()
    const onChanged = () => void reload()
    window.addEventListener(IMAGE_HISTORY_CHANGED_EVENT, onChanged)
    return () => {
      window.removeEventListener(IMAGE_HISTORY_CHANGED_EVENT, onChanged)
      if (clearTimerRef.current) clearTimeout(clearTimerRef.current)
    }
  }, [reload])

  const filtered = useMemo(
    () => filterImageHistory(items, { task: taskFilter, query, favoriteOnly }),
    [favoriteOnly, items, query, taskFilter]
  )
  const active = filtered.find((item) => item.id === selectedId) || filtered[0] || null
  const assetInProject = Boolean(active && studioAssets.some((a) => a.id === active.assetId))

  const formatTime = (ts: number) => {
    const d = new Date(ts)
    return d.toLocaleString(language === 'zh-CN' ? 'zh-CN' : 'en-US', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  }

  const handleFavorite = async (item: ImageHistoryEntry) => {
    const api = window.directCut?.imageHistory
    if (!api) return
    const res = await api.setFavorite(item.id, !item.favorite)
    if (res?.ok) setItems(res.items || [])
  }

  const handleDelete = async (item: ImageHistoryEntry) => {
    const api = window.directCut?.imageHistory
    if (!api) return
    const res = await api.remove(item.id)
    if (res?.ok) {
      setItems(res.items || [])
      if (selectedId === item.id) setSelectedId('')
      setCompareMode(false)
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
    const res = await window.directCut?.imageHistory?.clear()
    if (res?.ok) {
      setItems([])
      setSelectedId('')
      setCompareMode(false)
    }
  }

  const handleCopyPrompt = async (item: ImageHistoryEntry) => {
    await window.directCut?.copyText?.(item.prompt)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  const markBroken = (path: string) => setBrokenPaths((prev) => new Set(prev).add(path))

  return (
    <div className="dc-stage-page ih-page" data-testid="stage-view-image-history">
      <StageToolbar
        testId="image-history-toolbar"
        left={
          <span className="img-lib-toolbar-info">
            <strong>{t('imgHistoryTitle')}</strong>
            <span className="img-lib-count-pill" data-testid="image-history-count">{t('imgHistoryCount', { count: items.length })}</span>
            {storageBackend && <span className="ih-storage-badge" data-testid="image-history-backend">{storageBackend.toUpperCase()}</span>}
          </span>
        }
        right={
          <div className="img-lib-toolbar-actions">
            <button type="button" className="tool-btn" data-testid="btn-image-history-refresh" onClick={() => void reload()}>
              <StudioIcon name="refresh" size={12} /> {t('imgHistoryRefreshBtn')}
            </button>
            <button type="button" className={`tool-btn ${confirmClear ? 'ih-danger-outline' : ''}`} data-testid="btn-image-history-clear" data-confirm={confirmClear ? '1' : '0'} disabled={items.length === 0} onClick={() => void handleClear()}>
              <StudioIcon name="trash" size={12} /> {confirmClear ? t('imgHistoryConfirmClearBtn') : t('imgHistoryClearBtn')}
            </button>
          </div>
        }
      />

      <div className="ih-body">
        <div className="ih-main">
          <div className="ih-filterbar">
            <div className="ih-search">
              <PromptTextInput data-testid="image-history-search" lang={language} value={query} placeholder={t('imgHistorySearchPlaceholder')} onChange={setQuery} />
            </div>
            <div className="ih-chips">
              <button type="button" className={`ih-chip ${taskFilter === 'all' ? 'is-active' : ''}`} data-testid="image-history-task" data-task-id="all" onClick={() => setTaskFilter('all')}>{t('imgHistoryFilterAll')}</button>
              {(['t2i', 'edit', 'inpaint', 'upscale'] as ImageHistoryTask[]).map((tk) => (
                <button key={tk} type="button" className={`ih-chip ${taskFilter === tk ? 'is-active' : ''}`} data-testid="image-history-task" data-task-id={tk} onClick={() => setTaskFilter(tk)}>
                  {t(TASK_LABEL_KEYS[tk])}
                </button>
              ))}
              <button type="button" className={`ih-chip ${favoriteOnly ? 'is-active' : ''}`} data-testid="btn-image-history-fav-only" aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly((v) => !v)}>
                <StudioIcon name="star" size={11} /> {t('imgHistoryFavOnlyBtn')}
              </button>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="img-lib-empty" data-testid="image-history-empty">
              <StudioIcon name="clock" size={28} />
              <p>{t('imgHistoryEmpty')}</p>
            </div>
          ) : (
            <div className="ih-grid" data-testid="image-history-grid">
              {filtered.map((item) => {
                const selected = active?.id === item.id
                return (
                  <article
                    key={item.id}
                    className={`ih-card ${selected ? 'is-selected' : ''}`}
                    data-testid="image-history-card"
                    data-history-id={item.id}
                    data-task={item.task}
                    onClick={() => {
                      setSelectedId(item.id)
                      setCompareMode(false)
                    }}
                  >
                    <div className="ih-thumb-wrap">
                      {!brokenPaths.has(item.outputPath) ? (
                        <img src={buildMediaUrl(item.outputPath)} alt={item.name} loading="lazy" onError={() => markBroken(item.outputPath)} />
                      ) : (
                        <div className="ih-missing-thumb"><StudioIcon name="landscape" size={22} /><span>{t('imgHistoryMissingFile')}</span></div>
                      )}
                      <span className={`ih-task-badge task-${item.task}`}>{t(TASK_LABEL_KEYS[item.task])}</span>
                      <button
                        type="button"
                        className={`ih-fav-star ${item.favorite ? 'is-on' : ''}`}
                        data-testid="image-history-fav"
                        data-history-id={item.id}
                        aria-pressed={item.favorite}
                        onClick={(event) => {
                          event.stopPropagation()
                          void handleFavorite(item)
                        }}
                      >
                        <StudioIcon name="star" size={13} />
                      </button>
                    </div>
                    <div className="ih-card-body">
                      <div className="ih-card-title" title={item.name}>{item.name}</div>
                      <div className="ih-card-prompt">{item.prompt || t('imgHistoryNoPrompt')}</div>
                      <div className="ih-card-meta">
                        <span>{item.width}×{item.height}</span>
                        {item.wallSec > 0 && (
                          <span className="ih-wall-pill" data-testid="image-history-wall-badge" data-sec={item.wallSec}>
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
          <div className="img-lib-footer-note">{t('imgHistoryNote')}</div>
        </div>

        <aside className="ih-detail" data-testid="image-history-detail">
          <div className="img-lib-detail-title">{t('imgHistoryDetailTitle')}</div>
          {active ? (
            <>
              {compareMode && active.sourceImagePath ? (
                <div className="ih-compare-pair" data-testid="image-history-compare-pair">
                  <div className="ih-compare-cell">
                    <img src={buildMediaUrl(active.sourceImagePath)} alt={t('imgHistoryOriginalLabel')} />
                    <span>{t('imgHistoryOriginalLabel')}</span>
                  </div>
                  <div className="ih-compare-cell">
                    <img src={buildMediaUrl(active.outputPath)} alt={t('imgHistoryResultLabel')} />
                    <span>{t('imgHistoryResultLabel')}</span>
                  </div>
                </div>
              ) : (
                <div className="ih-detail-preview">
                  {!brokenPaths.has(active.outputPath) ? (
                    <img data-testid="image-history-preview-img" src={buildMediaUrl(active.outputPath)} alt={active.name} onError={() => markBroken(active.outputPath)} />
                  ) : (
                    <div className="ih-missing-thumb"><StudioIcon name="landscape" size={26} /><span>{t('imgHistoryMissingFile')}</span></div>
                  )}
                </div>
              )}

              <div className="ih-detail-name">{active.name}</div>
              <div className="ih-detail-sub">{formatImageHistoryModelLabel(active.model)} · {formatTime(active.createdAt)}</div>

              <div className="ih-meta-grid">
                <span>{t('imgHistorySizeLabel')}: {active.width}×{active.height}</span>
                <span>{t('imgPromptRatioLabel')}: {active.aspectRatio}</span>
                {active.seed > 0 && <span>{t('imgHistorySeedLabel')}: {active.seed}</span>}
                {active.steps > 0 && <span>{t('imgHistoryStepsLabel')}: {active.steps}</span>}
                {active.wallSec > 0 && <span>{t('imgHistoryWallTimeLabel')}: {active.wallSec.toFixed(2)}s</span>}
              </div>

              <div className="img-lib-field-block">
                <label>{t('imgLibPromptLabel')}</label>
                <div className="ih-prompt-box" data-testid="image-history-prompt-text">{active.prompt || t('imgHistoryNoPrompt')}</div>
              </div>

              <div className="ih-detail-actions">
                <button
                  type="button"
                  className="btn btn-sm img-lib-primary-btn"
                  data-testid="btn-image-history-restore"
                  onClick={() => {
                    onNavigateToGenerator({ form: active.form })
                    onNotify(t('imgHistoryRestoredToast'), false)
                  }}
                >
                  <StudioIcon name="return" size={12} /> {t('imgHistoryRestoreBtn')}
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="btn-image-history-view-asset"
                  disabled={!assetInProject}
                  title={!assetInProject ? t('imgHistoryAssetGoneHint') : undefined}
                  onClick={() => onNavigateToGenerator({ assetId: active.assetId })}
                >
                  <StudioIcon name="eye" size={11} /> {t('imgHistoryViewAssetBtn')}
                </button>
                {active.sourceImagePath && (
                  <button
                    type="button"
                    className={`btn btn-xs ${compareMode ? 'ih-active-outline' : ''}`}
                    data-testid="btn-image-history-compare"
                    aria-pressed={compareMode}
                    onClick={() => setCompareMode((v) => !v)}
                  >
                    <StudioIcon name="scale" size={11} /> {compareMode ? t('imgHistoryExitCompareBtn') : t('imgHistoryCompareBtn')}
                  </button>
                )}
                <div className="ih-btn-pair">
                  <button type="button" className="btn btn-xs" data-testid="btn-image-history-copy-prompt" onClick={() => void handleCopyPrompt(active)}>
                    <StudioIcon name="clipboard" size={11} /> {copied ? t('imgPromptCopiedBtn') : t('imgHistoryCopyPromptBtn')}
                  </button>
                  <button type="button" className={`btn btn-xs ${active.favorite ? 'ih-active-outline' : ''}`} data-testid="btn-image-history-fav-toggle" aria-pressed={active.favorite} onClick={() => void handleFavorite(active)}>
                    <StudioIcon name="star" size={11} /> {active.favorite ? t('imgHistoryUnfavBtn') : t('imgHistoryFavBtn')}
                  </button>
                </div>
                {onImportImageToTimeline && (
                  <button type="button" className="btn btn-xs" data-testid="btn-image-history-timeline" onClick={() => void onImportImageToTimeline(active.outputPath)}>
                    <StudioIcon name="film" size={11} /> {t('imgHistoryToTimelineBtn')}
                  </button>
                )}
                <button type="button" className="btn btn-xs ih-danger-btn" data-testid="btn-image-history-delete" onClick={() => void handleDelete(active)}>
                  <StudioIcon name="trash" size={11} /> {t('imgHistoryDeleteBtn')}
                </button>
                {!assetInProject && <div className="img-lib-field-hint">{t('imgHistoryAssetGoneHint')}</div>}
              </div>
            </>
          ) : (
            <div className="img-lib-field-hint">{t('imgHistoryEmpty')}</div>
          )}
        </aside>
      </div>
    </div>
  )
}
