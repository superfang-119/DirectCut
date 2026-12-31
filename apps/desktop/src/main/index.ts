// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import './uvPoolInit'
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, protocol, screen, session, shell, type MenuItemConstructorOptions } from 'electron'
import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { createReadStream, existsSync, mkdirSync, promises as fsp, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, extname, join, resolve } from 'path'
import { Readable } from 'stream'
import {
  connectAgentClient,
  disconnectAgentClient,
  getAgentClientsStatus,
  locateCliBinary,
  type AgentClientId
} from './agentConnect'
import { DesktopExportQueue, type ExportQueueJob } from './exportQueue'
import {
  DesktopMcpServer,
  resolveAgentColor,
  type DesktopMcpToolDelegate,
  type MagicGhostClip,
  type MagicShowOp,
  type MagicShowPlan,
  type MagicStageEvent,
  type McpServerStatus,
  type SwarmEvent
} from './mcpServer'
import { createDesktopMcpBridge, type DesktopMcpRendererResponse } from './mcpDesktopBridge'
import { ProjectSaveCoordinator } from './projectFileSave'
import { enqueueRendererProjectSync, projectSyncGate } from './projectSyncGate'
import { CapcutCryptoConfigStore, injectCapcutCryptoExportConfig } from './capcutCryptoConfig'
import { queryGpuLiveMetrics } from './gpuLiveTelemetry'
import { buildProductionContentSecurityPolicy, isAllowedMainWindowNavigation } from './navigationPolicy'
import { pathToFileURL } from 'node:url'
import { ImageHistoryStore } from './imageHistoryStore'
import { sanitizeImageHistoryEntry } from '../shared/imageHistoryModel'
import { VideoHistoryStore } from './videoHistoryStore'
import { sanitizeVideoHistoryEntry } from '../shared/videoHistoryModel'
import { BRAND_NAME, getBrandEnv, isBrandEnvTrue, isCapCutProjectFilePath, isSupportedProjectFilePath } from '../shared/brand'
import { classifyProjectLoadError, type PreviewBackendLabel } from '../shared/mcpBridgeHelpers'
import { MCP_SSOT_TOOL_COUNT, MCP_SSOT_VERSION } from '../shared/mcpGeneratedCatalog'
import { extractMcpToolPayload } from '../shared/magicLoopHelpers'
import { computeProjectVersionKey, getDesktopVersionStore } from './versionStore'
import {
  abortMagic,
  commitMagicDraft,
  detectLocalModels,
  discardMagicDraft,
  launchMagicCliLogin,
  loadMagicConfig,
  runMagicPrompt,
  saveMagicConfig,
  type MagicConfig,
  type MagicDispatchCallbacks,
  type MagicRunRequest
} from './magicOrchestrator'
import { listCaseLibrary, loadCaseTemplate } from './caseLibrary'
import {
  DesktopFolderWatcher,
  isSupportedMediaFilePath,
  scanMediaFilesInDiskDir,
  type DiskFolderChangedEvent,
  type WatchedFolderDescriptor
} from './folderWatcher'
import { BUILTIN_MODEL_CATALOG, DesktopModelManager, type ModelDownloadProgress, type ModelMirrorMode } from './modelManager'
import { FontManager } from './fontManager'
import type { FontDownloadProgress, FontMirrorMode, FontPackId } from '../shared/fontCatalogTypes'
import {
  ensureNativeAddonAsync,
  getEngineStatus,
  getEngineStatusAsync,
  getNativeAddon,
  getOnnxRuntimeStatusSafe,
  isNativeProjectPristine,
  listFxPackagesSafe,
  markNativeProjectTouched,
  reloadFxPackagesSafe,
  runFxPackageFixturesSafe,
  setOnnxExecutionProviderSafe,
  shutdownNativeEngine,
  trackInteractiveMattePointsSafe
} from './nativeBridge'
import { DesktopUpdater, type UpdaterStatus } from './updater'
import { queryDiskSpace } from './telaDownloadEngine'
import { TelaEngineManager } from './telaEngineManager'
import { MusicStudioManager, resolveApolloModelPath, resolveBsroformerPaths, resolveHtdemucsModelPath, resolveYue2ExecutablePath } from './musicStudioManager'
import { VoiceStudioManager } from './voiceStudioManager'
import { MvPipelineManager } from './mvPipelineManager'
import { ForensicRepairManager } from './forensicRepairManager'
import type { Yue2ConfigPatch } from '../shared/musicStudioTypes'
import type {
  DownloadAuthorizationResult,
  DownloadProgressEvent,
  EngineStatusSnapshot,
  GpuHardwareProfile,
  LicenseSpec,
  ModelPresetId,
  ModelQuantVariant,
  TelaCudaVariant
} from '../shared/telaEngineTypes'
import type {
  AgentConfirmationResponseResult,
  AgentDownloadConfirmationRequest,
  TelaConfigPatch,
  TelaDownloadPacksRequest,
  TelaImportCustomModelRequest,
  TelaInstallVersionRequest
} from '../shared/telaIpcTypes'
import {
  buildUnifiedAgentMcpConfigs,
  callStudioTool,
  configureStudioBridge,
  getStudioMcpStatus,
  getStudioWorkspaceDir
} from './studio/studioBridge'
import { configureAgentHost, detectAllAgentHosts, installHostSkills } from './studio/mcpHosts'
import { cancelByoaDirectorTurn, discoverLocalByoaAgents, runByoaDirectorTurn } from './studio/byoaAgents'
import { getSharedDirectorNoteStore } from './directorNoteStore'
import { getSharedGpuSerialMutex } from './gpuSerialMutex'
import { getSharedRenderEtaPredictor } from './renderEtaPredictor'
import { getSharedSpendDeskManager } from './spendDeskManager'
import { explainRenderFailure, type FailureExplainLang } from '../shared/renderFailureExplainer'
import type { RenderEtaRequest, SpendPolicy } from '../shared/spendDeskTypes'
import { buildCrewInboxItems, getSharedAgentCrewManager } from './studio/agentCrewManager'
import { getSharedCrewMemoryStore } from './studio/crewMemoryStore'
import type { CrewMemoryScope, CrewPresetId, CrewSendPromptOptions } from '../shared/agentCrewTypes'
import type { CrewSpawnDeskOptions, DirectorNoteInput, DirectorNoteStatus } from '../shared/agentCrewTypes'
import {
  applyScreencastCommandLineSwitches,
  attachNativeScreencast,
  getScreencastConfig,
  type NativeScreencastRecorder
} from './screencastRecorder'

let mainWin: BrowserWindow | null = null
let screencastRecorder: NativeScreencastRecorder | null = null
let mcpServer: DesktopMcpServer | null = null
let exportQueue: DesktopExportQueue | null = null
let desktopUpdater: DesktopUpdater | null = null
let modelManager: DesktopModelManager | null = null
let fontManager: FontManager | null = null
let telaEngineManager: TelaEngineManager | null = null
let musicStudioManager: MusicStudioManager | null = null
let voiceStudioManager: VoiceStudioManager | null = null
let mvPipelineManager: MvPipelineManager | null = null
let forensicRepairManager: ForensicRepairManager | null = null
let folderWatcher: DesktopFolderWatcher | null = null
let mcpDesktopBridge: ReturnType<typeof createDesktopMcpBridge> | null = null
const projectSaveCoordinator = new ProjectSaveCoordinator()
let desktopToolDelegate: DesktopMcpToolDelegate | null = null
let forceClosingWindow = false
let quitPromptInFlight = false
let dirtyState: { hasDirty: boolean; dirtyTitles: string[] } = { hasDirty: false, dirtyTitles: [] }
let pendingSaveAllResolve: ((ok: boolean) => void) | null = null
const pendingExternalRoomFiles: string[] = []
const pendingStartupRoomWaitPaths: string[] = []
const pendingExternalMediaFiles: string[] = []
let pendingStartupSeekSec: number | null = null
let pendingScrubTest = false

export interface StartupActionPayload {
  roomFiles: string[]
  /** Read-only snapshot of `.room` paths being opened by `useProjectTabs`, used to synchronize `--seek` / `--scrub-test` */
  pendingRoomPaths?: string[]
  mediaFiles: string[]
  seekSec: number | null
  scrubTest: boolean
}

function isRoomFilePath(p: string): boolean {
  if (!p || typeof p !== 'string') return false
  return isSupportedProjectFilePath(p)
}

function parseStartupCliArgs(argv: string[]): StartupActionPayload {
  const roomFiles: string[] = []
  const mediaFiles: string[] = []
  let seekSec: number | null = null
  let scrubTest = false

  const tryPushPath = (rawPath: string): void => {
    const cleaned = (rawPath || '').replace(/^["']|["']$/g, '').trim()
    if (!cleaned) return
    try {
      const abs = resolve(cleaned)
      if (!existsSync(abs) || !statSync(abs).isFile()) return
      if (isRoomFilePath(abs)) {
        if (!roomFiles.includes(abs)) roomFiles.push(abs)
      } else if (isSupportedMediaFilePath(abs)) {
        if (!mediaFiles.includes(abs)) mediaFiles.push(abs)
      }
    } catch {
      // ignore invalid path argument
    }
  }

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg) continue
    if (arg === '--scrub-test') {
      scrubTest = true
      continue
    }
    if (arg === '--open' && i + 1 < argv.length) {
      tryPushPath(argv[++i])
      continue
    }
    if (arg.startsWith('--open=')) {
      tryPushPath(arg.slice('--open='.length))
      continue
    }
    if (arg === '--seek' && i + 1 < argv.length) {
      const val = Number(argv[++i])
      if (Number.isFinite(val) && val >= 0) seekSec = val
      continue
    }
    if (arg.startsWith('--seek=')) {
      const val = Number(arg.slice('--seek='.length))
      if (Number.isFinite(val) && val >= 0) seekSec = val
      continue
    }
    if (arg.startsWith('-')) continue
    tryPushPath(arg)
  }

  return { roomFiles, mediaFiles, seekSec, scrubTest }
}

function queueOrSendStartupAction(payload: StartupActionPayload): void {
  const ready = Boolean(mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isLoading())
  if (ready) {
    for (const rf of payload.roomFiles) {
      mainWin!.webContents.send('project:open-external-file', rf)
    }
    if (payload.mediaFiles.length > 0 || payload.seekSec !== null || payload.scrubTest) {
      mainWin!.webContents.send('app:startup-action', {
        roomFiles: [],
        pendingRoomPaths: [...payload.roomFiles],
        mediaFiles: payload.mediaFiles,
        seekSec: payload.seekSec,
        scrubTest: payload.scrubTest
      })
    }
    return
  }
  for (const rf of payload.roomFiles) {
    if (!pendingExternalRoomFiles.includes(rf)) pendingExternalRoomFiles.push(rf)
    if (!pendingStartupRoomWaitPaths.includes(rf)) pendingStartupRoomWaitPaths.push(rf)
  }
  for (const mf of payload.mediaFiles) {
    if (!pendingExternalMediaFiles.includes(mf)) pendingExternalMediaFiles.push(mf)
  }
  if (payload.seekSec !== null) pendingStartupSeekSec = payload.seekSec
  if (payload.scrubTest) pendingScrubTest = true
}

function queueOrSendExternalFile(filePath: string): void {
  if (!filePath || !existsSync(filePath)) return
  const abs = resolve(filePath)
  if (isRoomFilePath(abs)) {
    queueOrSendStartupAction({ roomFiles: [abs], mediaFiles: [], seekSec: null, scrubTest: false })
  } else if (isSupportedMediaFilePath(abs)) {
    queueOrSendStartupAction({ roomFiles: [], mediaFiles: [abs], seekSec: null, scrubTest: false })
  }
}

function recoveryDir(): string {
  const dir = join(app.getPath('userData'), 'Recovery')
  mkdirSync(dir, { recursive: true })
  return dir
}

function sanitizeRecoveryId(tabId: string): string {
  return String(tabId || 'tab').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'tab'
}

interface ClosePromptText {
  title: string
  message: string
  detail: string
  save: string
  dontSave: string
  cancel: string
}

function getClosePromptStrings(lang: string | undefined, dirtyTitles: string[]): ClosePromptText {
  const names = dirtyTitles.slice(0, 3).join(', ') + (dirtyTitles.length > 3 ? ` (+${dirtyTitles.length - 3})` : '')
  switch (lang) {
    case 'zh':
      return {
        title: '保存未保存的更改？',
        message: dirtyTitles.length > 1 ? `有 ${dirtyTitles.length} 个工程尚未保存` : '当前工程有未保存的更改',
        detail: names ? `未保存项目：${names}。关闭前是否保存更改？` : '如果不保存，最近修改将丢失。',
        save: '保存并关闭',
        dontSave: '不保存',
        cancel: '取消'
      }
    case 'ja':
      return {
        title: '未保存の変更を保存しますか？',
        message: dirtyTitles.length > 1 ? `${dirtyTitles.length} 件のプロジェクトに未保存の変更があります` : '未保存の変更があります',
        detail: names || '保存せずに閉じると変更は失われます。',
        save: '保存して閉じる',
        dontSave: '保存しない',
        cancel: 'キャンセル'
      }
    case 'fr':
      return {
        title: 'Enregistrer les modifications ?',
        message: dirtyTitles.length > 1 ? `${dirtyTitles.length} projets contiennent des modifications non enregistrées` : 'Le projet contient des modifications non enregistrées',
        detail: names || 'Vos modifications seront perdues si vous fermez sans enregistrer.',
        save: 'Enregistrer',
        dontSave: 'Ne pas enregistrer',
        cancel: 'Annuler'
      }
    case 'de':
      return {
        title: 'Ungespeicherte Änderungen sichern?',
        message: dirtyTitles.length > 1 ? `${dirtyTitles.length} Projekte haben ungespeicherte Änderungen` : 'Es gibt ungespeicherte Änderungen',
        detail: names || 'Änderungen gehen verloren, wenn Sie ohne Speichern schließen.',
        save: 'Speichern',
        dontSave: 'Nicht speichern',
        cancel: 'Abbrechen'
      }
    case 'ko':
      return {
        title: '저장하지 않은 변경 사항을 저장할까요?',
        message: dirtyTitles.length > 1 ? `저장되지 않은 프로젝트 ${dirtyTitles.length}개가 있습니다` : '저장하지 않은 변경 사항이 있습니다',
        detail: names || '저장하지 않고 닫으면 변경 사항이 사라집니다.',
        save: '저장 후 닫기',
        dontSave: '저장 안 함',
        cancel: '취소'
      }
    default:
      return {
        title: 'Save unsaved changes?',
        message: dirtyTitles.length > 1 ? `${dirtyTitles.length} projects have unsaved changes` : 'You have unsaved changes',
        detail: names ? `Unsaved: ${names}. Save before closing?` : 'Your changes will be lost if you close without saving.',
        save: 'Save',
        dontSave: "Don't Save",
        cancel: 'Cancel'
      }
  }
}

// Single-instance lock:
// Always enforce for packaged desktop apps and whenever launched with a .room/.cutplay or media file,
// while allowing isolated unpackaged dev/test launches (e.g. `pnpm test:mcp` or `--scrub-test`) alongside an open user window.
const startupCli = parseStartupCliArgs(process.argv)
for (const f of startupCli.roomFiles) {
  pendingExternalRoomFiles.push(f)
  pendingStartupRoomWaitPaths.push(f)
}
for (const m of startupCli.mediaFiles) pendingExternalMediaFiles.push(m)
if (startupCli.seekSec !== null) pendingStartupSeekSec = startupCli.seekSec
if (startupCli.scrubTest) pendingScrubTest = true

const allowMultiInstance =
  startupCli.scrubTest ||
  isBrandEnvTrue('ALLOW_MULTI_INSTANCE') ||
  (!app.isPackaged && startupCli.roomFiles.length === 0 && startupCli.mediaFiles.length === 0)
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock && !allowMultiInstance) {
  app.quit()
}

app.on('second-instance', (_ev, argv) => {
  const parsed = parseStartupCliArgs(argv)
  if (mainWin && !mainWin.isDestroyed()) {
    if (mainWin.isMinimized()) mainWin.restore()
    mainWin.show()
    mainWin.focus()
  }
  queueOrSendStartupAction(parsed)
})

app.on('open-file', (ev, filePath) => {
  ev.preventDefault()
  queueOrSendExternalFile(filePath)
})

interface AppPrefs {
  language?: string
  theme?: string
  whisperBin?: string
  whisperModel?: string
  timeStyle?: 'timecode' | 'seconds'
  autoSave?: boolean
  hideMagic?: boolean
  editOnlyMode?: boolean
  editOnlyForcedByEnv?: boolean
  recentFiles?: string[]
  lastExportDir?: string
}

function isEditOnlyEnvEnabled(): boolean {
  return isBrandEnvTrue('EDIT_ONLY')
}

function appPrefsPath(): string {
  return join(app.getPath('userData'), 'app-settings.json')
}

let cachedAppPrefsRaw: AppPrefs | null = null

function loadAppPrefsRaw(): AppPrefs {
  if (cachedAppPrefsRaw) return { ...cachedAppPrefsRaw }
  try {
    const p = appPrefsPath()
    if (!existsSync(p)) {
      cachedAppPrefsRaw = {}
      return {}
    }
    const parsed = JSON.parse(readFileSync(p, 'utf-8')) as Record<string, unknown>
    const out: AppPrefs = {}
    if (typeof parsed.language === 'string' && parsed.language.trim()) out.language = parsed.language.trim()
    if (typeof parsed.theme === 'string' && parsed.theme.trim()) out.theme = parsed.theme.trim()
    if (typeof parsed.whisperBin === 'string') out.whisperBin = parsed.whisperBin.trim()
    if (typeof parsed.whisperModel === 'string') out.whisperModel = parsed.whisperModel.trim()
    if (parsed.timeStyle === 'timecode' || parsed.timeStyle === 'seconds') out.timeStyle = parsed.timeStyle
    if (typeof parsed.autoSave === 'boolean') out.autoSave = parsed.autoSave
    if (typeof parsed.hideMagic === 'boolean') out.hideMagic = parsed.hideMagic
    if (typeof parsed.editOnlyMode === 'boolean') out.editOnlyMode = parsed.editOnlyMode
    if (typeof parsed.lastExportDir === 'string') out.lastExportDir = parsed.lastExportDir.trim()
    if (Array.isArray(parsed.recentFiles)) {
      out.recentFiles = parsed.recentFiles.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 10)
    }
    cachedAppPrefsRaw = out
    return { ...out }
  } catch {
    return {}
  }
}

function loadAppPrefs(): AppPrefs {
  const out = loadAppPrefsRaw()
  if (isEditOnlyEnvEnabled()) {
    out.editOnlyMode = true
    out.editOnlyForcedByEnv = true
  }
  return out
}

function saveAppPrefs(patch: Partial<AppPrefs>): AppPrefs {
  const next: AppPrefs = { ...loadAppPrefsRaw() }
  if (typeof patch.language === 'string' && patch.language.trim()) next.language = patch.language.trim()
  if (typeof patch.theme === 'string' && patch.theme.trim()) next.theme = patch.theme.trim()
  if (typeof patch.whisperBin === 'string') next.whisperBin = patch.whisperBin.trim()
  if (typeof patch.whisperModel === 'string') next.whisperModel = patch.whisperModel.trim()
  if (patch.timeStyle === 'timecode' || patch.timeStyle === 'seconds') next.timeStyle = patch.timeStyle
  if (typeof patch.autoSave === 'boolean') next.autoSave = patch.autoSave
  if (typeof patch.hideMagic === 'boolean') next.hideMagic = patch.hideMagic
  if (typeof patch.editOnlyMode === 'boolean') next.editOnlyMode = patch.editOnlyMode
  if (typeof patch.lastExportDir === 'string') next.lastExportDir = patch.lastExportDir.trim()
  if (Array.isArray(patch.recentFiles)) {
    next.recentFiles = patch.recentFiles.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 10)
  }
  try {
    const p = appPrefsPath()
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf-8')
    renameSync(tmp, p)
  } catch {
    // ignore preference write failure in read-only environments
  }
  cachedAppPrefsRaw = { ...next }
  return next
}

let capcutCryptoConfigStoreInstance: CapcutCryptoConfigStore | null = null

function getCapcutCryptoConfigStore(): CapcutCryptoConfigStore {
  if (!capcutCryptoConfigStoreInstance) {
    capcutCryptoConfigStoreInstance = new CapcutCryptoConfigStore(join(app.getPath('userData'), 'capcut-crypto-config.json'))
  }
  return capcutCryptoConfigStoreInstance
}

