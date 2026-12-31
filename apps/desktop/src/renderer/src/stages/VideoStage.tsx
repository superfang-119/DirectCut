// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import '../studio/styles/index.css'
import './ImageStage.css'
import './VideoStage.css'
import { StudioIcon } from '../components/Icons'
import { PromptTextInput } from '../components/PromptInput'
import { TelaGlobalConfigBar } from '../components/TelaGlobalConfigBar'
import type { AppLanguage } from '../i18n'
import { StudioI18nProvider, useStudioI18n } from '../i18nStudio'
import { buildMediaUrl } from '../studio/studioTypes'
import type { ShellSubModeId } from '../shell/stages'
import { StageToolbar } from '../shell/StageToolbar'
import { isVideoMediaPath } from '../../../shared/videoLibraryModel'
import { shouldRemovePendingVideoJob } from '../studio/generationPersistenceModel'
import {
  buildVideoHistoryEntry,
  buildVideoShotRefsPayload,
  videoFormToShotParams,
  VIDEO_HISTORY_CHANGED_EVENT,
  type VideoAspectPreset,
  type VideoGeneratorFormSnapshot,
  type VideoTaskMode
} from '../../../shared/videoHistoryModel'
import {
  filterVideoPromptExamples,
  VIDEO_PROMPT_CATEGORIES,
  VIDEO_PROMPT_EXAMPLES,
  type VideoPromptCategoryId,
  type VideoPromptExample
} from '../../../shared/videoPromptExamples'
import type { StudioWorkspaceController } from './useStudioWorkspace'
import { VideoCreatePanel } from './VideoCreatePanel'
import { VideoLibraryPanel } from './VideoLibraryPanel'
import { VideoHistoryPanel } from './VideoHistoryPanel'
import { type PendingVideoJob, type VideoPreviewTarget } from './videoStageTypes'

const LazyTelaFirstRunWizard = React.lazy(() =>
  import('../components/TelaFirstRunWizard').then((m) => ({ default: m.TelaFirstRunWizard }))
)

const PENDING_JOBS_STORAGE_KEY = 'directcut.videoPendingJobs.v1'

