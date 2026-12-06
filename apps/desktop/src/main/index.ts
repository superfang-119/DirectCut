import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, session } from 'electron'
import { randomUUID } from 'crypto'
import { existsSync, promises as fsp, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { extname, join, resolve } from 'path'
import {
  connectAgentClient,
  disconnectAgentClient,
  getAgentClientsStatus,
  locateCliBinary,
  type AgentClientId
} from './agentConnect'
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
import {
  abortMagic,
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
import { listCaseLibrary, loadCaseTemplate } from './caseLibrary'
import { getEngineStatus, getNativeAddon, shutdownNativeEngine } from './nativeBridge'

let mainWin: BrowserWindow | null = null
let mcpServer: DesktopMcpServer | null = null

interface AppPrefs {
  language?: string
  theme?: string
  whisperBin?: string
  whisperModel?: string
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

function createWindow(): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const initialWidth = Math.min(1480, Math.max(960, Math.floor(workArea.width * 0.94)))
  const initialHeight = Math.min(940, Math.max(600, Math.floor(workArea.height * 0.92)))

  const mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 960,
    minHeight: 600,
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

  ipcMain.handle('project:render-frame', async (_ev, timeSec: number, width: number, height: number) => {
    const addon = getNativeAddon()
    if (!addon) return null
    const frame = addon.renderFrameAsync
      ? await addon.renderFrameAsync(timeSec, width, height)
      : addon.renderFrame(timeSec, width, height)
    if (!frame || !frame.rgba) return null
    return {
      width: frame.width,
      height: frame.height,
      rgba: new Uint8Array(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.byteLength)
    }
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
    if (!filePath || typeof filePath !== 'string' || typeof roomJson !== 'string') {
      return { ok: false, error: 'Missing filePath or invalid project content' }
    }
    const ext = extname(filePath).toLowerCase()
    if (ext !== '.room' && ext !== '.cutplay') {
      return { ok: false, error: 'Silent save only allows .room or .cutplay files' }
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
      }
    ) => {
      const addon = getNativeAddon()
      if (!addon) return { ok: false, error: 'Native addon not loaded', encoder: '', framesWritten: 0, durationSec: 0 }
      const ext = opts.format === 'wav' ? 'wav' : opts.format === 'mov' ? 'mov' : 'mp4'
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
        colorSpace: opts.colorSpace ?? 'sdr',
        width: opts.width,
        height: opts.height,
        rangeOnly: opts.rangeOnly,
        upscaleFsr1: opts.upscaleFsr1 ?? true
      }
      if (typeof opts.targetLufs === 'number') nativeOpts.targetLufs = opts.targetLufs
      if (typeof opts.reframeX === 'number') nativeOpts.reframeX = opts.reframeX
      if (typeof opts.reframeY === 'number') nativeOpts.reframeY = opts.reframeY
      return addon.exportProjectAsync
        ? await addon.exportProjectAsync(roomJson, nativeOpts)
        : addon.exportProject(roomJson, nativeOpts)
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
      const res = addon.mcpDispatch(req, 'OpenEditroomUI', '')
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
    }
  }

  ipcMain.handle('magic:get-config', () => loadMagicConfig())
  ipcMain.handle('magic:set-config', (_ev, patch: Partial<MagicConfig>) => saveMagicConfig(patch))
  ipcMain.handle('settings:get-prefs', () => loadAppPrefs())
  ipcMain.handle('settings:set-prefs', (_ev, patch: Partial<AppPrefs>) => saveAppPrefs(patch))
  ipcMain.handle('magic:detect-models', () => detectLocalModels())
  ipcMain.handle('magic:run', (_ev, req: MagicRunRequest) => runMagicPrompt(req, magicCallbacks))
  ipcMain.handle('magic:abort', () => abortMagic(magicCallbacks))
  ipcMain.handle('magic:commit-draft', (_ev, token: string) => commitMagicDraft(token, magicCallbacks))
  ipcMain.handle('magic:discard-draft', (_ev, token: string) => discardMagicDraft(token, magicCallbacks))
  ipcMain.handle('cases:list', () => listCaseLibrary())
  ipcMain.handle('cases:load', (_ev, caseId: string, mode: 'direct' | 'animated' = 'direct') =>
    loadCaseTemplate(caseId, mode)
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
  mainWin.on('closed', () => {
    mainWin = null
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
    mcpServer.start()
  })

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
