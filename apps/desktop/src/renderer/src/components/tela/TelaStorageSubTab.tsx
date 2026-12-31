// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useState } from 'react'
import {
  VRAM_TIER_PRESETS,
  type AdoptScanResult,
  type DownloadQueueState,
  type DownloadSourceMode,
  type DownloadTask,
  type EngineStatusSnapshot,
  type ModelCatalog,
  type NetworkSettings,
  type ProxyMode,
  type VramTierPresetId
} from '../../../../shared/telaEngineTypes'
import { StudioIcon } from '../Icons'
import {
  buildNetworkFormFromStatus,
  formatBytesHuman,
  formatEtaHuman,
  formatSpeedHuman,
  taskStateMeta,
  type NetworkFormState
} from './telaSettingsHelpers'
import { TelaSettingsDisclosure } from './TelaSettingsDisclosure'

export interface TelaStorageSubTabProps {
  isZh: boolean
  status: EngineStatusSnapshot | null
  catalog: ModelCatalog | null
  queueState: DownloadQueueState | null
  onApplyStatusSnapshot: (next: EngineStatusSnapshot) => void
  onReload: () => Promise<void>
  onToast?: (msg: string, ms?: number) => void
}

export const TelaStorageSubTab: React.FC<TelaStorageSubTabProps> = React.memo(({
  isZh,
  status,
  catalog,
  queueState,
  onApplyStatusSnapshot,
  onReload,
  onToast
}) => {
  const [storageBusy, setStorageBusy] = useState(false)
  const [lastAdoptScan, setLastAdoptScan] = useState<AdoptScanResult | null>(null)
  const [networkForm, setNetworkForm] = useState<NetworkFormState | null>(() =>
    status ? buildNetworkFormFromStatus(status) : null
  )
  const [savingNetwork, setSavingNetwork] = useState(false)
  const [queueFilter, setQueueFilter] = useState<'all' | 'active' | 'paused' | 'completed' | 'failed'>('all')

  useEffect(() => {
    if (status) {
      setNetworkForm((prev) => prev ?? buildNetworkFormFromStatus(status))
    }
  }, [status])

  const handleChangePrimaryModelsDir = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.pickDirectory || !telaApi?.setConfig) return
    setStorageBusy(true)
    try {
      const dir = await telaApi.pickDirectory(
        isZh ? '选择 AI 模型存储主目录' : 'Select Primary AI Models Directory'
      )
      if (!dir) return
      const res = await telaApi.setConfig({ modelsDir: dir })
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '更改主目录失败' : 'Failed to change primary directory'), 3400)
        return
      }
      if (res.status) onApplyStatusSnapshot(res.status)
      else await onReload()
      onToast?.(isZh ? '已更新模型存储主目录' : 'Primary models directory updated', 2400)
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3400)
    } finally {
      setStorageBusy(false)
    }
  }, [isZh, onApplyStatusSnapshot, onReload, onToast])

  const handleAdoptModelDir = useCallback(
    async (asPrimary: boolean) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.adoptModelDir) return
      setStorageBusy(true)
      try {
        const res = await telaApi.adoptModelDir(undefined, {
          asPrimary,
          verifySha256InBackground: true
        })
        if (res.canceled) return
        if (!res.ok || !res.scan) {
          onToast?.(res.error || (isZh ? '接管模型目录失败' : 'Failed to adopt models directory'), 3400)
          return
        }
        setLastAdoptScan(res.scan)
        onToast?.(
          isZh
            ? `接管完成：识别 ${res.scan.recognizedCount} 个文件，新登记 ${res.scan.newlyRegisteredCount} 个，就绪 ${res.scan.capabilitiesReady.length} 项能力`
            : `Adopted directory: ${res.scan.recognizedCount} recognized, ${res.scan.newlyRegisteredCount} newly registered, ${res.scan.capabilitiesReady.length} capabilities ready`,
          3400
        )
        await onReload()
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3400)
      } finally {
        setStorageBusy(false)
      }
    },
    [isZh, onReload, onToast]
  )

  const handleApplyVramPreset = useCallback(
    async (presetId: VramTierPresetId) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.setConfig) return
      setStorageBusy(true)
      try {
        const res = await telaApi.setConfig({ vramTierPreset: presetId })
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '切换显存预设失败' : 'Failed to apply VRAM preset'), 3200)
          return
        }
        if (res.status) onApplyStatusSnapshot(res.status)
        else await onReload()
        onToast?.(isZh ? `已切换显存档位：${presetId}` : `Applied VRAM tier preset: ${presetId}`, 2400)
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3200)
      } finally {
        setStorageBusy(false)
      }
    },
    [isZh, onApplyStatusSnapshot, onReload, onToast]
  )

  const handlePickSpillDir = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.pickDirectory || !telaApi?.setConfig) return
    setStorageBusy(true)
    try {
      const dir = await telaApi.pickDirectory(
        isZh ? '选择高速 NVMe SSD 显存卸载目录 (--spill-dir)' : 'Select Fast NVMe SSD Spill Directory (--spill-dir)'
      )
      if (!dir) return
      const res = await telaApi.setConfig({ runtime: { spillDir: dir } })
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '设置卸载目录失败' : 'Failed to set spill directory'), 3200)
        return
      }
      if (res.status) onApplyStatusSnapshot(res.status)
      else await onReload()
      onToast?.(isZh ? '已更新 NVMe 显存卸载目录 (--spill-dir)' : 'Updated NVMe spill directory (--spill-dir)', 2400)
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3200)
    } finally {
      setStorageBusy(false)
    }
  }, [isZh, onApplyStatusSnapshot, onReload, onToast])

  const handleUpdateRuntimePref = useCallback(
    async (patch: Partial<NonNullable<EngineStatusSnapshot['runtime']>>) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.setConfig) return
      setStorageBusy(true)
      try {
        const res = await telaApi.setConfig({ runtime: patch })
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '更新显存运行参数失败' : 'Failed to update runtime preference'), 3200)
          return
        }
        if (res.status) onApplyStatusSnapshot(res.status)
        else await onReload()
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3200)
      } finally {
        setStorageBusy(false)
      }
    },
    [isZh, onApplyStatusSnapshot, onReload, onToast]
  )

  const handleAddExtraModelDir = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.pickDirectory || !telaApi?.setConfig) return
    setStorageBusy(true)
    try {
      const dir = await telaApi.pickDirectory(
        isZh ? '添加只读附加模型目录（如 ComfyUI/models）' : 'Add Read-Only Extra Models Directory'
      )
      if (!dir) return
      const cur = status?.extraModelDirs ?? []
      const res = await telaApi.setConfig({ extraModelDirs: [...cur, dir] })
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '添加附加目录失败' : 'Failed to add extra directory'), 3200)
        return
      }
      if (res.status) onApplyStatusSnapshot(res.status)
      else await onReload()
      onToast?.(isZh ? '已添加只读附加模型目录' : 'Added extra read-only models directory', 2400)
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3200)
    } finally {
      setStorageBusy(false)
    }
  }, [isZh, onApplyStatusSnapshot, onReload, onToast, status?.extraModelDirs])

  const handleRemoveExtraModelDir = useCallback(
    async (dirToRemove: string) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.setConfig) return
      setStorageBusy(true)
      try {
        const next = (status?.extraModelDirs ?? []).filter((d) => d !== dirToRemove)
        const res = await telaApi.setConfig({ extraModelDirs: next })
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '移除附加目录失败' : 'Failed to remove extra directory'), 3200)
          return
        }
        if (res.status) onApplyStatusSnapshot(res.status)
        else await onReload()
        onToast?.(isZh ? '已移除附加目录' : 'Removed extra directory', 2200)
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3200)
      } finally {
        setStorageBusy(false)
      }
    },
    [isZh, onApplyStatusSnapshot, onReload, onToast, status?.extraModelDirs]
  )

  const handleSaveNetworkConfig = useCallback(async () => {
    if (!networkForm || savingNetwork) return
    const telaApi = window.directCut?.tela
    if (!telaApi?.setConfig) return
    setSavingNetwork(true)
    try {
      const netPatch: Partial<NetworkSettings> = {
        hfSourceMode: networkForm.hfSourceMode,
        hfMirrorId: networkForm.hfMirrorId,
        hfCustomUrlTemplate: networkForm.hfCustomUrlTemplate.trim(),
        githubSourceMode: networkForm.githubSourceMode,
        githubMirrorId: networkForm.githubMirrorId,
        githubCustomUrlTemplate: networkForm.githubCustomUrlTemplate.trim(),
        proxyMode: networkForm.proxyMode,
        proxyUrl: networkForm.proxyUrl.trim(),
        maxConcurrentFiles: Math.max(1, Math.min(8, Math.round(networkForm.maxConcurrentFiles) || 2)),
        chunkConcurrency: Math.max(1, Math.min(16, Math.round(networkForm.chunkConcurrency) || 4)),
        maxBytesPerSec:
          networkForm.maxSpeedMbPerSec > 0
            ? Math.round(networkForm.maxSpeedMbPerSec * 1024 * 1024)
            : 0
      }
      if (networkForm.clearHfToken) {
        netPatch.hfToken = ''
      } else if (networkForm.hfTokenInput.trim()) {
        netPatch.hfToken = networkForm.hfTokenInput.trim()
      }

      const res = await telaApi.setConfig({
        network: netPatch,
        agentConfirmThresholdGb: Math.max(0, Number(networkForm.agentConfirmThresholdGb) || 0)
      })
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '保存网络配置失败' : 'Failed to save network config'), 3400)
        return
      }
      if (res.status) {
        onApplyStatusSnapshot(res.status)
        setNetworkForm(buildNetworkFormFromStatus(res.status))
      } else {
        setNetworkForm(null)
        await onReload()
      }
      onToast?.(isZh ? '下载源与网络配置已保存并立即生效' : 'Network & download settings saved', 2600)
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3400)
    } finally {
      setSavingNetwork(false)
    }
  }, [isZh, networkForm, onApplyStatusSnapshot, onReload, onToast, savingNetwork])

  const handleQueueAction = useCallback(
    async (
      action: 'pause' | 'resume' | 'cancel' | 'pause_all' | 'resume_all' | 'cancel_all' | 'clear_finished' | 'remove',
      taskId?: string
    ) => {
      const telaApi = window.directCut?.tela
      if (!telaApi) return
      try {
        if (action === 'pause' && taskId) await telaApi.pauseDownload?.(taskId)
        else if (action === 'pause_all') await telaApi.pauseDownload?.()
        else if (action === 'resume' && taskId) await telaApi.resumeDownload?.(taskId)
        else if (action === 'resume_all') await telaApi.resumeDownload?.()
        else if (action === 'cancel' && taskId) await telaApi.cancelDownload?.(taskId)
        else if (action === 'cancel_all') await telaApi.cancelDownload?.()
        else if (action === 'clear_finished') await telaApi.clearFinishedDownloads?.()
        else if (action === 'remove' && taskId) await telaApi.removeDownload?.(taskId)
        const next = await telaApi.getStatus?.()
        if (next) onApplyStatusSnapshot(next)
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3000)
      }
    },
    [onApplyStatusSnapshot, onToast]
  )

  const hfMirrors = catalog?.downloadMirrors?.huggingface?.mirrors ?? [
    { id: 'hf-mirror', labelZh: 'HF-Mirror 国内镜像（hf-mirror.com）', labelEn: 'HF-Mirror (hf-mirror.com)' }
  ]
  const ghMirrors = catalog?.downloadMirrors?.github?.mirrors ?? [
    { id: 'gh-proxy', labelZh: 'GitHub 加速镜像（gh-proxy.com）', labelEn: 'GitHub Mirror (gh-proxy.com)' }
  ]

  return (
    <>
      {/* 模型主目录与磁盘空间 */}
      <div className="settings-section" style={{ gap: 9 }}>
        <div className="section-label" style={{ margin: 0 }}>
          {isZh ? '模型主目录与磁盘空间' : 'Primary Models Directory & Disk Space'}
        </div>

        <div
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: 'var(--field)',
            border: '1px solid var(--stroke)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--text)', wordBreak: 'break-all', flex: 1, minWidth: 180 }}>
              {status?.modelsDir || (isZh ? '尚未设置模型存储主目录' : 'Primary models directory not set')}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="pill-btn active"
                disabled={storageBusy}
                onClick={() => void handleChangePrimaryModelsDir()}
              >
                <StudioIcon name="folder" size={11} />
                <span>{isZh ? '更改目录' : 'Change Folder'}</span>
              </button>
              <button
                type="button"
                className="pill-btn"
                disabled={storageBusy}
                onClick={() => void handleAdoptModelDir(true)}
              >
                <StudioIcon name="folderStack" size={11} />
                <span>{isZh ? '接管已有目录' : 'Adopt Existing Dir'}</span>
              </button>
            </div>
          </div>

          {status?.diskSpace && status.diskSpace.totalBytes > 0 && (() => {
            const { availableBytes, totalBytes } = status.diskSpace
            const usedPct = Math.min(100, Math.max(2, Math.round(((totalBytes - availableBytes) / totalBytes) * 100)))
            const availGb = availableBytes / (1024 * 1024 * 1024)
            const barColor =
              availGb < 5 ? 'var(--red)' : availGb < 20 ? 'var(--amber)' : 'var(--green)'
            return (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-dim)' }}>
                  <span>{isZh ? '所在磁盘容量' : 'Disk Capacity'}</span>
                  <span className="mono">
                    {isZh ? '剩余 ' : 'Free '}
                    <strong style={{ color: barColor }}>{formatBytesHuman(availableBytes)}</strong>
                    {' / '}
                    {formatBytesHuman(totalBytes)}
                  </span>
                </div>
                <div className="export-progress-track">
                  <div
                    className="export-progress-fill"
                    style={{ width: `${usedPct}%`, background: barColor }}
                  />
                </div>
              </div>
            )
          })()}

          {lastAdoptScan && (
            <div
              style={{
                padding: '7px 10px',
                borderRadius: 6,
                background: 'var(--raised)',
                border: '1px solid var(--green)',
                fontSize: 11
              }}
            >
              {isZh
                ? `最近接管扫描 (${lastAdoptScan.scannedDir})：共发现 ${lastAdoptScan.scannedFilesCount} 个文件，匹配 ${lastAdoptScan.recognizedCount} 个（新登记 ${lastAdoptScan.newlyRegisteredCount} 个），就绪 ${lastAdoptScan.capabilitiesReady.length} 项能力。`
                : `Last adopt scan (${lastAdoptScan.scannedDir}): ${lastAdoptScan.scannedFilesCount} files, ${lastAdoptScan.recognizedCount} recognized (${lastAdoptScan.newlyRegisteredCount} new), ${lastAdoptScan.capabilitiesReady.length} capabilities ready.`}
            </div>
          )}
        </div>
      </div>

      {/* 消费级显卡四档显存预设与低显存卸载优化 */}
      <TelaSettingsDisclosure
        isZh={isZh}
        testId="tela-storage-advanced"
        title={isZh ? '存储与显存高级设置' : 'Storage & VRAM Advanced Settings'}
        meta={isZh
          ? `${status?.extraModelDirs.length ?? 0} 个附加目录 · ${status?.runtime?.vramTierPreset ?? 'auto'}`
          : `${status?.extraModelDirs.length ?? 0} extra dirs · ${status?.runtime?.vramTierPreset ?? 'auto'}`}
      >
      <div className="settings-section" data-testid="tela-vram-tier-section" style={{ gap: 9 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div className="section-label" style={{ margin: 0 }}>
            {isZh ? '消费级显卡显存档位一键预设（6G–32G+）' : 'Consumer GPU VRAM Tier Presets (6G–32G+)'}
          </div>
          <button
            type="button"
            className={`tool-btn${(status?.runtime?.vramTierPreset ?? 'auto') === 'auto' ? ' active' : ''}`}
            data-testid="btn-vram-preset-auto"
            disabled={storageBusy}
            onClick={() => void handleApplyVramPreset('auto')}
            style={{ height: 22, padding: '0 8px', fontSize: 11 }}
          >
            {isZh ? '自动探测 (auto)' : 'Auto Detect'}
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 7 }}>
          {VRAM_TIER_PRESETS.map((preset) => {
            const active = status?.runtime?.vramTierPreset === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`btn-vram-preset-${preset.id}`}
                disabled={storageBusy}
                onClick={() => void handleApplyVramPreset(preset.id)}
                style={{
                  textAlign: 'left',
                  padding: '8px 10px',
                  borderRadius: 7,
                  border: `1px solid ${active ? 'var(--accent)' : 'var(--stroke)'}`,
                  background: active ? 'var(--raised)' : 'var(--field)',
                  color: 'var(--text)',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <strong style={{ fontSize: 11.5 }}>{isZh ? preset.labelZh : preset.labelEn}</strong>
                  <span className="mono" style={{ fontSize: 10, color: active ? 'var(--accent)' : 'var(--text-dim)' }}>
                    {preset.vramBudget}
                  </span>
                </div>
                <div style={{ fontSize: 10.5, color: 'var(--text-dim)', lineHeight: 1.35 }}>
                  {isZh ? preset.hintZh : preset.hintEn}
                </div>
                <div className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                  {preset.recommendedRes}
                  {preset.videoVaeQuant ? ' · int8 VAE' : ''}
                </div>
              </button>
            )
          })}
        </div>

        <div
          style={{
            padding: '8px 10px',
            borderRadius: 7,
            background: 'var(--field)',
            border: '1px solid var(--stroke)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-dim)' }}>
                {isZh ? '高速 NVMe SSD 显存卸载目录 (--spill-dir)' : 'Fast NVMe SSD Spill Directory (--spill-dir)'}
              </div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--text)', wordBreak: 'break-all' }}>
                {status?.runtime?.spillDir || (isZh ? '未设置（默认由 Tela 自动管理，6G–12G 卡强烈建议指向高速 NVMe）' : 'Not set (recommended on NVMe SSD for 6G–12G GPUs)')}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="tool-btn"
                data-testid="btn-tela-pick-spill-dir"
                disabled={storageBusy}
                onClick={() => void handlePickSpillDir()}
                style={{ height: 24, padding: '0 9px', gap: 4 }}
              >
                <StudioIcon name="folder" size={11} />
                <span>{isZh ? '选择卸载目录' : 'Select Spill Dir'}</span>
              </button>
              {status?.runtime?.spillDir && (
                <button
                  type="button"
                  className="tool-btn"
                  data-testid="btn-tela-clear-spill-dir"
                  disabled={storageBusy}
                  onClick={() => void handleUpdateRuntimePref({ spillDir: '' })}
                  style={{ height: 24, padding: '0 8px' }}
                >
                  {isZh ? '清除' : 'Clear'}
                </button>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 11, color: 'var(--text-dim)' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="toggle-tela-auto-downscale-1024"
                checked={status?.runtime?.autoDownscaleRefs1024 !== false}
                disabled={storageBusy}
                onChange={(e) => void handleUpdateRuntimePref({ autoDownscaleRefs1024: e.target.checked })}
              />
              <span>{isZh ? '自动预缩参考图至 ≤1024px（16px 对齐，防低显存 OOM）' : 'Auto-downscale refs ≤1024px (16px aligned)'}</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="toggle-tela-vae-quant"
                checked={Boolean(status?.runtime?.videoVaeQuant)}
                disabled={storageBusy}
                onChange={(e) =>
                  void handleUpdateRuntimePref({
                    videoVaeQuant: e.target.checked ? 'int8:bf16' : ''
                  })
                }
              />
              <span>{isZh ? '量化视频 VAE（int8:bf16，省约 3GB 解码显存）' : 'Quantized video VAE (int8:bf16, saves ~3GB)'}</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-testid="toggle-tela-low-vram-spectral"
                checked={Boolean(status?.runtime?.allowLowVramSpectral)}
                disabled={storageBusy}
                onChange={(e) => void handleUpdateRuntimePref({ allowLowVramSpectral: e.target.checked })}
              />
              <span>{isZh ? '草稿期受控启用 --spectral on（仅低显存预演）' : 'Allow --spectral on in draft previews'}</span>
            </label>
          </div>
        </div>
      </div>

      {/* 附加只读模型目录 */}
      <div className="settings-section" style={{ gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div className="section-label" style={{ margin: 0 }}>
            {isZh
              ? `附加只读模型目录 (${status?.extraModelDirs.length ?? 0})`
              : `Extra Read-Only Model Directories (${status?.extraModelDirs.length ?? 0})`}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="tool-btn"
              disabled={storageBusy}
              onClick={() => void handleAddExtraModelDir()}
              style={{ height: 24, padding: '0 9px', gap: 4 }}
            >
              <StudioIcon name="plus" size={11} />
              <span>{isZh ? '添加目录' : 'Add Dir'}</span>
            </button>
            <button
              type="button"
              className="tool-btn"
              disabled={storageBusy}
              onClick={() => void handleAdoptModelDir(false)}
              style={{ height: 24, padding: '0 9px', gap: 4 }}
            >
              <StudioIcon name="folderStack" size={11} />
              <span>{isZh ? '接管只读目录' : 'Adopt Read-Only'}</span>
            </button>
          </div>
        </div>

        <div className="settings-hint">
          {isZh
            ? '可挂载本机 ComfyUI/models 或其他盘符已有模型目录作为只读检索来源，不会向其中写入新下载文件。'
            : 'Mount existing ComfyUI/models or secondary drives as read-only lookup directories without writing new downloads there.'}
        </div>

        {(status?.extraModelDirs ?? []).length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(status?.extraModelDirs ?? []).map((dir) => (
              <div
                key={dir}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 10px',
                  borderRadius: 6,
                  background: 'var(--field)',
                  border: '1px solid var(--stroke)'
                }}
              >
                <span className="mono" style={{ fontSize: 11, color: 'var(--text)', wordBreak: 'break-all' }}>
                  {dir}
                </span>
                <button
                  type="button"
                  className="tool-btn"
                  disabled={storageBusy}
                  onClick={() => void handleRemoveExtraModelDir(dir)}
                  style={{ height: 22, padding: '0 8px', color: 'var(--red)' }}
                >
                  <StudioIcon name="trash" size={11} />
                  <span>{isZh ? '移除' : 'Remove'}</span>
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="settings-hint" style={{ color: 'var(--text-faint)' }}>
            {isZh ? '暂未配置附加只读目录。' : 'No extra read-only directories configured.'}
          </div>
        )}
      </div>
      </TelaSettingsDisclosure>

      {/* 网络与下载引擎配置 */}
      {networkForm && (
        <TelaSettingsDisclosure
          isZh={isZh}
          testId="tela-network-settings"
          title={isZh ? '下载源、网络代理与安全阈值' : 'Download Sources, Proxy & Safety Threshold'}
          meta={isZh ? '仅在需要改下载源或代理时展开' : 'Expand to change sources, proxy or safety limits'}
        >
          <div className="section-label" style={{ margin: 0 }}>
            {isZh ? '下载源、网络代理与安全阈值' : 'Download Sources, Proxy & Safety Threshold'}
          </div>

          {/* Hugging Face 下载源 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <span>{isZh ? 'Hugging Face 下载源' : 'Hugging Face Source'}</span>
              <select
                className="inspector-select"
                value={networkForm.hfSourceMode}
                onChange={(e) =>
                  setNetworkForm({ ...networkForm, hfSourceMode: e.target.value as DownloadSourceMode })
                }
              >
                <option value="official">{isZh ? '官方源 (huggingface.co)' : 'Official (huggingface.co)'}</option>
                <option value="mirror">{isZh ? '加速镜像站' : 'Mirror Preset'}</option>
                <option value="custom">{isZh ? '自定义 URL 模板' : 'Custom URL Template'}</option>
              </select>
            </label>

            {networkForm.hfSourceMode === 'mirror' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                <span>{isZh ? 'HF 镜像节点' : 'HF Mirror'}</span>
                <select
                  className="inspector-select"
                  value={networkForm.hfMirrorId}
                  onChange={(e) => setNetworkForm({ ...networkForm, hfMirrorId: e.target.value })}
                >
                  {hfMirrors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {isZh ? m.labelZh : m.labelEn}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {networkForm.hfSourceMode === 'custom' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                <span>{isZh ? 'HF 自定义 URL 模板' : 'HF Custom URL Template'}</span>
                <input
                  type="text"
                  className="inspector-input mono"
                  placeholder={
                    catalog?.downloadMirrors?.huggingface?.customTemplateHint ||
                    'https://mirror.example.com/{repo}/resolve/{revision}/{path}'
                  }
                  value={networkForm.hfCustomUrlTemplate}
                  onChange={(e) =>
                    setNetworkForm({ ...networkForm, hfCustomUrlTemplate: e.target.value })
                  }
                />
              </label>
            )}
          </div>

          {/* GitHub 下载源 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <span>{isZh ? 'GitHub 下载源 (Tela 发行版)' : 'GitHub Source (Tela Releases)'}</span>
              <select
                className="inspector-select"
                value={networkForm.githubSourceMode}
                onChange={(e) =>
                  setNetworkForm({ ...networkForm, githubSourceMode: e.target.value as DownloadSourceMode })
                }
              >
                <option value="official">{isZh ? '官方源 (github.com)' : 'Official (github.com)'}</option>
                <option value="mirror">{isZh ? '加速镜像站' : 'Mirror Preset'}</option>
                <option value="custom">{isZh ? '自定义 URL 模板' : 'Custom URL Template'}</option>
              </select>
            </label>

            {networkForm.githubSourceMode === 'mirror' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                <span>{isZh ? 'GitHub 镜像节点' : 'GitHub Mirror'}</span>
                <select
                  className="inspector-select"
                  value={networkForm.githubMirrorId}
                  onChange={(e) => setNetworkForm({ ...networkForm, githubMirrorId: e.target.value })}
                >
                  {ghMirrors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {isZh ? m.labelZh : m.labelEn}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {networkForm.githubSourceMode === 'custom' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                <span>{isZh ? 'GitHub 自定义 URL 模板' : 'GitHub Custom URL Template'}</span>
                <input
                  type="text"
                  className="inspector-input mono"
                  placeholder={
                    catalog?.downloadMirrors?.github?.customTemplateHint ||
                    'https://mirror.example.com/{repo}/releases/download/{tag}/{asset}'
                  }
                  value={networkForm.githubCustomUrlTemplate}
                  onChange={(e) =>
                    setNetworkForm({ ...networkForm, githubCustomUrlTemplate: e.target.value })
                  }
                />
              </label>
            )}
          </div>

          {/* 代理与 HF Token */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <span>{isZh ? '网络代理模式' : 'Proxy Mode'}</span>
              <select
                className="inspector-select"
                value={networkForm.proxyMode}
                onChange={(e) =>
                  setNetworkForm({ ...networkForm, proxyMode: e.target.value as ProxyMode })
                }
              >
                <option value="system">{isZh ? '跟随系统代理' : 'System Proxy'}</option>
                <option value="manual">{isZh ? '手动指定代理' : 'Manual Proxy'}</option>
                <option value="none">{isZh ? '直连（不使用代理）' : 'Direct (No Proxy)'}</option>
              </select>
            </label>

            {networkForm.proxyMode === 'manual' && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                <span>{isZh ? '代理服务器地址' : 'Proxy URL'}</span>
                <input
                  type="text"
                  className="inspector-input mono"
                  placeholder="http://127.0.0.1:7890"
                  value={networkForm.proxyUrl}
                  onChange={(e) => setNetworkForm({ ...networkForm, proxyUrl: e.target.value })}
                />
              </label>
            )}

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span>
                  HF Token{' '}
                  {status?.network.hasHfToken && !networkForm.clearHfToken && (
                    <span style={{ color: 'var(--green)' }}>
                      ({isZh ? '已配置' : 'Saved'})
                    </span>
                  )}
                </span>
                {status?.network.hasHfToken && !networkForm.clearHfToken && (
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() =>
                      setNetworkForm({ ...networkForm, hfTokenInput: '', clearHfToken: true })
                    }
                    style={{ height: 18, padding: '0 6px', fontSize: 10 }}
                  >
                    {isZh ? '清除' : 'Clear'}
                  </button>
                )}
              </div>
              <input
                type="password"
                className="inspector-input mono"
                placeholder={
                  status?.network.hasHfToken && !networkForm.clearHfToken
                    ? isZh
                      ? '已保存（留空保持不变，输入新值将覆盖）'
                      : 'Saved (leave blank to keep)'
                    : 'hf_...'
                }
                value={networkForm.hfTokenInput}
                onChange={(e) =>
                  setNetworkForm({
                    ...networkForm,
                    hfTokenInput: e.target.value,
                    clearHfToken: false
                  })
                }
              />
            </label>
          </div>

          {/* 并发、限速、Agent 阈值 */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <span>{isZh ? '文件并发数' : 'Concurrent Files'}</span>
              <input
                type="number"
                min={1}
                max={8}
                className="inspector-input mono"
                value={networkForm.maxConcurrentFiles}
                onChange={(e) =>
                  setNetworkForm({
                    ...networkForm,
                    maxConcurrentFiles: Math.max(1, Number(e.target.value) || 1)
                  })
                }
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <span>{isZh ? '分块并发数' : 'Chunk Concurrency'}</span>
              <input
                type="number"
                min={1}
                max={16}
                className="inspector-input mono"
                value={networkForm.chunkConcurrency}
                onChange={(e) =>
                  setNetworkForm({
                    ...networkForm,
                    chunkConcurrency: Math.max(1, Number(e.target.value) || 1)
                  })
                }
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <span>{isZh ? '全局限速 (MB/s, 0=不限)' : 'Speed Limit (MB/s, 0=∞)'}</span>
              <input
                type="number"
                min={0}
                step={0.5}
                className="inspector-input mono"
                value={networkForm.maxSpeedMbPerSec}
                onChange={(e) =>
                  setNetworkForm({
                    ...networkForm,
                    maxSpeedMbPerSec: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
              <span>{isZh ? 'Agent 确认阈值 (GB)' : 'Agent Confirm (GB)'}</span>
              <input
                type="number"
                min={0}
                step={1}
                className="inspector-input mono"
                value={networkForm.agentConfirmThresholdGb}
                onChange={(e) =>
                  setNetworkForm({
                    ...networkForm,
                    agentConfirmThresholdGb: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              data-testid="tela-save-network-btn"
              className="pill-btn prominent"
              disabled={savingNetwork}
              onClick={() => void handleSaveNetworkConfig()}
            >
              <StudioIcon name="save" size={11} />
              <span>
                {savingNetwork
                  ? isZh
                    ? '正在保存...'
                    : 'Saving...'
                  : isZh
                    ? '保存下载与网络配置'
                    : 'Save Network Settings'}
              </span>
            </button>
          </div>
        </TelaSettingsDisclosure>
      )}

      {/* 实时下载队列面板 */}
      <div className="settings-section" style={{ gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="section-label" style={{ margin: 0 }}>
              {isZh ? '实时下载队列' : 'Live Download Queue'}
            </div>
            {queueState && (
              <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                {isZh
                  ? `进行中 ${queueState.activeCount} · 排队 ${queueState.queuedCount} · 暂停 ${queueState.pausedCount} · 失败 ${queueState.failedCount ?? 0} · ${formatSpeedHuman(queueState.aggregateSpeedBytesPerSec)}`
                  : `Active ${queueState.activeCount} · Queued ${queueState.queuedCount} · Paused ${queueState.pausedCount} · Failed ${queueState.failedCount ?? 0} · ${formatSpeedHuman(queueState.aggregateSpeedBytesPerSec)}`}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="tela-queue-pause-all"
              className="tool-btn"
              disabled={!queueState || queueState.activeCount + queueState.queuedCount === 0}
              onClick={() => void handleQueueAction('pause_all')}
              style={{ height: 24, padding: '0 8px', gap: 4 }}
            >
              <StudioIcon name="pause" size={10} />
              <span>{isZh ? '全部暂停' : 'Pause All'}</span>
            </button>
            <button
              type="button"
              data-testid="tela-queue-resume-all"
              className="pill-btn active"
              disabled={!queueState || queueState.pausedCount + (queueState.failedCount ?? 0) === 0}
              onClick={() => void handleQueueAction('resume_all')}
            >
              <StudioIcon name="play" size={10} />
              <span>{isZh ? '全部继续' : 'Resume All'}</span>
            </button>
            <button
              type="button"
              data-testid="tela-queue-clear-finished"
              className="tool-btn"
              disabled={
                !queueState ||
                !queueState.tasks.some((t) => t.state === 'completed' || t.state === 'cancelled' || t.state === 'failed')
              }
              onClick={() => void handleQueueAction('clear_finished')}
              style={{ height: 24, padding: '0 8px' }}
            >
              {isZh ? '清除已完成' : 'Clear Done'}
            </button>
            {queueState && (queueState.activeCount > 0 || queueState.queuedCount > 0 || queueState.pausedCount > 0) && (
              <button
                type="button"
                className="pill-btn danger"
                onClick={() => void handleQueueAction('cancel_all')}
              >
                <StudioIcon name="stop" size={10} />
                <span>{isZh ? '全部取消' : 'Cancel All'}</span>
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          {(
            [
              { id: 'all', label: isZh ? '全部' : 'All' },
              { id: 'active', label: isZh ? '进行中' : 'Active' },
              { id: 'paused', label: isZh ? '已暂停' : 'Paused' },
              { id: 'completed', label: isZh ? '已完成' : 'Completed' },
              { id: 'failed', label: isZh ? '失败' : 'Failed' }
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              className={`tool-btn ${queueFilter === f.id ? 'active' : ''}`}
              onClick={() => setQueueFilter(f.id)}
              style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {!queueState || queueState.tasks.length === 0 ? (
          <div className="settings-hint">
            {isZh
              ? '当前没有下载任务。所有下载均支持 HTTP Range 断点续传、分块并发与程序重启后自动恢复。'
              : 'No download tasks yet. All downloads support HTTP Range resume, chunk concurrency, and restart recovery.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {queueState.tasks
              .filter((task: DownloadTask) => {
                if (queueFilter === 'all') return true
                if (queueFilter === 'active') {
                  return task.state === 'downloading' || task.state === 'queued' || task.state === 'verifying' || task.state === 'extracting'
                }
                return task.state === queueFilter
              })
              .map((task: DownloadTask) => {
              const pct = Math.max(0, Math.min(100, Math.round((task.progress || 0) * 100)))
              const meta = taskStateMeta(task.state, isZh)
              const canPause = task.state === 'downloading' || task.state === 'queued'
              const canResume = task.state === 'paused' || task.state === 'failed'
              const canCancel =
                task.state === 'downloading' ||
                task.state === 'queued' ||
                task.state === 'paused'
              const canReveal = task.state === 'completed' && Boolean(task.targetPath)
              const canRemove = task.state === 'completed' || task.state === 'cancelled' || task.state === 'failed'

              return (
                <div
                  key={task.id}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 8,
                    background: 'var(--field)',
                    border: '1px solid var(--stroke)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 12, fontWeight: 600, wordBreak: 'break-all' }}>
                          {task.label || task.filename}
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            padding: '1px 6px',
                            borderRadius: 999,
                            border: `1px solid ${meta.color}`,
                            color: meta.color,
                            fontWeight: 600
                          }}
                        >
                          {meta.label}
                        </span>
                        <span
                          className="mono"
                          style={{
                            fontSize: 9.5,
                            padding: '1px 5px',
                            borderRadius: 4,
                            border: '1px solid var(--stroke)',
                            color: 'var(--text-faint)'
                          }}
                        >
                          {task.supportsRange
                            ? task.chunks.length > 1
                              ? isZh
                                ? `Range ${task.chunks.length}块续传`
                                : `Range ${task.chunks.length}x`
                              : isZh
                                ? 'Range 续传'
                                : 'Range Resume'
                            : isZh
                              ? '单流'
                              : 'Single'}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)', marginTop: 2 }}>
                        {formatBytesHuman(task.downloadedBytes)} / {formatBytesHuman(task.totalBytes)} ({pct}%)
                        {task.state === 'downloading' && (
                          <>
                            {' · '}
                            {formatSpeedHuman(task.speedBytesPerSec)}
                            {' · ETA '}
                            {formatEtaHuman(task.etaSec, isZh)}
                          </>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                      {canPause && (
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => void handleQueueAction('pause', task.id)}
                          style={{ height: 24, padding: '0 8px', gap: 4 }}
                        >
                          <StudioIcon name="pause" size={10} />
                          <span>{isZh ? '暂停' : 'Pause'}</span>
                        </button>
                      )}
                      {canResume && (
                        <button
                          type="button"
                          className="pill-btn active"
                          onClick={() => void handleQueueAction('resume', task.id)}
                        >
                          <StudioIcon name="play" size={10} />
                          <span>{task.state === 'failed' ? (isZh ? '重试' : 'Retry') : isZh ? '继续' : 'Resume'}</span>
                        </button>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => void handleQueueAction('cancel', task.id)}
                          style={{ height: 24, padding: '0 8px', color: 'var(--red)' }}
                        >
                          <StudioIcon name="stop" size={10} />
                          <span>{isZh ? '取消' : 'Cancel'}</span>
                        </button>
                      )}
                      {canReveal && (
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => void window.directCut?.showExportInFolder?.(task.targetPath)}
                          style={{ height: 24, padding: '0 8px' }}
                        >
                          {isZh ? '定位' : 'Reveal'}
                        </button>
                      )}
                      {canRemove && (
                        <button
                          type="button"
                          className="tool-btn"
                          onClick={() => void handleQueueAction('remove', task.id)}
                          style={{ height: 24, padding: '0 8px' }}
                        >
                          {isZh ? '移除' : 'Remove'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="export-progress-track" style={{ marginTop: 2 }}>
                    <div
                      className="export-progress-fill"
                      style={{
                        width: `${pct}%`,
                        background:
                          task.state === 'completed'
                            ? 'var(--green)'
                            : task.state === 'failed'
                              ? 'var(--red)'
                              : task.state === 'paused'
                                ? 'var(--amber)'
                                : 'var(--accent)'
                      }}
                    />
                  </div>

                  {task.errorMessage && (
                    <div style={{ fontSize: 11, color: 'var(--red)', wordBreak: 'break-word' }}>
                      {task.errorCode ? `[${task.errorCode}] ` : ''}
                      {task.errorMessage}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </>
  )
})
TelaStorageSubTab.displayName = 'TelaStorageSubTab'
