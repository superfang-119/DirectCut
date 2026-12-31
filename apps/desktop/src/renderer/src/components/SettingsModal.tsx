// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import type {
  AgentClientStatus,
  MagicConfig,
  MagicEffort,
  MagicProviderKind,
  McpServerStatus,
  ModelDownloadProgress,
  ModelListItem,
  ModelManagerSnapshot,
  ModelMirrorMode,
  OnnxRuntimeEpStatus,
  UpdaterStatus
} from '../../../preload/index.d'
import type { EngineStatusSnapshot } from '../../../shared/telaEngineTypes'
import { MCP_SSOT_VERSION } from '../../../shared/mcpGeneratedCatalog'
import type { UiDensity } from '../shell/stages'
import { ShortcutEditableGroups, useShortcutBindings } from './ShortcutEditorPanel'
import { TelaEngineSettingsTabs, type TelaSettingsSubTab } from './TelaEngineSettingsTabs'
import { FontSettingsTab } from './FontSettingsTab'
import { useDialogA11y } from '../hooks/useDialogA11y'
import {
  getTranslations,
  LANGUAGE_OPTIONS,
  type AppLanguage
} from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  formatComboDisplay,
  resetAllShortcuts
} from '../utils/shortcuts'
import { saveShowPerfInfo, useShowPerfInfo } from '../utils/uiPrefs'

const cmdKLabel = formatComboDisplay('Mod+K')

