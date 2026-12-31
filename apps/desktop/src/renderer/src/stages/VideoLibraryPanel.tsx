// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useMemo, useState } from 'react'
import { StudioIcon } from '../components/Icons'
import { PromptTextInput } from '../components/PromptInput'
import type { AppLanguage } from '../i18n'
import { useStudioI18n } from '../i18nStudio'
import { buildMediaUrl } from '../studio/studioTypes'
import { StageToolbar } from '../shell/StageToolbar'
import { buildVideoFormSnapshot, VIDEO_TASK_MODES, type VideoGeneratorFormSnapshot, type VideoTaskMode } from '../../../shared/videoHistoryModel'
import { collectVideoLibraryItems, filterVideoLibraryItems, type VideoLibraryQuery } from '../../../shared/videoLibraryModel'
import type { StudioWorkspaceController } from './useStudioWorkspace'
import { buildVideoFormFromShot, modeLabelKeyFor } from './videoStageTypes'

export interface VideoLibraryPanelProps {
  language: AppLanguage
  studio: StudioWorkspaceController
  onRestoreForm: (form: VideoGeneratorFormSnapshot) => void
  onSendVideoToTimeline?: (filePath: string) => Promise<void> | void
  onNotify: (msg: string, err?: boolean) => void
}

const VIDEO_MODE_OPTIONS: VideoTaskMode[] = VIDEO_TASK_MODES

