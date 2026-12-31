// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import {
  buildMediaUrl,
  getFallbackUpscalerModels,
  isVideoPath,
  type LivePreviewState,
  type PreviewConfig,
  type StudioAsset,
  type StudioShot,
  type TelaHardwareStatus,
  type UpscalerModelDescriptor
} from '../studioTypes'
import { useStudioI18n, type UILanguage } from '../../i18nStudio'
import { StudioIcon } from '../../components/Icons'
import { isGlbAsset } from './AssetBrowser'
import { MediaViewer } from './MediaViewer'
import {
  UpscaleParameterForm,
  loadUpscalePrefs,
  type UpscaleFormState,
  type UpscaleRunRequest,
  type UpscaleRunResult
} from './UpscaleDrawer'
import {
  MissingCapabilityBanner,
  resolveMissingCapabilityFromMap,
  type CapabilityStatusMap,
  type MissingCapabilityInfo
} from './inspector/ShotRenderFooter'

export type { UpscaleRunRequest, UpscaleRunResult }

export interface UpscaleStudioViewProps {
  assets: StudioAsset[]
  shots: StudioShot[]
  preselectedAssetId?: string
  busy: boolean
  hwStatus: TelaHardwareStatus | null
  previewConfig: PreviewConfig | null
  livePreview: LivePreviewState | null
  lang?: UILanguage
  missingCapabilityInfo?: MissingCapabilityInfo | null
  capabilities?: CapabilityStatusMap | null
  onOpenModelDownload?: (packId?: string) => void
  onUpdatePreviewConfig: (patch: { previewMode?: 'off' | 'auto' | 'on'; previewProto?: 'kitty' | 'auto' | 'off'; previewScale?: number }) => Promise<void>
  onRunUpscale: (req: UpscaleRunRequest) => Promise<UpscaleRunResult | null>
  onInspectKittyPath: (filePath: string, title: string) => Promise<void>
  onCreateShotFromUpscaledImage: (filePath: string, name: string, width: number, height: number) => Promise<void>
  onOpenFolder: (filePath: string) => void
}

interface UpscaleHistoryEntry {
  id: string
  title: string
  engine: UpscaleRunRequest['engine']
  scale: number
  inputPath: string
  outputPath: string
  inputWidth: number
  inputHeight: number
  width: number
  height: number
  wallSec: number
  peakVram: string
  isVideo: boolean
}

