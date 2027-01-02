// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useRef, useState } from 'react'
import type { EngineStatus, ExportQueueJob, McpServerStatus } from '../../../preload/index.d'
import type { GpuLockSnapshot } from '../../../shared/agentCrewTypes'
import type { DownloadQueueState, EngineStatusSnapshot } from '../../../shared/telaEngineTypes'
import { StudioIcon } from '../components/Icons'
import { formatShortGpuName, type ResolvedTheme, type ThemeMode } from '../components/TopTitleBar'
import { getTranslations, LANGUAGE_OPTIONS, type AppLanguage } from '../i18n'
import { MCP_SSOT_TOOL_COUNT } from '../../../shared/mcpGeneratedCatalog'
import { formatGpuMemoryGiB, type GpuLiveMetrics } from '../../../shared/gpuLiveTelemetry'
import type { RenderJob, TelaHardwareStatus } from '../studio/studioTypes'
import { useShowPerfInfo } from '../utils/uiPrefs'
import { TaskCenter } from './TaskCenter'
import {
  buildTaskCenterSummary,
  type TaskCenterItem,
  type TaskCenterSettingsTarget
} from './taskCenterModel'

export interface StatusBarProps {
  language: AppLanguage
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  editOnlyMode: boolean
  engineStatus: EngineStatus | null
  mcpStatus: McpServerStatus | null
  hwStatus: TelaHardwareStatus | null
  telaStatus: EngineStatusSnapshot | null
  telaQueue: DownloadQueueState | null
  renderJobs: RenderJob[]
  exportJobs: ExportQueueJob[]
  gpuLock?: GpuLockSnapshot | null
  byoaReadyCount: number
  byoaDrawerOpen: boolean
  crewInboxCount?: number
  crewInboxOpen?: boolean
  notifBadgeCount: number
  notificationPanelOpen: boolean
  onOpenTelaSettings: () => void
  onOpenMcpModal: () => void
  onToggleByoaDrawer: () => void
  onToggleCrewInbox?: () => void
  onChangeLanguage: (lang: AppLanguage) => void
  onChangeTheme: (theme: ThemeMode) => void
  onToggleNotifications: () => void
  onCancelRenderJob: (jobId: string) => void
  onCancelExportJob: (jobId: string) => void
  onShowExportInFolder: (filePath: string) => void
  onClearFinishedExports: () => void
  onClearFinishedDownloads?: () => void
  onPauseDownload: (id: string) => void
  onResumeDownload: (id: string) => void
  onCancelDownload: (id: string) => void
  onPauseAllDownloads?: () => void
  onResumeAllDownloads?: () => void
  onLocateTask?: (item: TaskCenterItem) => void
  onOpenTaskSettings?: (item: TaskCenterItem, target: TaskCenterSettingsTarget) => void
}

const THEME_DOTS: Record<ThemeMode, string> = {
  jianying: '#00cae0',
  dark: '#15161b',
  grey: '#3a3a3a',
  amber: '#f5a623',
  light: '#f4f4f2',
  system: 'linear-gradient(135deg, #15161b 50%, #f4f4f2 50%)'
}