export const VideoLibraryPanel: React.FC<VideoLibraryPanelProps> = ({
  language,
  studio,
  onRestoreForm,
  onSendVideoToTimeline,
  onNotify
}) => {
  const { t } = useStudioI18n()
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'all' | VideoTaskMode>('all')
  const [source, setSource] = useState<VideoLibraryQuery['source']>('all')
  const [sort, setSort] = useState<VideoLibraryQuery['sort']>('recent')
  const [selectedKey, setSelectedKey] = useState('')

  const allItems = useMemo(() => collectVideoLibraryItems(studio.shots, studio.assets), [studio.assets, studio.shots])
  const filtered = useMemo(
    () => filterVideoLibraryItems(allItems, { query, mode, source, sort }),
    [allItems, mode, query, sort, source]
  )
  const active = filtered.find((item) => item.key === selectedKey) || filtered[0] || null

  const handleRestore = () => {
    if (!active) return
    const shot = active.shotId ? studio.shots.find((s) => s.id === active.shotId) : undefined
    const form: VideoGeneratorFormSnapshot = shot
      ? buildVideoFormFromShot(shot)
      : buildVideoFormSnapshot({
          name: active.title,
          prompt: active.prompt,
          mode: active.mode === 'imported' ? 'i2va' : active.mode,
          durationSec: active.durationSec > 0 ? active.durationSec : 3
        })
    onRestoreForm(form)
    onNotify(t('videoLibBackToCreateHint'), false)
  }

  return (
    <div className="dc-stage-page img-lib-page vid-lib-page" data-testid="stage-view-video-library">
      <StageToolbar
        testId="video-library-toolbar"
        left={
          <span className="img-lib-toolbar-info">
            <strong>{t('videoLibTitle')}</strong>
            <span className="img-lib-count-pill" data-testid="video-lib-count">{t('videoLibCount', { count: filtered.length })}</span>
          </span>
        }
        right={
          <div className="img-lib-toolbar-actions">
            <button type="button" className="tool-btn" data-testid="btn-video-lib-refresh" onClick={() => void studio.refreshState()}>
              <StudioIcon name="refresh" size={12} /> {t('videoHistoryRefreshBtn')}
            </button>
          </div>
        }
      />
      <div className="img-lib-body">
        <div className="img-lib-main">
          <div className="img-lib-filterbar">
            <div className="img-lib-search">
              <PromptTextInput
                data-testid="video-lib-search"
                lang={language}
                value={query}
                placeholder={t('videoLibSearchPlaceholder')}
                onChange={setQuery}
              />
            </div>
            <select className="select" data-testid="video-lib-mode-select" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="all">{t('videoLibModeAll')}</option>
              {VIDEO_MODE_OPTIONS.map((m) => (
                <option key={m} value={m}>{t(modeLabelKeyFor(m))}</option>
              ))}
            </select>
            <select className="select" data-testid="video-lib-source-select" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
              <option value="all">{t('videoLibSourceAll')}</option>
              <option value="generated">{t('videoLibSourceGenerated')}</option>
              <option value="imported">{t('videoLibSourceImported')}</option>
            </select>
            <select className="select" data-testid="video-lib-sort-select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="recent">{t('videoLibSortRecent')}</option>
              <option value="duration">{t('videoLibSortDuration')}</option>
              <option value="wall">{t('videoLibSortWall')}</option>
            </select>
          </div>

          {filtered.length === 0 ? (
            <div className="img-lib-empty" data-testid="video-lib-empty">
              <StudioIcon name="film" size={28} />
              <p>{t('videoLibEmpty')}</p>
            </div>
          ) : (
            <div className="img-lib-grid" data-testid="video-lib-grid">
              {filtered.map((item) => {
                const selected = active?.key === item.key
                return (
                  <article
                    key={item.key}
                    className={`img-lib-card ${selected ? 'is-selected' : ''}`}
                    data-testid="video-lib-card"
                    data-item-key={item.key}
                    data-source={item.source}
                    onClick={() => setSelectedKey(item.key)}
                  >
                    <div className="img-lib-thumb-wrap" style={{ position: 'relative' }}>
                      <video className="vid-thumb-video" src={buildMediaUrl(item.outputPath)} muted preload="metadata" />
                      {item.wallSec > 0 && (
                        <span className="vid-corner-badge vid-corner-bottom-right" style={{ bottom: 5, right: 5 }} data-testid="video-lib-wall-badge" data-wall-sec={item.wallSec}>
                          {item.wallSec.toFixed(2)}s
                        </span>
                      )}
                    </div>
                    <div className="img-lib-card-body">
                      <div className="img-lib-card-title-row">
                        <strong title={item.title}>{item.title}</strong>
                        <span className="img-lib-kind-badge">
                          {item.mode === 'imported' ? t('videoLibImportedMode') : t(modeLabelKeyFor(item.mode))}
                        </span>
                      </div>
                      <div className="img-lib-card-meta">
                        <span>{item.width > 0 ? `${item.width}×${item.height}` : '-'}</span>
                        <span>{item.durationSec.toFixed(1)}s</span>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
          <div className="img-lib-footer-note">{t('videoHistoryNote')}</div>
        </div>

        <aside className="img-lib-detail" data-testid="video-lib-detail">
          <div className="img-lib-detail-title">{t('videoLibDetailTitle')}</div>
          {active ? (
            <>
              <div className="img-lib-detail-preview">
                <video key={active.outputPath} controls src={buildMediaUrl(active.outputPath)} data-testid="video-lib-preview-video" />
              </div>
              <div className="img-lib-detail-name">{active.title}</div>
              <div className="img-lib-detail-path">{active.outputPath}</div>
              <div className="ih-meta-grid">
                <span>{t('videoLibSourceLabel')}: {active.source === 'generated' ? t('videoLibSourceGeneratedLabel') : t('videoLibSourceImportedLabel')}</span>
                <span>{t('videoHistorySizeLabel')}: {active.width}×{active.height}</span>
                <span>{t('videoHistoryDurationLabel')}: {active.durationSec.toFixed(2)}s</span>
                {active.wallSec > 0 && <span>{t('videoHistoryWallTimeLabel')}: {active.wallSec.toFixed(2)}s</span>}
              </div>
              <div className="img-lib-field-block">
                <label>{t('videoPromptLabel')}</label>
                <div className="img-lib-prompt-text" data-testid="video-lib-prompt-text">{active.prompt || t('videoHistoryNoPrompt')}</div>
              </div>
              <div className="img-lib-detail-actions">
                <button
                  type="button"
                  className="btn btn-sm uxsa-btn-strong"
                  data-testid="btn-video-lib-to-timeline"
                  onClick={() => {
                    if (onSendVideoToTimeline) void onSendVideoToTimeline(active.outputPath)
                  }}
                >
                  <StudioIcon name="film" size={12} /> {t('videoLibToTimelineBtn')}
                </button>
                <button type="button" className="btn btn-xs" data-testid="btn-video-lib-restore" onClick={handleRestore}>
                  <StudioIcon name="return" size={11} /> {t('videoLibRestoreBtn')}
                </button>
                {active.shotId && (
                  <button
                    type="button"
                    className="btn btn-xs"
                    data-testid="btn-video-lib-refine"
                    onClick={() => void studio.runAction('refine_shot', { shotId: active.shotId, tier: 'balanced_latent_up', async: true }, t('videoRefineSubmittedToast'), false)}
                  >
                    <StudioIcon name="spark" size={11} /> {t('videoLibRefineBtn')}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="btn-video-lib-upscale"
                  onClick={() => {
                    void studio.runAction(
                      'upscale_media',
                      {
                        inputPath: active.outputPath,
                        ...(active.shotId ? { shotId: active.shotId } : {}),
                        engine: 'relayvsr_x2',
                        autoImport: !active.shotId,
                        async: true
                      },
                      t('videoUpscaleSubmittedToast'),
                      false
                    )
                  }}
                >
                  <StudioIcon name="zoom" size={11} /> {t('videoLibUpscaleBtn')}
                </button>
                <button type="button" className="btn btn-xs" data-testid="btn-video-lib-open-folder" onClick={() => void window.directStudio?.openPath?.(active.outputPath)}>
                  <StudioIcon name="folder" size={11} /> {t('videoLibOpenBtn')}
                </button>
              </div>
            </>
          ) : (
            <div className="img-lib-field-hint">{t('videoLibEmpty')}</div>
          )}
        </aside>
      </div>
    </div>
  )
}