function loadPendingVideoJobs(): Record<string, PendingVideoJob> {
  try {
    const raw = window.sessionStorage.getItem(PENDING_JOBS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, PendingVideoJob>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const clean: Record<string, PendingVideoJob> = {}
    for (const [jobId, item] of Object.entries(parsed)) {
      if (item && typeof item === 'object' && item.shotId && item.form && typeof item.form.prompt === 'string') {
        clean[jobId] = item
      }
    }
    return clean
  } catch {
    return {}
  }
}

export interface VideoStageProps {
  language: AppLanguage
  subMode: ShellSubModeId
  studio: StudioWorkspaceController
  showcasePreview?: VideoPreviewTarget | null
  onNavigateSubMode: (mode: ShellSubModeId) => void
  onOpenTelaSettings: () => void
  onOpenModelDownload?: (packId?: string) => void
  onSendVideoToTimeline?: (filePath: string) => Promise<void> | void
  onOpenProduceWorkbench: (shotId?: string) => void
  onNotify: (msg: string, err?: boolean) => void
}

const VideoPromptLibraryModal: React.FC<{
  language: AppLanguage
  onClose: () => void
  onUse: (item: VideoPromptExample) => void
}> = ({ language, onClose, onUse }) => {
  const { t } = useStudioI18n()
  const [catId, setCatId] = useState<'all' | VideoPromptCategoryId>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const filtered = useMemo(() => filterVideoPromptExamples(catId, query), [catId, query])
  const active = filtered.find((item) => item.id === selectedId) || filtered[0] || null

  return (
    <div
      className="ipl-overlay"
      data-testid="video-prompt-lib-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="ipl-modal" role="dialog" aria-modal="true" aria-label={t('videoPromptLibTitle')} data-testid="video-prompt-lib-modal">
        <header className="ipl-header">
          <div className="ipl-header-copy">
            <h3 className="ipl-title"><StudioIcon name="bulb" size={16} /> {t('videoPromptLibTitle')}</h3>
            <p className="ipl-subtitle">{t('videoPromptLibSub')}</p>
          </div>
          <div className="ipl-header-actions">
            <span className="img-lib-count-pill" data-testid="video-prompt-lib-count">{t('videoStageVideoCount', { count: filtered.length })}</span>
            <button type="button" className="btn btn-xs" data-testid="btn-video-prompt-lib-close" onClick={onClose}>{t('videoPromptCloseBtn')}</button>
          </div>
        </header>
        <div className="ipl-toolbar">
          <div className="ipl-search">
            <PromptTextInput data-testid="video-prompt-lib-search" lang={language} value={query} placeholder={t('videoPromptLibSearch')} onChange={setQuery} />
          </div>
          <div className="ipl-cats">
            <button
              type="button"
              className={`ipl-cat-btn ${catId === 'all' ? 'is-active' : ''}`}
              data-testid="video-prompt-cat"
              data-cat-id="all"
              onClick={() => setCatId('all')}
            >
              {t('videoPromptLibCatAll')} <small>{VIDEO_PROMPT_EXAMPLES.length}</small>
            </button>
            {VIDEO_PROMPT_CATEGORIES.map((cat) => {
              const count = VIDEO_PROMPT_EXAMPLES.filter((item) => item.category === cat.id).length
              return (
                <button
                  key={cat.id}
                  type="button"
                  className={`ipl-cat-btn ${catId === cat.id ? 'is-active' : ''}`}
                  data-testid="video-prompt-cat"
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
              <div className="ipl-empty" data-testid="video-prompt-lib-empty">{t('videoLibEmpty')}</div>
            ) : (
              <div className="ipl-grid" data-testid="video-prompt-grid">
                {filtered.map((item) => (
                  <article
                    key={item.id}
                    className={`ipl-card ${active?.id === item.id ? 'is-selected' : ''}`}
                    data-testid="video-prompt-card"
                    data-prompt-id={item.id}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <div className="ipl-card-head">
                      <strong>{language === 'zh-CN' ? item.titleZh : item.titleEn}</strong>
                      <span className="ipl-mini-tag">{item.aspectRatio} · {item.durationSec}s</span>
                    </div>
                    <p className="ipl-card-excerpt">{item.prompt}</p>
                    <div className="ipl-card-foot">
                      <button
                        type="button"
                        className="btn btn-xs"
                        data-testid="video-prompt-card-use"
                        data-prompt-id={item.id}
                        onClick={(event) => {
                          event.stopPropagation()
                          onUse(item)
                        }}
                      >
                        {t('videoPromptUseBtn')}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
          <aside className="ipl-detail" data-testid="video-prompt-lib-detail">
            {active && (
              <>
                <h4 className="ipl-detail-title">{language === 'zh-CN' ? active.titleZh : active.titleEn}</h4>
                <pre className="ipl-full-prompt" data-testid="video-prompt-lib-full-prompt">{active.prompt}</pre>
                <div className="ipl-detail-actions">
                  <button type="button" className="btn btn-sm" data-testid="btn-video-prompt-use" onClick={() => onUse(active)}>
                    <StudioIcon name="spark" size={12} /> {t('videoPromptUseBtn')}
                  </button>
                </div>
              </>
            )}
          </aside>
        </div>
      </div>
    </div>
  )
}

const VideoStageInner: React.FC<VideoStageProps> = ({
  language,
  subMode,
  studio,
  showcasePreview,
  onNavigateSubMode,
  onOpenTelaSettings,
  onOpenModelDownload,
  onSendVideoToTimeline,
  onOpenProduceWorkbench,
  onNotify
}) => {
  const { t } = useStudioI18n()
  const [promptLibOpen, setPromptLibOpen] = useState(false)
  const [roughCutOpen, setRoughCutOpen] = useState(false)
  const [roughCutOrder, setRoughCutOrder] = useState<'storyboard' | 'canvas'>('storyboard')
  const [roughCutBgmAssetId, setRoughCutBgmAssetId] = useState('')
  const [roughCutSubtitles, setRoughCutSubtitles] = useState(true)
  const [roughCutRunning, setRoughCutRunning] = useState(false)
  const [roughCutError, setRoughCutError] = useState('')
  const [roughCutResult, setRoughCutResult] = useState<{ outputPath: string; srtPath?: string; durationSec: number; shotCount: number; assetId?: string } | null>(null)
  const [injectedPrompt, setInjectedPrompt] = useState<{ text: string; aspectRatio?: VideoAspectPreset; mode?: VideoTaskMode; seq: number } | null>(null)
  const [restoredForm, setRestoredForm] = useState<{ seq: number; form: VideoGeneratorFormSnapshot } | null>(null)
  const [previewTarget, setPreviewTarget] = useState<VideoPreviewTarget | null>(null)
  const [historyCount, setHistoryCount] = useState(0)
  const [pendingMap, setPendingMap] = useState<Record<string, PendingVideoJob>>(loadPendingVideoJobs)
  const recordingRef = useRef<Set<string>>(new Set())
  const historyAttemptsRef = useRef<Map<string, number>>(new Map())
  const historyRetryTimerRef = useRef<number | null>(null)
  const autoPreviewInitRef = useRef(false)

  useEffect(() => () => {
    if (historyRetryTimerRef.current !== null) window.clearTimeout(historyRetryTimerRef.current)
  }, [])
  const studioRef = useRef(studio)
  studioRef.current = studio
  const notifyRef = useRef(onNotify)
  notifyRef.current = onNotify

  useEffect(() => {
    try {
      window.sessionStorage.setItem(PENDING_JOBS_STORAGE_KEY, JSON.stringify(pendingMap))
    } catch {
      // Ignore sessionStorage quota errors.
    }
  }, [pendingMap])

  useEffect(() => {
    let disposed = false
    const loadCount = async () => {
      try {
        const res = await window.directCut?.videoHistory?.list()
        if (!disposed && res?.ok) setHistoryCount(res.items.length)
      } catch {
        // Ignore transient bridge errors.
      }
    }
    void loadCount()
    const onChanged = () => void loadCount()
    window.addEventListener(VIDEO_HISTORY_CHANGED_EVENT, onChanged)
    return () => {
      disposed = true
      window.removeEventListener(VIDEO_HISTORY_CHANGED_EVENT, onChanged)
    }
  }, [])

  useEffect(() => {
    if (!showcasePreview) return
    autoPreviewInitRef.current = true
    setPreviewTarget(showcasePreview)
  }, [showcasePreview])

  // Auto-preview an existing video take on first mount when the project already has renders.
  useEffect(() => {
    if (autoPreviewInitRef.current || previewTarget || !studio.studioLoaded) return
    const withTakes = studio.shots.filter((s) => s.mode !== 'image' && s.mode !== 'upscale_only' && s.takes.some((tk) => isVideoMediaPath(tk.outputPath)))
    const shot = withTakes[0]
    if (!shot) return
    const takes = shot.takes.filter((tk) => isVideoMediaPath(tk.outputPath))
    const take = takes.find((tk) => tk.id === shot.activeTakeId) || takes[takes.length - 1]
    if (!take) return
    autoPreviewInitRef.current = true
    setPreviewTarget({
      shotId: shot.id,
      takeId: take.id,
      outputPath: take.outputPath,
      name: shot.title,
      prompt: shot.prompt,
      wallSec: take.wallSec || 0,
      width: take.width || shot.width,
      height: take.height || shot.height,
      durationSec: take.durationSec || 0,
      hasAudio: Boolean(take.hasAudio)
    })
  }, [previewTarget, studio.shots, studio.studioLoaded])

  // Watch tracked async jobs: persist completed videos into SQLite history and update preview + elapsed badge.
  useEffect(() => {
    const entries = Object.values(pendingMap)
    if (entries.length === 0) return
    const run = async () => {
      for (const item of entries) {
        const job = studio.jobs.find((j) => j.jobId === item.jobId)
        if (!job) continue
        if (job.status === 'failed' || job.status === 'cancelled') {
          setPendingMap((prev) => {
            if (!prev[item.jobId]) return prev
            const next = { ...prev }
            delete next[item.jobId]
            return next
          })
          if (job.status === 'failed') {
            notifyRef.current(t('videoFailedToast', { reason: (job.error || '').slice(0, 160) || 'Render error' }), true)
          }
          continue
        }
        if (job.status !== 'completed' || recordingRef.current.has(item.jobId)) continue
        if ((historyAttemptsRef.current.get(item.jobId) || 0) >= 3) continue
        const outputPath = job.outputPath
        if (!outputPath) continue
        recordingRef.current.add(item.jobId)
        const shotId = job.shotId || item.shotId
        const shot = studio.shots.find((s) => s.id === shotId)
        const take = shot
          ? shot.takes.find((tk) => tk.outputPath === outputPath) || shot.takes[shot.takes.length - 1] || null
          : null
        const wallSec = take?.wallSec || job.wallSec || 0
        let historyStored = false
        try {
          const entry = buildVideoHistoryEntry({
            form: {
              ...item.form,
              name:
                item.form.name.trim() ||
                shot?.title ||
                item.form.prompt.trim().replace(/\s+/g, ' ').slice(0, 32) ||
                'Video'
            },
            result: {
              shotId,
              takeId: take?.id || '',
              outputPath,
              wallSec,
              width: take?.width || shot?.width || item.form.width,
              height: take?.height || shot?.height || item.form.height,
              durationSec: take?.durationSec || item.form.durationSec,
              tier: job.tier || 'draft',
              model: item.form.videoEngine
            }
          })
          const storeRes = await window.directCut?.videoHistory?.add(entry)
          historyStored = storeRes?.ok === true
          if (!historyStored) throw new Error(storeRes?.error || 'History bridge unavailable')
          historyAttemptsRef.current.delete(item.jobId)
          window.dispatchEvent(new CustomEvent(VIDEO_HISTORY_CHANGED_EVENT))
        } catch (error) {
          const attempts = (historyAttemptsRef.current.get(item.jobId) || 0) + 1
          historyAttemptsRef.current.set(item.jobId, attempts)
          notifyRef.current(t('videoHistoryPersistFailedToast', { reason: error instanceof Error ? error.message : String(error) }), true)
          if (attempts < 3 && historyRetryTimerRef.current === null) {
            historyRetryTimerRef.current = window.setTimeout(() => {
              historyRetryTimerRef.current = null
              void studioRef.current.refreshState()
            }, 1500)
          }
        }
        setPreviewTarget({
          shotId,
          takeId: take?.id || '',
          outputPath,
          name: shot?.title || item.form.name || item.form.prompt.slice(0, 32),
          prompt: shot?.prompt || item.form.prompt,
          wallSec,
          width: take?.width || shot?.width || item.form.width,
          height: take?.height || shot?.height || item.form.height,
          durationSec: take?.durationSec || item.form.durationSec,
          hasAudio: Boolean(take?.hasAudio)
        })
        if (shotId) void studioRef.current.handleSelectShotById(shotId)
        notifyRef.current(t('videoCompletedToast', { sec: wallSec.toFixed(2) }), false)
        if (shouldRemovePendingVideoJob(job.status, historyStored)) {
          setPendingMap((prev) => {
            if (!prev[item.jobId]) return prev
            const next = { ...prev }
            delete next[item.jobId]
            return next
          })
        }
        recordingRef.current.delete(item.jobId)
      }
    }
    void run()
  }, [pendingMap, studio.jobs, studio.shots, t])

  const handleSubmitGeneration = async (form: VideoGeneratorFormSnapshot): Promise<boolean> => {
    await studio.ensureStudioLoaded()
    const isSwap = form.mode === 'viggle_swap'
    const fallbackTitle = form.prompt.trim().replace(/\s+/g, ' ').slice(0, 36) || (isSwap ? t('videoSwapDefaultName') : 'Video Shot')
    const shotParams = videoFormToShotParams(form, fallbackTitle)
    const addRes = await studio.runAction<{ shotId: string }>('add_shot', shotParams, undefined, false)
    if (!addRes?.shotId) {
      onNotify(t(isSwap ? 'videoSwapSubmitFailedToast' : 'videoSubmitFailedToast'), true)
      return false
    }
    const shotId = addRes.shotId
    const refPayload = buildVideoShotRefsPayload(shotId, form)
    if (Object.keys(refPayload).length > 1) {
      const bindRes = await studio.runAction('bind_shot_refs', refPayload, undefined, false)
      if (isSwap && !bindRes) {
        onNotify(t('videoSwapSubmitFailedToast'), true)
        return false
      }
    }
    const renderArgs: Record<string, unknown> = { shotId, async: true }
    if (form.vramBudget.trim()) renderArgs.vramBudget = form.vramBudget.trim()
    const renderRes = await studio.runAction<{ jobId?: string }>('render_shot_draft', renderArgs, undefined, false)
    if (!renderRes?.jobId) {
      onNotify(t(isSwap ? 'videoSwapSubmitFailedToast' : 'videoSubmitFailedToast'), true)
      return false
    }
    const jobId = renderRes.jobId
    setPendingMap((prev) => ({
      ...prev,
      [jobId]: { jobId, shotId, form: JSON.parse(JSON.stringify(form)) as VideoGeneratorFormSnapshot, submittedAt: Date.now() }
    }))
    void studio.handleSelectShotById(shotId)
    onNotify(t(isSwap ? 'videoSwapSubmittedToast' : 'videoSubmittedToast'), false)
    return true
  }

  const handleRestoreForm = (form: VideoGeneratorFormSnapshot) => {
    setRestoredForm((prev) => ({ form: JSON.parse(JSON.stringify(form)) as VideoGeneratorFormSnapshot, seq: (prev?.seq || 0) + 1 }))
    onNavigateSubMode(form.mode === 'viggle_swap' ? 'mode-video-swap' : 'mode-video-create')
  }

  const handleUsePromptExample = (item: VideoPromptExample) => {
    setInjectedPrompt((prev) => ({
      text: item.prompt,
      aspectRatio: item.aspectRatio,
      mode: item.mode === 'i2va' ? undefined : item.mode,
      seq: (prev?.seq || 0) + 1
    }))
    setPromptLibOpen(false)
    if (subMode !== 'mode-video-create') onNavigateSubMode('mode-video-create')
    onNotify(t('videoPromptAppliedToast'), false)
  }

  const promptLibraryModal = promptLibOpen ? (
    <VideoPromptLibraryModal language={language} onClose={() => setPromptLibOpen(false)} onUse={handleUsePromptExample} />
  ) : null

  const runRoughCut = async () => {
    if (roughCutRunning) return
    setRoughCutRunning(true)
    setRoughCutError('')
    try {
      const args: Record<string, unknown> = {
        order: roughCutOrder,
        includeAudio: true,
        bgmVolume: 0.25,
        subtitles: roughCutSubtitles,
        width: studio.project && studio.project.targetWidth < studio.project.targetHeight ? 720 : 1280,
        height: studio.project && studio.project.targetWidth < studio.project.targetHeight ? 1280 : 720
      }
      if (roughCutBgmAssetId) args.bgmAssetId = roughCutBgmAssetId
      const r = await window.directStudio?.callTool<Record<string, unknown>>('stitch_rough_cut', args)
      const payload = ((r?.data && typeof r.data === 'object' ? r.data : {}) as Record<string, unknown>)
      if (!r?.ok || payload.ok === false || !payload.outputPath) {
        setRoughCutError(r?.error || String(payload.error || t('videoRoughCutFailMsg')))
        return
      }
      setRoughCutResult({
        outputPath: String(payload.outputPath),
        srtPath: typeof payload.srtPath === 'string' ? payload.srtPath : '',
        durationSec: Number(payload.durationSec || 0),
        shotCount: Number(payload.shotCount || 0),
        assetId: typeof payload.assetId === 'string' ? payload.assetId : undefined
      })
      await studio.refreshState()
      window.dispatchEvent(new CustomEvent(VIDEO_HISTORY_CHANGED_EVENT))
    } catch (err) {
      setRoughCutError(err instanceof Error ? err.message : String(err))
    } finally {
      setRoughCutRunning(false)
    }
  }

  const audioAssets = useMemo(() => studio.assets.filter((a) => a.kind === 'audio'), [studio.assets])
  const roughCutModal = roughCutOpen ? (
    <div
      className="ipl-overlay"
      data-testid="video-rough-cut-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) setRoughCutOpen(false)
      }}
    >
      <div className="ipl-modal vid-panel" role="dialog" aria-modal="true" aria-label={t('videoRoughCutTitle')} data-testid="video-rough-cut-modal" style={{ maxWidth: 720, height: 'auto', maxHeight: '88vh' }}>
        <header className="ipl-header">
          <div className="ipl-header-copy">
            <h3 className="ipl-title"><StudioIcon name="clapper" size={16} /> {t('videoRoughCutTitle')}</h3>
            <p className="ipl-subtitle">{t('videoRoughCutSub')}</p>
          </div>
          <button type="button" className="btn btn-xs" data-testid="btn-video-rough-cut-close" onClick={() => setRoughCutOpen(false)}>
            {t('videoRoughCutCloseBtn')}
          </button>
        </header>
        <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12, overflowY: 'auto' }}>
          <div className="vid-field-row">
            <div className="vid-field">
              <label>{t('videoRoughCutOrderLabel')}</label>
              <select className="select" data-testid="video-rough-cut-order" value={roughCutOrder} onChange={(e) => setRoughCutOrder(e.target.value as 'storyboard' | 'canvas')}>
                <option value="storyboard">{t('videoRoughCutOrderStory')}</option>
                <option value="canvas">{t('videoRoughCutOrderCanvas')}</option>
              </select>
            </div>
            <div className="vid-field">
              <label>{t('videoRoughCutBgmLabel')}</label>
              <select className="select" data-testid="video-rough-cut-bgm" value={roughCutBgmAssetId} onChange={(e) => setRoughCutBgmAssetId(e.target.value)}>
                <option value="">{t('videoRoughCutBgmNone')}</option>
                {audioAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          </div>
          <label className="vid-toggle-item" style={{ fontSize: 11.5 }}>
            <input type="checkbox" data-testid="video-rough-cut-subtitles" checked={roughCutSubtitles} onChange={(e) => setRoughCutSubtitles(e.target.checked)} />
            {t('videoRoughCutSubsLabel')}
          </label>
          <div>
            <button type="button" className="btn btn-sm uxsa-btn-strong" data-testid="btn-video-rough-cut-run" disabled={roughCutRunning} onClick={() => void runRoughCut()}>
              {roughCutRunning ? t('videoRoughCutRunningBtn') : t('videoRoughCutRunBtn')}
            </button>
          </div>
          {roughCutError && <div className="vid-form-hint" data-testid="video-rough-cut-error">{roughCutError}</div>}
          {roughCutResult && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="video-rough-cut-result">
              <div className="vid-monitor-box" style={{ maxHeight: '36vh' }}>
                <video key={roughCutResult.outputPath} controls data-testid="video-rough-cut-player" src={buildMediaUrl(roughCutResult.outputPath)} />
              </div>
              <div className="vid-spec-summary" data-testid="video-rough-cut-summary">
                {t('videoRoughCutSummary', { shots: roughCutResult.shotCount, sec: roughCutResult.durationSec.toFixed(2) })}
              </div>
              <div className="img-lib-detail-path">{roughCutResult.outputPath}</div>
              <div>
                <button
                  type="button"
                  className="btn btn-xs"
                  data-testid="btn-video-rough-cut-to-timeline"
                  onClick={() => {
                    if (onSendVideoToTimeline) void onSendVideoToTimeline(roughCutResult.outputPath)
                  }}
                >
                  <StudioIcon name="film" size={11} /> {t('videoToTimelineBtn')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  ) : null

  const videoShotsCount = useMemo(
    () => studio.shots.filter((s) => s.mode !== 'image' && s.mode !== 'upscale_only').length,
    [studio.shots]
  )
  const videoTakesCount = useMemo(
    () =>
      studio.shots.reduce(
        (acc, s) => acc + (s.mode === 'image' || s.mode === 'upscale_only' ? 0 : s.takes.filter((tk) => isVideoMediaPath(tk.outputPath)).length),
        0
      ),
    [studio.shots]
  )

  const telaGate = (
    <>
      <TelaGlobalConfigBar
        language={language}
        idPrefix="video-tela-global"
        telaStatus={studio.telaStatus}
        onRefresh={async () => {
          await Promise.all([studio.refreshState(), studio.refreshHardware(), studio.refreshTelaStatus()])
        }}
        onOpenSettings={onOpenTelaSettings}
        onNotify={onNotify}
      />
      {studio.showTelaUnconfiguredBanner && (
        <div className="dc-tela-banner">
          <div className="dc-tela-banner-main">
            <StudioIcon name="alert" size={13} />
            <span>{t('videoStageTelaBannerText')}</span>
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

  const stageToolbar = (
    <StageToolbar
      testId="video-stage-toolbar"
      left={
        <span className="img-lib-toolbar-info">
          <span className={`img-stage-engine-pill ${studio.telaStatus?.configured ? 'is-ready' : ''}`} data-testid="video-stage-engine-status">
            <StudioIcon name={studio.telaStatus?.configured ? 'check' : 'alert'} size={11} />
            {studio.telaStatus?.configured ? t('imgStageEngineReady') : t('imgStageEngineUnconfigured')}
          </span>
          <span className="img-lib-count-pill" data-testid="video-stage-count-pill">
            {t('videoStageCount', { shots: videoShotsCount, takes: videoTakesCount })}
          </span>
          {Object.keys(pendingMap).length > 0 && (
            <span className="img-lib-count-pill" data-testid="video-rendering-indicator">
              {t('videoJobStatusRunning')} · {Object.keys(pendingMap).length}
            </span>
          )}
        </span>
      }
      right={
        <div className="img-lib-toolbar-actions">
          <button
            type="button"
            className="tool-btn"
            data-testid="btn-video-rough-cut"
            onClick={() => {
              setRoughCutResult(null)
              setRoughCutError('')
              setRoughCutOpen(true)
            }}
          >
            <StudioIcon name="clapper" size={12} /> {t('videoRoughCutBtn')}
          </button>
          <button type="button" className="tool-btn" data-testid="btn-video-history-entry" onClick={() => onNavigateSubMode('mode-video-history')}>
            <StudioIcon name="clock" size={12} /> {t('videoHistoryTitle')}{historyCount > 0 ? ` (${historyCount})` : ''}
          </button>
          <button type="button" className="tool-btn img-prompt-lib-entry" data-testid="btn-video-prompt-lib" onClick={() => setPromptLibOpen(true)}>
            <StudioIcon name="bulb" size={12} /> {t('videoPromptLibBtn')}
          </button>
          <button
            type="button"
            className="tool-btn"
            data-testid="btn-video-stage-refresh"
            disabled={studio.busy}
            onClick={() => void Promise.all([studio.refreshState(), studio.refreshHardware(), studio.refreshTelaStatus()])}
          >
            <StudioIcon name="refresh" size={12} /> {t('videoStageRefreshBtn')}
          </button>
          <button
            type="button"
            className="tool-btn"
            data-testid="btn-video-stage-import"
            onClick={async () => {
              const p = await window.directStudio?.pickFile?.({
                title: t('videoStageImportVideoBtn'),
                filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi'] }]
              })
              if (!p) return
              await studio.runAction('import_asset', { path: p, kind: 'scene' }, t('videoStageImportedToast'))
            }}
          >
            <StudioIcon name="folder" size={12} /> {t('videoStageImportVideoBtn')}
          </button>
          {onOpenModelDownload && (
            <button type="button" className="tool-btn" data-testid="btn-video-stage-models" onClick={() => onOpenModelDownload()}>
              <StudioIcon name="package" size={12} /> {t('imgStageModelsBtn')}
            </button>
          )}
          <button type="button" className="tool-btn" data-testid="btn-video-stage-settings" onClick={onOpenTelaSettings}>
            <StudioIcon name="gear" size={12} /> {t('imgStageEngineSettingsBtn')}
          </button>
        </div>
      }
    />
  )

  if (subMode === 'mode-video-history') {
    return (
      <>
        <VideoHistoryPanel
          language={language}
          onNavigateToGenerator={({ form }) => handleRestoreForm(form)}
          onOpenWorkbench={(shotId) => {
            void studio.ensureStudioLoaded().then(() => {
              if (shotId) void studio.handleSelectShotById(shotId)
              onOpenProduceWorkbench(shotId)
            })
          }}
          onSendVideoToTimeline={onSendVideoToTimeline}
          onNotify={onNotify}
        />
        {promptLibraryModal}
      </>
    )
  }

  if (subMode === 'mode-video-library') {
    return (
      <>
        <VideoLibraryPanel
          language={language}
          studio={studio}
          onRestoreForm={handleRestoreForm}
          onSendVideoToTimeline={onSendVideoToTimeline}
          onNotify={onNotify}
        />
        {promptLibraryModal}
      </>
    )
  }

  return (
    <>
      <VideoCreatePanel
        key={subMode}
        language={language}
        studio={studio}
        injectedPrompt={injectedPrompt}
        restoredForm={restoredForm}
        fixedMode={subMode === 'mode-video-swap' ? 'viggle_swap' : undefined}
        selectedShotId={studio.uiState?.selectedShotId || ''}
        previewTarget={previewTarget}
        onSelectPreview={setPreviewTarget}
        onSubmitGeneration={handleSubmitGeneration}
        onOpenPromptLibrary={() => setPromptLibOpen(true)}
        onOpenModelDownload={onOpenModelDownload}
        onOpenWorkbench={(shotId) => {
          void studio.ensureStudioLoaded().then(() => {
            if (shotId) void studio.handleSelectShotById(shotId)
            onOpenProduceWorkbench(shotId)
          })
        }}
        onSendVideoToTimeline={onSendVideoToTimeline}
        onNotify={onNotify}
        toolbar={stageToolbar}
        telaGate={telaGate}
      />
      {promptLibraryModal}
      {roughCutModal}
    </>
  )
}

export const VideoStage: React.FC<VideoStageProps> = (props) => (
  <StudioI18nProvider lang={props.language}>
    <VideoStageInner {...props} />
  </StudioI18nProvider>
)
