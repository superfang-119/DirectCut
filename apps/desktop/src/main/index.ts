import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, screen, session, shell, type MenuItemConstructorOptions } from 'electron'
import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, promises as fsp, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, extname, join, resolve } from 'path'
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
  type MagicGhostClip,
  type MagicShowOp,
  type MagicShowPlan,
  type MagicStageEvent,
  type McpServerStatus,
  type SwarmEvent
} from './mcpServer'
import { createDesktopMcpBridge, type DesktopMcpRendererResponse } from './mcpDesktopBridge'
import { BRAND_NAME, getBrandEnv, isBrandEnvTrue, isSupportedProjectFilePath } from '../shared/brand'
import { classifyProjectLoadError, type PreviewBackendLabel } from '../shared/mcpBridgeHelpers'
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
import { DesktopModelManager, type ModelDownloadProgress, type ModelMirrorMode } from './modelManager'
import { getEngineStatus, getNativeAddon, shutdownNativeEngine } from './nativeBridge'
import { DesktopUpdater, type UpdaterStatus } from './updater'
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
let folderWatcher: DesktopFolderWatcher | null = null
let mcpDesktopBridge: ReturnType<typeof createDesktopMcpBridge> | null = null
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
  recentFiles?: string[]
  lastExportDir?: string
}

function appPrefsPath(): string {
  return join(app.getPath('userData'), 'app-settings.json')
}

function loadAppPrefs(): AppPrefs {
  try {
    const p = appPrefsPath()
    if (!existsSync(p)) return {}
    const parsed = JSON.parse(readFileSync(p, 'utf-8')) as Record<string, unknown>
    const out: AppPrefs = {}
    if (typeof parsed.language === 'string' && parsed.language.trim()) out.language = parsed.language.trim()
    if (typeof parsed.theme === 'string' && parsed.theme.trim()) out.theme = parsed.theme.trim()
    if (typeof parsed.whisperBin === 'string') out.whisperBin = parsed.whisperBin.trim()
    if (typeof parsed.whisperModel === 'string') out.whisperModel = parsed.whisperModel.trim()
    if (parsed.timeStyle === 'timecode' || parsed.timeStyle === 'seconds') out.timeStyle = parsed.timeStyle
    if (typeof parsed.autoSave === 'boolean') out.autoSave = parsed.autoSave
    if (typeof parsed.hideMagic === 'boolean') out.hideMagic = parsed.hideMagic
    if (typeof parsed.lastExportDir === 'string') out.lastExportDir = parsed.lastExportDir.trim()
    if (Array.isArray(parsed.recentFiles)) {
      out.recentFiles = parsed.recentFiles.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 10)
    }
    return out
  } catch {
    return {}
  }
}