function resolveDefaultJyDraftcAdapterPath(): string {
  const envAdapter = String(process.env.DIRECTCUT_JY_DRAFTC || '').trim()
  if (envAdapter && existsSync(envAdapter)) return resolve(envAdapter)
  const candidates = [
    resolve(process.resourcesPath, 'engines', 'jy-draftc', 'jy-draftc.exe'),
    resolve(app.getAppPath(), '..', '..', 'resources', 'engines', 'jy-draftc', 'jy-draftc.exe'),
    resolve(app.getAppPath(), '..', '..', '..', '..', 'resources', 'engines', 'jy-draftc', 'jy-draftc.exe'),
    resolve(__dirname, '..', '..', '..', '..', 'resources', 'engines', 'jy-draftc', 'jy-draftc.exe'),
    resolve(process.cwd(), 'resources', 'engines', 'jy-draftc', 'jy-draftc.exe')
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return ''
}

function capcutCryptoConfigPayload(cfg?: { engineDir: string; adapterPath: string }, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const store = getCapcutCryptoConfigStore()
  const current = cfg || store.load()
  return {
    ok: true,
    ...current,
    defaultAdapterPath: resolveDefaultJyDraftcAdapterPath(),
    configPath: store.getPath(),
    ...extra
  }
}

function recordRecentProject(filePath: string): void {
  if (!filePath || !isRoomFilePath(filePath)) return
  try {
    const abs = resolve(filePath)
    const prefs = loadAppPrefs()
    const norm = (s: string): string => (process.platform === 'win32' ? s.toLowerCase() : s)
    const next = [abs, ...(prefs.recentFiles ?? []).filter((p) => norm(p) !== norm(abs))].slice(0, 10)
    saveAppPrefs({ recentFiles: next })
    buildAndSetApplicationMenu()
  } catch {
    // ignore
  }
}

function locateAppIconPath(): string | undefined {
  const file = process.platform === 'win32' ? 'icon.ico' : process.platform === 'darwin' ? 'icon.icns' : 'icon.png'
  const candidates = [
    resolve(__dirname, '..', '..', 'build', file),
    resolve(__dirname, '..', '..', 'build', 'icon.png'),
    resolve(app.getAppPath(), 'build', file),
    resolve(app.getAppPath(), 'build', 'icon.png'),
    resolve(process.resourcesPath, file),
    resolve(process.resourcesPath, 'icon.png')
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return undefined
}

function sendMenuAction(action: string, payload?: unknown): void {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send('menu:action', { action, payload })
  }
}

function showAboutDialog(): void {
  const prefs = loadAppPrefs()
  const lang = (prefs.language || '').toLowerCase()
  const isZh = lang.startsWith('zh')
  const isJa = lang.startsWith('ja')
  const isKo = lang.startsWith('ko')
  const ver = getEngineStatus().version || MCP_SSOT_VERSION
  const opts = {
    type: 'info' as const,
    title: isZh ? `关于 ${BRAND_NAME}` : isJa ? `${BRAND_NAME} について` : isKo ? `${BRAND_NAME} 정보` : `About ${BRAND_NAME}`,
    message: `${BRAND_NAME} v${ver}`,
    detail: isZh
      ? '开源跨平台专业视频剪辑工作台（GPL-3.0-or-later / 商业双许可，100% 双向兼容 .room 与 .dcut 工程）\n' +
        `原生引擎：C++20 + wgpu-native WGSL 16-bit 线性 HDR 管线 + WASAPI/CoreAudio + ${MCP_SSOT_TOOL_COUNT} MCP 工具。\n\n` +
        '开源致谢与三方合规（GNU LGPL v3.0 声明）：\n' +
        '本软件动态链接 FFmpeg 9.1（GNU LGPL v3.0，未启用 GPL/nonfree 组件）与 wgpu-native（MIT/Apache-2.0）；可选 AI 模型由用户按需下载并受各自独立许可约束。'
      : isJa
        ? 'オープンソース・ローカルファーストのプロフェッショナル動画編集スタジオ（GPL-3.0-or-later / 商用デュアルライセンス、.room / .dcut 双方向完全互換）\n' +
          `ネイティブエンジン：C++20 + wgpu-native WGSL 16-bit リニア HDR パイプライン + WASAPI/CoreAudio + ${MCP_SSOT_TOOL_COUNT} MCP ツール。\n\n` +
          'サードパーティ表記（GNU LGPL v3.0 準拠）：\n' +
          'FFmpeg 9.1（GNU LGPL v3.0、GPL/nonfree コンポーネント非同梱）および wgpu-native（MIT/Apache-2.0）を動的リンクしています。任意の AI モデル重みはオンデマンド取得され、各上流ライセンスに従います。'
        : isKo
          ? '오픈소스 · 로컬 퍼스트 프로페셔널 영상 편집 스튜디오 (GPL-3.0-or-later / 상업용 듀얼 라이선스, .room / .dcut 양방향 100% 호환)\n' +
            `네이티브 엔진: C++20 + wgpu-native WGSL 16-bit 리니어 HDR 파이프라인 + WASAPI/CoreAudio + ${MCP_SSOT_TOOL_COUNT} MCP 도구.\n\n` +
            '서드파티 고지 (GNU LGPL v3.0 준수):\n' +
            'FFmpeg 9.1 (GNU LGPL v3.0, GPL/nonfree 컴포넌트 미포함) 및 wgpu-native (MIT/Apache-2.0)를 동적 링크합니다. 선택적 AI 모델 가중치는 온디맨드로 다운로드되며 각 상류 라이선스를 따릅니다.'
          : 'Open-source cross-platform video editor (GPL-3.0-or-later OR Commercial, 100% compatible with .room & .dcut projects)\n' +
            `Native engine: C++20 + wgpu-native WGSL 16-bit linear HDR + WASAPI/CoreAudio + ${MCP_SSOT_TOOL_COUNT} MCP tools.\n\n` +
            'Third-Party Acknowledgements (GNU LGPL v3.0 Notice):\n' +
            'Dynamically linked against FFmpeg 9.1 (GNU LGPL v3.0, no GPL/nonfree components) and wgpu-native (MIT/Apache-2.0). Optional AI weights are downloaded on demand under their own upstream licenses.',
    buttons: [isZh ? '确定' : isKo ? '확인' : 'OK'],
    noLink: true
  }
  if (mainWin && !mainWin.isDestroyed()) {
    void dialog.showMessageBox(mainWin, opts)
  } else {
    void dialog.showMessageBox(opts)
  }
}

function buildAndSetApplicationMenu(): void {
  const prefs = loadAppPrefs()
  const isZh = (prefs.language || '').toLowerCase().startsWith('zh')
  const recents = (prefs.recentFiles ?? []).filter((p) => existsSync(p)).slice(0, 10)
  const recentSubmenu: MenuItemConstructorOptions[] =
    recents.length > 0
      ? [
          ...recents.map((fp) => ({
            label: basename(fp),
            sublabel: fp,
            click: () => queueOrSendExternalFile(fp)
          })),
          { type: 'separator' },
          {
            label: isZh ? '清空最近记录' : 'Clear Recent',
            click: () => {
              saveAppPrefs({ recentFiles: [] })
              buildAndSetApplicationMenu()
            }
          }
        ]
      : [{ label: isZh ? '暂无最近工程' : 'No Recent Projects', enabled: false }]

  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: BRAND_NAME,
            submenu: [
              { label: isZh ? `关于 ${BRAND_NAME}` : `About ${BRAND_NAME}`, click: () => showAboutDialog() },
              { type: 'separator' as const },
              { label: isZh ? '设置…' : 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => sendMenuAction('settings') },
              { label: isZh ? '检查更新…' : 'Check for Updates…', click: () => sendMenuAction('checkUpdates') },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: isZh ? '文件(&F)' : '&File',
      submenu: [
        { label: isZh ? '新建标签页' : 'New Project Tab', accelerator: 'CmdOrCtrl+N', click: () => sendMenuAction('newTab') },
        { label: isZh ? '打开工程…' : 'Open Project…', accelerator: 'CmdOrCtrl+O', click: () => sendMenuAction('openProject') },
        { label: isZh ? '打开最近' : 'Open Recent', submenu: recentSubmenu },
        { type: 'separator' },
        { label: isZh ? '保存' : 'Save', accelerator: 'CmdOrCtrl+S', click: () => sendMenuAction('saveProject') },
        { label: isZh ? '另存为…' : 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendMenuAction('saveProjectAs') },
        { type: 'separator' },
        { label: isZh ? '导入媒体…' : 'Import Media…', accelerator: 'CmdOrCtrl+I', click: () => sendMenuAction('importMedia') },
        { label: isZh ? '导出成片…' : 'Export…', accelerator: 'CmdOrCtrl+E', click: () => sendMenuAction('openExport') },
        { type: 'separator' },
        { label: isZh ? '偏好设置…' : 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => sendMenuAction('settings') },
        ...(process.platform !== 'darwin' ? [{ type: 'separator' as const }, { role: 'quit' as const, label: isZh ? '退出' : 'Quit' }] : [])
      ]
    },
    {
      label: isZh ? '编辑(&E)' : '&Edit',
      submenu: [
        // Intentionally omit hard-bound CmdOrCtrl+Z/X/C/V/D accelerators so native text inputs
        // and user-customizable renderer shortcuts (useEditorShortcuts) are never hijacked.
        { label: isZh ? '撤销' : 'Undo', click: () => sendMenuAction('undo') },
        { label: isZh ? '重做' : 'Redo', click: () => sendMenuAction('redo') },
        { type: 'separator' },
        { label: isZh ? '剪切片段' : 'Cut Clips', click: () => sendMenuAction('cutClips') },
        { label: isZh ? '复制片段' : 'Copy Clips', click: () => sendMenuAction('copyClips') },
        { label: isZh ? '粘贴片段' : 'Paste Clips', click: () => sendMenuAction('pasteClips') },
        { label: isZh ? '创建副本' : 'Duplicate Clips', click: () => sendMenuAction('duplicateClips') },
        { type: 'separator' },
        { label: isZh ? '删除' : 'Delete', click: () => sendMenuAction('deleteClips') },
        { label: isZh ? '波纹删除' : 'Ripple Delete', click: () => sendMenuAction('rippleDeleteClips') }
      ]
    },
    {
      label: isZh ? '时间轴(&T)' : '&Timeline',
      submenu: [
        { label: isZh ? '在播放头切分' : 'Split at Playhead', click: () => sendMenuAction('split') },
        { label: isZh ? '波纹裁剪前端' : 'Ripple Trim Head', click: () => sendMenuAction('rippleTrimHead') },
        { label: isZh ? '波纹裁剪后端' : 'Ripple Trim Tail', click: () => sendMenuAction('rippleTrimTail') },
        { type: 'separator' },
        { label: isZh ? '添加标题文字' : 'Add Title', click: () => sendMenuAction('addTitle') },
        { label: isZh ? '添加纯色背景' : 'Add Solid', click: () => sendMenuAction('addSolid') },
        { label: isZh ? '消除空隙' : 'Close Gaps', click: () => sendMenuAction('closeGaps') },
        { type: 'separator' },
        { label: isZh ? '放大时间轴' : 'Zoom In', click: () => sendMenuAction('zoomIn') },
        { label: isZh ? '缩小时间轴' : 'Zoom Out', click: () => sendMenuAction('zoomOut') },
        { label: isZh ? '适配窗口' : 'Zoom to Fit', click: () => sendMenuAction('zoomFit') }
      ]
    },
    {
      label: isZh ? '视图(&V)' : '&View',
      submenu: [
        { label: isZh ? '切换全屏预览' : 'Toggle Fullscreen Preview', click: () => sendMenuAction('toggleFullscreen') },
        { label: isZh ? '切换安全框/参考线' : 'Toggle Safe Area Guides', click: () => sendMenuAction('toggleGuides') },
        { label: isZh ? '开关音频擦洗' : 'Toggle Audio Scrubbing', click: () => sendMenuAction('toggleAudioScrub') },
        { type: 'separator' },
        { label: isZh ? '快捷键速查' : 'Keyboard Shortcuts', click: () => sendMenuAction('shortcuts') }
      ]
    },
    {
      label: isZh ? '帮助(&H)' : '&Help',
      submenu: [
        { label: isZh ? '检查更新…' : 'Check for Updates…', click: () => sendMenuAction('checkUpdates') },
        { type: 'separator' },
        { label: isZh ? `关于 ${BRAND_NAME}（含 FFmpeg LGPL 致谢）` : `About ${BRAND_NAME} (FFmpeg LGPL Notice)`, click: () => showAboutDialog() }
      ]
    }
  ]

  try {
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  } catch {
    // ignore in headless test environments
  }
}

