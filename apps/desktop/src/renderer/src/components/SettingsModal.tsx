import React, { useEffect, useMemo, useState } from 'react'
import type {
  AgentClientStatus,
  McpServerStatus,
  ModelDownloadProgress,
  ModelListItem,
  ModelManagerSnapshot,
  ModelMirrorMode,
  UpdaterStatus
} from '../../../preload/index.d'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { setShortcutRecordingActive } from '../hooks/useEditorShortcuts'
import {
  getTranslations,
  LANGUAGE_OPTIONS,
  type AppLanguage
} from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  eventToCombo,
  formatComboDisplay,
  getResolvedShortcuts,
  getShortcutLabel,
  rebindShortcut,
  resetAllShortcuts,
  resetOneShortcut,
  SHORTCUT_DEFS,
  subscribeShortcutChanges,
  type ShortcutActionId,
  type ShortcutGroupId
} from '../utils/shortcuts'

export type ThemePreference = 'dark' | 'grey' | 'amber' | 'light' | 'system'
export type SettingsTabId = 'general' | 'shortcuts' | 'ai' | 'models' | 'updates'
export type TimeDisplayStyle = 'timecode' | 'seconds'

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${Math.round(bytes)} B`
}

interface SettingsModalProps {
  language: AppLanguage
  theme: ThemePreference
  resolvedTheme: 'dark' | 'grey' | 'amber' | 'light'
  initialTab?: SettingsTabId
  onActiveTabChange?: (tab: SettingsTabId) => void
  timeStyle?: TimeDisplayStyle
  autoSaveEnabled?: boolean
  hideMagic?: boolean
  swarmEnabled: boolean
  mcpPort: number
  mcpToolCount: number
  onChangeLanguage: (lang: AppLanguage) => void
  onChangeTheme: (theme: ThemePreference) => void
  onChangeTimeStyle?: (style: TimeDisplayStyle) => void
  onToggleAutoSave?: (next: boolean) => void
  onToggleHideMagic?: (next: boolean) => void
  onToggleSwarm: (next: boolean) => void
  onOpenMcp: () => void
  onOpenShortcuts: () => void
  onToast?: (msg: string, ms?: number) => void
  onClose: () => void
}

interface ThemeSwatch {
  id: ThemePreference
  bg: string
  panel: string
  stage: string
  accent: string
  clipA: string
  clipB: string
  split?: boolean
}

const THEME_SWATCHES: Record<ThemePreference, ThemeSwatch> = {
  dark: {
    id: 'dark',
    bg: '#101012',
    panel: '#18181b',
    stage: '#070709',
    accent: '#ff5b2e',
    clipA: '#3e6288',
    clipB: '#4a7c59'
  },
  grey: {
    id: 'grey',
    bg: '#232428',
    panel: '#2d2f35',
    stage: '#151619',
    accent: '#ff6c3e',
    clipA: '#547aa5',
    clipB: '#5c8d6d'
  },
  amber: {
    id: 'amber',
    bg: '#18130d',
    panel: '#241c13',
    stage: '#0e0b07',
    accent: '#f5a623',
    clipA: '#8b6434',
    clipB: '#6a7d4a'
  },
  light: {
    id: 'light',
    bg: '#ecebe7',
    panel: '#f7f6f3',
    stage: '#d9d7d0',
    accent: '#e04a20',
    clipA: '#5680b0',
    clipB: '#4c8e67'
  },
  system: {
    id: 'system',
    bg: '#121215',
    panel: '#1d1d22',
    stage: '#09090b',
    accent: '#ff5b2e',
    clipA: '#4a75a4',
    clipB: '#4f8c68',
    split: true
  }
}

const ThemePreviewThumb: React.FC<{ id: ThemePreference }> = ({ id }) => {
  const sw = THEME_SWATCHES[id]
  return (
    <div
      className={`theme-preview-thumb ${sw.split ? 'is-system' : ''}`}
      style={{ background: sw.bg, borderColor: 'rgba(128,128,128,0.28)' }}
      aria-hidden="true"
    >
      <div className="theme-prev-bar" style={{ background: sw.panel }}>
        <span style={{ background: sw.accent }} />
        <span style={{ background: 'rgba(128,128,128,0.45)' }} />
        <span style={{ background: 'rgba(128,128,128,0.3)' }} />
      </div>
      <div className="theme-prev-body">
        <div className="theme-prev-side" style={{ background: sw.panel }} />
        <div className="theme-prev-stage" style={{ background: sw.stage }}>
          <div className="theme-prev-frame" style={{ borderColor: sw.accent }} />
        </div>
        <div className="theme-prev-side" style={{ background: sw.panel }} />
      </div>
      <div className="theme-prev-tl" style={{ background: sw.panel }}>
        <span style={{ width: '44%', background: sw.clipA }} />
        <span style={{ width: '34%', background: sw.clipB }} />
        <span style={{ width: '16%', background: sw.accent }} />
      </div>
      {sw.split && <div className="theme-prev-system-half" />}
    </div>
  )
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  language,
  theme,
  resolvedTheme,
  initialTab = 'general',
  onActiveTabChange,
  timeStyle = 'timecode',
  autoSaveEnabled = true,
  hideMagic = false,
  swarmEnabled,
  mcpPort,
  mcpToolCount,
  onChangeLanguage,
  onChangeTheme,
  onChangeTimeStyle,
  onToggleAutoSave,
  onToggleHideMagic,
  onToggleSwarm,
  onOpenMcp,
  onToast,
  onClose
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'

  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab)
  const [whisperBin, setWhisperBin] = useState('')
  const [whisperModel, setWhisperModel] = useState('')

  // Shortcuts tab state
  const [scQuery, setScQuery] = useState('')
  const [bindings, setBindings] = useState<Record<ShortcutActionId, string>>(() => getResolvedShortcuts())
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null)

  // AI & Agents tab state
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null)
  const [agentClients, setAgentClients] = useState<AgentClientStatus[]>([])
  const [cliPath, setCliPath] = useState('')
  const [agentBusyId, setAgentBusyId] = useState<string | null>(null)

  // Models tab state
  const [modelsSnap, setModelsSnap] = useState<ModelManagerSnapshot | null>(null)
  const [modelProgressMap, setModelProgressMap] = useState<Record<string, ModelDownloadProgress>>({})
  const [modelBusyId, setModelBusyId] = useState<string | null>(null)

  // Updates & Engine tab state
  const [updater, setUpdater] = useState<UpdaterStatus | null>(null)
  const [updaterBusy, setUpdaterBusy] = useState(false)
  const [engineStatus, setEngineStatus] = useState<{
    ffmpegVersion?: string
    avfilterAvailable?: boolean
    libassAvailable?: boolean
    ffmpegCliPath?: string
  } | null>(null)

  useEffect(() => {
    setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    void window.directCut?.getAppPrefs?.().then((prefs) => {
      if (!prefs) return
      if (typeof prefs.whisperBin === 'string') setWhisperBin(prefs.whisperBin)
      if (typeof prefs.whisperModel === 'string') setWhisperModel(prefs.whisperModel)
    })
  }, [])

  // Subscribe to shortcut overrides
  useEffect(() => {
    return subscribeShortcutChanges(() => {
      setBindings(getResolvedShortcuts())
    })
  }, [])

  // Capture shortcut recording inside Settings -> Shortcuts tab
  useEffect(() => {
    setShortcutRecordingActive(recordingId !== null)
    if (!recordingId) return
    const onCapture = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecordingId(null)
        return
      }
      const combo = eventToCombo(e)
      if (!combo) return
      const res = rebindShortcut(recordingId, combo)
      setRecordingId(null)
      if (res.conflictActionId) {
        onToast?.(`${wb.scConflictReplaced}: ${getShortcutLabel(res.conflictActionId, language)}`, 2600)
      }
    }
    window.addEventListener('keydown', onCapture, true)
    return () => {
      setShortcutRecordingActive(false)
      window.removeEventListener('keydown', onCapture, true)
    }
  }, [recordingId, language, onToast, wb.scConflictReplaced])

  // Load AI / MCP info when AI tab is opened
  useEffect(() => {
    if (activeTab !== 'ai') return
    void window.directCut?.getMcpStatus?.().then((st) => st && setMcpStatus(st))
    void window.directCut?.getAgentClients?.().then((list) => Array.isArray(list) && setAgentClients(list))
    void window.directCut?.getCliPath?.().then((p) => typeof p === 'string' && setCliPath(p))
  }, [activeTab])

  // Load & subscribe Model Manager snapshot when Models tab is opened
  useEffect(() => {
    if (activeTab !== 'models') return
    void window.directCut?.listModels?.().then((snap) => {
      if (snap) setModelsSnap(snap)
    })
    const off = window.directCut?.onModelProgress?.((ev) => {
      setModelProgressMap((prev) => ({ ...prev, [ev.id]: ev }))
      if (ev.state === 'done' || ev.state === 'cancelled' || ev.state === 'error') {
        void window.directCut?.listModels?.().then((snap) => {
          if (snap) setModelsSnap(snap)
        })
      }
    })
    return () => off?.()
  }, [activeTab])

  // Load & subscribe updater status when Updates tab is opened
  useEffect(() => {
    if (activeTab !== 'updates') return
    void window.directCut?.getUpdaterStatus?.().then((st) => st && setUpdater(st))
    void window.directCut?.getEngineStatus?.().then((es) => es && setEngineStatus(es))
    const off = window.directCut?.onUpdaterStatus?.((st) => setUpdater(st))
    return () => off?.()
  }, [activeTab])

  const dialogRef = useDialogA11y(true, onClose, { busy: recordingId !== null })

  const themeItems: Array<{ id: ThemePreference; label: string }> = [
    { id: 'dark', label: tr.themeDark },
    { id: 'grey', label: tr.themeGrey },
    { id: 'amber', label: tr.themeAmber },
    { id: 'light', label: tr.themeLight },
    { id: 'system', label: `${tr.themeSystem} (${resolvedTheme})` }
  ]

  const saveWhisperPrefs = (bin: string, model: string): void => {
    void window.directCut?.setAppPrefs?.({ whisperBin: bin, whisperModel: model })
  }

  const handleBrowse = async (kind: 'whisperBin' | 'whisperModel'): Promise<void> => {
    const picked = await window.directCut?.pickSettingsFile?.(kind)
    if (!picked) return
    if (kind === 'whisperBin') {
      setWhisperBin(picked)
      saveWhisperPrefs(picked, whisperModel)
    } else {
      setWhisperModel(picked)
      saveWhisperPrefs(whisperBin, picked)
    }
  }

  const groupMeta: Array<{ id: ShortcutGroupId; title: string }> = [
    { id: 'playback', title: ex.scGroupPlayback },
    { id: 'timeline', title: ex.scGroupTimeline },
    { id: 'workspace', title: ex.scGroupWorkspace }
  ]

  const filteredShortcuts = useMemo(() => {
    const q = scQuery.trim().toLowerCase()
    return groupMeta.map((g) => ({
      ...g,
      items: SHORTCUT_DEFS.filter((def) => {
        if (def.group !== g.id) return false
        if (!q) return true
        const label = getShortcutLabel(def.id, language).toLowerCase()
        const keyStr = formatComboDisplay(bindings[def.id]).toLowerCase()
        return label.includes(q) || keyStr.includes(q)
      })
    }))
  }, [bindings, language, scQuery, ex.scGroupPlayback, ex.scGroupTimeline, ex.scGroupWorkspace])

  const hasAnyCustomShortcut = SHORTCUT_DEFS.some((d) => bindings[d.id] !== d.defaultCombo)

  const handleToggleMcp = async (): Promise<void> => {
    const next = !(mcpStatus?.enabled ?? true)
    const st = await window.directCut?.setMcpEnabled?.(next)
    if (st) setMcpStatus(st)
  }

  const handleToggleAgent = async (client: AgentClientStatus): Promise<void> => {
    setAgentBusyId(client.id)
    try {
      const res = client.connected
        ? await window.directCut?.disconnectAgentClient?.(client.id)
        : await window.directCut?.connectAgentClient?.(client.id)
      if (res?.message) onToast?.(res.message, 2600)
      const refreshed = await window.directCut?.getAgentClients?.()
      if (Array.isArray(refreshed)) setAgentClients(refreshed)
    } finally {
      setAgentBusyId(null)
    }
  }

  const httpEndpoint = mcpStatus?.endpoint || `http://127.0.0.1:${mcpPort}/mcp`
  const ownAgentHttpJson = JSON.stringify(
    {
      mcpServers: {
        directcut: {
          type: 'http',
          url: httpEndpoint
        }
      }
    },
    null,
    2
  )
  const ownAgentStdioJson = JSON.stringify(
    {
      mcpServers: {
        directcut: {
          command: cliPath || 'directcut-cli',
          args: ['mcp']
        }
      }
    },
    null,
    2
  )

  const copySnippet = async (text: string, label: string): Promise<void> => {
    const ok = await window.directCut?.copyText?.(text)
    if (ok !== false) {
      onToast?.(zh ? `已复制 ${label}` : `Copied ${label}`, 2000)
    }
  }

  const handleCheckUpdates = async (): Promise<void> => {
    setUpdaterBusy(true)
    try {
      const st = await window.directCut?.checkForUpdates?.()
      if (st) setUpdater(st)
    } finally {
      setUpdaterBusy(false)
    }
  }

  const handleDownloadUpdate = async (): Promise<void> => {
    setUpdaterBusy(true)
    try {
      const st = await window.directCut?.downloadUpdate?.()
      if (st) setUpdater(st)
    } finally {
      setUpdaterBusy(false)
    }
  }

  const handleInstallUpdate = async (): Promise<void> => {
    const res = await window.directCut?.installUpdate?.()
    if (res && !res.ok && res.error) {
      onToast?.(res.error, 3000)
    }
  }

  const handleToggleAutoCheck = async (): Promise<void> => {
    const next = !(updater?.autoCheck ?? true)
    const st = await window.directCut?.setUpdaterAutoCheck?.(next)
    if (st) setUpdater(st)
  }

  const handleModelDownload = async (id: string): Promise<void> => {
    setModelBusyId(id)
    try {
      const res = await window.directCut?.downloadModel?.(id)
      if (res?.snapshot) setModelsSnap(res.snapshot)
      if (res && !res.ok && res.error && res.error !== 'Download cancelled') {
        onToast?.(res.error, 3200)
      } else if (res?.ok) {
        onToast?.(zh ? `模型 ${id} 已下载并验证` : `Model ${id} installed`, 2400)
      }
    } finally {
      setModelBusyId(null)
    }
  }

  const handleModelCancel = async (id: string): Promise<void> => {
    await window.directCut?.cancelModelDownload?.(id)
  }

  const handleModelActivate = async (id: string): Promise<void> => {
    const res = await window.directCut?.activateModel?.(id)
    if (res?.snapshot) setModelsSnap(res.snapshot)
    if (res?.ok) onToast?.(zh ? `已设为默认激活模型：${id}` : `Activated model: ${id}`, 2000)
  }

  const handleModelImport = async (id: string): Promise<void> => {
    setModelBusyId(id)
    try {
      const res = await window.directCut?.importLocalModel?.(id)
      if (res?.snapshot) setModelsSnap(res.snapshot)
      if (res?.ok) {
        onToast?.(zh ? `已导入本地模型：${id}` : `Imported local model: ${id}`, 2400)
      } else if (res && !res.canceled && res.error) {
        onToast?.(res.error, 3000)
      }
    } finally {
      setModelBusyId(null)
    }
  }

  const handleModelDelete = async (id: string): Promise<void> => {
    const res = await window.directCut?.deleteModel?.(id)
    if (res?.snapshot) setModelsSnap(res.snapshot)
    if (res?.ok) onToast?.(zh ? `已删除模型释放磁盘：${id}` : `Deleted model: ${id}`, 2200)
  }

  const handleSwitchMirror = async (mirror: ModelMirrorMode): Promise<void> => {
    const snap = await window.directCut?.setModelMirror?.(mirror)
    if (snap) setModelsSnap(snap)
  }

  const handlePickOnnxRuntime = async (): Promise<void> => {
    const res = await window.directCut?.pickOnnxRuntimePath?.()
    if (res?.snapshot) setModelsSnap(res.snapshot)
    if (res?.ok) {
      onToast?.(zh ? 'ONNX Runtime 动态库路径已保存并生效' : 'ONNX Runtime library saved', 2400)
    } else if (res && !res.canceled && res.error) {
      onToast?.(res.error, 3000)
    }
  }

  const handleResetOnnxRuntime = async (): Promise<void> => {
    const res = await window.directCut?.setOnnxRuntimePath?.('')
    if (res?.snapshot) setModelsSnap(res.snapshot)
    if (res?.ok) {
      onToast?.(zh ? '已恢复 ONNX Runtime 自动探测' : 'Restored ONNX Runtime auto-detection', 2200)
    }
  }

  const tabs: Array<{ id: SettingsTabId; label: string }> = [
    { id: 'general', label: zh ? '常规与外观' : 'General' },
    { id: 'shortcuts', label: zh ? '快捷键' : 'Shortcuts' },
    { id: 'ai', label: zh ? 'AI 与代理' : 'AI & Agents' },
    { id: 'models', label: zh ? '模型管理' : 'Models' },
    { id: 'updates', label: zh ? '更新与关于' : 'Updates' }
  ]

  const renderModelCard = (item: ModelListItem): React.ReactElement => {
    const liveProg = modelProgressMap[item.id] ?? item.downloading
    const isDownloading = liveProg?.state === 'downloading' || liveProg?.state === 'verifying'
    const pct = Math.max(0, Math.min(100, Math.round((liveProg?.progress ?? 0) * 100)))
    const sizeText = item.installed && item.bytesOnDisk ? formatBytesHuman(item.bytesOnDisk) : `~${formatBytesHuman(item.approxBytes)}`

    return (
      <div key={item.id} className={`model-card ${item.active ? 'is-active' : item.installed ? 'is-installed' : ''}`}>
        <div className="model-card-top">
          <div style={{ minWidth: 0 }}>
            <div className="model-card-title-row">
              <span className="model-card-name">{item.name}</span>
              {item.recommended && (
                <span className="model-badge is-rec">{zh ? '推荐' : 'Recommended'}</span>
              )}
              {item.active && (
                <span className="model-badge is-active">{zh ? '当前默认' : 'Active'}</span>
              )}
              {item.installed && !item.active && (
                <span className="model-badge is-installed">{zh ? '已安装' : 'Installed'}</span>
              )}
            </div>
            <div className="model-card-meta mono">
              <span>{item.filename}</span>
              <span>·</span>
              <span>{sizeText}</span>
              {item.sha256 && (
                <>
                  <span>·</span>
                  <span title={item.sha256}>sha256:{item.sha256.slice(0, 8)}</span>
                </>
              )}
            </div>
            <div className="settings-hint" style={{ marginTop: 3 }}>
              {zh ? item.descriptionZh : item.descriptionEn}
            </div>
          </div>
          <div className="model-card-actions">
            {isDownloading ? (
              <button type="button" className="tool-btn" onClick={() => void handleModelCancel(item.id)}>
                {zh ? '取消' : 'Cancel'}
              </button>
            ) : item.installed ? (
              <>
                {!item.active && (
                  <button type="button" className="pill-btn active" onClick={() => void handleModelActivate(item.id)}>
                    {zh ? '设为默认' : 'Activate'}
                  </button>
                )}
                <button type="button" className="tool-btn" onClick={() => void handleModelDelete(item.id)}>
                  {zh ? '删除' : 'Delete'}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="pill-btn prominent"
                  disabled={modelBusyId === item.id}
                  onClick={() => void handleModelDownload(item.id)}
                >
                  {zh ? '下载' : 'Download'}
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  disabled={modelBusyId === item.id}
                  onClick={() => void handleModelImport(item.id)}
                  title={zh ? '导入本地已有的 .bin / .onnx 模型文件' : 'Import local .bin / .onnx model file'}
                >
                  {zh ? '导入本地' : 'Import'}
                </button>
              </>
            )}
          </div>
        </div>
        {isDownloading && liveProg && (
          <div className="model-progress-wrap">
            <div className="export-progress-track">
              <div className="export-progress-fill" style={{ width: `${Math.max(3, pct)}%` }} />
            </div>
            <div className="model-progress-meta mono">
              <span>
                {liveProg.state === 'verifying'
                  ? zh
                    ? '校验 SHA-256 中…'
                    : 'Verifying SHA-256…'
                  : `${pct}% · ${formatBytesHuman(liveProg.downloadedBytes)} / ${formatBytesHuman(liveProg.totalBytes)}`}
              </span>
              {liveProg.speedBps > 0 && <span>{formatBytesHuman(liveProg.speedBps)}/s</span>}
            </div>
          </div>
        )}
        {liveProg?.state === 'error' && liveProg.error && (
          <div className="mono" style={{ fontSize: 10.5, color: '#ff6b5b', marginTop: 4 }}>
            {liveProg.error}
          </div>
        )}
      </div>
    )
  }

  const updaterStateLabel = (st: UpdaterStatus | null): string => {
    if (!st) return zh ? '尚未检查更新' : 'Not checked yet'
    switch (st.state) {
      case 'checking':
        return zh ? '正在检查最新版本…' : 'Checking for updates…'
      case 'available':
        return zh ? `发现新版本 v${st.latestVersion}` : `Update available: v${st.latestVersion}`
      case 'not-available':
        return zh ? `当前已是最新版本 (v${st.currentVersion})` : `Up to date (v${st.currentVersion})`
      case 'downloading':
        return zh ? `正在下载更新 (${Math.round((st.progress ?? 0) * 100)}%)…` : `Downloading (${Math.round((st.progress ?? 0) * 100)}%)…`
      case 'downloaded':
        return zh ? `新版本 v${st.latestVersion || ''} 已下载就绪` : `v${st.latestVersion || ''} downloaded and ready to install`
      case 'unsupported':
        return st.testOrDevMode
          ? zh
            ? '开发 / 测试模式已安全跳过联网更新检查'
            : 'Auto-update safely bypassed in dev/test mode'
          : zh
            ? '当前分发形态不支持内置自动更新'
            : 'Auto-update unavailable in this build'
      case 'error':
        return st.error || (zh ? '检查更新失败' : 'Update check failed')
      default:
        return zh ? `当前版本 v${st.currentVersion}` : `Current version v${st.currentVersion}`
    }
  }

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      onClick={() => {
        if (!recordingId) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-sheet settings-modal settings-modal-tabbed"
        role="dialog"
        aria-modal="true"
        aria-label={tr.settingsTitle}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="settings-header">
          <div>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{tr.settingsTitle}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{tr.settingsSubtitle}</div>
          </div>
          <button type="button" className="tool-btn" onClick={onClose} title={`${tr.close} (Esc)`}>
            ✕
          </button>
        </div>

        <div className="settings-tabs" role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-testid={`settings-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              className={`settings-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => {
                setRecordingId(null)
                setActiveTab(tab.id)
                onActiveTabChange?.(tab.id)
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="settings-tab-body">
          {activeTab === 'general' && (
            <>
              <div className="settings-section">
                <div className="section-label">{tr.settingsAppearanceSection}</div>
                <div className="settings-hint">{tr.settingsAppearanceHint}</div>
                <div className="theme-preview-grid">
                  {themeItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`theme-preview-card ${theme === item.id ? 'active' : ''}`}
                      onClick={() => onChangeTheme(item.id)}
                    >
                      <ThemePreviewThumb id={item.id} />
                      <span className="theme-preview-label">{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">{tr.settingsLanguageSection}</div>
                <div className="settings-hint">{tr.settingsLanguageHint}</div>
                <div className="settings-lang-grid">
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const active = opt.code === language
                    return (
                      <button
                        key={opt.code}
                        type="button"
                        className={`settings-lang-card ${active ? 'active' : ''}`}
                        onClick={() => onChangeLanguage(opt.code)}
                      >
                        <div className="settings-lang-top">
                          <span className="settings-lang-native">{opt.nativeLabel}</span>
                          <span className="settings-lang-badge mono">{opt.shortBadge}</span>
                        </div>
                        <div className="settings-lang-en">{opt.englishName}</div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">{zh ? '剪辑室偏好' : 'Workspace Preferences'}</div>
                <div className="settings-toggle-row">
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{zh ? '时间码显示格式' : 'Timecode Display'}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '在监视器与时间轴读数中切换标准 SMPTE 时间码或简明秒数' : 'Switch monitor readout between SMPTE timecode and concise seconds'}
                    </div>
                  </div>
                  <div className="settings-seg-group">
                    <button
                      type="button"
                      className={`pill-btn mono ${timeStyle === 'timecode' ? 'active' : ''}`}
                      onClick={() => onChangeTimeStyle?.('timecode')}
                    >
                      00:00:00:00
                    </button>
                    <button
                      type="button"
                      className={`pill-btn mono ${timeStyle === 'seconds' ? 'active' : ''}`}
                      onClick={() => onChangeTimeStyle?.('seconds')}
                    >
                      12.4s
                    </button>
                  </div>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{zh ? '自动保存工程' : 'Auto-save projects'}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '已保存的 .room 工程改动 2 秒后自动原子写入磁盘' : 'Atomically save .room edits 2 seconds after changes'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`pill-btn ${autoSaveEnabled ? 'active' : ''}`}
                    onClick={() => onToggleAutoSave?.(!autoSaveEnabled)}
                  >
                    {autoSaveEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{zh ? '隐藏顶栏 Magic AI 入口' : 'Hide Magic AI buttons'}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '隐藏顶部 Magic AI 与自动剪辑按钮，保持纯净手动剪辑台（Ctrl+K 仍可用）' : 'Hide Magic AI & Auto-Edit from titlebar for a minimal manual workspace'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`pill-btn ${hideMagic ? 'active' : ''}`}
                    onClick={() => onToggleHideMagic?.(!hideMagic)}
                  >
                    {hideMagic ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">{ex.settingsAsrSection}</div>
                <div className="settings-hint">{ex.settingsAsrHint}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 130, fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
                      {ex.settingsWhisperBin}
                    </span>
                    <input
                      type="text"
                      className="inspector-input mono"
                      style={{ flex: 1, minWidth: 0, fontSize: 11 }}
                      value={whisperBin}
                      placeholder={ex.autoDetectPlaceholder}
                      onChange={(e) => setWhisperBin(e.target.value)}
                      onBlur={() => saveWhisperPrefs(whisperBin, whisperModel)}
                    />
                    <button type="button" className="tool-btn" onClick={() => void handleBrowse('whisperBin')}>
                      {ex.browse}
                    </button>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ width: 130, fontSize: 11, color: 'var(--text-dim)', flexShrink: 0 }}>
                      {ex.settingsWhisperModel}
                    </span>
                    <input
                      type="text"
                      className="inspector-input mono"
                      style={{ flex: 1, minWidth: 0, fontSize: 11 }}
                      value={whisperModel}
                      placeholder="ggml-base.bin / ggml-large-v3-turbo.bin"
                      onChange={(e) => setWhisperModel(e.target.value)}
                      onBlur={() => saveWhisperPrefs(whisperBin, whisperModel)}
                    />
                    <button type="button" className="tool-btn" onClick={() => void handleBrowse('whisperModel')}>
                      {ex.browse}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'shortcuts' && (
            <div className="settings-section" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <input
                  type="text"
                  className="search-box"
                  style={{ margin: 0, flex: 1, height: 28 }}
                  placeholder={wb.scSearchPlaceholder}
                  value={scQuery}
                  onChange={(e) => setScQuery(e.target.value)}
                />
                {hasAnyCustomShortcut && (
                  <button
                    type="button"
                    className="tool-btn"
                    style={{ height: 28 }}
                    onClick={() => {
                      setRecordingId(null)
                      resetAllShortcuts()
                    }}
                  >
                    {wb.scResetAll}
                  </button>
                )}
              </div>
              <div className="settings-hint">{ex.shortcutsSubtitle}</div>
              <div className="shortcuts-grid settings-shortcuts-grid">
                {filteredShortcuts.map((g) => (
                  <div key={g.id} className="shortcuts-group">
                    <div className="section-label" style={{ marginBottom: 6 }}>{g.title}</div>
                    <div className="shortcuts-list">
                      {g.items.map((def) => {
                        const curCombo = bindings[def.id]
                        const isCustom = curCombo !== def.defaultCombo
                        const isRecording = recordingId === def.id
                        return (
                          <div key={def.id} className="shortcut-row">
                            <span className="shortcut-desc">{getShortcutLabel(def.id, language)}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                              <button
                                type="button"
                                className={`shortcut-kbd-btn mono ${isRecording ? 'recording' : ''} ${isCustom ? 'custom' : ''}`}
                                onClick={() => setRecordingId(isRecording ? null : def.id)}
                                title={wb.scRecordPrompt}
                              >
                                {isRecording ? wb.scRecordPrompt : formatComboDisplay(curCombo)}
                              </button>
                              {isCustom && !isRecording && (
                                <button
                                  type="button"
                                  className="shortcut-reset-btn"
                                  onClick={() => resetOneShortcut(def.id)}
                                  title={wb.scResetOne}
                                >
                                  ↺
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'ai' && (
            <>
              <div className="settings-section">
                <div className="section-label">{tr.settingsAiSection}</div>
                <div className="settings-toggle-row">
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{tr.settingsSwarmToggle}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>{tr.settingsSwarmDesc}</div>
                  </div>
                  <button
                    type="button"
                    className={`pill-btn ${swarmEnabled ? 'active' : ''}`}
                    onClick={() => onToggleSwarm(!swarmEnabled)}
                  >
                    {swarmEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>
                      {zh ? '本地 MCP 服务器' : 'Local MCP Server'}
                      <span className="mono" style={{ marginLeft: 8, fontSize: 11, color: 'var(--text-dim)' }}>
                        {mcpStatus?.toolCount ?? mcpToolCount} tools · :{mcpStatus?.port ?? mcpPort}
                      </span>
                    </div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {mcpStatus?.running
                        ? httpEndpoint
                        : zh
                          ? '已暂停，外部智能体将无法连接当前编辑室'
                          : 'Paused — external AI agents cannot reach this editor'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`pill-btn ${mcpStatus?.enabled !== false ? 'active' : ''}`}
                    onClick={() => void handleToggleMcp()}
                  >
                    {mcpStatus?.enabled !== false ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              {agentClients.length > 0 && (
                <div className="settings-section">
                  <div className="section-label">{zh ? '一键接入桌面代理' : 'One-Click Agent Integrations'}</div>
                  <div className="settings-agent-list">
                    {agentClients.map((client) => (
                      <div key={client.id} className="settings-agent-row">
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 500 }}>
                            {client.title}{' '}
                            <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                              [{client.transport.toUpperCase()}]
                            </span>
                          </div>
                          <div className="settings-hint" style={{ marginTop: 1 }}>{client.note}</div>
                        </div>
                        <button
                          type="button"
                          className={`pill-btn ${client.connected ? 'active' : ''}`}
                          disabled={agentBusyId === client.id}
                          onClick={() => void handleToggleAgent(client)}
                        >
                          {client.connected ? (zh ? '已连接' : 'Connected') : zh ? '连接' : 'Connect'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="settings-section own-agent-row">
                <div className="section-label">{zh ? '接入自有 Agent / 自定义 MCP 客户端' : 'Bring Your Own Agent (Custom MCP)'}</div>
                <div className="settings-hint">
                  {zh
                    ? '支持 Cursor、Windsurf、Antigravity 或任何兼容 MCP Streamable HTTP / stdio 的自研代理：'
                    : 'Connect Cursor, Windsurf, Antigravity, or any MCP Streamable HTTP / stdio agent:'}
                </div>
                <div className="own-agent-endpoints mono">
                  <div>
                    <span className="own-agent-tag">HTTP</span>
                    <span>{httpEndpoint}</span>
                  </div>
                  <div>
                    <span className="own-agent-tag">STDIO</span>
                    <span>{cliPath || 'directcut-cli'} mcp</span>
                  </div>
                </div>
                <div className="settings-links-row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => void copySnippet(ownAgentHttpJson, 'HTTP MCP JSON')}
                  >
                    {zh ? '复制 HTTP 配置' : 'Copy HTTP JSON'}
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => void copySnippet(ownAgentStdioJson, 'CLI stdio JSON')}
                  >
                    {zh ? '复制 CLI 配置' : 'Copy CLI JSON'}
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => {
                      onClose()
                      onOpenMcp()
                    }}
                  >
                    {tr.settingsOpenMcp}
                  </button>
                </div>
              </div>
            </>
          )}

          {activeTab === 'models' && (
            <>
              <div className="settings-section">
                <div className="section-label">{zh ? 'ONNX Runtime 原生推理引擎' : 'ONNX Runtime Native Inference Engine'}</div>
                <div className="onnx-runtime-bar" data-testid="models-onnx-badge">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span
                        className={`onnx-status-dot ${modelsSnap?.onnxRuntime?.available ? 'ready' : 'fallback'}`}
                      />
                      <span style={{ fontSize: 12, fontWeight: 600 }}>
                        {modelsSnap?.onnxRuntime?.available
                          ? zh
                            ? `ONNX Runtime 已就绪 (C API v${modelsSnap.onnxRuntime.apiVersion || 17})`
                            : `ONNX Runtime Ready (C API v${modelsSnap.onnxRuntime.apiVersion || 17})`
                          : zh
                            ? '未检测到 ONNX Runtime（自动降级内建 CV 分析）'
                            : 'ONNX Runtime Not Detected (Fallback Built-in CV)'}
                      </span>
                    </div>
                    <div className="mono settings-hint" style={{ marginTop: 3, wordBreak: 'break-all' }}>
                      {modelsSnap?.onnxRuntime?.path
                        ? modelsSnap.onnxRuntime.path
                        : zh
                          ? '可手动指定本机 onnxruntime.dll / libonnxruntime，或放入 Models/runtime/ 目录自动启用 Silero-VAD / YuNet / CLIP / Aesthetic 神经网络推理'
                          : 'Pick onnxruntime.dll / libonnxruntime or place it in Models/runtime/ to enable live Silero-VAD / YuNet / CLIP / Aesthetic inference'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                    <button type="button" className="pill-btn" onClick={() => void handlePickOnnxRuntime()}>
                      {zh ? '选择 onnxruntime' : 'Select Runtime'}
                    </button>
                    {modelsSnap?.customOnnxRuntimePath && (
                      <button type="button" className="pill-btn" onClick={() => void handleResetOnnxRuntime()}>
                        {zh ? '自动探测' : 'Auto'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">{zh ? '本地 AI 模型存储与下载源' : 'Local AI Model Storage & Mirror'}</div>
                <div className="models-summary-bar">
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text)', wordBreak: 'break-all' }}>
                      {modelsSnap?.modelsDir || 'Models/'}
                    </div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '总磁盘占用：' : 'Disk Usage: '}
                      <strong className="mono">{formatBytesHuman(modelsSnap?.totalBytes ?? 0)}</strong>
                      {modelsSnap?.customBaseUrl && (
                        <span className="mono" style={{ marginLeft: 8, color: 'var(--accent)' }}>
                          [Custom Base URL]
                        </span>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                    <div className="settings-seg-group">
                      <button
                        type="button"
                        className={`pill-btn ${modelsSnap?.mirror !== 'hf-mirror' ? 'active' : ''}`}
                        onClick={() => void handleSwitchMirror('official')}
                      >
                        HuggingFace
                      </button>
                      <button
                        type="button"
                        className={`pill-btn ${modelsSnap?.mirror === 'hf-mirror' ? 'active' : ''}`}
                        onClick={() => void handleSwitchMirror('hf-mirror')}
                      >
                        HF-Mirror
                      </button>
                    </div>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => void window.directCut?.openModelsFolder?.()}
                    >
                      {zh ? '打开目录' : 'Open Folder'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">{zh ? '语音转写模型 (whisper.cpp GGML)' : 'Speech Transcription (whisper.cpp GGML)'}</div>
                <div className="models-card-list">
                  {(modelsSnap?.items ?? []).filter((m) => m.kind === 'whisper').map(renderModelCard)}
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">
                  {zh ? '语音端点 VAD / 视觉 / 人脸 / 美学模型 (ONNX Runtime)' : 'VAD / Vision / Face / Aesthetics (ONNX Runtime)'}
                </div>
                <div className="models-card-list">
                  {(modelsSnap?.items ?? []).filter((m) => m.kind !== 'whisper').map(renderModelCard)}
                </div>
              </div>
            </>
          )}

          {activeTab === 'updates' && (
            <>
              <div className="settings-section">
                <div className="section-label">{zh ? '版本与自动更新' : 'Software Updates'}</div>
                <div className="settings-update-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        DirectCut <span className="mono">v{updater?.currentVersion || '1.0.0'}</span>
                      </div>
                      <div className="settings-hint" style={{ marginTop: 3 }}>
                        {updaterStateLabel(updater)}
                      </div>
                      {updater?.checkedAt && (
                        <div className="mono" style={{ fontSize: 10, color: 'var(--text-faint)', marginTop: 3 }}>
                          {zh ? '上次检查：' : 'Last checked: '}
                          {new Date(updater.checkedAt).toLocaleTimeString()}
                        </div>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="pill-btn"
                        disabled={updaterBusy || updater?.state === 'checking' || updater?.state === 'downloading'}
                        onClick={() => void handleCheckUpdates()}
                      >
                        {updater?.state === 'checking'
                          ? zh
                            ? '检查中…'
                            : 'Checking…'
                          : zh
                            ? '检查更新'
                            : 'Check Now'}
                      </button>
                      {updater?.state === 'available' && (
                        <button
                          type="button"
                          className="pill-btn prominent"
                          disabled={updaterBusy}
                          onClick={() => void handleDownloadUpdate()}
                        >
                          {zh ? '下载更新' : 'Download'}
                        </button>
                      )}
                      {updater?.state === 'downloaded' && (
                        <button
                          type="button"
                          className="pill-btn prominent"
                          onClick={() => void handleInstallUpdate()}
                        >
                          {zh ? '重启并安装' : 'Install & Restart'}
                        </button>
                      )}
                    </div>
                  </div>

                  {updater?.state === 'downloading' && (
                    <div className="export-progress-track" style={{ marginTop: 10 }}>
                      <div
                        className="export-progress-fill"
                        style={{ width: `${Math.max(4, Math.min(100, Math.round((updater.progress ?? 0) * 100)))}%` }}
                      />
                    </div>
                  )}

                  {updater?.releaseNotes && (
                    <pre className="settings-release-notes mono">{updater.releaseNotes}</pre>
                  )}
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 10 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{zh ? '启动时自动检查更新' : 'Automatically check for updates'}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '支持 latest.yml / appcast.xml / GitHub Releases 及 SHA-512 校验' : 'Verifies releases via latest.yml / appcast.xml with SHA-512 integrity check'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`pill-btn ${updater?.autoCheck !== false ? 'active' : ''}`}
                    onClick={() => void handleToggleAutoCheck()}
                  >
                    {updater?.autoCheck !== false ? 'ON' : 'OFF'}
                  </button>
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">{zh ? '开源许可与引擎致谢' : 'About & Open-Source Attribution'}</div>
                <div className="settings-hint" style={{ lineHeight: 1.55 }}>
                  {zh
                    ? 'DirectCut 桌面核心基于 C++20、wgpu-native WGSL GPU 合成器、WASAPI 音频引擎与 FFmpeg 9.1（LGPL 2.1+ 动态链接许可）构建。'
                    : 'DirectCut is built with C++20, wgpu-native WGSL GPU compositor, native audio engine, and FFmpeg 9.1 dynamically linked under LGPL 2.1+.'}
                </div>
                {engineStatus && (
                  <div className="mono" style={{ marginTop: 8, fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.6 }}>
                    <div>
                      FFmpeg {engineStatus.ffmpegVersion || '9.1'} · libavfilter:{' '}
                      {engineStatus.avfilterAvailable ? 'READY' : 'N/A'} · libass:{' '}
                      {engineStatus.libassAvailable ? 'READY' : 'N/A'}
                    </div>
                    {engineStatus.ffmpegCliPath && (
                      <div style={{ wordBreak: 'break-all', opacity: 0.85 }}>CLI: {engineStatus.ffmpegCliPath}</div>
                    )}
                  </div>
                )}
                <div className="settings-links-row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => void window.directCut?.showAboutDialog?.()}
                  >
                    {zh ? '查看关于与 FFmpeg LGPL 致谢' : 'About DirectCut & FFmpeg LGPL'}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="settings-footer">
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-faint)' }}>
            {tr.settingsShortcutHint}
          </span>
          <button type="button" className="pill-btn prominent" onClick={onClose}>
            {tr.close}
          </button>
        </div>
      </div>
    </div>
  )
}
