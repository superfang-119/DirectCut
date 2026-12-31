// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import { StudioIcon, type StudioIconName } from '../components/Icons'
import { PromptTextarea } from '../components/PromptInput'
import type { AppLanguage } from '../i18n'
import { useStudioI18n, type StudioTranslationKey } from '../i18nStudio'
import { buildMediaUrl, type QualityTier } from '../studio/studioTypes'
import { isImageLibraryAsset } from '../../../shared/imageLibraryModel'
import {
  alignVideoDurationFrames,
  buildVideoFormSnapshot,
  DEFAULT_VIDEO_FORM_SNAPSHOT,
  resolveVideoPresetDims,
  validateVideoForm,
  VIDEO_ASPECT_PRESETS,
  VIDEO_RESOLUTION_PRESETS,
  type VideoAspectPreset,
  type VideoGeneratorFormSnapshot,
  type VideoResolutionPreset,
  type VideoTaskMode
} from '../../../shared/videoHistoryModel'
import { isVideoMediaPath, resolveVideoPreviewShotId } from '../../../shared/videoLibraryModel'
import { getStandaloneVideoEngines } from '../studio/components/inspector/ShotInspectorHeader'
import type { StudioWorkspaceController } from './useStudioWorkspace'
import { buildVideoFormFromShot, modeLabelKeyFor, type VideoPreviewTarget } from './videoStageTypes'

export interface VideoCreatePanelProps {
  language: AppLanguage
  studio: StudioWorkspaceController
  injectedPrompt?: { text: string; aspectRatio?: VideoAspectPreset; mode?: VideoTaskMode; seq: number } | null
  restoredForm?: { seq: number; form: VideoGeneratorFormSnapshot } | null
  fixedMode?: 'viggle_swap'
  selectedShotId: string
  previewTarget: VideoPreviewTarget | null
  onSelectPreview: (target: VideoPreviewTarget | null) => void
  onSubmitGeneration: (form: VideoGeneratorFormSnapshot) => Promise<boolean>
  onOpenPromptLibrary: () => void
  onOpenModelDownload?: (packId?: string) => void
  onOpenWorkbench: (shotId?: string) => void
  onSendVideoToTimeline?: (filePath: string) => Promise<void> | void
  onNotify: (msg: string, err?: boolean) => void
  toolbar?: React.ReactNode
  telaGate?: React.ReactNode
}

const MODE_ITEMS: Array<{ id: VideoTaskMode; labelKey: StudioTranslationKey; icon: StudioIconName }> = [
  { id: 't2va', labelKey: 'videoModeT2va', icon: 'edit' },
  { id: 'i2va', labelKey: 'videoModeI2va', icon: 'image' },
  { id: 'fl2va', labelKey: 'videoModeFl2va', icon: 'film' },
  { id: 'ref2va', labelKey: 'videoModeRef2va', icon: 'puzzle' },
  { id: 'motion2va', labelKey: 'videoModeMotion2va', icon: 'motion' }
]

const STATUS_LABEL_KEYS: Record<string, StudioTranslationKey> = {
  queued: 'videoJobStatusQueued',
  running: 'videoJobStatusRunning',
  completed: 'videoJobStatusCompleted',
  failed: 'videoJobStatusFailed',
  cancelled: 'videoJobStatusCancelled'
}