function createWindow(): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const recCfg = getScreencastConfig()
  const initialWidth = recCfg.outputPath
    ? recCfg.width
    : Math.min(1480, Math.max(960, Math.floor(workArea.width * 0.94)))
  const initialHeight = recCfg.outputPath
    ? recCfg.height
    : Math.min(940, Math.max(600, Math.floor(workArea.height * 0.92)))

  const iconPath = locateAppIconPath()
  const mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 960,
    minHeight: 600,
    useContentSize: Boolean(recCfg.outputPath),
    show: false,
    icon: iconPath ? nativeImage.createFromPath(iconPath) : undefined,
    backgroundColor: '#0A0A0A',
    titleBarStyle: 'hidden',
    titleBarOverlay:
      process.platform === 'win32'
        ? { color: '#111111', symbolColor: '#9A9A96', height: 40 }
        : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  mainWindow.on('enter-full-screen', () => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:fullscreen-changed', true)
    }
  })
  mainWindow.on('leave-full-screen', () => {
    if (!mainWindow.isDestroyed()) {
      mainWindow.webContents.send('window:fullscreen-changed', false)
    }
  })

  let shown = false
  const revealWindow = (reason: string): void => {
    if (shown || mainWindow.isDestroyed()) return
    shown = true
    console.log(`[${BRAND_NAME}] ${reason}`)
    mainWindow.show()
    mainWindow.focus()
  }
  mainWindow.once('ready-to-show', () => revealWindow('ready-to-show'))
  setTimeout(() => revealWindow('ready-to-show(fallback)'), 800)

  mainWindow.webContents.on('did-finish-load', () => {
    console.log(`[${BRAND_NAME}] did-finish-load:`, mainWindow.webContents.getURL())
  })
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[${BRAND_NAME}] did-fail-load:`, code, desc, url)
  })
  mainWindow.webContents.on('console-message', (details) => {
    if (details.level === 'error' || details.level === 'warning') {
      console.error('[Renderer]', details.message)
    }
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (ev, targetUrl) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']?.replace('://localhost:', '://127.0.0.1:')
    const appFileUrl = pathToFileURL(join(__dirname, '../renderer/index.html')).href
    if (!isAllowedMainWindowNavigation(targetUrl, { appFileUrl, devUrl })) {
      ev.preventDefault()
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    const devUrl = process.env['ELECTRON_RENDERER_URL'].replace('://localhost:', '://127.0.0.1:')
    console.log(`[${BRAND_NAME}] loading dev URL:`, devUrl)
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

app.commandLine.appendSwitch('proxy-bypass-list', '127.0.0.1;localhost;::1')
applyScreencastCommandLineSwitches()

// Register privileged local media schemes before app.whenReady() for Studio preview & video seeking.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'directstudio-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  },
  {
    scheme: 'studio-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true
    }
  }
])

const LOCAL_MEDIA_MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.flac': 'audio/flac',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.json': 'application/json',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8'
}

function extractLocalMediaPath(requestUrl: string): string {
  const u = new URL(requestUrl)
  const queryPath = u.searchParams.get('path')
  if (queryPath && queryPath.trim()) {
    return queryPath.trim()
  }
  const decodedPath = decodeURIComponent(u.pathname || '')
  if (process.platform === 'win32') {
    // Handle directstudio-media://local/C:/path or directstudio-media:///C:/path
    if (/^\/[a-zA-Z]:[\\/]/.test(decodedPath)) {
      return decodedPath.slice(1)
    }
    // Handle directstudio-media://c/path normalized by Chromium URL parser
    if (/^[a-zA-Z]$/.test(u.hostname) && decodedPath.startsWith('/')) {
      return `${u.hostname.toUpperCase()}:${decodedPath}`
    }
  }
  return decodedPath
}

async function handleLocalMediaProtocol(request: Request): Promise<Response> {
  try {
    const rawPath = extractLocalMediaPath(request.url)
    if (!rawPath || rawPath.includes('\0')) {
      return new Response('Bad media path', { status: 400 })
    }
    const absPath = resolve(rawPath)
    let st
    try {
      st = await fsp.stat(absPath)
    } catch {
      return new Response('Media file not found', { status: 404 })
    }
    if (!st.isFile()) {
      return new Response('Forbidden: non-file target', { status: 403 })
    }

    const fileSize = st.size
    const ext = extname(absPath).toLowerCase()
    const mime = LOCAL_MEDIA_MIME_BY_EXT[ext] || 'application/octet-stream'
    const isImage = mime.startsWith('image/')
    const etag = isImage ? `W/"${fileSize}-${Math.floor(st.mtimeMs)}"` : undefined
    const cacheControl = isImage ? 'private, max-age=0, must-revalidate' : 'no-cache'

    if (etag) {
      const ifNoneMatch = request.headers.get('if-none-match') || request.headers.get('If-None-Match')
      if (ifNoneMatch) {
        const candidates = ifNoneMatch.split(',').map((s) => s.trim())
        if (candidates.includes('*') || candidates.includes(etag)) {
          return new Response(null, {
            status: 304,
            headers: {
              ETag: etag,
              'Cache-Control': cacheControl
            }
          })
        }
      }
    }

    const baseHeaders: Record<string, string> = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
      ...(etag ? { ETag: etag } : {})
    }
    const isHead = request.method.toUpperCase() === 'HEAD'

    if (fileSize === 0) {
      return new Response(isHead ? null : new Uint8Array(0), {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Length': '0'
        }
      })
    }

    const rangeHeader = request.headers.get('range') || request.headers.get('Range')
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
      if (!match) {
        return new Response('Range Not Satisfiable', {
          status: 416,
          headers: { 'Content-Range': `bytes */${fileSize}` }
        })
      }
      const startStr = match[1]
      const endStr = match[2]
      let start: number
      let end: number
      if (startStr === '' && endStr !== '') {
        const suffix = Number.parseInt(endStr, 10)
        if (!Number.isFinite(suffix) || suffix <= 0) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${fileSize}` }
          })
        }
        start = Math.max(0, fileSize - suffix)
        end = fileSize - 1
      } else {
        start = startStr === '' ? 0 : Number.parseInt(startStr, 10)
        end = endStr === '' ? fileSize - 1 : Math.min(fileSize - 1, Number.parseInt(endStr, 10))
      }

      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
        return new Response('Range Not Satisfiable', {
          status: 416,
          headers: { 'Content-Range': `bytes */${fileSize}` }
        })
      }

      const chunkLength = end - start + 1
      const body = isHead ? null : (Readable.toWeb(createReadStream(absPath, { start, end })) as unknown as BodyInit)
      return new Response(body, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Content-Length': String(chunkLength)
        }
      })
    }

    const body = isHead ? null : (Readable.toWeb(createReadStream(absPath)) as unknown as BodyInit)
    return new Response(body, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(fileSize)
      }
    })
  } catch {
    return new Response('Bad directstudio-media request', { status: 400 })
  }
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock && !allowMultiInstance) return

  protocol.handle('directstudio-media', handleLocalMediaProtocol)
  protocol.handle('studio-media', handleLocalMediaProtocol)

  const getDesktopUpdater = (): DesktopUpdater => {
    if (!desktopUpdater) {
      desktopUpdater = new DesktopUpdater((status: UpdaterStatus) => {
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send('updater:status', status)
        }
      })
    }
    return desktopUpdater
  }
  ipcMain.handle('updater:status', () => getDesktopUpdater().getStatus())
  ipcMain.handle('updater:check', () => getDesktopUpdater().checkForUpdates(true))
  ipcMain.handle('updater:download', () => getDesktopUpdater().downloadUpdate())
  ipcMain.handle('updater:install', () => getDesktopUpdater().installUpdate())
  ipcMain.handle('updater:set-auto-check', (_ev, enabled: boolean) => getDesktopUpdater().setAutoCheck(Boolean(enabled)))
  ipcMain.handle('help:about', () => {
    showAboutDialog()
    return true
  })

  ipcMain.handle('engine:status', () => getEngineStatusAsync())

  ipcMain.handle('media:import-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Import Media',
      filters: [
        {
          name: 'Media Files',
          extensions: [
            'mp4', 'mov', 'mkv', 'webm', 'avi', 'mxf', 'ts', 'mts', 'm2ts',
            'wav', 'mp3', 'aac', 'm4a', 'flac', 'ogg', 'opus',
            'png', 'jpg', 'jpeg', 'webp'
          ]
        }
      ],
      properties: ['openFile', 'multiSelections']
    })
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('media:sample-files', () => {
    const candidates = [
      resolve(app.getAppPath(), '..', '..', 'samples', 'media'),
      resolve(app.getAppPath(), '..', '..', '..', '..', 'samples', 'media'),
      resolve(__dirname, '..', '..', '..', '..', 'samples', 'media'),
      resolve(process.cwd(), 'samples', 'media'),
      resolve(process.cwd(), '..', '..', 'samples', 'media'),
      resolve(process.resourcesPath, 'samples', 'media')
    ]
    const allowed = new Set(['.mp4', '.mov', '.mkv', '.webm', '.jpg', '.jpeg', '.png', '.webp', '.wav', '.m4a', '.mp3', '.flac'])
    for (const dir of candidates) {
      if (!existsSync(dir)) continue
      try {
        const files = readdirSync(dir)
          .filter((f) => allowed.has(extname(f).toLowerCase()))
          .sort((a, b) => a.localeCompare(b))
          .map((f) => join(dir, f))
        if (files.length > 0) return files
      } catch {
        // try next candidate
      }
    }
    return []
  })

  ipcMain.handle('media:probe', async (_ev, filePath: string) => {
    const addon = getNativeAddon()
    if (!addon) return { ok: false, error: 'Native addon not loaded' }
    if (addon.probeMediaBatchAsync) {
      const batch = await addon.probeMediaBatchAsync([filePath])
      const res = batch?.[0]
      if (res) {
        return {
          ...res,
          waveformRms: res.waveformRms ? Array.from(res.waveformRms) : []
        }
      }
    }
    const res = addon.probeMedia(filePath)
    return {
      ...res,
      waveformRms: res.waveformRms ? Array.from(res.waveformRms) : []
    }
  })

  ipcMain.handle('media:probe-batch', async (_ev, filePaths: string[]) => {
    const addon = getNativeAddon()
    if (!addon) return filePaths.map(() => ({ ok: false, error: 'Native addon not loaded' }))
    if (addon.probeMediaBatchAsync) {
      return await addon.probeMediaBatchAsync(filePaths)
    }
    return filePaths.map((p) => addon.probeMedia(p))
  })

  ipcMain.handle('media:thumbnail', (_ev, filePath: string, timeSec: number, maxEdge: number) => {
    const addon = getNativeAddon()
    if (!addon) return null
    const thumb = addon.renderThumbnail(filePath, timeSec, maxEdge)
    if (!thumb) return null
    return {
      width: thumb.width,
      height: thumb.height,
      rgba: new Uint8Array(thumb.rgba.buffer, thumb.rgba.byteOffset, thumb.rgba.byteLength)
    }
  })

  ipcMain.handle('media:thumbnail-jpeg', async (_ev, filePath: string, timeSec: number, maxEdge: number) => {
    const addon = getNativeAddon()
    if (!addon || !addon.renderThumbnailJpegAsync) return null
    const buf = await addon.renderThumbnailJpegAsync(filePath, timeSec, maxEdge)
    if (!buf || buf.length === 0) return null
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  })

  ipcMain.handle('media:render-asset-frame', async (_ev, filePath: string, timeSec: number, width: number, height: number) => {
    const addon = getNativeAddon()
    if (!addon || !filePath) return null
    try {
      if (addon.renderAssetFrameAsync) {
        const frame = await addon.renderAssetFrameAsync(filePath, timeSec, width, height)
        if (!frame || !frame.rgba) return null
        return {
          width: frame.width,
          height: frame.height,
          rgba: new Uint8Array(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.byteLength)
        }
      }
      const fallback = addon.renderThumbnail(filePath, timeSec, Math.max(width, height))
      if (!fallback || !fallback.rgba) return null
      return {
        width: fallback.width,
        height: fallback.height,
        rgba: new Uint8Array(fallback.rgba.buffer, fallback.rgba.byteOffset, fallback.rgba.byteLength)
      }
    } catch {
      return null
    }
  })

  ipcMain.handle('media:extract-filmstrip', async (_ev, filePath: string, timesSec: number[], maxEdge = 160, gradeJson?: string) => {
    const addon = getNativeAddon()
    if (!addon || !filePath || !Array.isArray(timesSec) || timesSec.length === 0) return []
    const clampedTimes = timesSec.slice(0, 32).map((t) => Math.max(0, Number(t) || 0))
    const cleanGrade = typeof gradeJson === 'string' && gradeJson.trim().length > 0 ? gradeJson : undefined
    try {
      if (addon.extractFilmstripAsync) {
        const frames = cleanGrade
          ? await addon.extractFilmstripAsync(filePath, clampedTimes, maxEdge, cleanGrade)
          : await addon.extractFilmstripAsync(filePath, clampedTimes, maxEdge)
        return frames.map((buf) =>
          buf && buf.byteLength > 0 ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : null
        )
      }
      if (addon.renderThumbnailJpegAsync) {
        const out: Array<Uint8Array | null> = []
        for (const t of clampedTimes) {
          const buf = await addon.renderThumbnailJpegAsync(filePath, t, maxEdge)
          out.push(buf && buf.byteLength > 0 ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : null)
        }
        return out
      }
      return []
    } catch {
      return []
    }
  })

  ipcMain.handle('media:check-exists', async (_ev, paths: string[]) => {
    const result: Record<string, boolean> = {}
    if (!Array.isArray(paths)) return result
    await Promise.all(
      paths.map(async (p) => {
        if (typeof p === 'string' && p.length > 0) {
          try {
            await fsp.access(p)
            result[p] = true
          } catch {
            result[p] = false
          }
        }
      })
    )
    return result
  })

  ipcMain.handle('fs:file-exists', async (_ev, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return false
    try {
      await fsp.access(filePath)
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('fs:stat-files', async (_ev, paths: string[]) => {
    const result: Record<string, { exists: boolean; mtimeMs: number; size: number }> = {}
    if (!Array.isArray(paths)) return result
    await Promise.all(
      paths.map(async (p) => {
        if (typeof p !== 'string' || !p) return
        try {
          const st = await fsp.stat(p)
          result[p] = { exists: true, mtimeMs: st.mtimeMs, size: st.size }
        } catch {
          result[p] = { exists: false, mtimeMs: 0, size: 0 }
        }
      })
    )
    return result
  })

  const ALLOWED_DROP_MEDIA_EXTS = new Set([
    '.mp4', '.mov', '.mkv', '.webm', '.avi', '.mxf', '.ts', '.mts', '.m2ts',
    '.wav', '.mp3', '.aac', '.m4a', '.flac', '.ogg', '.opus',
    '.png', '.jpg', '.jpeg', '.webp'
  ])

  ipcMain.handle('media:scan-paths', async (_ev, rawPaths: string[]) => {
    const files: string[] = []
    const folderGroups: Array<{ name: string; files: string[] }> = []
    if (!Array.isArray(rawPaths)) return { files, folderGroups }

    const walkDir = async (dirPath: string, bucket: string[], depth = 0): Promise<void> => {
      if (depth > 6 || bucket.length > 500) return
      let entries: string[] = []
      try {
        entries = (await fsp.readdir(dirPath)).sort((a, b) => a.localeCompare(b))
      } catch {
        return
      }
      for (const name of entries) {
        if (name.startsWith('.')) continue
        const full = join(dirPath, name)
        try {
          const st = await fsp.stat(full)
          if (st.isDirectory()) {
            await walkDir(full, bucket, depth + 1)
          } else if (st.isFile() && ALLOWED_DROP_MEDIA_EXTS.has(extname(name).toLowerCase())) {
            bucket.push(full)
          }
        } catch {
          // ignore unreadable entries
        }
      }
    }

    for (const raw of rawPaths) {
      if (!raw || typeof raw !== 'string') continue
      try {
        const abs = resolve(raw)
        const st = await fsp.stat(abs)
        if (st.isDirectory()) {
          const bucket: string[] = []
          await walkDir(abs, bucket, 0)
          if (bucket.length > 0) {
            folderGroups.push({ name: basename(abs) || 'Folder', files: bucket })
            files.push(...bucket)
          }
        } else if (st.isFile()) {
          files.push(abs)
        }
      } catch {
        // ignore missing path
      }
    }
    return { files: Array.from(new Set(files)), folderGroups }
  })

  ipcMain.handle('export:pick-dir', async (_ev, defaultDir?: string) => {
    const res = await dialog.showOpenDialog({
      title: 'Select Export Folder',
      defaultPath: defaultDir && existsSync(defaultDir) ? defaultDir : app.getPath('videos'),
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const picked = res.filePaths[0]
    saveAppPrefs({ lastExportDir: picked })
    return picked
  })

  ipcMain.handle('capcut-crypto:get-config', async () => capcutCryptoConfigPayload())

  ipcMain.handle('capcut-crypto:save-config', async (_ev, patch?: { engineDir?: unknown; adapterPath?: unknown }) => {
    try {
      const saved = getCapcutCryptoConfigStore().save(patch || {})
      return capcutCryptoConfigPayload(saved)
    } catch (err) {
      return capcutCryptoConfigPayload(undefined, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  ipcMain.handle('capcut-crypto:pick-engine-dir', async (_ev, defaultDir?: string) => {
    try {
      const res = await dialog.showOpenDialog({
        title: 'Select Engine Directory (containing videoeditor.dll)',
        defaultPath: defaultDir && existsSync(defaultDir) ? defaultDir : undefined,
        properties: ['openDirectory']
      })
      if (res.canceled || res.filePaths.length === 0) return capcutCryptoConfigPayload(undefined, { canceled: true })
      const saved = getCapcutCryptoConfigStore().save({ engineDir: res.filePaths[0] })
      return capcutCryptoConfigPayload(saved, { canceled: false })
    } catch (err) {
      return capcutCryptoConfigPayload(undefined, { ok: false, canceled: false, error: err instanceof Error ? err.message : String(err) })
    }
  })

  ipcMain.handle('export:default-dir', () => {
    const saved = loadAppPrefs().lastExportDir
    if (saved && existsSync(saved)) return saved
    try {
      return app.getPath('videos')
    } catch {
      return app.getPath('downloads')
    }
  })

  const resolveAiCacheRoot = (): string => {
    const envDir = getBrandEnv('CACHE_DIR')
    if (envDir) return envDir
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
      return join(process.env.LOCALAPPDATA, BRAND_NAME)
    }
    if (process.platform !== 'win32' && process.env.HOME) {
      return join(process.env.HOME, '.cache', BRAND_NAME)
    }
    return join(tmpdir(), `${BRAND_NAME}Cache`)
  }

  // Exact 64-bit FNV-1a UTF-8 hash matching native/ai/src/media_intelligence.cpp::fnv1a_cache_key
  const fnv1a64Hex = (str: string): string => {
    const bytes = Buffer.from(str, 'utf8')
    let hash = 0xcbf29ce484222325n
    const prime = 0x100000001b3n
    const mask = 0xffffffffffffffffn
    for (let i = 0; i < bytes.length; i++) {
      hash = ((hash ^ BigInt(bytes[i])) * prime) & mask
    }
    return hash.toString(16)
  }

  const parseSidecarSubtitles = (raw: string): Array<{ start: number; end: number; text: string }> => {
    const parseTs = (ts: string): number => {
      const s = ts.trim().replace(',', '.')
      const parts = s.split(':')
      if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2])
      if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1])
      return 0
    }
    const words: Array<{ start: number; end: number; text: string }> = []
    const blocks = raw.replace(/\r\n/g, '\n').split(/\n{2,}/)
    for (const blk of blocks) {
      const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean)
      const timeIdx = lines.findIndex((l) => l.includes('-->'))
      if (timeIdx < 0) continue
      const [sPart, ePart] = lines[timeIdx].split('-->')
      const start = parseTs(sPart || '')
      const end = parseTs((ePart || '').split(/\s+/)[0] || '')
      const body = lines
        .slice(timeIdx + 1)
        .join(' ')
        .replace(/<[^>]+>/g, '')
        .trim()
      if (!body || end <= start) continue
      const tokens = body.split(/\s+/).filter(Boolean)
      const step = (end - start) / Math.max(1, tokens.length)
      tokens.forEach((tok, idx) => {
        words.push({ start: start + idx * step, end: start + (idx + 1) * step, text: tok })
      })
    }
    return words
  }

  ipcMain.handle('captions:read-transcripts', async (_ev, assetPaths: string[], projectFilePath?: string) => {
    const out: Record<string, Array<{ start: number; end: number; text: string }>> = {}
    if (!Array.isArray(assetPaths)) return out
    const aiCacheTranscriptsDir = join(resolveAiCacheRoot(), 'Transcripts')
    const searchDirs: string[] = [aiCacheTranscriptsDir]
    if (projectFilePath) {
      searchDirs.push(join(dirname(projectFilePath), 'Transcripts'))
      searchDirs.push(dirname(projectFilePath))
    }
    searchDirs.push(join(app.getPath('userData'), 'Transcripts'))
    searchDirs.push(join(tmpdir(), `${BRAND_NAME}Cache`, 'Transcripts'))

    for (const ap of assetPaths) {
      if (!ap || typeof ap !== 'string') continue
      const stem = basename(ap, extname(ap))
      const candidates: string[] = []

      // 1. Exact C++ fnv1a_cache_key(file_path|size|mtime_ticks).json lookup in ai_cache_root()/Transcripts
      try {
        const st = await fsp.stat(ap, { bigint: true })
        const sizeStr = st.size.toString()
        const tickVariants: bigint[] =
          process.platform === 'win32'
            ? [116444736000000000n + st.mtimeNs / 100n]
            : [st.mtimeNs, st.mtimeNs - 6437664000000000000n]
        const pathVariants = Array.from(new Set([ap, ap.replace(/\\/g, '/'), ap.replace(/\//g, '\\')]))
        for (const pv of pathVariants) {
          for (const tv of tickVariants) {
            const key = fnv1a64Hex(`${pv}|${sizeStr}|${tv.toString()}`)
            candidates.push(join(aiCacheTranscriptsDir, `${key}.json`))
          }
        }
      } catch {
        const key = fnv1a64Hex(`${ap}|0|0`)
        candidates.push(join(aiCacheTranscriptsDir, `${key}.json`))
      }

      // 2. Named sidecar JSONs & userData/project Transcripts
      candidates.push(
        join(dirname(ap), 'Transcripts', `${stem}.json`),
        join(dirname(ap), `${stem}.transcript.json`),
        ...searchDirs.map((d) => join(d, `${stem}.json`))
      )

      let loaded = false
      for (const cand of candidates) {
        if (!existsSync(cand)) continue
        try {
          const parsed = JSON.parse(await fsp.readFile(cand, 'utf-8')) as {
            words?: Array<{ start?: number; end?: number; text?: string; word?: string }>
          }
          if (Array.isArray(parsed.words) && parsed.words.length > 0) {
            out[ap] = parsed.words
              .map((w) => ({
                start: Number(w.start) || 0,
                end: Number(w.end) || (Number(w.start) || 0) + 0.2,
                text: String(w.text ?? w.word ?? '').trim()
              }))
              .filter((w) => w.text.length > 0)
            loaded = true
            break
          }
        } catch {
          // try next candidate
        }
      }

      // 3. Fallback to sidecar .srt / .vtt next to media asset
      if (!loaded) {
        for (const ext of ['.srt', '.vtt']) {
          const sidecar = join(dirname(ap), `${stem}${ext}`)
          if (!existsSync(sidecar)) continue
          try {
            const words = parseSidecarSubtitles(await fsp.readFile(sidecar, 'utf-8'))
            if (words.length > 0) {
              out[ap] = words
              break
            }
          } catch {
            // ignore malformed sidecar
          }
        }
      }
    }
    return out
  })

  ipcMain.handle('media:show-in-folder', (_ev, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return false
    try {
      shell.showItemInFolder(filePath)
      return true
    } catch {
      return false
    }
  })

  let cachedSystemFonts: string[] | null = null
  ipcMain.handle('system:list-fonts', async () => {
    if (cachedSystemFonts) return cachedSystemFonts
    const baseFonts = new Set<string>([
      'Helvetica',
      'Segoe UI',
      'Microsoft YaHei',
      'Arial',
      'Georgia',
      'Impact',
      'Consolas',
      'Times New Roman',
      'Verdana',
      'Trebuchet MS',
      'Courier New',
      'PingFang SC',
      'SF Pro Display'
    ])
    try {
      if (process.platform === 'win32') {
        await new Promise<void>((resolveDone) => {
          execFile(
            'reg.exe',
            ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'],
            { timeout: 3500, maxBuffer: 2 * 1024 * 1024 },
            (_err, stdout) => {
              if (stdout) {
                for (const line of stdout.split(/\r?\n/)) {
                  const m = line.match(/^\s+(.+?)\s+REG_SZ\s+/i)
                  if (!m) continue
                  const rawName = m[1]
                    .replace(/\s*\((TrueType|OpenType|All res)\)\s*$/i, '')
                    .replace(/\s+(Regular|Bold|Italic|Light|Medium|Semibold|Black|Thin|ExtraLight|Heavy|Oblique|Narrow|Condensed)(\s+(Italic|Oblique))?$/i, '')
                    .trim()
                  if (rawName && !rawName.startsWith('@') && rawName.length <= 48) {
                    baseFonts.add(rawName)
                  }
                }
              }
              resolveDone()
            }
          )
        })
      } else {
        const dirs =
          process.platform === 'darwin'
            ? ['/System/Library/Fonts', '/Library/Fonts']
            : ['/usr/share/fonts', '/usr/local/share/fonts']
        for (const d of dirs) {
          if (!existsSync(d)) continue
          try {
            for (const f of readdirSync(d)) {
              if (/\.(ttf|otf|ttc)$/i.test(f)) {
                const name = f.replace(/\.(ttf|otf|ttc)$/i, '').replace(/[-_](Regular|Bold|Italic)$/i, '').trim()
                if (name) baseFonts.add(name)
              }
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // fallback to base fonts
    }
    cachedSystemFonts = Array.from(baseFonts).sort((a, b) => a.localeCompare(b))
    return cachedSystemFonts
  })

  ipcMain.handle('media:waveform', async (_ev, filePath: string, peaksPerSec = 50, reversed = false) => {
    const addon = getNativeAddon()
    if (!addon || !addon.extractWaveformAsync) return { waveformRms: new Float32Array(0), waveformRate: peaksPerSec }
    const res = await addon.extractWaveformAsync(filePath, peaksPerSec, Boolean(reversed))
    return res
  })

  let wasMaximizedBeforeFullscreen = false
  ipcMain.handle('window:set-fullscreen', (_ev, flag: boolean) => {
    if (!mainWin || mainWin.isDestroyed()) return false
    const target = Boolean(flag)
    // In automated headless/MCP test sessions keep native OS fullscreen untouched so window geometry stays deterministic
    if (isBrandEnvTrue('TEST_MODE') || isBrandEnvTrue('NO_QUIT_PROMPT')) {
      return target
    }
    try {
      if (target && !mainWin.isFullScreen()) {
        wasMaximizedBeforeFullscreen = mainWin.isMaximized()
        mainWin.setFullScreen(true)
      } else if (!target && mainWin.isFullScreen()) {
        mainWin.setFullScreen(false)
        if (wasMaximizedBeforeFullscreen && !mainWin.isMaximized()) {
          mainWin.maximize()
        }
        wasMaximizedBeforeFullscreen = false
      }
      return mainWin.isFullScreen()
    } catch {
      return false
    }
  })

  ipcMain.handle('window:is-fullscreen', () => {
    if (!mainWin || mainWin.isDestroyed()) return false
    try {
      return mainWin.isFullScreen()
    } catch {
      return false
    }
  })

  ipcMain.handle(
    'project:sync',
    async (_ev, roomJson: string, title?: string, filePath?: string, onlyIfPristine?: boolean) => {
      return enqueueRendererProjectSync(
        projectSyncGate,
        { roomJson, title, filePath, onlyIfPristine },
        {
          ensureAddon: ensureNativeAddonAsync,
          isNativeProjectPristine,
          markTouched: markNativeProjectTouched
        }
      )
    }
  )

  ipcMain.handle('project:render-frame', async (_ev, timeSec: number, width: number, height: number) => {
    const addon = await ensureNativeAddonAsync()
    if (!addon) return null
    const frame = addon.renderFrameRawRgbaAsync
      ? await addon.renderFrameRawRgbaAsync(timeSec, width, height)
      : addon.renderFrameAsync
        ? await addon.renderFrameAsync(timeSec, width, height)
        : addon.renderFrame(timeSec, width, height)
    if (!frame || !frame.rgba) return null
    // Zero-extra-copy Uint8Array view directly over native Buffer's backing ArrayBuffer
    const rgbaView =
      frame.rgba.byteOffset === 0 && frame.rgba.byteLength === frame.rgba.buffer.byteLength
        ? new Uint8Array(frame.rgba.buffer)
        : new Uint8Array(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.byteLength)
    return {
      width: frame.width,
      height: frame.height,
      rgba: rgbaView,
      preloadHit: Boolean(frame.preloadHit),
      ...(typeof frame.transportMode === 'string' ? { transportMode: frame.transportMode } : {}),
      ...(typeof frame.composeMs === 'number' && Number.isFinite(frame.composeMs) ? { composeMs: frame.composeMs } : {})
    }
  })

  ipcMain.handle('preview:transport-stats', () => {
    const addon = getNativeAddon()
    if (!addon?.getPreviewTransportStats) return null
    try {
      return addon.getPreviewTransportStats()
    } catch {
      return null
    }
  })

  ipcMain.handle('preview:report-backend', (_ev, backend: PreviewBackendLabel) => {
    mcpDesktopBridge?.setRendererPreviewBackend(backend)
    return true
  })

  ipcMain.handle('mcp:desktop-response', (_ev, resp: DesktopMcpRendererResponse) => {
    mcpDesktopBridge?.handleRendererResponse(resp)
    return true
  })

  ipcMain.handle('audio:control', async (_ev, cmd: string, ...args: unknown[]) => {
    const addon = await ensureNativeAddonAsync()
    if (!addon) {
      return { timelineSec: 0, playing: false, peakL: 0, peakR: 0, rmsL: 0, rmsR: 0, clipped: false, tracks: {} }
    }
    const snap = addon.audioControl(cmd, ...args)
    if ((cmd === 'poll' || cmd === 'scrub') && !snap.tracks && addon.getAudioMeters) {
      try {
        const meters = addon.getAudioMeters()
        if (meters && meters.tracks) {
          return { ...snap, tracks: meters.tracks }
        }
      } catch {
        // ignore optional meter error
      }
    }
    return snap
  })

  ipcMain.handle('audio:meters', async () => {
    const addon = await ensureNativeAddonAsync()
    if (!addon) {
      return { timelineSec: 0, playing: false, peakL: 0, peakR: 0, rmsL: 0, rmsR: 0, clipped: false, tracks: {} }
    }
    if (addon.getAudioMeters) {
      try {
        return addon.getAudioMeters()
      } catch {
        // fallback to audioControl poll
      }
    }
    return addon.audioControl('poll')
  })

  ipcMain.handle('ai:enhance-progress', (_ev, assetId?: string) => {
    const addon = getNativeAddon()
    if (!addon?.getEnhanceProgress) return { active: false, progress: 0 }
    try {
      return addon.getEnhanceProgress(assetId)
    } catch {
      return { active: false, progress: 0 }
    }
  })

  const enrichDcutJsonWithStudio = (roomJson: string, filePath: string): string => {
    if (!/\.dcut$/i.test(filePath)) return roomJson
    const addon = getNativeAddon()
    if (!addon?.exportStudioProjectJson) return roomJson
    try {
      const studioStr = addon.exportStudioProjectJson()
      if (!studioStr) return roomJson
      const doc = JSON.parse(roomJson) as Record<string, unknown>
      const studioObj = JSON.parse(studioStr) as Record<string, unknown>
      if (doc && typeof doc === 'object' && studioObj && typeof studioObj === 'object') {
        doc.version = 2
        doc.studio = studioObj
        if (doc.project && typeof doc.project === 'object') {
          delete (doc.project as Record<string, unknown>).studioProjectPath
        }
        return JSON.stringify(doc, null, 2) + '\n'
      }
    } catch {
      // preserve original roomJson on any merge error
    }
    return roomJson
  }

  const syncOpenedDcutStudioToNative = (content: string, filePath: string): void => {
    const addon = getNativeAddon()
    if (!addon?.importStudioProjectJson) return
    try {
      const parsed = JSON.parse(content) as Record<string, unknown>
      if (parsed && typeof parsed === 'object' && parsed.studio && typeof parsed.studio === 'object') {
        addon.importStudioProjectJson(JSON.stringify(parsed.studio), filePath)
      }
    } catch {
      // ignore non-unified or malformed json
    }
  }

  const resolveJyDraftcAdapterPath = (): string | undefined => resolveDefaultJyDraftcAdapterPath() || undefined

  const openCapCutDraft = async (filePath: string, reportOnly = false): Promise<Record<string, unknown>> => {
    try {
      const adapterPath = resolveJyDraftcAdapterPath()
      const result = await callNativeMcpTool('open_project', {
        path: filePath,
        encryptedDraft: { mode: 'auto', ...(adapterPath ? { adapterPath } : {}) },
        ...(reportOnly ? { dryRun: true } : {})
      })
      if (!result.ok) return { ok: false, filePath, reason: 'unreadable', error: result.error || 'CapCut draft import failed' }
      const data = result.data || {}
      if (reportOnly) {
        return {
          ok: true,
          filePath: '',
          sourceFilePath: filePath,
          reportOnly: true,
          title: typeof data.title === 'string' ? data.title : 'Imported.dcut',
          importReport: data.importReport
        }
      }
      const content = result.updatedRoomJson
      if (!content) return { ok: false, filePath, reason: 'unreadable', error: 'CapCut import returned no project' }
      recordRecentProject(filePath)
      return {
        ok: true,
        filePath: '',
        sourceFilePath: filePath,
        title: typeof data.title === 'string' ? data.title : 'Imported.dcut',
        content,
        importReport: data.importReport
      }
    } catch (error) {
      return { ok: false, filePath, reason: 'unreadable', error: error instanceof Error ? error.message : String(error) }
    }
  }

  const isCapCutDraftDirectory = (p: string): boolean => {
    try {
      if (!existsSync(p) || !statSync(p).isDirectory()) return false
      return existsSync(join(p, 'draft_content.json')) || existsSync(join(p, 'draft_info.json')) ||
        existsSync(join(p, 'Timelines', 'project.json'))
    } catch {
      return false
    }
  }

  ipcMain.handle('project:open-dialog', async (_ev, reportOnly?: boolean) => {
    const res = await dialog.showOpenDialog({
      title: 'Open DirectCut Project',
      filters: [{ name: 'DirectCut / CapCut Project', extensions: ['dcut', 'room', 'cutplay', 'json', 'txt'] }],
      properties: ['openFile', 'openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const filePath = res.filePaths[0]
    if (isCapCutProjectFilePath(filePath) || isCapCutDraftDirectory(filePath)) return openCapCutDraft(filePath, Boolean(reportOnly))
    if (!isRoomFilePath(filePath)) {
      return { ok: false as const, filePath, reason: 'unsupported' as const, error: 'Unsupported project file extension' }
    }
    try {
      const content = await fsp.readFile(filePath, 'utf-8')
      syncOpenedDcutStudioToNative(content, filePath)
      recordRecentProject(filePath)
      return { ok: true as const, filePath, content }
    } catch (err) {
      const reason = classifyProjectLoadError(err)
      return {
        ok: false as const,
        filePath,
        reason,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  })

  ipcMain.handle('project:read-file', async (_ev, filePath: string, reportOnly?: boolean) => {
    if (isCapCutProjectFilePath(filePath) || isCapCutDraftDirectory(filePath)) {
      const abs = resolve(filePath)
      if (!existsSync(abs)) return { ok: false as const, filePath: abs, reason: 'missing' as const, error: 'CapCut draft not found' }
      return openCapCutDraft(abs, Boolean(reportOnly))
    }
    if (!isRoomFilePath(filePath)) {
      return { ok: false as const, filePath, reason: 'unsupported' as const, error: 'Unsupported project file extension' }
    }
    const abs = resolve(filePath)
    try {
      if (!existsSync(abs)) {
        return { ok: false as const, filePath: abs, reason: 'missing' as const, error: 'Project file not found' }
      }
      const content = await fsp.readFile(abs, 'utf-8')
      syncOpenedDcutStudioToNative(content, abs)
      recordRecentProject(abs)
      return { ok: true as const, filePath: abs, content }
    } catch (err) {
      const reason = classifyProjectLoadError(err)
      return {
        ok: false as const,
        filePath: abs,
        reason,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  })

  ipcMain.handle('project:consume-external-files', () => {
    return pendingExternalRoomFiles.splice(0, pendingExternalRoomFiles.length)
  })

  ipcMain.handle('app:consume-startup-actions', (): StartupActionPayload => {
    // Consume `pendingStartupRoomWaitPaths` independently of `pendingExternalRoomFiles` so IPC ordering
    // with `project:consume-external-files` in `useProjectTabs` can never wipe out `--seek`/`--scrub-test` wait targets.
    const payload: StartupActionPayload = {
      roomFiles: [],
      pendingRoomPaths: pendingStartupRoomWaitPaths.splice(0, pendingStartupRoomWaitPaths.length),
      mediaFiles: pendingExternalMediaFiles.splice(0, pendingExternalMediaFiles.length),
      seekSec: pendingStartupSeekSec,
      scrubTest: pendingScrubTest
    }
    pendingStartupSeekSec = null
    pendingScrubTest = false
    return payload
  })

  ipcMain.handle(
    'app:report-scrub-test',
    (
      _ev,
      report: {
        ok: boolean
        backend: string
        framesRendered: number
        avgFrameMs: number
        preloadHits: number
        durationSec: number
        error?: string
      }
    ) => {
      console.log(`SCRUB_TEST_RESULT ${JSON.stringify(report)}`)
      forceClosingWindow = true
      setTimeout(() => {
        try {
          if (mainWin && !mainWin.isDestroyed()) mainWin.destroy()
        } catch {
          // ignore window destroy errors during automated scrub exit
        }
        setTimeout(() => {
          folderWatcher?.unwatchAll()
          modelManager?.cancelAll()
          mcpServer?.stop()
          shutdownNativeEngine()
          app.exit(report?.ok ? 0 : 1)
        }, 100)
      }, 40)
      return true
    }
  )

  ipcMain.handle('project:set-dirty-state', (_ev, next: { hasDirty: boolean; dirtyTitles: string[] }) => {
    dirtyState = {
      hasDirty: Boolean(next?.hasDirty),
      dirtyTitles: Array.isArray(next?.dirtyTitles) ? next.dirtyTitles.map(String) : []
    }
    return true
  })

  ipcMain.handle('project:save-all-response', (_ev, ok: boolean) => {
    if (pendingSaveAllResolve) {
      const fn = pendingSaveAllResolve
      pendingSaveAllResolve = null
      fn(Boolean(ok))
    }
    return true
  })

  ipcMain.handle('recovery:save', async (_ev, tabId: string, title: string, roomJson: string) => {
    if (!tabId || typeof roomJson !== 'string') return { ok: false }
    try {
      const dir = recoveryDir()
      const safeId = sanitizeRecoveryId(tabId)
      const roomPath = join(dir, `${safeId}.room`)
      const metaPath = join(dir, `${safeId}.meta.json`)
      const tmpRoom = `${roomPath}.${process.pid}.${Date.now()}.tmp`
      const tmpMeta = `${metaPath}.${process.pid}.${Date.now()}.tmp`
      await fsp.writeFile(tmpRoom, roomJson, 'utf-8')
      await fsp.rename(tmpRoom, roomPath)
      await fsp.writeFile(
        tmpMeta,
        JSON.stringify({ tabId, title: title || 'Untitled.room', updatedAt: Date.now() }),
        'utf-8'
      )
      await fsp.rename(tmpMeta, metaPath)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ipcMain.handle('recovery:delete', async (_ev, tabId: string) => {
    try {
      const dir = recoveryDir()
      const safeId = sanitizeRecoveryId(tabId)
      for (const p of [join(dir, `${safeId}.room`), join(dir, `${safeId}.meta.json`)]) {
        if (existsSync(p)) await fsp.unlink(p)
      }
      return { ok: true }
    } catch {
      return { ok: false }
    }
  })

  ipcMain.handle('recovery:list', async () => {
    try {
      const dir = recoveryDir()
      const files = readdirSync(dir).filter((f) => f.endsWith('.room'))
      const out: Array<{ tabId: string; title: string; content: string; updatedAt: number }> = []
      for (const f of files) {
        const safeId = f.slice(0, -5)
        const roomPath = join(dir, f)
        const metaPath = join(dir, `${safeId}.meta.json`)
        try {
          const content = await fsp.readFile(roomPath, 'utf-8')
          let tabId = safeId
          let title = basename(f)
          let updatedAt = Date.now()
          if (existsSync(metaPath)) {
            const meta = JSON.parse(await fsp.readFile(metaPath, 'utf-8')) as {
              tabId?: string
              title?: string
              updatedAt?: number
            }
            if (meta.tabId) tabId = meta.tabId
            if (meta.title) title = meta.title
            if (typeof meta.updatedAt === 'number') updatedAt = meta.updatedAt
          }
          out.push({ tabId, title, content, updatedAt })
        } catch {
          // skip corrupt recovery file
        }
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt)
    } catch {
      return []
    }
  })

  ipcMain.handle('recovery:clear-all', async () => {
    try {
      const dir = recoveryDir()
      for (const f of readdirSync(dir)) {
        if (f.endsWith('.room') || f.endsWith('.meta.json') || f.endsWith('.tmp')) {
          try {
            await fsp.unlink(join(dir, f))
          } catch {
            // ignore
          }
        }
      }
      return { ok: true }
    } catch {
      return { ok: false }
    }
  })

  ipcMain.handle('project:save-dialog', async (_ev, roomJson: string, suggestedName: string, revision?: number) => {
    const res = await dialog.showSaveDialog({
      title: 'Save DirectCut Project',
      defaultPath: /\.(?:dcut|room)$/i.test(suggestedName) ? suggestedName : `${suggestedName}.dcut`,
      filters: [
        { name: 'DirectCut Unified Project (.dcut)', extensions: ['dcut'] },
        { name: 'Legacy Editroom Project (.room)', extensions: ['room'] }
      ]
    })
    if (res.canceled || !res.filePath) return null
    const finalJson = enrichDcutJsonWithStudio(roomJson, res.filePath)
    await projectSaveCoordinator.save(res.filePath, finalJson, revision)
    recordRecentProject(res.filePath)
    return res.filePath
  })

  ipcMain.handle('project:save-silent', async (_ev, filePath: string, roomJson: string, revision?: number) => {
    if (!filePath || typeof filePath !== 'string' || typeof roomJson !== 'string') {
      return { ok: false, error: 'Missing filePath or invalid project content' }
    }
    if (!isSupportedProjectFilePath(filePath)) {
      return { ok: false, error: 'Silent save only allows .room, .dcut or .cutplay files' }
    }
    const finalJson = enrichDcutJsonWithStudio(roomJson, filePath)
    try {
      return await projectSaveCoordinator.save(filePath, finalJson, revision)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    'project:export',
    async (
      _ev,
      roomJson: string,
      opts: {
        format: 'mp4' | 'mov' | 'wav'
        codec: 'h264' | 'hevc' | 'hevc10' | 'av1' | 'av1_10bit' | 'prores422hq' | 'prores4444'
        colorSpace?: 'sdr' | 'hlg' | 'pq'
        width: number
        height: number
        fps?: number
        rangeOnly: boolean
        suggestedName: string
        targetLufs?: number | null
        reframeX?: number
        reframeY?: number
        upscaleFsr1?: boolean
        quality?: 'high' | 'web'
        masteringEngine?: 'ffmpeg_avfilter' | 'native'
        subtitleEngine?: 'native' | 'ffmpeg_ass'
        noAudio?: boolean
        outputPath?: string
      }
    ) => {
      const addon = getNativeAddon()
      if (!addon || !exportQueue) return { ok: false, error: 'Native addon not loaded', encoder: '', framesWritten: 0, durationSec: 0 }
      const ext = opts.format === 'wav' ? 'wav' : opts.format === 'mov' ? 'mov' : 'mp4'
      let targetOutputPath = typeof opts.outputPath === 'string' && opts.outputPath.trim() ? resolve(opts.outputPath.trim()) : ''
      if (!targetOutputPath) {
        const saveRes = await dialog.showSaveDialog({
          title: `Export ${ext.toUpperCase()}`,
          defaultPath: `${opts.suggestedName}.${ext}`,
          filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
        })
        if (saveRes.canceled || !saveRes.filePath) {
          return { ok: false, error: 'Canceled', encoder: '', framesWritten: 0, durationSec: 0 }
        }
        targetOutputPath = saveRes.filePath
      } else {
        mkdirSync(dirname(targetOutputPath), { recursive: true })
      }
      saveAppPrefs({ lastExportDir: dirname(targetOutputPath) })
      const noAudio = Boolean(opts.noAudio)
      const nativeOpts: Record<string, unknown> = {
        outputPath: targetOutputPath,
        format: opts.format,
        codec: opts.codec,
        colorSpace: opts.colorSpace ?? 'sdr',
        width: opts.width,
        height: opts.height,
        rangeOnly: opts.rangeOnly,
        upscaleFsr1: opts.upscaleFsr1 ?? true,
        includeAudio: !noAudio,
        noAudio
      }
      if (typeof opts.fps === 'number' && opts.fps > 0) nativeOpts.fps = opts.fps
      if (typeof opts.targetLufs === 'number') nativeOpts.targetLufs = opts.targetLufs
      if (typeof opts.reframeX === 'number') nativeOpts.reframeX = opts.reframeX
      if (typeof opts.reframeY === 'number') nativeOpts.reframeY = opts.reframeY
      if (opts.quality) nativeOpts.quality = opts.quality
      if (opts.masteringEngine) nativeOpts.masteringEngine = opts.masteringEngine
      if (opts.subtitleEngine) nativeOpts.subtitleEngine = opts.subtitleEngine
      return addon.exportProjectAsync
        ? await addon.exportProjectAsync(roomJson, nativeOpts)
        : addon.exportProject(roomJson, nativeOpts)
    }
  )

  exportQueue = new DesktopExportQueue((jobs: ExportQueueJob[]) => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('export:queue-updated', jobs)
    }
  })

  ipcMain.handle(
    'export:enqueue',
    async (
      _ev,
      roomJson: string,
      opts: {
        format: 'mp4' | 'mov' | 'wav'
        codec: 'h264' | 'hevc' | 'hevc10' | 'av1' | 'av1_10bit' | 'prores422hq' | 'prores4444'
        colorSpace?: 'sdr' | 'hlg' | 'pq'
        width: number
        height: number
        fps?: number
        rangeOnly: boolean
        suggestedName: string
        targetLufs?: number | null
        reframeX?: number
        reframeY?: number
        upscaleFsr1?: boolean
        quality?: 'high' | 'web'
        masteringEngine?: 'ffmpeg_avfilter' | 'native'
        subtitleEngine?: 'native' | 'ffmpeg_ass'
        noAudio?: boolean
        outputPath?: string
      }
    ) => {
      const addon = getNativeAddon()
      if (!addon || !exportQueue) return { ok: false, canceled: false, error: 'Native addon not loaded' }
      const ext = opts.format === 'wav' ? 'wav' : opts.format === 'mov' ? 'mov' : 'mp4'
      let targetOutputPath = typeof opts.outputPath === 'string' && opts.outputPath.trim() ? resolve(opts.outputPath.trim()) : ''
      if (!targetOutputPath) {
        const saveRes = await dialog.showSaveDialog({
          title: `Export ${ext.toUpperCase()}`,
          defaultPath: `${opts.suggestedName}.${ext}`,
          filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
        })
        if (saveRes.canceled || !saveRes.filePath) {
          return { ok: false, canceled: true, error: 'Canceled' }
        }
        targetOutputPath = saveRes.filePath
      } else {
        mkdirSync(dirname(targetOutputPath), { recursive: true })
      }
      saveAppPrefs({ lastExportDir: dirname(targetOutputPath) })
      const noAudio = Boolean(opts.noAudio)
      const nativeOpts: Record<string, unknown> = {
        outputPath: targetOutputPath,
        format: opts.format,
        codec: opts.codec,
        colorSpace: opts.colorSpace ?? 'sdr',
        width: opts.width,
        height: opts.height,
        rangeOnly: opts.rangeOnly,
        upscaleFsr1: opts.upscaleFsr1 ?? true,
        includeAudio: !noAudio,
        noAudio
      }
      if (typeof opts.fps === 'number' && opts.fps > 0) nativeOpts.fps = opts.fps
      if (typeof opts.targetLufs === 'number') nativeOpts.targetLufs = opts.targetLufs
      if (typeof opts.reframeX === 'number') nativeOpts.reframeX = opts.reframeX
      if (typeof opts.reframeY === 'number') nativeOpts.reframeY = opts.reframeY
      if (opts.quality) nativeOpts.quality = opts.quality
      if (opts.masteringEngine) nativeOpts.masteringEngine = opts.masteringEngine
      if (opts.subtitleEngine) nativeOpts.subtitleEngine = opts.subtitleEngine

      const job = exportQueue.enqueue(roomJson, nativeOpts, {
        outputPath: targetOutputPath,
        format: opts.format,
        codec: opts.codec,
        width: opts.width,
        height: opts.height
      })
      return { ok: true, canceled: false, jobId: job.jobId, outputPath: job.outputPath, job }
    }
  )

  ipcMain.handle('export:queue-list', () => exportQueue?.getSnapshot() ?? [])
  ipcMain.handle('export:cancel', (_ev, jobId: string) => exportQueue?.cancel(jobId) ?? false)
  ipcMain.handle('export:clear-finished', () => exportQueue?.clearFinished() ?? [])
  ipcMain.handle('export:show-in-folder', (_ev, filePath: string) => exportQueue?.showInFolder(filePath) ?? false)

  ipcMain.handle('project:export-fcpxml', async (_ev, roomJson: string, title: string, suggestedName: string) => {
    const addon = getNativeAddon()
    if (!addon) return { ok: false, error: 'Native addon not loaded' }
    const saveRes = await dialog.showSaveDialog({
      title: 'Export FCPXML 1.10 (Final Cut Pro / DaVinci Resolve)',
      defaultPath: `${suggestedName}.fcpxml`,
      filters: [{ name: 'Final Cut Pro XML', extensions: ['fcpxml'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, error: 'Canceled' }
    }
    return addon.exportFcpxml(roomJson, title, saveRes.filePath)
  })

  ipcMain.handle('color:pick-cube-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Select 3D LUT (.cube)',
      filters: [{ name: '3D LUT (.cube)', extensions: ['cube'] }],
      properties: ['openFile']
    })
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0]
  })

  ipcMain.handle('color:histogram64', async (_ev, timeSec: number) => {
    const addon = getNativeAddon()
    if (!addon) return []
    const bins = addon.computeFrameHistogram64Async
      ? await addon.computeFrameHistogram64Async(timeSec)
      : addon.computeFrameHistogram64(timeSec)
    return Array.from(bins)
  })

  ipcMain.handle('color:builtin-looks', () => {
    const addon = getNativeAddon()
    if (!addon) {
      return [
      'Warm film',
      'Golden hour',
      'Film print',
      'Teal and orange',
      'Pastel',
      'Bleach bypass',
      'Mono',
      'Cool night',
      'Classic Chrome',
      'Portra 400',
      'Velvia 50',
      'Ricoh GR',
      'Kodak Gold 200',
      'CineStill 800T'
    ]
    }
    return addon.getBuiltInLooks()
  })

  ipcMain.handle('mcp:status', () => mcpServer?.getStatus() ?? null)
  ipcMain.handle('mcp:set-enabled', (_ev, enabled: boolean) => mcpServer?.setEnabled(enabled) ?? null)
  ipcMain.handle('mcp:set-edit-only-mode', (_ev, enabled: boolean) => mcpServer?.setEditOnlyMode(Boolean(enabled)) ?? null)
  ipcMain.handle('mcp:sync-ui-state', (_ev, uiState: Record<string, unknown>) => {
    if (typeof uiState?.edit_only === 'boolean') {
      mcpServer?.setEditOnlyMode(uiState.edit_only)
    }
    const addon = getNativeAddon()
    if (!addon?.syncUiState) return false
    return addon.syncUiState(JSON.stringify(uiState))
  })
  ipcMain.handle('mcp:agents-status', () => getAgentClientsStatus())
  ipcMain.handle('mcp:connect-agent', (_ev, id: AgentClientId) => {
    const endpoint = mcpServer?.getStatus().endpoint || 'http://127.0.0.1:47920/mcp'
    return connectAgentClient(id, endpoint)
  })
  ipcMain.handle('mcp:disconnect-agent', (_ev, id: AgentClientId) => disconnectAgentClient(id))
  ipcMain.handle('mcp:cli-path', () => locateCliBinary())
  ipcMain.handle('clipboard:write', (_ev, text: string) => {
    clipboard.writeText(text)
    return true
  })
  ipcMain.handle('clipboard:read', () => clipboard.readText())
  ipcMain.handle('clipboard:read-image', () => {
    try {
      const image = clipboard.readImage()
      if (image.isEmpty()) return null
      return `data:image/png;base64,${image.toPNG().toString('base64')}`
    } catch {
      return null
    }
  })

  ipcMain.handle('ai:analyze-media', async (_ev, filePath: string, kind: string) => {
    const addon = getNativeAddon()
    if (!addon) return { ok: false }
    try {
      const json = addon.analyzeMediaAsync
        ? await addon.analyzeMediaAsync(filePath, kind)
        : addon.analyzeMedia(filePath, kind)
      return JSON.parse(json)
    } catch {
      return { ok: false }
    }
  })

  ipcMain.handle('ai:auto-edit', async () => {
    const addon = getNativeAddon()
    if (!addon) return { ok: false, error: 'Native addon not loaded' }
    const worker = 'Auto Edit'
    const color = resolveAgentColor(worker)
    const startedAt = Date.now()
    const sendStage = (ev: MagicStageEvent): void => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:magic-stage', ev)
      }
    }
    sendStage({
      state: 'analyzing',
      worker,
      color,
      activity: 'Analyzing footage & beats...'
    })
    const res = addon.autoEditAsync ? await addon.autoEditAsync() : addon.autoEdit()
    if (!res.ok) {
      sendStage({ state: 'idle', worker, color })
      return res
    }
    const elapsedMs = Math.max(1, Date.now() - startedAt)
    const detail = elapsedMs < 1000 ? `${elapsedMs}ms · Beat-Sync AI` : `${(elapsedMs / 1000).toFixed(1)}s · Beat-Sync AI`
    const ops = (Array.isArray(res.showOps) ? res.showOps : []) as unknown as MagicShowOp[]
    const ghosts = (Array.isArray(res.ghostClips) ? res.ghostClips : []) as unknown as MagicGhostClip[]
    const summary = res.summary || `Auto Edit placed ${ghosts.length} clip(s)`

    let showPlan: MagicShowPlan | undefined
    if (res.baseRoomJson && res.finalRoomJson && ops.length > 0) {
      showPlan = {
        id: randomUUID(),
        agent: worker,
        color,
        summary,
        detail,
        baseRoomJson: res.baseRoomJson,
        finalRoomJson: res.finalRoomJson,
        ops,
        ghostClips: ghosts,
        source: 'auto_edit'
      }
      sendStage({
        state: 'editing',
        worker,
        color,
        activity: 'Assembling beat-synced cut...',
        ghostClips: ghosts,
        showPlan,
        note: {
          agent: worker,
          text: summary,
          detail,
          changed: true
        }
      })
    } else {
      sendStage({
        state: 'done',
        worker,
        color,
        note: { agent: worker, text: summary, detail, changed: true }
      })
    }
    return { ...res, showPlan }
  })

  ipcMain.handle('ai:search-media', async (_ev, shows: string, said: string) => {
    const args: Record<string, unknown> = {}
    if (typeof shows === 'string' && shows.length > 0) args.shows = shows
    if (typeof said === 'string' && said.length > 0) args.said = said
    const mcpRes = await callNativeMcpTool('search_media', args)
    if (mcpRes.ok && mcpRes.data) {
      return mcpRes.data
    }
    return { found: [] }
  })

  // Helper: invoke a native MCP tool asynchronously off Electron's main thread as a universal bridge.
  const callNativeMcpTool = async (
    toolName: string,
    args: Record<string, unknown>
  ): Promise<{ ok: boolean; data?: Record<string, unknown>; updatedRoomJson?: string; error?: string }> => {
    const addon = getNativeAddon()
    if (!addon?.mcpDispatch && !addon?.mcpDispatchAsync) return { ok: false, error: 'Native addon not loaded' }
    await projectSyncGate.waitForIdle({ propagateFailure: toolName !== 'open_project' })
    try {
      const effectiveArgs = injectCapcutCryptoExportConfig(
        toolName,
        args || {},
        getCapcutCryptoConfigStore().load(),
        resolveDefaultJyDraftcAdapterPath()
      )
      const req = JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: toolName, arguments: effectiveArgs }
      })
      const res = addon.mcpDispatchAsync
        ? await addon.mcpDispatchAsync(req, 'DirectCutUI', '')
        : addon.mcpDispatch(req, 'DirectCutUI', '')
      if (res.liveProjectMutated) markNativeProjectTouched()
      const extracted = extractMcpToolPayload(res.responseJson)
      if (!extracted.ok) return { ok: false, error: extracted.text || 'MCP error' }
      const text = extracted.text || '{}'
      let data: Record<string, unknown> = {}
      try {
        data = JSON.parse(text) as Record<string, unknown>
      } catch {
        data = { message: text }
      }
      return { ok: true, data, updatedRoomJson: res.updatedRoomJson }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  // Helper: UTF-8 BOM safe SRT/VTT fallback parser & serializer.
  const parseSubtitleFallback = (rawText: string): Array<{ time: number; text: string }> => {
    const clean = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    const blocks = clean.split(/\n{2,}/)
    const cues: Array<{ time: number; text: string }> = []
    const tsRe = /(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->/
    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
      const tsIdx = lines.findIndex((l) => tsRe.test(l))
      if (tsIdx < 0) continue
      const m = lines[tsIdx].match(tsRe)
      if (!m) continue
      const h = m[1] ? parseInt(m[1].replace(':', ''), 10) : 0
      const min = parseInt(m[2], 10)
      const sec = parseInt(m[3], 10)
      const ms = parseInt(m[4], 10)
      const time = Math.round((h * 3600 + min * 60 + sec + ms / 1000) * 1000) / 1000
      const text = lines.slice(tsIdx + 1).join(' ').replace(/<[^>]+>/g, '').trim()
      if (text) cues.push({ time, text })
    }
    return cues.sort((a, b) => a.time - b.time)
  }

  const formatCueTs = (sec: number, sep: ',' | '.'): string => {
    const clamped = Math.max(0, sec)
    const totalMs = Math.round(clamped * 1000)
    const ms = totalMs % 1000
    const totalS = Math.floor(totalMs / 1000)
    const s = totalS % 60
    const m = Math.floor(totalS / 60) % 60
    const h = Math.floor(totalS / 3600)
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`
  }

  const serializeSubtitlesFallback = (
    roomJson: string,
    format: 'srt' | 'vtt'
  ): { text: string; cueCount: number } => {
    const parsed = JSON.parse(roomJson) as { project?: Record<string, unknown> }
    const proj = (parsed.project ?? parsed) as Record<string, unknown>
    const caps = (proj.captions as { overrides?: Array<{ time: number; text: string }> } | undefined)
    const fixes = (proj.captionFixes as Record<string, string> | undefined) ?? {}
    const fixKeys = Object.keys(fixes).sort((a, b) => b.length - a.length)
    const applyFixes = (s: string): string => {
      let out = s
      for (const k of fixKeys) {
        if (k) out = out.split(k).join(fixes[k])
      }
      return out
    }
    const overrides = [...(caps?.overrides ?? [])].sort((a, b) => a.time - b.time)
    const sep: ',' | '.' = format === 'vtt' ? '.' : ','
    const parts: string[] = []
    if (format === 'vtt') parts.push('WEBVTT\n')
    for (let i = 0; i < overrides.length; i++) {
      const start = overrides[i].time
      const nextStart = i + 1 < overrides.length ? overrides[i + 1].time : start + 2.5
      const end = Math.max(start + 0.5, Math.min(start + 4.0, nextStart - 0.05))
      const line = applyFixes(overrides[i].text)
      if (format === 'srt') {
        parts.push(`${i + 1}\n${formatCueTs(start, sep)} --> ${formatCueTs(end, sep)}\n${line}\n`)
      } else {
        parts.push(`${formatCueTs(start, sep)} --> ${formatCueTs(end, sep)}\n${line}\n`)
      }
    }
    return { text: parts.join('\n'), cueCount: overrides.length }
  }

  ipcMain.handle(
    'ai:remove-silences',
    async (
      _ev,
      opts: {
        clipId?: string
        track?: string
        thresholdDb?: number
        minSilenceSec?: number
        paddingSec?: number
        dryRun?: boolean
      }
    ) => {
      const addon = getNativeAddon()
      if (!addon) return { ok: false, error: 'Native addon not loaded' }
      const payload: Record<string, unknown> = {
        threshold_db: opts?.thresholdDb ?? -36,
        min_silence_sec: opts?.minSilenceSec ?? 0.45,
        padding_sec: opts?.paddingSec ?? 0.08,
        dry_run: Boolean(opts?.dryRun)
      }
      if (opts?.clipId) payload.clip_id = opts.clipId
      if (opts?.track) payload.track = opts.track

      if (addon.removeSilencesAsync || addon.removeSilences) {
        try {
          const payloadStr = JSON.stringify(payload)
          const raw = addon.removeSilencesAsync
            ? await addon.removeSilencesAsync(payloadStr)
            : addon.removeSilences!(payloadStr)
          const obj = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>
          const report =
            typeof obj.reportJson === 'string'
              ? JSON.parse(obj.reportJson)
              : (obj.report ?? obj)
          return {
            ok: obj.ok !== false,
            error: typeof obj.error === 'string' ? obj.error : undefined,
            roomJson: typeof obj.roomJson === 'string' ? obj.roomJson : undefined,
            report
          }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      }

      const mcpRes = await callNativeMcpTool('remove_silences', payload)
      if (!mcpRes.ok) return { ok: false, error: mcpRes.error }
      return { ok: true, roomJson: mcpRes.updatedRoomJson, report: mcpRes.data }
    }
  )

  ipcMain.handle('captions:import-dialog', async (_ev, roomJson: string, replace = true) => {
    const res = await dialog.showOpenDialog({
      title: 'Import Subtitles (.srt / .vtt)',
      filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, error: 'Canceled' }
    }
    const filePath = res.filePaths[0]
    const format = extname(filePath).toLowerCase() === '.vtt' ? 'vtt' : 'srt'
    const addon = getNativeAddon()

    if (addon?.importCaptionsFile) {
      try {
        const raw = addon.importCaptionsFile(roomJson, filePath, replace)
        const obj = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>
        if (obj.ok !== false && typeof obj.roomJson === 'string') {
          return {
            ok: true,
            roomJson: obj.roomJson,
            cueCount: Number(obj.cueCount ?? obj.cue_count ?? 0),
            format: String(obj.format ?? format),
            path: filePath
          }
        }
        if (obj.error) return { ok: false, error: String(obj.error) }
      } catch {
        // fall through to JS parser fallback
      }
    }

    try {
      const content = readFileSync(filePath, 'utf-8')
      const cues = parseSubtitleFallback(content)
      const parsed = JSON.parse(roomJson) as { version?: number; project?: Record<string, unknown> }
      const proj = (parsed.project ?? parsed) as Record<string, unknown>
      const existing = (proj.captions as { hidden?: boolean; style?: Record<string, unknown>; overrides?: Array<{ time: number; text: string }> } | undefined)
      const merged = replace ? cues : [...(existing?.overrides ?? []), ...cues].sort((a, b) => a.time - b.time)
      proj.captions = {
        hidden: existing?.hidden ?? false,
        style: existing?.style ?? { size: 64, y: 0.78, highlight: true },
        overrides: merged
      }
      const nextJson = JSON.stringify(parsed.project ? parsed : { version: 1, project: proj })
      return { ok: true, roomJson: nextJson, cueCount: cues.length, format, path: filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle(
    'captions:export-dialog',
    async (_ev, roomJson: string, format: 'srt' | 'vtt', suggestedName: string) => {
      const ext = format === 'vtt' ? 'vtt' : 'srt'
      const saveRes = await dialog.showSaveDialog({
        title: `Export ${ext.toUpperCase()} Subtitles`,
        defaultPath: `${suggestedName}.${ext}`,
        filters: [{ name: `${ext.toUpperCase()} Subtitles`, extensions: [ext] }]
      })
      if (saveRes.canceled || !saveRes.filePath) {
        return { ok: false, error: 'Canceled' }
      }
      const addon = getNativeAddon()
      if (addon?.exportCaptionsFile) {
        try {
          const raw = addon.exportCaptionsFile(roomJson, saveRes.filePath, ext)
          const obj = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>
          if (obj.ok !== false) {
            return {
              ok: true,
              outputPath: saveRes.filePath,
              cueCount: Number(obj.cueCount ?? obj.cue_count ?? 0),
              format: ext
            }
          }
          if (obj.error) return { ok: false, error: String(obj.error) }
        } catch {
          // fall through to JS serializer fallback
        }
      }

      try {
        const { text, cueCount } = serializeSubtitlesFallback(roomJson, ext)
        const tmpPath = `${saveRes.filePath}.${process.pid}.${Date.now()}.tmp`
        writeFileSync(tmpPath, text, 'utf-8')
        renameSync(tmpPath, saveRes.filePath)
        return { ok: true, outputPath: saveRes.filePath, cueCount, format: ext }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )

  ipcMain.handle(
    'project:health-check',
    async (
      _ev,
      roomJson: string,
      opts?: {
        auto_fix?: boolean
        fix_codes?: string[]
        prune_unused_media?: boolean
        check_loudness?: boolean
      }
    ) => {
      const addon = getNativeAddon()
      const payload = {
        auto_fix: Boolean(opts?.auto_fix),
        ...(opts?.fix_codes ? { fix_codes: opts.fix_codes } : {}),
        prune_unused_media: Boolean(opts?.prune_unused_media),
        check_loudness: Boolean(opts?.check_loudness)
      }

      if (addon?.runProjectHealthCheckAsync || addon?.runProjectHealthCheck) {
        try {
          const payloadStr = JSON.stringify(payload)
          const raw = addon.runProjectHealthCheckAsync
            ? await addon.runProjectHealthCheckAsync(roomJson, payloadStr)
            : addon.runProjectHealthCheck!(roomJson, payloadStr)
          const obj = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown>
          const report =
            typeof obj.reportJson === 'string'
              ? JSON.parse(obj.reportJson)
              : (obj.report ?? obj)
          const nextRoom =
            typeof obj.roomJson === 'string'
              ? obj.roomJson
              : typeof obj.updatedRoomJson === 'string'
                ? obj.updatedRoomJson
                : undefined
          return {
            ok: obj.ok !== false,
            error: typeof obj.error === 'string' ? obj.error : undefined,
            report,
            roomJson: nextRoom
          }
        } catch {
          // fall through to MCP bridge
        }
      }

      const mcpRes = await callNativeMcpTool('project_health_check', payload)
      if (mcpRes.ok) {
        return { ok: true, report: mcpRes.data, roomJson: mcpRes.updatedRoomJson }
      }
      return { ok: false, error: mcpRes.error || 'Health check unavailable' }
    }
  )

  ipcMain.handle('media:relink-file-dialog', async (_ev, assetId: string) => {
    const res = await dialog.showOpenDialog({
      title: 'Relink Missing Media File',
      filters: [
        {
          name: 'Media Files',
          extensions: [
            'mp4', 'mov', 'mkv', 'webm', 'avi', 'mxf', 'ts', 'mts', 'm2ts',
            'wav', 'mp3', 'aac', 'm4a', 'flac', 'ogg', 'opus',
            'png', 'jpg', 'jpeg', 'webp'
          ]
        }
      ],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, canceled: true, error: 'Canceled' }
    }
    const newPath = res.filePaths[0]
    const mcpRes = await callNativeMcpTool('relink_media', { asset_id: assetId, new_path: newPath })
    if (!mcpRes.ok) {
      return { ok: false, error: mcpRes.error || 'Relink failed' }
    }
    return {
      ok: true,
      relinkedCount: Number(mcpRes.data?.relinked_count ?? 0),
      remainingMissing: Number(mcpRes.data?.remaining_missing ?? 0),
      newPath,
      roomJson: mcpRes.updatedRoomJson
    }
  })

  ipcMain.handle('media:relink-dir-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Select Folder to Auto-Relink Missing Media',
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, canceled: true, error: 'Canceled' }
    }
    const searchDir = res.filePaths[0]
    const mcpRes = await callNativeMcpTool('relink_media', { search_dir: searchDir })
    if (!mcpRes.ok) {
      return { ok: false, error: mcpRes.error || 'Folder scan relink failed' }
    }
    return {
      ok: true,
      relinkedCount: Number(mcpRes.data?.relinked_count ?? 0),
      remainingMissing: Number(mcpRes.data?.remaining_missing ?? 0),
      searchDir,
      roomJson: mcpRes.updatedRoomJson
    }
  })

  ipcMain.handle(
    'ai:transcribe-media',
    async (
      _ev,
      roomJson: string,
      opts?: {
        assetId?: string
        language?: string
        whisperBin?: string
        modelPath?: string
        force?: boolean
        vadFallback?: boolean
        applyToCaptions?: boolean
        maxCharsPerLine?: number
        replaceExisting?: boolean
        oneClickStyled?: boolean
        preset?: string
      }
    ) => {
      const addon = getNativeAddon()
      const prefs = loadAppPrefs()
      const merged = {
        assetId: opts?.assetId ?? '',
        language: opts?.language ?? 'auto',
        whisperBin: opts?.whisperBin || prefs.whisperBin || '',
        modelPath: opts?.modelPath || prefs.whisperModel || '',
        force: Boolean(opts?.force),
        vadFallback: opts?.vadFallback ?? true,
        applyToCaptions: opts?.applyToCaptions ?? true,
        maxCharsPerLine: opts?.maxCharsPerLine ?? 36,
        replaceExisting: opts?.replaceExisting ?? true,
        ...(opts?.oneClickStyled !== undefined ? { oneClickStyled: Boolean(opts.oneClickStyled) } : {}),
        ...(opts?.preset ? { preset: opts.preset } : {})
      }
      if (!opts?.oneClickStyled && (addon?.transcribeMediaAsync || addon?.transcribeMedia)) {
        try {
          const mergedStr = JSON.stringify(merged)
          return addon.transcribeMediaAsync
            ? await addon.transcribeMediaAsync(roomJson, mergedStr)
            : addon.transcribeMedia!(roomJson, mergedStr)
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      }
      const mcpRes = await callNativeMcpTool('transcribe_media', {
        ...(merged.assetId ? { asset_id: merged.assetId } : {}),
        language: merged.language,
        ...(merged.whisperBin ? { whisper_bin: merged.whisperBin } : {}),
        ...(merged.modelPath ? { model_path: merged.modelPath } : {}),
        force: merged.force,
        vad_fallback: merged.vadFallback,
        apply_to_captions: merged.applyToCaptions,
        max_chars_per_line: merged.maxCharsPerLine,
        replace_existing: merged.replaceExisting,
        ...(opts?.oneClickStyled ? { one_click_styled: true } : {}),
        ...(opts?.preset ? { preset: opts.preset } : {})
      })
      if (!mcpRes.ok) return { ok: false, error: mcpRes.error || 'Transcription unavailable' }
      return {
        ok: true,
        status: String(mcpRes.data?.status ?? 'ready'),
        backend: String(mcpRes.data?.backend ?? 'unknown'),
        note: String(mcpRes.data?.note ?? ''),
        language: String(mcpRes.data?.language ?? merged.language),
        wordCount: Number(mcpRes.data?.word_count ?? 0),
        cueCount: Number(mcpRes.data?.cues_written ?? 0),
        fullText: String(mcpRes.data?.full_text ?? ''),
        roomJson: mcpRes.updatedRoomJson
      }
    }
  )

  ipcMain.handle('settings:pick-file-dialog', async (_ev, kind: 'whisperBin' | 'whisperModel') => {
    const isBin = kind === 'whisperBin'
    const res = await dialog.showOpenDialog({
      title: isBin ? 'Select whisper.cpp CLI Executable' : 'Select Whisper GGML Model (.bin)',
      filters: isBin
        ? [{ name: 'Executable', extensions: process.platform === 'win32' ? ['exe', 'cmd', 'bat'] : ['*'] }]
        : [{ name: 'Whisper GGML Model', extensions: ['bin', 'gguf'] }],
      properties: ['openFile']
    })
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0]
  })

  const magicCallbacks: MagicDispatchCallbacks = {
    onProjectMutated: (updatedRoomJson: string) => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:project-updated', updatedRoomJson)
      }
    },
    onPlaybackChanged: (action: string, time: number) => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:playback', { action, time })
      }
    },
    onUiStatePatched: (patch: Record<string, unknown>) => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:ui-patched', patch)
      }
    },
    onProjectMetaChanged: (title: string, filePath: string) => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:project-meta', { title, filePath })
      }
    },
    onSwarmEvent: (ev: SwarmEvent) => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:swarm-event', ev)
      }
    },
    onMagicStage: (ev: MagicStageEvent) => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:magic-stage', ev)
      }
    },
    getMcpEndpoint: () => mcpServer?.getStatus().endpoint || 'http://127.0.0.1:47920/mcp'
  }

  ipcMain.handle('magic:get-config', () => loadMagicConfig())
  ipcMain.handle('magic:set-config', (_ev, patch: Partial<MagicConfig>) => saveMagicConfig(patch))
  ipcMain.handle('settings:get-prefs', () => loadAppPrefs())
  ipcMain.handle('settings:set-prefs', (_ev, patch: Partial<AppPrefs>) => {
    const saved = saveAppPrefs(patch)
    if (patch.language !== undefined || patch.recentFiles !== undefined) {
      buildAndSetApplicationMenu()
    }
    if (typeof patch.editOnlyMode === 'boolean') {
      mcpServer?.setEditOnlyMode(patch.editOnlyMode)
    }
    return saved
  })
  ipcMain.handle('magic:detect-models', () => detectLocalModels())
  ipcMain.handle('gpu:get-live-metrics', () => queryGpuLiveMetrics())
  ipcMain.handle('magic:launch-login', (_ev, provider: 'claude-cli' | 'codex-cli') => launchMagicCliLogin(provider))
  ipcMain.handle('magic:run', (_ev, req: MagicRunRequest) => runMagicPrompt(req, magicCallbacks))
  ipcMain.handle('magic:abort', () => abortMagic(magicCallbacks))
  ipcMain.handle('magic:commit-draft', (_ev, token: string, skipShow = false) =>
    commitMagicDraft(token, magicCallbacks, { skipShow: Boolean(skipShow) })
  )
  ipcMain.handle('magic:discard-draft', (_ev, token: string) => discardMagicDraft(token, magicCallbacks))

  const getModelManager = (): DesktopModelManager => {
    if (!modelManager) {
      modelManager = new DesktopModelManager(
        (ev: ModelDownloadProgress) => {
          if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send('models:progress', ev)
          }
        },
        (queue) => {
          if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send('models:queue', queue)
          }
        }
      )
    }
    return modelManager
  }
  ipcMain.handle('models:list', () => getModelManager().getSnapshot())
  ipcMain.handle('models:queue', () => getModelManager().getDownloadQueue())
  ipcMain.handle('models:download', (_ev, id: string) => getModelManager().downloadModel(id))
  ipcMain.handle('models:pause', (_ev, id?: string) => getModelManager().pauseDownload(id))
  ipcMain.handle('models:resume', (_ev, id?: string) => getModelManager().resumeDownload(id))
  ipcMain.handle('models:cancel', (_ev, id: string) => getModelManager().cancelDownload(id))
  ipcMain.handle('models:cancel-all', () => getModelManager().cancelAllDownloads())
  ipcMain.handle('models:clear-finished', () => getModelManager().clearFinishedDownloads())
  ipcMain.handle('models:remove-download', (_ev, taskId: string) => getModelManager().removeDownloadTask(taskId))
  ipcMain.handle('models:activate', (_ev, id: string) => getModelManager().activateModel(id))
  ipcMain.handle('models:delete', (_ev, id: string) => getModelManager().deleteModel(id))
  ipcMain.handle('models:set-mirror', (_ev, mirror: ModelMirrorMode) => getModelManager().setMirror(mirror))
  ipcMain.handle('models:open-folder', () => getModelManager().openModelsFolder())
  ipcMain.handle('models:set-onnx-runtime', (_ev, dllPath: string) => getModelManager().setOnnxRuntimePath(dllPath))
  ipcMain.handle('models:pick-onnx-runtime', async () => {
    const extList = process.platform === 'win32' ? ['dll'] : process.platform === 'darwin' ? ['dylib'] : ['so']
    const picked = await dialog.showOpenDialog({
      title: 'Select ONNX Runtime Shared Library',
      filters: [{ name: 'ONNX Runtime Library', extensions: extList }],
      properties: ['openFile']
    })
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true, snapshot: getModelManager().getSnapshot() }
    }
    return getModelManager().setOnnxRuntimePath(picked.filePaths[0])
  })
  ipcMain.handle('models:import-local', async (_ev, id: string, explicitPath?: string) => {
    let sourcePath = explicitPath
    if (!sourcePath) {
      const spec = BUILTIN_MODEL_CATALOG.find((m) => m.id === id)
      const isBinPack = Boolean(spec?.filename?.toLowerCase().endsWith('.bin') && spec.kind !== 'whisper')
      const isOnnx = !isBinPack && (spec ? spec.kind !== 'whisper' : id.startsWith('onnx-') || id === 'silero-vad' || id.includes('vad'))
      const picked = await dialog.showOpenDialog({
        title: isBinPack
          ? 'Import Local Voice Pack (.bin / .npy / .npz)'
          : isOnnx
            ? 'Import Local ONNX Model (.onnx)'
            : 'Import Local Whisper GGML Model (.bin / .gguf)',
        filters: isBinPack
          ? [{ name: 'Voice Embeddings Pack', extensions: ['bin', 'npy', 'npz'] }]
          : isOnnx
            ? [{ name: 'ONNX Model', extensions: ['onnx'] }]
            : [{ name: 'Whisper GGML Model', extensions: ['bin', 'gguf'] }],
        properties: ['openFile']
      })
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, canceled: true, snapshot: getModelManager().getSnapshot() }
      }
      sourcePath = picked.filePaths[0]
    }
    return getModelManager().importLocalModel(id, sourcePath)
  })

  // v2.7.0+: SIL OFL 1.1 Open-Source Commercial CJK Font Download Manager (zero bundled font binaries)
  const getFontManager = (): FontManager => {
    if (!fontManager) {
      fontManager = new FontManager({
        onProgress: (ev: FontDownloadProgress) => {
          if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send('fonts:progress', ev)
          }
        },
        onQueue: (queue) => {
          if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send('fonts:queue', queue)
          }
        },
        onOpenFolder: async (dirPath) => {
          await shell.openPath(dirPath)
        }
      })
    }
    return fontManager
  }
  ipcMain.handle('fonts:list', () => getFontManager().getSnapshot())
  ipcMain.handle('fonts:queue', () => getFontManager().getDownloadQueue())
  ipcMain.handle('fonts:download', (_ev, id: string) => getFontManager().downloadFont(id))
  ipcMain.handle('fonts:download-pack', (_ev, packId: FontPackId) => getFontManager().downloadPack(packId))
  ipcMain.handle('fonts:pause', (_ev, id?: string) => getFontManager().pauseDownload(id))
  ipcMain.handle('fonts:resume', (_ev, id?: string) => getFontManager().resumeDownload(id))
  ipcMain.handle('fonts:cancel', (_ev, id: string) => getFontManager().cancelDownload(id))
  ipcMain.handle('fonts:clear-finished', () => getFontManager().clearFinishedDownloads())
  ipcMain.handle('fonts:remove', (_ev, id: string) => getFontManager().removeFont(id))
  ipcMain.handle('fonts:set-mirror', (_ev, mirror: FontMirrorMode, customBaseUrl?: string) =>
    getFontManager().setMirror(mirror, customBaseUrl)
  )
  ipcMain.handle('fonts:open-folder', () => getFontManager().openFontsFolder())
  ipcMain.handle('fonts:import-local', async (_ev, id: string, explicitPath?: string) => {
    let sourcePath = explicitPath
    if (!sourcePath) {
      const picked = await dialog.showOpenDialog({
        title: 'Import Local Open-Source Font (.ttf / .otf / .ttc)',
        filters: [{ name: 'Font Files', extensions: ['ttf', 'otf', 'ttc'] }],
        properties: ['openFile']
      })
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, canceled: true, snapshot: getFontManager().getSnapshot() }
      }
      sourcePath = picked.filePaths[0]
    }
    const res = await getFontManager().importLocalFont(id, sourcePath)
    return { ...res, snapshot: getFontManager().getSnapshot() }
  })

  folderWatcher = new DesktopFolderWatcher((ev: DiskFolderChangedEvent) => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('folders:disk-changed', ev)
    }
  })
  ipcMain.handle('folders:watch', (_ev, entries: WatchedFolderDescriptor[]) =>
    folderWatcher!.watchFolders(Array.isArray(entries) ? entries : [])
  )
  ipcMain.handle('folders:unwatch', (_ev, folderId?: string) => {
    if (folderId && typeof folderId === 'string') {
      return folderWatcher!.unwatchFolder(folderId)
    }
    folderWatcher!.unwatchAll()
    return true
  })
  ipcMain.handle('folders:sync-disk', (_ev, entries: WatchedFolderDescriptor[]) =>
    folderWatcher!.syncDiskFolders(Array.isArray(entries) ? entries : [])
  )
  ipcMain.handle('folders:pick-watch-dir', async () => {
    const picked = await dialog.showOpenDialog({
      title: 'Mount Local Media Folder (Watch Folder)',
      properties: ['openDirectory']
    })
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true as const }
    }
    const dir = resolve(picked.filePaths[0])
    const scan = scanMediaFilesInDiskDir(dir)
    return {
      canceled: false as const,
      diskPath: dir.replace(/\\/g, '/'),
      name: basename(dir) || dir,
      files: scan.files
    }
  })
  ipcMain.handle('cases:list', () => listCaseLibrary())
  ipcMain.handle('cases:load', (_ev, caseId: string, mode: 'direct' | 'animated' = 'direct', variantId?: string) =>
    loadCaseTemplate(caseId, mode, variantId)
  )

  const resolveAudioLibraryDirAsync = async (): Promise<string | null> => {
    const candidates = [
      resolve(app.getAppPath(), '..', '..', 'samples', 'audio-library'),
      resolve(app.getAppPath(), '..', '..', '..', '..', 'samples', 'audio-library'),
      resolve(__dirname, '..', '..', '..', '..', 'samples', 'audio-library'),
      resolve(process.cwd(), 'samples', 'audio-library'),
      resolve(process.cwd(), '..', '..', 'samples', 'audio-library'),
      resolve(process.resourcesPath, 'samples', 'audio-library')
    ]
    for (const dir of candidates) {
      try {
        await fsp.access(join(dir, 'manifest.json'))
        return dir
      } catch {
        // try next candidate
      }
    }
    return null
  }

  let imageHistoryStoreInstance: ImageHistoryStore | null = null
  const getImageHistoryStore = (): ImageHistoryStore => {
    if (!imageHistoryStoreInstance) {
      const overridePath = (process.env.DIRECTCUT_IMAGE_HISTORY_PATH || '').trim()
      imageHistoryStoreInstance = new ImageHistoryStore(overridePath || join(app.getPath('userData'), 'image-generation-history.db'))
    }
    return imageHistoryStoreInstance
  }

  ipcMain.handle('image-history:list', async () => {
    try {
      const store = getImageHistoryStore()
      return { ok: true, items: store.list(), filePath: store.getFilePath(), backend: store.getBackend() }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('image-history:add', async (_ev, rawEntry: unknown) => {
    const clean = sanitizeImageHistoryEntry(rawEntry)
    const store = getImageHistoryStore()
    if (!clean) return { ok: false, items: store.list(), error: 'Invalid image history entry' }
    try {
      return { ok: true, items: store.add(clean) }
    } catch (err) {
      return { ok: false, items: store.list(), error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('image-history:remove', async (_ev, id: string) => {
    try {
      return { ok: true, items: getImageHistoryStore().remove(String(id || '')) }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('image-history:favorite', async (_ev, id: string, favorite: boolean) => {
    try {
      return { ok: true, items: getImageHistoryStore().setFavorite(String(id || ''), Boolean(favorite)) }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('image-history:clear', async () => {
    try {
      getImageHistoryStore().clear()
      return { ok: true, items: [] }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })

  let videoHistoryStoreInstance: VideoHistoryStore | null = null
  const getVideoHistoryStore = (): VideoHistoryStore => {
    if (!videoHistoryStoreInstance) {
      const overridePath = (process.env.DIRECTCUT_VIDEO_HISTORY_PATH || '').trim()
      videoHistoryStoreInstance = new VideoHistoryStore(overridePath || join(app.getPath('userData'), 'video-generation-history.db'))
    }
    return videoHistoryStoreInstance
  }

  ipcMain.handle('video-history:list', async () => {
    try {
      const store = getVideoHistoryStore()
      return { ok: true, items: store.list(), filePath: store.getFilePath(), backend: store.getBackend() }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('video-history:add', async (_ev, rawEntry: unknown) => {
    const clean = sanitizeVideoHistoryEntry(rawEntry)
    const store = getVideoHistoryStore()
    if (!clean) return { ok: false, items: store.list(), error: 'Invalid video history entry' }
    try {
      return { ok: true, items: store.add(clean) }
    } catch (err) {
      return { ok: false, items: store.list(), error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('video-history:remove', async (_ev, id: string) => {
    try {
      return { ok: true, items: getVideoHistoryStore().remove(String(id || '')) }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('video-history:favorite', async (_ev, id: string, favorite: boolean) => {
    try {
      return { ok: true, items: getVideoHistoryStore().setFavorite(String(id || ''), Boolean(favorite)) }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('video-history:clear', async () => {
    try {
      getVideoHistoryStore().clear()
      return { ok: true, items: [] }
    } catch (err) {
      return { ok: false, items: [], error: err instanceof Error ? err.message : String(err) }
    }
  })

  app.on('will-quit', () => {
    imageHistoryStoreInstance?.close()
    imageHistoryStoreInstance = null
    videoHistoryStoreInstance?.close()
    videoHistoryStoreInstance = null
  })

  ipcMain.handle('sound-library:list', async () => {
    const dir = await resolveAudioLibraryDirAsync()
    if (!dir) return { ok: false, error: 'audio-library manifest.json not found', items: [] }
    try {
      const manifest = JSON.parse(await fsp.readFile(join(dir, 'manifest.json'), 'utf8')) as {
        license?: string
        items?: Array<Record<string, unknown>>
      }
      const items = await Promise.all(
        (manifest.items ?? []).map(async (it) => {
          const fname = String(it.filename ?? '')
          const absPath = join(dir, fname)
          let exists = false
          try {
            await fsp.access(absPath)
            exists = true
          } catch {
            exists = false
          }
          return {
            ...it,
            absPath: absPath.replace(/\\/g, '/'),
            exists
          }
        })
      )
      return { ok: true, libraryDir: dir.replace(/\\/g, '/'), license: manifest.license ?? 'CC0-1.0', items }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err), items: [] }
    }
  })

  ipcMain.handle('sound-library:preview', async (_ev, soundId: string) => {
    const dir = await resolveAudioLibraryDirAsync()
    if (!dir) return { ok: false, error: 'audio-library directory not found' }
    try {
      const manifest = JSON.parse(await fsp.readFile(join(dir, 'manifest.json'), 'utf8')) as {
        items?: Array<{ id?: string; filename?: string }>
      }
      const hit = (manifest.items ?? []).find((it) => it.id === soundId)
      if (!hit || !hit.filename) return { ok: false, error: `Unknown sound_id: ${soundId}` }
      const fp = join(dir, basename(hit.filename))
      try {
        await fsp.access(fp)
      } catch {
        return { ok: false, error: `Missing audio file: ${hit.filename}` }
      }
      const b64 = (await fsp.readFile(fp)).toString('base64')
      return { ok: true, dataUrl: `data:audio/ogg;base64,${b64}` }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // v2.0.0+: Direct desktop-UI bridge to native MCP tools (Wave 1-5)
  const ALLOWED_DESKTOP_MCP_TOOLS = new Set([
    'script_edit',
    'transcript_edit',
    'verify_export_qa',
    'view_contact_sheet',
    'manage_versions',
    'get_scopes',
    'transcribe_media',
    'set_fx_stack',
    'manage_keyframes',
    'apply_layout_and_reframe',
    'track_and_safe_zones',
    'multicam_edit',
    'ffmpeg_filter',
    'set_transition',
    'set_grade',
    'set_captions',
    'quick_timeline_ops',
    'set_transform',
    // Wave 5 tools & extensions (#90-#95)
    'manage_masks',
    'enhance_and_stabilize',
    'separate_vocals',
    'generate_speech',
    'record_voiceover',
    'manage_proxies',
    'set_speed_ramp',
    'set_effects',
    'export',
    // Wave 6 tools (#96-#97)
    'interactive_matte',
    'manage_fx_packages',
    // v2.0.0 Unified Studio Bridge & External Engine Manager
    'studio_shots_to_timeline',
    'manage_engine',
    'manage_tela_workers',
    'render_shot_draft',
    // v2.4.0+ External YuE2 Music Studio Bridge
    'manage_music_studio',
    // v2.5.0+ External Voice & Voiceprint Studio Bridge (VoxCPM2 + IndexTTS 2.5)
    'manage_voice_studio',
    // v2.6.0+ MV Beat-Sync Pipeline & 5D Forensic QA Auto-Repair
    'build_mv_pipeline',
    'forensic_qa_repair',
    // v2.8.x Extras Casting Studio (28 presets, 16MP 2x6 sheet, lossless crop & feathered patch)
    'manage_extras_studio',
    // v2.8.1+ Delivery Pack (blind review, vertical Chinese plaque, dual clean/signed export & 3-ratio covers)
    'manage_delivery_pack'
  ])

  ipcMain.handle('fx-packages:list', () => listFxPackagesSafe())
  ipcMain.handle('fx-packages:reload', (_ev, extraDirs?: string[]) => reloadFxPackagesSafe(extraDirs))
  ipcMain.handle('fx-packages:run-fixtures', (_ev, pkgId?: string) => runFxPackageFixturesSafe(pkgId))
  ipcMain.handle('onnx:get-status', () => getOnnxRuntimeStatusSafe())
  ipcMain.handle('onnx:set-ep', (_ev, pref: string) => setOnnxExecutionProviderSafe(pref))
  ipcMain.handle(
    'interactive-matte:track-points',
    (_ev, clipId: string, opts?: { sampleStepSec?: number; windowRadius?: number; maxSamples?: number }) =>
      trackInteractiveMattePointsSafe(clipId, opts)
  )

  ipcMain.handle('audio:pick-ref-file', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Select Reference Voice Audio (3–15s)',
      filters: [{ name: 'Audio Files', extensions: ['wav', 'mp3', 'm4a', 'flac', 'ogg', 'aac'] }],
      properties: ['openFile']
    })
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0]
  })

  ipcMain.handle('audio:read-preview-data-url', async (_ev, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: 'Missing filePath' }
    const ext = extname(filePath).toLowerCase()
    const mimeMap: Record<string, string> = {
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.flac': 'audio/flac'
    }
    const mime = mimeMap[ext]
    if (!mime) return { ok: false, error: 'Unsupported audio extension' }
    try {
      const abs = resolve(filePath)
      if (!existsSync(abs)) return { ok: false, error: 'Audio file not found' }
      const buf = await fsp.readFile(abs)
      return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('mcp:call-tool', async (_ev, toolName: string, toolArgs: Record<string, unknown> = {}) => {
    if (!ALLOWED_DESKTOP_MCP_TOOLS.has(toolName)) {
      return { ok: false, error: `Tool not permitted via desktop IPC: ${toolName}` }
    }
    await projectSyncGate.waitForIdle({ propagateFailure: toolName !== 'open_project' })
    const effectiveToolArgs = injectCapcutCryptoExportConfig(
      toolName,
      toolArgs || {},
      getCapcutCryptoConfigStore().load(),
      resolveDefaultJyDraftcAdapterPath()
    )
    if (
      (toolName === 'manage_engine' ||
        toolName === 'manage_music_studio' ||
        toolName === 'manage_voice_studio' ||
        toolName === 'manage_extras_studio' ||
        toolName === 'forensic_qa_repair' ||
        toolName === 'separate_vocals') &&
      desktopToolDelegate?.interceptToolCall
    ) {
      try {
        const intercepted = await desktopToolDelegate.interceptToolCall(toolName, effectiveToolArgs, {
          clientName: 'DirectCutUI',
          draftToken: ''
        })
        if (intercepted) {
          const text = JSON.stringify(intercepted.data)
          const updatedRoomJson =
            typeof intercepted.data.updatedRoomJson === 'string' && intercepted.data.updatedRoomJson
              ? intercepted.data.updatedRoomJson
              : undefined
          return {
            ok: intercepted.ok,
            text,
            data: intercepted.data,
            images: [],
            mutated: Boolean(updatedRoomJson),
            updatedRoomJson
          }
        }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
    const addon = getNativeAddon()
    if (!addon?.mcpDispatch) {
      return { ok: false, error: 'Native MCP engine not loaded' }
    }
    try {
      const reqBody = JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: toolName, arguments: effectiveToolArgs }
      })
      const res = addon.mcpDispatchAsync
        ? await addon.mcpDispatchAsync(reqBody, 'DirectCutUI', '')
        : addon.mcpDispatch(reqBody, 'DirectCutUI', '')
      if (res.liveProjectMutated) markNativeProjectTouched()
      const payload = extractMcpToolPayload(res.responseJson)
      let data: Record<string, unknown> | null = null
      try {
        const parsed = JSON.parse(payload.text) as unknown
        if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>
      } catch {
        data = { text: payload.text }
      }
      let finalOk = payload.ok
      let finalText = payload.text
      if (toolName === 'manage_engine' && desktopToolDelegate?.augmentToolResult) {
        try {
          const augmented = await desktopToolDelegate.augmentToolResult(
            toolName,
            effectiveToolArgs,
            data,
            !payload.ok,
            { clientName: 'DirectCutUI', draftToken: '' }
          )
          if (augmented) {
            data = augmented.data
            finalText = JSON.stringify(augmented.data)
            if (augmented.clearError) finalOk = true
          }
        } catch {
          // keep native payload on optional augment error
        }
      }
      // Single-owner Undo discipline: Renderer initiated this IPC and applies `updatedRoomJson` once via `mutateProject`.
      // Never double-push via `magicCallbacks.onProjectMutated` (which would push a duplicate Undo step).
      return {
        ok: finalOk,
        text: finalText,
        data,
        images: payload.images,
        mutated: Boolean(res.liveProjectMutated),
        updatedRoomJson: res.liveProjectMutated ? res.updatedRoomJson : undefined
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // v1.9.0: Shared project version snapshots (<ai_cache_root>/Versions/<projectKey>/)
  // Delegates to native C++ #77 manage_versions when registered, with byte-identical FileVersionStore fallback.
  ipcMain.handle(
    'versions:action',
    async (
      _ev,
      req: {
        action: 'list' | 'save' | 'restore' | 'delete'
        projectKey?: string
        projectPath?: string
        projectTitle?: string
        roomJson?: string
        versionId?: string
        name?: string
        kind?: 'manual' | 'auto'
      }
    ) => {
      const store = getDesktopVersionStore()
      const projectKey = computeProjectVersionKey(req.projectKey || req.projectPath, req.projectTitle || 'Untitled')
      const addon = getNativeAddon()

      let nativeSupportsVersions = false
      if (addon?.mcpDispatch && addon?.mcpToolList) {
        try {
          const toolList = JSON.parse(addon.mcpToolList()) as Array<{ name?: string }>
          nativeSupportsVersions = Array.isArray(toolList) && toolList.some((t) => t?.name === 'manage_versions')
        } catch {
          nativeSupportsVersions = false
        }
      }

      if (addon?.mcpDispatch && nativeSupportsVersions) {
        try {
          // Flush latest renderer project snapshot into C++ before save/restore so the 200ms sync debounce never saves stale state.
          const roomJsonToSync = req.roomJson
          if ((req.action === 'save' || req.action === 'restore') && roomJsonToSync && (addon.setProjectJsonAsync || addon.setProjectJson)) {
            await projectSyncGate.enqueueSync(async () => {
              markNativeProjectTouched()
              if (addon.setProjectJsonAsync) {
                return await addon.setProjectJsonAsync(roomJsonToSync, req.projectTitle || 'Untitled.room', req.projectPath || '')
              }
              return addon.setProjectJson(roomJsonToSync, req.projectTitle || 'Untitled.room', req.projectPath || '')
            })
          } else {
            await projectSyncGate.waitForIdle({ propagateFailure: false })
          }
          const mcpArgs: Record<string, unknown> = { action: req.action, project_key: projectKey }
          if (req.versionId) mcpArgs.version_id = req.versionId
          if (req.name) mcpArgs.name = req.name
          if (req.kind) mcpArgs.kind = req.kind
          const verReq = JSON.stringify({
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'tools/call',
            params: { name: 'manage_versions', arguments: mcpArgs }
          })
          const res = addon.mcpDispatchAsync
            ? await addon.mcpDispatchAsync(verReq, 'DirectCutUI', '')
            : addon.mcpDispatch(verReq, 'DirectCutUI', '')
          if (res.liveProjectMutated) markNativeProjectTouched()
          const rawRpc = JSON.parse(res.responseJson) as { error?: { code?: number; message?: string } }
          if (rawRpc.error && rawRpc.error.code !== -32601) {
            return { ok: false, project_key: projectKey, error: rawRpc.error.message || 'manage_versions failed' }
          }
          if (!rawRpc.error) {
            const payload = extractMcpToolPayload(res.responseJson)
            let parsed: Record<string, unknown>
            try {
              parsed = JSON.parse(payload.text) as Record<string, unknown>
            } catch {
              return { ok: false, project_key: projectKey, error: payload.text || 'Invalid manage_versions response' }
            }
            const rawList = Array.isArray(parsed.versions)
              ? parsed.versions
              : Array.isArray(parsed.entries)
                ? parsed.entries
                : undefined
            // Single-owner Undo discipline: return `updatedRoomJson` to caller without double-pushing `onProjectMutated`.
            return {
              ok: payload.ok && parsed.ok !== false,
              project_key: String(parsed.project_key || parsed.projectKey || projectKey),
              ...parsed,
              ...(rawList ? { versions: rawList } : {}),
              ...(res.liveProjectMutated && res.updatedRoomJson ? { updatedRoomJson: res.updatedRoomJson } : {})
            }
          }
        } catch (err) {
          return { ok: false, project_key: projectKey, error: err instanceof Error ? err.message : String(err) }
        }
      }

      try {
        if (req.action === 'list') {
          return store.list(projectKey)
        }
        if (req.action === 'save') {
          if (!req.roomJson) return { ok: false, error: 'Missing roomJson for version save' }
          return store.save({
            projectKey,
            roomJson: req.roomJson,
            name: req.name,
            kind: req.kind
          })
        }
        if (req.action === 'restore') {
          if (!req.versionId) return { ok: false, error: 'Missing versionId' }
          const restored = store.restore({
            projectKey,
            versionId: req.versionId,
            currentRoomJson: req.roomJson
          })
          return {
            ...restored,
            updatedRoomJson: restored.room_json
          }
        }
        if (req.action === 'delete') {
          if (!req.versionId) return { ok: false, error: 'Missing versionId' }
          return store.delete(projectKey, req.versionId)
        }
        return { ok: false, error: `Unsupported versions action: ${String(req.action)}` }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )

  if (!process.env['ELECTRON_RENDERER_URL']) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      const csp = buildProductionContentSecurityPolicy()
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [csp]
        }
      })
    })
  }

  mainWin = createWindow()
  screencastRecorder = attachNativeScreencast(mainWin)
  mainWin.on('close', (ev) => {
    if (
      forceClosingWindow ||
      !dirtyState.hasDirty ||
      isBrandEnvTrue('NO_QUIT_PROMPT')
    ) {
      return
    }
    ev.preventDefault()
    if (quitPromptInFlight || !mainWin || mainWin.isDestroyed()) return
    quitPromptInFlight = true
    const prefs = loadAppPrefs()
    const copy = getClosePromptStrings(prefs.language, dirtyState.dirtyTitles)
    void dialog
      .showMessageBox(mainWin, {
        type: 'warning',
        title: copy.title,
        message: copy.message,
        detail: copy.detail,
        buttons: [copy.save, copy.dontSave, copy.cancel],
        defaultId: 0,
        cancelId: 2,
        noLink: true
      })
      .then(async ({ response }) => {
        if (response === 2) return // Cancel
        if (response === 1) {
          // Don't Save -> clean recovery files and close
          try {
            const dir = recoveryDir()
            for (const f of readdirSync(dir)) {
              if (f.endsWith('.room') || f.endsWith('.meta.json')) {
                try {
                  unlinkSync(join(dir, f))
                } catch {
                  // ignore
                }
              }
            }
          } catch {
            // ignore
          }
          forceClosingWindow = true
          mainWin?.close()
          return
        }
        // Save -> ask renderer to save all dirty tabs, then close if all saved
        if (!mainWin || mainWin.isDestroyed()) return
        const savedOk = await new Promise<boolean>((resolveSave) => {
          pendingSaveAllResolve = resolveSave
          mainWin!.webContents.send('project:request-save-all-before-quit')
          setTimeout(() => {
            if (pendingSaveAllResolve === resolveSave) {
              pendingSaveAllResolve = null
              resolveSave(false)
            }
          }, 120000)
        })
        if (savedOk) {
          forceClosingWindow = true
          mainWin?.close()
        }
      })
      .finally(() => {
        quitPromptInFlight = false
      })
  })
  mainWin.on('closed', () => {
    mcpDesktopBridge?.cancelAllPending()
    mainWin = null
    forceClosingWindow = false
  })

  // Lazily construct TelaEngineManager on first manage_engine or tela:* IPC call (zero cold-start overhead)
  const getTelaEngineManager = (): TelaEngineManager | null => {
    if (telaEngineManager) return telaEngineManager
    try {
      const envCfgRaw = String(process.env.DIRECTCUT_TELA_CONFIG_PATH || '').trim()
      const envCfgLow = envCfgRaw.toLowerCase()
      const isIsolated = envCfgLow === 'none' || envCfgLow === 'disabled' || envCfgLow === 'off'
      let configPath: string | undefined
      if (isIsolated) {
        configPath = join(tmpdir(), `directcut-tela-isolated-${process.pid}`, 'tela.json')
      } else if (envCfgRaw) {
        configPath = resolve(envCfgRaw)
      }
      const envCat = String(process.env.DIRECTCUT_TELA_CATALOG_PATH || '').trim()
      let catalogPath: string | undefined = envCat ? resolve(envCat) : undefined
      if (!catalogPath) {
        const catCands = [
          resolve(app.getAppPath(), '..', '..', 'resources', 'engines', 'tela-catalog.json'),
          resolve(app.getAppPath(), '..', '..', '..', '..', 'resources', 'engines', 'tela-catalog.json'),
          resolve(__dirname, '..', '..', '..', '..', 'resources', 'engines', 'tela-catalog.json'),
          resolve(process.cwd(), 'resources', 'engines', 'tela-catalog.json'),
          resolve(process.cwd(), '..', '..', 'resources', 'engines', 'tela-catalog.json'),
          resolve(process.resourcesPath, 'engines', 'tela-catalog.json')
        ]
        for (const c of catCands) {
          if (existsSync(c)) {
            catalogPath = c
            break
          }
        }
      }
      telaEngineManager = new TelaEngineManager({
        ...(configPath ? { configPath } : {}),
        ...(catalogPath ? { catalogPath } : {}),
        ...(isIsolated
          ? {
              env: {
                ...process.env,
                PATH: '',
                DIRECTCUT_TELA_EXE: '',
                DIRECTSTUDIO_TELA_EXE: ''
              }
            }
          : {}),
        onProgress: (ev: DownloadProgressEvent) => {
          if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send('tela:progress', ev)
          }
        }
      })
      telaEngineManager.downloadEngine.restoreQueue({ autoResume: false })
      return telaEngineManager
    } catch (err) {
      console.warn('[DirectCut] Failed to lazily initialize TelaEngineManager:', err)
      return null
    }
  }

  const buildTelaStatusSnapshot = (mgr: TelaEngineManager, gpu?: GpuHardwareProfile): EngineStatusSnapshot => {
    const snap = mgr.getStatusSnapshot(gpu)
    if (!snap.diskSpace) {
      try {
        snap.diskSpace = queryDiskSpace(snap.modelsDir || mgr.enginesInstallDir)
      } catch {
        snap.diskSpace = null
      }
    }
    return snap
  }

  interface PendingAgentConfirmation extends AgentDownloadConfirmationRequest {
    createdAtMs: number
  }
  const pendingAgentConfirmations = new Map<string, PendingAgentConfirmation>()
  const AGENT_CONFIRMATION_TTL_MS = 30 * 60 * 1000

  const pruneExpiredConfirmations = (): void => {
    const now = Date.now()
    for (const [id, entry] of pendingAgentConfirmations.entries()) {
      if (now - entry.createdAtMs > AGENT_CONFIRMATION_TTL_MS) {
        pendingAgentConfirmations.delete(id)
      }
    }
  }

  // Lazily construct MusicStudioManager on first music:* IPC or manage_music_studio/separate_vocals call
  const getMusicStudioManager = (): MusicStudioManager | null => {
    if (isEditOnlyEnvEnabled()) return null
    if (musicStudioManager) return musicStudioManager
    musicStudioManager = new MusicStudioManager({
      resolveFfmpegPath: () => getEngineStatus().ffmpegCliPath
    })
    return musicStudioManager
  }

  // Lazily construct VoiceStudioManager on first manage_voice_studio / generate_speech call
  const getVoiceStudioManager = (): VoiceStudioManager | null => {
    if (isEditOnlyEnvEnabled()) return null
    if (voiceStudioManager) return voiceStudioManager
    voiceStudioManager = new VoiceStudioManager({
      resolveFfmpegPath: () => getEngineStatus().ffmpegCliPath
    })
    return voiceStudioManager
  }

  const dispatchNativeForManagers = async (
    name: string,
    args: Record<string, unknown>
  ): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> => {
    const res = await callStudioTool(name, args)
    if (!res || res.ok === false) {
      return { ok: false, error: res?.error || `Tool ${name} failed` }
    }
    return {
      ok: true,
      data: res.data && typeof res.data === 'object' ? (res.data as Record<string, unknown>) : {}
    }
  }

  const getMvPipelineManager = (): MvPipelineManager | null => {
    if (isEditOnlyEnvEnabled()) return null
    if (mvPipelineManager) return mvPipelineManager
    const music = getMusicStudioManager()
    if (!music) return null
    mvPipelineManager = new MvPipelineManager({
      musicStudio: music,
      dispatchNativeTool: dispatchNativeForManagers
    })
    return mvPipelineManager
  }

  const getForensicRepairManager = (): ForensicRepairManager | null => {
    if (isEditOnlyEnvEnabled()) return null
    if (forensicRepairManager) return forensicRepairManager
    forensicRepairManager = new ForensicRepairManager({
      dispatchNativeTool: dispatchNativeForManagers
    })
    return forensicRepairManager
  }

  // Start MCP listener synchronously (zero native blocking) & initialize C++ GPU/audio in background thread
  mcpDesktopBridge = createDesktopMcpBridge({
    getMainWindow: () => mainWin,
    getRecoveryDir: () => recoveryDir(),
    getExportQueue: () => exportQueue,
    getModelManager,
    getFontManager,
    getFolderWatcher: () => folderWatcher,
    getUpdater: getDesktopUpdater,
    getTelaEngineManager,
    getMusicStudioManager,
    getVoiceStudioManager,
    getMvPipelineManager,
    getForensicRepairManager,
    getCapcutCryptoConfig: () => ({
      ...getCapcutCryptoConfigStore().load(),
      defaultAdapterPath: resolveDefaultJyDraftcAdapterPath()
    }),
    onProjectMutated: magicCallbacks.onProjectMutated,
    onUiStatePatched: magicCallbacks.onUiStatePatched
  })

  // Wrap desktop MCP tool delegate to track pending Agent confirmation requests for tela:respond-agent-confirmation
  desktopToolDelegate = {
    async interceptToolCall(toolName, args, ctx) {
      const res = (await mcpDesktopBridge?.delegate.interceptToolCall?.(toolName, args, ctx)) ?? null
      if (
        res &&
        res.ok &&
        (toolName === 'manage_engine' || toolName === 'get_hardware_and_tela_status') &&
        res.data?.status === 'PENDING_USER_CONFIRMATION' &&
        typeof res.data.confirmation_id === 'string'
      ) {
        pruneExpiredConfirmations()
        const confirmationId = res.data.confirmation_id
        const act = res.data.action === 'install_tela' ? 'install_tela' : 'download_models'
        const version = typeof args.version === 'string' && args.version.trim() ? args.version.trim() : undefined
        const packIds = Array.isArray(args.pack_ids)
          ? args.pack_ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : undefined
        const rawPreset = typeof args.preset === 'string' ? args.preset.trim().toLowerCase() : ''
        const preset =
          rawPreset === 'minimal' || rawPreset === 'standard' || rawPreset === 'full'
            ? (rawPreset as ModelPresetId)
            : undefined
        const rawCuda = typeof args.cuda_variant === 'string' ? args.cuda_variant.trim().toLowerCase() : ''
        const cudaVariant =
          rawCuda === 'auto' || rawCuda === 'cu128' || rawCuda === 'cu134'
            ? (rawCuda as TelaCudaVariant)
            : undefined
        const includeW4a4 = typeof args.include_w4a4 === 'boolean' ? args.include_w4a4 : undefined
        const rawQuant = typeof args.quant_variant === 'string' ? args.quant_variant.trim().toLowerCase() : ''
        const quantVariant = rawQuant ? (rawQuant as ModelQuantVariant) : undefined
        const totalGb = Number(res.data.total_download_gb ?? 0)
        const thresholdGb = Number(res.data.threshold_gb ?? 5)
        const pendingLicenses = Array.isArray(res.data.licenses_to_accept)
          ? (res.data.licenses_to_accept as LicenseSpec[])
          : []
        const reasons = Array.isArray(res.data.reasons)
          ? (res.data.reasons as DownloadAuthorizationResult['reasons'])
          : []
        const authorization: DownloadAuthorizationResult = {
          allowed: false,
          needsUserConfirmation: true,
          reasons,
          reason: typeof res.data.message === 'string' ? res.data.message : String(res.data.reason || ''),
          totalBytes: Math.round(totalGb * 1e9),
          totalGb,
          thresholdGb,
          pendingLicenses,
          filesToDownloadCount: 0,
          localImportOnlyPacks: []
        }
        pendingAgentConfirmations.set(confirmationId, {
          confirmationId,
          action: act,
          ...(version ? { version } : {}),
          ...(packIds ? { packIds } : {}),
          ...(preset ? { preset } : {}),
          ...(cudaVariant ? { cudaVariant } : {}),
          ...(includeW4a4 !== undefined ? { includeW4a4 } : {}),
          ...(quantVariant ? { quantVariant } : {}),
          authorization,
          requestedAt: new Date().toISOString(),
          createdAtMs: Date.now()
        })
      }
      return res
    },
    shouldAugmentToolResult(toolName) {
      return mcpDesktopBridge?.delegate.shouldAugmentToolResult
        ? mcpDesktopBridge.delegate.shouldAugmentToolResult(toolName)
        : false
    },
    augmentToolResult(toolName, args, nativeData, nativeIsError, ctx) {
      return mcpDesktopBridge?.delegate.augmentToolResult
        ? mcpDesktopBridge.delegate.augmentToolResult(toolName, args, nativeData, nativeIsError, ctx)
        : Promise.resolve(null)
    }
  }

  mcpServer = new DesktopMcpServer(
    magicCallbacks.onProjectMutated,
    magicCallbacks.onPlaybackChanged,
    (status: McpServerStatus) => {
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('mcp:status-changed', status)
      }
    },
    magicCallbacks.onUiStatePatched,
    magicCallbacks.onProjectMetaChanged,
    magicCallbacks.onSwarmEvent,
    magicCallbacks.onMagicStage
  )
  mcpServer.setToolDelegate(desktopToolDelegate)
  const initialEditOnlyMode = isEditOnlyEnvEnabled() || Boolean(loadAppPrefsRaw().editOnlyMode)
  if (initialEditOnlyMode) {
    mcpServer.setEditOnlyMode(true)
  }
  const preferredMcpPortRaw = getBrandEnv('MCP_PORT')
  const preferredMcpPort = preferredMcpPortRaw ? Number.parseInt(preferredMcpPortRaw, 10) : DesktopMcpServer.DEFAULT_PORT
  mcpServer.start(Number.isFinite(preferredMcpPort) && preferredMcpPort > 0 ? preferredMcpPort : DesktopMcpServer.DEFAULT_PORT)

  // Configure unified single-process Studio bridge (zero cold-start cost, shares the sole directcut_core.node McpEngine)
  const getStudioWorkspaceDefault = (): string => {
    const envWs = (process.env.DIRECTCUT_STUDIO_WORKSPACE || process.env.DIRECTSTUDIO_WORKSPACE || '').trim()
    if (envWs) return resolve(envWs)
    return join(app.getPath('documents'), 'DirectCutStudio')
  }

  configureStudioBridge({
    getToolDelegate: () => desktopToolDelegate,
    getMcpServerStatus: () => mcpServer?.getStatus() ?? null,
    onProjectMutated: magicCallbacks.onProjectMutated,
    onPlaybackChanged: magicCallbacks.onPlaybackChanged,
    onUiStatePatched: magicCallbacks.onUiStatePatched,
    onProjectMetaChanged: magicCallbacks.onProjectMetaChanged,
    getDefaultWorkspaceDir: getStudioWorkspaceDefault
  })

  // ==================== Unified DirectStudio IPC (studio:*) ====================
  ipcMain.handle('studio:call-tool', (_ev, name: string, args: Record<string, unknown> = {}) =>
    callStudioTool(name, args || {})
  )
  ipcMain.handle('studio:mcp-status', () => getStudioMcpStatus())
  ipcMain.handle('studio:agent-configs', () => buildUnifiedAgentMcpConfigs(loadAppPrefs().language))
  ipcMain.handle('studio:detect-agent-hosts', () => detectAllAgentHosts())
  ipcMain.handle(
    'studio:setup-agent-host',
    (_ev, host: string, transport: 'stdio' | 'http' = 'stdio', installSkills = true) => {
      const st = getStudioMcpStatus()
      return configureAgentHost(host, transport, locateCliBinary(), st.url, installSkills)
    }
  )
  ipcMain.handle('studio:install-agent-skills', (_ev, host: string) => installHostSkills(host))
  ipcMain.handle('studio:discover-byoa-agents', () => discoverLocalByoaAgents())
  ipcMain.handle(
    'studio:run-byoa-turn',
    (_ev, opts: { agentId: string; model?: string; prompt: string; projectSummary?: string }) => {
      const st = getStudioMcpStatus()
      const wsDir = getStudioWorkspaceDir(getStudioWorkspaceDefault())
      mkdirSync(wsDir, { recursive: true })
      return runByoaDirectorTurn(
        {
          agentId: opts.agentId,
          model: opts.model,
          prompt: opts.prompt,
          mcpUrl: st.url,
          workspaceDir: wsDir,
          projectSummary: opts.projectSummary || ''
        },
        (evt) => {
          if (mainWin && !mainWin.isDestroyed()) {
            mainWin.webContents.send('studio:byoa-event', evt)
          }
        }
      )
    }
  )
  ipcMain.handle('studio:cancel-byoa-turn', () => cancelByoaDirectorTurn())

  // ==================== v2.2.0 / v2.9.0 Multi-Agent Crew, Single-GPU Lock, Director Notes & Crew Memory IPC ====================
  const memoryStore = getSharedCrewMemoryStore({
    getWorkspaceDir: () => getStudioWorkspaceDir(getStudioWorkspaceDefault())
  })
  const crewMgr = getSharedAgentCrewManager({
    getMcpEndpoint: () => getStudioMcpStatus().url,
    getWorkspaceDir: () => getStudioWorkspaceDir(getStudioWorkspaceDefault()),
    callNativeTool: (toolName, args) => callStudioTool(toolName, args),
    computeDraftDiff: (token: string) => {
      try {
        const raw = getNativeAddon()?.computeDraftDiff?.(token)
        return raw ? (JSON.parse(raw) as Record<string, unknown>) : null
      } catch {
        return null
      }
    },
    captureProjectMetrics: () => {
      try {
        const addon = getNativeAddon()
        if (!addon) return null
        let clipCount = 0
        let captionCount = 0
        let durationSec = 0
        const disp = addon.mcpDispatch(
          JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_project', arguments: {} } }),
          'crew-metrics',
          ''
        )
        const rpc = disp?.responseJson ? (JSON.parse(disp.responseJson) as Record<string, unknown>) : null
        const resObj = rpc?.result && typeof rpc.result === 'object' ? (rpc.result as Record<string, unknown>) : null
        const content = Array.isArray(resObj?.content) ? resObj.content : []
        const firstText = content[0] && typeof content[0] === 'object' ? (content[0] as Record<string, unknown>).text : ''
        if (typeof firstText === 'string' && firstText.trim().startsWith('{')) {
          const proj = JSON.parse(firstText) as Record<string, unknown>
          const clips = Array.isArray(proj.clips) ? proj.clips : []
          const captions = Array.isArray(proj.captions) ? proj.captions : []
          clipCount = clips.length
          captionCount = captions.length
          for (const c of clips) {
            if (c && typeof c === 'object') {
              const obj = c as Record<string, unknown>
              const end = Number(obj.start ?? 0) + Number(obj.duration ?? 0)
              if (Number.isFinite(end) && end > durationSec) durationSec = end
            }
          }
        }
        let shotCount = 0
        const studioRaw = addon.exportStudioProjectJson?.()
        if (studioRaw) {
          const sp = JSON.parse(studioRaw) as Record<string, unknown>
          if (Array.isArray(sp.shots)) shotCount = sp.shots.length
        }
        return { clipCount, captionCount, shotCount, durationSec }
      } catch {
        return null
      }
    },
    getMemoryPromptSection: () => memoryStore.formatForPrompt(2400),
    savePreMergeSnapshot: async (label: string) => {
      await callStudioTool('manage_versions', { action: 'save', name: label, kind: 'auto' })
    }
  })
  const noteStore = getSharedDirectorNoteStore()
  const gpuMutex = getSharedGpuSerialMutex()

  const buildCrewSnapshot = () => {
    const desks = crewMgr.listDesks()
    const notes = noteStore.list()
    const memory = memoryStore.getSnapshot()
    return {
      desks,
      maxDesks: crewMgr.maxActiveDesks,
      gpuLock: gpuMutex.getSnapshot(),
      notes,
      notesStorage: noteStore.getStorageInfo(),
      memory,
      inboxCount: buildCrewInboxItems(desks, notes, memory).length
    }
  }

  const emitCrewState = (): void => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('crew:state-updated', buildCrewSnapshot())
    }
  }
  crewMgr.onDesksChange(emitCrewState)
  noteStore.onChange(emitCrewState)
  memoryStore.onChange(emitCrewState)
  gpuMutex.onChange((snap) => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('crew:gpu-lock-updated', snap)
    }
  })

  ipcMain.handle('crew:get-state', () => buildCrewSnapshot())
  ipcMain.handle('crew:spawn-desk', (_ev, opts: CrewSpawnDeskOptions) => crewMgr.spawnDesk(opts || {}))
  ipcMain.handle(
    'crew:spawn-preset',
    (_ev, presetId: CrewPresetId, opts?: { agentId?: string; model?: string }) =>
      crewMgr.spawnPreset(presetId || 'h3_3desk_studio', opts)
  )
  ipcMain.handle(
    'crew:send-prompt',
    (_ev, deskId: string, prompt: string, projectSummary = '', opts?: CrewSendPromptOptions) =>
      crewMgr.sendPrompt(deskId, prompt, projectSummary, opts)
  )
  ipcMain.handle('crew:queue-prompt', (_ev, deskId: string, prompt: string, noteIds?: string[]) =>
    crewMgr.queuePrompt(deskId, prompt, noteIds)
  )
  ipcMain.handle('crew:remove-queued', (_ev, deskId: string, queueId: string) =>
    crewMgr.removeQueuedPrompt(deskId, queueId)
  )
  ipcMain.handle('crew:clear-queue', (_ev, deskId: string) => crewMgr.clearQueue(deskId))
  ipcMain.handle(
    'crew:flush-queue',
    (_ev, deskId: string, opts?: { projectSummary?: string; dryRun?: boolean }) => crewMgr.flushQueue(deskId, opts)
  )
  ipcMain.handle('crew:cancel-desk', (_ev, deskId: string) => crewMgr.cancelDesk(deskId))
  ipcMain.handle('crew:close-desk', (_ev, deskId: string) => crewMgr.closeDesk(deskId))
  ipcMain.handle(
    'crew:resolve-needs-you',
    (
      _ev,
      deskId: string,
      approved: boolean,
      replyText?: string,
      projectSummary = '',
      opts?: { autoContinue?: boolean; dryRun?: boolean }
    ) => crewMgr.resolveNeedsYou(deskId, Boolean(approved), replyText, projectSummary, opts)
  )
  ipcMain.handle('crew:get-inbox', () =>
    buildCrewInboxItems(crewMgr.listDesks(), noteStore.list(), memoryStore.getSnapshot())
  )
  ipcMain.handle('crew:get-memory', () => memoryStore.getSnapshot())
  ipcMain.handle('crew:save-memory', (_ev, scope: CrewMemoryScope, content: string) =>
    memoryStore.save(scope, content)
  )
  ipcMain.handle(
    'crew:propose-memory',
    (_ev, scope: CrewMemoryScope, entry: string, meta?: { reason?: string; deskId?: string }) =>
      memoryStore.propose(scope, entry, meta)
  )
  ipcMain.handle('crew:accept-memory', (_ev, proposalId: string) => memoryStore.acceptProposal(proposalId))
  ipcMain.handle('crew:reject-memory', (_ev, proposalId: string) => memoryStore.rejectProposal(proposalId))
  ipcMain.handle('crew:compare-drafts', (_ev, deskIdA?: string, deskIdB?: string) =>
    crewMgr.compareDrafts(deskIdA, deskIdB)
  )
  ipcMain.handle(
    'crew:merge-draft',
    (_ev, deskId: string, opts?: { saveSnapshot?: boolean; discardLoserDeskId?: string }) =>
      crewMgr.mergeDraft(deskId, opts)
  )
  ipcMain.handle('crew:cancel-gpu-queued', (_ev, ticketId: string) => gpuMutex.cancelQueued(ticketId))
  ipcMain.handle('crew:add-note', (_ev, input: DirectorNoteInput) => noteStore.add(input))
  ipcMain.handle(
    'crew:update-note',
    (_ev, noteId: string, patch: { comment?: string; deskId?: string; status?: DirectorNoteStatus }) =>
      noteStore.update(noteId, patch)
  )
  ipcMain.handle('crew:remove-note', (_ev, noteId: string) => noteStore.remove(noteId))
  ipcMain.handle('crew:dispatch-notes', (_ev, noteIds?: string[], deskId?: string) => {
    const dispatched = noteStore.markDispatched(noteIds, deskId)
    let promptText = ''
    let sendResult: { ok: boolean; queued?: boolean; error?: string } | null = null
    if (dispatched.length > 0) {
      promptText = noteStore.formatDispatchPrompt(dispatched)
      if (deskId) {
        sendResult = crewMgr.sendPrompt(deskId, promptText, '', {
          dryRun: false,
          queueIfBusy: true,
          noteIds: dispatched.map((n) => n.noteId)
        })
      }
    }
    return { ok: true, count: dispatched.length, notes: dispatched, prompt: promptText, sendResult }
  })
  ipcMain.handle('crew:resolve-notes', (_ev, noteIds?: string[], singleNoteId?: string) =>
    noteStore.resolve(noteIds, singleNoteId)
  )
  ipcMain.handle('crew:clear-resolved-notes', () => noteStore.clearResolved())
  ipcMain.handle('crew:get-notes-storage', () => noteStore.getStorageInfo())
  ipcMain.handle('crew:set-notes-storage', (_ev, customDir: string) => noteStore.setStorageDir(customDir))
  ipcMain.handle('crew:pick-notes-storage-dir', async () => {
    const dlgOpts = {
      title: 'Select Director Annotation PNG Storage Folder',
      properties: ['openDirectory' as const, 'createDirectory' as const]
    }
    const picked = mainWin && !mainWin.isDestroyed()
      ? await dialog.showOpenDialog(mainWin, dlgOpts)
      : await dialog.showOpenDialog(dlgOpts)
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true, storage: noteStore.getStorageInfo() }
    }
    const storage = noteStore.setStorageDir(picked.filePaths[0])
    return { canceled: false, storage }
  })
  ipcMain.handle('crew:capture-frame', async (_ev, timecodeSec?: number) => {
    try {
      const res = await callStudioTool('get_frame', {
        ...(typeof timecodeSec === 'number' && Number.isFinite(timecodeSec) ? { time: timecodeSec } : {}),
        width: 960
      })
      const d = (res.data ?? {}) as Record<string, unknown>
      const b64 =
        (typeof d.image_base64 === 'string' && d.image_base64) ||
        (typeof d.base64 === 'string' && d.base64) ||
        (typeof d.jpeg_base64 === 'string' && d.jpeg_base64) ||
        ''
      const mime = typeof d.mime_type === 'string' && d.mime_type ? d.mime_type : 'image/jpeg'
      if (b64) {
        const dataUrl = b64.startsWith('data:') ? b64 : `data:${mime};base64,${b64}`
        return { ok: true, dataUrl }
      }
      if (typeof d.data_url === 'string' && d.data_url.startsWith('data:')) {
        return { ok: true, dataUrl: d.data_url }
      }
      return { ok: false, error: res.error || 'No frame rendered' }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // ==================== v2.3.0 Render ETA, Failure Explainer & Spend Desk IPC ====================
  ipcMain.handle('v23:estimate-render-eta', (_ev, req?: RenderEtaRequest) =>
    getSharedRenderEtaPredictor().estimateEta(req || {})
  )
  ipcMain.handle('v23:explain-render-failure', (_ev, rawError: string, lang?: FailureExplainLang) =>
    explainRenderFailure(String(rawError || ''), lang || 'zh')
  )
  ipcMain.handle('v23:get-spend-snapshot', () => getSharedSpendDeskManager().getSnapshot())
  ipcMain.handle('v23:set-spend-policy', (_ev, policy?: Partial<SpendPolicy>) =>
    getSharedSpendDeskManager().setPolicy(policy || {})
  )
  ipcMain.handle('v23:approve-spend', (_ev, approvalId: string, note?: string) =>
    getSharedSpendDeskManager().approveSpend(String(approvalId || ''), note)
  )
  ipcMain.handle('v23:reject-spend', (_ev, approvalId: string, note?: string) =>
    getSharedSpendDeskManager().rejectSpend(String(approvalId || ''), note)
  )
  ipcMain.handle(
    'studio:pick-file',
    async (_ev, opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => {
      const dlgOpts = {
        title: opts?.title || 'Select File',
        properties: ['openFile'] as Array<'openFile'>,
        filters: opts?.filters
      }
      const r =
        mainWin && !mainWin.isDestroyed()
          ? await dialog.showOpenDialog(mainWin, dlgOpts)
          : await dialog.showOpenDialog(dlgOpts)
      return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0]
    }
  )
  ipcMain.handle(
    'studio:save-file',
    async (
      _ev,
      opts?: { title?: string; defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }
    ) => {
      const dlgOpts = {
        title: opts?.title || 'Save File',
        defaultPath: opts?.defaultPath,
        filters: opts?.filters
      }
      const r =
        mainWin && !mainWin.isDestroyed()
          ? await dialog.showSaveDialog(mainWin, dlgOpts)
          : await dialog.showSaveDialog(dlgOpts)
      return r.canceled || !r.filePath ? null : r.filePath
    }
  )
  ipcMain.handle('studio:open-path', async (_ev, targetPath: string) => {
    if (!targetPath || typeof targetPath !== 'string') return false
    if (/^https?:\/\//i.test(targetPath)) {
      await shell.openExternal(targetPath)
      return true
    }
    const abs = resolve(targetPath)
    if (!existsSync(abs)) return false
    try {
      if (statSync(abs).isDirectory()) {
        const err = await shell.openPath(abs)
        return !err
      }
      shell.showItemInFolder(abs)
      return true
    } catch {
      return false
    }
  })
  ipcMain.handle('studio:save-temp-mask', async (_ev, dataUrl: string) => {
    if (!dataUrl || typeof dataUrl !== 'string') return null
    try {
      const m = dataUrl.match(/^data:image\/\w+;base64,(.+)$/)
      const b64 = m ? m[1] : dataUrl
      const maskDir = join(getStudioWorkspaceDir(getStudioWorkspaceDefault()), 'masks')
      await fsp.mkdir(maskDir, { recursive: true })
      const outPath = join(maskDir, `mask_${Date.now()}.png`)
      await fsp.writeFile(outPath, Buffer.from(b64, 'base64'))
      return outPath
    } catch {
      return null
    }
  })
  ipcMain.handle('studio:save-data-url-image', async (_ev, dataUrl: string, suggestedName?: string) => {
    try {
      if (!dataUrl || typeof dataUrl !== 'string') {
        return { ok: false, error: 'dataUrl is required' }
      }
      const m = dataUrl.trim().match(/^data:image\/(png|jpeg|jpg|webp);base64,([\s\S]+)$/i)
      const ext = m ? (m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase()) : 'png'
      const b64 = (m ? m[2] : dataUrl).replace(/\s+/g, '')
      const buf = Buffer.from(b64, 'base64')
      if (!buf || buf.length < 16) {
        return { ok: false, error: 'Invalid base64 image data' }
      }
      const safeStem =
        (suggestedName || `stage3d_${Date.now()}`)
          .replace(/\.(png|jpg|jpeg|webp)$/i, '')
          .replace(/[^a-zA-Z0-9_-]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 64) || `stage3d_${Date.now()}`
      const captureDir = join(getStudioWorkspaceDir(getStudioWorkspaceDefault()), 'stage3d_captures')
      await fsp.mkdir(captureDir, { recursive: true })
      const outPath = join(captureDir, `${safeStem}.${ext}`)
      await fsp.writeFile(outPath, buf)
      return { ok: true, filePath: outPath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('studio:copy-text', (_ev, text: string) => {
    clipboard.writeText(text || '')
    return true
  })

  // ==================== Tela External AI Engine Manager IPC (tela:*) — strictly lazy ====================
  const requireTelaManager = (): TelaEngineManager => {
    const mgr = getTelaEngineManager()
    if (!mgr) {
      throw new Error('TelaEngineManager failed to initialize')
    }
    return mgr
  }

  const broadcastTelaConfigChanged = (mgr: TelaEngineManager): EngineStatusSnapshot => {
    const snap = buildTelaStatusSnapshot(mgr)
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('tela:config-changed', snap)
    }
    return snap
  }

  ipcMain.handle('tela:get-status', (_ev, gpu?: GpuHardwareProfile) => {
    return buildTelaStatusSnapshot(requireTelaManager(), gpu)
  })
  ipcMain.handle('music:get-status', async () => {
    const mgr = getMusicStudioManager()
    if (!mgr) {
      return {
        ok: true,
        configured: false,
        isolated: true,
        online: false,
        configSource: 'none',
        configPath: '',
        config: { installDir: '', mcpUrl: 'http://127.0.0.1:8791/mcp', autoPauseVram: true },
        exeExists: false,
        bsroformerReady: false,
        htdemucsReady: false,
        apolloReady: false,
        loraCount: 0,
        statusText: 'isolated'
      }
    }
    return mgr.getStatus()
  })
  ipcMain.handle('music:configure', async (_ev, patch: Yue2ConfigPatch) => {
    const mgr = getMusicStudioManager()
    if (!mgr) {
      return {
        ok: false,
        configured: false,
        isolated: true,
        online: false,
        configSource: 'none',
        configPath: '',
        config: { installDir: '', mcpUrl: 'http://127.0.0.1:8791/mcp', autoPauseVram: true },
        exeExists: false,
        bsroformerReady: false,
        htdemucsReady: false,
        apolloReady: false,
        loraCount: 0,
        error: 'Edit-only mode disables external music engine bridge.'
      }
    }
    mgr.configure(patch || {})
    return mgr.getStatus()
  })
  ipcMain.handle('music:pick-dir', async () => {
    const dlgOpts = {
      title: 'Select Local YuE2 Studio Directory',
      properties: ['openDirectory'] as Array<'openDirectory'>
    }
    const picked =
      mainWin && !mainWin.isDestroyed()
        ? await dialog.showOpenDialog(mainWin, dlgOpts)
        : await dialog.showOpenDialog(dlgOpts)
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true }
    }
    const dirPath = picked.filePaths[0]
    return {
      ok: true,
      dirPath,
      exeExists: existsSync(resolveYue2ExecutablePath(dirPath)),
      bsroformerReady: resolveBsroformerPaths(dirPath).ready,
      htdemucsReady: resolveHtdemucsModelPath(dirPath).ready,
      apolloReady: resolveApolloModelPath(dirPath).ready
    }
  })
  ipcMain.handle('tela:get-catalog', () => requireTelaManager().getCatalog())
  ipcMain.handle('tela:list-versions', (_ev, opts?: { refreshRemote?: boolean }) =>
    requireTelaManager().listTelaVersions(opts)
  )
  ipcMain.handle('tela:install-version', (_ev, opts?: TelaInstallVersionRequest) =>
    requireTelaManager().installTelaVersion(opts)
  )
  ipcMain.handle('tela:activate-version', (_ev, idOrTag: string) =>
    requireTelaManager().activateTelaVersion(idOrTag)
  )
  ipcMain.handle('tela:uninstall-version', (_ev, id: string) =>
    requireTelaManager().uninstallTelaVersion(id)
  )
  ipcMain.handle(
    'tela:adopt-exe',
    async (_ev, exePath?: string, opts?: { versionHint?: string; activate?: boolean; notes?: string }) => {
      let targetPath = typeof exePath === 'string' ? exePath.trim() : ''
      if (!targetPath) {
        const dlgOpts = {
          title: 'Select Local Tela Executable (tela.exe)',
          properties: ['openFile'] as Array<'openFile'>,
          filters:
            process.platform === 'win32'
              ? [{ name: 'Tela Executable', extensions: ['exe'] }]
              : [{ name: 'Executable', extensions: ['*'] }]
        }
        const picked =
          mainWin && !mainWin.isDestroyed()
            ? await dialog.showOpenDialog(mainWin, dlgOpts)
            : await dialog.showOpenDialog(dlgOpts)
        if (picked.canceled || picked.filePaths.length === 0) {
          return { ok: false, canceled: true }
        }
        targetPath = picked.filePaths[0]
      }
      const res = requireTelaManager().adoptTelaExe(targetPath, { activate: true, ...opts })
      if (res.ok) broadcastTelaConfigChanged(requireTelaManager())
      return res
    }
  )
  ipcMain.handle(
    'tela:adopt-model-dir',
    async (_ev, dirPath?: string, opts?: { asPrimary?: boolean; verifySha256InBackground?: boolean }) => {
      let targetDir = typeof dirPath === 'string' ? dirPath.trim() : ''
      if (!targetDir) {
        const dlgOpts = {
          title: 'Select Existing Local AI Models Directory',
          properties: ['openDirectory'] as Array<'openDirectory'>
        }
        const picked =
          mainWin && !mainWin.isDestroyed()
            ? await dialog.showOpenDialog(mainWin, dlgOpts)
            : await dialog.showOpenDialog(dlgOpts)
        if (picked.canceled || picked.filePaths.length === 0) {
          return { ok: false, canceled: true }
        }
        targetDir = picked.filePaths[0]
      }
      try {
        const mgr = requireTelaManager()
        const scan = mgr.adoptModelDir(targetDir, opts)
        broadcastTelaConfigChanged(mgr)
        return { ok: true, canceled: false, scan }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )
  ipcMain.handle('tela:adopt-root-dir', async (_ev, rootDir?: string) => {
    let targetDir = typeof rootDir === 'string' ? rootDir.trim() : ''
    if (!targetDir) {
      const dlgOpts = {
        title: 'Select Local Tela Root Directory',
        properties: ['openDirectory'] as Array<'openDirectory'>
      }
      const picked =
        mainWin && !mainWin.isDestroyed()
          ? await dialog.showOpenDialog(mainWin, dlgOpts)
          : await dialog.showOpenDialog(dlgOpts)
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, canceled: true }
      }
      targetDir = picked.filePaths[0]
    }
    try {
      const absRoot = resolve(targetDir)
      if (!existsSync(absRoot) || !statSync(absRoot).isDirectory()) {
        return { ok: false, error: `Directory not found: ${absRoot}` }
      }
      let exePath = ''
      if (existsSync(join(absRoot, 'bin', 'tela.exe'))) {
        exePath = join(absRoot, 'bin', 'tela.exe')
      } else if (existsSync(join(absRoot, 'tela.exe'))) {
        exePath = join(absRoot, 'tela.exe')
      } else {
        const subDirs = readdirSync(absRoot, { withFileTypes: true })
          .filter((d) => d.isDirectory() && existsSync(join(absRoot, d.name, 'bin', 'tela.exe')))
          .map((d) => d.name)
          .sort((a, b) => {
            const pa = a.replace(/^v/i, '').split('.').map(Number)
            const pb = b.replace(/^v/i, '').split('.').map(Number)
            for (let i = 0; i < 3; i++) {
              const diff = (pb[i] || 0) - (pa[i] || 0)
              if (diff !== 0) return diff
            }
            return b.localeCompare(a)
          })
        if (subDirs.length > 0) exePath = join(absRoot, subDirs[0], 'bin', 'tela.exe')
      }
      if (!exePath) {
        return { ok: false, error: `No tela.exe found under ${absRoot} (expected bin/tela.exe or <version>/bin/tela.exe)` }
      }
      const versionDir = dirname(dirname(exePath))
      const candidates = [join(absRoot, 'models'), join(dirname(versionDir), 'models'), join(versionDir, 'models')]
      const modelsDir = candidates.find((p) => existsSync(p) && statSync(p).isDirectory()) || ''

      const mgr = requireTelaManager()
      const adoptedExe = mgr.adoptTelaExe(exePath, { activate: true })
      if (!adoptedExe.ok) return { ok: false, error: adoptedExe.error || 'adoptTelaExe failed' }
      let scanSummary: { recognizedCount?: number; scannedDir?: string } | null = null
      if (modelsDir) {
        const scan = mgr.adoptModelDir(modelsDir, { asPrimary: true, verifySha256InBackground: false })
        scanSummary = { recognizedCount: scan.recognizedCount, scannedDir: scan.scannedDir }
      }
      const status = broadcastTelaConfigChanged(mgr)
      return { ok: true, canceled: false, exePath, modelsDir, modelScan: scanSummary, status }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('tela:list-packs', (_ev, opts?: { quantVariant?: ModelQuantVariant; gpu?: GpuHardwareProfile }) =>
    requireTelaManager().listModelPackStatuses(opts)
  )
  ipcMain.handle('tela:download-packs', (_ev, req: TelaDownloadPacksRequest) =>
    requireTelaManager().downloadModelPacks(req || {})
  )
  ipcMain.handle('tela:pause-download', (_ev, id?: string) => {
    const engine = requireTelaManager().downloadEngine
    return typeof id === 'string' && id.trim() ? engine.pauseTask(id.trim()) : engine.pauseAll()
  })
  ipcMain.handle('tela:resume-download', (_ev, id?: string) => {
    const engine = requireTelaManager().downloadEngine
    return typeof id === 'string' && id.trim() ? engine.resumeTask(id.trim()) : engine.resumeAll()
  })
  ipcMain.handle('tela:cancel-download', (_ev, id?: string) => {
    const engine = requireTelaManager().downloadEngine
    if (typeof id === 'string' && id.trim()) {
      return { ok: true, canceled: engine.cancelTask(id.trim()) ? 1 : 0 }
    }
    return { ok: true, canceled: engine.cancelAll() }
  })
  ipcMain.handle('tela:clear-finished-downloads', () => {
    const engine = requireTelaManager().downloadEngine
    const cleared = engine.clearFinishedTasks()
    return { ok: true, cleared, queue: engine.getQueueState() }
  })
  ipcMain.handle('tela:remove-download', (_ev, id: string) => {
    const engine = requireTelaManager().downloadEngine
    const removed = engine.removeTask(String(id || '').trim())
    return { ok: true, removed, queue: engine.getQueueState() }
  })
  ipcMain.handle('tela:inspect-delete-pack-impact', (_ev, packId: string) => {
    try {
      const impact = requireTelaManager().inspectDeletePackImpact(packId)
      return { ok: true, impact }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('tela:delete-pack', (_ev, packId: string, opts?: { deleteDiskFiles?: boolean }) =>
    requireTelaManager().deleteModelPack(packId, opts)
  )
  ipcMain.handle('tela:import-custom-model', (_ev, req: TelaImportCustomModelRequest) =>
    requireTelaManager().importCustomModel(req)
  )
  ipcMain.handle(
    'tela:accept-license',
    (_ev, licenseId: string, meta?: { repo?: string; url?: string; version?: string }) => {
      try {
        const config = requireTelaManager().acceptLicense(licenseId, meta)
        return { ok: true, config }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }
  )
  ipcMain.handle('tela:set-config', (_ev, patch: TelaConfigPatch) => {
    try {
      const mgr = requireTelaManager()
      if (patch && (patch.modelsDir !== undefined || patch.extraModelDirs !== undefined)) {
        const nextPrimary = patch.modelsDir !== undefined ? patch.modelsDir : mgr.getConfig().modelsDir
        mgr.setModelDirectories(nextPrimary, patch.extraModelDirs)
      }
      if (patch?.network && typeof patch.network === 'object') {
        mgr.updateNetworkSettings(patch.network)
      }
      if (typeof patch?.agentConfirmThresholdGb === 'number' && Number.isFinite(patch.agentConfirmThresholdGb)) {
        mgr.setAgentConfirmThresholdGb(patch.agentConfirmThresholdGb)
      }
      if (patch?.vramTierPreset) {
        mgr.applyVramTierPreset(patch.vramTierPreset, patch.runtime?.spillDir)
      }
      if (patch?.runtime && typeof patch.runtime === 'object') {
        mgr.updateRuntimePrefs(patch.runtime)
      }
      return { ok: true, status: broadcastTelaConfigChanged(mgr) }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })
  ipcMain.handle('tela:refresh-catalog', async () => {
    try {
      const mgr = requireTelaManager()
      const res = await mgr.refreshRemoteCatalog()
      return { ok: true, ...res, catalog: mgr.getCatalog() }
    } catch (err) {
      return {
        ok: false,
        updatedTelaReleases: 0,
        updatedModelFiles: 0,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  })
  ipcMain.handle('tela:pick-directory', async (_ev, title?: string) => {
    const dlgOpts = {
      title: title || 'Select Directory',
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>
    }
    const picked =
      mainWin && !mainWin.isDestroyed()
        ? await dialog.showOpenDialog(mainWin, dlgOpts)
        : await dialog.showOpenDialog(dlgOpts)
    return picked.canceled || picked.filePaths.length === 0 ? null : picked.filePaths[0]
  })
  ipcMain.handle(
    'tela:pick-file',
    async (_ev, opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => {
      const dlgOpts = {
        title: opts?.title || 'Select File',
        properties: ['openFile'] as Array<'openFile'>,
        filters: opts?.filters
      }
      const picked =
        mainWin && !mainWin.isDestroyed()
          ? await dialog.showOpenDialog(mainWin, dlgOpts)
          : await dialog.showOpenDialog(dlgOpts)
      return picked.canceled || picked.filePaths.length === 0 ? null : picked.filePaths[0]
    }
  )
  ipcMain.handle(
    'tela:respond-agent-confirmation',
    async (
      _ev,
      confirmationId: string,
      approved: boolean,
      acceptedLicenseIds?: string[]
    ): Promise<AgentConfirmationResponseResult> => {
      pruneExpiredConfirmations()
      const pending = pendingAgentConfirmations.get(confirmationId)
      if (!pending) {
        return {
          ok: false,
          confirmationId,
          approved: Boolean(approved),
          error: `Unknown or expired confirmation request: ${confirmationId}`
        }
      }
      if (!approved) {
        pendingAgentConfirmations.delete(confirmationId)
        return {
          ok: true,
          confirmationId,
          approved: false,
          action: pending.action
        }
      }
      try {
        const mgr = requireTelaManager()
        if (Array.isArray(acceptedLicenseIds)) {
          const licById = new Map<string, LicenseSpec>(
            (pending.authorization.pendingLicenses || []).map((l) => [l.id, l])
          )
          for (const rawId of acceptedLicenseIds) {
            const licId = typeof rawId === 'string' ? rawId.trim() : ''
            if (!licId) continue
            const spec = licById.get(licId)
            mgr.acceptLicense(licId, { repo: spec?.repo || '', url: spec?.url || '' })
          }
        }

        if (pending.action === 'install_tela') {
          const installResult = await mgr.installTelaVersion({
            version: pending.version,
            cudaVariant: pending.cudaVariant,
            includeW4a4: pending.includeW4a4,
            activate: true,
            initiatedByAgent: false
          })
          if (installResult.needsUserConfirmation) {
            return {
              ok: false,
              confirmationId,
              approved: true,
              action: 'install_tela',
              needsUserConfirmation: true,
              authorization: installResult.authorization,
              installResult,
              error: installResult.error
            }
          }
          pendingAgentConfirmations.delete(confirmationId)
          return {
            ok: installResult.ok,
            confirmationId,
            approved: true,
            action: 'install_tela',
            installResult,
            ...(installResult.error ? { error: installResult.error } : {})
          }
        }

        const downloadResult = mgr.downloadModelPacks({
          packIds: pending.packIds,
          preset: pending.preset,
          quantVariant: pending.quantVariant,
          initiatedByAgent: false
        })
        if (downloadResult.needsUserConfirmation) {
          return {
            ok: false,
            confirmationId,
            approved: true,
            action: 'download_models',
            needsUserConfirmation: true,
            authorization: downloadResult.authorization,
            downloadResult,
            error: downloadResult.error
          }
        }
        pendingAgentConfirmations.delete(confirmationId)
        return {
          ok: downloadResult.ok,
          confirmationId,
          approved: true,
          action: 'download_models',
          downloadResult,
          ...(downloadResult.error ? { error: downloadResult.error } : {})
        }
      } catch (err) {
        return {
          ok: false,
          confirmationId,
          approved: true,
          action: pending.action,
          error: err instanceof Error ? err.message : String(err)
        }
      }
    }
  )

  // Warm up native addon in background; defer model manager disk scan until addon resolves
  void ensureNativeAddonAsync().then((addon) => {
    if (!addon) return
    if (addon.setSamplesDir) {
      const sampleCandidates = [
        resolve(app.getAppPath(), '..', '..', 'samples', 'media'),
        resolve(app.getAppPath(), '..', '..', '..', '..', 'samples', 'media'),
        resolve(__dirname, '..', '..', '..', '..', 'samples', 'media'),
        resolve(process.cwd(), 'samples', 'media'),
        resolve(process.cwd(), '..', '..', 'samples', 'media'),
        resolve(process.resourcesPath, 'samples', 'media')
      ]
      for (const dir of sampleCandidates) {
        if (existsSync(dir)) {
          addon.setSamplesDir(dir)
          break
        }
      }
    }
    const customOrt = getModelManager().getCustomOnnxRuntimePath()
    if (customOrt) {
      try {
        if (addon.setOnnxRuntimeDll) addon.setOnnxRuntimeDll(customOrt)
        else addon.setOnnxRuntimePath?.(customOrt)
      } catch {
        // ignore optional native override error
      }
    }
    mcpServer?.refreshToolCount()
    // Wave 5: non-blocking WGSL GPU pipeline warmup after engine init
    if (typeof addon.warmupGpuPipelinesAsync === 'function') {
      void addon.warmupGpuPipelinesAsync().catch(() => {
        // ignore optional GPU warmup failure
      })
    }
  })

  // Defer application menu (which stats up to 10 recent files) and updater check until after renderer finishes first load
  let postLoadInitDone = false
  const runPostLoadInit = (): void => {
    if (postLoadInitDone) return
    postLoadInitDone = true
    buildAndSetApplicationMenu()
    getDesktopUpdater().maybeCheckOnStartup()
  }
  mainWin.webContents.once('did-finish-load', () => {
    setTimeout(runPostLoadInit, 250)
  })
  setTimeout(runPostLoadInit, 1500)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWin = createWindow()
  })
})

app.on('before-quit', () => {
  void screencastRecorder?.stop()
  screencastRecorder = null
  cancelByoaDirectorTurn()
  getSharedAgentCrewManager().disposeAll()
  mcpDesktopBridge?.cancelAllPending()
  folderWatcher?.unwatchAll()
  void modelManager?.shutdown()
  void fontManager?.shutdown()
  void telaEngineManager?.shutdown()
  void voiceStudioManager?.unload('all')
  mcpServer?.stop()
  shutdownNativeEngine()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    void screencastRecorder?.stop()
    screencastRecorder = null
    cancelByoaDirectorTurn()
  getSharedAgentCrewManager().disposeAll()
    mcpDesktopBridge?.cancelAllPending()
    folderWatcher?.unwatchAll()
    void modelManager?.shutdown()
    void fontManager?.shutdown()
    void telaEngineManager?.shutdown()
    void voiceStudioManager?.unload('all')
    mcpServer?.stop()
    shutdownNativeEngine()
    app.quit()
  }
})
