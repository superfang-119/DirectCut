import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron'
import { execFile } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

function findNativeCli(): string | null {
  const exeName = process.platform === 'win32' ? 'openeditroom-cli.exe' : 'openeditroom-cli'
  const candidates = [
    resolve(app.getAppPath(), '..', '..', 'native', 'build', 'cli', 'Release', exeName),
    resolve(app.getAppPath(), '..', '..', 'native', 'build', 'cli', exeName),
    resolve(process.resourcesPath, 'native', exeName)
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

function createWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#0A0A0A',
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'win32'
      ? { color: '#111111', symbolColor: '#9A9A96', height: 40 }
      : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

app.whenReady().then(() => {
  // Clean chrome without OS menu clutter (matching Editroom).
  Menu.setApplicationMenu(null)

  ipcMain.handle('native:probe', async () => {
    const cli = findNativeCli()
    if (!cli) {
      return { ok: false, version: 'not built', gpu: 'Run pnpm build:native', passed: 0 }
    }
    try {
      const { stdout: verOut } = await execFileAsync(cli, ['--version'])
      const { stderr: testOut } = await execFileAsync(cli, ['--selftest', '--allow-no-gpu'])
      const gpuMatch = testOut.match(/WGPU_WGSL\.init - (.+)/)
      const sumMatch = testOut.match(/Summary: (\d+) passed, (\d+) failed/)
      return {
        ok: testOut.includes('SELFTEST OK'),
        version: verOut.trim(),
        gpu: gpuMatch ? gpuMatch[1].trim() : 'No GPU adapter',
        passed: sumMatch ? Number(sumMatch[1]) : 0
      }
    } catch (err) {
      return {
        ok: false,
        version: 'error',
        gpu: err instanceof Error ? err.message : String(err),
        passed: 0
      }
    }
  })

  ipcMain.handle('project:open-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Open Editroom Project',
      filters: [{ name: 'Editroom Project', extensions: ['room', 'cutplay'] }],
      properties: ['openFile']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const filePath = res.filePaths[0]
    const raw = readFileSync(filePath, 'utf-8')
    return { filePath, content: raw }
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