export const StatusBar: React.FC<StatusBarProps> = ({
  language,
  theme,
  resolvedTheme,
  editOnlyMode,
  engineStatus,
  mcpStatus,
  hwStatus,
  telaStatus,
  telaQueue,
  renderJobs,
  exportJobs,
  gpuLock,
  byoaReadyCount,
  byoaDrawerOpen,
  crewInboxCount = 0,
  crewInboxOpen = false,
  notifBadgeCount,
  notificationPanelOpen,
  onOpenTelaSettings,
  onOpenMcpModal,
  onToggleByoaDrawer,
  onToggleCrewInbox,
  onChangeLanguage,
  onChangeTheme,
  onToggleNotifications,
  onCancelRenderJob,
  onCancelExportJob,
  onShowExportInFolder,
  onClearFinishedExports,
  onClearFinishedDownloads,
  onPauseDownload,
  onResumeDownload,
  onCancelDownload,
  onPauseAllDownloads,
  onResumeAllDownloads,
  onLocateTask,
  onOpenTaskSettings
}) => {
  const tr = getTranslations(language)
  const zh = language === 'zh-CN'

  const [taskCenterOpen, setTaskCenterOpen] = useState(false)
  const [liveGpu, setLiveGpu] = useState<GpuLiveMetrics | null>(null)
  const [langMenuOpen, setLangMenuOpen] = useState(false)
  const [themeMenuOpen, setThemeMenuOpen] = useState(false)

  const langRef = useRef<HTMLDivElement>(null)
  const themeRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!langMenuOpen && !themeMenuOpen) return
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node | null
      if (langMenuOpen && langRef.current && !langRef.current.contains(target)) {
        setLangMenuOpen(false)
      }
      if (themeMenuOpen && themeRef.current && !themeRef.current.contains(target)) {
        setThemeMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [langMenuOpen, themeMenuOpen])

  const downloadTasks = telaQueue?.tasks ?? []
  const taskSummary = buildTaskCenterSummary({ language, renderJobs, exportJobs, downloadTasks })
  const totalActiveTasks = taskSummary.activeCount
  const attentionTaskCount = taskSummary.attentionCount
  const activeDownloadCount = downloadTasks.filter(
    (t) => t.state === 'downloading' || t.state === 'queued' || t.state === 'verifying' || t.state === 'extracting'
  ).length

  // Aggregate progress percentage for active tasks
  const activeProgressPct = (() => {
    const runningExport = exportJobs.find((j) => j.status === 'running')
    if (runningExport) return Math.round((runningExport.progress ?? 0) * 100)
    if (activeDownloadCount > 0 && telaQueue && telaQueue.totalBytes > 0) {
      return Math.round((telaQueue.downloadedBytes / telaQueue.totalBytes) * 100)
    }
    return null
  })()

  const activeGpuWork =
    renderJobs.some((job) => job.status === 'running') ||
    exportJobs.some((job) => job.status === 'running') ||
    Boolean(gpuLock?.active.length)

  useEffect(() => {
    let cancelled = false
    const refresh = async () => {
      try {
        const metrics = await window.directCut?.getGpuTelemetry?.()
        if (!cancelled && metrics) setLiveGpu(metrics)
      } catch {
        // Keep the last known metrics or the hardware-status fallback.
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), activeGpuWork ? 1000 : 5000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [activeGpuWork])

  // GPU label
  const gpuShort = engineStatus?.addonLoaded
    ? formatShortGpuName(engineStatus.deviceName)
    : hwStatus?.gpu?.name
      ? formatShortGpuName(hwStatus.gpu.name)
      : 'GPU'
  const totalVramMiB = liveGpu?.available
    ? liveGpu.totalMiB ?? 0
    : hwStatus?.gpu?.totalVramMiB ?? 0
  const usedVramMiB = liveGpu?.available
    ? liveGpu.usedMiB ?? 0
    : hwStatus?.gpu
      ? Math.max(0, hwStatus.gpu.totalVramMiB - hwStatus.gpu.freeVramMiB)
      : 0
  const vramUsedPct = totalVramMiB > 0 ? Math.round((usedVramMiB / totalVramMiB) * 100) : null
  const gpuUtilizationPct = liveGpu?.available ? liveGpu.utilizationPct : null
  const gpuUtilizationText = gpuUtilizationPct !== null || vramUsedPct !== null
    ? ` ${gpuUtilizationPct ?? vramUsedPct}%`
    : ''
  const vramText = totalVramMiB > 0
    ? ` · ${formatGpuMemoryGiB(usedVramMiB)}/${formatGpuMemoryGiB(totalVramMiB)}G`
    : ''
  const gpuMetricsTitle = totalVramMiB > 0
    ? `GPU ${gpuUtilizationPct ?? vramUsedPct}% · VRAM ${vramUsedPct}% (${formatGpuMemoryGiB(usedVramMiB)}/${formatGpuMemoryGiB(totalVramMiB)} GiB)`
    : ''

  // Tela status pill (zero eager probing on cold start!)
  const telaIndicator = (() => {
    if (editOnlyMode) {
      return {
        tone: 'idle' as const,
        label: zh ? '仅剪辑模式' : 'Edit Only',
        title: zh ? '当前已隐藏 AI 制片阶段（不加载 Tela），点击配置 AI 引擎' : 'Edit-only mode (Tela unloaded). Click to open AI Engine settings.'
      }
    }
    if (activeDownloadCount > 0) {
      const pct =
        telaQueue && telaQueue.totalBytes > 0
          ? Math.round((telaQueue.downloadedBytes / telaQueue.totalBytes) * 100)
          : 0
      return {
        tone: 'downloading' as const,
        label: zh ? `Tela 下载 ${pct}%` : `Tela DL ${pct}%`,
        title: zh ? '正在后台下载 Tela 或模型权重，点击查看详情' : 'Downloading Tela or models in background'
      }
    }
    if (!telaStatus && !hwStatus) {
      return {
        tone: 'idle' as const,
        label: zh ? 'Tela 按需' : 'Tela Idle',
        title: zh ? '冷启动按需懒加载：点击打开设置 › AI 引擎配置或检测 Tela' : 'Lazy on-demand engine: click to open Settings › AI Engine'
      }
    }
    const warmWorkers = (hwStatus?.workers || []).filter((w) => w.running).length
    if (telaStatus?.configured) {
      const ver = telaStatus.activeVersion?.version || hwStatus?.telaVersion || ''
      if (!telaStatus.meetsMinVersion || telaStatus.updateAvailable) {
        return {
          tone: 'warn' as const,
          label: telaStatus.updateAvailable
            ? `Tela v${ver} ↑`
            : zh ? `Tela v${ver} 需升级` : `Tela v${ver} Old`,
          title: telaStatus.updateAvailable
            ? zh ? `有可用新版本 v${telaStatus.latestVersion}` : `Update available: v${telaStatus.latestVersion}`
            : zh ? `最低要求 Tela v${telaStatus.minTelaVersion}` : `Requires Tela >= v${telaStatus.minTelaVersion}`
        }
      }
      return {
        tone: 'ready' as const,
        label: warmWorkers > 0
          ? zh ? `Tela v${ver} · ${warmWorkers}热机` : `Tela v${ver} · ${warmWorkers} warm`
          : `Tela v${ver || 'OK'}`,
        title: telaStatus.telaExeResolved || 'Tela ready'
      }
    }
    return {
      tone: 'idle' as const,
      label: zh ? 'Tela 未安装' : 'Tela Setup',
      title: zh ? '未安装 Tela，剪辑与交付完全可用；点击前往 设置 › AI 引擎 安装或接管' : 'Tela not installed. Click to install or adopt in Settings › AI Engine.'
    }
  })()

  const curLangOpt = LANGUAGE_OPTIONS.find((o) => o.code === language) ?? LANGUAGE_OPTIONS[0]
  const themeChoices: Array<{ id: ThemeMode; label: string }> = [
    { id: 'dark', label: tr.themeDark },
    { id: 'grey', label: tr.themeGrey },
    { id: 'amber', label: tr.themeAmber },
    { id: 'light', label: tr.themeLight },
    { id: 'jianying', label: zh ? '剪映暗黑青' : 'JianYing Cyan' },
    { id: 'system', label: tr.themeSystem }
  ]
  const curThemeLabel =
    themeChoices.find((t) => t.id === theme)?.label ??
    (resolvedTheme === 'jianying'
      ? zh
        ? '剪映暗黑青'
        : 'JianYing Cyan'
      : resolvedTheme === 'light'
        ? tr.themeLight
        : tr.themeDark)

  const mcpPort = mcpStatus?.port || 47920
  const mcpCount = mcpStatus?.toolCount ?? MCP_SSOT_TOOL_COUNT
  const showPerfInfo = useShowPerfInfo()

  return (
    <footer className="dc-statusbar" data-testid="shell-statusbar">
      {/* Left: GPU · Tela · Unified Task Center */}
      <div className="dc-statusbar-left">
        <div
          className="dc-sb-chip dc-sb-static mono"
          data-testid="statusbar-gpu"
          title={`${engineStatus?.addonLoaded
            ? `${engineStatus.deviceName} [${engineStatus.backendName}]${engineStatus.audioAvailable ? ' · WASAPI' : ''}`
            : 'wgpu-native WGSL + FFmpeg 9.1'}${gpuMetricsTitle ? ` · ${gpuMetricsTitle}` : ''}`}
        >
          <span className={`dc-sb-dot ${engineStatus?.addonLoaded && engineStatus?.gpuAvailable ? 'ok' : 'warn'}`} />
          <span>{gpuShort}</span>
          <span data-testid="statusbar-gpu-utilization">{gpuUtilizationText}</span>
          <span data-testid="statusbar-gpu-vram">{vramText}</span>
        </div>

        {!editOnlyMode && (
          <button
            type="button"
            className="dc-sb-chip mono"
            data-testid="statusbar-tela"
            onClick={onOpenTelaSettings}
            title={telaIndicator.title}
          >
            {telaIndicator.tone === 'downloading' ? (
              <span className="dc-mini-spinner" />
            ) : (
              <span
                className={`dc-sb-dot ${
                  telaIndicator.tone === 'ready'
                    ? 'ok'
                    : telaIndicator.tone === 'warn'
                      ? 'warn'
                      : 'idle'
                }`}
              />
            )}
            <span>{telaIndicator.label}</span>
          </button>
        )}

        <div className="dc-sb-anchor">
          <button
            type="button"
            data-testid="statusbar-task-center"
            className={`dc-sb-chip ${taskCenterOpen || totalActiveTasks > 0 ? 'active' : ''} ${attentionTaskCount > 0 ? 'has-attention' : ''}`}
            aria-expanded={taskCenterOpen}
            aria-controls="task-center-popover"
            aria-haspopup="true"
            onClick={() => setTaskCenterOpen((v) => !v)}
            title={
              zh
                ? `任务中心：运行中 ${totalActiveTasks}，待处理 ${attentionTaskCount}${activeProgressPct !== null ? `，当前进度 ${activeProgressPct}%` : ''}`
                : `Task Center: ${totalActiveTasks} running, ${attentionTaskCount} need attention${activeProgressPct !== null ? `, current progress ${activeProgressPct}%` : ''}`
            }
          >
            {totalActiveTasks > 0 ? (
              <span className="dc-mini-spinner" />
            ) : attentionTaskCount > 0 ? (
              <StudioIcon name="alert" size={11} />
            ) : (
              <StudioIcon name="layers" size={11} />
            )}
            <span>
              {totalActiveTasks > 0
                ? zh
                  ? `运行中 ${totalActiveTasks}${attentionTaskCount > 0 ? ` · 待处理 ${attentionTaskCount}` : ''}`
                  : `Running ${totalActiveTasks}${attentionTaskCount > 0 ? ` · Attention ${attentionTaskCount}` : ''}`
                : attentionTaskCount > 0
                  ? zh
                    ? `待处理 ${attentionTaskCount}`
                    : `Attention ${attentionTaskCount}`
                  : zh
                    ? '任务中心'
                    : 'Tasks'}
            </span>
            {attentionTaskCount > 0 && (
              <span className="dc-sb-err-badge mono" data-testid="statusbar-task-attention-badge">
                {attentionTaskCount > 99 ? '99+' : attentionTaskCount}
              </span>
            )}
          </button>

          <TaskCenter
            language={language}
            open={taskCenterOpen}
            renderJobs={renderJobs}
            exportJobs={exportJobs}
            downloadTasks={downloadTasks}
            onClose={() => setTaskCenterOpen(false)}
            onCancelRenderJob={onCancelRenderJob}
            onCancelExportJob={onCancelExportJob}
            onShowExportInFolder={onShowExportInFolder}
            onClearFinishedExports={onClearFinishedExports}
            onClearFinishedDownloads={onClearFinishedDownloads}
            onPauseDownload={onPauseDownload}
            onResumeDownload={onResumeDownload}
            onCancelDownload={onCancelDownload}
            onPauseAllDownloads={onPauseAllDownloads}
            onResumeAllDownloads={onResumeAllDownloads}
            onLocateTask={onLocateTask}
            onOpenTaskSettings={onOpenTaskSettings}
          />
        </div>

        {gpuLock && (gpuLock.active.length > 0 || gpuLock.queued.length > 0) && (
          <div
            className="dc-sb-chip mono active"
            data-testid="statusbar-gpu-lock"
            title={
              zh
                ? `单卡 GPU 串行锁：${gpuLock.active[0]?.holder || 'Idle'} (${gpuLock.active[0]?.tool || ''})，排队 ${gpuLock.queued.length}`
                : `GPU Mutex: ${gpuLock.active[0]?.holder || 'Idle'} (${gpuLock.active[0]?.tool || ''}), queued ${gpuLock.queued.length}`
            }
          >
            <span className="dc-mini-spinner" />
            <span>
              {zh
                ? `GPU 锁${gpuLock.queued.length > 0 ? ` · 排队 ${gpuLock.queued.length}` : ''}`
                : `GPU${gpuLock.queued.length > 0 ? ` · Q${gpuLock.queued.length}` : ''}`}
            </span>
          </div>
        )}
      </div>

      {/* Right: MCP · BYOA · Language (6 langs + A1) · Theme (4 themes) · Notifications */}
      <div className="dc-statusbar-right">
        <button
          type="button"
          data-testid="top-bar-mcp"
          className="dc-sb-chip mono"
          onClick={onOpenMcpModal}
          title={`MCP Streamable HTTP :${mcpPort} · ${mcpCount} tools`}
        >
          <span className={`dc-sb-dot ${mcpStatus?.running ? 'ok' : 'warn'}`} />
          <span>{showPerfInfo ? `MCP :${mcpPort} · ${mcpCount}` : `MCP · ${mcpCount}`}</span>
        </button>

        {!editOnlyMode && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <button
              type="button"
              data-testid="statusbar-byoa"
              className={`dc-sb-chip ${byoaDrawerOpen ? 'active' : ''}`}
              onClick={onToggleByoaDrawer}
              title={zh ? '打开 BYOA 编程 Agent 导演抽屉' : 'Toggle BYOA Coding Agent Director Drawer'}
            >
              <StudioIcon name="bot" size={12} />
              <span>BYOA{byoaReadyCount > 0 ? ` (${byoaReadyCount})` : ''}</span>
            </button>
            {onToggleCrewInbox && (crewInboxCount > 0 || crewInboxOpen) && (
              <button
                type="button"
                data-testid="statusbar-crew-inbox-btn"
                className={`dc-sb-chip mono ${crewInboxOpen ? 'active' : ''}`}
                onClick={onToggleCrewInbox}
                title={zh ? '打开剧组待办收件箱（Needs You / 批注 / 记忆提议）' : 'Open Crew Inbox (Needs You / Notes / Memory)'}
                style={{ padding: '0 6px', gap: 4 }}
              >
                <span className="dc-sb-err-badge mono" data-testid="statusbar-crew-inbox-badge">
                  {crewInboxCount > 99 ? '99+' : crewInboxCount}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Language selector (6 languages with Decision A1 badge for ja/fr/de/ko) */}
        <div ref={langRef} className="dc-sb-anchor">
          <button
            type="button"
            data-testid="statusbar-language"
            className={`dc-sb-chip ${langMenuOpen ? 'active' : ''}`}
            onClick={() => {
              setThemeMenuOpen(false)
              setLangMenuOpen((v) => !v)
            }}
            title={zh ? '切换界面语言（6 语种）' : 'Switch interface language (6 languages)'}
          >
            <StudioIcon name="globe" size={11} />
            <span>{curLangOpt.shortBadge}</span>
          </button>

          {langMenuOpen && (
            <div className="dc-popover dc-sb-menu" role="menu" data-testid="statusbar-language-menu">
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = opt.code === language
                const a1Hint = opt.studioFallbackEnglish
                  ? opt.studioFallbackNotice?.[zh ? 'zh-CN' : 'en'] || (zh ? '部分界面为英文' : 'Partial EN')
                  : null
                return (
                  <button
                    key={opt.code}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`dc-menu-item ${active ? 'active' : ''}`}
                    onClick={() => {
                      onChangeLanguage(opt.code)
                      setLangMenuOpen(false)
                    }}
                  >
                    <span className="dc-menu-item-main">
                      <span>{opt.nativeLabel}</span>
                      {a1Hint && <span className="dc-a1-badge">{a1Hint}</span>}
                    </span>
                    <span className="mono dc-menu-badge">{opt.shortBadge}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Theme selector (4 DirectCut themes + System) */}
        <div ref={themeRef} className="dc-sb-anchor">
          <button
            type="button"
            data-testid="statusbar-theme"
            className={`dc-sb-chip ${themeMenuOpen ? 'active' : ''}`}
            onClick={() => {
              setLangMenuOpen(false)
              setThemeMenuOpen((v) => !v)
            }}
            title={zh ? '切换界面主题（暗黑 / 深灰 / 琥珀 / 亮色）' : 'Switch Theme'}
          >
            <StudioIcon name={resolvedTheme === 'light' ? 'sun' : 'moon'} size={11} />
            <span>{curThemeLabel}</span>
          </button>

          {themeMenuOpen && (
            <div className="dc-popover dc-sb-menu dc-sb-menu-sm" role="menu" data-testid="statusbar-theme-menu">
              {themeChoices.map((item) => {
                const active = item.id === theme
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={`dc-menu-item ${active ? 'active' : ''}`}
                    onClick={() => {
                      onChangeTheme(item.id)
                      setThemeMenuOpen(false)
                    }}
                  >
                    <span className="dc-menu-item-main">
                      <span
                        className="dc-theme-dot"
                        style={{ background: THEME_DOTS[item.id] }}
                        aria-hidden="true"
                      />
                      <span>{item.label}</span>
                    </span>
                    {active && <span className="mono dc-menu-badge">✓</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Notification Bell (badge counts errors & warnings ONLY) */}
        <button
          type="button"
          data-testid="statusbar-notifications"
          className={`dc-sb-chip ${notificationPanelOpen ? 'active' : ''}`}
          onClick={onToggleNotifications}
          title={zh ? '通知中心（角标仅计错误与警告）' : 'Notifications (badge counts errors & warnings only)'}
          aria-label={zh ? '通知中心' : 'Notifications'}
        >
          <StudioIcon name="bell" size={12} />
          {notifBadgeCount > 0 && (
            <span className="dc-sb-err-badge mono" data-testid="statusbar-notif-badge">
              {notifBadgeCount > 99 ? '99+' : notifBadgeCount}
            </span>
          )}
        </button>
      </div>
    </footer>
  )
}
