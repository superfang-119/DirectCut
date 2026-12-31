// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  CapabilityId,
  DeletePackImpact,
  DownloadQueueState,
  DownloadTask,
  EngineStatusSnapshot,
  ModelCatalog,
  ModelPackCategory,
  ModelPackStatus,
  ModelQuantVariant,
  TelaModelSubdir
} from '../../../../shared/telaEngineTypes'
import type { TelaDownloadPacksRequest } from '../../../../shared/telaIpcTypes'
import { StudioIcon } from '../Icons'
import {
  MODEL_SUBDIRS,
  PACK_CATEGORIES,
  categoryLabel,
  formatBytesHuman,
  formatEtaHuman,
  formatSpeedHuman,
  packStatusMeta
} from './telaSettingsHelpers'
import { TelaSettingsDisclosure } from './TelaSettingsDisclosure'

export interface TelaModelsSubTabProps {
  isZh: boolean
  status: EngineStatusSnapshot | null
  catalog: ModelCatalog | null
  queueState?: DownloadQueueState | null
  initialPackId?: string
  packBusyKey: string | null
  licenseConfirmNode: React.ReactNode
  onDownloadPacks: (req: TelaDownloadPacksRequest, busyKey: string) => void
  onQueueAction?: (
    action: 'pause' | 'resume' | 'cancel' | 'pause_all' | 'resume_all' | 'cancel_all' | 'clear_finished' | 'remove',
    taskId?: string
  ) => void
  onJumpToStorageQueue?: () => void
  onReload: () => Promise<void>
  onToast?: (msg: string, ms?: number) => void
}

