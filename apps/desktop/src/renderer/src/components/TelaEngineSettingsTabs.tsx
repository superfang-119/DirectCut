// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  DownloadQueueState,
  EngineStatusSnapshot,
  ModelCatalog,
  TelaVersionEntry,
  TelaVersionListItem
} from '../../../shared/telaEngineTypes'
import type {
  TelaDownloadPacksRequest,
  TelaInstallVersionRequest
} from '../../../shared/telaIpcTypes'
import type { AppLanguage } from '../i18n'
import { StudioIcon, type StudioIconName } from './Icons'
import type { PendingLicenseConfirmState } from './tela/telaSettingsHelpers'
import { TelaInlineLicenseConfirm } from './tela/TelaInlineLicenseConfirm'
import { TelaModelsSubTab } from './tela/TelaModelsSubTab'
import { TelaMusicCard } from './tela/TelaMusicCard'
import { TelaVoiceCard } from './tela/TelaVoiceCard'
import { TelaProvidersSubTab } from './tela/TelaProvidersSubTab'
import { TelaStorageSubTab } from './tela/TelaStorageSubTab'
import { TelaVersionsSubTab } from './tela/TelaVersionsSubTab'
import { TelaSettingsDisclosure } from './tela/TelaSettingsDisclosure'

export type TelaSettingsSubTab = 'versions' | 'models' | 'storage' | 'providers'

export interface TelaEngineSettingsTabsProps {
  language: AppLanguage
  initialSubTab?: TelaSettingsSubTab
  initialPackId?: string
  onToast?: (msg: string, ms?: number) => void
  onStatusChange?: (status: EngineStatusSnapshot) => void
  onOpenLocalModels?: () => void
}