function saveAppPrefs(patch: Partial<AppPrefs>): AppPrefs {
  const next: AppPrefs = { ...loadAppPrefs() }
  if (typeof patch.language === 'string' && patch.language.trim()) next.language = patch.language.trim()
  if (typeof patch.theme === 'string' && patch.theme.trim()) next.theme = patch.theme.trim()
  if (typeof patch.whisperBin === 'string') next.whisperBin = patch.whisperBin.trim()
  if (typeof patch.whisperModel === 'string') next.whisperModel = patch.whisperModel.trim()
  if (patch.timeStyle === 'timecode' || patch.timeStyle === 'seconds') next.timeStyle = patch.timeStyle
  if (typeof patch.autoSave === 'boolean') next.autoSave = patch.autoSave
  if (typeof patch.hideMagic === 'boolean') next.hideMagic = patch.hideMagic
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
  return next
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
  const isZh = (prefs.language || '').toLowerCase().startsWith('zh')
  const ver = getEngineStatus().version || '2.0.0'
  const opts = {
    type: 'info' as const,
    title: isZh ? `关于 ${BRAND_NAME}` : `About ${BRAND_NAME}`,
    message: `${BRAND_NAME} v${ver}`,
    detail: isZh
      ? '开源跨平台专业视频剪辑工作台（MIT 许可证，100% 双向兼容 .room 与 .dcut 工程）\n' +
        '原生引擎：C++20 + wgpu-native WGSL 16-bit 线性 HDR 管线 + WASAPI/CoreAudio + 82 MCP 工具。\n\n' +
        '开源致谢（LGPL 2.1+ 合规声明）：\n' +
        '本软件动态链接 FFmpeg 9.1（LGPL 2.1+，未启用 GPL/nonfree 组件）与 wgpu-native（MIT/Apache-2.0）。'
      : 'Open-source cross-platform video editor (MIT License, 100% compatible with .room & .dcut projects)\n' +
        'Native engine: C++20 + wgpu-native WGSL 16-bit linear HDR + WASAPI/CoreAudio + 82 MCP tools.\n\n' +
        'Third-Party Acknowledgements (LGPL 2.1+ Notice):\n' +
        'Dynamically linked against FFmpeg 9.1 (LGPL 2.1+, no GPL/nonfree components) and wgpu-native (MIT/Apache-2.0).',
    buttons: [isZh ? '确定' : 'OK'],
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
    show: true,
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

  mainWindow.on('ready-to-show', () => {
    console.log(`[${BRAND_NAME}] ready-to-show`)
    mainWindow.show()
    mainWindow.focus()
  })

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
    const allowedDev = devUrl && targetUrl.startsWith(devUrl)
    const allowedFile = targetUrl.startsWith('file://')
    if (!allowedDev && !allowedFile) {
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

app.whenReady().then(() => {
  if (!gotSingleInstanceLock && !allowMultiInstance) return
  buildAndSetApplicationMenu()

  desktopUpdater = new DesktopUpdater((status: UpdaterStatus) => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('updater:status', status)
    }
  })
  ipcMain.handle('updater:status', () => desktopUpdater?.getStatus() ?? null)
  ipcMain.handle('updater:check', () => desktopUpdater?.checkForUpdates(true) ?? null)
  ipcMain.handle('updater:download', () => desktopUpdater?.downloadUpdate() ?? null)
  ipcMain.handle('updater:install', () => desktopUpdater?.installUpdate() ?? { ok: false, error: 'Updater not initialized' })
  ipcMain.handle('updater:set-auto-check', (_ev, enabled: boolean) => desktopUpdater?.setAutoCheck(Boolean(enabled)) ?? null)
  ipcMain.handle('help:about', () => {
    showAboutDialog()
    return true
  })

  ipcMain.handle('engine:status', () => getEngineStatus())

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

  ipcMain.handle('media:probe', (_ev, filePath: string) => {
    const addon = getNativeAddon()
    if (!addon) return { ok: false, error: 'Native addon not loaded' }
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

  ipcMain.handle('media:check-exists', (_ev, paths: string[]) => {
    const result: Record<string, boolean> = {}
    if (!Array.isArray(paths)) return result
    for (const p of paths) {
      if (typeof p === 'string' && p.length > 0) {
        result[p] = existsSync(p)
      }
    }
    return result
  })

  ipcMain.handle('fs:file-exists', (_ev, filePath: string) => {
    if (!filePath || typeof filePath !== 'string') return false
    try {
      return existsSync(filePath)
    } catch {
      return false
    }
  })

  ipcMain.handle('fs:stat-files', (_ev, paths: string[]) => {
    const result: Record<string, { exists: boolean; mtimeMs: number; size: number }> = {}
    if (!Array.isArray(paths)) return result
    for (const p of paths) {
      if (typeof p !== 'string' || !p) continue
      try {
        const st = statSync(p)
        result[p] = { exists: true, mtimeMs: st.mtimeMs, size: st.size }
      } catch {
        result[p] = { exists: false, mtimeMs: 0, size: 0 }
      }
    }
    return result
  })

  const ALLOWED_DROP_MEDIA_EXTS = new Set([
    '.mp4', '.mov', '.mkv', '.webm', '.avi', '.mxf', '.ts', '.mts', '.m2ts',
    '.wav', '.mp3', '.aac', '.m4a', '.flac', '.ogg', '.opus',
    '.png', '.jpg', '.jpeg', '.webp'
  ])

  ipcMain.handle('media:scan-paths', (_ev, rawPaths: string[]) => {
    const files: string[] = []
    const folderGroups: Array<{ name: string; files: string[] }> = []
    if (!Array.isArray(rawPaths)) return { files, folderGroups }

    const walkDir = (dirPath: string, bucket: string[], depth = 0): void => {
      if (depth > 6 || bucket.length > 500) return
      let entries: string[] = []
      try {
        entries = readdirSync(dirPath).sort((a, b) => a.localeCompare(b))
      } catch {
        return
      }
      for (const name of entries) {
        if (name.startsWith('.')) continue
        const full = join(dirPath, name)
        try {
          const st = statSync(full)
          if (st.isDirectory()) {
            walkDir(full, bucket, depth + 1)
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
        const st = statSync(abs)
        if (st.isDirectory()) {
          const bucket: string[] = []
          walkDir(abs, bucket, 0)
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
    searchDirs.push(join(tmpdir(), 'OpenEditroomCache', 'Transcripts'))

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

  ipcMain.handle('project:sync', (_ev, roomJson: string, title?: string, filePath?: string) => {
    const addon = getNativeAddon()
    if (!addon) return false
    return addon.setProjectJson(roomJson, title, filePath)
  })

  ipcMain.handle('project:render-frame', async (_ev, timeSec: number, width: number, height: number) => {
    const addon = getNativeAddon()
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

  ipcMain.handle('audio:control', (_ev, cmd: string, ...args: unknown[]) => {
    const addon = getNativeAddon()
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

  ipcMain.handle('audio:meters', () => {
    const addon = getNativeAddon()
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

  ipcMain.handle('project:open-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Open DirectCut Project',
      filters: [{ name: 'DirectCut / Editroom Project', extensions: ['room', 'dcut', 'cutplay'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const filePath = res.filePaths[0]
    try {
      const content = await fsp.readFile(filePath, 'utf-8')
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

  ipcMain.handle('project:read-file', async (_ev, filePath: string) => {
    if (!isRoomFilePath(filePath)) {
      return { ok: false as const, filePath, reason: 'unsupported' as const, error: 'Unsupported project file extension' }
    }
    const abs = resolve(filePath)
    try {
      if (!existsSync(abs)) {
        return { ok: false as const, filePath: abs, reason: 'missing' as const, error: 'Project file not found' }
      }
      const content = await fsp.readFile(abs, 'utf-8')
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
    } catch {
      return { ok: false }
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

  ipcMain.handle('project:save-dialog', async (_ev, roomJson: string, suggestedName: string) => {
    const res = await dialog.showSaveDialog({
      title: 'Save DirectCut Project',
      defaultPath: /\.(?:room|dcut)$/i.test(suggestedName) ? suggestedName : `${suggestedName}.room`,
      filters: [
        { name: 'DirectCut / Editroom Project (.room)', extensions: ['room'] },
        { name: 'DirectCut Project (.dcut)', extensions: ['dcut'] }
      ]
    })
    if (res.canceled || !res.filePath) return null
    const tmpPath = `${res.filePath}.${process.pid}.${Date.now()}.tmp`
    try {
      writeFileSync(tmpPath, roomJson, 'utf-8')
      renameSync(tmpPath, res.filePath)
    } catch {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // ignore cleanup error
      }
      writeFileSync(res.filePath, roomJson, 'utf-8')
    }
    recordRecentProject(res.filePath)
    return res.filePath
  })

  ipcMain.handle('project:save-silent', async (_ev, filePath: string, roomJson: string) => {
    if (!filePath || typeof filePath !== 'string' || typeof roomJson !== 'string') {
      return { ok: false, error: 'Missing filePath or invalid project content' }
    }
    if (!isSupportedProjectFilePath(filePath)) {
      return { ok: false, error: 'Silent save only allows .room, .dcut or .cutplay files' }
    }
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    try {
      await fsp.writeFile(tmpPath, roomJson, 'utf-8')
      await fsp.rename(tmpPath, filePath)
      return { ok: true, savedAt: Date.now() }
    } catch (err) {
      try {
        await fsp.unlink(tmpPath)
      } catch {
        // ignore cleanup error
      }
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
        codec: 'h264' | 'hevc' | 'hevc10' | 'prores422hq' | 'prores4444'
        colorSpace?: 'sdr' | 'hlg' | 'pq'
        width: number
        height: number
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
      if (!addon) return { ok: false, error: 'Native addon not loaded', encoder: '', framesWritten: 0, durationSec: 0 }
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
        codec: 'h264' | 'hevc' | 'hevc10' | 'prores422hq' | 'prores4444'
        colorSpace?: 'sdr' | 'hlg' | 'pq'
        width: number
        height: number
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

  ipcMain.handle('color:histogram64', (_ev, timeSec: number) => {
    const addon = getNativeAddon()
    if (!addon) return []
    return Array.from(addon.computeFrameHistogram64(timeSec))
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
  ipcMain.handle('mcp:sync-ui-state', (_ev, uiState: Record<string, unknown>) => {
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

  ipcMain.handle('ai:search-media', (_ev, shows: string, said: string) => {
    const addon = getNativeAddon()
    if (!addon) return { found: [] }
    try {
      return JSON.parse(addon.searchMedia(shows, said))
    } catch {
      return { found: [] }
    }
  })

  // Helper: invoke a native MCP tool synchronously inside the main process as a universal bridge.
  const callNativeMcpTool = (
    toolName: string,
    args: Record<string, unknown>
  ): { ok: boolean; data?: Record<string, unknown>; updatedRoomJson?: string; error?: string } => {
    const addon = getNativeAddon()
    if (!addon?.mcpDispatch) return { ok: false, error: 'Native addon not loaded' }
    try {
      const req = JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: toolName, arguments: args }
      })
      const res = addon.mcpDispatch(req, 'DirectCutUI', '')
      const parsed = JSON.parse(res.responseJson) as {
        error?: { message?: string }
        result?: { isError?: boolean; content?: Array<{ type?: string; text?: string }> }
      }
      if (parsed.error) return { ok: false, error: parsed.error.message || 'MCP error' }
      const text = parsed.result?.content?.find((c) => typeof c.text === 'string')?.text ?? '{}'
      if (parsed.result?.isError) return { ok: false, error: text }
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

      const mcpRes = callNativeMcpTool('remove_silences', payload)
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

      const mcpRes = callNativeMcpTool('project_health_check', payload)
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
    const mcpRes = callNativeMcpTool('relink_media', { asset_id: assetId, new_path: newPath })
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
    const mcpRes = callNativeMcpTool('relink_media', { search_dir: searchDir })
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
        replaceExisting: opts?.replaceExisting ?? true
      }
      if (addon?.transcribeMediaAsync || addon?.transcribeMedia) {
        try {
          const mergedStr = JSON.stringify(merged)
          return addon.transcribeMediaAsync
            ? await addon.transcribeMediaAsync(roomJson, mergedStr)
            : addon.transcribeMedia!(roomJson, mergedStr)
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      }
      const mcpRes = callNativeMcpTool('transcribe_media', {
        ...(merged.assetId ? { asset_id: merged.assetId } : {}),
        language: merged.language,
        ...(merged.whisperBin ? { whisper_bin: merged.whisperBin } : {}),
        ...(merged.modelPath ? { model_path: merged.modelPath } : {}),
        force: merged.force,
        vad_fallback: merged.vadFallback,
        apply_to_captions: merged.applyToCaptions,
        max_chars_per_line: merged.maxCharsPerLine,
        replace_existing: merged.replaceExisting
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
    return saved
  })
  ipcMain.handle('magic:detect-models', () => detectLocalModels())
  ipcMain.handle('magic:launch-login', (_ev, provider: 'claude-cli' | 'codex-cli') => launchMagicCliLogin(provider))
  ipcMain.handle('magic:run', (_ev, req: MagicRunRequest) => runMagicPrompt(req, magicCallbacks))
  ipcMain.handle('magic:abort', () => abortMagic(magicCallbacks))
  ipcMain.handle('magic:commit-draft', (_ev, token: string, skipShow = false) =>
    commitMagicDraft(token, magicCallbacks, { skipShow: Boolean(skipShow) })
  )
  ipcMain.handle('magic:discard-draft', (_ev, token: string) => discardMagicDraft(token, magicCallbacks))

  modelManager = new DesktopModelManager((ev: ModelDownloadProgress) => {
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send('models:progress', ev)
    }
  })
  ipcMain.handle('models:list', () => modelManager!.getSnapshot())
  ipcMain.handle('models:download', (_ev, id: string) => modelManager!.downloadModel(id))
  ipcMain.handle('models:cancel', (_ev, id: string) => modelManager!.cancelDownload(id))
  ipcMain.handle('models:activate', (_ev, id: string) => modelManager!.activateModel(id))
  ipcMain.handle('models:delete', (_ev, id: string) => modelManager!.deleteModel(id))
  ipcMain.handle('models:set-mirror', (_ev, mirror: ModelMirrorMode) => modelManager!.setMirror(mirror))
  ipcMain.handle('models:open-folder', () => modelManager!.openModelsFolder())
  ipcMain.handle('models:set-onnx-runtime', (_ev, dllPath: string) => modelManager!.setOnnxRuntimePath(dllPath))
  ipcMain.handle('models:pick-onnx-runtime', async () => {
    const extList = process.platform === 'win32' ? ['dll'] : process.platform === 'darwin' ? ['dylib'] : ['so']
    const picked = await dialog.showOpenDialog({
      title: 'Select ONNX Runtime Shared Library',
      filters: [{ name: 'ONNX Runtime Library', extensions: extList }],
      properties: ['openFile']
    })
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, canceled: true, snapshot: modelManager!.getSnapshot() }
    }
    return modelManager!.setOnnxRuntimePath(picked.filePaths[0])
  })
  ipcMain.handle('models:import-local', async (_ev, id: string, explicitPath?: string) => {
    let sourcePath = explicitPath
    if (!sourcePath) {
      const isOnnx = id.startsWith('onnx-') || id === 'silero-vad' || id.includes('vad')
      const picked = await dialog.showOpenDialog({
        title: isOnnx ? 'Import Local ONNX Model (.onnx)' : 'Import Local Whisper GGML Model (.bin / .gguf)',
        filters: isOnnx
          ? [{ name: 'ONNX Model', extensions: ['onnx'] }]
          : [{ name: 'Whisper GGML Model', extensions: ['bin', 'gguf'] }],
        properties: ['openFile']
      })
      if (picked.canceled || picked.filePaths.length === 0) {
        return { ok: false, canceled: true, snapshot: modelManager!.getSnapshot() }
      }
      sourcePath = picked.filePaths[0]
    }
    return modelManager!.importLocalModel(id, sourcePath)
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
  ipcMain.handle('cases:load', (_ev, caseId: string, mode: 'direct' | 'animated' = 'direct') =>
    loadCaseTemplate(caseId, mode)
  )

  // v2.0.0: Direct desktop-UI bridge to native MCP tools (Wave 1 #73-#77 + Wave 2 #78-#82 + core edit tools)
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
    'set_transform'
  ])

  ipcMain.handle('mcp:call-tool', async (_ev, toolName: string, toolArgs: Record<string, unknown> = {}) => {
    if (!ALLOWED_DESKTOP_MCP_TOOLS.has(toolName)) {
      return { ok: false, error: `Tool not permitted via desktop IPC: ${toolName}` }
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
        params: { name: toolName, arguments: toolArgs || {} }
      })
      const res = addon.mcpDispatch(reqBody, 'DirectCutUI', '')
      const payload = extractMcpToolPayload(res.responseJson)
      let data: Record<string, unknown> | null = null
      try {
        const parsed = JSON.parse(payload.text) as unknown
        if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>
      } catch {
        data = { text: payload.text }
      }
      // Single-owner Undo discipline: Renderer initiated this IPC and applies `updatedRoomJson` once via `mutateProject`.
      // Never double-push via `magicCallbacks.onProjectMutated` (which would push a duplicate Undo step).
      return {
        ok: payload.ok,
        text: payload.text,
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
          if ((req.action === 'save' || req.action === 'restore') && req.roomJson && addon.setProjectJson) {
            addon.setProjectJson(req.roomJson, req.projectTitle || 'Untitled.room', req.projectPath || '')
          }
          const mcpArgs: Record<string, unknown> = { action: req.action, project_key: projectKey }
          if (req.versionId) mcpArgs.version_id = req.versionId
          if (req.name) mcpArgs.name = req.name
          if (req.kind) mcpArgs.kind = req.kind
          const res = addon.mcpDispatch(
            JSON.stringify({
              jsonrpc: '2.0',
              id: Date.now(),
              method: 'tools/call',
              params: { name: 'manage_versions', arguments: mcpArgs }
            }),
            'DirectCutUI',
            ''
          )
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
      const csp =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' http://127.0.0.1:* http://localhost:*; object-src 'none'; base-uri 'self'"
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

  // Defer native addon GPU shader compilation & MCP startup by one tick via setImmediate
  // so BrowserWindow shell and renderer HTML start loading immediately.
  setImmediate(() => {
    const addon = getNativeAddon()
    if (addon?.setSamplesDir) {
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
    mcpDesktopBridge = createDesktopMcpBridge({
      getMainWindow: () => mainWin,
      getRecoveryDir: () => recoveryDir(),
      getExportQueue: () => exportQueue,
      getModelManager: () => modelManager,
      getFolderWatcher: () => folderWatcher,
      getUpdater: () => desktopUpdater,
      onUiStatePatched: magicCallbacks.onUiStatePatched
    })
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
    mcpServer.setToolDelegate(mcpDesktopBridge.delegate)
    const preferredMcpPortRaw = getBrandEnv('MCP_PORT')
    const preferredMcpPort = preferredMcpPortRaw ? Number.parseInt(preferredMcpPortRaw, 10) : DesktopMcpServer.DEFAULT_PORT
    mcpServer.start(Number.isFinite(preferredMcpPort) && preferredMcpPort > 0 ? preferredMcpPort : DesktopMcpServer.DEFAULT_PORT)
    desktopUpdater?.maybeCheckOnStartup()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWin = createWindow()
  })
})

app.on('before-quit', () => {
  void screencastRecorder?.stop()
  screencastRecorder = null
  mcpDesktopBridge?.cancelAllPending()
  folderWatcher?.unwatchAll()
  modelManager?.cancelAll()
  mcpServer?.stop()
  shutdownNativeEngine()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    void screencastRecorder?.stop()
    screencastRecorder = null
    mcpDesktopBridge?.cancelAllPending()
    folderWatcher?.unwatchAll()
    modelManager?.cancelAll()
    mcpServer?.stop()
    shutdownNativeEngine()
    app.quit()
  }
})