export const VideoCreatePanel: React.FC<VideoCreatePanelProps> = ({
  language,
  studio,
  injectedPrompt,
  restoredForm,
  fixedMode,
  selectedShotId,
  previewTarget,
  onSelectPreview,
  onSubmitGeneration,
  onOpenPromptLibrary,
  onOpenModelDownload,
  onOpenWorkbench,
  onSendVideoToTimeline,
  onNotify,
  toolbar,
  telaGate
}) => {
  const { t } = useStudioI18n()
  const [form, setForm] = useState<VideoGeneratorFormSnapshot>(() =>
    fixedMode ? buildVideoFormSnapshot({ mode: fixedMode, videoEngine: fixedMode }) : { ...DEFAULT_VIDEO_FORM_SNAPSHOT }
  )
  const isSwapMode = form.mode === 'viggle_swap'
  const isViggleMode = isSwapMode || form.mode === 'viggle_edit'
  const viggleReady = studio.hwStatus?.videoCapabilities?.viggleSwap === true
  const modelGate = isSwapMode && Boolean(studio.telaStatus?.configured) && !viggleReady
  const [submitting, setSubmitting] = useState(false)
  const [copied, setCopied] = useState(false)
  const [refineTier, setRefineTier] = useState<'balanced_latent_up' | 'native_1080p' | 'refine_7b'>('balanced_latent_up')
  const [upscaleEngine, setUpscaleEngine] = useState('relayvsr_x2')
  const [latentOpen, setLatentOpen] = useState(false)
  const [latentSaveMaster, setLatentSaveMaster] = useState(true)
  const [latentUseExtend, setLatentUseExtend] = useState(false)
  const [earlyStepText, setEarlyStepText] = useState('2')
  const [resumeToken, setResumeToken] = useState<{ latentPath: string; step: number } | null>(null)
  const [latentSegments, setLatentSegments] = useState<string[]>([])
  const [latentBusy, setLatentBusy] = useState(false)

  const runLatentOp = async (extraArgs: Record<string, unknown>) => {
    const targetShotId = previewShot?.id || selectedShotId
    if (!targetShotId || latentBusy || !window.directCut?.callMcpTool) return
    setLatentBusy(true)
    try {
      const res = await window.directCut.callMcpTool('render_shot_draft', { shotId: targetShotId, ...extraArgs })
      const d = (res?.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>
      if (!res?.ok || d.ok === false) {
        onNotify(String(res?.error || d.error || res?.text || 'Render failed'), true)
        return
      }
      const latPath = typeof d.latentPath === 'string' ? d.latentPath : ''
      if (latPath) {
        setLatentSegments((prev) => (prev.includes(latPath) ? prev : [...prev, latPath]))
      }
      if (typeof d.resumeStep === 'number' && latPath) {
        setResumeToken({ latentPath: latPath, step: d.resumeStep })
      }
      onNotify(t('latentDoneToast'), false)
      await studio.refreshState()
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), true)
    } finally {
      setLatentBusy(false)
    }
  }

  useEffect(() => {
    if (!injectedPrompt) return
    setForm((prev) => {
      const next = { ...prev, prompt: injectedPrompt.text }
      if (fixedMode) {
        next.mode = fixedMode
        next.videoEngine = fixedMode
      } else if (injectedPrompt.mode) {
        next.mode = injectedPrompt.mode
      }
      if (injectedPrompt.aspectRatio) {
        next.aspectRatio = injectedPrompt.aspectRatio
        const dims = resolveVideoPresetDims(next.resolutionTier, next.aspectRatio)
        next.width = dims.width
        next.height = dims.height
      }
      return next
    })
  }, [fixedMode, injectedPrompt])

  useEffect(() => {
    if (!restoredForm) return
    setForm({
      ...restoredForm.form,
      ...(fixedMode ? { mode: fixedMode, videoEngine: fixedMode } : {}),
      refAssetIds: [...restoredForm.form.refAssetIds]
    })
  }, [fixedMode, restoredForm])

  const engines = useMemo(() => getStandaloneVideoEngines(language), [language])
  const imageAssets = useMemo(() => studio.assets.filter((a) => isImageLibraryAsset(a)), [studio.assets])
  const videoAssets = useMemo(() => studio.assets.filter((a) => a.kind !== 'audio' && isVideoMediaPath(a.filePath)), [studio.assets])
  const videoShots = useMemo(
    () => studio.shots.filter((s) => s.mode !== 'image' && s.mode !== 'upscale_only' && (!fixedMode || s.mode === fixedMode)),
    [fixedMode, studio.shots]
  )
  const previewShot = useMemo(
    () => studio.shots.find((s) => s.id === resolveVideoPreviewShotId(previewTarget?.shotId, selectedShotId)) || null,
    [previewTarget?.shotId, selectedShotId, studio.shots]
  )
  const previewTakes = useMemo(
    () => (previewShot ? previewShot.takes.filter((tk) => isVideoMediaPath(tk.outputPath)) : []),
    [previewShot]
  )
  const videoShotIds = useMemo(() => new Set(videoShots.map((s) => s.id)), [videoShots])
  const visibleJobs = useMemo(() => {
    const list = studio.jobs.filter((j) => videoShotIds.has(j.shotId))
    const rank = (st: string) => (st === 'running' ? 0 : st === 'queued' ? 1 : 2)
    return [...list].sort((a, b) => rank(a.status) - rank(b.status)).slice(0, 12)
  }, [studio.jobs, videoShotIds])

  const invalidReason = validateVideoForm(form)
  const invalidText =
    invalidReason === 'prompt'
      ? t('videoInvalidPrompt')
      : invalidReason === 'firstFrame'
        ? t('videoInvalidFirstFrame')
        : invalidReason === 'lastFrame'
          ? t('videoInvalidLastFrame')
          : invalidReason === 'ref'
            ? t('videoInvalidRef')
            : invalidReason === 'motion'
              ? t('videoInvalidMotion')
              : invalidReason === 'swapSource'
                ? t('videoInvalidSwapSource')
                : invalidReason === 'swapCharacter'
                  ? t('videoInvalidSwapCharacter')
                  : invalidReason === 'pins'
                    ? t('videoInvalidPins')
                    : ''

  const patchForm = (patch: Partial<VideoGeneratorFormSnapshot>) => setForm((prev) => ({ ...prev, ...patch }))

  const setResolution = (tier: VideoResolutionPreset) => {
    const dims = resolveVideoPresetDims(tier, form.aspectRatio)
    patchForm({ resolutionTier: tier, width: dims.width, height: dims.height })
  }

  const setAspect = (ratio: VideoAspectPreset) => {
    const dims = resolveVideoPresetDims(form.resolutionTier, ratio)
    patchForm({ aspectRatio: ratio, width: dims.width, height: dims.height })
  }

  const alignedFrames = alignVideoDurationFrames(form.durationSec, form.fps)

  const pickImageFile = async (field: 'firstFrameAssetId' | 'lastFrameAssetId') => {
    const p = await window.directStudio?.pickFile?.({
      title: isSwapMode ? t('videoSwapPickCharacterBtn') : field === 'firstFrameAssetId' ? t('videoPickFirstFrameBtn') : t('videoPickLastFrameBtn'),
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    if (!p) return
    const res = await studio.runAction<{ assetId: string }>('import_asset', { path: p, kind: isSwapMode ? 'character' : 'scene' }, t('videoStageImportedToast'))
    if (res?.assetId) patchForm({ [field]: res.assetId })
  }

  const pickMotionFile = async () => {
    const p = await window.directStudio?.pickFile?.({
      title: isViggleMode ? t('videoSwapPickSourceBtn') : t('videoPickMotionBtn'),
      filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi'] }]
    })
    if (!p) return
    patchForm({ motionVideoPath: p })
  }

  const toggleRefAsset = (assetId: string) => {
    const cur = form.refAssetIds
    patchForm({ refAssetIds: cur.includes(assetId) ? cur.filter((x) => x !== assetId) : [...cur, assetId] })
  }

  const handleSubmit = async () => {
    if (invalidReason || submitting || modelGate) return
    setSubmitting(true)
    try {
      await onSubmitGeneration(form)
    } finally {
      setSubmitting(false)
    }
  }

  const handleCopyPrompt = async (text: string) => {
    if (!text) return
    await window.directCut?.copyText?.(text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  const renderAssetSelect = (
    field: 'firstFrameAssetId' | 'lastFrameAssetId',
    testId: string,
    label: string,
    btnLabel: string,
    btnTestId: string
  ) => {
    const selectedAsset = imageAssets.find((a) => a.id === form[field])
    return (
      <div className="vid-field">
        <label>{label}</label>
        <div style={{ display: 'flex', gap: 5 }}>
          <select
            className="select"
            data-testid={testId}
            style={{ flex: 1, minWidth: 0 }}
            value={form[field]}
            onChange={(e) => patchForm({ [field]: e.target.value })}
          >
            <option value="">{t('videoSelectAssetPlaceholder')}</option>
            {imageAssets.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
          <button type="button" className="tool-btn" data-testid={btnTestId} onClick={() => void pickImageFile(field)}>
            {btnLabel}
          </button>
        </div>
        {selectedAsset && (
          <div className="vid-asset-thumb-preview">
            <img src={buildMediaUrl(selectedAsset.filePath)} alt="" />
            <span>{selectedAsset.name}</span>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="dc-stage-page vid-page" data-testid={isSwapMode ? 'stage-view-video-swap' : 'stage-view-video-create'}>
      {toolbar}
      {telaGate}
      <div className="vid-create-body">
        <section className="vid-panel" data-testid="video-create-form-panel">
          <div className="vid-panel-head">
            <span>{isSwapMode ? t('videoSwapTitle') : t('videoGenerateBtn')}</span>
          </div>
          <div className="vid-form-scroll">
            {isSwapMode ? (
              <>
                <div className="vid-spec-summary" data-testid="video-swap-engine-value">{t('videoSwapEngineLabel')}</div>
                <div className="vid-spec-summary" data-testid="video-swap-model-status" data-ready={viggleReady ? '1' : '0'}>
                  <span>{viggleReady ? t('videoSwapModelReady') : t('videoSwapModelMissing')}</span>
                  {onOpenModelDownload && (
                    <button type="button" className="tool-btn" data-testid="btn-video-swap-models" onClick={() => onOpenModelDownload('viggle_remake')}>
                      {t('videoSwapModelBtn')}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="vid-field">
                  <label>{t('videoCreateModeLabel')}</label>
                  <div className="vid-mode-grid" data-testid="video-mode-group">
                    {MODE_ITEMS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`vid-mode-btn ${form.mode === m.id ? 'is-active' : ''}`}
                        data-testid={`video-mode-${m.id}`}
                        data-mode={m.id}
                        aria-pressed={form.mode === m.id}
                        onClick={() => patchForm({ mode: m.id })}
                      >
                        <StudioIcon name={m.icon} size={12} /> {t(m.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="vid-field">
                  <label>{t('videoCreateEngineLabel')}</label>
                  <select
                    className="select"
                    data-testid="video-engine-select"
                    value={form.videoEngine}
                    onChange={(e) => patchForm({ videoEngine: e.target.value })}
                  >
                    {engines.map((eng) => (
                      <option key={eng.id} value={eng.id}>{eng.label}</option>
                    ))}
                  </select>
                </div>
              </>
            )}

            <div className="vid-field">
              <label>{t('videoNameLabel')}</label>
              <input
                type="text"
                className="input"
                data-testid="video-name-input"
                value={form.name}
                placeholder={t('videoNamePlaceholder')}
                onChange={(e) => patchForm({ name: e.target.value })}
              />
            </div>

            <div className="vid-field">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label>{t('videoPromptLabel')}</label>
                {!isSwapMode && (
                  <button type="button" className="tool-btn" data-testid="btn-video-inline-prompt-lib" onClick={onOpenPromptLibrary}>
                    <StudioIcon name="bulb" size={11} /> {t('videoPromptLibBtn')}
                  </button>
                )}
              </div>
              <PromptTextarea
                data-testid="video-prompt-input"
                lang={language}
                className="input vid-textarea"
                value={form.prompt}
                placeholder={t('videoPromptPlaceholder')}
                onChange={(v) => patchForm({ prompt: v })}
              />
            </div>

            {form.mode !== 't2va' && (
              <>
                {(form.mode === 'i2va' || form.mode === 'fl2va') &&
                  renderAssetSelect('firstFrameAssetId', 'video-first-frame-select', t('videoFirstFrameLabel'), t('videoPickFirstFrameBtn'), 'btn-video-pick-first-frame')}
                {form.mode === 'fl2va' &&
                  renderAssetSelect('lastFrameAssetId', 'video-last-frame-select', t('videoLastFrameLabel'), t('videoPickLastFrameBtn'), 'btn-video-pick-last-frame')}
                {form.mode === 'ref2va' && (
                  <div className="vid-field">
                    <label>{t('videoRefImagesLabel')}</label>
                    {imageAssets.length === 0 ? (
                      <div className="img-lib-field-hint" data-testid="video-ref-empty-hint">{t('videoNoImageAssetsHint')}</div>
                    ) : (
                      <div className="vid-ref-list" data-testid="video-ref-list">
                        {imageAssets.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            className={`vid-ref-chip ${form.refAssetIds.includes(a.id) ? 'is-active' : ''}`}
                            data-testid="video-ref-asset-chip"
                            data-asset-id={a.id}
                            aria-pressed={form.refAssetIds.includes(a.id)}
                            title={a.name}
                            onClick={() => toggleRefAsset(a.id)}
                          >
                            <StudioIcon name="image" size={10} /> <span>{a.name}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="img-lib-field-hint" data-testid="video-ref-count-hint">{t('videoRefAssetsHint', { count: form.refAssetIds.length })}</div>
                  </div>
                )}
                {isSwapMode &&
                  renderAssetSelect('firstFrameAssetId', 'video-swap-character-select', t('videoSwapCharacterLabel'), t('videoSwapPickCharacterBtn'), 'btn-video-swap-pick-character')}
                {(form.mode === 'motion2va' || isViggleMode) && (
                  <div className="vid-field">
                    <label>{isViggleMode ? t('videoSwapSourceLabel') : t('videoMotionVideoLabel')}</label>
                    <select
                      className="select"
                      data-testid={isViggleMode ? 'video-swap-source-select' : 'video-motion-asset-select'}
                      value={form.motionVideoAssetId}
                      onChange={(e) => patchForm({ motionVideoAssetId: e.target.value, ...(e.target.value ? { motionVideoPath: '' } : {}) })}
                    >
                      <option value="">{t('videoSelectAssetPlaceholder')}</option>
                      {videoAssets.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <input
                        type="text"
                        className="input"
                        data-testid={isViggleMode ? 'video-swap-source-path-input' : 'video-motion-path-input'}
                        style={{ flex: 1, minWidth: 0 }}
                        value={form.motionVideoPath}
                        placeholder={isViggleMode ? t('videoSwapSourcePlaceholder') : t('videoMotionPathPlaceholder')}
                        onChange={(e) => patchForm({ motionVideoPath: e.target.value, ...(isViggleMode ? { motionVideoAssetId: '' } : {}) })}
                      />
                      <button
                        type="button"
                        className="tool-btn"
                        data-testid={isViggleMode ? 'btn-video-swap-pick-source' : 'btn-video-pick-motion-file'}
                        onClick={() => void pickMotionFile()}
                      >
                        {isViggleMode ? t('videoSwapPickSourceBtn') : t('videoPickMotionBtn')}
                      </button>
                    </div>
                    {form.mode === 'motion2va' && (
                      <>
                        <label>{t('videoMotionStrengthLabel')}: {form.motionStrength.toFixed(2)}</label>
                        <input
                          type="range"
                          min={0.1}
                          max={1.8}
                          step={0.05}
                          data-testid="video-motion-strength-range"
                          value={form.motionStrength}
                          onChange={(e) => patchForm({ motionStrength: Number(e.target.value) })}
                        />
                      </>
                    )}
                  </div>
                )}
                {isViggleMode && (
                  <>
                    <div className="vid-field-row">
                      <div className="vid-field">
                        <label>{t('videoSwapQuantLabel')}</label>
                        <select className="select" data-testid="video-swap-quant-select" value={form.viggleQuant} onChange={(e) => patchForm({ viggleQuant: e.target.value })}>
                          {['auto', 'nvfp4', 'nvfp4a8', 'int8', 'int4', 'w4a8'].map((quant) => <option key={quant} value={quant}>{quant}</option>)}
                        </select>
                      </div>
                      <div className="vid-field">
                        <label>{t('videoSwapMegapixelsLabel')}</label>
                        <input
                          type="number"
                          className="input"
                          data-testid="video-swap-megapixels-input"
                          min={0.15}
                          max={0.85}
                          step={0.01}
                          value={form.viggleMegapixels}
                          onChange={(e) => patchForm({ viggleMegapixels: Math.max(0.15, Math.min(0.85, Number(e.target.value) || 0.38)) })}
                        />
                      </div>
                    </div>
                    <div className="vid-field">
                      <label>{t('videoSwapPinsLabel')}</label>
                      <input
                        type="text"
                        className="input"
                        data-testid="video-swap-pins-input"
                        value={form.vigglePins}
                        placeholder={t('videoSwapPinsPlaceholder')}
                        onChange={(e) => patchForm({ vigglePins: e.target.value })}
                      />
                    </div>
                    <div className="vid-spec-summary" data-testid="video-swap-audio-hint">{t('videoSwapAudioHint')}</div>
                  </>
                )}
              </>
            )}

            {!isSwapMode && (
              <div className="vid-field">
                <label>{t('videoAudioPromptLabel')}</label>
                <input
                  type="text"
                  className="input"
                  data-testid="video-audio-prompt-input"
                  value={form.audioPrompt}
                  placeholder={t('videoAudioPromptPlaceholder')}
                  onChange={(e) => patchForm({ audioPrompt: e.target.value })}
                />
              </div>
            )}

            {!isSwapMode && form.generateAudio && (
              <div className="vid-field-row">
                <div className="vid-field">
                  <label>{t('videoSpeakerLabel')}</label>
                  <input
                    type="text"
                    className="input"
                    data-testid="video-speaker-input"
                    value={form.speaker}
                    placeholder={t('videoSpeakerPlaceholder')}
                    onChange={(e) => patchForm({ speaker: e.target.value })}
                  />
                </div>
                <div className="vid-field">
                  <label>{t('videoDialogueLabel')}</label>
                  <input
                    type="text"
                    className="input"
                    data-testid="video-dialogue-input"
                    value={form.dialogue}
                    placeholder={t('videoDialoguePlaceholder')}
                    onChange={(e) => patchForm({ dialogue: e.target.value })}
                  />
                </div>
              </div>
            )}

            {!isSwapMode && (
              <div className="vid-field">
                <label>{t('videoSpecLabel')}</label>
                <div className="vid-pill-row">
                  {VIDEO_RESOLUTION_PRESETS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      className={`vid-pill ${form.resolutionTier === tier ? 'is-active' : ''}`}
                      data-testid={`video-res-${tier}`}
                      data-tier={tier}
                      aria-pressed={form.resolutionTier === tier}
                      onClick={() => setResolution(tier)}
                    >
                      {tier}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!isSwapMode && (
              <div className="vid-field">
                <label>{t('videoAspectLabel')}</label>
                <div className="vid-pill-row">
                  {VIDEO_ASPECT_PRESETS.map((ratio) => (
                    <button
                      key={ratio}
                      type="button"
                      className={`vid-pill ${form.aspectRatio === ratio ? 'is-active' : ''}`}
                      data-testid={`video-aspect-${ratio.replace(':', '-')}`}
                      data-ratio={ratio}
                      aria-pressed={form.aspectRatio === ratio}
                      onClick={() => setAspect(ratio)}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="vid-field">
              <label>{t('videoDurationLabel')}</label>
              <div className="vid-pill-row">
                {[2, 3, 5, 8, 10].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`vid-pill ${Math.abs(form.durationSec - sec) < 0.01 ? 'is-active' : ''}`}
                    data-testid={`video-duration-preset-${sec}`}
                    onClick={() => patchForm({ durationSec: sec })}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>

            <div className="vid-field-row">
              <div className="vid-field">
                <label>{t('videoDurationLabel')} (s)</label>
                <input
                  type="number"
                  className="input"
                  data-testid="video-duration-sec-input"
                  min={0.5}
                  max={20}
                  step={0.5}
                  value={form.durationSec}
                  onChange={(e) => patchForm({ durationSec: Math.max(0.5, Number(e.target.value) || 1) })}
                />
              </div>
              <div className="vid-field">
                <label>{t('videoFpsLabel')}</label>
                <input
                  type="number"
                  className="input"
                  data-testid="video-fps-input"
                  min={8}
                  max={60}
                  value={form.fps}
                  onChange={(e) => patchForm({ fps: Math.max(1, Number(e.target.value) || 24) })}
                />
              </div>
              {!isSwapMode && (
                <div className="vid-field">
                  <label>{t('videoStepsLabel')}</label>
                  <input
                    type="number"
                    className="input"
                    data-testid="video-steps-input"
                    min={1}
                    max={120}
                    value={form.steps}
                    onChange={(e) => patchForm({ steps: Math.max(1, Number(e.target.value) || 8) })}
                  />
                </div>
              )}
              <div className="vid-field">
                <label>{t('videoSeedLabel')}</label>
                <div style={{ display: 'flex', gap: 4 }}>
                  <input
                    type="number"
                    className="input"
                    data-testid="video-seed-input"
                    value={form.seed}
                    onChange={(e) => patchForm({ seed: Number(e.target.value) || 0 })}
                  />
                  <button
                    type="button"
                    className="tool-btn"
                    data-testid="btn-video-random-seed"
                    title={t('videoRandomSeedBtn')}
                    onClick={() => patchForm({ seed: Math.floor(Math.random() * 99999999) })}
                  >
                    <StudioIcon name="refresh" size={11} />
                  </button>
                </div>
              </div>
            </div>

            <div className="vid-field">
              <label>{t('videoTwoStageUpscalerLabel')}</label>
              <select
                className="select"
                data-testid="video-two-stage-select"
                value={form.twoStageUpscaler}
                onChange={(e) => patchForm({ twoStageUpscaler: e.target.value })}
              >
                <option value="none">{t('videoTwoStageNone')}</option>
                <option value="relayvsr_x2">RelayVSR 2×</option>
                <option value="relayvsr_x4">RelayVSR 4×</option>
                <option value="seedvr2_7b_lab_1080p">SeedVR2 7B 1080p</option>
                <option value="taomate_refvsr">Taomate RefVSR</option>
              </select>
            </div>

            {!isSwapMode && (
              <div className="vid-toggles">
              <label className="vid-toggle-item">
                <input
                  type="checkbox"
                  data-testid="video-generate-audio-toggle"
                  checked={form.generateAudio}
                  onChange={(e) => patchForm({ generateAudio: e.target.checked })}
                />
                {t('videoGenerateAudioLabel')}
              </label>
              <label className="vid-toggle-item">
                <input
                  type="checkbox"
                  data-testid="video-spark-toggle"
                  checked={form.spark}
                  onChange={(e) => patchForm({ spark: e.target.checked })}
                />
                {t('videoSparkLabel')}
              </label>
              <label className="vid-toggle-item">
                <input
                  type="checkbox"
                  data-testid="video-facefix-toggle"
                  checked={form.facefix}
                  onChange={(e) => patchForm({ facefix: e.target.checked })}
                />
                {t('videoFacefixLabel')}
              </label>
              </div>
            )}

            <div className="vid-spec-summary" data-testid="video-spec-summary">
              {isSwapMode
                ? t('videoSwapSpecSummary', { frames: alignedFrames, sec: (alignedFrames / Math.max(1, form.fps)).toFixed(2), mp: form.viggleMegapixels.toFixed(2) })
                : t('videoSpecSummary', { width: form.width, height: form.height, frames: alignedFrames, sec: (alignedFrames / Math.max(1, form.fps)).toFixed(2) })}
            </div>
          </div>

          <div className="vid-form-footer">
            <button
              type="button"
              className="btn uxsa-btn-strong vid-generate-btn"
              data-testid={isSwapMode ? 'btn-video-swap-generate' : 'btn-video-generate'}
              disabled={Boolean(invalidReason) || submitting || modelGate}
              onClick={() => void handleSubmit()}
            >
              <StudioIcon name="spark" size={13} /> {submitting ? t('videoJobStatusRunning') : isSwapMode ? t('videoSwapGenerateBtn') : t('videoGenerateBtn')}
            </button>
            <div className="vid-form-hint" data-testid="video-form-hint">
              {invalidReason ? invalidText : modelGate ? t('videoSwapModelMissing') : isSwapMode ? t('videoSwapEnqueueHint') : t('videoEnqueueHint')}
            </div>
          </div>
        </section>

        <section className="vid-panel" data-testid="video-preview-panel">
          <div className="vid-panel-head">
            <span>{t('videoPreviewTitle')}</span>
            {previewShot && <span className="vid-task-badge">{t(modeLabelKeyFor(previewShot.mode))}</span>}
          </div>
          <div className="vid-preview-area">
            <div className="vid-monitor-box" data-testid="video-monitor-box">
              {previewTarget ? (
                <>
                  <video
                    key={previewTarget.outputPath}
                    controls
                    data-testid="video-preview-player"
                    src={buildMediaUrl(previewTarget.outputPath)}
                  />
                  {previewTarget.width > 0 && (
                    <span className="vid-corner-badge vid-corner-bottom-left" data-testid="video-preview-spec-badge">
                      {previewTarget.width}×{previewTarget.height} · {previewTarget.durationSec.toFixed(1)}s
                    </span>
                  )}
                  {previewTarget.wallSec > 0 && (
                    <span className="vid-corner-badge vid-corner-bottom-right" data-testid="video-preview-wall-badge" data-sec={previewTarget.wallSec}>
                      {t('videoElapsedBadge', { sec: previewTarget.wallSec.toFixed(2) })}
                    </span>
                  )}
                </>
              ) : (
                <div className="vid-monitor-empty" data-testid="video-preview-empty">
                  <StudioIcon name="video" size={28} />
                  <strong>{t('videoEmptyPreviewTitle')}</strong>
                  <p>{t('videoEmptyPreviewHint')}</p>
                </div>
              )}
            </div>

            <div className="vid-preview-toolbar">
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-video-refine"
                disabled={!previewTarget?.shotId}
                onClick={() => {
                  if (!previewTarget?.shotId) return
                  void studio.runAction('refine_shot', { shotId: previewTarget.shotId, tier: refineTier as QualityTier, async: true }, t('videoRefineSubmittedToast'), false)
                }}
              >
                <StudioIcon name="spark" size={11} /> {t('videoRefineBtn')}
              </button>
              <select
                className="select"
                data-testid="video-refine-tier-select"
                style={{ width: 'auto', fontSize: 11, padding: '3px 6px' }}
                value={refineTier}
                onChange={(e) => setRefineTier(e.target.value as typeof refineTier)}
              >
                <option value="balanced_latent_up">Balanced Latent 1080p</option>
                <option value="native_1080p">Native 1080p</option>
                <option value="refine_7b">{t('videoRefine7bTier')}</option>
              </select>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-video-upscale"
                disabled={!previewTarget}
                onClick={() => {
                  if (!previewTarget) return
                  void studio.runAction(
                    'upscale_media',
                    {
                      inputPath: previewTarget.outputPath,
                      ...(previewTarget.shotId ? { shotId: previewTarget.shotId } : {}),
                      engine: upscaleEngine,
                      autoImport: false,
                      async: true
                    },
                    t('videoUpscaleSubmittedToast'),
                    false
                  )
                }}
              >
                <StudioIcon name="zoom" size={11} /> {t('videoUpscaleBtn')}
              </button>
              <select
                className="select"
                data-testid="video-upscale-engine-select"
                style={{ width: 'auto', fontSize: 11, padding: '3px 6px' }}
                value={upscaleEngine}
                onChange={(e) => setUpscaleEngine(e.target.value)}
              >
                <option value="relayvsr_x2">RelayVSR 2×</option>
                <option value="relayvsr_x4">RelayVSR 4×</option>
                <option value="seedvr2_3b">SeedVR2 3B</option>
                <option value="seedvr2_7b">SeedVR2 7B</option>
              </select>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-video-to-timeline"
                disabled={!previewTarget}
                onClick={() => {
                  if (previewTarget && onSendVideoToTimeline) void onSendVideoToTimeline(previewTarget.outputPath)
                }}
              >
                <StudioIcon name="film" size={11} /> {t('videoToTimelineBtn')}
              </button>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-video-open-folder"
                disabled={!previewTarget}
                onClick={() => {
                  if (previewTarget) void window.directStudio?.openPath?.(previewTarget.outputPath)
                }}
              >
                <StudioIcon name="folder" size={11} /> {t('videoOpenFolderBtn')}
              </button>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-video-copy-prompt"
                disabled={!previewTarget?.prompt}
                onClick={() => void handleCopyPrompt(previewTarget?.prompt || '')}
              >
                <StudioIcon name="clipboard" size={11} /> {copied ? t('videoCopiedBtn') : t('videoCopyPromptBtn')}
              </button>
            </div>

            {previewTarget && (
              <p className="vid-preview-prompt" data-testid="video-preview-prompt">{previewTarget.prompt}</p>
            )}

            {previewShot && previewTakes.length > 0 && (
              <div>
                <div className="vid-sub-section-title" style={{ paddingLeft: 0, paddingTop: 2 }}>{t('videoTakesLabel', { count: previewTakes.length })}</div>
                <div className="vid-take-strip" data-testid="video-take-strip">
                  {previewTakes.map((tk, idx) => {
                    const active = previewTarget && (previewTarget.takeId === tk.id || previewTarget.outputPath === tk.outputPath)
                    return (
                      <button
                        key={tk.id || `${tk.outputPath}_${idx}`}
                        type="button"
                        className={`vid-take-chip ${active ? 'is-active' : ''}`}
                        data-testid="video-take-chip"
                        data-take-id={tk.id}
                        onClick={() => {
                          onSelectPreview({
                            shotId: previewShot.id,
                            takeId: tk.id,
                            outputPath: tk.outputPath,
                            name: previewShot.title,
                            prompt: previewShot.prompt,
                            wallSec: tk.wallSec || 0,
                            width: tk.width || previewShot.width,
                            height: tk.height || previewShot.height,
                            durationSec: tk.durationSec || 0,
                            hasAudio: Boolean(tk.hasAudio)
                          })
                        }}
                      >
                        #{idx + 1} · {tk.tier || 'draft'} · {Number(tk.durationSec || 0).toFixed(1)}s{tk.wallSec > 0 ? ` · ${tk.wallSec.toFixed(1)}s` : ''}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div style={{ border: '1px solid var(--stroke)', borderRadius: 8, padding: '6px 8px', background: 'var(--field)' }} data-testid="video-latent-lab">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <button
                  type="button"
                  className="tool-btn"
                  data-testid="btn-latent-lab-toggle"
                  style={{ border: 'none', background: 'transparent', padding: 0, fontWeight: 600 }}
                  onClick={() => setLatentOpen((v) => !v)}
                >
                  {t('latentLabTitle')} {latentOpen ? '−' : '+'}
                </button>
                <span className="vid-task-badge" title={t('latentSegmentsLabel')}>
                  {t('latentSegmentsLabel')} {latentSegments.length}
                </span>
              </div>
              {latentOpen && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8, fontSize: 11 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <span>{t('latentStopLabel')}</span>
                      <input
                        type="number"
                        className="inspector-input mono"
                        data-testid="input-latent-early-step"
                        style={{ width: 52 }}
                        min={1}
                        max={3}
                        value={earlyStepText}
                        onChange={(e) => setEarlyStepText(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      className="tool-btn"
                      data-testid="btn-latent-early"
                      disabled={latentBusy || !(previewShot?.id || selectedShotId)}
                      onClick={() => {
                        const k = Math.min(3, Math.max(1, Number.parseInt(earlyStepText, 10) || 2))
                        void runLatentOp({ stopAfterStep: k })
                      }}
                    >
                      {t('latentEarlyBtn')}
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      data-testid="btn-latent-resume"
                      disabled={latentBusy || !resumeToken}
                      onClick={() => {
                        if (resumeToken) void runLatentOp({ resumeFromLatent: resumeToken.latentPath, resumeStep: resumeToken.step })
                      }}
                    >
                      {t('latentResumeBtn')}
                    </button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input type="checkbox" checked={latentSaveMaster} onChange={(e) => setLatentSaveMaster(e.target.checked)} data-testid="chk-latent-save-master" />
                      <span>{t('latentSaveToggle')}</span>
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <input
                        type="checkbox"
                        checked={latentUseExtend}
                        disabled={latentSegments.length === 0}
                        onChange={(e) => setLatentUseExtend(e.target.checked)}
                        data-testid="chk-latent-extend-prev"
                      />
                      <span>{t('latentExtendPrevToggle')}</span>
                    </label>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="tool-btn"
                      data-testid="btn-latent-run-segment"
                      disabled={latentBusy || !(previewShot?.id || selectedShotId)}
                      onClick={() => {
                        const lastSeg = latentSegments[latentSegments.length - 1]
                        void runLatentOp({
                          saveLatent: latentSaveMaster,
                          ...(latentUseExtend && lastSeg
                            ? { extendFromPath: lastSeg, extendFrames: form.frames + 17, extendPosition: 'tail' }
                            : {})
                        })
                      }}
                    >
                      {t('latentRunSegmentBtn')}
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      data-testid="btn-latent-stitch"
                      disabled={latentBusy || latentSegments.length === 0 || !(previewShot?.id || selectedShotId)}
                      onClick={() => void runLatentOp({ stitchLatents: latentSegments, stitchOverlaps: ['auto'] })}
                    >
                      {t('latentStitchBtn')}
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      data-testid="btn-latent-clear"
                      disabled={latentBusy || latentSegments.length === 0}
                      onClick={() => setLatentSegments([])}
                    >
                      {t('latentClearBtn')}
                    </button>
                  </div>
                  {latentSegments.length > 0 && (
                    <div style={{ color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={latentSegments.join('\n')}>
                      {latentSegments[latentSegments.length - 1]}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="vid-panel" data-testid="video-tasks-panel">
          <div className="vid-panel-head">
            <span>{isSwapMode ? t('videoSwapTasksTitle') : t('videoTasksTitle')}</span>
            <button type="button" className="tool-btn" data-testid="btn-video-open-workbench" onClick={() => onOpenWorkbench(previewShot?.id)}>
              {t('videoOpenWorkbenchBtn')}
            </button>
          </div>
          <div className="vid-right-scroll">
            <div className="vid-task-list" data-testid="video-task-list">
              {videoShots.length === 0 && <div className="img-lib-empty" data-testid="video-tasks-empty"><p>{t('videoTasksEmpty')}</p></div>}
              {videoShots.map((shot) => {
                const takes = shot.takes.filter((tk) => isVideoMediaPath(tk.outputPath))
                const activeTake = takes.find((tk) => tk.id === shot.activeTakeId) || takes[takes.length - 1] || null
                const isActive = (previewTarget?.shotId || selectedShotId) === shot.id
                return (
                  <div
                    key={shot.id}
                    className={`vid-task-card ${isActive ? 'is-active' : ''}`}
                    data-testid="video-task-card"
                    data-shot-id={shot.id}
                    onClick={() => {
                      void studio.runAction('set_studio_ui', { selectedShotId: shot.id }, undefined, false)
                      if (activeTake) {
                        onSelectPreview({
                          shotId: shot.id,
                          takeId: activeTake.id,
                          outputPath: activeTake.outputPath,
                          name: shot.title,
                          prompt: shot.prompt,
                          wallSec: activeTake.wallSec || 0,
                          width: activeTake.width || shot.width,
                          height: activeTake.height || shot.height,
                          durationSec: activeTake.durationSec || 0,
                          hasAudio: Boolean(activeTake.hasAudio)
                        })
                      }
                    }}
                  >
                    <div className="vid-task-top">
                      <strong title={shot.title}>{shot.code ? `${shot.code} · ` : ''}{shot.title}</strong>
                      <span className="vid-task-badge">{t(modeLabelKeyFor(shot.mode))}</span>
                    </div>
                    <div className="vid-task-meta">
                      <span>{t('videoTakesLabel', { count: takes.length })}</span>
                      {activeTake?.wallSec > 0 && <span>{activeTake.wallSec.toFixed(1)}s</span>}
                    </div>
                    <div className="vid-task-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="tool-btn"
                        data-testid="btn-video-task-restore"
                        data-shot-id={shot.id}
                        onClick={() => {
                          setForm(buildVideoFormFromShot(shot))
                          onNotify(t('videoRestoreShotToast'), false)
                        }}
                      >
                        <StudioIcon name="return" size={10} /> {t('videoLibRestoreBtn')}
                      </button>
                      <button
                        type="button"
                        className="tool-btn"
                        data-testid="btn-video-task-draft"
                        data-shot-id={shot.id}
                        onClick={() => {
                          void studio.runAction('render_shot_draft', { shotId: shot.id, async: true }, t('videoSubmittedToast'), false)
                        }}
                      >
                        <StudioIcon name="play" size={10} /> Draft
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>

            {visibleJobs.length > 0 && (
              <>
                <div className="vid-sub-section-title">{t('videoJobsTitle')} ({visibleJobs.length})</div>
                <div className="vid-job-list" data-testid="video-job-list">
                  {visibleJobs.map((job) => (
                    <div key={job.jobId} className="vid-job-item" data-testid="video-job-item" data-job-id={job.jobId} data-status={job.status}>
                      <div className="vid-job-head">
                        <span className={`vid-job-status st-${job.status}`}>{t(STATUS_LABEL_KEYS[job.status] || 'videoJobStatusQueued')}</span>
                        {job.servedVia && (
                          <span data-testid="video-job-served-via" data-served-via={job.servedVia} style={{ fontSize: 10, color: job.servedVia === 'serve_resident' ? 'var(--accent)' : 'var(--text-dim)' }}>
                            {job.servedVia === 'serve_resident' ? t('servedViaResident') : job.servedVia === 'serve_manual' ? t('servedViaServe') : t('servedViaCli')}
                          </span>
                        )}
                        {job.wallSec > 0 && <span>{job.wallSec.toFixed(1)}s</span>}
                      </div>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={job.label}>{job.label}</div>
                      {job.error && <div className="vid-job-error">{job.error}</div>}
                      {(job.status === 'running' || job.status === 'queued') && (
                        <button
                          type="button"
                          className="tool-btn"
                          data-testid="btn-video-cancel-job"
                          data-job-id={job.jobId}
                          onClick={() => void window.directStudio?.callTool?.('cancel_job', { jobId: job.jobId }).then(() => studio.refreshState())}
                        >
                          {t('videoCancelJobBtn')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