export const TelaEngineSettingsTabs: React.FC<TelaEngineSettingsTabsProps> = ({
  language,
  initialSubTab = 'versions',
  initialPackId,
  onToast,
  onStatusChange,
  onOpenLocalModels
}) => {
  const isZh = language === 'zh-CN'
  const [subTab, setSubTab] = useState<TelaSettingsSubTab>(initialPackId ? 'models' : initialSubTab)

  const [status, setStatus] = useState<EngineStatusSnapshot | null>(null)
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null)
  const [versions, setVersions] = useState<TelaVersionListItem[]>([])
  const [queueState, setQueueState] = useState<DownloadQueueState | null>(null)
  const [loading, setLoading] = useState(false)
  const [bridgeMissing, setBridgeMissing] = useState(false)
  const [refreshingRemote, setRefreshingRemote] = useState(false)

  const [versionBusyKey, setVersionBusyKey] = useState<string | null>(null)
  const [packBusyKey, setPackBusyKey] = useState<string | null>(null)

  // Inline license confirmation flow (shared by installVersion & downloadPacks)
  const [pendingConfirm, setPendingConfirm] = useState<PendingLicenseConfirmState | null>(null)
  const [confirmChecks, setConfirmChecks] = useState<Record<string, boolean>>({})
  const [confirmSubmitting, setConfirmSubmitting] = useState(false)

  const onStatusChangeRef = useRef(onStatusChange)
  onStatusChangeRef.current = onStatusChange

  useEffect(() => {
    setSubTab(initialPackId ? 'models' : initialSubTab)
  }, [initialSubTab, initialPackId])

  const applyStatusSnapshot = useCallback((next: EngineStatusSnapshot) => {
    setStatus(next)
    setQueueState(next.queue)
    onStatusChangeRef.current?.(next)
  }, [])

  const loadAll = useCallback(
    async (opts?: { refreshRemoteVersions?: boolean }) => {
      const telaApi = window.directCut?.tela
      if (!telaApi || typeof telaApi.getStatus !== 'function') {
        setBridgeMissing(true)
        return
      }
      setBridgeMissing(false)
      setLoading(true)
      try {
        const [st, cat, vers] = await Promise.all([
          telaApi.getStatus(),
          typeof telaApi.getCatalog === 'function' ? telaApi.getCatalog() : Promise.resolve(null),
          typeof telaApi.listVersions === 'function'
            ? telaApi.listVersions({ refreshRemote: Boolean(opts?.refreshRemoteVersions) })
            : Promise.resolve([])
        ])
        if (st) applyStatusSnapshot(st)
        if (cat) setCatalog(cat)
        if (Array.isArray(vers)) setVersions(vers)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        onToast?.(msg, 3200)
      } finally {
        setLoading(false)
      }
    },
    [applyStatusSnapshot, onToast]
  )

  const reloadPlain = useCallback(() => loadAll(), [loadAll])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  // 订阅下载进度推送（并在任务结束时自动刷新引擎状态）
  useEffect(() => {
    const telaApi = window.directCut?.tela
    if (!telaApi || typeof telaApi.onProgress !== 'function') return
    let refreshTimer: number | null = null
    const unsub = telaApi.onProgress((ev) => {
      if (!ev) return
      if (ev.queue) setQueueState(ev.queue)
      if (
        ev.task &&
        (ev.task.state === 'completed' ||
          ev.task.state === 'failed' ||
          ev.task.state === 'cancelled')
      ) {
        if (refreshTimer !== null) window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => {
          refreshTimer = null
          void window.directCut?.tela
            ?.getStatus?.()
            .then((next) => {
              if (next) applyStatusSnapshot(next)
            })
            .catch(() => {})
        }, 300)
      }
    })
    return () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer)
      try {
        unsub?.()
      } catch {
        // ignore unsubscribe errors
      }
    }
  }, [applyStatusSnapshot])

  const openLicenseConfirm = useCallback((state: PendingLicenseConfirmState) => {
    setPendingConfirm(state)
    setConfirmChecks({})
  }, [])

  const handleToggleLicenseCheck = useCallback((licId: string) => {
    setConfirmChecks((prev) => ({ ...prev, [licId]: !prev[licId] }))
  }, [])

  const handleCheckAllLicenses = useCallback((licIds: string[]) => {
    const next: Record<string, boolean> = {}
    for (const id of licIds) next[id] = true
    setConfirmChecks(next)
  }, [])

  const handleCancelLicenseConfirm = useCallback(() => {
    setPendingConfirm(null)
    setConfirmChecks({})
  }, [])

  const handleRefreshCatalog = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.refreshCatalog) return
    setRefreshingRemote(true)
    try {
      const res = await telaApi.refreshCatalog()
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '联网刷新清单失败' : 'Failed to refresh catalog'), 3400)
      } else {
        if (res.catalog) setCatalog(res.catalog)
        onToast?.(
          isZh
            ? `清单已刷新：更新 ${res.updatedTelaReleases} 个 Tela 版本、${res.updatedModelFiles} 个模型元数据`
            : `Catalog refreshed: ${res.updatedTelaReleases} Tela releases, ${res.updatedModelFiles} model files updated`,
          3000
        )
      }
      await loadAll({ refreshRemoteVersions: true })
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3400)
    } finally {
      setRefreshingRemote(false)
    }
  }, [isZh, loadAll, onToast])

  const handleAdoptExe = useCallback(async () => {
    const telaApi = window.directCut?.tela
    if (!telaApi?.adoptExe) return
    setVersionBusyKey('adopt')
    try {
      const res = await telaApi.adoptExe(undefined, { activate: true })
      if (res.canceled) return
      if (!res.ok) {
        onToast?.(res.error || (isZh ? '接管 tela.exe 失败' : 'Failed to adopt tela.exe'), 3400)
        return
      }
      onToast?.(
        isZh
          ? `已接管 Tela ${res.entry?.version || ''} 并切换为当前版本`
          : `Adopted Tela ${res.entry?.version || ''} as active version`,
        2600
      )
      await loadAll()
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3400)
    } finally {
      setVersionBusyKey(null)
    }
  }, [isZh, loadAll, onToast])

  const handleInstallVersion = useCallback(
    async (req: TelaInstallVersionRequest) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.installVersion) return
      const key = `install:${req.version || 'latest'}`
      setVersionBusyKey(key)
      try {
        const res = await telaApi.installVersion({ activate: true, ...req })
        if (res.needsUserConfirmation && res.authorization) {
          openLicenseConfirm({
            kind: 'install_version',
            authorization: res.authorization,
            installReq: { activate: true, ...req }
          })
          return
        }
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '安装 Tela 失败' : 'Failed to install Tela'), 3600)
          return
        }
        onToast?.(
          isZh
            ? `Tela v${res.installedVersion?.version || req.version || ''} 安装并激活成功`
            : `Tela v${res.installedVersion?.version || req.version || ''} installed and activated`,
          3000
        )
        await loadAll()
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3600)
      } finally {
        setVersionBusyKey(null)
      }
    },
    [isZh, loadAll, onToast, openLicenseConfirm]
  )

  const handleActivateVersion = useCallback(
    async (idOrTag: string) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.activateVersion) return
      setVersionBusyKey(`activate:${idOrTag}`)
      try {
        const res = await telaApi.activateVersion(idOrTag)
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '切换版本失败' : 'Failed to activate version'), 3200)
          return
        }
        onToast?.(
          isZh
            ? `已切换当前 Tela 版本为 v${res.activeVersion?.version || idOrTag}`
            : `Switched active Tela version to v${res.activeVersion?.version || idOrTag}`,
          2400
        )
        await loadAll()
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3200)
      } finally {
        setVersionBusyKey(null)
      }
    },
    [isZh, loadAll, onToast]
  )

  const handleUninstallVersion = useCallback(
    async (entry: TelaVersionEntry): Promise<boolean> => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.uninstallVersion) return false
      setVersionBusyKey(`uninstall:${entry.id}`)
      try {
        const res = await telaApi.uninstallVersion(entry.id)
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '卸载版本失败' : 'Failed to uninstall version'), 3200)
          return false
        }
        onToast?.(
          res.deletedFromDisk
            ? isZh
              ? `已卸载并删除 Tela v${entry.version}`
              : `Uninstalled and deleted Tela v${entry.version}`
            : isZh
              ? `已移除接管登记 Tela v${entry.version}（原磁盘文件保留）`
              : `Removed adopted entry Tela v${entry.version} (disk files kept)`,
          2600
        )
        await loadAll()
        return true
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3200)
        return false
      } finally {
        setVersionBusyKey(null)
      }
    },
    [isZh, loadAll, onToast]
  )

  const handleDownloadPacks = useCallback(
    async (req: TelaDownloadPacksRequest, busyKey: string) => {
      const telaApi = window.directCut?.tela
      if (!telaApi?.downloadPacks) return
      setPackBusyKey(busyKey)
      try {
        const res = await telaApi.downloadPacks(req)
        if (res.needsUserConfirmation && res.authorization) {
          openLicenseConfirm({
            kind: 'download_packs',
            authorization: res.authorization,
            downloadReq: req
          })
          return
        }
        if (!res.ok) {
          onToast?.(res.error || (isZh ? '加入模型下载队列失败' : 'Failed to enqueue download'), 3600)
          return
        }
        const enq = res.enqueuedTasks.length
        const skipped = res.skippedInstalledKeys.length
        onToast?.(
          enq > 0
            ? isZh
              ? `已加入 ${enq} 个模型文件至后台下载队列（跳过已安装 ${skipped} 个）`
              : `Queued ${enq} model file(s) in background (${skipped} already installed)`
            : isZh
              ? `所有需要的文件均已就绪（跳过 ${skipped} 个）`
              : `All required files are already installed (${skipped} skipped)`,
          3000
        )
        await loadAll()
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3600)
      } finally {
        setPackBusyKey(null)
      }
    },
    [isZh, loadAll, onToast, openLicenseConfirm]
  )

  const handleConfirmPendingLicenses = useCallback(async () => {
    if (!pendingConfirm || confirmSubmitting) return
    const telaApi = window.directCut?.tela
    if (!telaApi?.acceptLicense) return

    const pendingList = pendingConfirm.authorization.pendingLicenses ?? []
    const allChecked = pendingList.every((lic) => Boolean(confirmChecks[lic.id]))
    if (!allChecked) {
      onToast?.(
        isZh ? '请先勾选全部待确认的上游许可证' : 'Please check all pending upstream licenses first',
        2600
      )
      return
    }

    setConfirmSubmitting(true)
    try {
      for (const lic of pendingList) {
        const acc = await telaApi.acceptLicense(lic.id, { repo: lic.repo, url: lic.url })
        if (!acc.ok) {
          throw new Error(acc.error || `acceptLicense(${lic.id}) failed`)
        }
      }
      const nextAction = pendingConfirm
      setPendingConfirm(null)
      setConfirmChecks({})

      if (nextAction.kind === 'install_version' && nextAction.installReq) {
        await handleInstallVersion(nextAction.installReq)
      } else if (nextAction.kind === 'download_packs' && nextAction.downloadReq) {
        await handleDownloadPacks(nextAction.downloadReq, 'confirm-retry')
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err), 3600)
    } finally {
      setConfirmSubmitting(false)
    }
  }, [confirmChecks, confirmSubmitting, handleDownloadPacks, handleInstallVersion, isZh, onToast, pendingConfirm])

  const activeQueueCount = useMemo(() => {
    if (!queueState) return 0
    return (queueState.activeCount || 0) + (queueState.queuedCount || 0)
  }, [queueState])

  if (bridgeMissing) {
    return (
      <div data-testid="tela-engine-settings" className="settings-section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <StudioIcon name="alert" size={15} style={{ color: 'var(--amber)' }} />
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>
            {isZh ? 'Tela 引擎管理仅在 DirectCut 桌面端可用' : 'Tela Engine Manager Requires DirectCut Desktop'}
          </span>
        </div>
        <div className="settings-hint">
          {isZh
            ? '当前运行环境未检测到 window.directCut.tela 桌面桥接。请在 Electron 桌面应用中管理 Tela 版本、本地模型库与下载队列。'
            : 'window.directCut.tela bridge was not detected. Run inside the DirectCut desktop app to manage Tela releases, model packs, and download queue.'}
        </div>
      </div>
    )
  }

  const subTabs: Array<{ id: TelaSettingsSubTab; label: string; icon: StudioIconName; badge?: number }> = [
    { id: 'versions', label: isZh ? '引擎配置' : 'Engine Configuration', icon: 'rocket' },
    { id: 'models', label: isZh ? '模型与权重' : 'Models & Weights', icon: 'package' },
    {
      id: 'storage',
      label: isZh ? '下载与存储' : 'Downloads & Storage',
      icon: 'folderStack',
      badge: activeQueueCount > 0 ? activeQueueCount : undefined
    },
    {
      id: 'providers',
      label: isZh ? '算力网关' : 'AI Providers',
      icon: 'bolt'
    }
  ]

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
        if (next) applyStatusSnapshot(next)
      } catch (err) {
        onToast?.(err instanceof Error ? err.message : String(err), 3000)
      }
    },
    [applyStatusSnapshot, onToast]
  )

  return (
    <div
      data-testid="tela-engine-settings"
      style={{ display: 'flex', flexDirection: 'column', gap: 10, color: 'var(--text)' }}
    >
      {/* 顶部子页签切换栏 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          padding: '6px 8px',
          borderRadius: 9,
          background: 'var(--panel)',
          border: '1px solid var(--hairline)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {subTabs.map((tab) => {
            const active = subTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`tela-subtab-${tab.id}`}
                className={`pill-btn ${active ? 'active' : ''}`}
                onClick={() => setSubTab(tab.id)}
              >
                <StudioIcon name={tab.icon} size={12} />
                <span>{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className="mono"
                    style={{
                      fontSize: 10,
                      padding: '0 5px',
                      borderRadius: 999,
                      background: 'var(--accent)',
                      color: 'var(--on-text, #ffffff)'
                    }}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-faint)' }}>
          {loading
            ? isZh
              ? '同步中...'
              : 'Syncing...'
            : status
              ? `Catalog ${status.catalogVersion}`
              : ''}
        </div>
      </div>

      {subTab === 'versions' && (
        <TelaVersionsSubTab
          isZh={isZh}
          status={status}
          versions={versions}
          loading={loading}
          refreshingRemote={refreshingRemote}
          versionBusyKey={versionBusyKey}
          licenseConfirmNode={
            <TelaInlineLicenseConfirm
              isZh={isZh}
              targetKind="install_version"
              pendingConfirm={pendingConfirm}
              confirmChecks={confirmChecks}
              confirmSubmitting={confirmSubmitting}
              onToggleCheck={handleToggleLicenseCheck}
              onCheckAll={handleCheckAllLicenses}
              onCancel={handleCancelLicenseConfirm}
              onAccept={() => void handleConfirmPendingLicenses()}
            />
          }
          onRefreshLocal={() => void loadAll()}
          onRefreshCatalog={() => void handleRefreshCatalog()}
          onAdoptExe={() => void handleAdoptExe()}
          onInstallVersion={(req) => void handleInstallVersion(req)}
          onActivateVersion={(id) => void handleActivateVersion(id)}
          onUninstallVersion={handleUninstallVersion}
        />
      )}

      {subTab === 'versions' && (
        <TelaSettingsDisclosure
          isZh={isZh}
          testId="tela-audio-engines"
          title={isZh ? '音频与音乐引擎' : 'Audio & Music Engines'}
          meta="VoxCPM2 · IndexTTS · YuE2"
        >
          <TelaMusicCard isZh={isZh} onToast={onToast} />
          <TelaVoiceCard isZh={isZh} onToast={onToast} />
        </TelaSettingsDisclosure>
      )}

      {subTab === 'models' && (
        <>
          <TelaSettingsDisclosure
            isZh={isZh}
            testId="tela-local-models-link"
            title={isZh ? '本地 ONNX 模型（语音 / 视觉）' : 'Local ONNX Models (Voice / Vision)'}
            meta={isZh ? '与 Tela 模型包分开管理，集中入口' : 'Separate from Tela packs, one entry point'}
          >
            <div className="settings-hint">
              {isZh
                ? '管理语音识别、语音合成、抠像、超分和 DirectML 本地模型。这里不再与 Tela 模型包重复展示，统一进入本地模型页操作。'
                : 'Manage local speech, synthesis, matting, upscaling and DirectML models without duplicating Tela pack controls.'}
            </div>
            <button type="button" className="pill-btn active" data-testid="tela-open-local-models" onClick={onOpenLocalModels}>
              <StudioIcon name="package" size={12} />
              <span>{isZh ? '管理本地模型' : 'Manage Local Models'}</span>
            </button>
          </TelaSettingsDisclosure>
          <TelaModelsSubTab
          isZh={isZh}
          status={status}
          catalog={catalog}
          queueState={queueState}
          initialPackId={initialPackId}
          packBusyKey={packBusyKey}
          licenseConfirmNode={
            <TelaInlineLicenseConfirm
              isZh={isZh}
              targetKind="download_packs"
              pendingConfirm={pendingConfirm}
              confirmChecks={confirmChecks}
              confirmSubmitting={confirmSubmitting}
              onToggleCheck={handleToggleLicenseCheck}
              onCheckAll={handleCheckAllLicenses}
              onCancel={handleCancelLicenseConfirm}
              onAccept={() => void handleConfirmPendingLicenses()}
            />
          }
          onDownloadPacks={(req, busyKey) => void handleDownloadPacks(req, busyKey)}
          onQueueAction={(action, taskId) => void handleQueueAction(action, taskId)}
          onJumpToStorageQueue={() => setSubTab('storage')}
          onReload={reloadPlain}
          onToast={onToast}
        />
        </>
      )}

      {subTab === 'storage' && (
        <TelaStorageSubTab
            isZh={isZh}
            status={status}
            catalog={catalog}
            queueState={queueState}
            onApplyStatusSnapshot={applyStatusSnapshot}
            onReload={reloadPlain}
            onToast={onToast}
          />
      )}

      {subTab === 'providers' && (
        <TelaProvidersSubTab isZh={isZh} onToast={onToast} />
      )}
    </div>
  )
}
