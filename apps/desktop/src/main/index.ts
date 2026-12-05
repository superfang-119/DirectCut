import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getEngineStatus, getNativeAddon } from './nativeBridge'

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

  ipcMain.handle('media:probe', (_ev, filePath: string) => {
    const addon = getNativeAddon()
    if (!addon) return { ok: false, error: 'Native addon not loaded' }
    const res = addon.probeMedia(filePath)
    return {
      ...res,
      waveformRms: res.waveformRms ? Array.from(res.waveformRms) : []
    }
  })

  ipcMain.handle('media:thumbnail', (_ev, filePath: string, timeSec: number, maxEdge: number) => {
    const addon = getNativeAddon()
    if (!addon) return null
    const thumb = addon.renderThumbnail(filePath, timeSec, maxEdge)
    if (!thumb) return null
    return { width: thumb.width, height: thumb.height, rgba: new Uint8Array(thumb.rgba) }
  })

  ipcMain.handle('project:sync', (_ev, roomJson: string) => {
    const addon = getNativeAddon()
    if (!addon) return false
    return addon.setProjectJson(roomJson)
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
    writeFileSync(res.filePath, roomJson, 'utf-8')
    return res.filePath
  })

  ipcMain.handle(
    'project:export',
    async (
      _ev,
      roomJson: string,
      opts: { format: 'mp4' | 'wav'; codec: 'h264' | 'hevc'; width: number; height: number; rangeOnly: boolean; suggestedName: string }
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
      return addon.exportProject(roomJson, {
        outputPath: saveRes.filePath,
        format: opts.format,
        codec: opts.codec,
        width: opts.width,
        height: opts.height,
        rangeOnly: opts.rangeOnly
      })
    }
  )

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
