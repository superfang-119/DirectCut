// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense, useEffect, useMemo, useState } from 'react'
import '../studio/styles/index.css'
import { StudioIcon } from '../components/Icons'
import { PromptTextInput } from '../components/PromptInput'
import type { AppLanguage } from '../i18n'
import { StudioI18nProvider, useStudioI18n } from '../i18nStudio'
import type { ShellSubModeId } from '../shell/stages'
import { StageToolbar } from '../shell/StageToolbar'
import { buildMediaUrl, type ImageModelId, type StudioAsset, type StudioStateSnapshot } from '../studio/studioTypes'
import {
  filterImageLibraryAssets,
  type ImageLibraryKindFilter,
  type ImageLibrarySort,
  type ImageLibrarySourceFilter
} from '../../../shared/imageLibraryModel'
import { pickPreferredImageModelId } from '../../../shared/imageLibraryModel'
import {
  IMAGE_PROMPT_CATEGORIES,
  IMAGE_PROMPT_EXAMPLES,
  filterImagePromptExamples,
  type ImagePromptExample
} from '../../../shared/imagePromptExamples'
import {
  buildImageAssetReuseForm,
  buildImageHistoryEntry,
  buildUpscaleHistoryEntry,
  formatWallTimeTag,
  IMAGE_HISTORY_CHANGED_EVENT,
  parseAssetWallSeconds,
  type ImageGeneratorFormSnapshot
} from '../../../shared/imageHistoryModel'
import { ImageHistoryPanel } from './ImageHistoryPanel'
import { TelaGlobalConfigBar } from '../components/TelaGlobalConfigBar'
import type { StudioWorkspaceController } from './useStudioWorkspace'
import './ImageStage.css'

const LazyTelaFirstRunWizard = React.lazy(() =>
  import('../components/TelaFirstRunWizard').then((m) => ({ default: m.TelaFirstRunWizard }))
)
const LazyImageStudioView = React.lazy(() =>
  import('../studio/components/ImageStudioView').then((m) => ({ default: m.ImageStudioView }))
)

export interface ImageStageProps {
  language: AppLanguage
  subMode: ShellSubModeId
  studio: StudioWorkspaceController
  onNavigateSubMode: (mode: ShellSubModeId) => void
  onOpenTelaSettings: () => void
  onOpenModelDownload?: (packId?: string) => void
  onImportImageToTimeline?: (filePath: string) => Promise<void> | void
  onNotify: (msg: string, err?: boolean) => void
}

const KIND_LABEL_KEYS = {
  character: 'imgLibKindCharacter',
  prop: 'imgLibKindProp',
  scene: 'imgLibKindScene'
} as const