export const TelaModelsSubTab: React.FC<TelaModelsSubTabProps> = React.memo(({
  isZh,
  status,
  catalog,
  queueState,
  initialPackId,
  packBusyKey,
  licenseConfirmNode,
  onDownloadPacks,
  onQueueAction,
  onJumpToStorageQueue,
  onReload,
  onToast
}) => {
  const [highlightedPackId, setHighlightedPackId] = useState<string | null>(initialPackId || null)
  const [globalQuant, setGlobalQuant] = useState<ModelQuantVariant>('auto')
  const [categoryFilter, setCategoryFilter] = useState<'all' | ModelPackCategory>('all')
  const [capabilityFilter, setCapabilityFilter] = useState<CapabilityId | null>(null)
  const [packSearch, setPackSearch] = useState('')
  const [packVariantOverrides, setPackVariantOverrides] = useState<Record<string, ModelQuantVariant>>({})
  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>(() =>
    initialPackId ? { [initialPackId]: true } : {}
  )
  const [localPackBusyKey, setLocalPackBusyKey] = useState<string | null>(null)
  const [deleteImpactTarget, setDeleteImpactTarget] = useState<{
    pack: ModelPackStatus
    impact: DeletePackImpact
  } | null>(null)
  const [deletingPack, setDeletingPack] = useState(false)
  const packsAnchorRef = useRef<HTMLDivElement | null>(null)

  // Custom model import form
  const [importMode, setImportMode] = useState<'local' | 'remote'>('local')
  const [importSubdir, setImportSubdir] = useState<TelaModelSubdir>('loras')
  const [importSourcePath, setImportSourcePath] = useState('')
  const [importCopyToDir, setImportCopyToDir] = useState(true)
  const [importRemoteUrl, setImportRemoteUrl] = useState('')
  const [importRepo, setImportRepo] = useState('')
  const [importRemotePath, setImportRemotePath] = useState('')
  const [importRevision, setImportRevision] = useState('main')
  const [importFilename, setImportFilename] = useState('')
  const [importBusy, setImportBusy] = useState(false)

  useEffect(() => {
    if (!initialPackId) {
      setHighlightedPackId(null)
      return
    }
    setCategoryFilter('all')
    setCapabilityFilter(null)
    setPackSearch('')
    setHighlightedPackId(initialPackId)
    setExpandedPacks((prev) => ({ ...prev, [initialPackId]: true }))
  }, [initialPackId])

  useEffect(() => {
    if (!highlightedPackId || !status?.packs?.length) return
    const timer = window.setTimeout(() => {
      const el = document.querySelector(`[data-testid="tela-pack-card-${highlightedPackId}"]`)
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    }, 120)
    return () => window.clearTimeout(timer)
  }, [highlightedPackId, status?.packs?.length])

  const effectiveBusyKey = packBusyKey || localPackBusyKey

  const handleLocalImportForPack = useCallback(
    async (pack: ModelPackStatus) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.pickFile || !telaApi?.importCustomModel) return
      setLocalPackBusyKey(`import:${pack.id}`)
      try {
        const picked = await telaApi.pickFile({
          title: isZh ? `选择本地模型文件 (${pack.nameZh})` : `Select Local Model File (${pack.nameEn})`,
          filters: [
            { name: 'Model Weights', extensions: ['safetensors', 'bin', 'pt', 'pth', 'ckpt', 'gguf', 'onnx'] },
            { name: 'All Files', extensions: ['*'] }
          ]
        })
        if (!picked) return
        const targetSubdir: TelaModelSubdir = pack.files[0]?.targetSubdir || 'latent_upscale_models'
        const res = await telaApi.importCustomModel({
          sourcePath: picked,
          targetSubdir,
          packId: pack.id,
          copyToModelsDir: Boolean(status?.modelsDir)
        })
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '导入本地模型失败' : 'Failed to import local model'), 3600)
          return
        }
        onToast?.(
          isZh
            ? `已导入并校验本地文件：${res.file?.filename || ''}`
            : `Imported and verified local file: ${res.file?.filename || ''}`,
          2800
        )
        await onReload()
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3400)
      } finally {
        setLocalPackBusyKey(null)
      }
    },
    [isZh, onReload, onToast, status?.modelsDir]
  )

  const handleInspectDeletePack = useCallback(
    async (pack: ModelPackStatus) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.inspectDeletePackImpact) return
      setLocalPackBusyKey(`inspect:${pack.id}`)
      try {
        const res = await telaApi.inspectDeletePackImpact(pack.id)
        if (!res.ok || !res.impact) {
          onToast?.(res.error || (isZh ? '分析删除影响失败' : 'Failed to inspect delete impact'), 3200)
          return
        }
        setDeleteImpactTarget({ pack, impact: res.impact })
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3200)
      } finally {
        setLocalPackBusyKey(null)
      }
    },
    [isZh, onToast]
  )

  const handleConfirmDeletePack = useCallback(async () => {
    if (!deleteImpactTarget || deletingPack) return
    const telaApi = window.directCut?.tela
    if (!telaApi?.deletePack) return
    setDeletingPack(true)
    try {
      const res = await telaApi.deletePack(deleteImpactTarget.pack.id, { deleteDiskFiles: true })
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '删除模型包失败' : 'Failed to delete model pack'), 3400)
        return
      }
      onToast?.(
        isZh
          ? `已删除模型包并释放 ${formatBytesHuman(res.reclaimedBytes)}（保留 ${res.keptSharedFiles.length} 个共用文件）`
          : `Deleted pack and reclaimed ${formatBytesHuman(res.reclaimedBytes)} (${res.keptSharedFiles.length} shared file(s) kept)`,
        3200
      )
      setDeleteImpactTarget(null)
      await onReload()
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3400)
    } finally {
      setDeletingPack(false)
    }
  }, [deleteImpactTarget, deletingPack, isZh, onReload, onToast])

  const handleSubmitCustomImport = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.importCustomModel) return
    if (importMode === 'local' && !importSourcePath.trim()) {
      onToast?.(isZh ? '请先选择要导入的本地模型文件' : 'Please select a local model file first', 2400)
      return
    }
    if (importMode === 'remote' && !importRemoteUrl.trim() && !(importRepo.trim() && importRemotePath.trim())) {
      onToast?.(
        isZh ? '请填写远程下载 URL 或 Hugging Face 仓库与文件路径' : 'Enter a remote URL or HF repo + path',
        2600
      )
      return
    }
    setImportBusy(true)
    try {
      const res = await telaApi.importCustomModel(
        importMode === 'local'
          ? {
              sourcePath: importSourcePath.trim(),
              targetSubdir: importSubdir,
              filename: importFilename.trim() || undefined,
              copyToModelsDir: importCopyToDir
            }
          : {
              remoteUrl: importRemoteUrl.trim() || undefined,
              repo: importRepo.trim() || undefined,
              remotePath: importRemotePath.trim() || undefined,
              revision: importRevision.trim() || 'main',
              filename: importFilename.trim() || undefined,
              targetSubdir: importSubdir
            }
      )
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '导入自定义模型失败' : 'Failed to import custom model'), 3600)
        return
      }
      onToast?.(
        res.task
          ? isZh
            ? `已加入自定义模型下载队列：${res.task.filename}`
            : `Queued custom model download: ${res.task.filename}`
          : isZh
            ? `已导入自定义模型：${res.file?.filename || ''}`
            : `Imported custom model: ${res.file?.filename || ''}`,
        2800
      )
      setImportSourcePath('')
      setImportRemoteUrl('')
      setImportRemotePath('')
      setImportFilename('')
      await onReload()
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3400)
    } finally {
      setImportBusy(false)
    }
  }, [
    importCopyToDir,
    importFilename,
    importMode,
    importRemotePath,
    importRemoteUrl,
    importRepo,
    importRevision,
    importSourcePath,
    importSubdir,
    isZh,
    onReload,
    onToast
  ])

  const capabilityMap = useMemo(() => {
    const map = new Map<CapabilityId, { nameZh: string; nameEn: string; recommendedPackIds: string[] }>()
    for (const c of status?.capabilityList ?? []) {
      map.set(c.id, { nameZh: c.nameZh, nameEn: c.nameEn, recommendedPackIds: c.recommendedPackIds })
    }
    return map
  }, [status?.capabilityList])

  const filteredPacks = useMemo(() => {
    const all = status?.packs ?? []
    const q = packSearch.trim().toLowerCase()
    const capInfo = capabilityFilter ? capabilityMap.get(capabilityFilter) : null
    const capRecSet = capInfo ? new Set(capInfo.recommendedPackIds) : null

    return all.filter((pack) => {
      if (categoryFilter !== 'all' && pack.category !== categoryFilter) return false
      if (capabilityFilter) {
        const matchesCap =
          pack.capabilities.includes(capabilityFilter) || (capRecSet ? capRecSet.has(pack.id) : false)
        if (!matchesCap) return false
      }
      if (q) {
        const hay = `${pack.id} ${pack.nameZh} ${pack.nameEn} ${pack.descriptionZh} ${pack.descriptionEn}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [status?.packs, categoryFilter, capabilityFilter, capabilityMap, packSearch])

  const readyCapCount = useMemo(
    () => (status?.capabilityList ?? []).filter((c) => c.ready).length,
    [status?.capabilityList]
  )
  const totalCapCount = status?.capabilityList?.length ?? 0

  const taskById = useMemo(() => {
    const m = new Map<string, DownloadTask>()
    for (const t of queueState?.tasks ?? []) {
      m.set(t.id, t)
    }
    return m
  }, [queueState?.tasks])

  const hasQueueBanner = Boolean(
    queueState &&
      (queueState.activeCount > 0 ||
        queueState.queuedCount > 0 ||
        queueState.pausedCount > 0 ||
        (queueState.failedCount ?? 0) > 0)
  )

  return (
    <>
      {hasQueueBanner && queueState && (
        <div
          data-testid="tela-models-live-queue-bar"
          className="settings-section"
          style={{ gap: 6, borderColor: 'var(--accent)', background: 'var(--sheet)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                {isZh ? '下载队列' : 'Download Queue'}
              </span>
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh
                  ? `进行中 ${queueState.activeCount} · 排队 ${queueState.queuedCount} · 暂停 ${queueState.pausedCount} · 失败 ${queueState.failedCount ?? 0} · ${formatSpeedHuman(queueState.aggregateSpeedBytesPerSec)}`
                  : `Active ${queueState.activeCount} · Queued ${queueState.queuedCount} · Paused ${queueState.pausedCount} · Failed ${queueState.failedCount ?? 0} · ${formatSpeedHuman(queueState.aggregateSpeedBytesPerSec)}`}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {(queueState.activeCount > 0 || queueState.queuedCount > 0) && (
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() => onQueueAction?.('pause_all')}
                  style={{ height: 24, padding: '0 8px', gap: 4 }}
                >
                  <StudioIcon name="pause" size={10} />
                  <span>{isZh ? '全部暂停' : 'Pause All'}</span>
                </button>
              )}
              {(queueState.pausedCount > 0 || (queueState.failedCount ?? 0) > 0) && (
                <button
                  type="button"
                  className="pill-btn active"
                  onClick={() => onQueueAction?.('resume_all')}
                >
                  <StudioIcon name="play" size={10} />
                  <span>{isZh ? '全部继续' : 'Resume All'}</span>
                </button>
              )}
              {onJumpToStorageQueue && (
                <button
                  type="button"
                  className="tool-btn"
                  onClick={onJumpToStorageQueue}
                  style={{ height: 24, padding: '0 8px' }}
                >
                  {isZh ? '查看队列详情' : 'Queue Details'}
                </button>
              )}
            </div>
          </div>
          {queueState.totalBytes > 0 && (
            <div className="export-progress-track">
              <div
                className="export-progress-fill"
                style={{
                  width: `${Math.max(2, Math.min(100, Math.round((queueState.downloadedBytes / queueState.totalBytes) * 100)))}%`
                }}
              />
            </div>
          )}
        </div>
      )}
      {/* 3 档推荐配置 */}
      <TelaSettingsDisclosure
        isZh={isZh}
        testId="tela-model-presets"
        title={isZh ? '一键推荐模型配置' : 'Recommended Model Presets'}
        meta={isZh ? `${catalog?.presets?.length ?? 0} 套配置 · 按需展开` : `${catalog?.presets?.length ?? 0} presets · expand when needed`}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div className="section-label" style={{ margin: 0 }}>
            {isZh ? '一键推荐模型配置' : 'Recommended Model Presets'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              {isZh ? '下载量化变体：' : 'Quant Variant:'}
            </span>
            <select
              className="inspector-select mono"
              value={globalQuant}
              onChange={(e) => setGlobalQuant(e.target.value as ModelQuantVariant)}
            >
              <option value="auto">
                auto ({status?.recommendedQuant || 'int8_convrot'})
              </option>
              <option value="nvfp4">nvfp4</option>
              <option value="int8_convrot">int8_convrot</option>
              <option value="int4">int4</option>
              <option value="bf16">bf16</option>
              <option value="fp8">fp8</option>
            </select>
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
            gap: 8
          }}
        >
          {(catalog?.presets ?? []).map((preset) => {
            const busy = effectiveBusyKey === `preset:${preset.id}`
            return (
              <div
                key={preset.id}
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--field)',
                  border: `1px solid ${preset.recommended ? 'var(--accent)' : 'var(--stroke)'}`,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 8
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                      {isZh ? preset.nameZh : preset.nameEn}
                    </span>
                    {preset.recommended && (
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 6px',
                          borderRadius: 999,
                          background: 'var(--accent-soft)',
                          color: 'var(--accent)',
                          fontWeight: 600
                        }}
                      >
                        {isZh ? '推荐' : 'Rec'}
                      </span>
                    )}
                  </div>
                  <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent)', fontWeight: 600 }}>
                    ~{preset.approxGbInt8} GB · {preset.packIds.length} {isZh ? '包' : 'packs'}
                  </div>
                  <div className="settings-hint">{isZh ? preset.descriptionZh : preset.descriptionEn}</div>
                </div>

                <button
                  type="button"
                  className={`pill-btn ${preset.recommended ? 'prominent' : ''}`}
                  disabled={busy}
                  onClick={() =>
                    onDownloadPacks(
                      { preset: preset.id, quantVariant: globalQuant },
                      `preset:${preset.id}`
                    )
                  }
                  style={{ alignSelf: 'flex-start' }}
                >
                  <StudioIcon name="package" size={11} />
                  <span>
                    {busy
                      ? isZh
                        ? '排队中...'
                        : 'Queuing...'
                      : isZh
                        ? '下载此配置'
                        : 'Download Preset'}
                  </span>
                </button>
              </div>
            )
          })}
        </div>
      </TelaSettingsDisclosure>

      {licenseConfirmNode}

      {/* 删除模型包影响确认面板 */}
      {deleteImpactTarget && (
        <div
          data-testid="tela-delete-pack-impact"
          className="settings-section"
          style={{ borderColor: 'var(--red)', background: 'var(--sheet)', gap: 8 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <StudioIcon name="alert" size={15} style={{ color: 'var(--red)' }} />
            <span style={{ fontSize: 12.5, fontWeight: 600 }}>
              {isZh
                ? `确认删除模型包：${deleteImpactTarget.pack.nameZh}`
                : `Confirm Delete Model Pack: ${deleteImpactTarget.pack.nameEn}`}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
            <div style={{ padding: '7px 9px', borderRadius: 6, background: 'var(--field)', border: '1px solid var(--stroke)' }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>{isZh ? '可释放磁盘空间' : 'Reclaimable Space'}</div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--green)', marginTop: 2 }}>
                {formatBytesHuman(deleteImpactTarget.impact.reclaimableBytes)}
              </div>
            </div>
            <div style={{ padding: '7px 9px', borderRadius: 6, background: 'var(--field)', border: '1px solid var(--stroke)' }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>{isZh ? '将删除独占文件' : 'Files to Delete'}</div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
                {deleteImpactTarget.impact.deletableFiles.length}
              </div>
            </div>
            <div style={{ padding: '7px 9px', borderRadius: 6, background: 'var(--field)', border: '1px solid var(--stroke)' }}>
              <div style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>{isZh ? '共用自动保留' : 'Shared Files Kept'}</div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
                {deleteImpactTarget.impact.keptSharedFiles.length}
              </div>
            </div>
          </div>

          {deleteImpactTarget.impact.affectedCapabilities.length > 0 && (
            <div className="settings-hint" style={{ color: 'var(--amber)' }}>
              {isZh ? '删除后将不可用的 AI 能力：' : 'Capabilities that will become unavailable: '}
              {deleteImpactTarget.impact.affectedCapabilities
                .map((cid) => {
                  const info = capabilityMap.get(cid)
                  return info ? (isZh ? info.nameZh : info.nameEn) : cid
                })
                .join('、')}
            </div>
          )}

          {deleteImpactTarget.impact.keptSharedFiles.length > 0 && (
            <div className="settings-hint">
              {isZh ? '以下共用文件被其他已安装包引用，将自动保留：' : 'Shared files kept for other installed packs: '}
              <span className="mono">
                {deleteImpactTarget.impact.keptSharedFiles
                  .map((sf) => `${sf.key} (${sf.usedByPacks.join(', ')})`)
                  .join('; ')}
              </span>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="pill-btn"
              disabled={deletingPack}
              onClick={() => setDeleteImpactTarget(null)}
            >
              {isZh ? '取消' : 'Cancel'}
            </button>
            <button
              type="button"
              data-testid="tela-confirm-delete-pack-btn"
              className="pill-btn danger"
              disabled={deletingPack}
              onClick={() => void handleConfirmDeletePack()}
            >
              <StudioIcon name="trash" size={11} />
              <span>
                {deletingPack
                  ? isZh
                    ? '正在删除...'
                    : 'Deleting...'
                  : isZh
                    ? '确认删除并释放空间'
                    : 'Delete & Reclaim Space'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* AI 能力就绪表 */}
      <TelaSettingsDisclosure
        isZh={isZh}
        testId="tela-capability-readiness"
        title={isZh ? `AI 能力就绪表 (${readyCapCount}/${totalCapCount})` : `AI Capability Readiness (${readyCapCount}/${totalCapCount})`}
        meta={isZh ? '点击能力可定位关联模型包' : 'Select a capability to locate related packs'}
        forceOpen={Boolean(capabilityFilter)}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div className="section-label" style={{ margin: 0 }}>
            {isZh
              ? `AI 能力就绪表 (${readyCapCount}/${totalCapCount})`
              : `AI Capability Readiness (${readyCapCount}/${totalCapCount})`}
          </div>
          {capabilityFilter && (
            <button
              type="button"
              className="tool-btn"
              onClick={() => setCapabilityFilter(null)}
              style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
            >
              {isZh ? '清除能力筛选' : 'Clear Capability Filter'}
            </button>
          )}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))',
            gap: 6
          }}
        >
          {(status?.capabilityList ?? []).map((cap) => {
            const selected = capabilityFilter === cap.id
            return (
              <button
                key={cap.id}
                type="button"
                onClick={() => {
                  const next = selected ? null : cap.id
                  setCapabilityFilter(next)
                  setCategoryFilter('all')
                  if (next) {
                    packsAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
                  }
                }}
                style={{
                  textAlign: 'left',
                  padding: '8px 9px',
                  borderRadius: 7,
                  background: selected ? 'var(--raised)' : 'var(--field)',
                  border: `1px solid ${selected ? 'var(--accent)' : 'var(--stroke)'}`,
                  color: 'var(--text)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: 999,
                        flexShrink: 0,
                        background: cap.ready ? 'var(--green)' : 'var(--amber)'
                      }}
                    />
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {isZh ? cap.nameZh : cap.nameEn}
                    </span>
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      color: cap.ready ? 'var(--green)' : 'var(--text-faint)',
                      flexShrink: 0
                    }}
                  >
                    {cap.ready ? (isZh ? '就绪' : 'Ready') : isZh ? '缺失' : 'Missing'}
                  </span>
                </div>

                {!cap.ready && (
                  <div className="settings-hint" style={{ fontSize: 10.5, lineHeight: 1.35 }}>
                    {cap.missingSlots.length > 0
                      ? `${isZh ? '缺少：' : 'Missing: '}${cap.missingSlots
                          .slice(0, 2)
                          .map((s) => s.suggestedFilename)
                          .join(', ')}${cap.missingSlots.length > 2 ? ' ...' : ''}`
                      : cap.missingFiles.length > 0
                        ? `${isZh ? '缺少：' : 'Missing: '}${cap.missingFiles.slice(0, 2).join(', ')}`
                        : ''}
                    {cap.recommendedPackIds.length > 0 && (
                      <div className="mono" style={{ color: 'var(--accent)', marginTop: 2 }}>
                        {isZh ? '点击定位推荐包：' : 'Locate packs: '}
                        {cap.recommendedPackIds.join(', ')}
                      </div>
                    )}
                  </div>
                )}
              </button>
            )
          })}
        </div>
      </TelaSettingsDisclosure>

      {/* 模型包列表与分类过滤 */}
      <div ref={packsAnchorRef} className="settings-section" style={{ gap: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div className="section-label" style={{ margin: 0 }}>
            {isZh
              ? `模型包清单 (${filteredPacks.length}/${status?.packs.length ?? 0})`
              : `Model Packs (${filteredPacks.length}/${status?.packs.length ?? 0})`}
          </div>
          <input
            type="text"
            className="inspector-input"
            placeholder={isZh ? '搜索模型包名称或用途...' : 'Filter packs by name or use...'}
            value={packSearch}
            onChange={(e) => setPackSearch(e.target.value)}
            style={{ width: 210 }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          {PACK_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className={`tool-btn ${categoryFilter === cat ? 'active' : ''}`}
              onClick={() => setCategoryFilter(cat)}
              style={{ height: 24, padding: '0 9px', fontSize: 11 }}
            >
              {categoryLabel(cat, isZh)}
            </button>
          ))}
        </div>

        {capabilityFilter && (
          <div
            style={{
              padding: '6px 10px',
              borderRadius: 6,
              background: 'var(--accent-soft)',
              border: '1px solid var(--accent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 11
            }}
          >
            <span>
              {isZh ? '正在按 AI 能力筛选关联模型包：' : 'Filtered by AI capability: '}
              <strong>
                {isZh
                  ? capabilityMap.get(capabilityFilter)?.nameZh || capabilityFilter
                  : capabilityMap.get(capabilityFilter)?.nameEn || capabilityFilter}
              </strong>
            </span>
            <button
              type="button"
              className="tool-btn"
              onClick={() => setCapabilityFilter(null)}
              style={{ height: 22, padding: '0 8px' }}
            >
              {isZh ? '显示全部' : 'Show All'}
            </button>
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {filteredPacks.map((pack) => {
            const stMeta = packStatusMeta(pack.status, isZh)
            const selectedVariant =
              (packVariantOverrides[pack.id] as string | undefined) || pack.selectedVariant
            const expanded = Boolean(expandedPacks[pack.id])
            const busy =
              effectiveBusyKey === `pack:${pack.id}` ||
              effectiveBusyKey === `import:${pack.id}` ||
              effectiveBusyKey === `inspect:${pack.id}`

            const isHighlighted = Boolean(highlightedPackId && highlightedPackId === pack.id)
            const packTasks = (queueState?.tasks ?? []).filter(
              (t) =>
                (t.packIds?.includes(pack.id) || pack.files.some((pf) => pf.downloadTaskId === t.id)) &&
                t.state !== 'completed' &&
                t.state !== 'cancelled'
            )
            const packHasActive = packTasks.some(
              (t) => t.state === 'downloading' || t.state === 'queued' || t.state === 'verifying' || t.state === 'extracting'
            )
            const packHasPausedOrFailed = packTasks.some((t) => t.state === 'paused' || t.state === 'failed')
            const packDlBytes = packTasks.reduce((s, t) => s + t.downloadedBytes, 0)
            const packTotalDlBytes = packTasks.reduce((s, t) => s + t.totalBytes, 0)
            const packSpeed = packTasks.reduce((s, t) => s + t.speedBytesPerSec, 0)
            const packPct = packTotalDlBytes > 0 ? Math.min(100, Math.round((packDlBytes / packTotalDlBytes) * 100)) : 0
            const packEta = packSpeed > 0 && packTotalDlBytes > packDlBytes ? Math.ceil((packTotalDlBytes - packDlBytes) / packSpeed) : null
            return (
              <div
                key={pack.id}
                data-testid={`tela-pack-card-${pack.id}`}
                data-highlighted={isHighlighted ? 'true' : 'false'}
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: isHighlighted ? 'var(--accent-soft)' : 'var(--field)',
                  border: `1px solid ${
                    isHighlighted
                      ? 'var(--accent)'
                      : pack.status === 'installed'
                        ? 'var(--green)'
                        : pack.status === 'verify_failed'
                          ? 'var(--red)'
                          : 'var(--stroke)'
                  }`,
                  boxShadow: isHighlighted ? '0 0 0 1px var(--accent)' : undefined,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 220, display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {isZh ? pack.nameZh : pack.nameEn}
                      </span>
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 7px',
                          borderRadius: 999,
                          border: `1px solid ${stMeta.color}`,
                          color: stMeta.color,
                          fontWeight: 600
                        }}
                      >
                        {stMeta.label}
                      </span>
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                        {formatBytesHuman(pack.installedBytes)} / {formatBytesHuman(pack.totalApproxBytes)}
                      </span>
                      {pack.license?.id &&
                        (pack.license.url ? (
                          <a
                            href={pack.license.url}
                            target="_blank"
                            rel="noreferrer"
                            title={isZh ? pack.license.summaryZh : pack.license.summaryEn}
                            style={{
                              fontSize: 10,
                              padding: '1px 6px',
                              borderRadius: 4,
                              background: 'var(--raised)',
                              border: '1px solid var(--stroke)',
                              color: 'var(--text-dim)',
                              textDecoration: 'none',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 3
                            }}
                          >
                            <span>{pack.license.id}</span>
                            <StudioIcon name="external" size={9} />
                          </a>
                        ) : (
                          <span
                            title={isZh ? pack.license.summaryZh : pack.license.summaryEn}
                            style={{
                              fontSize: 10,
                              padding: '1px 6px',
                              borderRadius: 4,
                              background: 'var(--raised)',
                              border: '1px solid var(--stroke)',
                              color: 'var(--text-dim)'
                            }}
                          >
                            {pack.license.id}
                          </span>
                        ))}
                    </div>
                    <div className="settings-hint">
                      {isZh ? pack.descriptionZh : pack.descriptionEn}
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
                      {isZh ? '最低 Tela: ' : 'Min Tela: '}v{pack.minTelaVersion} ·{' '}
                      {isZh ? pack.gpuRequirement.noteZh : pack.gpuRequirement.noteEn}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    {pack.availableVariants.length > 1 && (
                      <select
                        className="inspector-select mono"
                        value={selectedVariant}
                        aria-label={isZh ? '模型量化变体' : 'Model quant variant'}
                        onChange={(e) =>
                          setPackVariantOverrides((prev) => ({
                            ...prev,
                            [pack.id]: e.target.value as ModelQuantVariant
                          }))
                        }
                      >
                        {pack.availableVariants.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    )}

                    {pack.localImportOnly ? (
                      <button
                        type="button"
                        className="pill-btn active"
                        disabled={busy}
                        onClick={() => void handleLocalImportForPack(pack)}
                      >
                        <StudioIcon name="folder" size={11} />
                        <span>{isZh ? '导入本地文件' : 'Import Local File'}</span>
                      </button>
                    ) : (
                      pack.status !== 'installed' && (
                        <button
                          type="button"
                          className="pill-btn prominent"
                          disabled={busy}
                          onClick={() =>
                            onDownloadPacks(
                              {
                                packIds: [pack.id],
                                quantVariant: selectedVariant as ModelQuantVariant
                              },
                              `pack:${pack.id}`
                            )
                          }
                        >
                          <StudioIcon name="package" size={11} />
                          <span>
                            {busy
                              ? isZh
                                ? '处理中...'
                                : 'Working...'
                              : pack.status === 'partial'
                                ? isZh
                                  ? '补齐缺失'
                                  : 'Complete'
                                : isZh
                                  ? '下载'
                                  : 'Download'}
                          </span>
                        </button>
                      )
                    )}

                    {(pack.status === 'installed' || pack.status === 'partial' || pack.status === 'verify_failed') && (
                      <button
                        type="button"
                        className="pill-btn danger"
                        disabled={busy}
                        onClick={() => void handleInspectDeletePack(pack)}
                      >
                        <StudioIcon name="trash" size={11} />
                        <span>{isZh ? '删除' : 'Delete'}</span>
                      </button>
                    )}

                    {packHasActive && (
                      <>
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => packTasks.forEach((t) => onQueueAction?.('pause', t.id))}
                          style={{ height: 24, padding: '0 8px', gap: 4 }}
                        >
                          <StudioIcon name="pause" size={10} />
                          <span>{isZh ? '暂停' : 'Pause'}</span>
                        </button>
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => packTasks.forEach((t) => onQueueAction?.('cancel', t.id))}
                          style={{ height: 24, padding: '0 8px', color: 'var(--red)' }}
                        >
                          <StudioIcon name="stop" size={10} />
                          <span>{isZh ? '取消' : 'Cancel'}</span>
                        </button>
                      </>
                    )}
                    {!packHasActive && packHasPausedOrFailed && (
                      <>
                        <button
                          type="button"
                          className="pill-btn active"
                          onClick={() => packTasks.forEach((t) => onQueueAction?.('resume', t.id))}
                        >
                          <StudioIcon name="play" size={10} />
                          <span>{isZh ? '继续' : 'Resume'}</span>
                        </button>
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => packTasks.forEach((t) => onQueueAction?.('cancel', t.id))}
                          style={{ height: 24, padding: '0 8px', color: 'var(--red)' }}
                        >
                          <StudioIcon name="stop" size={10} />
                          <span>{isZh ? '取消' : 'Cancel'}</span>
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      className="tool-btn"
                      onClick={() =>
                        setExpandedPacks((prev) => ({ ...prev, [pack.id]: !prev[pack.id] }))
                      }
                      style={{ height: 24, padding: '0 8px', fontSize: 10.5 }}
                    >
                      <StudioIcon name="layers" size={11} />
                      <span>
                        {expanded
                          ? isZh
                            ? '收起文件'
                            : 'Hide Files'
                          : isZh
                            ? `文件 (${pack.files.length})`
                            : `Files (${pack.files.length})`}
                      </span>
                    </button>
                  </div>
                </div>

                {packTasks.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <div className="export-progress-track">
                      <div
                        className="export-progress-fill"
                        style={{
                          width: `${Math.max(3, packPct)}%`,
                          background: packHasActive ? 'var(--accent)' : 'var(--amber)'
                        }}
                      />
                    </div>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--text-dim)', display: 'flex', justifyContent: 'space-between' }}>
                      <span>
                        {packHasActive ? (isZh ? '下载中' : 'Downloading') : isZh ? '已暂停/中断' : 'Paused/Failed'} ·{' '}
                        {formatBytesHuman(packDlBytes)} / {formatBytesHuman(packTotalDlBytes)} ({packPct}%)
                      </span>
                      {packHasActive && packSpeed > 0 && (
                        <span>
                          {formatSpeedHuman(packSpeed)} · ETA {formatEtaHuman(packEta, isZh)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {expanded && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      paddingTop: 6,
                      borderTop: '1px solid var(--hairline)'
                    }}
                  >
                    {pack.files.map((f) => {
                      const fColor =
                        f.status === 'installed'
                          ? 'var(--green)'
                          : f.status === 'downloading'
                            ? 'var(--accent)'
                            : f.status === 'verify_failed'
                              ? 'var(--red)'
                              : 'var(--text-faint)'
                      return (
                        <div
                          key={f.key}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            fontSize: 11,
                            padding: '4px 7px',
                            borderRadius: 5,
                            background: 'var(--raised)'
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <span className="mono" style={{ color: 'var(--text)', wordBreak: 'break-all' }}>
                              {f.targetSubdir}/{f.filename}
                            </span>
                            {f.shared && (
                              <span
                                style={{
                                  marginLeft: 6,
                                  fontSize: 9.5,
                                  padding: '0 5px',
                                  borderRadius: 4,
                                  border: '1px solid var(--stroke)',
                                  color: 'var(--text-dim)'
                                }}
                              >
                                {isZh ? '共用去重' : 'Shared'}
                              </span>
                            )}
                            {f.verifyError && (
                              <div style={{ color: 'var(--red)', fontSize: 10.5 }}>{f.verifyError}</div>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                            <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                              {formatBytesHuman(f.bytesOnDisk || f.approxBytes)}
                            </span>
                            <span style={{ fontSize: 10.5, fontWeight: 600, color: fColor }}>
                              {f.status === 'installed'
                                ? isZh
                                  ? '已安装'
                                  : 'Installed'
                                : f.status === 'downloading'
                                  ? `${Math.round((f.downloadProgress || 0) * 100)}%`
                                  : f.status === 'verify_failed'
                                    ? isZh
                                      ? '校验失败'
                                      : 'Failed'
                                    : isZh
                                      ? '缺失'
                                      : 'Missing'}
                            </span>
                            {f.downloadTaskId && taskById.get(f.downloadTaskId) && (() => {
                              const ft = taskById.get(f.downloadTaskId)!
                              if (ft.state === 'downloading' || ft.state === 'queued') {
                                return (
                                  <button
                                    type="button"
                                    className="tool-btn"
                                    onClick={() => onQueueAction?.('pause', ft.id)}
                                    style={{ height: 20, padding: '0 6px', fontSize: 10 }}
                                  >
                                    {isZh ? '暂停' : 'Pause'}
                                  </button>
                                )
                              }
                              if (ft.state === 'paused' || ft.state === 'failed') {
                                return (
                                  <button
                                    type="button"
                                    className="tool-btn"
                                    onClick={() => onQueueAction?.('resume', ft.id)}
                                    style={{ height: 20, padding: '0 6px', fontSize: 10, color: 'var(--accent)' }}
                                  >
                                    {isZh ? '继续' : 'Resume'}
                                  </button>
                                )
                              }
                              return null
                            })()}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* 自定义模型导入区 */}
      <TelaSettingsDisclosure
        isZh={isZh}
        testId="tela-custom-model-import"
        title={isZh ? '自定义模型与社区 LoRA 导入' : 'Import Custom Model or Community LoRA'}
        meta={isZh ? '本地文件、HF 仓库或远程 URL' : 'Local files, HF repos or remote URLs'}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div className="section-label" style={{ margin: 0 }}>
            {isZh ? '自定义模型与社区 LoRA 导入' : 'Import Custom Model or Community LoRA'}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <button
              type="button"
              className={`pill-btn ${importMode === 'local' ? 'active' : ''}`}
              onClick={() => setImportMode('local')}
            >
              <StudioIcon name="folder" size={11} />
              <span>{isZh ? '本地 .safetensors' : 'Local File'}</span>
            </button>
            <button
              type="button"
              className={`pill-btn ${importMode === 'remote' ? 'active' : ''}`}
              onClick={() => setImportMode('remote')}
            >
              <StudioIcon name="link" size={11} />
              <span>{isZh ? 'HF 仓库 / 远程 URL' : 'HF Repo / Remote URL'}</span>
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
            <span>{isZh ? '目标模型子目录 (targetSubdir)' : 'Target Subdir'}</span>
            <select
              className="inspector-select mono"
              value={importSubdir}
              onChange={(e) => setImportSubdir(e.target.value as TelaModelSubdir)}
            >
              {MODEL_SUBDIRS.map((dir) => (
                <option key={dir} value={dir}>
                  {dir}
                </option>
              ))}
            </select>
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
            <span>{isZh ? '自定义保存文件名（可选）' : 'Custom Filename (Optional)'}</span>
            <input
              type="text"
              className="inspector-input mono"
              placeholder="my_lora.safetensors"
              value={importFilename}
              onChange={(e) => setImportFilename(e.target.value)}
            />
          </label>
        </div>

        {importMode === 'local' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="text"
                className="inspector-input mono"
                style={{ flex: 1, minWidth: 0 }}
                placeholder={isZh ? '选择或粘贴本地权重文件路径...' : 'Select or paste local weight path...'}
                value={importSourcePath}
                onChange={(e) => setImportSourcePath(e.target.value)}
              />
              <button
                type="button"
                className="tool-btn"
                onClick={async () => {
                  const picked = await window.directCut?.tela?.pickFile?.({
                    title: isZh ? '选择本地权重文件' : 'Select Local Model File',
                    filters: [
                      { name: 'Model Weights', extensions: ['safetensors', 'bin', 'pt', 'pth', 'ckpt', 'gguf', 'onnx'] },
                      { name: 'All Files', extensions: ['*'] }
                    ]
                  })
                  if (picked) setImportSourcePath(picked)
                }}
                style={{ height: 24, padding: '0 9px' }}
              >
                {isZh ? '浏览...' : 'Browse...'}
              </button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-dim)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={importCopyToDir}
                onChange={(e) => setImportCopyToDir(e.target.checked)}
                style={{ accentColor: 'var(--accent)' }}
              />
              <span>
                {isZh
                  ? '复制到模型主目录对应子文件夹（取消勾选则原地索引登记）'
                  : 'Copy into primary models directory (uncheck to index in place)'}
              </span>
            </label>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <input
              type="text"
              className="inspector-input mono"
              placeholder={
                isZh
                  ? '直接下载 URL（优先，如 https://huggingface.co/.../resolve/main/file.safetensors）'
                  : 'Direct URL (optional, takes priority over repo/path)'
              }
              value={importRemoteUrl}
              onChange={(e) => setImportRemoteUrl(e.target.value)}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 100px', gap: 6 }}>
              <input
                type="text"
                className="inspector-input mono"
                placeholder="HF Repo (e.g. org/repo)"
                value={importRepo}
                onChange={(e) => setImportRepo(e.target.value)}
              />
              <input
                type="text"
                className="inspector-input mono"
                placeholder="Remote Path (e.g. loras/foo.safetensors)"
                value={importRemotePath}
                onChange={(e) => setImportRemotePath(e.target.value)}
              />
              <input
                type="text"
                className="inspector-input mono"
                placeholder="main"
                value={importRevision}
                onChange={(e) => setImportRevision(e.target.value)}
              />
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="pill-btn active"
            disabled={importBusy}
            onClick={() => void handleSubmitCustomImport()}
          >
            <StudioIcon name="plus" size={11} />
            <span>
              {importBusy
                ? isZh
                  ? '正在导入...'
                  : 'Importing...'
                : importMode === 'local'
                  ? isZh
                    ? '导入并校验本地模型'
                    : 'Import Local Model'
                  : isZh
                    ? '开始下载并登记'
                    : 'Download & Register'}
            </span>
          </button>
        </div>
      </TelaSettingsDisclosure>
    </>
  )
})
TelaModelsSubTab.displayName = 'TelaModelsSubTab'
