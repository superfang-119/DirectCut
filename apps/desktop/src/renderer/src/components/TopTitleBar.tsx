import React from 'react'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { EngineStatus, ExportQueueJob, McpServerStatus } from '../../../preload/index.d'
import type { MagicStageState } from '../types/magicAnim'
import { ExportProgressPill } from './ExportProgressPill'
import { FolderOpenIcon, SparkIcon } from './Icons'

export type ThemeMode = 'dark' | 'grey' | 'amber' | 'light' | 'system'
export type ResolvedTheme = 'dark' | 'grey' | 'amber' | 'light'

export interface ProjectTabMeta {
  id: string
  title: string
  filePath: string
  dirty: boolean
  lastSavedAt: number | null
}

function formatClock(ts: number): string {
  const d = new Date(ts)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((v) => String(v).padStart(2, '0')).join(':')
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
  autoEditBusy: boolean
  magicStage: MagicStageState
  magicWorker: string
  magicColor: string
  magicActivity: string
  magicBtnHover: boolean
  onMagicBtnHoverChange: (hovered: boolean) => void
  onSwitchTab: (id: string) => void
  onCloseTab: (id: string) => void
  onCreateNewTab: () => void
  onOpenRoom: () => void
  onSaveRoom: () => void
  onCycleTheme: () => void
  onOpenMcpModal: () => void
  onOpenHealthModal: () => void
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
  autoEditBusy,
  magicStage,
  magicWorker,
  magicColor,
  magicActivity,
  magicBtnHover,
  onMagicBtnHoverChange,
  onSwitchTab,
  onCloseTab,
  onCreateNewTab,
  onOpenRoom,
  onSaveRoom,
  onCycleTheme,
  onOpenMcpModal,
  onOpenHealthModal,
  onToggleMagicBar,
  onAbortMagic,
  onAutoEdit,
  onToggleSettings,
  onOpenShortcuts,
  onOpenExport,
  exportJobs,
  onCancelExportJob,
  onShowExportInFolder,
  onClearFinishedExports
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)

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

  const resolvedThemeLabel =
    resolvedTheme === 'light'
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
      <div className="tab-strip">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              className={`tab-pill ${isActive ? 'active' : ''}`}
              onClick={() => onSwitchTab(tab.id)}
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
            {activeDirty ? tr.autoSaving : lastSavedAt ? `${tr.savedAt} ${formatClock(lastSavedAt)}` : tr.synced}
          </span>
        )}
      </div>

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
              ? `${engineStatus.deviceName} [${engineStatus.backendName}]${engineStatus.audioAvailable ? ' · WASAPI' : ''}`
              : ex.toastLoadingEngine}
          </span>
          <span className="gpu-badge-short">GPU</span>
        </div>

        <button
          className="pill-btn titlebar-theme-btn"
          onClick={onCycleTheme}
          title={tr.settingsAppearanceHint}
        >
          <span className="titlebar-theme-prefix">{tr.themeLabel}: </span>
          {theme === 'dark'
            ? tr.themeDark
            : theme === 'grey'
              ? tr.themeGrey
              : theme === 'amber'
                ? tr.themeAmber
                : theme === 'light'
                  ? tr.themeLight
                  : `${tr.themeSystem} (${resolvedThemeLabel})`}
        </button>

        <button
          className="pill-btn mono"
          onClick={onOpenMcpModal}
          title={`${ex.mcpTitle} (${mcpStatus?.toolCount ?? 65} · :${mcpStatus?.port || 47920})`}
        >
          <span className={`gpu-dot ${mcpStatus?.running ? '' : 'warn'}`} />
          <span>
            MCP {mcpStatus?.toolCount ?? 65}
            <span className="titlebar-mcp-port"> · :{mcpStatus?.port || 47920}</span>
            {mcpStatus && mcpStatus.clients.length > 0 ? ` (${mcpStatus.clients.length})` : ''}
          </span>
        </button>

        <button
          className={`pill-btn ${showHealthModal ? 'active' : ''}`}
          onClick={onOpenHealthModal}
          title={ex.healthSubtitle}
        >
          <span>{tr.health}</span>
        </button>

        <div className="magic-btn-wrap">
          <span className={`magic-activity-stream ${isWorking && liveVerb ? 'visible' : ''}`} title={liveVerb}>
            {liveVerb}
          </span>
          <button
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
          className="pill-btn"
          disabled={autoEditBusy}
          onClick={onAutoEdit}
          title={tr.autoEdit}
        >
          <SparkIcon />
          <span>{autoEditBusy ? tr.cutting : tr.autoEdit}</span>
        </button>

        <button
          className={`tool-btn titlebar-settings-btn ${showSettings ? 'active' : ''}`}
          onClick={onToggleSettings}
          title={`${tr.settings} (Ctrl+,)`}
        >
          <span>⚙</span>
          <span className="titlebar-settings-label">{tr.settings}</span>
        </button>

        <button
          className="tool-btn mono"
          style={{ padding: '0 7px' }}
          onClick={onOpenShortcuts}
          title={`${tr.shortcuts} (?)`}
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

        <button className="pill-btn prominent" onClick={onOpenExport}>
          {tr.exportBtn}
        </button>
      </div>
    </header>
  )
})

TopTitleBar.displayName = 'TopTitleBar'