export const UpscaleStudioView: React.FC<UpscaleStudioViewProps> = ({
  assets,
  shots,
  preselectedAssetId,
  busy,
  hwStatus,
  previewConfig,
  livePreview,
  lang,
  missingCapabilityInfo,
  capabilities,
  onOpenModelDownload,
  onUpdatePreviewConfig,
  onRunUpscale,
  onInspectKittyPath,
  onCreateShotFromUpscaledImage,
  onOpenFolder
}) => {
  const { lang: activeLang, t } = useStudioI18n(lang)

  const models: UpscalerModelDescriptor[] = useMemo(() => {
    return hwStatus?.upscalerModels && hwStatus.upscalerModels.length > 0
      ? hwStatus.upscalerModels
      : getFallbackUpscalerModels(activeLang)
  }, [hwStatus, activeLang])

  const mediaAssets = useMemo(
    () =>
      [...assets]
        .filter((a) => a.kind !== 'audio' && a.kind !== 'refmod' && !isGlbAsset(a) && Boolean(a.filePath))
        .reverse(),
    [assets]
  )

  const takeSources = useMemo(() => {
    const out: Array<{ key: string; label: string; path: string; width: number; height: number }> = []
    for (const s of shots) {
      const tk = s.takes.find((x) => x.id === s.activeTakeId) || s.takes[s.takes.length - 1]
      if (tk?.outputPath) {
        out.push({
          key: `${s.id}:${tk.id}`,
          label: `${s.code} · ${s.title} (${tk.width}×${tk.height})`,
          path: tk.outputPath,
          width: tk.width,
          height: tk.height
        })
      }
    }
    return out
  }, [shots])

  const [sourceMode, setSourceMode] = useState<'asset' | 'take' | 'local'>('asset')
  const [selectedAssetId, setSelectedAssetId] = useState('')
  const [selectedTakeKey, setSelectedTakeKey] = useState('')
  const [localFilePath, setLocalFilePath] = useState('')

  const [form, setForm] = useState<UpscaleFormState>(() => loadUpscalePrefs())
  const [running, setRunning] = useState(false)
  const [compareMode, setCompareMode] = useState(false)
  const [history, setHistory] = useState<UpscaleHistoryEntry[]>([])
  const [activeOutputPath, setActiveOutputPath] = useState('')

  useEffect(() => {
    if (preselectedAssetId) {
      setSourceMode('asset')
      setSelectedAssetId(preselectedAssetId)
    } else if (!selectedAssetId && mediaAssets.length > 0) {
      setSelectedAssetId(mediaAssets[0].id)
    }
  }, [preselectedAssetId, mediaAssets, selectedAssetId])

  const activeModel = models.find((m) => m.id === form.engine) || models[0]
  const isSeedvr2 = activeModel.family === 'seedvr2'
  const isRelay = activeModel.family === 'relayvsr'
  const effectiveScale = activeModel.supportsCustomScale ? form.scale : activeModel.defaultScale

  const resolvedMissingCap: MissingCapabilityInfo | null = useMemo(() => {
    if (missingCapabilityInfo) return missingCapabilityInfo
    if (capabilities) {
      return resolveMissingCapabilityFromMap(form.engine, capabilities, activeLang)
    }
    if (!activeModel.available && onOpenModelDownload) {
      return {
        capabilityName: activeModel.label,
        missingFiles: activeModel.missingFiles || [],
        packId: activeModel.id
      }
    }
    return null
  }, [missingCapabilityInfo, capabilities, form.engine, activeLang, activeModel, onOpenModelDownload])

  const canRunSelectedEngine = capabilities
    ? !resolvedMissingCap
    : activeModel.available && !missingCapabilityInfo

  const selectedAsset =
    mediaAssets.find((a) => a.id === selectedAssetId) || (sourceMode === 'asset' ? mediaAssets[0] || null : null)
  const selectedTake = takeSources.find((tk) => tk.key === selectedTakeKey) || null

  const currentSource = useMemo(() => {
    if (sourceMode === 'local' && localFilePath) {
      const name = localFilePath.split(/[\\/]/).pop() || localFilePath
      return { path: localFilePath, name, width: 0, height: 0, assetId: undefined as string | undefined }
    }
    if (sourceMode === 'take' && selectedTake) {
      return {
        path: selectedTake.path,
        name: selectedTake.label,
        width: selectedTake.width,
        height: selectedTake.height,
        assetId: undefined
      }
    }
    if (selectedAsset) {
      return {
        path: selectedAsset.filePath,
        name: selectedAsset.name,
        width: selectedAsset.width,
        height: selectedAsset.height,
        assetId: selectedAsset.id
      }
    }
    if (takeSources.length > 0) {
      const tk = takeSources[0]
      return { path: tk.path, name: tk.label, width: tk.width, height: tk.height, assetId: undefined }
    }
    return { path: '', name: '', width: 0, height: 0, assetId: undefined }
  }, [sourceMode, localFilePath, selectedTake, selectedAsset, takeSources])

  const activeResult = history.find((h) => h.outputPath === activeOutputPath) || null
  const displayOutPath = activeResult?.outputPath || ''
  const displayInPath = activeResult?.inputPath || currentSource.path
  const estWidth = currentSource.width > 0 ? Math.round(currentSource.width * effectiveScale) : 0
  const estHeight = currentSource.height > 0 ? Math.round(currentSource.height * effectiveScale) : 0

  const handlePickLocalFile = async () => {
    const p = await window.directStudio.pickFile({
      title: t('upsPickLocalTitle'),
      filters: [{ name: 'Media (Image & Video)', extensions: ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'mkv'] }]
    })
    if (p) {
      setLocalFilePath(p)
      setSourceMode('local')
      setActiveOutputPath('')
      setCompareMode(false)
    }
  }

  const handleRun = async () => {
    if (!currentSource.path || !canRunSelectedEngine) return
    setRunning(true)
    try {
      const res = await onRunUpscale({
        inputPath: currentSource.path,
        assetId: currentSource.assetId,
        engine: form.engine,
        scale: effectiveScale,
        quant: form.quant,
        colorFix: isSeedvr2 ? form.colorFix : undefined,
        interval: isRelay ? form.interval : undefined,
        detail: isRelay && form.detail >= 0 ? form.detail : undefined,
        batch: isSeedvr2 && form.batch > 0 ? form.batch : undefined,
        overlap: isSeedvr2 && form.overlap > 0 ? form.overlap : undefined,
        tile: form.tile > 0 ? form.tile : undefined,
        tileOverlap: form.tile > 0 && form.tileOverlap > 0 ? form.tileOverlap : undefined,
        noise: isSeedvr2 && form.noise >= 0 ? form.noise : undefined,
        seed: form.seed > 0 ? form.seed : undefined,
        vramBudget: form.vramBudget,
        autoImport: form.autoImport
      })
      if (res?.ok && res.outputPath) {
        const entry: UpscaleHistoryEntry = {
          id: `${Date.now()}`,
          title: `${currentSource.name || 'Upscale'} · ${activeModel.label}`,
          engine: form.engine,
          scale: res.scale || effectiveScale,
          inputPath: res.inputPath || currentSource.path,
          outputPath: res.outputPath,
          inputWidth: res.inputWidth || currentSource.width,
          inputHeight: res.inputHeight || currentSource.height,
          width: res.width,
          height: res.height,
          wallSec: res.wallSec,
          peakVram: res.perf?.peakVram || res.peakVram || '',
          isVideo: res.isVideo || isVideoPath(res.outputPath)
        }
        setHistory((prev) => [entry, ...prev])
        setActiveOutputPath(res.outputPath)
        setCompareMode(true)
      }
    } finally {
      setRunning(false)
    }
  }

  const upscaledGalleryAssets = useMemo(
    () => [...assets].filter((a) => a.tags.includes('upscaled')).reverse(),
    [assets]
  )

  return (
    <main className="image-studio-main" data-testid="region-upscale-studio">
      {/* Left Column: Source + Shared UpscaleParameterForm */}
      <aside className="panel">
        <div className="panel-header">
          <span className="panel-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <StudioIcon name="zoom" size={13} />
            {t('upsStudioTitle')}
          </span>
          <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>{t('upsSubtitleAll')}</span>
        </div>

        <div className="panel-body">
          <div className="edit-box">
            <div className="field-label" style={{ marginBottom: 6 }}>
              <span>{t('upsSourceHeader')}</span>
              <button
                type="button"
                className="btn btn-xs"
                data-testid="btn-upscale-pick-local"
                onClick={() => void handlePickLocalFile()}
              >
                <StudioIcon name="folder" size={12} style={{ marginRight: 4 }} />
                {t('upsPickLocalBtn')}
              </button>
            </div>

            {currentSource.path && (
              <div className="edit-source-row">
                {isVideoPath(currentSource.path) ? (
                  <video className="edit-source-thumb" src={buildMediaUrl(currentSource.path)} muted />
                ) : (
                  <img className="edit-source-thumb" src={buildMediaUrl(currentSource.path)} alt={currentSource.name} />
                )}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {currentSource.name}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                    {isVideoPath(currentSource.path) ? t('upsSourceTypeVideo') : t('upsSourceTypeImage')}
                    {currentSource.width > 0 ? ` · ${currentSource.width}×${currentSource.height}` : ''}
                    {estWidth > 0 ? ` → ${estWidth}×${estHeight}` : ''}
                  </div>
                </div>
              </div>
            )}

            <div className="field" style={{ marginBottom: takeSources.length > 0 ? 6 : 0 }}>
              <select
                className="select"
                data-testid="upscale-source-asset-select"
                value={sourceMode === 'asset' ? selectedAsset?.id || '' : ''}
                onChange={(e) => {
                  setSelectedAssetId(e.target.value)
                  setSourceMode('asset')
                  setActiveOutputPath('')
                  setCompareMode(false)
                }}
              >
                <option value="" disabled={mediaAssets.length > 0}>
                  {mediaAssets.length > 0 ? t('upsSelectAssetPlaceholder') : t('upsSelectAssetEmpty')}
                </option>
                {mediaAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {isVideoPath(a.filePath) ? t('upsTagVideo') : t('upsTagImage')} {a.name} ({a.width}×{a.height})
                  </option>
                ))}
              </select>
            </div>

            {takeSources.length > 0 && (
              <div className="field" style={{ marginBottom: 0 }}>
                <select
                  className="select"
                  data-testid="upscale-source-take-select"
                  value={sourceMode === 'take' ? selectedTakeKey : ''}
                  onChange={(e) => {
                    setSelectedTakeKey(e.target.value)
                    setSourceMode('take')
                    setActiveOutputPath('')
                    setCompareMode(false)
                  }}
                >
                  <option value="">{t('upsSelectTakePlaceholder')}</option>
                  {takeSources.map((tk) => (
                    <option key={tk.key} value={tk.key}>{tk.label}</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <UpscaleParameterForm
            form={form}
            onChange={setForm}
            models={models}
            sourceWidth={currentSource.width}
            sourceHeight={currentSource.height}
            previewConfig={previewConfig}
            lang={activeLang}
            onUpdatePreviewConfig={onUpdatePreviewConfig}
          />
        </div>

        <div style={{ padding: '10px 12px', borderTop: '1px solid var(--stroke)', background: 'var(--panel)' }}>
          {resolvedMissingCap && (
            <MissingCapabilityBanner
              info={resolvedMissingCap}
              lang={activeLang}
              onOpenModelDownload={onOpenModelDownload}
            />
          )}
          <button
            type="button"
            className="btn uxsa-btn-strong"
            data-testid="btn-upscale-run"
            style={{ width: '100%', padding: '8px 12px', fontSize: 13 }}
            title={
              resolvedMissingCap
                ? t('capBlockedTooltip', { capability: resolvedMissingCap.capabilityName })
                : undefined
            }
            disabled={busy || running || !currentSource.path || !canRunSelectedEngine}
            onClick={() => void handleRun()}
          >
            {running ? (
              <>
                <StudioIcon name="hourglass" size={13} style={{ marginRight: 5 }} />
                {t('upsStudioRunning')}
              </>
            ) : (
              <>
                <StudioIcon name="rocket" size={13} style={{ marginRight: 5 }} />
                {t('upsStudioStart', {
                  label: activeModel.label,
                  dims: estWidth > 0 ? ` · ${estWidth}×${estHeight}` : ''
                })}
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Center Column: Shared MediaViewer */}
      <MediaViewer
        lang={activeLang}
        regionTestId="upscale-studio-canvas"
        title={
          activeResult
            ? activeResult.title
            : currentSource.name
              ? t('upsPreviewSourceTitle', { name: currentSource.name })
              : t('upsMonitorTitle')
        }
        subtitle={
          activeResult
            ? `${activeResult.inputWidth > 0 ? `${activeResult.inputWidth}×${activeResult.inputHeight} → ` : ''}${activeResult.width}×${activeResult.height} · ${activeResult.wallSec.toFixed(2)}s${activeResult.peakVram ? ` · ${activeResult.peakVram}` : ''}`
            : undefined
        }
        mediaPath={displayOutPath || currentSource.path}
        busy={busy || running}
        canCompare={Boolean(displayOutPath && displayInPath)}
        compareActive={compareMode}
        compareLabel={t('upsCompareLabel')}
        compareButtonTestId="btn-upscale-compare"
        splitCompareTestId="upscale-split-compare"
        compareAspectRatio={`${activeResult?.width || 16}/${activeResult?.height || 9}`}
        compareLeft={
          displayInPath
            ? {
                path: displayInPath,
                label: t('upsCompareOriginal', {
                  dims: activeResult?.inputWidth ? ` (${activeResult.inputWidth}×${activeResult.inputHeight})` : ''
                })
              }
            : null
        }
        compareRight={
          displayOutPath
            ? { path: displayOutPath, label: `${activeResult?.engine || form.engine} (${activeResult?.width}×${activeResult?.height})` }
            : null
        }
        onToggleCompare={() => setCompareMode((v) => !v)}
        onInspectKitty={
          displayOutPath || currentSource.path
            ? () => void onInspectKittyPath(displayOutPath || currentSource.path, activeResult?.title || currentSource.name || 'Upscale')
            : undefined
        }
        onOpenFolder={onOpenFolder}
        livePreview={livePreview}
        livePreviewActive={running || livePreview?.active}
        livePreviewTestId="upscale-kitty-live-hud"
        emptyContent={
          <div style={{ textAlign: 'center', color: 'var(--text-faint)', lineHeight: 1.9 }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-dim)' }}>{t('upsEmptyTitle')}</div>
            <div>{t('upsEmptyDesc')}</div>
          </div>
        }
        footerBar={
          <div className="monitor-bar">
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {activeResult && !activeResult.isVideo && (
                <button
                  className="btn btn-xs"
                  disabled={busy || running}
                  onClick={() =>
                    void onCreateShotFromUpscaledImage(
                      activeResult.outputPath,
                      activeResult.title,
                      activeResult.width,
                      activeResult.height
                    )
                  }
                >
                  <StudioIcon name="clapper" size={12} style={{ marginRight: 4 }} />
                  {t('upsCreateShotFromImage')}
                </button>
              )}
            </div>
            <span style={{ color: 'var(--text-faint)', fontSize: 11 }}>
              {t('upsFooterNotice')}
            </span>
          </div>
        }
      />

      {/* Right Column: Upscale History */}
      <aside className="panel" data-testid="upscale-history-panel">
        <div className="panel-header">
          <span className="panel-title">{t('upsHistoryTitle', { count: history.length + upscaledGalleryAssets.length })}</span>
        </div>
        <div className="panel-body">
          {history.length === 0 && upscaledGalleryAssets.length === 0 ? (
            <div style={{ color: 'var(--text-faint)', textAlign: 'center', marginTop: 32, lineHeight: 1.7 }}>
              {t('upsHistoryEmptyLine1')}<br />{t('upsHistoryEmptyLine2')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {history.map((h) => (
                <div
                  key={h.id}
                  className={`asset-card ${activeOutputPath === h.outputPath ? 'active' : ''}`}
                  onClick={() => {
                    setActiveOutputPath(h.outputPath)
                    setCompareMode(true)
                  }}
                >
                  <div className="asset-thumb">
                    {h.isVideo ? (
                      <video src={buildMediaUrl(h.outputPath)} muted />
                    ) : (
                      <img src={buildMediaUrl(h.outputPath)} alt={h.title} loading="lazy" decoding="async" />
                    )}
                    <span className="asset-badge">{h.width}×{h.height}</span>
                  </div>
                  <div className="asset-meta">
                    <div className="asset-name" title={h.title}>{h.title}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {h.wallSec.toFixed(2)}s{h.peakVram ? ` · ${h.peakVram}` : ''}
                    </div>
                  </div>
                </div>
              ))}
              {upscaledGalleryAssets
                .filter((a) => !history.some((h) => h.outputPath === a.filePath))
                .map((a) => (
                  <div
                    key={a.id}
                    className={`asset-card ${currentSource.path === a.filePath && !activeOutputPath ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedAssetId(a.id)
                      setSourceMode('asset')
                      setActiveOutputPath('')
                      setCompareMode(false)
                    }}
                  >
                    <div className="asset-thumb">
                      {isVideoPath(a.filePath) ? (
                        <video src={buildMediaUrl(a.filePath)} muted />
                      ) : (
                        <img src={buildMediaUrl(a.filePath)} alt={a.name} loading="lazy" decoding="async" />
                      )}
                      <span className="asset-badge">{a.width}×{a.height}</span>
                    </div>
                    <div className="asset-meta">
                      <div className="asset-name" title={a.name}>{a.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        {a.tags.find((tag) => tag.startsWith('engine:'))?.slice(7) || 'upscaled'}
                      </div>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>
      </aside>
    </main>
  )
}