const ImageLibraryPanel: React.FC<Omit<ImageStageProps, 'subMode'> & { selectedAssetId: string; onSelectLocalAsset: (id: string) => void; onOpenPromptLibrary: () => void; onOpenHistory: () => void; historyCount: number; onReuseForm: (form: ImageGeneratorFormSnapshot) => void }> = ({
  language,
  studio,
  onNavigateSubMode,
  onImportImageToTimeline,
  onNotify,
  selectedAssetId,
  onSelectLocalAsset,
  onOpenPromptLibrary,
  onOpenHistory,
  historyCount,
  onReuseForm
}) => {
  const { t } = useStudioI18n()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<ImageLibraryKindFilter>('all')
  const [source, setSource] = useState<ImageLibrarySourceFilter>('all')
  const [sort, setSort] = useState<ImageLibrarySort>('recent')
  const [brokenIds, setBrokenIds] = useState<Set<string>>(new Set())
  const [targetShotId, setTargetShotId] = useState('')
  const [feedback, setFeedback] = useState<{ kind: 'shot' | 'bind' | 'copy'; detailId: string } | null>(null)

  const filtered = useMemo(
    () => filterImageLibraryAssets(studio.assets, { query, kind, source, sort }),
    [kind, query, sort, source, studio.assets]
  )
  const totalImages = useMemo(
    () => filterImageLibraryAssets(studio.assets, { query: '', kind: 'all', source: 'all', sort: 'recent' }).length,
    [studio.assets]
  )
  const activeAsset = filtered.find((item) => item.id === selectedAssetId) || filtered[0] || null
  const effectiveShotTarget = targetShotId || studio.selectedShot?.id || ''
  const hasActiveFilters = Boolean(query.trim() || kind !== 'all' || source !== 'all')

  const handleImport = async () => {
    const picker = window.directStudio?.pickFile
    if (!picker) return
    const p = await picker({
      title: t('imgStageImportBtn'),
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (!p) return
    const res = await studio.runAction<{ assetId: string }>('import_asset', { path: p, kind: 'scene' }, t('imgStageImportedToast'))
    if (res?.assetId) onSelectLocalAsset(res.assetId)
  }

  const handleGoEdit = (asset: StudioAsset) => {
    onSelectLocalAsset(asset.id)
    void studio.runAction('set_studio_ui', { selectedAssetId: asset.id }, undefined, false)
    onNavigateSubMode('mode-image')
    onNotify(t('imgLibEditReadyToast'), false)
  }

  const handleCreateShot = async (asset: StudioAsset) => {
    const addRes = await studio.runAction<{ shotId: string }>('add_shot', {
      title: asset.name,
      mode: 'i2va',
      width: asset.width > 0 ? asset.width : 960,
      height: asset.height > 0 ? asset.height : 544,
      frames: 56,
      prompt: asset.prompt || 'Cinematic shot with smooth natural motion and clean ambient sound.'
    }, undefined, false)
    if (!addRes?.shotId) return
    await studio.runAction('bind_shot_refs', { shotId: addRes.shotId, firstFrameAssetId: asset.id }, undefined, false)
    await studio.runAction('set_studio_ui', { selectedShotId: addRes.shotId }, undefined, false)
    await studio.refreshState()
    setTargetShotId(addRes.shotId)
    setFeedback({ kind: 'shot', detailId: addRes.shotId })
    onNotify(t('imgLibNewShotToast'), false)
  }

  const handleBindFirst = async (asset: StudioAsset) => {
    if (!effectiveShotTarget) {
      onNotify(t('imgLibShotRequiredToast'), true)
      return
    }
    const res = await studio.runAction('bind_shot_refs', { shotId: effectiveShotTarget, firstFrameAssetId: asset.id }, undefined, false)
    if (res !== null) {
      await studio.refreshState()
      setFeedback({ kind: 'bind', detailId: `${effectiveShotTarget}:${asset.id}` })
      onNotify(t('imgLibBoundFirstToast'), false)
    }
  }

  const handleSelectAsset = (asset: StudioAsset) => {
    onSelectLocalAsset(asset.id)
    void studio.runAction('set_studio_ui', { selectedAssetId: asset.id }, undefined, false)
  }

  const handleCopyPrompt = async (asset: StudioAsset) => {
    if (!asset.prompt.trim()) return
    await window.directCut?.copyText?.(asset.prompt)
    setFeedback({ kind: 'copy', detailId: asset.id })
  }

  const handleReuseForm = (asset: StudioAsset) => {
    onReuseForm(buildImageAssetReuseForm(asset))
    onNotify(t('imgLibReuseToast'), false)
  }

  return (
    <div className="dc-stage-page img-lib-page" data-testid="stage-view-image-library">
      <StageToolbar
        testId="image-library-toolbar"
        left={
          <span className="img-lib-toolbar-info">
            <strong>{t('imgLibTitle')}</strong>
            <span className="img-lib-count-pill" data-testid="image-lib-count">{t('imgStageImageCount', { count: totalImages })}</span>
          </span>
        }
        right={
          <div className="img-lib-toolbar-actions">
            <button type="button" className="tool-btn" data-testid="btn-image-lib-history-entry" onClick={onOpenHistory}>
              <StudioIcon name="clock" size={12} /> {t('imgHistoryTitle')}{historyCount > 0 ? ` (${historyCount})` : ''}
            </button>
            <button type="button" className="tool-btn" data-testid="btn-image-lib-prompt-lib" onClick={onOpenPromptLibrary}>
              <StudioIcon name="bulb" size={12} /> {t('imgPromptLibBtn')}
            </button>
            <button type="button" className="tool-btn" data-testid="btn-image-lib-refresh" disabled={studio.busy} onClick={() => void Promise.all([studio.refreshState(), studio.refreshHardware()])}>
              <StudioIcon name="refresh" size={12} /> {t('imgStageRefreshAssets')}
            </button>
            <button type="button" className="tool-btn" data-testid="btn-image-lib-import" onClick={() => void handleImport()}>
              <StudioIcon name="folder" size={12} /> {t('imgStageImportBtn')}
            </button>
          </div>
        }
      />

      <div className="img-lib-body">
        <div className="img-lib-main">
          <div className="img-lib-filterbar">
            <div className="img-lib-search">
              <PromptTextInput data-testid="image-lib-search" lang={language} value={query} placeholder={t('imgLibSearchPlaceholder')} onChange={setQuery} />
            </div>
            <div className="img-lib-kind-tabs">
              {(['all', 'character', 'prop', 'scene'] as ImageLibraryKindFilter[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={`img-lib-kind-btn ${kind === k ? 'is-active' : ''}`}
                  data-testid={`image-lib-kind-${k}`}
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  {k === 'all' ? t('imgLibKindAll') : t(KIND_LABEL_KEYS[k])}
                </button>
              ))}
            </div>
            <select className="select" data-testid="image-lib-source" value={source} onChange={(e) => setSource(e.target.value as ImageLibrarySourceFilter)}>
              <option value="all">{t('imgLibSourceAll')}</option>
              <option value="generated">{t('imgLibSourceGenerated')}</option>
              <option value="imported">{t('imgLibSourceImported')}</option>
            </select>
            <select className="select" data-testid="image-lib-sort" value={sort} onChange={(e) => setSort(e.target.value as ImageLibrarySort)}>
              <option value="recent">{t('imgLibSortRecent')}</option>
              <option value="name">{t('imgLibSortName')}</option>
            </select>
          </div>

          {filtered.length === 0 ? (
            <div className="img-lib-empty" data-testid="image-lib-empty">
              <StudioIcon name="landscape" size={28} />
              <p>{t('imgLibEmpty')}</p>
              {hasActiveFilters && (
                <button type="button" className="btn btn-sm" data-testid="btn-image-lib-clear-filters" onClick={() => { setQuery(''); setKind('all'); setSource('all') }}>
                  <StudioIcon name="refresh" size={12} /> {t('imgLibClearFiltersBtn')}
                </button>
              )}
              <button type="button" className="btn btn-sm img-lib-primary-btn" data-testid="btn-image-lib-empty-goto" onClick={() => onNavigateSubMode('mode-image')}>
                {t('imgLibEmptyAction')}
              </button>
            </div>
          ) : (
            <div className="img-lib-grid" data-testid="image-lib-grid">
              {filtered.map((asset) => {
                const isSelected = activeAsset?.id === asset.id
                return (
                  <article
                    key={asset.id}
                    className={`img-lib-card ${isSelected ? 'is-selected' : ''}`}
                    data-testid="image-lib-card"
                    data-asset-id={asset.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelectAsset(asset)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
                      event.preventDefault()
                      handleSelectAsset(asset)
                    }}
                  >
                    <div className="img-lib-thumb-wrap">
                      {(() => {
                        const wallSec = parseAssetWallSeconds(asset.tags)
                        return wallSec > 0 ? (
                          <span className="img-thumb-time-badge" data-testid="image-lib-wall-badge" data-wall-sec={wallSec}>
                            <StudioIcon name="clock" size={10} /> {wallSec.toFixed(2)}s
                          </span>
                        ) : null
                      })()}
                      {!brokenIds.has(asset.id) ? (
                        <img
                          className="img-lib-thumb"
                          src={buildMediaUrl(asset.filePath)}
                          alt={asset.name}
                          loading="lazy"
                          onError={() => setBrokenIds((prev) => new Set(prev).add(asset.id))}
                        />
                      ) : (
                        <StudioIcon name="landscape" size={26} />
                      )}
                    </div>
                    <div className="img-lib-card-body">
                      <div className="img-lib-card-title-row">
                        <strong title={asset.name}>{asset.name}</strong>
                        <span className="img-lib-kind-badge">
                          {asset.kind === 'character' ? t('imgLibKindCharacter') : asset.kind === 'scene' ? t('imgLibKindScene') : asset.kind === 'prop' ? t('imgLibKindProp') : asset.kind}
                        </span>
                      </div>
                      <div className="img-lib-card-meta">
                        <span>{asset.width > 0 && asset.height > 0 ? `${asset.width}×${asset.height}` : 'IMG'}</span>
                        <button
                          type="button"
                          className="btn btn-xs"
                          data-testid="image-lib-edit-quick"
                          data-asset-id={asset.id}
                          onClick={(event) => {
                            event.stopPropagation()
                            handleGoEdit(asset)
                          }}
                        >
                          {t('imgLibEditQuickBtn')}
                        </button>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
          <div className="img-lib-footer-note">{t('imgLibImageOnlyNote')}</div>
        </div>

        <aside className="img-lib-detail" data-testid="image-lib-detail">
          <div className="img-lib-detail-title">{t('imgLibDetailTitle')}</div>
          {activeAsset ? (
            <>
              <div className="img-lib-detail-preview">
                {!brokenIds.has(activeAsset.id) ? (
                  <img
                    data-testid="image-lib-preview-img"
                    src={buildMediaUrl(activeAsset.filePath)}
                    alt={activeAsset.name}
                    onError={() => setBrokenIds((prev) => new Set(prev).add(activeAsset.id))}
                  />
                ) : (
                  <StudioIcon name="landscape" size={32} />
                )}
              </div>
              <div className="img-lib-detail-name" title={activeAsset.name}>{activeAsset.name}</div>
              <div className="img-lib-detail-path" title={activeAsset.filePath}>{activeAsset.filePath}</div>

              <div className="img-lib-field-block">
                <div className="img-lib-field-label-row">
                  <label>{t('imgLibPromptLabel')}</label>
                  <button type="button" className="btn btn-xs" data-testid="btn-image-lib-copy-prompt" disabled={!activeAsset.prompt.trim()} onClick={() => void handleCopyPrompt(activeAsset)}>
                    <StudioIcon name="clipboard" size={11} /> {feedback?.kind === 'copy' && feedback.detailId === activeAsset.id ? t('imgPromptCopiedBtn') : t('imgHistoryCopyPromptBtn')}
                  </button>
                </div>
                <div className="img-lib-prompt-text">{activeAsset.prompt || t('imgLibNoPrompt')}</div>
              </div>
              {Array.isArray(activeAsset.tags) && activeAsset.tags.length > 0 && (
                <div className="img-lib-field-block">
                  <label>{t('imgLibTagsLabel')}</label>
                  <div className="img-lib-tags">{activeAsset.tags.map((tag) => <span key={tag} className="img-lib-tag">{tag}</span>)}</div>
                </div>
              )}

              <div className="img-lib-field-block">
                <label htmlFor="img-lib-shot-select">{t('imgLibTargetShotLabel')}</label>
                <select id="img-lib-shot-select" className="select" data-testid="image-lib-shot-select" value={targetShotId} onChange={(e) => setTargetShotId(e.target.value)}>
                  <option value="">{t('imgLibSelectShotPlaceholder')}</option>
                  {studio.shots.map((shot) => <option key={shot.id} value={shot.id}>{shot.code} · {shot.title}</option>)}
                </select>
              </div>

              <div className="img-lib-detail-actions">
                <button type="button" className="btn btn-sm img-lib-primary-btn" data-testid="btn-image-lib-reuse" onClick={() => handleReuseForm(activeAsset)}>
                  <StudioIcon name="return" size={12} /> {t('imgLibReuseBtn')}
                </button>
                <button type="button" className="btn btn-sm" data-testid="btn-image-lib-edit" onClick={() => handleGoEdit(activeAsset)}>
                  <StudioIcon name="edit" size={12} /> {t('imgLibGoEditBtn')}
                </button>
                <button type="button" className="btn btn-xs" data-testid="btn-image-lib-new-shot" disabled={studio.busy} onClick={() => void handleCreateShot(activeAsset)}>
                  <StudioIcon name="clapper" size={12} /> {t('imgLibNewShotBtn')}
                </button>
                <button type="button" className="btn btn-xs" data-testid="btn-image-lib-bind-first" disabled={studio.busy} onClick={() => void handleBindFirst(activeAsset)}>
                  <StudioIcon name="pin" size={12} /> {t('imgLibBindFirstBtn')}
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="btn-image-lib-upscale"
                  onClick={() => {
                    studio.setUpscalePreselectAssetId(activeAsset.id)
                    onNavigateSubMode('mode-upscale')
                  }}
                >
                  <StudioIcon name="zoom" size={12} /> {t('imgLibUpscaleBtn')}
                </button>
                {onImportImageToTimeline && (
                  <button type="button" className="btn btn-xs" data-testid="btn-image-lib-timeline" disabled={studio.busy} onClick={() => void onImportImageToTimeline(activeAsset.filePath)}>
                    <StudioIcon name="film" size={12} /> {t('imgLibToTimelineBtn')}
                  </button>
                )}
                <button type="button" className="btn btn-xs" data-testid="btn-image-lib-folder" onClick={() => void window.directStudio?.openPath?.(activeAsset.filePath)}>
                  <StudioIcon name="folder" size={12} /> {t('imgLibOpenFolderBtn')}
                </button>
              </div>

              {feedback && (
                <div className="img-lib-feedback" data-testid="image-lib-feedback" data-kind={feedback.kind} data-detail={feedback.detailId}>
                  {feedback.kind === 'shot' ? t('imgLibNewShotToast') : feedback.kind === 'bind' ? t('imgLibBoundFirstToast') : t('imgLibPromptCopiedToast')}
                </div>
              )}
            </>
          ) : (
            <div className="img-lib-field-hint">{t('imgLibSelectAssetHint')}</div>
          )}
        </aside>
      </div>
    </div>
  )
}

const ImagePromptLibraryModal: React.FC<{
  language: AppLanguage
  onClose: () => void
  onUse: (item: ImagePromptExample) => void
}> = ({ language, onClose, onUse }) => {
  const { t } = useStudioI18n()
  const [catId, setCatId] = useState('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [copiedId, setCopiedId] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const filtered = useMemo(
    () => filterImagePromptExamples(IMAGE_PROMPT_EXAMPLES, { catId, query }),
    [catId, query]
  )
  const active = filtered.find((item) => item.id === selectedId) || filtered[0] || null

  const handleCopy = async (item: ImagePromptExample) => {
    await window.directCut?.copyText?.(item.prompt)
    setCopiedId(item.id)
    window.setTimeout(() => setCopiedId((cur) => (cur === item.id ? '' : cur)), 1800)
  }

  return (
    <div
      className="ipl-overlay"
      data-testid="image-prompt-lib-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="ipl-modal" role="dialog" aria-modal="true" aria-label={t('imgPromptLibTitle')} data-testid="image-prompt-lib-modal">
        <header className="ipl-header">
          <div className="ipl-header-copy">
            <h3 className="ipl-title"><StudioIcon name="bulb" size={16} /> {t('imgPromptLibTitle')}</h3>
            <p className="ipl-subtitle">{t('imgPromptLibSubtitle')}</p>
          </div>
          <div className="ipl-header-actions">
            <span className="img-lib-count-pill" data-testid="image-prompt-lib-count">{t('imgPromptCount', { count: filtered.length })}</span>
            <button type="button" className="btn btn-xs" data-testid="btn-image-prompt-lib-close" onClick={onClose}>{t('commonClose')}</button>
          </div>
        </header>

        <div className="ipl-toolbar">
          <div className="ipl-search">
            <PromptTextInput data-testid="image-prompt-lib-search" lang={language} value={query} placeholder={t('imgPromptSearchPlaceholder')} onChange={setQuery} />
          </div>
          <div className="ipl-cats">
            <button
              type="button"
              className={`ipl-cat-btn ${catId === 'all' ? 'is-active' : ''}`}
              data-testid="image-prompt-cat"
              data-cat-id="all"
              onClick={() => setCatId('all')}
            >
              {t('imgPromptCatAll')} <small>{IMAGE_PROMPT_EXAMPLES.length}</small>
            </button>
            {IMAGE_PROMPT_CATEGORIES.map((cat) => {
              const count = IMAGE_PROMPT_EXAMPLES.filter((item) => item.catId === cat.id).length
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`ipl-cat-btn ${catId === cat.id ? 'is-active' : ''}`}
                  data-testid="image-prompt-cat"
                  data-cat-id={cat.id}
                  aria-pressed={catId === cat.id}
                  onClick={() => setCatId(cat.id)}
                >
                  {language === 'zh-CN' ? cat.labelZh : cat.labelEn} <small>{count}</small>
                </button>
              )
            })}
          </div>
        </div>

        <div className="ipl-body">
          <div className="ipl-grid-wrap">
            {filtered.length === 0 ? (
              <div className="ipl-empty" data-testid="image-prompt-lib-empty">{t('imgPromptEmpty')}</div>
            ) : (
              <div className="ipl-grid" data-testid="image-prompt-grid">
                {filtered.map((item) => {
                  const selected = active?.id === item.id
                  return (
                    <article
                      key={item.id}
                      className={`ipl-card ${selected ? 'is-selected' : ''}`}
                      data-testid="image-prompt-card"
                      data-prompt-id={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedId(item.id)}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
                        event.preventDefault()
                        setSelectedId(item.id)
                      }}
                    >
                      <div className="ipl-card-head">
                        <strong title={language === 'zh-CN' ? item.titleZh : item.titleEn}>{language === 'zh-CN' ? item.titleZh : item.titleEn}</strong>
                        <span className="ipl-mini-tag">{item.lang.toUpperCase()} · {item.aspectRatio}</span>
                      </div>
                      <p className="ipl-card-excerpt">{item.prompt}</p>
                      <div className="ipl-card-foot">
                        <span className="ipl-mini-tag">{catShortLabel(language, item.catId)}</span>
                        <button
                          type="button"
                          className="btn btn-xs img-lib-primary-btn"
                          data-testid="image-prompt-card-use"
                          data-prompt-id={item.id}
                          onClick={(event) => {
                            event.stopPropagation()
                            onUse(item)
                          }}
                        >
                          {t('imgPromptUseBtn')}
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </div>

          <aside className="ipl-detail" data-testid="image-prompt-lib-detail">
            {active ? (
              <>
                <div className="ipl-detail-label">{t('imgPromptDetailTitle')}</div>
                <h4 className="ipl-detail-title">{language === 'zh-CN' ? active.titleZh : active.titleEn}</h4>
                <div className="ipl-detail-tags">
                  <span className="ipl-mini-tag">{active.lang === 'zh' ? t('imgPromptLangZh') : active.lang === 'ja' ? t('imgPromptLangJa') : t('imgPromptLangEn')}</span>
                  <span className="ipl-mini-tag">{t('imgPromptRatioLabel')}: {active.aspectRatio}</span>
                </div>
                <pre className="ipl-full-prompt" data-testid="image-prompt-lib-full-prompt">{active.prompt}</pre>
                <div className="ipl-detail-actions">
                  <button type="button" className="btn btn-sm img-lib-primary-btn" data-testid="btn-image-prompt-use" onClick={() => onUse(active)}>
                    <StudioIcon name="spark" size={12} /> {t('imgPromptUseBtn')}
                  </button>
                  <div className="ipl-secondary-actions">
                    <button type="button" className="btn btn-xs" data-testid="btn-image-prompt-copy" onClick={() => void handleCopy(active)}>
                      <StudioIcon name="clipboard" size={11} /> {copiedId === active.id ? t('imgPromptCopiedBtn') : t('imgPromptCopyBtn')}
                    </button>
                    <button type="button" className="btn btn-xs" data-testid="btn-image-prompt-source" onClick={() => void window.directStudio?.openPath?.(active.sourceUrl)}>
                      <StudioIcon name="external" size={11} /> {t('imgPromptSourceBtn')}
                    </button>
                  </div>
                </div>
                <p className="ipl-note">{t('imgPromptLibNote')}</p>
              </>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  )
}

function catShortLabel(lang: AppLanguage, catId: string): string {
  const found = IMAGE_PROMPT_CATEGORIES.find((c) => c.id === catId)
  if (!found) return catId
  return lang === 'zh-CN' ? found.labelZh : found.labelEn
}

const ImageStageInner: React.FC<ImageStageProps> = ({
  language,
  subMode,
  studio,
  onNavigateSubMode,
  onOpenTelaSettings,
  onOpenModelDownload,
  onImportImageToTimeline,
  onNotify
}) => {
  const { t } = useStudioI18n()
  const [localSelectedAssetId, setLocalSelectedAssetId] = useState('')
  const [promptLibOpen, setPromptLibOpen] = useState(false)
  const [injectedPrompt, setInjectedPrompt] = useState<{ text: string; kind: 'character' | 'prop' | 'scene'; aspectRatio: string; seq: number } | null>(null)
  const [restoredForm, setRestoredForm] = useState<{ seq: number; form: ImageGeneratorFormSnapshot } | null>(null)
  const [historyCount, setHistoryCount] = useState(0)

  useEffect(() => {
    let disposed = false
    const loadCount = async () => {
      try {
        const res = await window.directCut?.imageHistory?.list()
        if (!disposed && res?.ok) setHistoryCount(res.items.length)
      } catch {
        // Ignore transient bridge errors.
      }
    }
    void loadCount()
    const onChanged = () => void loadCount()
    window.addEventListener(IMAGE_HISTORY_CHANGED_EVENT, onChanged)
    return () => {
      disposed = true
      window.removeEventListener(IMAGE_HISTORY_CHANGED_EVENT, onChanged)
    }
  }, [])

  const persistAssetWallTag = async (assetId: string, wallSec: number) => {
    if (!assetId || !(wallSec > 0)) return
    try {
      const st = await window.directStudio?.callTool<StudioStateSnapshot>('get_studio_state')
      const cur = st?.ok ? st.data?.project?.assets.find((a) => a.id === assetId) : undefined
      if (!cur) return
      const nextTags = (cur.tags || []).filter((tag) => !tag.startsWith('wall:'))
      nextTags.push(formatWallTimeTag(wallSec))
      await studio.runAction('update_asset', { assetId, patch: { tags: nextTags } }, undefined, false)
    } catch {
      // Wall-time tag persistence is best-effort.
    }
  }

  const recordGeneratedHistory = async (
    params: Record<string, unknown>,
    result: { assetId?: string; outputPath?: string; wallSec?: number; model?: string; task?: string }
  ) => {
    try {
      const storeApi = window.directCut?.imageHistory
      if (!storeApi || !result.assetId) return
      let outputPath = result.outputPath || ''
      let sourceImagePath = ''
      if (!outputPath || (params.sourceAssetId && !sourceImagePath)) {
        const st = await window.directStudio?.callTool<StudioStateSnapshot>('get_studio_state').catch(() => null)
        const allAssets = st?.ok ? st.data?.project?.assets || [] : []
        if (!outputPath) outputPath = allAssets.find((a) => a.id === result.assetId)?.filePath || ''
        const srcId = typeof params.sourceAssetId === 'string' ? params.sourceAssetId : ''
        if (srcId) sourceImagePath = allAssets.find((a) => a.id === srcId)?.filePath || ''
      }
      if (!outputPath) return
      const entry = buildImageHistoryEntry({ params, result: { ...result, outputPath }, sourceImagePath })
      await storeApi.add(entry).catch(() => null)
      window.dispatchEvent(new CustomEvent(IMAGE_HISTORY_CHANGED_EVENT))
    } catch {
      // History persistence is best-effort and never blocks image generation.
    }
  }

  const handleNavigateFromHistory = (payload: { form?: ImageGeneratorFormSnapshot; assetId?: string }) => {
    if (payload.form) {
      setRestoredForm((prev) => ({ form: payload.form as ImageGeneratorFormSnapshot, seq: (prev?.seq || 0) + 1 }))
    }
    if (payload.assetId && !payload.form) {
      setLocalSelectedAssetId(payload.assetId)
      void studio.runAction('set_studio_ui', { selectedAssetId: payload.assetId }, undefined, false)
    }
    onNavigateSubMode('mode-image')
  }

  const handleUsePromptExample = (item: ImagePromptExample) => {
    setInjectedPrompt((prev) => ({
      text: item.prompt,
      kind: item.kind,
      aspectRatio: item.aspectRatio,
      seq: (prev?.seq || 0) + 1
    }))
    setPromptLibOpen(false)
    if (subMode !== 'mode-image') onNavigateSubMode('mode-image')
    onNotify(t('imgPromptAppliedToast'), false)
  }

  const promptLibraryModal = promptLibOpen ? (
    <ImagePromptLibraryModal language={language} onClose={() => setPromptLibOpen(false)} onUse={handleUsePromptExample} />
  ) : null
  const imageCount = useMemo(
    () => filterImageLibraryAssets(studio.assets, { query: '', kind: 'all', source: 'all', sort: 'recent' }).length,
    [studio.assets]
  )
  const preferredModelId = useMemo(
    () => pickPreferredImageModelId(studio.hwStatus?.imageModels) as ImageModelId | undefined,
    [studio.hwStatus?.imageModels]
  )
  const selectedAssetId = localSelectedAssetId || studio.uiState?.selectedAssetId || ''

  const renderTelaGate = () => (
    <>
      {studio.showTelaUnconfiguredBanner && (
        <div className="dc-tela-banner">
          <div className="dc-tela-banner-main">
            <StudioIcon name="alert" size={13} />
            <span>{t('imgStageTelaBannerText')}</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="tool-btn" onClick={() => studio.setWizardDismissed(false)}>{t('imgStageWizardBtn')}</button>
            <button type="button" className="pill-btn" onClick={onOpenTelaSettings}>{t('imgStageConfigureBtn')}</button>
          </div>
        </div>
      )}
      {studio.showTelaFirstRunWizard && (
        <div className="dc-tela-wizard-overlay">
          <Suspense fallback={null}>
            <LazyTelaFirstRunWizard
              language={language}
              status={studio.telaStatus}
              onDismiss={() => studio.setWizardDismissed(true)}
              onConfigured={(st) => {
                studio.setTelaStatus(st)
                studio.setWizardDismissed(true)
              }}
              onOpenSettings={onOpenTelaSettings}
              onToast={(m) => onNotify(m, false)}
            />
          </Suspense>
        </div>
      )}
    </>
  )

  if (subMode === 'mode-image-history') {
    return (
      <>
        <ImageHistoryPanel
          language={language}
          studioAssets={studio.assets}
          onNavigateToGenerator={handleNavigateFromHistory}
          onImportImageToTimeline={onImportImageToTimeline}
          onNotify={onNotify}
        />
        {promptLibraryModal}
      </>
    )
  }

  if (subMode === 'mode-image-library') {
    return (
      <>
        <ImageLibraryPanel
          language={language}
          studio={studio}
          onNavigateSubMode={onNavigateSubMode}
          onOpenTelaSettings={onOpenTelaSettings}
          onImportImageToTimeline={onImportImageToTimeline}
          onNotify={onNotify}
          selectedAssetId={selectedAssetId}
          onSelectLocalAsset={setLocalSelectedAssetId}
          onOpenPromptLibrary={() => setPromptLibOpen(true)}
          onOpenHistory={() => onNavigateSubMode('mode-image-history')}
          historyCount={historyCount}
          onReuseForm={(form) => handleNavigateFromHistory({ form })}
        />
        {promptLibraryModal}
      </>
    )
  }

  return (
    <div className="dc-stage-page" data-testid="stage-view-image">
      <StageToolbar
        testId="image-stage-toolbar"
        left={
          <span className="img-lib-toolbar-info">
            <span className={`img-stage-engine-pill ${studio.telaStatus?.configured ? 'is-ready' : ''}`} data-testid="image-stage-engine-status">
              <StudioIcon name={studio.telaStatus?.configured ? 'check' : 'alert'} size={11} />
              {studio.telaStatus?.configured ? t('imgStageEngineReady') : t('imgStageEngineUnconfigured')}
            </span>
            <span className="img-lib-count-pill">{t('imgStageImageCount', { count: imageCount })}</span>
          </span>
        }
        right={
          <div className="img-lib-toolbar-actions">
            <button type="button" className="tool-btn" data-testid="btn-image-history-entry" onClick={() => onNavigateSubMode('mode-image-history')}>
              <StudioIcon name="clock" size={12} /> {t('imgHistoryTitle')}{historyCount > 0 ? ` (${historyCount})` : ''}
            </button>
            <button type="button" className="tool-btn img-prompt-lib-entry" data-testid="btn-image-prompt-lib" onClick={() => setPromptLibOpen(true)}>
              <StudioIcon name="bulb" size={12} /> {t('imgPromptLibBtn')}
            </button>
            <button type="button" className="tool-btn" data-testid="btn-image-stage-refresh" disabled={studio.busy} onClick={() => void Promise.all([studio.refreshState(), studio.refreshHardware()])}>
              <StudioIcon name="refresh" size={12} /> {t('imgStageRefreshAssets')}
            </button>
            <button
              type="button"
              className="tool-btn"
              data-testid="btn-image-stage-import"
              onClick={async () => {
                const p = await window.directStudio?.pickFile?.({
                  title: t('imgStageImportBtn'),
                  filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
                })
                if (!p) return
                await studio.runAction('import_asset', { path: p, kind: 'scene' }, t('imgStageImportedToast'))
              }}
            >
              <StudioIcon name="folder" size={12} /> {t('imgStageImportBtn')}
            </button>
            {onOpenModelDownload && (
              <button type="button" className="tool-btn" data-testid="btn-image-stage-models" onClick={() => onOpenModelDownload()}>
                <StudioIcon name="package" size={12} /> {t('imgStageModelsBtn')}
              </button>
            )}
            <button type="button" className="tool-btn" data-testid="btn-image-stage-settings" onClick={onOpenTelaSettings}>
              <StudioIcon name="gear" size={12} /> {t('imgStageEngineSettingsBtn')}
            </button>
          </div>
        }
      />
      {renderTelaGate()}
      <TelaGlobalConfigBar
        language={language}
        idPrefix="image-tela-global"
        telaStatus={studio.telaStatus}
        onRefresh={async () => {
          await Promise.all([studio.refreshState(), studio.refreshHardware(), studio.refreshTelaStatus()])
        }}
        onOpenSettings={onOpenTelaSettings}
        onNotify={onNotify}
      />
      <Suspense fallback={<div className="stage-loading-shell" style={{ flex: 1, minHeight: 0 }} />}>
        <LazyImageStudioView
          lang={language}
          assets={studio.assets}
          selectedAssetId={selectedAssetId}
          hasSelectedShot={Boolean(studio.selectedShot)}
          busy={studio.busy}
          hwStatus={studio.hwStatus}
          initialModelId={preferredModelId}
          injectedPrompt={injectedPrompt}
          restoredForm={restoredForm}
          capabilities={studio.telaStatus?.capabilities ?? null}
          onOpenModelDownload={onOpenModelDownload}
          previewConfig={studio.studioState?.previewConfig || null}
          livePreview={studio.livePreview}
          onUpdatePreviewConfig={async (patch) => {
            await studio.runAction('set_studio_ui', patch, undefined, false)
          }}
          onInspectKittyPreview={async (a) => {
            await studio.handleInspectKitty({ assetId: a.id, title: a.name })
          }}
          onSelectAsset={(id) => {
            setLocalSelectedAssetId(id)
            void studio.runAction('set_studio_ui', { selectedAssetId: id }, undefined, false)
          }}
          onGenerateImage={async (params) => {
            const r = await studio.runAction<{ assetId: string; outputPath?: string; wallSec?: number; peakVram?: string; model?: string; task?: string }>(
              'generate_asset_image',
              params,
              params.task && params.task !== 't2i'
                ? `${t('imgStageImageEditDone')}: ${params.name}`
                : `${t('imgStageImageGenDone')}: ${params.name}`
            )
            if (r?.assetId) {
              await persistAssetWallTag(r.assetId, r.wallSec || 0)
              await recordGeneratedHistory(params as unknown as Record<string, unknown>, {
                assetId: r.assetId,
                outputPath: r.outputPath,
                wallSec: r.wallSec,
                model: r.model || params.model,
                task: r.task || params.task
              })
            }
            return r
          }}
          onImportLocalImage={async (imgKind) => {
            const p = await window.directStudio?.pickFile?.({
              title: t('imgStageImportBtn'),
              filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
            })
            if (!p) return null
            const res = await studio.runAction<{ assetId: string }>('import_asset', { path: p, kind: imgKind }, t('imgStageAssetImportedToast'))
            if (!res?.assetId) return null
            const st = await window.directStudio?.callTool<StudioStateSnapshot>('get_studio_state')
            return st?.ok ? st.data?.project.assets.find((x) => x.id === res.assetId) || null : null
          }}
          onUpscaleAsset={async (asset, engine) => {
            const r = await studio.runAction<{ outputPath: string; importedAssetId?: string; wallSec?: number }>(
              'upscale_media',
              { inputPath: asset.filePath, assetId: asset.id, engine, autoImport: true, async: false },
              `${t('imgStageUpscaleDone')} (${engine})`
            )
            if (r?.importedAssetId) {
              setLocalSelectedAssetId(r.importedAssetId)
              await persistAssetWallTag(r.importedAssetId, r.wallSec || 0)
              await studio.runAction('set_studio_ui', { selectedAssetId: r.importedAssetId }, undefined, false)
            }
            if (r?.importedAssetId && r?.outputPath) {
              try {
                const st = await window.directStudio?.callTool<StudioStateSnapshot>('get_studio_state').catch(() => null)
                const importedAsset = st?.ok ? st.data?.project?.assets.find((x) => x.id === r.importedAssetId) : undefined
                const entry = buildUpscaleHistoryEntry({
                  sourceAsset: { id: asset.id, filePath: asset.filePath, width: asset.width, height: asset.height, prompt: asset.prompt, name: asset.name },
                  result: { assetId: r.importedAssetId, outputPath: r.outputPath, width: importedAsset?.width, height: importedAsset?.height, wallSec: r.wallSec || 0 },
                  engine
                })
                await window.directCut?.imageHistory?.add(entry).catch(() => null)
                window.dispatchEvent(new CustomEvent(IMAGE_HISTORY_CHANGED_EVENT))
              } catch {
                // Non-blocking history write.
              }
            }
            return { assetId: r?.importedAssetId || '', outputPath: r?.outputPath || '' }
          }}
          onOpenUpscaleWithAsset={(asset) => {
            studio.setUpscalePreselectAssetId(asset.id)
            onNavigateSubMode('mode-upscale')
          }}
          onOpenUpscaleDrawer={(target) => studio.setUpscaleDrawerTarget(target)}
          onBakeRefMod={async (a) => {
            await studio.runAction('bake_refmod', { refAssetId: a.id, name: `rm_${a.name}`, description: a.prompt || a.name }, t('imgStageRefmodBaked'))
          }}
          onBindAsFirstFrame={async (a) => {
            await studio.handleBindShot(a, 'first_frame')
          }}
          onCreateShotFromImage={async (a) => {
            const addRes = await studio.runAction<{ shotId: string }>('add_shot', {
              title: a.name,
              mode: 'i2va',
              width: a.width > 0 ? a.width : 960,
              height: a.height > 0 ? a.height : 544,
              frames: 56,
              prompt: a.prompt || 'Cinematic scene with smooth natural movement and clean ambient sound.'
            })
            if (addRes?.shotId) {
              await studio.runAction('bind_shot_refs', { shotId: addRes.shotId, firstFrameAssetId: a.id }, undefined, false)
              await studio.runAction('set_studio_ui', { selectedShotId: addRes.shotId }, t('imgStageShotCreated'), false)
              onNavigateSubMode('mode-video')
            }
          }}
          onOpenFolder={(p) => void window.directStudio?.openPath?.(p)}
          onDeleteAsset={(id) => void studio.runAction('delete_asset', { assetId: id }, t('imgStageAssetRemoved'))}
        />
      </Suspense>
      {promptLibraryModal}
    </div>
  )
}

export const ImageStage: React.FC<ImageStageProps> = (props) => (
  <StudioI18nProvider lang={props.language}>
    <ImageStageInner {...props} />
  </StudioI18nProvider>
)
