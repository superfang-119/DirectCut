import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu } from 'electron'
import { existsSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { extname, join, resolve } from 'path'
import {
  connectAgentClient,
  disconnectAgentClient,
  getAgentClientsStatus,
  locateCliBinary,
  type AgentClientId
} from './agentConnect'
import { DesktopMcpServer, type McpServerStatus, type SwarmEvent } from './mcpServer'
import {
  commitMagicDraft,
  detectLocalModels,
  discardMagicDraft,
  loadMagicConfig,
  runMagicPrompt,
  saveMagicConfig,
  type MagicConfig,
  type MagicDispatchCallbacks,
  type MagicRunRequest
} from './magicOrchestrator'
import { getEngineStatus, getNativeAddon, shutdownNativeEngine } from './nativeBridge'

let mainWin: BrowserWindow | null = null
let mcpServer: DesktopMcpServer | null = null

function createWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1080,
    minHeight: 680,
    show: true,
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

  mainWindow.on('ready-to-show', () => {
    console.log('[OpenEditroom] ready-to-show')
    mainWindow.show()
    mainWindow.focus()
  })

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('[OpenEditroom] did-finish-load:', mainWindow.webContents.getURL())
  })
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error('[OpenEditroom] did-fail-load:', code, desc, url)
  })
  mainWindow.webContents.on('console-message', (details) => {
    if (details.level === 'error' || details.level === 'warning') {
      console.error('[Renderer]', details.message)
    }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    const devUrl = process.env['ELECTRON_RENDERER_URL'].replace('://localhost:', '://127.0.0.1:')
    console.log('[OpenEditroom] loading dev URL:', devUrl)
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

app.commandLine.appendSwitch('proxy-bypass-list', '127.0.0.1;localhost;::1')

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)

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
    return { width: thumb.width, height: thumb.height, rgba: new Uint8Array(thumb.rgba) }
  })

  ipcMain.handle('media:thumbnail-jpeg', async (_ev, filePath: string, timeSec: number, maxEdge: number) => {
    const addon = getNativeAddon()
    if (!addon || !addon.renderThumbnailJpegAsync) return null
    const buf = await addon.renderThumbnailJpegAsync(filePath, timeSec, maxEdge)
    if (!buf || buf.length === 0) return null
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  })

  ipcMain.handle('media:waveform', async (_ev, filePath: string, peaksPerSec = 50) => {
    const addon = getNativeAddon()
    if (!addon || !addon.extractWaveformAsync) return { waveformRms: new Float32Array(0), waveformRate: peaksPerSec }
    return await addon.extractWaveformAsync(filePath, peaksPerSec)
  })

  ipcMain.handle('project:sync', (_ev, roomJson: string, title?: string, filePath?: string) => {
    const addon = getNativeAddon()
    if (!addon) return false
    return addon.setProjectJson(roomJson, title, filePath)
  })

  ipcMain.handle('project:render-frame', (_ev, timeSec: number, width: number, height: number) => {
    const addon = getNativeAddon()
    if (!addon) return null
    const frame = addon.renderFrame(timeSec, width, height)
    return { width: frame.width, height: frame.height, rgba: new Uint8Array(frame.rgba) }
  })

  ipcMain.handle('audio:control', (_ev, cmd: string, ...args: unknown[]) => {
    const addon = getNativeAddon()
    if (!addon) {
      return { timelineSec: 0, playing: false, peakL: 0, peakR: 0, rmsL: 0, rmsR: 0, clipped: false }
    }
    return addon.audioControl(cmd, ...args)
  })

  ipcMain.handle('project:open-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Open Editroom Project',
      filters: [{ name: 'Editroom Project', extensions: ['room', 'cutplay'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const filePath = res.filePaths[0]
    return { filePath, content: readFileSync(filePath, 'utf-8') }
  })

  ipcMain.handle('project:save-dialog', async (_ev, roomJson: string, suggestedName: string) => {
    const res = await dialog.showSaveDialog({
      title: 'Save Editroom Project',
      defaultPath: suggestedName.endsWith('.room') ? suggestedName : `${suggestedName}.room`,
      filters: [{ name: 'Editroom Project', extensions: ['room'] }]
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
    return res.filePath
  })

  ipcMain.handle('project:save-silent', async (_ev, filePath: string, roomJson: string) => {
    if (!filePath || typeof filePath !== 'string') {
      return { ok: false, error: 'Missing filePath' }
    }
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
    try {
      writeFileSync(tmpPath, roomJson, 'utf-8')
      renameSync(tmpPath, filePath)
      return { ok: true, savedAt: Date.now() }
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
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
        format: 'mp4' | 'wav'
        codec: 'h264' | 'hevc'
        width: number
        height: number
        rangeOnly: boolean
        suggestedName: string
        targetLufs?: number | null
        reframeX?: number
        reframeY?: number
        upscaleFsr1?: boolean
      }
    ) => {
      const addon = getNativeAddon()
      if (!addon) return { ok: false, error: 'Native addon not loaded', encoder: '', framesWritten: 0, durationSec: 0 }
      const ext = opts.format === 'wav' ? 'wav' : 'mp4'
      const saveRes = await dialog.showSaveDialog({
        title: `Export ${ext.toUpperCase()}`,
        defaultPath: `${opts.suggestedName}.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
      })
      if (saveRes.canceled || !saveRes.filePath) {
        return { ok: false, error: 'Canceled', encoder: '', framesWritten: 0, durationSec: 0 }
      }
      const nativeOpts: Record<string, unknown> = {
        outputPath: saveRes.filePath,
        format: opts.format,
        codec: opts.codec,
        width: opts.width,
        height: opts.height,
        rangeOnly: opts.rangeOnly,
        upscaleFsr1: opts.upscaleFsr1 ?? true
      }
      if (typeof opts.targetLufs === 'number') nativeOpts.targetLufs = opts.targetLufs
      if (typeof opts.reframeX === 'number') nativeOpts.reframeX = opts.reframeX
      if (typeof opts.reframeY === 'number') nativeOpts.reframeY = opts.reframeY
      return addon.exportProject(roomJson, nativeOpts)
    }
  )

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
      return ['Warm film', 'Golden hour', 'Film print', 'Teal and orange', 'Pastel', 'Bleach bypass', 'Mono', 'Cool night']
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

  ipcMain.handle('ai:auto-edit', () => {
    const addon = getNativeAddon()
    if (!addon) return { ok: false, error: 'Native addon not loaded' }
    return addon.autoEdit()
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
    }
  }

  ipcMain.handle('magic:get-config', () => loadMagicConfig())
  ipcMain.handle('magic:set-config', (_ev, patch: Partial<MagicConfig>) => saveMagicConfig(patch))
  ipcMain.handle('magic:detect-models', () => detectLocalModels())
  ipcMain.handle('magic:run', (_ev, req: MagicRunRequest) => runMagicPrompt(req, magicCallbacks))
  ipcMain.handle('magic:commit-draft', (_ev, token: string) => commitMagicDraft(token, magicCallbacks))
  ipcMain.handle('magic:discard-draft', (_ev, token: string) => discardMagicDraft(token))

  mainWin = createWindow()
  mainWin.on('closed', () => {
    mainWin = null
  })

  // Pre-warm native addon, configure built-in samples path, and start local 127.0.0.1:47920/mcp Streamable HTTP Server.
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
    magicCallbacks.onSwarmEvent
  )
  mcpServer.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWin = createWindow()
  })
})

app.on('before-quit', () => {
  mcpServer?.stop()
  shutdownNativeEngine()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    mcpServer?.stop()
    shutdownNativeEngine()
    app.quit()
  }
})
