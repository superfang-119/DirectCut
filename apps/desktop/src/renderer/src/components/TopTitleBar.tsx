// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import type { EngineStatus, ExportQueueJob, McpServerStatus } from '../../../preload/index.d'
import type { MagicStageState } from '../types/magicAnim'
import type { MagicHistoryEntry } from '../types/project'
import { ExportProgressPill } from './ExportProgressPill'
import { FolderOpenIcon, SparkIcon } from './Icons'
import { MagicAuditLogPopover } from './MagicAuditLogPopover'

export type ThemeMode = 'jianying' | 'dark' | 'grey' | 'amber' | 'light' | 'system'
export type ResolvedTheme = 'jianying' | 'dark' | 'grey' | 'amber' | 'light'

export interface ProjectTabMeta {
  id: string
  title: string
  filePath: string
  dirty: boolean
  lastSavedAt: number | null
  sourceFilePath?: string
}

function formatClock(ts: number): string {
  const d = new Date(ts)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, '0')).join(':')
}

export function formatShortGpuName(deviceName?: string): string {
  const raw = (deviceName || '').trim()
  if (!raw) return 'GPU'
  const cleaned = raw
    .replace(/\bNVIDIA\b/gi, '')
    .replace(/\bGeForce\b/gi, '')
    .replace(/\bAMD\b/gi, '')
    .replace(/\bRadeon\b/gi, '')
    .replace(/\bIntel\b/gi, '')
    .replace(/\b(Workstation|Laptop|Max-Q|Founders)\s+Edition\b/gi, '')
    .replace(/\bWorkstation\b/gi, '')
    .replace(/\bSeries\b/gi, '')
    .replace(/\s+(Blackwell|Ada|Lovelace|Ampere|Turing|Pascal)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  const base = cleaned || raw
  return base.length > 16 ? `${base.slice(0, 15)}…` : base
}

interface TopTitleBarProps {
  isWindowsPlatform: boolean
  language: AppLanguage
  theme: ThemeMode
  resolvedTheme: ResolvedTheme
  tabs: ProjectTabMeta[]
  activeTabId: string
  projectPath: string
  activeDirty: boolean
  lastSavedAt: number | null
  engineStatus: EngineStatus | null
  mcpStatus: McpServerStatus | null
  showHealthModal: boolean
  showMagicBar: boolean
  showSettings: boolean
  showTranscriptPanel?: boolean
  showVersionsModal?: boolean
  showGalleryModal?: boolean
  showMulticamModal?: boolean
  magicHistory?: MagicHistoryEntry[]
  autoEditBusy: boolean
  magicStage: MagicStageState
  magicWorker: string
  magicColor: string
  magicActivity: string
  magicBtnHover: boolean
  onMagicBtnHoverChange: (hovered: boolean) => void
  onSwitchTab: (id: string) => void
  onCloseTab: (id: string) => void
  onCloseOtherTabs?: (keepId: string) => void
  onCreateNewTab: () => void
  onOpenRoom: () => void
  onSaveRoom: () => void
  onCycleTheme: () => void
  onOpenMcpModal: () => void
  onOpenHealthModal: () => void
  onOpenTranscriptPanel?: () => void
  onOpenVersionsModal?: () => void
  onOpenGalleryModal?: () => void
  onOpenMulticamModal?: () => void
  onRollbackMagicSession?: (entry: MagicHistoryEntry) => void
  onToggleMagicBar: () => void
  onAbortMagic: () => void
  onAutoEdit: () => void
  onToggleSettings: () => void
  onOpenShortcuts: () => void
  onOpenExport: () => void
  exportJobs: ExportQueueJob[]
  onCancelExportJob: (jobId: string) => void
  onShowExportInFolder: (filePath: string) => void
  onClearFinishedExports: () => void
  hideMagic?: boolean
  autoSaveEnabled?: boolean
  proxyEnabled?: boolean
  onToggleProxy?: () => void
  onOneClickAutoCaptions?: () => void
}

export const TopTitleBar: React.FC<TopTitleBarProps> = React.memo(({
  isWindowsPlatform,
  language,
  theme,
  resolvedTheme,
  tabs,
  activeTabId,
  projectPath,
  activeDirty,
  lastSavedAt,
  engineStatus,
  mcpStatus,
  showHealthModal,
  showMagicBar,
  showSettings,
  showTranscriptPanel = false,
  showVersionsModal = false,
  showGalleryModal = false,
  showMulticamModal = false,
  magicHistory = [],
  autoEditBusy,
  magicStage,
  magicWorker,
  magicColor,
  magicActivity,
  magicBtnHover,
  onMagicBtnHoverChange,
  onSwitchTab,
  onCloseTab,
  onCloseOtherTabs,
  onCreateNewTab,
  onOpenRoom,
  onSaveRoom,
  onCycleTheme,
  onOpenMcpModal,
  onOpenHealthModal,
  onOpenTranscriptPanel,
  onOpenVersionsModal,
  onOpenGalleryModal,
  onOpenMulticamModal,
  onRollbackMagicSession,
  onToggleMagicBar,
  onAbortMagic,
  onAutoEdit,
  onToggleSettings,
  onOpenShortcuts,
  onOpenExport,
  exportJobs,
  onCancelExportJob,
  onShowExportInFolder,
  onClearFinishedExports,
  hideMagic = false,
  autoSaveEnabled = true,
  proxyEnabled = false,
  onToggleProxy,
  onOneClickAutoCaptions
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const tabStripRef = useRef<HTMLDivElement>(null)
  const overflowRef = useRef<HTMLDivElement>(null)
  const tabCtxRef = useRef<HTMLDivElement>(null)
  const [maxVisibleTabs, setMaxVisibleTabs] = useState(4)
  const [overflowOpen, setOverflowOpen] = useState(false)
  const [tabCtxMenu, setTabCtxMenu] = useState<{ tabId: string; x: number; y: number } | null>(null)

  useEffect(() => {
    const el = tabStripRef.current
    if (!el) return
    const recompute = (): void => {
      const avail = Math.max(120, el.clientWidth - 210)
      const count = Math.max(1, Math.min(6, Math.floor(avail / 128)))
      setMaxVisibleTabs(count)
    }
    recompute()
    const obs = new ResizeObserver(recompute)
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    if (!overflowOpen && !tabCtxMenu) return
    const onDown = (e: MouseEvent): void => {
      if (overflowRef.current && !overflowRef.current.contains(e.target as Node)) setOverflowOpen(false)
      if (tabCtxRef.current && !tabCtxRef.current.contains(e.target as Node)) setTabCtxMenu(null)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [overflowOpen, tabCtxMenu])

  // Always keep activeTabId visible when overflowing into "N more" dropdown
  const { visibleTabs, hiddenTabs } = useMemo(() => {
    if (tabs.length <= maxVisibleTabs) return { visibleTabs: tabs, hiddenTabs: [] as ProjectTabMeta[] }
    const activeIdx = tabs.findIndex((t) => t.id === activeTabId)
    const vis = tabs.slice(0, maxVisibleTabs)
    if (activeIdx >= maxVisibleTabs) {
      vis[vis.length - 1] = tabs[activeIdx]
    }
    const visIds = new Set(vis.map((t) => t.id))
    return {
      visibleTabs: vis,
      hiddenTabs: tabs.filter((t) => !visIds.has(t.id))
    }
  }, [tabs, maxVisibleTabs, activeTabId])

  const isWorking =
    magicStage === 'looking' ||
    magicStage === 'analyzing' ||
    magicStage === 'thinking' ||
    magicStage === 'editing'

  const stageFallback =
    magicStage === 'looking'
      ? ex.magicStatusLooking
      : magicStage === 'analyzing'
        ? ex.magicStatusAnalyzing
        : magicStage === 'thinking'
          ? ex.magicStatusThinking
          : magicStage === 'editing'
            ? ex.magicStatusEditing
            : ''
  const liveVerb = magicActivity || stageFallback

  const zh = language === 'zh-CN'
  const jianyingThemeLabel = zh ? '剪映暗黑青' : 'JianYing Cyan'
  const resolvedThemeLabel =
    resolvedTheme === 'jianying'
      ? jianyingThemeLabel
      : resolvedTheme === 'light'
        ? tr.themeLight
        : resolvedTheme === 'grey'
          ? tr.themeGrey
          : resolvedTheme === 'amber'
            ? tr.themeAmber
            : tr.themeDark

  return (
    <header
      className={`titlebar ${isWindowsPlatform ? '' : 'titlebar-no-win-overlay'} ${isWorking ? 'magic-working' : ''}`}
      data-swarm-zone="topbar"
    >
      <div ref={tabStripRef} className="tab-strip">
        {visibleTabs.map((tab) => {
          const isActive = tab.id === activeTabId
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              className={`tab-pill ${isActive ? 'active' : ''}`}
              onClick={() => onSwitchTab(tab.id)}
              onContextMenu={(e) => {
                e.preventDefault()
                setTabCtxMenu({ tabId: tab.id, x: e.clientX, y: e.clientY })
              }}
              title={tab.filePath || `${tab.title} (${ex.toastUnsaved})`}
            >
              <FolderOpenIcon size={12} />
              <span className="tab-title">{tab.title}</span>
              {tab.dirty && <span className="tab-dirty-dot" title={ex.toastUnsaved} />}
              <button
                type="button"
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  onCloseTab(tab.id)
                }}
                title={tr.close}
              >
                ×
              </button>
            </div>
          )
        })}

        {hiddenTabs.length > 0 && (
          <div ref={overflowRef} className="tab-overflow-wrap">
            <button
              type="button"
              className={`tab-overflow-btn mono ${overflowOpen ? 'active' : ''}`}
              onClick={() => setOverflowOpen((v) => !v)}
            >
              {hiddenTabs.length} {wb.tabMoreCount} ⌄
            </button>
            {overflowOpen && (
              <div className="tab-overflow-menu">
                {hiddenTabs.map((tab) => (
                  <div
                    key={tab.id}
                    className="tab-overflow-item"
                    onClick={() => {
                      onSwitchTab(tab.id)
                      setOverflowOpen(false)
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setOverflowOpen(false)
                      setTabCtxMenu({ tabId: tab.id, x: e.clientX, y: e.clientY })
                    }}
                  >
                    <span className="tab-overflow-name">{tab.title}</span>
                    {tab.dirty && <span className="tab-dirty-dot" />}
                    <button
                      type="button"
                      className="tab-close"
                      onClick={(e) => {
                        e.stopPropagation()
                        onCloseTab(tab.id)
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          className="tab-add-btn"
          onClick={onCreateNewTab}
          title={`${ex.scNewTab} (Ctrl+N)`}
        >
          +
        </button>
        <button className="tool-btn" onClick={onOpenRoom} title={`${tr.open} .room (Ctrl+O)`}>
          {tr.open}
        </button>
        <button className="tool-btn" onClick={onSaveRoom} title={`${tr.save} .room (Ctrl+S)`}>
          {tr.save}
        </button>
        {projectPath && (
          <span className="autosave-indicator mono" title={projectPath}>
            {activeDirty
              ? autoSaveEnabled
                ? tr.autoSaving
                : ex.toastUnsaved
              : lastSavedAt
                ? `${tr.savedAt} ${formatClock(lastSavedAt)}`
                : tr.synced}
          </span>
        )}
      </div>

      {/* Tab Right-Click Menu (Close Tab / Close Other Tabs) */}
      {tabCtxMenu && (
        <div
          ref={tabCtxRef}
          className="tab-ctx-menu"
          style={{ left: tabCtxMenu.x, top: tabCtxMenu.y }}
        >
          <button
            type="button"
            className="insp-sec-menu-item"
            onClick={() => {
              const id = tabCtxMenu.tabId
              setTabCtxMenu(null)
              onCloseTab(id)
            }}
          >
            {wb.tabCloseOne}
          </button>
          <button
            type="button"
            className="insp-sec-menu-item"
            disabled={tabs.length <= 1}
            onClick={() => {
              const id = tabCtxMenu.tabId
              setTabCtxMenu(null)
              if (onCloseOtherTabs) {
                onCloseOtherTabs(id)
              } else {
                tabs.filter((t) => t.id !== id).forEach((t) => onCloseTab(t.id))
              }
            }}
          >
            {wb.tabCloseOthers}
          </button>
        </div>
      )}

      <div className="titlebar-actions">
        <div
          className="gpu-badge mono"
          title={
            engineStatus?.addonLoaded
              ? `${engineStatus.deviceName} [${engineStatus.backendName}]${engineStatus.audioAvailable ? ' · WASAPI' : ''}`
              : engineStatus?.gpuError || 'wgpu-native WGSL + FFmpeg 9.1 LGPL + WASAPI'
          }
        >
          <span className={`gpu-dot ${engineStatus?.addonLoaded && engineStatus?.gpuAvailable ? '' : 'warn'}`} />
          <span className="gpu-badge-full">
            {engineStatus?.addonLoaded
              ? formatShortGpuName(engineStatus.deviceName)
              : ex.toastLoadingEngine}
          </span>
          <span className="gpu-badge-short">GPU</span>
        </div>

        <button
          className="pill-btn titlebar-theme-btn"
          onClick={onCycleTheme}
          title={`${tr.themeLabel}: ${resolvedThemeLabel} — ${tr.settingsAppearanceHint}`}
        >
          <span aria-hidden="true">◐</span>
          <span className="titlebar-theme-name">
            {theme === 'jianying'
              ? jianyingThemeLabel
              : theme === 'dark'
                ? tr.themeDark
                : theme === 'grey'
                  ? tr.themeGrey
                  : theme === 'amber'
                    ? tr.themeAmber
                    : theme === 'light'
                      ? tr.themeLight
                      : resolvedThemeLabel}
          </span>
        </button>

        <button
          data-testid="top-bar-mcp"
          className="pill-btn mono titlebar-mcp-btn"
          onClick={onOpenMcpModal}
          title={`${ex.mcpTitle} (${mcpStatus?.toolCount ?? 95} tools · :${mcpStatus?.port || 47920})`}
        >
          <span className={`gpu-dot ${mcpStatus?.running ? '' : 'warn'}`} />
          <span>
            MCP {mcpStatus?.toolCount ?? 95}
            {mcpStatus && mcpStatus.clients.length > 0 ? ` (${mcpStatus.clients.length})` : ''}
          </span>
        </button>

        {(onOpenGalleryModal || onOpenMulticamModal || onOpenTranscriptPanel || onOpenVersionsModal) && (
          <div className="titlebar-seg-group">
            {onOpenGalleryModal && (
              <button
                type="button"
                data-testid="top-bar-gallery"
                className={`titlebar-seg-btn ${showGalleryModal ? 'active' : ''}`}
                onClick={onOpenGalleryModal}
                title={language === 'zh-CN' ? '实时可视化特效 / 转场 / 胶片 Look / 布局画廊' : 'Live Visual Gallery (FX · Transitions · Looks · Layouts)'}
              >
                <span>{language === 'zh-CN' ? '画廊' : 'Gallery'}</span>
              </button>
            )}

            {onOpenMulticamModal && (
              <button
                type="button"
                data-testid="top-bar-multicam"
                className={`titlebar-seg-btn ${showMulticamModal ? 'active' : ''}`}
                onClick={onOpenMulticamModal}
                title={language === 'zh-CN' ? '多机位波形同步与实时切机位' : 'Multicam Sync & Angle Switcher'}
              >
                <span>{language === 'zh-CN' ? '多机位' : 'Multicam'}</span>
              </button>
            )}

            {onOpenTranscriptPanel && (
              <button
                type="button"
                data-testid="top-bar-transcript"
                className={`titlebar-seg-btn ${showTranscriptPanel ? 'active' : ''}`}
                onClick={onOpenTranscriptPanel}
                title={language === 'zh-CN' ? '文字剪辑与 timeline.md 声明式脚本' : 'Transcript & timeline.md Script Editor'}
              >
                <span>{language === 'zh-CN' ? '脚本' : 'Script'}</span>
              </button>
            )}

            {onOpenVersionsModal && (
              <button
                type="button"
                data-testid="top-bar-versions"
                className={`titlebar-seg-btn ${showVersionsModal ? 'active' : ''}`}
                onClick={onOpenVersionsModal}
                title={language === 'zh-CN' ? '工程版本快照与自动里程碑' : 'Project Version History & Milestones'}
              >
                <span>{language === 'zh-CN' ? '快照' : 'Versions'}</span>
              </button>
            )}
          </div>
        )}

        <button
          className={`pill-btn titlebar-health-btn ${showHealthModal ? 'active' : ''}`}
          onClick={onOpenHealthModal}
          title={`${tr.health} — ${ex.healthSubtitle}`}
        >
          <span>{language === 'zh-CN' ? '体检' : tr.health}</span>
        </button>

        {!hideMagic && onRollbackMagicSession && magicHistory.length > 0 && (
          <MagicAuditLogPopover
            language={language}
            history={magicHistory}
            onRollbackSession={onRollbackMagicSession}
          />
        )}

        {!hideMagic && (
          <>
            <div className="magic-btn-wrap">
              <span className={`magic-activity-stream ${isWorking && liveVerb ? 'visible' : ''}`} title={liveVerb}>
                {liveVerb}
              </span>
              <button
                data-testid="top-bar-magic"
                data-magic-anchor="magic-button"
                className={`pill-btn magic-live-btn ${showMagicBar ? 'active' : ''} ${isWorking ? 'is-working' : ''} ${isWorking && magicBtnHover ? 'is-stop' : ''}`}
                style={{ '--magic-accent': magicColor } as React.CSSProperties}
                onMouseEnter={() => {
                  if (isWorking) onMagicBtnHoverChange(true)
                }}
                onMouseLeave={() => onMagicBtnHoverChange(false)}
                onClick={() => {
                  if (isWorking) {
                    onAbortMagic()
                  } else {
                    onToggleMagicBar()
                  }
                }}
                title={
                  isWorking
                    ? `${ex.magicStop} ${magicWorker} (Esc)`
                    : `${ex.magicTitle} (Ctrl+K)`
                }
              >
                {isWorking ? (
                  magicBtnHover ? (
                    <>
                      <span className="magic-stop-dot" />
                      <span>{ex.magicStop}</span>
                    </>
                  ) : (
                    <>
                      <span className="magic-spinner" />
                      <span className="magic-worker-label">{magicWorker}</span>
                    </>
                  )
                ) : (
                  <>
                    <SparkIcon />
                    <span>{tr.magicAi}</span>
                    <span className="mono titlebar-kbd-hint" style={{ opacity: 0.65, fontSize: 10 }}>Ctrl+K</span>
                  </>
                )}
              </button>
            </div>

            <button
              className="pill-btn titlebar-autoedit-btn"
              disabled={autoEditBusy}
              onClick={onAutoEdit}
              title={tr.autoEdit}
            >
              <SparkIcon />
              <span className="titlebar-autoedit-label">{autoEditBusy ? tr.cutting : tr.autoEdit}</span>
            </button>
          </>
        )}

        {onOneClickAutoCaptions && (
          <button
            type="button"
            data-testid="top-bar-auto-captions"
            className="pill-btn"
            onClick={onOneClickAutoCaptions}
            title={language === 'zh-CN' ? '一键识别语音并套用样式字幕上轨' : 'One-Click Auto Captions'}
          >
            <span>✨ {language === 'zh-CN' ? '自动字幕' : 'Auto Sub'}</span>
          </button>
        )}

        {onToggleProxy && (
          <button
            type="button"
            data-testid="top-bar-proxy"
            className={`pill-btn ${proxyEnabled ? 'active' : ''}`}
            onClick={onToggleProxy}
            title={language === 'zh-CN' ? '媒体代理 (4K 流畅拖动)' : 'Media Proxy (Smooth 4K Scrubbing)'}
          >
            <span>{language === 'zh-CN' ? '代理' : 'Proxy'}</span>
          </button>
        )}

        <button
          data-testid="top-bar-settings"
          className={`tool-btn titlebar-settings-btn ${showSettings ? 'active' : ''}`}
          onClick={onToggleSettings}
          title={`${tr.settings} (Ctrl+,)`}
          aria-label={tr.settings}
        >
          <span>⚙</span>
        </button>

        <button
          className="tool-btn mono titlebar-help-btn"
          onClick={onOpenShortcuts}
          title={`${tr.shortcuts} (?)`}
          aria-label={tr.shortcuts}
        >
          ?
        </button>

        <ExportProgressPill
          jobs={exportJobs}
          language={language}
          onCancelJob={onCancelExportJob}
          onShowInFolder={onShowExportInFolder}
          onClearFinished={onClearFinishedExports}
        />

        <button
          data-testid="top-bar-export"
          className="pill-btn prominent"
          onClick={onOpenExport}
          title={`${wb.scExport} (Ctrl+E)`}
        >
          {tr.exportBtn}
        </button>
      </div>
    </header>
  )
})

TopTitleBar.displayName = 'TopTitleBar'