export type ThemePreference = 'dark' | 'grey' | 'amber' | 'light' | 'system'
export type SettingsTabId = 'general' | 'tela' | 'shortcuts' | 'ai' | 'models' | 'fonts' | 'updates'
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
  initialTelaSubTab?: TelaSettingsSubTab
  initialPackId?: string
  onActiveTabChange?: (tab: SettingsTabId) => void
  timeStyle?: TimeDisplayStyle
  uiDensity?: UiDensity
  editOnlyMode?: boolean
  defaultStartInEdit?: boolean
  autoSaveEnabled?: boolean
  hideMagic?: boolean
  proxyEnabled?: boolean
  swarmEnabled: boolean
  mcpPort: number
  mcpToolCount: number
  onChangeLanguage: (lang: AppLanguage) => void
  onChangeTheme: (theme: ThemePreference) => void
  onChangeTimeStyle?: (style: TimeDisplayStyle) => void
  onChangeUiDensity?: (density: UiDensity) => void
  onToggleEditOnlyMode?: (next: boolean) => void
  onToggleDefaultStartInEdit?: (next: boolean) => void
  onToggleAutoSave?: (next: boolean) => void
  onToggleHideMagic?: (next: boolean) => void
  onToggleProxy?: (next: boolean) => void
  onToggleSwarm: (next: boolean) => void
  onTelaStatusChange?: (status: EngineStatusSnapshot) => void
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
  initialTelaSubTab = 'versions',
  initialPackId,
  onActiveTabChange,
  timeStyle = 'timecode',
  uiDensity = 'comfortable',
  editOnlyMode = false,
  defaultStartInEdit = false,
  autoSaveEnabled = true,
  hideMagic = false,
  proxyEnabled = false,
  swarmEnabled,
  mcpPort,
  mcpToolCount,
  onChangeLanguage,
  onChangeTheme,
  onChangeTimeStyle,
  onChangeUiDensity,
  onToggleEditOnlyMode,
  onToggleDefaultStartInEdit,
  onToggleAutoSave,
  onToggleHideMagic,
  onToggleProxy,
  onToggleSwarm,
  onTelaStatusChange,
  onOpenMcp,
  onToast,
  onClose
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'
  const ja = language === 'ja'
  const ko = language === 'ko'

  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab)
  const [whisperBin, setWhisperBin] = useState('')
  const [whisperModel, setWhisperModel] = useState('')
  const [proxyBusy, setProxyBusy] = useState(false)
  const [proxyStatusMsg, setProxyStatusMsg] = useState('')
  const showPerfInfo = useShowPerfInfo()

  // Shortcuts tab state
  const [scQuery, setScQuery] = useState('')
  const {
    bindings,
    recordingId,
    setRecordingId,
    filteredGroups: filteredShortcuts,
    hasAnyCustom: hasAnyCustomShortcut
  } = useShortcutBindings(language, scQuery, { onToast })

  // AI & Agents tab state
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null)
  const [agentClients, setAgentClients] = useState<AgentClientStatus[]>([])
  const [cliPath, setCliPath] = useState('')
  const [agentBusyId, setAgentBusyId] = useState<string | null>(null)
  const [magicCfg, setMagicCfg] = useState<MagicConfig>({
    provider: 'auto',
    baseUrl: '',
    apiKey: '',
    model: '',
    previewInDraft: true,
    swarmEnabled: true,
    effort: 'medium'
  })
  const [magicSaving, setMagicSaving] = useState(false)

  // Models tab state
  const [modelsSnap, setModelsSnap] = useState<ModelManagerSnapshot | null>(null)
  const [modelProgressMap, setModelProgressMap] = useState<Record<string, ModelDownloadProgress>>({})
  const [modelQueue, setModelQueue] = useState<import('../../../shared/telaEngineTypes').DownloadQueueState | null>(null)
  const [modelBusyId, setModelBusyId] = useState<string | null>(null)
  const [onnxEpStatus, setOnnxEpStatus] = useState<OnnxRuntimeEpStatus | null>(null)
  const [onnxEpBusy, setOnnxEpBusy] = useState(false)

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
    setActiveTab(editOnlyMode && initialTab === 'tela' ? 'general' : initialTab)
  }, [editOnlyMode, initialTab])

  useEffect(() => {
    if (editOnlyMode && activeTab === 'tela') {
      setActiveTab('general')
    }
  }, [activeTab, editOnlyMode])

  useEffect(() => {
    void window.directCut?.getAppPrefs?.().then((prefs) => {
      if (!prefs) return
      if (typeof prefs.whisperBin === 'string') setWhisperBin(prefs.whisperBin)
      if (typeof prefs.whisperModel === 'string') setWhisperModel(prefs.whisperModel)
    })
  }, [])

  // Load AI / MCP info when AI tab is opened
  useEffect(() => {
    if (activeTab !== 'ai') return
    void window.directCut?.getMcpStatus?.().then((st) => st && setMcpStatus(st))
    void window.directCut?.getAgentClients?.().then((list) => Array.isArray(list) && setAgentClients(list))
    void window.directCut?.getCliPath?.().then((p) => typeof p === 'string' && setCliPath(p))
    void window.directCut?.getMagicConfig?.().then((cfg) => cfg && setMagicCfg(cfg))
  }, [activeTab])

  // Load & subscribe Model Manager snapshot + ONNX GPU EP status when Models tab is opened
  useEffect(() => {
    if (activeTab !== 'models') return
    void window.directCut?.listModels?.().then((snap) => {
      if (snap) {
        setModelsSnap(snap)
        if (snap.queue) setModelQueue(snap.queue)
      }
    })
    void window.directCut?.getOnnxRuntimeStatus?.().then((st) => {
      if (st) setOnnxEpStatus(st)
    })
    const off = window.directCut?.onModelProgress?.((ev) => {
      setModelProgressMap((prev) => {
        if (ev.state === 'done' || ev.state === 'cancelled') {
          const next = { ...prev }
          delete next[ev.id]
          return next
        }
        return { ...prev, [ev.id]: ev }
      })
      if (ev.state === 'done' || ev.state === 'cancelled' || ev.state === 'error' || ev.state === 'paused') {
        void window.directCut?.listModels?.().then((snap) => {
          if (snap) {
            setModelsSnap(snap)
            if (snap.queue) setModelQueue(snap.queue)
          }
        })
      }
    })
    const offQueue = window.directCut?.onModelQueue?.((q) => {
      if (q) setModelQueue(q)
    })
    return () => {
      off?.()
      offQueue?.()
    }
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
      if (res?.snapshot) {
        setModelsSnap(res.snapshot)
        if (res.snapshot.queue) setModelQueue(res.snapshot.queue)
      }
      if (res?.paused) {
        onToast?.(zh ? `模型 ${id} 已暂停，下次可断点续传` : `Model ${id} paused (resume ready)`, 2200)
      } else if (res && !res.ok && res.error && res.error !== 'Download cancelled') {
        onToast?.(res.error, 3200)
      } else if (res?.ok) {
        onToast?.(zh ? `模型 ${id} 已下载并验证` : `Model ${id} installed`, 2400)
      }
    } finally {
      setModelBusyId(null)
    }
  }

  const handleModelPause = async (id?: string): Promise<void> => {
    const res = await window.directCut?.pauseModelDownload?.(id)
    if (res?.snapshot) {
      setModelsSnap(res.snapshot)
      if (res.snapshot.queue) setModelQueue(res.snapshot.queue)
    }
  }

  const handleModelResume = async (id?: string): Promise<void> => {
    const res = await window.directCut?.resumeModelDownload?.(id)
    if (res?.snapshot) {
      setModelsSnap(res.snapshot)
      if (res.snapshot.queue) setModelQueue(res.snapshot.queue)
    }
    if (res && !res.ok && res.error) onToast?.(res.error, 3000)
  }

  const handleModelCancel = async (id: string): Promise<void> => {
    await window.directCut?.cancelModelDownload?.(id)
    const snap = await window.directCut?.listModels?.()
    if (snap) {
      setModelsSnap(snap)
      if (snap.queue) setModelQueue(snap.queue)
    }
  }

  const handleModelCancelAll = async (): Promise<void> => {
    await window.directCut?.cancelAllModelDownloads?.()
    const snap = await window.directCut?.listModels?.()
    if (snap) {
      setModelsSnap(snap)
      if (snap.queue) setModelQueue(snap.queue)
    }
  }

  const handleModelClearFinished = async (): Promise<void> => {
    const res = await window.directCut?.clearFinishedModelDownloads?.()
    if (res?.snapshot) {
      setModelsSnap(res.snapshot)
      if (res.snapshot.queue) setModelQueue(res.snapshot.queue)
    }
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
    void window.directCut?.getOnnxRuntimeStatus?.().then((st) => st && setOnnxEpStatus(st))
    if (res?.ok) {
      onToast?.(zh ? 'ONNX Runtime 动态库路径已保存并生效' : 'ONNX Runtime library saved', 2400)
    } else if (res && !res.canceled && res.error) {
      onToast?.(res.error, 3000)
    }
  }

  const handleResetOnnxRuntime = async (): Promise<void> => {
    const res = await window.directCut?.setOnnxRuntimePath?.('')
    if (res?.snapshot) setModelsSnap(res.snapshot)
    void window.directCut?.getOnnxRuntimeStatus?.().then((st) => st && setOnnxEpStatus(st))
    if (res?.ok) {
      onToast?.(zh ? '已恢复 ONNX Runtime 自动探测' : 'Restored ONNX Runtime auto-detection', 2200)
    }
  }

  const handleChangeOnnxEp = async (pref: string): Promise<void> => {
    if (onnxEpBusy) return
    setOnnxEpBusy(true)
    try {
      const next = await window.directCut?.setOnnxExecutionProvider?.(pref)
      if (next) setOnnxEpStatus(next)
      const refreshedSnap = await window.directCut?.listModels?.()
      if (refreshedSnap) setModelsSnap(refreshedSnap)
      const activeEp = (next?.executionProvider || pref || 'cpu').toUpperCase()
      onToast?.(
        zh ? `⚡ ONNX 硬件加速偏好已切换为 ${pref}（当前活跃：${activeEp}）` : `⚡ ONNX EP preference set to ${pref} (active: ${activeEp})`,
        2400
      )
    } finally {
      setOnnxEpBusy(false)
    }
  }

  const formatEpBadgeLabel = (st: OnnxRuntimeEpStatus | null): { text: string; tone: 'gpu' | 'cpu' } => {
    const ep = (st?.executionProvider || modelsSnap?.onnxRuntime?.executionProvider || 'cpu').toLowerCase()
    const verStr = st?.versionString || modelsSnap?.onnxRuntime?.versionString || ''
    const apiVer = st?.apiVersion || modelsSnap?.onnxRuntime?.apiVersion || 0
    const verSuffix = verStr ? ` · ORT ${verStr}` : apiVer > 0 ? ` · API v${apiVer}` : ''
    if (ep === 'directml' || ep === 'dml') {
      return { text: `DirectML GPU${verSuffix}`, tone: 'gpu' }
    }
    if (ep === 'cuda') {
      return { text: `CUDA GPU${verSuffix}`, tone: 'gpu' }
    }
    return { text: `CPU${verSuffix}`, tone: 'cpu' }
  }

  const tabs: Array<{ id: SettingsTabId; label: string }> = [
    { id: 'general', label: zh ? '常规与外观' : ja ? '一般と外観' : ko ? '일반 및 외관' : 'General' },
    ...(!editOnlyMode ? [{ id: 'tela' as const, label: zh ? '引擎与模型' : 'Engines & Models' }] : []),
    { id: 'shortcuts', label: zh ? '快捷键' : ja ? 'ショートカット' : ko ? '단축키' : 'Shortcuts' },
    { id: 'ai', label: zh ? 'AI 与代理' : ja ? 'AI とエージェント' : ko ? 'AI 및 에이전트' : 'AI & Agents' },
    { id: 'models', label: zh ? '本地模型' : ja ? 'ローカルモデル' : ko ? '로컬 모델' : 'Local Models' },
    { id: 'fonts', label: zh ? '字体管理' : ja ? 'フォント管理' : ko ? '글꼴 관리' : 'Fonts' },
    { id: 'updates', label: zh ? '更新与关于' : ja ? 'アップデートと情報' : ko ? '업데이트 및 정보' : 'Updates' }
  ]

  const renderModelCard = (item: ModelListItem): React.ReactElement => {
    const liveProg = modelProgressMap[item.id] ?? item.downloading
    const isQueued = liveProg?.state === 'queued'
    const isDownloading = liveProg?.state === 'downloading' || liveProg?.state === 'verifying' || isQueued
    const isPaused = liveProg?.state === 'paused'
    const isError = liveProg?.state === 'error'
    const pct = Math.max(0, Math.min(100, Math.round((liveProg?.progress ?? 0) * 100)))
    const sizeText = item.installed && item.bytesOnDisk ? formatBytesHuman(item.bytesOnDisk) : `~${formatBytesHuman(item.approxBytes)}`

    return (
      <div key={item.id} className={`model-card ${item.active ? 'is-active' : item.installed ? 'is-installed' : ''}`}>
        <div className="model-card-top">
          <div style={{ minWidth: 0 }}>
            <div className="model-card-title-row">
              <span className="model-card-name">{item.name}</span>
              {Array.isArray(item.bundleFiles) && item.bundleFiles.length > 0 && (
                <span
                  className="model-badge is-bundle mono"
                  data-testid={`model-bundle-badge-${item.id}`}
                >
                  Bundle · {item.bundleFiles.length} files
                </span>
              )}
              {item.recommended && (
                <span className="model-badge is-rec">{zh ? '推荐' : ja ? '推奨' : ko ? '추천' : 'Recommended'}</span>
              )}
              {item.active && (
                <span className="model-badge is-active">{zh ? '当前默认' : ja ? '使用中' : ko ? '사용 중' : 'Active'}</span>
              )}
              {item.installed && !item.active && (
                <span className="model-badge is-installed">{zh ? '已安装' : ja ? '導入済み' : ko ? '설치됨' : 'Installed'}</span>
              )}
              {isPaused && (
                <span className="model-badge" style={{ color: 'var(--amber)', borderColor: 'var(--amber)' }}>
                  {zh ? `已暂停 ${pct}%` : `Paused ${pct}%`}
                </span>
              )}
              {item.license && (
                <span
                  className="model-badge"
                  title={item.licenseUrl ? `${item.license} — ${item.licenseUrl}` : item.license}
                >
                  {item.license}
                </span>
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
              <>
                <button type="button" className="tool-btn" onClick={() => void handleModelPause(item.id)}>
                  {zh ? '暂停' : 'Pause'}
                </button>
                <button type="button" className="tool-btn" onClick={() => void handleModelCancel(item.id)}>
                  {zh ? '取消' : 'Cancel'}
                </button>
              </>
            ) : isPaused ? (
              <>
                <button type="button" className="pill-btn active" onClick={() => void handleModelResume(item.id)}>
                  {zh ? '继续' : 'Resume'}
                </button>
                <button type="button" className="tool-btn" onClick={() => void handleModelCancel(item.id)}>
                  {zh ? '取消' : 'Cancel'}
                </button>
              </>
            ) : isError && !item.installed ? (
              <>
                <button type="button" className="pill-btn prominent" onClick={() => void handleModelResume(item.id)}>
                  {zh ? '重试续传' : 'Retry'}
                </button>
                <button type="button" className="tool-btn" onClick={() => void handleModelCancel(item.id)}>
                  {zh ? '取消' : 'Cancel'}
                </button>
              </>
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
                  {Array.isArray(item.bundleFiles) && item.bundleFiles.length > 0
                    ? zh
                      ? '一键下载整包'
                      : 'Download Bundle'
                    : zh
                      ? '下载'
                      : 'Download'}
                </button>
                {(!item.bundleFiles || item.bundleFiles.length === 0) && (
                  <button
                    type="button"
                    className="tool-btn"
                    disabled={modelBusyId === item.id}
                    onClick={() => void handleModelImport(item.id)}
                    title={zh ? '导入本地已有的 .bin / .onnx 模型文件' : 'Import local .bin / .onnx model file'}
                  >
                    {zh ? '导入本地' : 'Import'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        {(isDownloading || isPaused) && liveProg && (
          <div className="model-progress-wrap">
            <div className="export-progress-track">
              <div
                className="export-progress-fill"
                style={{
                  width: `${Math.max(3, pct)}%`,
                  background: isPaused ? 'var(--amber)' : undefined
                }}
              />
            </div>
            <div className="model-progress-meta mono">
              <span>
                {liveProg.state === 'verifying'
                  ? zh
                    ? '校验 SHA-256 中…'
                    : 'Verifying SHA-256…'
                  : liveProg.state === 'queued'
                    ? zh
                      ? '排队等待中…'
                      : 'Queued…'
                    : isPaused
                      ? zh
                        ? `已暂停 · ${pct}% · ${formatBytesHuman(liveProg.downloadedBytes)} / ${formatBytesHuman(liveProg.totalBytes)}`
                        : `Paused · ${pct}% · ${formatBytesHuman(liveProg.downloadedBytes)} / ${formatBytesHuman(liveProg.totalBytes)}`
                      : `${pct}% · ${formatBytesHuman(liveProg.downloadedBytes)} / ${formatBytesHuman(liveProg.totalBytes)}`}
              </span>
              {!isPaused && liveProg.speedBps > 0 && (
                <span>
                  {formatBytesHuman(liveProg.speedBps)}/s
                  {liveProg.etaSec && liveProg.etaSec > 0 ? ` · ETA ${liveProg.etaSec}s` : ''}
                </span>
              )}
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
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>{tr.settingsSubtitle}</div>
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
                        <div className="settings-lang-en">
                          {opt.englishName}
                          {opt.studioFallbackEnglish && (
                            <span style={{ marginLeft: 5, fontSize: 9.5, color: 'var(--amber)' }}>
                              · {opt.studioFallbackNotice?.[zh ? 'zh-CN' : 'en'] || 'Partial EN'}
                            </span>
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">{zh ? '界面密度与工作流模式' : 'Interface Density & Workflow Mode'}</div>
                <div className="settings-toggle-row">
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{zh ? '界面密度' : 'UI Density'}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '标准模式适合 1920px+ 大屏，紧凑模式在 1280px 笔记本屏幕下释放更多工作区' : 'Standard for wide displays, Compact for 1280px laptop screens'}
                    </div>
                  </div>
                  <div className="settings-seg-group">
                    <button
                      type="button"
                      data-testid="settings-density-comfortable"
                      className={`pill-btn ${uiDensity === 'comfortable' ? 'active' : ''}`}
                      onClick={() => onChangeUiDensity?.('comfortable')}
                    >
                      {zh ? '标准' : 'Standard'}
                    </button>
                    <button
                      type="button"
                      data-testid="settings-density-compact"
                      className={`pill-btn ${uiDensity === 'compact' ? 'active' : ''}`}
                      onClick={() => onChangeUiDensity?.('compact')}
                    >
                      {zh ? '紧凑' : 'Compact'}
                    </button>
                  </div>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{zh ? '仅剪辑模式（隐藏 AI 阶段）' : 'Edit-Only Mode (Hide AI Stages)'}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '侧栏仅保留 开始 / 剪辑 / 交付，完全不检测也不加载 Tela 运行时' : 'Show only Start / Edit / Deliver in the sidebar and never load Tela runtime'}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-edit-only-toggle"
                    className={`pill-btn ${editOnlyMode ? 'active' : ''}`}
                    onClick={() => onToggleEditOnlyMode?.(!editOnlyMode)}
                  >
                    {editOnlyMode ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{zh ? '启动时默认进入剪辑阶段' : 'Start directly in Edit stage'}</div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh ? '关闭时启动默认进入「开始」启动台；开启后直接打开时间线剪辑台' : 'Off: open Start launcher (default). On: launch straight into Edit timeline.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-default-edit-toggle"
                    className={`pill-btn ${defaultStartInEdit ? 'active' : ''}`}
                    onClick={() => onToggleDefaultStartInEdit?.(!defaultStartInEdit)}
                  >
                    {defaultStartInEdit ? 'ON' : 'OFF'}
                  </button>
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
                      {zh ? `隐藏顶部 Magic AI 与自动剪辑按钮，保持纯净手动剪辑台（${cmdKLabel} 仍可用）` : 'Hide Magic AI & Auto-Edit from titlebar for a minimal manual workspace'}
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

                <div className="settings-toggle-row" style={{ marginTop: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>
                      {zh ? '显示性能信息（渲染耗时 / 端口）' : 'Show performance info (render time / port)'}
                    </div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh
                        ? '在预览区与底部状态栏显示渲染后端、单帧耗时与 MCP 端口号，便于排障；默认隐藏'
                        : 'Show preview backend, per-frame render time and MCP port in the viewer and status bar. Hidden by default.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-show-perf-toggle"
                    aria-pressed={showPerfInfo}
                    className={`pill-btn ${showPerfInfo ? 'active' : ''}`}
                    onClick={() => saveShowPerfInfo(!showPerfInfo)}
                  >
                    {showPerfInfo ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="settings-toggle-row" style={{ marginTop: 8 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>
                      {zh ? '媒体代理 (4K 流畅拖动)' : 'Media Proxy (Smooth 4K Scrubbing)'}
                    </div>
                    <div className="settings-hint" style={{ marginTop: 2 }}>
                      {zh
                        ? '为高码率 4K/HDR 素材自动生成轻量化代理文件，提升时间轴拖拽与多轨回放流畅度'
                        : 'Use lightweight proxy clips during timeline scrubbing and preview playback'}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-proxy-toggle"
                    className={`pill-btn ${proxyEnabled ? 'active' : ''}`}
                    onClick={() => onToggleProxy?.(!proxyEnabled)}
                  >
                    {proxyEnabled ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    data-testid="settings-proxy-build"
                    className="tool-btn"
                    disabled={proxyBusy}
                    onClick={() => {
                      setProxyBusy(true)
                      void window.directCut
                        ?.callMcpTool?.('manage_proxies', { action: 'build', async: true })
                        .then((res) => {
                          setProxyStatusMsg(
                            res?.ok
                              ? zh
                                ? '代理任务已开始 / 已就绪'
                                : 'Proxy build started / ready'
                              : res?.error || (zh ? '代理生成失败' : 'Proxy build failed')
                          )
                        })
                        .finally(() => setProxyBusy(false))
                    }}
                  >
                    {proxyBusy ? '…' : zh ? '生成工程代理' : 'Build Proxies'}
                  </button>
                  <button
                    type="button"
                    data-testid="settings-proxy-purge"
                    className="tool-btn"
                    disabled={proxyBusy}
                    onClick={() => {
                      setProxyBusy(true)
                      void window.directCut
                        ?.callMcpTool?.('manage_proxies', { action: 'purge' })
                        .then((res) => {
                          setProxyStatusMsg(
                            res?.ok
                              ? zh
                                ? '已清理代理缓存'
                                : 'Proxy cache purged'
                              : res?.error || (zh ? '清理失败' : 'Purge failed')
                          )
                        })
                        .finally(() => setProxyBusy(false))
                    }}
                  >
                    {zh ? '清理代理缓存' : 'Purge Proxy Cache'}
                  </button>
                  {proxyStatusMsg && (
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                      {proxyStatusMsg}
                    </span>
                  )}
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
                <div className="settings-hint" style={{ marginTop: 8, lineHeight: 1.5 }}>
                  {zh
                    ? '许可分离声明：安装包不内置任何 AI 模型权重或 ONNX Runtime；以下模型均由您按需下载至本地并各自受其上游独立协议约束，不属于 DirectCut 软件开源协议范围。'
                    : ja
                      ? 'ライセンス分離に関するご注意：インストーラーには AI モデル重みおよび ONNX Runtime を一切同梱していません。以下の各モデルは必要時にオンデマンド取得され、DirectCut 本体のソフトウェアライセンスとは独立した各上流ライセンスが適用されます。'
                      : ko
                        ? '라이선스 분리 고지: 설치 파일에는 AI 모델 가중치 및 ONNX Runtime이 포함되지 않습니다. 아래 모델은 필요 시 사용자가 온디맨드로 내려받으며, DirectCut 소프트웨어 라이선스와 독립된 각 상류 라이선스를 따릅니다.'
                        : 'License Separation: Installers bundle zero AI weights or ONNX Runtime binaries. Models below are downloaded on demand and remain governed by their respective upstream licenses, separate from DirectCut.'}
                </div>
              </div>
            </>
          )}

          {activeTab === 'tela' && (
            <TelaEngineSettingsTabs
              language={language}
              initialSubTab={initialTelaSubTab}
              initialPackId={initialPackId}
              onToast={onToast}
              onStatusChange={onTelaStatusChange}
              onOpenLocalModels={() => setActiveTab('models')}
            />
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
                <ShortcutEditableGroups
                  groups={filteredShortcuts}
                  bindings={bindings}
                  recordingId={recordingId}
                  setRecordingId={setRecordingId}
                  language={language}
                />
              </div>
            </div>
          )}

          {activeTab === 'ai' && (
            <>
              <div className="settings-section" data-testid="settings-magic-ai-section">
                <div className="section-label">{zh ? `Magic AI 编排器通道（${cmdKLabel} › >）` : `Magic AI Orchestrator (${cmdKLabel} › >)`}</div>
                <div className="settings-hint">
                  {zh
                    ? `统一通过 ${cmdKLabel} 输入 ">" 唤起 Magic AI；在此配置模型通道、API 端点与 Draft 审阅策略`
                    : `Trigger Magic AI via ${cmdKLabel} with ">" prefix; configure provider, API endpoint & Draft review here`}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 8 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                    <span>{zh ? '推理通道 (Provider)' : 'Provider'}</span>
                    <select
                      className="inspector-select"
                      value={magicCfg.provider}
                      onChange={(e) => setMagicCfg((c) => ({ ...c, provider: e.target.value as MagicProviderKind }))}
                    >
                      <option value="auto">{zh ? '自动选择 (Auto)' : 'Auto'}</option>
                      <option value="fastpath">{zh ? '本地 Fastpath（零延迟）' : 'Local Fastpath'}</option>
                      <option value="claude-cli">Claude CLI</option>
                      <option value="codex-cli">Codex CLI</option>
                      <option value="ollama">Ollama (Local)</option>
                      <option value="lmstudio">LM Studio (Local)</option>
                      <option value="openai">OpenAI Compatible API</option>
                      <option value="anthropic">Anthropic API</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                    <span>{zh ? '默认思考深度' : 'Default Effort'}</span>
                    <select
                      className="inspector-select"
                      value={magicCfg.effort || 'medium'}
                      onChange={(e) => setMagicCfg((c) => ({ ...c, effort: e.target.value as MagicEffort }))}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                    <span>Base URL</span>
                    <input
                      type="text"
                      className="inspector-input mono"
                      placeholder="http://127.0.0.1:11434/v1"
                      value={magicCfg.baseUrl}
                      onChange={(e) => setMagicCfg((c) => ({ ...c, baseUrl: e.target.value }))}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: 'var(--text-dim)' }}>
                    <span>{zh ? '模型名 (Model)' : 'Model'}</span>
                    <input
                      type="text"
                      className="inspector-input mono"
                      placeholder="gpt-5 / claude / qwen2.5:14b"
                      value={magicCfg.model}
                      onChange={(e) => setMagicCfg((c) => ({ ...c, model: e.target.value }))}
                    />
                  </label>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                  <input
                    type="password"
                    className="inspector-input mono"
                    style={{ flex: 1 }}
                    placeholder={zh ? 'API Key（本地 Fastpath / CLI / Ollama 可留空）' : 'API Key (optional for Fastpath / CLI / Ollama)'}
                    value={magicCfg.apiKey}
                    onChange={(e) => setMagicCfg((c) => ({ ...c, apiKey: e.target.value }))}
                  />
                  <button
                    type="button"
                    className={`pill-btn ${magicCfg.previewInDraft ? 'active' : ''}`}
                    onClick={() => setMagicCfg((c) => ({ ...c, previewInDraft: !c.previewInDraft }))}
                  >
                    {zh ? 'Draft 沙箱审阅' : 'Draft Review'}: {magicCfg.previewInDraft ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    className="pill-btn prominent"
                    disabled={magicSaving}
                    onClick={async () => {
                      setMagicSaving(true)
                      try {
                        const updated = await window.directCut?.setMagicConfig?.(magicCfg)
                        if (updated) setMagicCfg(updated)
                        onToast?.(zh ? 'Magic AI 通道配置已保存' : 'Magic AI configuration saved', 2200)
                      } finally {
                        setMagicSaving(false)
                      }
                    }}
                  >
                    {magicSaving ? '…' : zh ? '保存通道配置' : 'Save Magic Config'}
                  </button>
                </div>
              </div>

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
                <div className="section-label">
                  {zh ? '⚡ ONNX 推理硬件加速' : '⚡ ONNX Inference Hardware Acceleration'}
                </div>
                {(() => {
                  const epBadge = formatEpBadgeLabel(onnxEpStatus)
                  const epPref = onnxEpStatus?.epPreference || modelsSnap?.onnxRuntime?.epPreference || 'auto'
                  const availList =
                    onnxEpStatus?.availableProviders && onnxEpStatus.availableProviders.length > 0
                      ? onnxEpStatus.availableProviders
                      : modelsSnap?.onnxRuntime?.availableProviders ?? ['cpu']
                  return (
                    <div className="onnx-ep-panel">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span
                            data-testid="onnx-ep-badge"
                            className={`onnx-ep-badge mono ${epBadge.tone === 'gpu' ? 'is-gpu' : 'is-cpu'}`}
                          >
                            ⚡ {epBadge.text}
                          </span>
                          {onnxEpStatus?.lastSessionEp && (
                            <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                              {zh ? `最近会话: ${onnxEpStatus.lastSessionEp.toUpperCase()}` : `Last EP: ${onnxEpStatus.lastSessionEp.toUpperCase()}`}
                            </span>
                          )}
                        </div>
                        <div className="settings-hint mono" style={{ marginTop: 4 }}>
                          {zh
                            ? `可用后端：${availList.map((p) => p.toUpperCase()).join(' / ')} · SlimSAM/Spleeter 在 DirectML GPU 下可达 16–49× 加速`
                            : `Providers: ${availList.map((p) => p.toUpperCase()).join(' / ')} · DirectML GPU accelerates SlimSAM & Spleeter up to 16–49×`}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <select
                          data-testid="onnx-ep-select"
                          className="search-box mono"
                          style={{ margin: 0, height: 26, fontSize: 11, minWidth: 138 }}
                          value={epPref}
                          disabled={onnxEpBusy}
                          aria-label={zh ? 'ONNX 推理加速后端' : 'ONNX Execution Provider'}
                          onChange={(e) => void handleChangeOnnxEp(e.target.value)}
                        >
                          <option value="auto">{zh ? 'Auto (优先 GPU)' : 'Auto (Prefer GPU)'}</option>
                          <option value="directml">DirectML GPU</option>
                          <option value="cuda">CUDA GPU</option>
                          <option value="cpu">CPU Only</option>
                        </select>
                      </div>
                    </div>
                  )
                })()}
              </div>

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
                <div className="settings-hint" style={{ marginTop: 8, lineHeight: 1.5 }}>
                  {zh
                    ? '许可分离声明：安装包不内置任何 AI 模型权重或 ONNX Runtime；以下模型均由您按需下载至本地并各自受其上游独立协议约束，不属于 DirectCut 软件开源协议范围。'
                    : ja
                      ? 'ライセンス分離に関するご注意：インストーラーには AI モデル重みおよび ONNX Runtime を一切同梱していません。以下の各モデルは必要時にオンデマンド取得され、DirectCut 本体のソフトウェアライセンスとは独立した各上流ライセンスが適用されます。'
                      : ko
                        ? '라이선스 분리 고지: 설치 파일에는 AI 모델 가중치 및 ONNX Runtime이 포함되지 않습니다. 아래 모델은 필요 시 사용자가 온디맨드로 내려받으며, DirectCut 소프트웨어 라이선스와 독립된 각 상류 라이선스를 따릅니다.'
                        : 'License Separation: Installers bundle zero AI weights or ONNX Runtime binaries. Models below are downloaded on demand and remain governed by their respective upstream licenses, separate from DirectCut.'}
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
                <div className="settings-hint" style={{ marginTop: 8, lineHeight: 1.5 }}>
                  {zh
                    ? '许可分离声明：安装包不内置任何 AI 模型权重或 ONNX Runtime；以下模型均由您按需下载至本地并各自受其上游独立协议约束，不属于 DirectCut 软件开源协议范围。'
                    : ja
                      ? 'ライセンス分離に関するご注意：インストーラーには AI モデル重みおよび ONNX Runtime を一切同梱していません。以下の各モデルは必要時にオンデマンド取得され、DirectCut 本体のソフトウェアライセンスとは独立した各上流ライセンスが適用されます。'
                      : ko
                        ? '라이선스 분리 고지: 설치 파일에는 AI 모델 가중치 및 ONNX Runtime이 포함되지 않습니다. 아래 모델은 필요 시 사용자가 온디맨드로 내려받으며, DirectCut 소프트웨어 라이선스와 독립된 각 상류 라이선스를 따릅니다.'
                        : 'License Separation: Installers bundle zero AI weights or ONNX Runtime binaries. Models below are downloaded on demand and remain governed by their respective upstream licenses, separate from DirectCut.'}
                </div>
              </div>

              <div className="settings-section" data-testid="local-models-download-manager">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <div className="section-label" style={{ margin: 0 }}>
                      {zh ? '本地模型下载管理' : 'Model Download Manager'}
                    </div>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>
                      {zh
                        ? `进行中 ${modelQueue?.activeCount ?? 0} · 排队 ${modelQueue?.queuedCount ?? 0} · 已暂停 ${modelQueue?.pausedCount ?? 0} · 失败 ${modelQueue?.failedCount ?? 0}`
                        : `Active ${modelQueue?.activeCount ?? 0} · Queued ${modelQueue?.queuedCount ?? 0} · Paused ${modelQueue?.pausedCount ?? 0} · Failed ${modelQueue?.failedCount ?? 0}`}
                      {(modelQueue?.aggregateSpeedBytesPerSec ?? 0) > 0
                        ? ` · ${formatBytesHuman(modelQueue!.aggregateSpeedBytesPerSec)}/s`
                        : ''}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      data-testid="btn-models-pause-all"
                      className="tool-btn"
                      disabled={((modelQueue?.activeCount ?? 0) + (modelQueue?.queuedCount ?? 0)) === 0}
                      onClick={() => void handleModelPause()}
                    >
                      {zh ? '全部暂停' : 'Pause All'}
                    </button>
                    <button
                      type="button"
                      data-testid="btn-models-resume-all"
                      className="tool-btn"
                      disabled={((modelQueue?.pausedCount ?? 0) + (modelQueue?.failedCount ?? 0)) === 0}
                      onClick={() => void handleModelResume()}
                    >
                      {zh ? '全部继续' : 'Resume All'}
                    </button>
                    <button
                      type="button"
                      data-testid="btn-models-cancel-all"
                      className="tool-btn"
                      disabled={
                        ((modelQueue?.activeCount ?? 0) +
                          (modelQueue?.queuedCount ?? 0) +
                          (modelQueue?.pausedCount ?? 0)) === 0
                      }
                      onClick={() => void handleModelCancelAll()}
                    >
                      {zh ? '全部取消' : 'Cancel All'}
                    </button>
                    <button
                      type="button"
                      data-testid="btn-models-clear-finished"
                      className="tool-btn"
                      disabled={
                        !(modelQueue?.tasks ?? []).some(
                          (t) => t.state === 'completed' || t.state === 'cancelled' || t.state === 'failed'
                        )
                      }
                      onClick={() => void handleModelClearFinished()}
                    >
                      {zh ? '清除已完成' : 'Clear Done'}
                    </button>
                  </div>
                </div>
                <div className="settings-hint" style={{ marginTop: 4 }}>
                  {zh
                    ? '已启用 HTTP Range 分块并发与 .part 断点续传：暂停、切换官方/HF-Mirror 镜像源或重启软件后均可直接续传，SHA-256 校验失败自动清理损坏临时文件。'
                    : 'HTTP Range chunked resume enabled: pause, switch Official/HF-Mirror, or restart to resume from .part files; corrupted partials are purged on SHA-256 mismatch.'}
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
                  {zh
                    ? '交互式抠图 / 视觉 / 人脸 / 超分模型 (ONNX Runtime)'
                    : 'Interactive Matting / Vision / Face / Super-Res (ONNX Runtime)'}
                </div>
                <div className="models-card-list">
                  {(modelsSnap?.items ?? [])
                    .filter(
                      (m) =>
                        m.kind === 'interactive_matte_onnx' ||
                        m.kind === 'matting_onnx' ||
                        m.kind === 'enhance_onnx' ||
                        m.kind === 'face_onnx' ||
                        m.kind === 'vision_onnx' ||
                        m.kind === 'aesthetic_onnx' ||
                        m.kind === 'vad_onnx'
                    )
                    .map(renderModelCard)}
                </div>
              </div>

              <div className="settings-section">
                <div className="section-label">
                  {zh
                    ? '神经人声分离 / 神经 TTS 与零样本声音克隆 (ONNX Runtime)'
                    : 'Neural Stem Separation / Neural TTS & Zero-Shot Cloning (ONNX Runtime)'}
                </div>
                <div className="models-card-list">
                  {(modelsSnap?.items ?? [])
                    .filter(
                      (m) =>
                        m.kind === 'stem_onnx' ||
                        m.kind === 'audio_sep_onnx' ||
                        m.kind === 'tts_onnx' ||
                        m.kind === 'tts_clone_onnx'
                    )
                    .map(renderModelCard)}
                </div>
              </div>
            </>
          )}

          {activeTab === 'fonts' && (
            <FontSettingsTab language={language} onToast={onToast} />
          )}

          {activeTab === 'updates' && (
            <>
              <div className="settings-section">
                <div className="section-label">{zh ? '版本与自动更新' : 'Software Updates'}</div>
                <div className="settings-update-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        DirectCut <span className="mono">v{updater?.currentVersion || MCP_SSOT_VERSION}</span>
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
                <div className="section-label">{zh ? '开源许可与引擎致谢' : ja ? 'ライセンス・エンジン表記' : ko ? '라이선스 및 엔진 정보' : 'About & Open-Source Attribution'}</div>
                <div className="settings-hint" style={{ lineHeight: 1.55 }}>
                  {zh
                    ? 'DirectCut 桌面核心基于 C++20、wgpu-native WGSL GPU 合成器、WASAPI 音频引擎与 FFmpeg 9.1（GNU LGPL v3.0 动态链接许可）构建，主程序遵循 GPL-3.0-or-later（开源版）/ 商业双许可。'
                    : ja
                      ? 'DirectCut は C++20、wgpu-native WGSL GPU コンポジタ、ネイティブオーディオエンジン、および GNU LGPL v3.0 で動的リンクされた FFmpeg 9.1 を基盤として構築されており、本体コードは GPL-3.0-or-later / 商用デュアルライセンスで提供されます。'
                      : ko
                        ? 'DirectCut 데스크톱 코어는 C++20, wgpu-native WGSL GPU 합성기, 네이티브 오디오 엔진 및 GNU LGPL v3.0으로 동적 링크된 FFmpeg 9.1 기반으로 구축되었으며, 본체는 GPL-3.0-or-later / 상업용 듀얼 라이선스를 따릅니다.'
                        : 'DirectCut is built with C++20, wgpu-native WGSL GPU compositor, native audio engine, and FFmpeg 9.1 dynamically linked under GNU LGPL v3.0. Core software is licensed under GPL-3.0-or-later OR Commercial.'}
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
                    {zh ? '查看关于与 FFmpeg LGPL 致谢' : ja ? 'DirectCut と FFmpeg LGPL について' : ko ? 'DirectCut 및 FFmpeg LGPL 정보' : 'About DirectCut & FFmpeg LGPL'}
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
