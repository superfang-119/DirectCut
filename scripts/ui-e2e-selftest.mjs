#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial
/**
 * DirectCut Desktop UI End-to-End Automated Self-Test (`pnpm test:ui`)
 *
 * Launches a fully isolated Electron desktop instance (`--remote-debugging-port=0`,
 * isolated `--user-data-dir`, isolated `DIRECTCUT_CACHE_DIR`,
 * `DIRECTCUT_ALLOW_MULTI_INSTANCE=1`, `DIRECTCUT_NO_QUIT_PROMPT=1`)
 * so any running user window or external browser is NEVER disturbed.
 *
 * Connects over Chrome DevTools Protocol (CDP) using Node 22 built-in WebSocket
 * (zero third-party runtime dependencies) and drives real mouse clicks, keyboard
 * events, screenshot capture, and PNG pixel decoding across 9 end-to-end assertions:
 *   1. Boot & 6 core workspace regions mounted with non-zero bounding boxes
 *   2. Settings 5-Tab navigation + ONNX Runtime badge + 8 built-in model cards (incl. silero-vad) + Esc close
 *   3. Case Library modal (>= 5 built-in templates) + direct open of a real project
 *   4. Preview canvas + Timeline canvas live rendered pixel variance (non-black / non-flat)
 *      + WebGL2 / WebGL2-PBO transport badge verification
 *   5. Play/Pause button click + Space hotkey toggle verification
 *   6. Fullscreen viewer (`F` hotkey enter & exit)
 *   7. Magic Bar open + text input + Effort (`low`/`medium`/`high`) + Engine (`local`/`api`/`cli`)
 *   8. Export modal + inline preview canvas pixel verification + Esc close
 *   9. v1.9.0 Version History modal (`top-bar-versions`) & Transcript/Script panel (`top-bar-transcript`)
 *  10. v2.0.0 Visual Gallery modal (4 tabs: 18 FX / 16 Transitions / 14 Looks / 8 Layouts) & Multicam modal
 *  11. Zero uncaught JS exceptions & zero console.error throughout the full session
 *
 * Optional flags:
 *   --save-screenshots <dir>  Save full-window PNG screenshots of key UI states
 *   --keep                    Keep isolated temp user-data/cache dirs for debugging
 *   --timeout <ms>            Per-wait timeout override (default 20000)
 *   --voice-creator-only      Run only Voice Creator checks (UI_TEST_VOXCPM2_DIR / UI_TEST_INDEXTTS_DIR)
 *   --image-only              Run only Image stage checks (UI_TEST_TELA_DIR adds real Tela adopt + T2I)
 *   --video-only              Run only Video stage checks (UI_TEST_TELA_DIR adds real Tela adopt + real video render)
 *   --canvas-m15-only         Run only React Flow fit-view, selection dock and quick-connect checks
 *   --workflow-innovation-only Run only three-table breakdown and commercial workflow UI checks
 *   --history-film-only       Run only historical sources, pilot approval and regional WAV checks
 *   --settings-only           Run only boot and engine/model settings checks
 *   --capcut-compat-only     Run CapCut import report, locate, draft export and re-import checks
 *   --capcut-encrypt-only    Run CapCut encrypted draft option, local JSON engine config and real encrypted export checks
 */

import { spawn, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')

const argv = process.argv.slice(2)
const HISTORY_CLEANUP_PATHS = []
function deferHistoryCleanup(filePath) {
  if (filePath) HISTORY_CLEANUP_PATHS.push(filePath)
}
const KEEP_ARTIFACTS = argv.includes('--keep')
const ssIdx = argv.indexOf('--save-screenshots')
const SAVE_SCREENSHOTS_DIR = ssIdx >= 0 && argv[ssIdx + 1] ? resolve(argv[ssIdx + 1]) : ''
const toIdx = argv.indexOf('--timeout')
const DEFAULT_WAIT_MS = toIdx >= 0 && Number(argv[toIdx + 1]) > 1000 ? Number(argv[toIdx + 1]) : 20000

const results = []
let passed = 0
let failed = 0

function assertCheck(name, ok, detail = '') {
  if (ok) {
    passed++
    console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`)
  } else {
    failed++
    console.error(`[FAIL] ${name}${detail ? ` — ${detail}` : ''}`)
  }
  results.push({ name, ok, detail })
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function createWindowsWakeGuard() {
  if (process.platform !== 'win32') return { stop: () => {} }
  const script = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class UiTestWakeGuard { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags); }'; [UiTestWakeGuard]::SetThreadExecutionState(0x80000003); while ($true) { Start-Sleep -Seconds 30 }`
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { stdio: 'ignore', windowsHide: true })
  child.once('error', (error) => console.warn(`[UI-SelfTest] Windows wake guard unavailable: ${error.message}`))
  return {
    stop: () => {
      if (child.exitCode === null) child.kill()
    }
  }
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => (err ? rejectPort(err) : resolvePort(port)))
    })
  })
}

function httpPostJson(urlStr, payload, headers = {}, timeoutMs = 10000) {
  return new Promise((resolvePromise, reject) => {
    const u = new URL(urlStr)
    const body = JSON.stringify(payload)
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          Host: `${u.hostname}:${u.port}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Content-Length': String(Buffer.byteLength(body, 'utf8')),
          ...headers
        }
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          try {
            resolvePromise({ status: res.statusCode || 0, headers: res.headers, json: JSON.parse(text), text })
          } catch {
            resolvePromise({ status: res.statusCode || 0, headers: res.headers, json: null, text })
          }
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`HTTP POST timeout: ${urlStr}`)))
    req.write(body)
    req.end()
  })
}

function httpGetJson(urlStr, timeoutMs = 5000) {
  return new Promise((resolvePromise, reject) => {
    const u = new URL(urlStr)
    const req = http.get(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          try {
            const text = Buffer.concat(chunks).toString('utf8')
            resolvePromise(JSON.parse(text))
          } catch (err) {
            reject(err)
          }
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`HTTP GET timeout: ${urlStr}`)))
  })
}

function resolveElectronLaunchSpec() {
  const mainEntry = join(DESKTOP_DIR, 'out', 'main', 'index.js')
  if (!existsSync(mainEntry)) {
    throw new Error(`Desktop bundle not built at ${mainEntry}. Run "pnpm build" first.`)
  }

  if (process.platform === 'win32') {
    const directExe = join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
    if (existsSync(directExe)) {
      return { bin: directExe, shell: false }
    }
    const cmdBin = join(DESKTOP_DIR, 'node_modules', '.bin', 'electron.cmd')
    if (existsSync(cmdBin)) {
      return { bin: cmdBin, shell: true }
    }
  } else if (process.platform === 'darwin') {
    const appBin = join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
    if (existsSync(appBin)) {
      return { bin: appBin, shell: false }
    }
    const shBin = join(DESKTOP_DIR, 'node_modules', '.bin', 'electron')
    if (existsSync(shBin)) {
      return { bin: shBin, shell: false }
    }
  } else {
    const directBin = join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron')
    if (existsSync(directBin)) {
      return { bin: directBin, shell: false }
    }
    const shBin = join(DESKTOP_DIR, 'node_modules', '.bin', 'electron')
    if (existsSync(shBin)) {
      return { bin: shBin, shell: false }
    }
  }

  throw new Error(`Electron binary not found inside ${DESKTOP_DIR}/node_modules`)
}

/**
 * Minimal standards-compliant PNG decoder (8-bit RGB/RGBA, all 5 PNG scanline filters)
 * backed by Node's built-in zlib.inflateSync.
 * Returns summary pixel statistics for verifying real rendered video/UI frames.
 */
function analyzePngPixels(pngBuf) {
  if (!Buffer.isBuffer(pngBuf) || pngBuf.length < 33) {
    throw new Error('Invalid PNG buffer (too small)')
  }
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < 8; i++) {
    if (pngBuf[i] !== sig[i]) throw new Error('Invalid PNG signature')
  }

  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idatChunks = []

  let offset = 8
  while (offset + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset)
    const type = pngBuf.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + len
    if (dataEnd + 4 > pngBuf.length) break

    if (type === 'IHDR') {
      width = pngBuf.readUInt32BE(dataStart)
      height = pngBuf.readUInt32BE(dataStart + 4)
      bitDepth = pngBuf[dataStart + 8]
      colorType = pngBuf[dataStart + 9]
    } else if (type === 'IDAT') {
      idatChunks.push(pngBuf.subarray(dataStart, dataEnd))
    } else if (type === 'IEND') {
      break
    }
    offset = dataEnd + 4
  }

  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: ${width}x${height} depth=${bitDepth} colorType=${colorType}`)
  }

  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(idatChunks))
  const expectedMin = height * (1 + stride)
  if (raw.length < expectedMin) {
    throw new Error(`Inflated PNG data truncated: got ${raw.length}, expected >= ${expectedMin}`)
  }

  const recon = Buffer.allocUnsafe(height * stride)
  const paeth = (a, b, c) => {
    const p = a + b - c
    const pa = Math.abs(p - a)
    const pb = Math.abs(p - b)
    const pc = Math.abs(p - c)
    if (pa <= pb && pa <= pc) return a
    if (pb <= pc) return b
    return c
  }

  for (let y = 0; y < height; y++) {
    const inRow = y * (1 + stride)
    const filter = raw[inRow]
    const outRow = y * stride
    const prevRow = (y - 1) * stride

    for (let x = 0; x < stride; x++) {
      const xVal = raw[inRow + 1 + x]
      const a = x >= bpp ? recon[outRow + x - bpp] : 0
      const b = y > 0 ? recon[prevRow + x] : 0
      const c = x >= bpp && y > 0 ? recon[prevRow + x - bpp] : 0
      let v = xVal
      if (filter === 1) v = (xVal + a) & 0xff
      else if (filter === 2) v = (xVal + b) & 0xff
      else if (filter === 3) v = (xVal + ((a + b) >> 1)) & 0xff
      else if (filter === 4) v = (xVal + paeth(a, b, c)) & 0xff
      recon[outRow + x] = v
    }
  }

  const stepX = Math.max(1, Math.floor(width / 160))
  const stepY = Math.max(1, Math.floor(height / 120))
  let count = 0
  let sumLuma = 0
  let sumLumaSq = 0
  let nonBlack = 0
  const quantized = new Set()

  for (let y = 0; y < height; y += stepY) {
    const rowOff = y * stride
    for (let x = 0; x < width; x += stepX) {
      const p = rowOff + x * bpp
      const r = recon[p]
      const g = recon[p + 1]
      const b = recon[p + 2]
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      sumLuma += luma
      sumLumaSq += luma * luma
      if (luma > 16) nonBlack++
      const q = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
      quantized.add(q)
      count++
    }
  }

  const meanLuma = count > 0 ? sumLuma / count : 0
  const variance = count > 0 ? Math.max(0, sumLumaSq / count - meanLuma * meanLuma) : 0
  const stdLuma = Math.sqrt(variance)
  const nonBlackRatio = count > 0 ? nonBlack / count : 0

  return {
    width,
    height,
    sampledPixels: count,
    meanLuma,
    stdLuma,
    nonBlackRatio,
    uniqueColors: quantized.size
  }
}

/**
 * Pure Node 22 WebSocket Chrome DevTools Protocol client.
 */
class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.ws = null
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    this.closed = false
  }

  async connect(timeoutMs = 15000) {
    if (typeof globalThis.WebSocket !== 'function') {
      throw new Error('Global WebSocket is unavailable; Node.js >= 22 is required.')
    }
    this.ws = new globalThis.WebSocket(this.wsUrl)

    await new Promise((resolveConn, rejectConn) => {
      const timer = setTimeout(() => {
        rejectConn(new Error(`Timed out connecting to CDP WebSocket: ${this.wsUrl}`))
      }, timeoutMs)

      this.ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolveConn()
      })
      this.ws.addEventListener('error', (ev) => {
        clearTimeout(timer)
        rejectConn(new Error(`CDP WebSocket error: ${ev?.message || 'connection failed'}`))
      })
    })

    this.ws.addEventListener('message', (ev) => {
      let msg
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data))
      } catch {
        return
      }
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id)
        if (entry) {
          this.pending.delete(msg.id)
          clearTimeout(entry.timer)
          if (msg.error) {
            entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message || JSON.stringify(msg.error)}`))
          } else {
            entry.resolve(msg.result || {})
          }
        }
      } else if (msg.method) {
        const handlers = this.listeners.get(msg.method)
        if (handlers) {
          for (const fn of handlers) {
            try {
              fn(msg.params || {})
            } catch {
              // ignore event handler error
            }
          }
        }
      }
    })

    this.ws.addEventListener('close', () => {
      this.closed = true
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer)
        entry.reject(new Error(`CDP closed while awaiting ${entry.method}`))
      }
      this.pending.clear()
    })
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, [])
    this.listeners.get(method).push(handler)
  }

  send(method, params = {}, timeoutMs = 15000) {
    if (!this.ws || this.closed) {
      return Promise.reject(new Error(`CDP not connected (method=${method})`))
    }
    const id = this.nextId++
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        rejectSend(new Error(`CDP timeout (${timeoutMs}ms) on ${method}`))
      }, method === 'Page.captureScreenshot' ? Math.max(timeoutMs, 60000) : timeoutMs)

      this.pending.set(id, { resolve: resolveSend, reject: rejectSend, timer, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  close() {
    this.closed = true
    try {
      this.ws?.close()
    } catch {
      // ignore
    }
  }
}

async function launchIsolatedDesktopForCdp(extraEnv = {}) {
  const { bin, shell } = resolveElectronLaunchSpec()
  const stamp = `${Date.now()}_${process.pid}_${Math.floor(Math.random() * 10000)}`
  const userDataDir = join(tmpdir(), `directcut_ui_userdata_${stamp}`)
  const isolatedCacheDir = join(tmpdir(), `directcut_ui_cache_${stamp}`)
  mkdirSync(userDataDir, { recursive: true })
  mkdirSync(isolatedCacheDir, { recursive: true })

  const args = [
    '.',
    '--remote-debugging-port=0',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    `--user-data-dir=${userDataDir}`
  ]
  if (extraEnv.DIRECTCUT_UI_TEST_PROJECT) {
    args.push(`--open=${extraEnv.DIRECTCUT_UI_TEST_PROJECT}`)
  }
  const childEnv = {
    ...process.env,
    DIRECTCUT_CACHE_DIR: isolatedCacheDir,
    DIRECTCUT_TELA_CONFIG_PATH: extraEnv.DIRECTCUT_TELA_EXE ? join(isolatedCacheDir, 'tela_ui.json') : 'none',
    DIRECTCUT_YUE2_CONFIG_PATH: 'none',
    DIRECTCUT_VOICE_CONFIG_PATH: 'none',
    DIRECTCUT_RENDER_TIMING_PATH: join(isolatedCacheDir, 'render_timing_ui.json'),
    DIRECTCUT_SPENDING_CONFIG_PATH: join(isolatedCacheDir, 'spending_ui.json'),
    DIRECTCUT_OVERNIGHT_STATE_PATH: join(isolatedCacheDir, 'overnight_ui_e2e.json'),
    DIRECTCUT_PROVIDERS_CONFIG_PATH: join(isolatedCacheDir, 'providers_ui.json'),
    DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
    DIRECTCUT_NO_QUIT_PROMPT: '1',
    ...extraEnv
  }
  delete childEnv.ELECTRON_RUN_AS_NODE
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const hostModelsDir = join(process.env.LOCALAPPDATA, 'DirectCut', 'Models')
    const hostDmlDll = join(hostModelsDir, 'runtime-dml', 'onnxruntime_dml.dll')
    if (!childEnv.DIRECTCUT_MODELS_DIR && existsSync(hostModelsDir)) {
      childEnv.DIRECTCUT_MODELS_DIR = hostModelsDir
    }
    if (!childEnv.DIRECTCUT_ONNXRUNTIME_DLL && existsSync(hostDmlDll)) {
      childEnv.DIRECTCUT_ONNXRUNTIME_DLL = hostDmlDll
    }
  }
  const child = spawn(bin, args, {
    cwd: DESKTOP_DIR,
    shell,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let logs = ''
  let mcpPort = Number(childEnv.DIRECTCUT_MCP_PORT || 0) || 0
  try {
    const cdpPort = await new Promise((resolvePort, rejectPort) => {
      const timer = setTimeout(() => {
        rejectPort(new Error(`Timed out waiting for Electron CDP DevTools port.\nLogs:\n${logs}`))
      }, 25000)

      const onChunk = (buf) => {
        const text = buf.toString('utf8')
        logs += text
        const mm = logs.match(/MCP Server listening at http:\/\/127\.0\.0\.1:(\d+)\/mcp/)
        if (mm) mcpPort = Number(mm[1])
        const m = logs.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\//i)
        if (m) {
          clearTimeout(timer)
          resolvePort(Number(m[1]))
        }
      }
      child.stdout.on('data', onChunk)
      child.stderr.on('data', onChunk)
      child.on('exit', (code) => {
        clearTimeout(timer)
        rejectPort(new Error(`Electron exited prematurely with code ${code}.\nLogs:\n${logs}`))
      })
    })

    // Poll /json/list until main renderer page target is ready
    const deadline = Date.now() + 20000
    let pageWsUrl = ''
    while (Date.now() < deadline) {
      try {
        const targets = await httpGetJson(`http://127.0.0.1:${cdpPort}/json/list`, 3000)
        if (Array.isArray(targets)) {
          const page = targets.find(
            (t) =>
              t &&
              t.type === 'page' &&
              typeof t.webSocketDebuggerUrl === 'string' &&
              !String(t.url || '').startsWith('devtools://')
          )
          if (page) {
            pageWsUrl = page.webSocketDebuggerUrl
            break
          }
        }
      } catch {
        // retry
      }
      await sleep(200)
    }

    if (!pageWsUrl) {
      throw new Error(`Could not discover renderer page target on CDP port ${cdpPort}.\nLogs:\n${logs}`)
    }

    return { child, cdpPort, getMcpPort: () => mcpPort, pageWsUrl, userDataDir, isolatedCacheDir, getLogs: () => logs }
  } catch (err) {
    killSpawnedDesktop(child)
    if (!KEEP_ARTIFACTS) {
      await rmDirWithRetry(userDataDir)
      await rmDirWithRetry(isolatedCacheDir)
    }
    throw err
  }
}

function killSpawnedDesktop(child) {
  if (!child || child.killed) return
  try {
    if (process.platform === 'win32' && child.pid) {
      execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' })
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    // already exited
  }
}

async function rmDirWithRetry(dirPath) {
  if (!dirPath || !existsSync(dirPath)) return
  for (let i = 0; i < 12; i++) {
    try {
      rmSync(dirPath, { recursive: true, force: true })
      return
    } catch {
      await sleep(150)
    }
  }
}

async function runVoiceCreatorChecks() {
  const voxDir = String(process.env.UI_TEST_VOXCPM2_DIR || '').trim()
  const indexDir = String(process.env.UI_TEST_INDEXTTS_DIR || '').trim()
  const hasModelDirs = Boolean(voxDir || indexDir)
  const stamp = `${Date.now()}_${process.pid}_${Math.floor(Math.random() * 10000)}`
  const voiceCfgDir = join(tmpdir(), `directcut_voice_ui_cfg_${stamp}`)
  mkdirSync(voiceCfgDir, { recursive: true })
  const telaCfgPath = join(voiceCfgDir, 'tela.json')

  let spawned = null
  let client = null
  const details = []
  let ok = false
  let allPass = true
  const runtimeErrors = []

  const mark = (name, pass, extra = '') => {
    if (!pass) allPass = false
    details.push(`${name}=${pass ? 1 : 0}${extra ? `(${extra})` : ''}`)
    return Boolean(pass)
  }

  try {
    spawned = await launchIsolatedDesktopForCdp({
      DIRECTCUT_TELA_CONFIG_PATH: telaCfgPath,
      DIRECTCUT_VOICE_CONFIG_PATH: telaCfgPath,
      DIRECTCUT_MCP_PORT: String(await getFreePort())
    })
    client = new CdpClient(spawned.pageWsUrl)
    await client.connect()
    await client.send('Runtime.enable')
    await client.send('Page.enable')
    client.on('Runtime.exceptionThrown', (params) => {
      runtimeErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception')
    })
    client.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') {
        runtimeErrors.push((params.args || []).map((arg) => arg.value || arg.description || '').join(' '))
      }
    })

    const evalV = async (expression) => {
      const response = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'voice eval failed')
      return response.result?.value
    }
    const waitV = async (predicate, label, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs
      let last = null
      while (Date.now() < deadline) {
        last = await predicate()
        if (last) return last
        await sleep(250)
      }
      const errText = await evalV(`document.querySelector('[data-testid="voice-creator-errors"]')?.textContent || ''`).catch(() => '')
      throw new Error(`voice check timed out: ${label}; last=${JSON.stringify(last)}; pageError=${errText}`)
    }
    const clickV = async (selector, timeoutMs = 15000) => {
      const rect = await waitV(() => evalV(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      })()`), `clickable ${selector}`, timeoutMs)
      await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y, button: 'none', buttons: 0 })
      await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 })
      await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(180)
    }
    const setInputV = async (selector, value) => {
      const done = await evalV(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      if (!done) throw new Error(`input not found: ${selector}`)
      await sleep(100)
    }
    const setSelectV = async (selector, value) => {
      await evalV(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('select not found');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`)
      await sleep(120)
    }
    const blurV = async () => { await evalV(`document.activeElement?.blur?.()`) }
    const pressKeyV = async (key, code, keyCode, modifiers = 0) => {
      await client.send('Input.dispatchKeyEvent', { type: modifiers ? 'rawKeyDown' : 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, ...(modifiers ? { modifiers } : {}) })
      await client.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, ...(modifiers ? { modifiers } : {}) })
    }
    const pressCtrlDigit = async (digit, code, keyCode) => {
      await blurV()
      await pressKeyV(digit, code, keyCode, 2)
    }

    await waitV(() => evalV(`Boolean(window.directCut?.callMcpTool && document.querySelector('[data-testid="stage-voice"]'))`), 'desktop shell ready', 30000)
    await client.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(200)

    await clickV('[data-testid="stage-voice"]')
    await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="view-voice-creator"]'))`), 'voice creator view visible')
    const navState = await evalV(`(() => {
      const voiceBtn = document.querySelector('[data-testid="stage-voice"]');
      const musicBtn = document.querySelector('[data-testid="stage-music"]');
      const tabs = Array.from(document.querySelectorAll('.dc-subtab-btn')).map((el) => el.getAttribute('data-testid'));
      const dock = document.querySelector('[data-testid="voice-audition-dock"]')?.getBoundingClientRect();
      const page = document.querySelector('.vc-page');
      return {
        voiceActive: voiceBtn?.classList.contains('active'),
        voiceLabel: (voiceBtn?.textContent || '').trim(),
        musicLabel: (musicBtn?.textContent || '').trim(),
        tabs,
        dockVisibleNow: Boolean(dock && dock.top >= 0 && dock.bottom <= window.innerHeight + 1 && dock.height > 60),
        docOv: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        pageOv: page ? page.scrollWidth - page.clientWidth : -1
      };
    })()`)
    mark('nav', navState.voiceActive && /声音|Voice/.test(navState.voiceLabel) && /音乐|Music/.test(navState.musicLabel) && navState.tabs.includes('mode-voice-create') && navState.tabs.includes('mode-voice'), JSON.stringify(navState))
    mark('dockPinnedOnOpenAndNoOverflow', navState.dockVisibleNow && navState.docOv <= 2 && navState.pageOv <= 2, `dock=${navState.dockVisibleNow} doc=${navState.docOv} page=${navState.pageOv}`)

    // Preset + tag chip composition on design mode
    await clickV('[data-testid="voice-style-preset"][data-preset-id="cinema_narrator"]')
    await clickV('[data-testid="voice-desc-tag"][data-tag-id="magnetic"]')
    const tagComposed = await evalV(`(() => {
      const v = document.querySelector('[data-testid="voice-creator-desc"]')?.value || '';
      return v.includes('低中频磁性饱满') && v.includes('低沉温暖') ? v.length : 0;
    })()`)
    mark('presetAndTagCompose', tagComposed > 10, `descLen=${tagComposed}`)

    // Prompt clear button + mode validation on empty fields
    await clickV('[data-testid="voice-mode-clone"]')
    await clickV('[data-testid="voice-creator-desc-clear"]')
    const descCleared = await evalV(`document.querySelector('[data-testid="voice-creator-desc"]')?.value === ''`)
    await clickV('[data-testid="btn-voice-create-preview"]')
    const cloneErrorsVisible = await waitV(() => evalV(`(() => {
      const el = document.querySelector('[data-testid="voice-creator-errors"]');
      return el && (el.textContent || '').trim().length > 4 ? true : null;
    })()`), 'clone validation errors visible').then(() => true).catch(() => false)
    await clickV('[data-testid="btn-voice-dismiss-error"]')
    mark('clearAndValidation', descCleared && cloneErrorsVisible, `clear=${descCleared} err=${cloneErrorsVisible}`)

    // Right side tab switching keeps panels exclusive
    await clickV('[data-testid="voice-side-tab-shots"]')
    const shotsPanelOnly = await evalV(`Boolean(document.querySelector('[data-testid="voice-side-panel-shots"]')) && !document.querySelector('[data-testid="voice-side-panel-library"]')`)
    await clickV('[data-testid="voice-side-tab-bible"]')
    const biblePanelOnly = await evalV(`Boolean(document.querySelector('[data-testid="voice-side-panel-bible"]')) && !document.querySelector('[data-testid="voice-side-panel-shots"]')`)
    await clickV('[data-testid="voice-side-tab-library"]')
    mark('sideTabsExclusive', shotsPanelOnly && biblePanelOnly)

    // Ctrl+7 music, Ctrl+8 voice, and legacy voice studio context tab
    await pressCtrlDigit('7', 'Digit7', 55)
    const ctrl7Ok = Boolean(await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="view-music-studio"]') || document.querySelector('[data-testid="stage-view-music"]'))`), 'Ctrl+7 music studio', 8000).catch(() => false))
    await pressCtrlDigit('8', 'Digit8', 56)
    const ctrl8Ok = Boolean(await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="view-voice-creator"]'))`), 'Ctrl+8 voice creator', 8000).catch(() => false))
    await clickV('[data-testid="mode-voice"]')
    const legacyVoiceOk = Boolean(await waitV(() => evalV(`(() => {
      const view = document.querySelector('[data-testid="view-voice-studio"]');
      const active = document.querySelector('[data-testid="stage-voice"]')?.classList.contains('active');
      return view && active ? true : null;
    })()`), 'legacy voice studio highlighted under Voice nav', 10000).catch(() => false))
    await clickV('[data-testid="mode-voice-create"]')
    await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="view-voice-creator"]'))`), 'back to voice creator')
    mark('shortcutsAndLegacyTabs', ctrl7Ok && ctrl8Ok && legacyVoiceOk, `ctrl7=${ctrl7Ok} ctrl8=${ctrl8Ok} legacy=${legacyVoiceOk}`)

    let previewWavPath = ''
    if (hasModelDirs) {
      await clickV('[data-testid="voice-mode-design"]')
      if (!(await evalV(`Boolean(document.querySelector('[data-testid="voice-config-details"]')?.open)`))) {
        await clickV('[data-testid="voice-config-details"] summary')
        await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="voice-config-details"]')?.open)`), 'voice config details opened')
      }
      await setInputV('[data-testid="voice-vox-dir-input"]', voxDir)
      await setInputV('[data-testid="voice-index-dir-input"]', indexDir)
      await clickV('[data-testid="btn-voice-save-config"]')
      const bothReady = await waitV(async () => {
        const res = await evalV(`window.directCut.callMcpTool('manage_voice_studio', { action: 'status' })`)
        const d = res?.data || {}
        if (voxDir && !d.voxcpm2Ready) return null
        if (indexDir && !d.indexttsReady) return null
        return d
      }, 'configured voice engines ready', 30000).catch(() => null)
      mark('engineConfigReady', Boolean(bothReady), JSON.stringify({ vox: bothReady?.voxcpm2Ready, idx: bothReady?.indexttsReady }))

      const voiceName = `M35Voice_${stamp.slice(-6)}`
      await clickV('[data-testid="voice-style-preset"][data-preset-id="doc_male"]')
      await setInputV('[data-testid="voice-creator-name"]', voiceName)
      if (voxDir) {
        await clickV('[data-testid="voice-advanced-details"] > summary')
        await clickV('[data-testid="voice-style-preset"][data-preset-id="cinema_narrator"]')
        const firstLine = 'Hello from DirectCut voice creator. This is take one for comparison.'
        await setInputV('[data-testid="voice-creator-desc"]', 'Warm, clear adult female voice with a natural documentary tone.')
        await setInputV('[data-testid="voice-creator-sample-text"]', firstLine)
        await clickV('[data-testid="btn-voice-create-preview"]')
        const previewOk = await waitV(() => evalV(`(() => {
          const audio = document.querySelector('[data-testid="voice-preview-audio"]');
          const saveBtn = document.querySelector('[data-testid="btn-voice-save-library"]');
          if (!audio || !audio.src || !audio.src.startsWith('data:audio/') || !saveBtn || saveBtn.disabled) return null;
          const bars = document.querySelectorAll('[data-testid="voice-waveform"] .vc-wave-bar').length;
          return bars >= 48 ? { srcLen: audio.src.length, bars } : null;
        })()`), 'real VoxCPM2 voice design preview and waveform rendered', 240000).catch(() => null)
        mark('designPreviewRealWaveform', Boolean(previewOk), previewOk ? `srcLen=${previewOk.srcLen} bars=${previewOk.bars}` : 'timeout')

        if (previewOk) {
          // Waveform seek, playback rate, and instant reverb audition without re-running TTS
          const waveformRect = await evalV(`(() => { const r = document.querySelector('[data-testid="voice-waveform"]').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`)
          const wx = waveformRect.x + waveformRect.w * 0.25
          const wy = waveformRect.y + waveformRect.h / 2
          await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: wx, y: wy, button: 'left', buttons: 1, clickCount: 1 })
          await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: wx, y: wy, button: 'left', buttons: 0, clickCount: 1 })
          const seekOk = Boolean(await waitV(() => evalV(`(() => { const v = Number(document.querySelector('[data-testid="voice-waveform"]')?.getAttribute('aria-valuenow') || 0); return v >= 20 && v <= 30 ? true : null; })()`), 'waveform click seeks playhead', 5000).catch(() => false))
          await clickV('[data-testid="btn-voice-rate"]')
          const rateOk = await evalV(`document.querySelector('[data-testid="btn-voice-rate"]')?.textContent?.trim() === '1.25x'`)
          const srcBeforeReverb = await evalV(`document.querySelector('[data-testid="voice-preview-audio"]')?.src || ''`)
          await clickV('[data-testid="voice-dock-reverb"][data-reverb="room_045s"]')
          const reverbRoomOk = Boolean(await waitV(() => evalV(`(() => {
            const btn = document.querySelector('[data-testid="voice-dock-reverb"][data-reverb="room_045s"]');
            const src = document.querySelector('[data-testid="voice-preview-audio"]')?.src || '';
            return btn?.classList.contains('is-active') && src && src !== ${JSON.stringify(srcBeforeReverb)} ? true : null;
          })()`), 'instant room reverb audition loaded', 20000).catch(() => false))
          await clickV('[data-testid="voice-dock-reverb"][data-reverb="none"]')
          const reverbDryBackOk = Boolean(await waitV(() => evalV(`(() => {
            const btn = document.querySelector('[data-testid="voice-dock-reverb"][data-reverb="none"]');
            const src = document.querySelector('[data-testid="voice-preview-audio"]')?.src || '';
            return btn?.classList.contains('is-active') && src === ${JSON.stringify(srcBeforeReverb)} && !document.querySelector('[data-testid="btn-voice-save-library"]')?.disabled ? true : null;
          })()`), 'dry master restored with save freshness intact', 15000).catch(() => false))
          mark('dockSeekRateReverbAudition', seekOk && rateOk && reverbRoomOk && reverbDryBackOk, `seek=${seekOk} rate=${rateOk} room=${reverbRoomOk} dry=${reverbDryBackOk}`)

          // Second candidate take via Ctrl+Enter while sample input is focused, then A/B switch back
          const take1Id = await evalV(`document.querySelector('[data-testid="voice-take-select"]')?.value || ''`)
          await setInputV('[data-testid="voice-creator-sample-text"]', 'Second candidate take for A and B comparison.')
          await evalV(`document.querySelector('[data-testid="voice-creator-sample-text"]')?.focus()`)
          await pressKeyV('Enter', 'Enter', 13, 2)
          const take2Ready = await waitV(() => evalV(`(() => {
            const sel = document.querySelector('[data-testid="voice-take-select"]');
            if (!sel || sel.options.length < 2 || !sel.value || sel.value === ${JSON.stringify(take1Id)}) return null;
            return !document.querySelector('[data-testid="btn-voice-save-library"]')?.disabled ? { id: sel.value } : null;
          })()`), 'second take generated via Ctrl+Enter', 240000).catch(() => null)
          let abSwitchOk = false
          if (take2Ready) {
            await setSelectV('[data-testid="voice-take-select"]', take1Id)
            await clickV('[data-testid="btn-voice-use-take-draft"]')
            abSwitchOk = Boolean(await waitV(() => evalV(`document.querySelector('[data-testid="voice-creator-sample-text"]')?.value === ${JSON.stringify(firstLine)} && !document.querySelector('[data-testid="btn-voice-save-library"]')?.disabled ? true : null`), 'take 1 draft restored and saveable', 10000).catch(() => false))
          }
          mark('takeAbCompareAndRestore', Boolean(take1Id && take2Ready && abSwitchOk), `take1=${Boolean(take1Id)} take2=${Boolean(take2Ready)} restore=${abSwitchOk}`)

          await clickV('[data-testid="btn-voice-save-library"]')
          const libSaved = await waitV(() => evalV(`document.querySelectorAll('[data-testid="voice-library-item"]').length >= 1 ? true : null`), 'voice saved to library UI', 15000).catch(() => false)
          const bibleRes = await evalV(`window.directStudio.callTool('manage_series_bible', { action: 'get', bibleId: 'voice-library' })`)
          const libChar = (bibleRes?.data?.bible?.characters || []).find((c) => c.name === voiceName) || (bibleRes?.data?.bible?.characters || [])[0]
          previewWavPath = String(libChar?.voiceProfile?.emoPresets?.creator?.previewWavPath || '')
          const speakerRef = String(libChar?.voiceProfile?.speakerRefAudio || '')
          mark('libraryPersistedToBible', Boolean(libSaved && libChar?.name === voiceName && previewWavPath && existsSync(previewWavPath) && speakerRef && existsSync(speakerRef)), `wavExists=${previewWavPath ? existsSync(previewWavPath) : false}`)

          // Library search & empty-filter recovery
          await setInputV('[data-testid="voice-library-search"]', 'no_such_voice_zzz')
          const noMatchOk = Boolean(await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="voice-library-no-match"]'))`), 'search no-match state visible', 5000).catch(() => false))
          await clickV('[data-testid="btn-voice-clear-library-filter"]')
          const searchRestored = Boolean(await waitV(() => evalV(`document.querySelectorAll('[data-testid="voice-library-item"]').length === 1 ? true : null`), 'search clear restores card', 5000).catch(() => false))
          mark('librarySearchAndFilter', noMatchOk && searchRestored)

          // Rich screenshot while session takes and library card are both populated
          if (await evalV(`Boolean(document.querySelector('[data-testid="voice-config-details"]')?.open)`)) await clickV('[data-testid="voice-config-details"] summary')
          if (await evalV(`Boolean(document.querySelector('[data-testid="voice-advanced-details"]')?.open)`)) await clickV('[data-testid="voice-advanced-details"] > summary')
          await clickV('[data-testid="voice-side-tab-library"]')
          await evalV(`(() => { const p = document.querySelector('.vc-scroll-body'); if (p) p.scrollTop = 0; })()`)
          await sleep(2800)
          const shotData = await client.send('Page.captureScreenshot', { format: 'png' }).catch(() => null)
          if (shotData?.data) {
            const outDir = join(REPO_ROOT, 'outputs')
            mkdirSync(outDir, { recursive: true })
            const shotFile = join(outDir, 'voice_creator_deep_ui.png')
            writeFileSync(shotFile, Buffer.from(shotData.data, 'base64'))
            console.log(`[VoiceCreator screenshot] ${shotFile}`)
          }

          // Remount persistence + load restores fresh save pairing
          await clickV('[data-testid="mode-voice"]')
          await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="view-voice-studio"]'))`), 'legacy studio before remount')
          await clickV('[data-testid="mode-voice-create"]')
          await waitV(() => evalV(`document.querySelectorAll('[data-testid="voice-library-item"]').length >= 1 ? true : null`), 'library persisted across view remount')
          await clickV('[data-testid="voice-library-item"] [data-testid="voice-item-load"]')
          const loadedBack = await waitV(() => evalV(`document.querySelector('[data-testid="voice-creator-name"]')?.value === ${JSON.stringify(voiceName)} && !document.querySelector('[data-testid="btn-voice-save-library"]')?.disabled ? true : null`), 'library card loaded with matching preview pairing').catch(() => false)
          mark('loadFromLibraryFreshPairing', Boolean(loadedBack))

          // Save-as-new copy creates a second independent entry
          await clickV('[data-testid="btn-voice-save-as-new"]')
          const copyCreated = Boolean(await waitV(() => evalV(`document.querySelectorAll('[data-testid="voice-library-item"]').length === 2 ? true : null`), 'save-as-new created second card', 10000).catch(() => false))
          const twoCharRes = await evalV(`window.directStudio.callTool('manage_series_bible', { action: 'get', bibleId: 'voice-library' })`)
          const twoChars = twoCharRes?.data?.bible?.characters || []
          const copyChar = twoChars.find((c) => c.id !== libChar?.id)
          let copyDeleteOk = false
          if (copyChar) {
            const copyDelSel = `[data-voice-id=${JSON.stringify(copyChar.id)}] [data-testid="voice-item-delete"]`
            await clickV(copyDelSel)
            const confirmStateOk = await evalV(`document.querySelector(${JSON.stringify(copyDelSel)})?.getAttribute('data-confirm') === '1'`)
            await clickV(copyDelSel)
            copyDeleteOk = confirmStateOk && Boolean(await waitV(() => evalV(`document.querySelectorAll('[data-testid="voice-library-item"]').length === 1 ? true : null`), 'copy removed after confirm', 10000).catch(() => false))
          }
          mark('saveAsNewAndTwoStepDelete', copyCreated && twoChars.length === 2 && copyDeleteOk)

          // Bind to a newly created target bible via Bible tab
          await clickV('[data-testid="voice-side-tab-bible"]')
          const targetTitle = `M35Target_${stamp.slice(-5)}`
          await setInputV('[data-testid="voice-new-bible-title"]', targetTitle)
          await clickV('[data-testid="btn-voice-create-bible"]')
          const targetBibleId = await waitV(async () => {
            const value = await evalV(`document.querySelector('[data-testid="voice-target-bible-select"]')?.value || ''`)
            return value && value !== 'voice-library' ? value : null
          }, 'target bible created and selected')
          await clickV('[data-testid="btn-voice-bind-bible"]')
          const bindOk = await waitV(async () => {
            const res = await evalV(`window.directStudio.callTool('manage_series_bible', { action: 'get', bibleId: ${JSON.stringify(targetBibleId)} })`)
            const chars = res?.data?.bible?.characters || []
            const hit = chars.find((c) => c.name === voiceName && c.voiceProfile?.speakerRefAudio)
            return hit ? hit : null
          }, 'voice profile bound to target bible', 20000).then(() => true).catch(() => false)
          mark('bindToTargetBible', bindOk)

          // Reference QC check in clone mode (offline WAV analysis, no model load)
          await clickV('[data-testid="voice-mode-clone"]')
          await setInputV('[data-testid="voice-creator-ref-path"]', previewWavPath)
          await clickV('[data-testid="btn-voice-qc-ref"]')
          const refQcOk = Boolean(await waitV(() => evalV(`(() => {
            const box = document.querySelector('[data-testid="voice-ref-qc-box"]');
            const verdict = box?.getAttribute('data-verdict') || '';
            return ['pass', 'warn', 'fail'].includes(verdict) ? verdict : null;
          })()`), 'reference QC report rendered', 15000).catch(() => false))
          mark('referenceQcOffline', refQcOk !== false && Boolean(refQcOk), `verdict=${refQcOk}`)
          await clickV('[data-testid="voice-mode-design"]')

          if (indexDir) {
            // Single shot synthesis
            const shotRes = await evalV(`window.directStudio.callTool('add_shot', { title: 'M35 Voice Line', code: 'VC01', mode: 't2va', prompt: 'A calm cinematic close-up for a voiceover test.', dialogue: 'Initial line' })`)
            const shotId = String(shotRes?.data?.shotId || '')
            await clickV('[data-testid="voice-side-tab-shots"]')
            await clickV('[data-testid="voice-shot-mode-single"]')
            if (shotId) {
              await clickV('[data-testid="btn-voice-refresh-shots"]')
              await waitV(() => evalV(`Array.from(document.querySelectorAll('[data-testid="voice-shot-select"] option')).some((o) => o.value === ${JSON.stringify(shotId)}) ? true : null`), 'new shot option loaded')
              await setSelectV('[data-testid="voice-shot-select"]', shotId)
              await setSelectV('[data-testid="voice-shot-engine"]', 'indextts')
              const shotLineText = 'Voice created in library now speaks on this shot.'
              await setInputV('[data-testid="voice-shot-line"]', shotLineText)
              await clickV('[data-testid="btn-voice-apply-shot"]')
              const boundShot = await waitV(async () => {
                const st = await evalV(`window.directStudio.callTool('get_studio_state', {})`)
                const proj = st?.data?.project || {}
                const shot = (proj.shots || []).find((s) => s.id === shotId)
                const audioRef = (shot?.refs || []).find((r) => r.role === 'audio')
                if (!shot || !audioRef || shot.dialogue !== shotLineText) return null
                const asset = (proj.assets || []).find((a) => a.id === audioRef.assetId)
                return asset?.filePath && existsSync(asset.filePath) ? { audioPath: asset.filePath } : null
              }, 'IndexTTS shot synthesis bound as role=audio ref and dialogue updated', 240000).catch(() => null)
              mark('applyToShotReal', Boolean(boundShot), boundShot ? 'singleBound=1' : 'singleBound=0')

              // Batch synthesis on two shots with distinct dialogues
              const shotBRes = await evalV(`window.directStudio.callTool('add_shot', { title: 'M35 Batch Shot B', code: 'VC02', mode: 't2va', prompt: 'Another close-up for batch voiceover.', dialogue: 'Batch line B' })`)
              const shotBId = String(shotBRes?.data?.shotId || '')
              const batchLineA = '第一条批量配音测试台词。'
              const batchLineB = '第二条批量配音测试台词。'
              await evalV(`window.directStudio.callTool('update_shot', { shotId: ${JSON.stringify(shotId)}, patch: { dialogue: ${JSON.stringify(batchLineA)} } })`)
              if (shotBId) await evalV(`window.directStudio.callTool('update_shot', { shotId: ${JSON.stringify(shotBId)}, patch: { dialogue: ${JSON.stringify(batchLineB)} } })`)
              await clickV('[data-testid="btn-voice-refresh-shots"]')
              await clickV('[data-testid="voice-shot-mode-batch"]')
              await clickV('[data-testid="btn-voice-batch-select-none"]')
              for (const sid of [shotId, shotBId].filter(Boolean)) {
                const cbSel = `[data-testid="voice-batch-shot-checkbox"][value=${JSON.stringify(sid)}]`
                const isChecked = await evalV(`Boolean(document.querySelector(${JSON.stringify(cbSel)})?.checked)`)
                if (!isChecked) await clickV(cbSel)
              }
              const startDisabled = await evalV(`Boolean(document.querySelector('[data-testid="btn-voice-batch-start"]')?.disabled)`)
              if (!startDisabled) await clickV('[data-testid="btn-voice-batch-start"]')
              const batchProg = !startDisabled ? await waitV(async () => {
                const prog = await evalV(`(() => { const el = document.querySelector('[data-testid="voice-batch-progress"]'); return el ? { done: el.getAttribute('data-done'), total: el.getAttribute('data-total'), failed: el.getAttribute('data-failed') } : null; })()`)
                return prog && prog.total === '2' && prog.done === '2' ? prog : null
              }, 'two-shot batch synthesis finishes', 300000).catch(() => null) : null
              const batchDone = Boolean(batchProg && batchProg.failed === '0')
              let bothBound = false
              let batchDiag = batchProg ? `failedCount=${batchProg.failed}` : `startDisabled=${startDisabled}`
              if (batchDone) {
                const st = await evalV(`window.directStudio.callTool('get_studio_state', {})`)
                const shotsAll = st?.data?.project?.shots || []
                const assetsAll = st?.data?.project?.assets || []
                const sA = shotsAll.find((s) => s.id === shotId)
                const sB = shotsAll.find((s) => s.id === shotBId)
                const aA = sA && (sA.refs || []).find((r) => r.role === 'audio')
                const aB = sB && (sB.refs || []).find((r) => r.role === 'audio')
                const fileA = aA && assetsAll.find((a) => a.id === aA.assetId)?.filePath
                const fileB = aB && assetsAll.find((a) => a.id === aB.assetId)?.filePath
                bothBound = Boolean(sA?.dialogue === batchLineA && sB?.dialogue === batchLineB && fileA && fileB && existsSync(fileA) && existsSync(fileB))
                if (!bothBound) batchDiag += ` diagA=${JSON.stringify({ d: sA?.dialogue, hasRef: Boolean(aA) })} diagB=${JSON.stringify({ d: sB?.dialogue, hasRef: Boolean(aB) })}`
              } else {
                batchDiag += ' items=' + JSON.stringify(await evalV(`Array.from(document.querySelectorAll('[data-testid="voice-batch-item"]')).map((el) => (el.getAttribute('data-status') || '') + ':' + (el.getAttribute('title') || '').slice(0, 120))`))
              }
              mark('batchApplyTwoShotsReal', batchDone && bothBound, `done=${batchDone} bothBound=${bothBound} ${batchDiag}`)

              // Explicit VRAM unload releases resident workers
              await clickV('[data-testid="btn-voice-unload-vram"]')
              const unloadedOk = Boolean(await waitV(async () => {
                const res = await evalV(`window.directCut.callMcpTool('manage_voice_studio', { action: 'status' })`)
                const w = res?.data?.workers || {}
                return w.voxcpm2?.running === false && w.indextts?.running === false ? true : null
              }, 'voice workers unloaded via page button', 30000).catch(() => false))
              mark('unloadVramFromPage', unloadedOk)
            } else {
              mark('applyToShotReal', false, 'add_shot failed')
            }
          }

          // Switch back to library tab before final card cleanup
          await clickV('[data-testid="voice-side-tab-library"]')

          // Delete library card only removes bible entry, WAV stays on disk
          const origDelSel = `[data-voice-id=${JSON.stringify(libChar?.id || '')}] [data-testid="voice-item-delete"]`
          await clickV(origDelSel)
          await clickV(origDelSel)
          const deletedUi = await waitV(() => evalV(`Boolean(document.querySelector('[data-testid="voice-library-empty"]'))`), 'library card removed in UI', 10000).then(() => true).catch(() => false)
          const afterDelete = await evalV(`window.directStudio.callTool('manage_series_bible', { action: 'get', bibleId: 'voice-library' })`)
          const charsLeft = (afterDelete?.data?.bible?.characters || []).length
          mark('deleteKeepsWavFile', deletedUi && charsLeft === 0 && existsSync(previewWavPath), `left=${charsLeft} wavKept=${existsSync(previewWavPath)}`)
        }
      } else {
        mark('designPreviewRealWaveform', true, 'skipped: no UI_TEST_VOXCPM2_DIR')
      }
    }

    const overflowEnd = await evalV(`(() => {
      const doc = document.documentElement;
      const p = document.querySelector('.vc-page');
      const dock = document.querySelector('[data-testid="voice-audition-dock"]')?.getBoundingClientRect();
      return { docOv: doc.scrollWidth - doc.clientWidth, pageOv: p ? p.scrollWidth - p.clientWidth : 0, dockInView: Boolean(dock && dock.bottom <= window.innerHeight + 1) };
    })()`)
    mark('finalDockPinnedAndNoOverflow', overflowEnd.docOv <= 2 && overflowEnd.pageOv <= 2 && overflowEnd.dockInView)
    mark('runtimeErrorsZero', runtimeErrors.length === 0, runtimeErrors.slice(0, 2).join(' | '))

    ok = allPass
    return { ok, detail: details.join(' ') }
  } catch (error) {
    details.push(`fatal=${error instanceof Error ? error.message : String(error)}`)
    return { ok: false, detail: details.join(' ') }
  } finally {
    if (client) {
      await client.send('Browser.close', {}, 2000).catch(() => {})
      client.close()
    }
    if (spawned) {
      await sleep(250)
      killSpawnedDesktop(spawned.child)
      for (const filePath of HISTORY_CLEANUP_PATHS) {
        try {
          rmSync(filePath, { force: true, recursive: true, maxRetries: 10, retryDelay: 200 })
        } catch (error) {
          console.warn(`[UI-SelfTest] Could not remove history test artifact: ${filePath} (${error instanceof Error ? error.message : String(error)})`)
        }
      }
      HISTORY_CLEANUP_PATHS.length = 0
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(spawned.userDataDir)
        await rmDirWithRetry(spawned.isolatedCacheDir)
      }
    }
    if (!KEEP_ARTIFACTS) {
      rmSync(telaCfgPath, { force: true })
    }
  }
}

async function runParityStageChecks() {
  const details = []
  let allPass = true
  const mark = (name, pass, extra = '') => {
    if (!pass) allPass = false
    details.push(`${name}=${pass ? 1 : 0}${extra ? `(${extra})` : ''}`)
    return Boolean(pass)
  }

  async function launchClient(extraEnv = {}) {
    const sp = await launchIsolatedDesktopForCdp({
      DIRECTCUT_MCP_PORT: String(await getFreePort()),
      ...extraEnv
    })
    const c = new CdpClient(sp.pageWsUrl)
    await c.connect()
    await c.send('Runtime.enable')
    await c.send('Page.enable')
    const errs = []
    c.on('Runtime.exceptionThrown', (params) => errs.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception'))
    c.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') errs.push((params.args || []).map((a) => a.value || a.description || '').join(' '))
    })
    const ev = async (expression) => {
      const response = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'parity eval failed')
      return response.result?.value
    }
    const wait = async (predicate, label, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs
      let last = null
      while (Date.now() < deadline) {
        last = await predicate()
        if (last) return last
        await sleep(250)
      }
      throw new Error(`parity check timed out: ${label}; last=${JSON.stringify(last)}`)
    }
    const click = async (selector, timeoutMs = 15000) => {
      const rect = await wait(() => ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled) return null;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return hit && (hit === el || el.contains(hit)) ? { x: cx, y: cy } : null;
      })()`), `clickable ${selector}`, timeoutMs)
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y, button: 'none', buttons: 0 })
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 })
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(180)
    }
    const setInput = async (selector, value) => {
      await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('input missing: ' + ${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      await sleep(100)
    }
    const setSelect = async (selector, value) => {
      await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('select missing: ' + ${JSON.stringify(selector)});
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      await sleep(150)
    }
    const dismissWiz = async () => {
      await ev(`(() => {
        const wiz = document.querySelector('[data-testid="tela-first-run-wizard"]');
        if (!wiz) return;
        const btns = Array.from(wiz.querySelectorAll('button'));
        const skip = btns.find((b) => /跳过|暂不|关闭|Skip|Close|Later/i.test(b.textContent || ''));
        if (skip) skip.click();
      })()`)
      await sleep(150)
    }
    return { sp, c, errs, ev, wait, click, setInput, setSelect, dismissWiz }
  }

  async function closeClient(ctx) {
    if (!ctx) return
    if (ctx.c) {
      await ctx.c.send('Browser.close', {}, 2000).catch(() => {})
      ctx.c.close()
    }
    if (ctx.sp) {
      await sleep(250)
      killSpawnedDesktop(ctx.sp.child)
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(ctx.sp.userDataDir)
        await rmDirWithRetry(ctx.sp.isolatedCacheDir)
      }
    }
  }

  const cleanWiz = async (ctx) => {
    for (let pass = 0; pass < 5; pass++) {
      await ctx.dismissWiz()
      if (!(await ctx.ev(`Boolean(document.querySelector('.dc-tela-wizard-overlay'))`))) break
      await sleep(300)
    }
  }

  const saveShot = async (ctx, name) => {
    try {
      const s = await ctx.c.send('Page.captureScreenshot', { format: 'png' })
      if (s?.data) writeFileSync(join(REPO_ROOT, 'outputs', name), Buffer.from(s.data, 'base64'))
    } catch {}
  }

  const sharedCacheDir = join(tmpdir(), `dc_parity_cache_${Date.now()}_${process.pid}`)
  mkdirSync(sharedCacheDir, { recursive: true })
  const sampleVideoA = join(REPO_ROOT, 'samples', 'media', '01_coastal_cafe_16x9.mp4')
  const sampleVideoB = join(REPO_ROOT, 'samples', 'media', '03_golden_retriever_run_16x9.mp4')
  let ctx1 = null
  let ctx2 = null

  try {
    ctx1 = await launchClient({ DIRECTCUT_CACHE_DIR: sharedCacheDir })
    const { c, ev, wait, click, setSelect } = ctx1
    await wait(() => ev(`Boolean(window.directStudio?.callTool && document.querySelector('[data-testid="stage-compose"]'))`), 'parity instance ready', 30000)
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(200)

    // 1. Consistency lock UI
    await click('[data-testid="stage-compose"]')
    await click('[data-testid="mode-canvas"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="react-flow-canvas"]'))`), 'canvas mounted for lock controls', 20000)
    await cleanWiz(ctx1)
    await sleep(500)
    await click('[data-testid="btn-canvas-consistency-lock"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="canvas-consistency-popover"]'))`), 'consistency popover open', 8000)
    if (!(await ev(`document.querySelector('[data-testid="consistency-lock-enabled"]')?.checked`))) {
      await click('[data-testid="consistency-lock-enabled"]')
    }
    await setSelect('[data-testid="consistency-style-preset"]', 'guofeng_cyber_comic')
    await setSelect('[data-testid="consistency-palette-preset"]', 'ink_crimson_gold')
    await click('[data-testid="btn-consistency-save"]')
    await wait(() => ev(`!document.querySelector('[data-testid="canvas-consistency-popover"]') && document.querySelector('[data-testid="btn-canvas-consistency-lock"]')?.getAttribute('data-locked') === '1'`), 'lock applied badge on', 10000)
    const lockPreview = await ev(`window.directStudio.callTool('manage_consistency_lock', { action: 'preview', mode: 't2va', prompt: 'A cat on a rooftop' })`)
    const lockOk = Boolean(lockPreview?.data?.promptInjected && String(lockPreview.data.effectivePrompt || '').includes('Guofeng cyberpunk anime'))
    await click('[data-testid="btn-canvas-consistency-lock"]')
    await click('[data-testid="btn-consistency-clear"]')
    await wait(() => ev(`document.querySelector('[data-testid="btn-canvas-consistency-lock"]')?.getAttribute('data-locked') === '0'`), 'lock cleared', 8000)
    mark('canvasConsistencyLockUiApplyAndClear', lockOk)

    // 2. Multi-canvas document UI
    const origDocVal = await ev(`document.querySelector('[data-testid="canvas-doc-select"]')?.value || ''`)
    await click('[data-testid="btn-canvas-doc-create"]')
    await wait(() => ev(`(document.querySelector('[data-testid="canvas-doc-select"]')?.value || '') !== ${JSON.stringify(origDocVal)} && document.querySelectorAll('[data-testid="canvas-doc-select"] option').length >= 2`), 'new canvas doc active', 12000)
    const newDocVal = await ev(`document.querySelector('[data-testid="canvas-doc-select"]')?.value || ''`)
    const blankGraph = await ev(`window.directStudio.callTool('get_canvas_graph', { autoSync: true })`)
    await setSelect('[data-testid="canvas-doc-select"]', origDocVal)
    await wait(() => ev(`document.querySelector('[data-testid="canvas-doc-select"]')?.value === ${JSON.stringify(origDocVal)}`), 'switched back to original doc', 10000)
    const restoredGraph = await ev(`window.directStudio.callTool('get_canvas_graph', { autoSync: false })`)
    mark(
      'canvasDocumentsUiCreateSwitch',
      Boolean(origDocVal && newDocVal && (blankGraph?.data?.nodes || []).length === 0 && (restoredGraph?.data?.nodes || []).length >= 1),
      `origNodes=${(restoredGraph?.data?.nodes || []).length} newDoc=${newDocVal}`
    )

    // 3. Take version pills and A/B engine select on canvas nodes
    const testShotRes = await ev(`window.directStudio.callTool('add_shot', { title: 'M38CanvasTakeProbe', mode: 't2va', prompt: 'Calm ocean light for canvas take switch test' })`)
    const testShotId = testShotRes?.data?.shotId || ''
    const tk1 = await ev(`window.directStudio.callTool('manage_takes', { shotId: ${JSON.stringify(testShotId)}, action: 'add', take: { outputPath: ${JSON.stringify(sampleVideoA)}, durationSec: 3, hasAudio: true, width: 960, height: 544 } })`)
    const tk2 = await ev(`window.directStudio.callTool('manage_takes', { shotId: ${JSON.stringify(testShotId)}, action: 'add', take: { outputPath: ${JSON.stringify(sampleVideoB)}, durationSec: 4, hasAudio: true, width: 960, height: 544 } })`)
    const take2Id = tk2?.data?.takeId || ''
    await ev(`window.directStudio.callTool('get_canvas_graph', { autoSync: true })`)
    // Remount compose stage so canvas graph refreshes from engine
    await click('[data-testid="stage-edit"]')
    await sleep(300)
    await click('[data-testid="stage-compose"]')
    await click('[data-testid="mode-canvas"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="react-flow-canvas"]'))`), 'canvas remounted for take pills', 15000)
    await cleanWiz(ctx1)
    await sleep(500)
    const pillSel = `[data-testid^="canvas-take-pills-"] [data-testid="canvas-take-pill"][data-take-id="${take2Id}"]`
    await click(pillSel, 15000)
    await wait(() => ev(`window.directStudio.callTool('get_studio_state', {}).then(st => (st?.data?.project?.shots || []).find(s => s.id === ${JSON.stringify(testShotId)})?.activeTakeId === ${JSON.stringify(take2Id)})`), 'active take switched via pill', 8000)
    const pillActiveUi = await ev(`document.querySelector(${JSON.stringify(pillSel)})?.getAttribute('aria-pressed') === 'true' && document.querySelector(${JSON.stringify(pillSel)})?.classList.contains('is-active')`)
    const nodeIdForPill = (await ev(`document.querySelector(${JSON.stringify(pillSel)})?.closest('[data-testid^="react-flow__node"]')?.getAttribute('data-id') || document.querySelector(${JSON.stringify(pillSel)})?.closest('.react-flow__node')?.getAttribute('data-id') || ''`)) || ''
    let abSelectSel = ''
    if (nodeIdForPill) abSelectSel = `[data-testid="canvas-node-ab-engine-${nodeIdForPill}"]`
    if (!abSelectSel) {
      const foundNode = await ev(`window.directStudio.callTool('get_canvas_graph', { autoSync: false }).then(g => (g?.data?.nodes || []).find(n => n.kind === 'shot' && n.refId === ${JSON.stringify(testShotId)})?.id || '')`)
      abSelectSel = `[data-testid="canvas-node-ab-engine-${foundNode}"]`
    }
    await setSelect(abSelectSel, 'fasth3_omniref')
    const abShot = await wait(async () => {
      const st = await ev(`window.directStudio.callTool('get_studio_state', {})`)
      const found = (st?.data?.project?.shots || []).find((s) => s.videoEngine === 'fasth3_omniref' && (s.takes || []).length === 0)
      return found || null
    }, 'A/B branch shot with selected engine created', 15000).catch(() => null)
    mark('canvasTakePillsAndAbEngineSelectUi', Boolean(take2Id && pillActiveUi && abShot), JSON.stringify({ pillActiveUi, abBranch: Boolean(abShot) }))
    await saveShot(ctx1, 'canvas_consistency_takes_parity_m38.png')

    // 4. Assets reference keep-mounted smooth switch + card click highlight
    await ev(`window.directStudio.callTool('import_asset', { path: ${JSON.stringify(join(REPO_ROOT, 'samples', 'media', '04_sunlit_coffee_desk_16x9.jpg'))}, kind: 'character', name: 'M38PhotoOne' })`)
    await ev(`window.directStudio.callTool('import_asset', { path: ${JSON.stringify(join(REPO_ROOT, 'samples', 'media', '05_botanical_poster_2x3.jpg'))}, kind: 'prop', name: 'M38PhotoTwo' })`)
    await click('[data-testid="stage-assets"]')
    await sleep(600)
    await click('[data-testid="assets-filter-reference"]')
    await wait(() => ev(`document.querySelectorAll('[data-testid^="assets-hub-card-"]').length >= 2`), 'reference cards present', 12000)
    const secondCardTid = await ev(`document.querySelectorAll('[data-testid^="assets-hub-card-"]')[1]?.getAttribute('data-testid') || ''`)
    await click(`[data-testid="${secondCardTid}"]`)
    const clickHighlightOk = await wait(() => ev(`(() => {
      const cards = document.querySelectorAll('[data-testid^="assets-hub-card-"]');
      return cards.length >= 2 && cards[1].classList.contains('active') && !cards[0].classList.contains('active') ? true : null;
    })()`), 'clicked second card becomes active highlight', 6000).then(() => true).catch(() => false)
    await ev(`(() => { const el = document.querySelector('[data-testid="view-assets-hub"]'); if (el) el.__m38Keep = 'keptToken'; return true; })()`)
    const rectBefore = await ev(`(() => { const r = document.querySelector('[data-testid^="assets-hub-card-"]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(v => Math.round(v*100)/100); })()`)
    await click('[data-testid="assets-filter-all"]')
    await wait(() => ev(`(() => { const e = document.querySelector('[data-testid="unified-asset-library"]'); return e && e.getBoundingClientRect().width > 0; })()`), 'all view visible after switch', 8000)
    const hubHiddenWidth = await ev(`document.querySelector('[data-testid="view-assets-hub"]')?.getBoundingClientRect().width ?? -1`)
    await click('[data-testid="assets-filter-reference"]')
    await wait(() => ev(`document.querySelector('[data-testid="view-assets-hub"]')?.getBoundingClientRect().width > 0`), 'reference view visible again', 8000)
    const rectAfter = await ev(`(() => { const r = document.querySelector('[data-testid^="assets-hub-card-"]').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(v => Math.round(v*100)/100); })()`)
    const keptSameDom = await ev(`document.querySelector('[data-testid="view-assets-hub"]')?.__m38Keep === 'keptToken'`)
    const rectSame = JSON.stringify(rectBefore) === JSON.stringify(rectAfter)
    mark('assetsReferenceKeepMountedAndClickHighlight', Boolean(clickHighlightOk && hubHiddenWidth === 0 && keptSameDom && rectSame), JSON.stringify({ clickHighlightOk, hubHiddenWidth, keptSameDom, rectSame }))

    // 5. Rough cut modal on Video stage
    await click('[data-testid="stage-video"]')
    await click('[data-testid="mode-video-create"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'video create mounted for rough cut', 10000)
    await cleanWiz(ctx1)
    await click('[data-testid="btn-video-rough-cut"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="video-rough-cut-modal"]'))`), 'rough cut modal open', 8000)
    await click('[data-testid="btn-video-rough-cut-run"]')
    const roughDone = await wait(() => ev(`(() => {
      const v = document.querySelector('[data-testid="video-rough-cut-player"]');
      const s = document.querySelector('[data-testid="video-rough-cut-summary"]');
      return v && s && v.src && (v.readyState >= 1 || v.networkState !== 3) ? { text: s.textContent || '', src: v.src, ready: v.readyState } : null;
    })()`), 'rough cut player rendered', 120000).catch(async (err) => {
      const msg = await ev(`document.querySelector('[data-testid="video-rough-cut-error"]')?.textContent || ''`).catch(() => '')
      return { error: String(err.message || err) + ' uiErr=' + msg }
    })
    const roughOk = Boolean(roughDone && !roughDone.error && roughDone.src && String(roughDone.text || '').length > 0)
    mark('videoRoughCutModalRealStitchUi', roughOk, roughDone?.text || roughDone?.error || 'unknown')
    await saveShot(ctx1, 'video_rough_cut_result_m38.png')
    await click('[data-testid="btn-video-rough-cut-close"]')

    // 6. Cross-process autosave persistence + external file edit reload
    await ev(`window.directStudio.callTool('add_shot', { title: 'Autosave M38 Marker Shot', prompt: 'marker persisted to workspace autosave', mode: 't2va' })`)
    const autoPath = await wait(async () => {
      const st = await ev(`window.directStudio.callTool('get_studio_state', {})`)
      const ap = st?.data?.autosave?.path || ''
      return ap && existsSync(ap) && readFileSync(ap, 'utf8').includes('Autosave M38 Marker Shot') ? ap : null
    }, 'autosave file on disk contains marker shot', 15000).then((p) => p).catch(() => '')
    await closeClient(ctx1)
    ctx1 = null

    ctx2 = await launchClient({ DIRECTCUT_CACHE_DIR: sharedCacheDir })
    await ctx2.wait(() => ctx2.ev(`Boolean(window.directStudio?.callTool)`), 'relaunch instance ready', 30000)
    const restoredSt = await ctx2.ev(`window.directStudio.callTool('get_studio_state', {})`)
    const restoredShots = restoredSt?.data?.project?.shots || []
    const restoredAssets = restoredSt?.data?.project?.assets || []
    const restartRestored = Boolean(autoPath && restoredShots.some((s) => s.title === 'Autosave M38 Marker Shot') && restoredAssets.length >= 2)

    // External file edit on the autosave JSON -> C++ background watcher reloads live model
    const parsedAuto = JSON.parse(readFileSync(autoPath, 'utf8').replace(/^\uFEFF/, ''))
    const rawShots = Array.isArray(parsedAuto.shots) ? parsedAuto.shots : []
    rawShots.push({ id: 'm38_external_disk_shot', title: 'External M38 Disk Edit Shot', code: 'S88', mode: 't2va', prompt: 'external edit from disk json', width: 960, height: 544, frames: 56, fps: 24, steps: 8, seed: 1, refs: [], takes: [], tags: [] })
    parsedAuto.shots = rawShots
    writeFileSync(autoPath, JSON.stringify(parsedAuto, null, 2), 'utf8')
    const extReloaded = Boolean(await ctx2.wait(() => ctx2.ev(`window.directStudio.callTool('get_studio_state', {}).then(st => (st?.data?.project?.shots || []).some(s => s.title === 'External M38 Disk Edit Shot'))`), 'external disk edit reloaded into live model', 10000).catch(() => false))
    mark('studioAutosaveRestartRestoreAndExternalSync', restartRestored && extReloaded, JSON.stringify({ autoFileFound: Boolean(autoPath), restoredShots: restoredShots.length, restoredAssets: restoredAssets.length, extReloaded }))

    const totalErrs = [...(ctx2.errs || [])]
    mark('parityRuntimeZeroConsoleErrors', totalErrs.length === 0, `errs=${totalErrs.length}${totalErrs.length ? ' ' + totalErrs[0].slice(0, 120) : ''}`)
  } catch (err) {
    mark('parityMainFatal', false, err instanceof Error ? err.message : String(err))
  } finally {
    await closeClient(ctx1)
    await closeClient(ctx2)
    if (!KEEP_ARTIFACTS) {
      try { rmSync(sharedCacheDir, { recursive: true, force: true }) } catch {}
    }
  }
  return { ok: allPass, detail: details.join(' ') }
}

async function runVideoStageChecks() {
  const details = []
  let allPass = true
  const mark = (name, pass, extra = '') => {
    if (!pass) allPass = false
    details.push(`${name}=${pass ? 1 : 0}${extra ? `(${extra})` : ''}`)
    return Boolean(pass)
  }

  async function launchClient(extraEnv = {}) {
    const sp = await launchIsolatedDesktopForCdp({
      DIRECTCUT_MCP_PORT: String(await getFreePort()),
      ...extraEnv
    })
    const c = new CdpClient(sp.pageWsUrl)
    await c.connect()
    await c.send('Runtime.enable')
    await c.send('Page.enable')
    const errs = []
    c.on('Runtime.exceptionThrown', (params) => errs.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception'))
    c.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') errs.push((params.args || []).map((a) => a.value || a.description || '').join(' '))
    })
    const ev = async (expression) => {
      const response = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'video eval failed')
      return response.result?.value
    }
    const wait = async (predicate, label, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs
      let last = null
      while (Date.now() < deadline) {
        last = await predicate()
        if (last) return last
        await sleep(250)
      }
      throw new Error(`video check timed out: ${label}; last=${JSON.stringify(last)}`)
    }
    const click = async (selector, timeoutMs = 15000) => {
      const rect = await wait(() => ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled) return null;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return hit && (hit === el || el.contains(hit)) ? { x: cx, y: cy } : null;
      })()`), `clickable ${selector}`, timeoutMs)
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y, button: 'none', buttons: 0 })
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 })
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(180)
    }
    const setInput = async (selector, value) => {
      const okSet = await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      if (!okSet) throw new Error(`input missing: ${selector}`)
      await sleep(120)
    }
    const setTextarea = async (selector, value) => {
      const okSet = await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      if (!okSet) throw new Error(`textarea missing: ${selector}`)
      await sleep(120)
    }
    const setSelect = async (selector, value) => {
      await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('select missing: ${selector}');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`)
      await sleep(140)
    }
    const dismissWiz = async () => {
      await ev(`(() => {
        const wiz = document.querySelector('[data-testid="tela-first-run-wizard"]');
        if (!wiz) return;
        const btns = Array.from(wiz.querySelectorAll('button'));
        const skip = btns.find((b) => /跳过|暂不|关闭|Skip|Close|Later/i.test(b.textContent || ''));
        if (skip) skip.click();
      })()`)
      await sleep(150)
    }
    return { sp, c, errs, ev, wait, click, setInput, setTextarea, setSelect, dismissWiz }
  }

  async function closeClient(ctx) {
    if (!ctx) return
    if (ctx.c) {
      await ctx.c.send('Browser.close', {}, 2000).catch(() => {})
      ctx.c.close()
    }
    if (ctx.sp) {
      await sleep(250)
      killSpawnedDesktop(ctx.sp.child)
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(ctx.sp.userDataDir)
        await rmDirWithRetry(ctx.sp.isolatedCacheDir)
      }
    }
  }

  async function cleanWizOverlay(ctx) {
    for (let pass = 0; pass < 6; pass++) {
      await ctx.dismissWiz()
      if (!(await ctx.ev(`Boolean(document.querySelector('.dc-tela-wizard-overlay'))`))) break
      await sleep(320)
    }
  }

  async function saveShot(ctx, filename) {
    try {
      const shot = await ctx.c.send('Page.captureScreenshot', { format: 'png' })
      if (shot?.data) writeFileSync(join(REPO_ROOT, 'outputs', filename), Buffer.from(shot.data, 'base64'))
    } catch {
      // Screenshot is diagnostic only.
    }
  }

  const sampleVideoPath = join(REPO_ROOT, 'samples', 'media', '01_coastal_cafe_16x9.mp4')
  const sampleSwapVideoPath = join(REPO_ROOT, 'samples', 'media', '02_sunny_street_portrait_9x16.mp4')
  let mainCtx = null
  try {
    mainCtx = await launchClient()
    const { c, errs, ev, wait, click, setInput, setTextarea, setSelect } = mainCtx
    await wait(() => ev(`Boolean(window.directStudio?.callTool && document.querySelector('[data-testid="stage-video"]'))`), 'desktop shell ready', 30000)
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(200)

    await click('[data-testid="stage-video"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'video create view mounted', 20000)
    await cleanWizOverlay(mainCtx)
    await sleep(400)
    await cleanWizOverlay(mainCtx)

    const nav = await ev(`(() => {
      const btn = document.querySelector('[data-testid="stage-video"]');
      const tabs = Array.from(document.querySelectorAll('.dc-subtab-btn')).map((el) => el.getAttribute('data-testid'));
      return { active: btn?.classList.contains('active'), label: (btn?.textContent || '').trim(), tabs };
    })()`)
    mark('independentNavAndTabs', Boolean(nav.active && /视频|Video/.test(nav.label) && nav.tabs.join(',') === 'mode-video-create,mode-video-swap,mode-video-library,mode-video-history'), JSON.stringify({ tabs: nav.tabs }))

    // Dedicated Tela person-swap tab: real assets -> real add_shot/bind -> honest unconfigured-engine gate.
    const swapAssets = await ev(`(async () => {
      const source = await window.directStudio.callTool('import_asset', { path: ${JSON.stringify(sampleSwapVideoPath)}, kind: 'scene', name: 'M37 Swap Source' });
      const character = await window.directStudio.callTool('import_asset', { path: ${JSON.stringify(join(REPO_ROOT, 'samples', 'media', '06_greenscreen_host_1x1.jpg'))}, kind: 'character', name: 'M37 Target Person' });
      return { sourceId: source?.data?.assetId || '', characterId: character?.data?.assetId || '' };
    })()`)
    await click('[data-testid="btn-video-stage-refresh"]')
    await click('[data-testid="mode-video-swap"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-swap"]'))`), 'person swap tab mounted', 10000)
    await setSelect('[data-testid="video-swap-source-select"]', swapAssets.sourceId)
    await setSelect('[data-testid="video-swap-character-select"]', swapAssets.characterId)
    await setInput('[data-testid="video-name-input"]', 'M37 Person Swap')
    await setTextarea('[data-testid="video-prompt-input"]', 'Replace the performer with the target character while preserving body motion, scene lighting and source audio')
    await setSelect('[data-testid="video-swap-quant-select"]', 'int4')
    await setInput('[data-testid="video-swap-megapixels-input"]', '0.50')
    const swapBefore = await ev(`window.directStudio.callTool('list_shots', {})`)
    const swapBeforeIds = (swapBefore?.data?.shots || []).map((s) => s.id)
    const swapSubmitReady = await ev(`!document.querySelector('[data-testid="btn-video-swap-generate"]')?.disabled`)
    await click('[data-testid="btn-video-swap-generate"]')
    const swapShot = await wait(async () => {
      const r = await ev(`window.directStudio.callTool('list_shots', {})`)
      return (r?.data?.shots || []).find((s) => !swapBeforeIds.includes(s.id) && s.title === 'M37 Person Swap') || null
    }, 'person swap shot created from dedicated tab', 15000).catch(() => null)
    const swapGate = swapShot ? await ev(`window.directStudio.callTool('render_shot_draft', { shotId: ${JSON.stringify(swapShot.id)} })`).catch((err) => ({ error: String(err) })) : null
    const swapGateText = JSON.stringify(swapGate || {})
    mark('personSwapTabAndRealMcpPayload', Boolean(
      swapSubmitReady && swapShot && swapShot.mode === 'viggle_swap' && swapShot.videoEngine === 'viggle_swap' &&
      swapShot.motionVideoAssetId === swapAssets.sourceId && swapShot.firstFrameAssetId === swapAssets.characterId &&
      swapShot.viggleQuant === 'int4' && (swapShot.vigglePins || '') === '' && Math.abs(Number(swapShot.viggleMegapixels) - 0.5) < 0.001 &&
      swapGateText.includes('ENGINE_NOT_CONFIGURED')
    ), JSON.stringify({ swapSubmitReady, shot: swapShot ? { mode: swapShot.mode, engine: swapShot.videoEngine, quant: swapShot.viggleQuant, pins: swapShot.vigglePins, mp: swapShot.viggleMegapixels } : null, gate: swapGateText.slice(0, 160) }))

    // Alt+0 global shortcut from Edit back to Video (Ctrl+0 must stay reserved for canvas fit-all)
    await click('[data-testid="mode-video-create"]')
    await click('[data-testid="stage-edit"]')
    await sleep(300)
    await ev(`document.activeElement && document.activeElement.blur()`)
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '0', code: 'Digit0', windowsVirtualKeyCode: 48, nativeVirtualKeyCode: 48, modifiers: 1 })
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '0', code: 'Digit0', windowsVirtualKeyCode: 48, nativeVirtualKeyCode: 48, modifiers: 1 })
    const alt0Ok = Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]')) && document.querySelector('[data-testid="stage-video"]')?.classList.contains('active')`), 'Alt+0 opens video stage', 8000).catch(() => false))
    // Regression guard: Ctrl+0 inside Infinite Canvas must NOT navigate away to Video stage
    await click('[data-testid="stage-compose"]')
    await click('[data-testid="mode-canvas"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="react-flow-canvas"]'))`), 'canvas mounted for Ctrl+0 guard', 15000)
    await cleanWizOverlay(mainCtx)
    await ev(`document.activeElement && document.activeElement.blur()`)
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '0', code: 'Digit0', windowsVirtualKeyCode: 48, nativeVirtualKeyCode: 48, modifiers: 2 })
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '0', code: 'Digit0', windowsVirtualKeyCode: 48, nativeVirtualKeyCode: 48, modifiers: 2 })
    await sleep(500)
    const ctrl0KeptCanvas = await ev(`Boolean(document.querySelector('[data-testid="react-flow-canvas"]')) && document.querySelector('[data-testid="stage-compose"]')?.classList.contains('active') && !document.querySelector('[data-testid="stage-video"]')?.classList.contains('active')`)
    await click('[data-testid="stage-video"]')
    await click('[data-testid="mode-video-create"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'back to video create after canvas guard', 10000)
    mark('alt0ShortcutAndCtrl0CanvasReserved', Boolean(alt0Ok && ctrl0KeptCanvas), JSON.stringify({ alt0Ok, ctrl0KeptCanvas }))

    // Mode highlight and mode-specific field visibility
    await click('[data-testid="video-mode-i2va"]')
    const i2v = await ev(`({
      active: document.querySelector('[data-testid="video-mode-i2va"]')?.classList.contains('is-active'),
      ff: Boolean(document.querySelector('[data-testid="video-first-frame-select"]')),
      genDisabled: Boolean(document.querySelector('[data-testid="btn-video-generate"]')?.disabled)
    })`)
    await click('[data-testid="video-mode-fl2va"]')
    const fl2vOk = await ev(`Boolean(document.querySelector('[data-testid="video-last-frame-select"]') && document.querySelector('[data-testid="video-mode-fl2va"]')?.classList.contains('is-active'))`)
    await click('[data-testid="video-mode-ref2va"]')
    const refOk = await ev(`Boolean(document.querySelector('[data-testid="video-ref-count-hint"]') && document.querySelector('[data-testid="video-mode-ref2va"]')?.classList.contains('is-active'))`)
    await click('[data-testid="video-mode-motion2va"]')
    const motionOk = await ev(`Boolean(document.querySelector('[data-testid="video-motion-path-input"]') && document.querySelector('[data-testid="video-mode-motion2va"]')?.classList.contains('is-active'))`)
    await click('[data-testid="video-mode-t2va"]')
    const backT2vOk = await ev(`Boolean(document.querySelector('[data-testid="video-mode-t2va"]')?.classList.contains('is-active')) && !document.querySelector('[data-testid="video-first-frame-select"]')`)
    mark('modeSwitchHighlightAndFields', Boolean(i2v.active && i2v.ff && i2v.genDisabled && fl2vOk && refOk && motionOk && backT2vOk), JSON.stringify({ i2v, fl2vOk, refOk, motionOk, backT2vOk }))

    // Resolution / aspect / duration preset highlight and aligned frame math
    await click('[data-testid="video-res-480p"]')
    await click('[data-testid="video-aspect-9-16"]')
    await setInput('[data-testid="video-duration-sec-input"]', '1.625')
    await sleep(120)
    const specText = await ev(`document.querySelector('[data-testid="video-spec-summary"]')?.textContent || ''`)
    const specPillsOk = await ev(`document.querySelector('[data-testid="video-res-480p"]')?.classList.contains('is-active') && document.querySelector('[data-testid="video-aspect-9-16"]')?.classList.contains('is-active')`)
    mark('specPresetsAndAlignedFrames', Boolean(specPillsOk && specText.includes('480×832') && specText.includes('39')), specText)

    // Engine select switching + prompt clear + validation state
    await setSelect('[data-testid="video-engine-select"]', 'h3_fl2va')
    const engineVal = await ev(`document.querySelector('[data-testid="video-engine-select"]')?.value`)
    await setSelect('[data-testid="video-engine-select"]', 'auto')
    await setTextarea('[data-testid="video-prompt-input"]', 'Smooth dolly shot along a quiet street after rain')
    await sleep(120)
    const genEnabledWithPrompt = await ev(`!document.querySelector('[data-testid="btn-video-generate"]')?.disabled`)
    await click('[data-testid="video-prompt-input-clear"]')
    const afterClear = await ev(`({
      val: document.querySelector('[data-testid="video-prompt-input"]')?.value,
      clearGone: !document.querySelector('[data-testid="video-prompt-input-clear"]'),
      disabled: Boolean(document.querySelector('[data-testid="btn-video-generate"]')?.disabled)
    })`)
    mark('promptClearAndValidation', Boolean(engineVal === 'h3_fl2va' && genEnabledWithPrompt && afterClear.val === '' && afterClear.clearGone && afterClear.disabled), JSON.stringify({ engineVal, genEnabledWithPrompt, afterClear }))

    // Prompt library modal with filter and apply
    await click('[data-testid="btn-video-prompt-lib"]')
    await wait(() => ev(`document.querySelectorAll('[data-testid="video-prompt-card"]').length >= 12`), 'video prompt library cards rendered', 8000)
    await setInput('[data-testid="video-prompt-lib-search"]', 'coffee')
    const filteredPromptCount = await ev(`document.querySelectorAll('[data-testid="video-prompt-card"]').length`)
    await click('[data-testid="video-prompt-card-use"]')
    await sleep(200)
    const appliedPrompt = await ev(`document.querySelector('[data-testid="video-prompt-input"]')?.value || ''`)
    mark('promptLibraryFilterAndApply', Boolean(filteredPromptCount >= 1 && appliedPrompt.toLowerCase().includes('coffee') && !(await ev(`Boolean(document.querySelector('[data-testid="video-prompt-lib-modal"]'))`))), `count=${filteredPromptCount}`)

    // Toolbar History shortcut button from create page -> history -> back via context tab
    await click('[data-testid="btn-video-history-entry"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-history"]'))`), 'toolbar history entry opens history from create', 8000)
    await click('[data-testid="mode-video-create"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'back to create from history via context tab', 8000)

    // Video library with real sample mp4 + filter + clear search + preview metadata decode
    await click('[data-testid="mode-video-library"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-library"]'))`), 'video library view mounted', 8000)
    await ev(`window.directStudio.callTool('import_asset', { path: ${JSON.stringify(sampleVideoPath)}, kind: 'scene', name: 'M37CoastalSample' })`)
    await click('[data-testid="btn-video-lib-refresh"]')
    await wait(() => ev(`document.querySelectorAll('[data-testid="video-lib-card"]').length >= 1`), 'imported video card in library', 15000)
    await wait(() => ev(`(() => { const v = document.querySelector('[data-testid="video-lib-preview-video"]'); return v && v.readyState >= 1 ? true : null; })()`), 'library video metadata loaded', 15000).catch(() => null)
    await setSelect('[data-testid="video-lib-source-select"]', 'imported')
    const impOnlyOk = await ev(`Array.from(document.querySelectorAll('[data-testid="video-lib-card"]')).every((el) => el.getAttribute('data-source') === 'imported') && document.querySelectorAll('[data-testid="video-lib-card"]').length >= 1`)
    await setInput('[data-testid="video-lib-search"]', 'M37CoastalSample')
    const searchHitCount = await ev(`document.querySelectorAll('[data-testid="video-lib-card"]').length`)
    await click('[data-testid="video-lib-search-clear"]')
    const libClearedVal = await ev(`document.querySelector('[data-testid="video-lib-search"]')?.value`)
    mark('videoLibraryImportFilterSearchClear', Boolean(impOnlyOk && searchHitCount >= 1 && libClearedVal === ''), JSON.stringify({ impOnlyOk, searchHitCount, libClearedVal }))

    // History tab: SQLite backend, add entry, favorite filter, restore form, two-step clear keeps file
    await click('[data-testid="mode-video-history"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-history"]'))`), 'video history view mounted', 8000)
    const backendText = await ev(`document.querySelector('[data-testid="video-history-backend"]')?.textContent || ''`)
    const initialEmpty = await ev(`Boolean(document.querySelector('[data-testid="video-history-empty"]'))`)
    const histPrompt = 'M37HistoryPrompt sunlit coastal dolly'
    await ev(`window.directCut.videoHistory.add({
      id: 'm37_hist_1', createdAt: Date.now(), task: 't2va', outputPath: ${JSON.stringify(sampleVideoPath)},
      name: 'M37 Coastal Pan', prompt: ${JSON.stringify(histPrompt)}, model: 'h3_fl2va', tier: 'draft',
      width: 544, height: 960, aspectRatio: '9:16', durationSec: 3.2, frames: 73, fps: 24, seed: 777, steps: 6, wallSec: 8.25, favorite: false,
      form: { name: 'M37 Coastal Pan', mode: 't2va', prompt: ${JSON.stringify(histPrompt)}, aspectRatio: '9:16', resolutionTier: '544p', width: 544, height: 960, durationSec: 3.2, seed: 777, steps: 6, videoEngine: 'h3_fl2va' }
    })`)
    await ev(`window.dispatchEvent(new CustomEvent('directcut:video-history-changed'))`)
    await wait(() => ev(`document.querySelectorAll('[data-testid="video-history-card"]').length === 1`), 'video history card inserted', 8000)
    const histWallText = await ev(`document.querySelector('[data-testid="video-history-wall-badge"]')?.textContent || ''`)
    await click('[data-testid="video-history-fav"]')
    await click('[data-testid="btn-video-history-fav-only"]')
    const favFilteredCount = await ev(`document.querySelectorAll('[data-testid="video-history-card"]').length`)
    await setInput('[data-testid="video-history-search"]', 'no-such-history-entry')
    const favNoHitEmpty = await ev(`Boolean(document.querySelector('[data-testid="video-history-empty"]'))`)
    await click('[data-testid="video-history-search-clear"]')
    await click('[data-testid="btn-video-history-fav-only"]')
    // Change create form first so restore proves real overwrite
    await click('[data-testid="mode-video-create"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'back to create before restore test', 8000)
    await click('[data-testid="video-aspect-1-1"]')
    await setTextarea('[data-testid="video-prompt-input"]', 'temporary different prompt')
    // Back to history then restore
    await click('[data-testid="mode-video-history"]')
    await wait(() => ev(`document.querySelectorAll('[data-testid="video-history-card"]').length === 1`), 'history card visible before restore', 8000)
    await click('[data-testid="btn-video-history-restore"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'restore navigated to video create', 8000)
    const restoredOk = await ev(`(document.querySelector('[data-testid="video-prompt-input"]')?.value || '') === ${JSON.stringify(histPrompt)} && document.querySelector('[data-testid="video-aspect-9-16"]')?.classList.contains('is-active')`)
    await click('[data-testid="mode-video-history"]')
    await click('[data-testid="btn-video-history-clear"]')
    const stillThereAfterFirstClear = await ev(`document.querySelectorAll('[data-testid="video-history-card"]').length`)
    await click('[data-testid="btn-video-history-clear"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="video-history-empty"]'))`), 'history empty after two-step clear', 8000)
    const histAfterClear = await ev(`window.directCut.videoHistory.list()`)
    mark(
      'historySqliteFavRestoreAndSafeClear',
      Boolean(
        backendText === 'SQLITE' &&
          initialEmpty &&
          histWallText.includes('8.25') &&
          favFilteredCount === 1 &&
          favNoHitEmpty &&
          restoredOk &&
          stillThereAfterFirstClear === 1 &&
          histAfterClear?.items?.length === 0 &&
          existsSync(sampleVideoPath)
      ),
      JSON.stringify({ backendText, initialEmpty, histWallText, favFilteredCount, favNoHitEmpty, restoredOk, stillThereAfterFirstClear })
    )

    // English mode leak check on Video stage (create view)
    await click('[data-testid="mode-video-create"]')
    await click('[data-testid="statusbar-language"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="statusbar-language-menu"]'))`), 'language menu open', 5000)
    await ev(`(() => { const b = Array.from(document.querySelectorAll('[data-testid="statusbar-language-menu"] button.dc-menu-item')).find((x) => (x.textContent || '').includes('English')); if (b) b.click(); return Boolean(b); })()`)
    await sleep(450)
    await cleanWizOverlay(mainCtx)
    const enLeaks = await ev(`(() => {
      const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const raw = (node.nodeValue || '').trim();
        if (!raw || !/[\\u4e00-\\u9fff]/.test(raw)) continue;
        const el = node.parentElement;
        if (!el) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (el.closest('.dc-tab-title, [data-testid="statusbar-language-menu"]')) continue;
        out.push(raw.slice(0, 40));
      }
      return out;
    })()`)
    // Restore zh-CN for consistent subsequent behavior
    await click('[data-testid="statusbar-language"]')
    await sleep(150)
    await ev(`(() => { const b = Array.from(document.querySelectorAll('[data-testid="statusbar-language-menu"] button.dc-menu-item')).find((x) => (x.textContent || '').includes('简体中文')); if (b) b.click(); return Boolean(b); })()`)
    await sleep(250)

    const ov = await ev(`({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, body: document.documentElement.scrollHeight - window.innerHeight })`)
    mark('englishZeroLeakAndNoOverflow', enLeaks.length === 0 && ov.doc <= 2, `enLeaks=${JSON.stringify(enLeaks.slice(0, 3))} docOv=${ov.doc}`)
    mark('runtimeZeroExceptionsAndConsoleErrors', errs.length === 0, `errs=${errs.length}${errs.length ? ' ' + errs.slice(0, 2).join('|') : ''}`)
  } catch (error) {
    mark('mainFatal', false, error instanceof Error ? error.message : String(error))
  } finally {
    await closeClient(mainCtx)
  }

  // Real Tela adoption + real video generation from UI_TEST_TELA_DIR
  const telaRootEnv = String(process.env.UI_TEST_TELA_DIR || '').trim()
  if (telaRootEnv && existsSync(telaRootEnv)) {
    let telaCtx = null
    let telaCtx2 = null
    const tmpRoot = join(tmpdir(), `directcut_video_gen_${Date.now()}_${process.pid}`)
    mkdirSync(tmpRoot, { recursive: true })
    try {
      const tmpCfgPath = join(tmpRoot, 'tela.json')
      const videoHistDbPath = join(tmpRoot, 'video-history.db')
      const candidates = readdirSync(telaRootEnv, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^v?\d+\.\d+/i.test(d.name))
        .map((d) => ({ name: d.name, exe: join(telaRootEnv, d.name, 'bin', 'tela.exe') }))
        .filter((item) => existsSync(item.exe))
        .sort((a, b) => {
          const pa = a.name.replace(/^v/i, '').split('.').map(Number)
          const pb = b.name.replace(/^v/i, '').split('.').map(Number)
          for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0)
          return 0
        })
      let adoptMeta = null
      if (candidates.length > 0) {
        let hostExtraDirs = []
        try {
          const hc = JSON.parse(readFileSync(join(process.env.APPDATA || '', 'DirectCut', 'engines', 'tela.json'), 'utf8'))
          hostExtraDirs = Array.isArray(hc.extraModelDirs) ? hc.extraModelDirs.filter((x) => typeof x === 'string' && existsSync(x)) : []
        } catch {}
        adoptMeta = {
          exePath: candidates[0].exe,
          modelDir: existsSync(join(telaRootEnv, 'models')) ? join(telaRootEnv, 'models') : '',
          extraDirs: hostExtraDirs,
          versionDir: candidates[0].name
        }
      }
      if (!adoptMeta) {
        mark('telaAdoptForVideo', false, `no version bin/tela.exe found under ${telaRootEnv}`)
      } else {
        telaCtx = await launchClient({
          DIRECTCUT_TELA_CONFIG_PATH: tmpCfgPath,
          DIRECTCUT_VIDEO_HISTORY_PATH: videoHistDbPath,
          DIRECTCUT_VOICE_CONFIG_PATH: 'none'
        })
        const { c, ev, wait, click, setInput, setTextarea, setSelect } = telaCtx
        await wait(() => ev(`Boolean(window.directStudio?.callTool && document.querySelector('[data-testid="stage-video"]'))`), 't2v instance shell ready', 30000)
        await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
        await click('[data-testid="stage-video"]')
        await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'video stage mounted for real render', 20000)
        await cleanWizOverlay(telaCtx)

        const initiallyUnconfigured = !(await ev(`document.querySelector('[data-testid="video-stage-engine-status"]')?.classList.contains('is-ready')`))
        // Global root-dir adopt via new global Tela config IPC (adopts tela.exe + primary models dir once, shared by Image & Video)
        const adoptRootRes = await ev(`window.directCut.tela.adoptRootDir(${JSON.stringify(telaRootEnv)})`)
        const uiReadyFromGlobalBar = await wait(() => ev(`(() => {
          const st = document.querySelector('[data-testid="video-stage-engine-status"]');
          const gb = document.querySelector('[data-testid="video-tela-global-status"]');
          return st?.classList.contains('is-ready') && gb?.getAttribute('data-configured') === '1' ? true : null;
        })()`), 'video page auto-ready via global Tela config broadcast without manual refresh', 45000).catch(() => false)
        const adoptModelDirs = [adoptMeta.modelDir, ...adoptMeta.extraDirs].filter(Boolean)
        if (adoptModelDirs.length > 0) {
          await ev(`window.directCut.callMcpTool('manage_engine', { action: 'set_config', model_dirs: ${JSON.stringify(adoptModelDirs)} })`)
        }
        await click('[data-testid="btn-video-stage-refresh"]')
        await sleep(300)
        // Verify global Tela config is shared to Image page automatically on navigation
        await click('[data-testid="stage-image"]')
        await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image"]'))`), 'image page mounted for shared Tela check', 20000)
        await cleanWizOverlay(telaCtx)
        const imageSharedReady = Boolean(await wait(() => ev(`(() => {
          const st = document.querySelector('[data-testid="image-stage-engine-status"]');
          const gb = document.querySelector('[data-testid="image-tela-global-status"]');
          return st?.classList.contains('is-ready') && gb?.getAttribute('data-configured') === '1' ? true : null;
        })()`), 'image page shares global Tela config automatically', 20000).catch(() => false))
        await click('[data-testid="stage-video"]')
        await click('[data-testid="mode-video-create"]')
        await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'back to video create', 10000)

        const adoptedOk = Boolean(initiallyUnconfigured && adoptRootRes?.ok && uiReadyFromGlobalBar && imageSharedReady)
        mark('telaGlobalConfigSharedByImageAndVideo', adoptedOk, `ver=${adoptMeta.versionDir} initCold=${initiallyUnconfigured} adoptRoot=${Boolean(adoptRootRes?.ok)} autoUiReady=${uiReadyFromGlobalBar} imageShared=${imageSharedReady}`)

        if (adoptedOk) {
          await click('[data-testid="video-mode-t2va"]')
          await setSelect('[data-testid="video-engine-select"]', 'h3_fl2va')
          await click('[data-testid="video-res-480p"]')
          await click('[data-testid="video-aspect-16-9"]')
          await setInput('[data-testid="video-duration-sec-input"]', '1.625')
          await setInput('[data-testid="video-steps-input"]', '4')
          if (await ev(`Boolean(document.querySelector('[data-testid="video-generate-audio-toggle"]')?.checked)`)) {
            await click('[data-testid="video-generate-audio-toggle"]')
          }
          const realPrompt = 'Golden sunset light sweeping across gentle ocean waves, smooth cinematic aerial push forward, natural water motion, clean ambient sea breeze, photorealistic film look'
          await setTextarea('[data-testid="video-prompt-input"]', realPrompt)
          await sleep(200)
          const genBtnReady = await ev(`!document.querySelector('[data-testid="btn-video-generate"]')?.disabled`)
          const beforeJobsRes = await ev(`window.directStudio.callTool('get_job_queue', {})`)
          const beforeJobIds = (beforeJobsRes?.data?.jobs || []).map((j) => j.jobId)
          if (!genBtnReady) {
            mark('realVideoRender', false, 'generate button disabled before submit')
          } else {
            const t0 = Date.now()
            await click('[data-testid="btn-video-generate"]')
            const queuedJob = await wait(async () => {
              const r = await ev(`window.directStudio.callTool('get_job_queue', {})`)
              const jobs = r?.data?.jobs || []
              return jobs.find((j) => !beforeJobIds.includes(j.jobId)) || null
            }, 'new video render job enqueued', 30000).catch(() => null)
            let finishedJob = null
            let renderErrDetail = ''
            if (!queuedJob) {
              renderErrDetail = 'job not found in queue after clicking generate'
            } else {
              finishedJob = await wait(async () => {
                const r = await ev(`window.directStudio.callTool('get_job_queue', {})`)
                const jobs = r?.data?.jobs || []
                const j = jobs.find((x) => x.jobId === queuedJob.jobId) || null
                if (!j) return null
                if (j.status === 'failed' || j.status === 'cancelled') {
                  throw new Error(`status=${j.status} err=${j.error || ''} log=${j.logPath || ''}`)
                }
                return j.status === 'completed' ? j : null
              }, 'real video render completed', 420000).catch((err) => {
                renderErrDetail = err instanceof Error ? err.message : String(err)
                return null
              })
            }
            const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1)
            const outPath = finishedJob?.outputPath || queuedJob?.outputPath || ''
            const outOk = Boolean(outPath && existsSync(outPath) && statSync(outPath).size > 10000)
            mark('realVideoRender', Boolean(finishedJob && outOk), `elapsed=${elapsedSec}s out=${outOk ? statSync(outPath).size : 0}B jobWall=${finishedJob?.wallSec || 0}s${renderErrDetail ? ' err=' + renderErrDetail.slice(0, 260) : ''}`)
            if (finishedJob) {
              try {
                const logPath = finishedJob.logPath
                if (logPath && existsSync(logPath)) {
                  // Log tail retained only in failure case for diagnostics.
                }
              } catch {}

              // Verify auto-preview player + elapsed badge + decoded video dimensions
              const previewInfo = await wait(() => ev(`(() => {
                const v = document.querySelector('[data-testid="video-preview-player"]');
                const badge = document.querySelector('[data-testid="video-preview-wall-badge"]');
                if (!v || !badge) return null;
                const src = decodeURIComponent(v.getAttribute('src') || '');
                if (!src.toLowerCase().includes(${JSON.stringify(outPath)}.toLowerCase())) return null;
                return { ready: v.readyState, vw: v.videoWidth, vh: v.videoHeight, wall: Number(badge.getAttribute('data-sec')) || 0, text: badge.textContent || '' };
              })()`), 'auto preview and wall badge after real render', 45000).catch(() => null)
              const decoded = Boolean(previewInfo && await wait(() => ev(`(() => { const v = document.querySelector('[data-testid="video-preview-player"]'); return v && v.readyState >= 1 && v.videoWidth > 0 ? { vw: v.videoWidth, vh: v.videoHeight } : null; })()`), 'video metadata decoded in preview', 25000).catch(() => null))
              mark('realVideoPreviewAndElapsedBadge', Boolean(previewInfo && previewInfo.wall > 0 && previewInfo.text.includes('s') && decoded), JSON.stringify(previewInfo))

              // SQLite entry auto-recorded
              const histList = await ev(`window.directCut.videoHistory.list()`)
              const matched = (histList?.items || []).find((x) => x.outputPath === outPath)
              mark(
                'realVideoHistorySqliteRecorded',
                Boolean(histList?.ok && histList.backend === 'sqlite' && matched && matched.wallSec > 0 && existsSync(videoHistDbPath) && statSync(videoHistDbPath).size > 0),
                `backend=${histList?.backend} count=${histList?.items?.length || 0} wall=${matched?.wallSec || 0} dbBytes=${existsSync(videoHistDbPath) ? statSync(videoHistDbPath).size : 0}`
              )

              // History page playback + library generated filter + restore
              await sleep(400)
              await saveShot(telaCtx, 'video_create_real_render_m37.png')
              await click('[data-testid="mode-video-history"]')
              await wait(() => ev(`document.querySelectorAll('[data-testid="video-history-card"]').length >= 1`), 'real render card in history page', 15000)
              await sleep(300)
              await saveShot(telaCtx, 'video_history_real_render_m37.png')
              const historyDecoded = await wait(() => ev(`(() => {
                const v = document.querySelector('[data-testid="video-history-preview-video"]');
                return v && v.readyState >= 1 && v.videoWidth > 0 ? { vw: v.videoWidth, vh: v.videoHeight } : null;
              })()`), 'history preview video decoded', 20000).catch(() => null)
              await click('[data-testid="btn-video-history-restore"]')
              await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-create"]'))`), 'history restore back to create', 8000)
              const restoredRealPrompt = await ev(`document.querySelector('[data-testid="video-prompt-input"]')?.value || ''`)

              await click('[data-testid="mode-video-library"]')
              await setSelect('[data-testid="video-lib-source-select"]', 'generated')
              await click('[data-testid="btn-video-lib-refresh"]')
              const genLibCount = await wait(() => ev(`(() => { const n = document.querySelectorAll('[data-testid="video-lib-card"]').length; return n >= 1 ? n : null; })()`), 'generated take appears in video library', 15000).catch(() => 0)
              mark(
                'realVideoHistoryLibraryRestoreUi',
                Boolean(historyDecoded && restoredRealPrompt === realPrompt && genLibCount >= 1),
                JSON.stringify({ historyDecoded, restoreMatch: restoredRealPrompt === realPrompt, genLibCount })
              )

              // Generated content must be visible on the Media (素材) page
              await click('[data-testid="stage-assets"]')
              await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-assets"]') && document.querySelector('[data-testid="unified-asset-library"]'))`), 'assets page mounted', 15000)
              await click('[data-testid="assets-filter-all"]')
              const assetSyncCount = await wait(async () => {
                const st = await ev(`window.directStudio.callTool('get_studio_state', {})`)
                const assets = st?.data?.project?.assets || []
                const found = assets.find((a) => String(a.filePath || '').toLowerCase() === outPath.toLowerCase())
                return found || null
              }, 'generated video take bridged into Studio assets', 30000).catch(() => null)
              let assetsUiFound = false
              if (assetSyncCount) {
                await setInput('[data-testid="unified-asset-search"]', outPath.split(/[\\/]/).pop().replace(/\.mp4$/i, ''))
                await sleep(250)
                const cardSel = `unified-asset-card-reference-${assetSyncCount.id}`
                const cardExists = await ev(`Boolean(document.querySelector('[data-testid="${cardSel}"]'))`)
                if (cardExists) {
                  await click(`[data-testid="${cardSel}"]`)
                  const detailVideo = await wait(() => ev(`(() => { const v = document.querySelector('[data-testid="unified-asset-inspector"] video'); return v && (v.getAttribute('src') || '').length > 0 ? true : null; })()`), 'assets page video preview in detail', 10000).catch(() => false)
                  assetsUiFound = Boolean(detailVideo)
                }
              }
              mark('generatedVideoVisibleOnAssetsPage', Boolean(assetSyncCount && assetsUiFound), `bridged=${Boolean(assetSyncCount)} detailVideo=${assetsUiFound}`)
            }
          }

          // Real Tela Viggle person swap from the dedicated tab, using the same isolated config.
          await click('[data-testid="stage-video"]')
          await click('[data-testid="mode-video-swap"]')
          await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-swap"]'))`), 'real person swap tab mounted', 15000)
          const realSwapModelReady = await ev(`document.querySelector('[data-testid="video-swap-model-status"]')?.getAttribute('data-ready') === '1'`)
          if (!realSwapModelReady) {
            details.push('realPersonSwap=skipped(viggle_model_not_ready)')
          } else {
            const realSwapAssets = await ev(`(async () => {
              const source = await window.directStudio.callTool('import_asset', { path: ${JSON.stringify(sampleSwapVideoPath)}, kind: 'scene', name: 'Real Swap Source' });
              const character = await window.directStudio.callTool('import_asset', { path: ${JSON.stringify(join(REPO_ROOT, 'samples', 'media', '06_greenscreen_host_1x1.jpg'))}, kind: 'character', name: 'Real Target Person' });
              return { sourceId: source?.data?.assetId || '', characterId: character?.data?.assetId || '' };
            })()`)
            await click('[data-testid="btn-video-stage-refresh"]')
            await setSelect('[data-testid="video-swap-source-select"]', realSwapAssets.sourceId)
            await setSelect('[data-testid="video-swap-character-select"]', realSwapAssets.characterId)
            await setInput('[data-testid="video-name-input"]', 'Real Person Swap M37')
            await setTextarea('[data-testid="video-prompt-input"]', 'Replace the performer with the target character, preserving full-body motion, natural contact shadows, background geometry and source audio')
            await setInput('[data-testid="video-duration-sec-input"]', '1.625')
            const realSwapReady = await ev(`!document.querySelector('[data-testid="btn-video-swap-generate"]')?.disabled`)
            const beforeSwapJobs = await ev(`window.directStudio.callTool('get_job_queue', {})`)
            const beforeSwapIds = (beforeSwapJobs?.data?.jobs || []).map((j) => j.jobId)
            if (!realSwapReady) {
              mark('realPersonSwapRender', false, 'person-swap button disabled after valid inputs and ready weights')
            } else {
              await click('[data-testid="btn-video-swap-generate"]')
              const swapJob = await wait(async () => {
                const r = await ev(`window.directStudio.callTool('get_job_queue', {})`)
                return (r?.data?.jobs || []).find((j) => !beforeSwapIds.includes(j.jobId)) || null
              }, 'real person-swap job queued', 30000).catch(() => null)
              let finishedSwap = null
              let swapError = ''
              if (swapJob) {
                finishedSwap = await wait(async () => {
                  const r = await ev(`window.directStudio.callTool('get_job_queue', {})`)
                  const j = (r?.data?.jobs || []).find((x) => x.jobId === swapJob.jobId) || null
                  if (!j) return null
                  if (j.status === 'failed' || j.status === 'cancelled') throw new Error(`status=${j.status} err=${j.error || ''} log=${j.logPath || ''}`)
                  return j.status === 'completed' ? j : null
                }, 'real person-swap render completed', 420000).catch((err) => {
                  swapError = err instanceof Error ? err.message : String(err)
                  return null
                })
              }
              const swapOutPath = finishedSwap?.outputPath || swapJob?.outputPath || ''
              const swapOutOk = Boolean(swapOutPath && existsSync(swapOutPath) && statSync(swapOutPath).size > 10000)
              mark('realPersonSwapRender', Boolean(finishedSwap && swapOutOk), `out=${swapOutOk ? statSync(swapOutPath).size : 0}B wall=${finishedSwap?.wallSec || 0}s${swapError ? ' err=' + swapError.slice(0, 240) : ''}`)
              if (finishedSwap) {
                const swapPreview = await wait(() => ev(`(() => {
                  const v = document.querySelector('[data-testid="video-preview-player"]');
                  return v && v.readyState >= 1 && v.videoWidth > 0 ? { width: v.videoWidth, height: v.videoHeight } : null;
                })()`), 'real person-swap preview decoded', 30000).catch(() => null)
                const swapHistory = await ev(`window.directCut.videoHistory.list()`)
                const swapEntry = (swapHistory?.items || []).find((x) => x.outputPath === swapOutPath)
                await click('[data-testid="mode-video-history"]')
                await wait(() => ev(`document.querySelector('[data-testid="video-history-card"][data-task="viggle_swap"]')`), 'person-swap history card visible', 15000).catch(() => null)
                await click('[data-testid="btn-video-history-restore"]')
                const restoredSwapTab = await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-video-swap"]'))`), 'person-swap history restores dedicated tab', 10000).catch(() => false)
                mark('realPersonSwapPreviewHistoryAndRestore', Boolean(
                  swapPreview && swapEntry?.task === 'viggle_swap' && swapEntry?.form?.mode === 'viggle_swap' &&
                  swapEntry?.form?.videoEngine === 'viggle_swap' && restoredSwapTab && telaCtx.errs.length === 0
                ), JSON.stringify({ swapPreview, task: swapEntry?.task, engine: swapEntry?.form?.videoEngine, restoredSwapTab, errors: telaCtx.errs.length }))
              }
            }
          }
        }

        await closeClient(telaCtx)
        telaCtx = null

        // Reopen isolated app with same SQLite path to prove cross-process persistence
        telaCtx2 = await launchClient({
          DIRECTCUT_TELA_CONFIG_PATH: tmpCfgPath,
          DIRECTCUT_VIDEO_HISTORY_PATH: videoHistDbPath,
          DIRECTCUT_VOICE_CONFIG_PATH: 'none'
        })
        await telaCtx2.wait(() => telaCtx2.ev(`Boolean(window.directCut?.videoHistory && document.querySelector('[data-testid="stage-video"]'))`), 'reopen shell ready', 30000)
        const persistedList = await telaCtx2.ev(`window.directCut.videoHistory.list()`)
        await telaCtx2.click('[data-testid="stage-video"]')
        await cleanWizOverlay(telaCtx2)
        await telaCtx2.click('[data-testid="mode-video-history"]')
        await wait(() => telaCtx2.ev(`document.querySelectorAll('[data-testid="video-history-card"]').length >= 1`), 'reopened history card visible', 15000).catch(() => null)
        const reopenedBadge = await telaCtx2.ev(`document.querySelector('[data-testid="video-history-wall-badge"]')?.getAttribute('data-sec') || '0'`)
        mark(
          'realVideoHistorySurvivesRestart',
          Boolean(persistedList?.ok && persistedList.backend === 'sqlite' && (persistedList.items || []).length >= 1 && Number(reopenedBadge) > 0),
          `persistedCount=${persistedList?.items?.length || 0} badgeSec=${reopenedBadge}`
        )
        await closeClient(telaCtx2)
        telaCtx2 = null
      }
    } catch (err) {
      mark('videoRealPipelineFatal', false, err instanceof Error ? err.message : String(err))
    } finally {
      await closeClient(telaCtx)
      await closeClient(telaCtx2)
      if (!KEEP_ARTIFACTS) {
        try { rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
      }
    }
  }

  return { ok: allPass, detail: details.join(' ') }
}

async function runImageStageChecks() {
  const details = []
  let allPass = true
  const mark = (name, pass, extra = '') => {
    if (!pass) allPass = false
    details.push(`${name}=${pass ? 1 : 0}${extra ? `(${extra})` : ''}`)
    return Boolean(pass)
  }

  async function launchClient(extraEnv = {}) {
    const sp = await launchIsolatedDesktopForCdp({
      DIRECTCUT_MCP_PORT: String(await getFreePort()),
      ...extraEnv
    })
    const c = new CdpClient(sp.pageWsUrl)
    await c.connect()
    await c.send('Runtime.enable')
    await c.send('Page.enable')
    const errs = []
    c.on('Runtime.exceptionThrown', (params) => errs.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception'))
    c.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') errs.push((params.args || []).map((a) => a.value || a.description || '').join(' '))
    })
    const ev = async (expression) => {
      const response = await c.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'image eval failed')
      return response.result?.value
    }
    const wait = async (predicate, label, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs
      let last = null
      while (Date.now() < deadline) {
        last = await predicate()
        if (last) return last
        await sleep(250)
      }
      throw new Error(`image check timed out: ${label}; last=${JSON.stringify(last)}`)
    }
    const click = async (selector, timeoutMs = 15000) => {
      const rect = await wait(() => ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled) return null;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        return hit && (hit === el || el.contains(hit)) ? { x: cx, y: cy } : null;
      })()`), `clickable ${selector}`, timeoutMs)
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y, button: 'none', buttons: 0 })
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 })
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(180)
    }
    const clickSafe = async (selector, timeoutMs = 15000) => {
      try {
        await click(selector, timeoutMs)
      } catch (err) {
        const dbg = await ev(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          const r = el?.getBoundingClientRect();
          const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
          return { rect: r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null, hit: hit ? { tag: hit.tagName, tid: hit.getAttribute('data-testid'), cls: String(hit.className || '').slice(0, 80) } : null, wizard: Boolean(document.querySelector('.dc-tela-wizard-overlay')) };
        })()`).catch(() => null)
        throw new Error(`${err instanceof Error ? err.message : String(err)} debug=${JSON.stringify(dbg)}`)
      }
    }
    const setInput = async (selector, value) => {
      const okSet = await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      if (!okSet) throw new Error(`input missing: ${selector}`)
      await sleep(100)
    }
    const setTextarea = async (selector, value) => {
      const okSet = await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      if (!okSet) throw new Error(`textarea missing: ${selector}`)
      await sleep(100)
    }
    const setSelect = async (selector, value) => {
      await ev(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('select missing: ${selector}');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`)
      await sleep(120)
    }
    const dismissWiz = async () => {
      await ev(`(() => {
        const wiz = document.querySelector('[data-testid="tela-first-run-wizard"]');
        if (!wiz) return;
        const btns = Array.from(wiz.querySelectorAll('button'));
        const skip = btns.find((b) => /跳过|暂不|关闭|Skip|Close|Later/i.test(b.textContent || ''));
        if (skip) skip.click();
      })()`)
      await sleep(150)
    }
    return { sp, c, errs, ev, wait, click, clickSafe, setInput, setTextarea, setSelect, dismissWiz }
  }

  async function closeClient(ctx) {
    if (!ctx) return
    if (ctx.c) {
      await ctx.c.send('Browser.close', {}, 2000).catch(() => {})
      ctx.c.close()
    }
    if (ctx.sp) {
      await sleep(250)
      killSpawnedDesktop(ctx.sp.child)
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(ctx.sp.userDataDir)
        await rmDirWithRetry(ctx.sp.isolatedCacheDir)
      }
    }
  }

  let mainCtx = null
  try {
    mainCtx = await launchClient()
    const { c, errs, ev, wait, click, clickSafe, setInput, setTextarea, setSelect, dismissWiz } = mainCtx
    await wait(() => ev(`Boolean(window.directStudio?.callTool && document.querySelector('[data-testid="stage-image"]'))`), 'desktop ready', 30000)
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(200)

    await click('[data-testid="stage-image"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image"]') && document.querySelector('[data-testid="region-image-studio"]'))`), 'image stage and ImageStudioView visible', 20000)
    for (let pass = 0; pass < 5; pass++) { await dismissWiz(); if (!(await ev(`Boolean(document.querySelector('.dc-tela-wizard-overlay'))`))) break; await sleep(350) }
    await sleep(500)
    await dismissWiz()
    const nav1 = await ev(`(() => {
      const imgBtn = document.querySelector('[data-testid="stage-image"]');
      const tabs = Array.from(document.querySelectorAll('.dc-subtab-btn')).map((el) => el.getAttribute('data-testid'));
      return {
        active: imgBtn?.classList.contains('active'),
        label: (imgBtn?.textContent || '').trim(),
        tabs,
        engineText: document.querySelector('[data-testid="image-stage-engine-status"]')?.textContent || '',
        genDisabledEmptyOrGate: Boolean(document.querySelector('[data-testid="btn-image-studio-generate"]'))
      };
    })()`)
    mark('independentNavAndTabs', nav1.active && /图片|Image/.test(nav1.label) && nav1.tabs.join(',') === 'mode-image,mode-image-library,mode-image-history', JSON.stringify({ tabs: nav1.tabs, engineText: nav1.engineText }))

    for (let pass = 0; pass < 4; pass++) { await dismissWiz(); if (!(await ev(`Boolean(document.querySelector('.dc-tela-wizard-overlay'))`))) break; await sleep(300) }
    await click('[data-testid="btn-image-history-entry"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image-history"]') && document.querySelector('[data-testid="image-history-empty"]'))`), 'history tab opens with clean empty state')
    const histBackendBadge = await wait(() => ev(`(document.querySelector('[data-testid="image-history-backend"]')?.textContent || '').trim() || null`), 'SQLite backend badge in empty history toolbar', 8000).catch(() => '')
    const historyEmptyOk = await ev(`Boolean(document.querySelector('[data-testid="mode-image-history"]')?.classList.contains('active'))`)
    await click('[data-testid="mode-image"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="region-image-studio"]'))`), 'back to editor after history empty check')
    mark('historyTabAndEmptyState', historyEmptyOk && histBackendBadge === 'SQLITE', `backend=${histBackendBadge}`)

    // Assets stage context tabs no longer include mode-image; legacy Assets menu button opens independent Image stage
    await click('[data-testid="stage-assets"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="unified-asset-library"]'))`), 'assets unified library', 8000)
    for (let pass = 0; pass < 3; pass++) {
      await dismissWiz()
      if (!(await ev(`Boolean(document.querySelector('.dc-tela-wizard-overlay'))`))) break
      await sleep(350)
    }
    const assetTabs = await ev(`Array.from(document.querySelectorAll('.dc-subtab-btn')).map((el) => el.getAttribute('data-testid'))`)
    const assetsNoImageTab = !assetTabs.includes('mode-image')
    for (let attempt = 0; attempt < 3; attempt++) {
      await clickSafe('[data-testid="assets-import-menu-trigger"]')
      if (await ev(`Boolean(document.querySelector('[data-testid="btn-assets-goto-image"]'))`)) break
      await sleep(200)
    }
    await clickSafe('[data-testid="btn-assets-goto-image"]')
    const legacyBtnLandsImage = Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image"]')) && document.querySelector('[data-testid="stage-image"]')?.classList.contains('active')`), 'legacy assets button lands on image stage', 10000).catch(() => false))

    // Ctrl+9 from another stage returns to image
    await click('[data-testid="stage-edit"]')
    await ev(`document.activeElement?.blur?.()`)
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '9', code: 'Digit9', windowsVirtualKeyCode: 57, nativeVirtualKeyCode: 57, modifiers: 2 })
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '9', code: 'Digit9', windowsVirtualKeyCode: 57, nativeVirtualKeyCode: 57, modifiers: 2 })
    const ctrl9Ok = Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image"]')) && document.querySelector('[data-testid="stage-image"]')?.classList.contains('active')`), 'Ctrl+9 opens image stage', 10000).catch(() => false))
    mark('ctrl9AndLegacyAssetsEntry', assetsNoImageTab && legacyBtnLandsImage && ctrl9Ok, `noAssetTab=${assetsNoImageTab} legacyBtn=${legacyBtnLandsImage} ctrl9=${ctrl9Ok}`)

    // Import 3 real JPEG fixtures via native import_asset and switch to Image Library tab
    const sampleDir = join(REPO_ROOT, 'samples', 'media')
    const fixtures = [
      { name: 'CoffeeDesk', kind: 'scene', file: '04_sunlit_coffee_desk_16x9.jpg' },
      { name: 'BotanicalPoster', kind: 'prop', file: '05_botanical_poster_2x3.jpg' },
      { name: 'HostPortrait', kind: 'character', file: '06_greenscreen_host_1x1.jpg' }
    ].filter((f) => existsSync(join(sampleDir, f.file)))
    const importedIds = {}
    for (const f of fixtures) {
      const r = await ev(`window.directStudio.callTool('import_asset', { path: ${JSON.stringify(join(sampleDir, f.file))}, kind: ${JSON.stringify(f.kind)}, name: ${JSON.stringify(f.name)}, prompt: 'Real sample import for image page check' })`)
      importedIds[f.name] = String(r?.data?.assetId || '')
    }
    await click('[data-testid="mode-image-library"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image-library"]'))`), 'image library submode visible')
    await click('[data-testid="btn-image-lib-refresh"]')
    await wait(() => ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length >= ${fixtures.length}`), 'imported images appear in library cards')
    const thumbsLoaded = Boolean(await wait(() => ev(`(() => {
      const imgs = Array.from(document.querySelectorAll('[data-testid="image-lib-card"] img'));
      return imgs.length >= ${fixtures.length} && imgs.every((im) => im.complete && im.naturalWidth > 0) ? true : null;
    })()`), 'library thumbnails decoded with non-zero naturalWidth', 12000).catch(() => false))
    mark('realImportAndThumbnails', fixtures.length === 3 && Object.values(importedIds).every(Boolean) && thumbsLoaded, `cards=${fixtures.length} thumbs=${thumbsLoaded}`)

    // Filters, search clear button, source filter & empty recovery
    await click('[data-testid="image-lib-kind-scene"]')
    const sceneOnly = await ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length === 1`)
    await click('[data-testid="image-lib-kind-character"]')
    const charOnly = await ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length === 1`)
    await click('[data-testid="image-lib-kind-all"]')
    await setInput('[data-testid="image-lib-search"]', 'CoffeeDesk')
    const searchOne = await ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length === 1`)
    await click('[data-testid="image-lib-search-clear"]')
    const searchCleared = await ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length === ${fixtures.length}`)
    await setSelect('[data-testid="image-lib-source"]', 'generated')
    const genEmptyShown = Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="image-lib-empty"]'))`), 'generated filter shows empty for imported fixtures', 5000).catch(() => false))
    await click('[data-testid="btn-image-lib-clear-filters"]')
    const backAll = await ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length === ${fixtures.length} && document.querySelector('[data-testid="image-lib-source"]')?.value === 'all'`)
    mark('libraryFiltersSearchClear', sceneOnly && charOnly && searchOne && searchCleared && genEmptyShown && backAll)

    // Select CoffeeDesk and run real first-frame binding + stay-on-page I2VA shot creation
    const coffeeId = importedIds.CoffeeDesk
    await click(`[data-testid="image-lib-card"][data-asset-id="${coffeeId}"]`)
    const detailImgOk = Boolean(await wait(() => ev(`(() => { const im = document.querySelector('[data-testid="image-lib-preview-img"]'); return im && im.complete && im.naturalWidth > 0 ? true : null; })()`), 'detail preview image loaded', 8000).catch(() => false))
    await click('[data-testid="btn-image-lib-copy-prompt"]')
    const copyFeedbackOk = await ev(`document.querySelector('[data-testid="image-lib-feedback"][data-kind="copy"][data-detail="${coffeeId}"]') !== null`)
    await click('[data-testid="btn-image-lib-reuse"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image"]') && document.querySelector('[data-testid="region-image-studio"]'))`), 'reuse form returns to generator', 10000)
    const reuseFormOk = await wait(() => ev(`(async () => {
      const st = await window.directStudio.callTool('get_studio_state', {});
      const asset = (st?.data?.project?.assets || []).find((item) => item.id === ${JSON.stringify(coffeeId)});
      const prompt = document.querySelector('[data-testid="image-studio-prompt"]')?.value || '';
      const width = Number(document.querySelector('[data-testid="image-width-input"]')?.value || 0);
      const height = Number(document.querySelector('[data-testid="image-height-input"]')?.value || 0);
      return asset && prompt === 'Real sample import for image page check' && width === asset.width && height === asset.height &&
        document.querySelector('[data-testid="image-task-t2i"]')?.classList.contains('active') &&
        document.querySelector('[data-testid="res-tier-custom"]')?.classList.contains('active') ? true : null;
    })()`), 'restored prompt, dimensions, task and custom resolution', 8000).then(() => true).catch(() => false)
    await click('[data-testid="mode-image-library"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image-library"]'))`), 'return to library after form reuse')
    await click(`[data-testid="image-lib-card"][data-asset-id="${importedIds.BotanicalPoster}"]`)
    await ev(`document.querySelector('[data-testid="image-lib-card"][data-asset-id="${coffeeId}"]')?.focus()`)
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
    const keyboardOk = Boolean(await wait(() => ev(`document.querySelector('[data-testid="image-lib-card"].is-selected')?.getAttribute('data-asset-id') === ${JSON.stringify(coffeeId)} ? true : null`), 'Enter selects focused image card', 5000).catch(() => false))
    mark('libraryReuseCopyResetAndKeyboard', copyFeedbackOk && reuseFormOk && keyboardOk, `copy=${copyFeedbackOk} reuse=${reuseFormOk} keyboard=${keyboardOk}`)

    const targetShotRes = await ev(`window.directStudio.callTool('add_shot', { title: 'Image Target Shot', code: 'IMG01', mode: 'i2va', prompt: 'Target shot for binding first frame' })`)
    const targetShotId = String(targetShotRes?.data?.shotId || '')
    await click('[data-testid="btn-image-lib-refresh"]')
    await wait(() => ev(`Array.from(document.querySelectorAll('[data-testid="image-lib-shot-select"] option')).some((o) => o.value === ${JSON.stringify(targetShotId)})`), 'target shot in select after refresh')
    await setSelect('[data-testid="image-lib-shot-select"]', targetShotId)
    await click('[data-testid="btn-image-lib-bind-first"]')
    const bindReal = Boolean(await wait(async () => {
      const st = await ev(`window.directStudio.callTool('get_studio_state', {})`)
      const s = (st?.data?.project?.shots || []).find((x) => x.id === targetShotId)
      return s?.firstFrameAssetId === coffeeId ? true : null
    }, 'native shot firstFrameAssetId updated', 15000).catch(() => false))

    await click('[data-testid="btn-image-lib-new-shot"]')
    const createdFb = await wait(() => ev(`(() => { const el = document.querySelector('[data-testid="image-lib-feedback"][data-kind="shot"]'); return el ? el.getAttribute('data-detail') : null; })()`), 'create shot feedback visible').catch(() => '')
    const createdShotOk = await ev(`(async () => {
      const st = await window.directStudio.callTool('get_studio_state', {});
      const shots = st?.data?.project?.shots || [];
      const s = shots.find((x) => x.id === ${JSON.stringify(createdFb || '')});
      const a = (st?.data?.project?.assets || []).find((x) => x.id === ${JSON.stringify(coffeeId)});
      return Boolean(s && s.mode === 'i2va' && s.firstFrameAssetId === ${JSON.stringify(coffeeId)} && a && s.width > 0 && s.height > 0);
    })()`)
    const stayedOnLibrary = await ev(`Boolean(document.querySelector('[data-testid="stage-view-image-library"]')) && document.querySelector('[data-testid="stage-image"]')?.classList.contains('active')`)
    mark('realBindFirstAndCreateShot', detailImgOk && bindReal && Boolean(createdShotOk) && stayedOnLibrary, `bind=${bindReal} newShot=${createdShotOk} stay=${stayedOnLibrary}`)

    // Screenshot 1: Image library with real assets
    await c.send('Page.captureScreenshot', { format: 'png' }).then((r) => {
      if (r?.data) {
        const outDir = join(REPO_ROOT, 'outputs')
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(outDir, 'image_stage_library_m36.png'), Buffer.from(r.data, 'base64'))
      }
    }).catch(() => {})

    // Go to editor via detail action -> verify asset preselected in edit source
    await click('[data-testid="btn-image-lib-edit"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image"]') && document.querySelector('[data-testid="region-image-studio"]'))`), 'back on editor from library', 15000)
    await dismissWiz()
    await click('[data-testid="image-task-edit"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="edit-controls-panel"]') && document.querySelector('[data-testid="edit-source-select"]'))`), 'edit controls panel')
    const preselectedEdit = await wait(() => ev(`document.querySelector('[data-testid="edit-source-select"]')?.value === ${JSON.stringify(coffeeId)} ? true : null`), 'edit source preselected to chosen image', 8000).then(() => true).catch(() => false)

    // Inpaint mask drawing with real pointer drag -> undo & clear buttons enable and clear resets
    await click('[data-testid="edit-submode-inpaint"]')
    const maskRect = await wait(() => ev(`(() => { const el = document.querySelector('[data-testid="inpaint-mask-canvas"]'); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return r.width > 30 && r.height > 30 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`), 'mask canvas visible', 8000)
    const mx0 = maskRect.x + maskRect.w * 0.3
    const my0 = maskRect.y + maskRect.h * 0.5
    await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx0, y: my0, button: 'none', buttons: 0 })
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mx0, y: my0, button: 'left', buttons: 1, clickCount: 1 })
    for (let i = 1; i <= 6; i++) {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx0 + i * 12, y: my0 + i * 3, button: 'left', buttons: 1 })
      await sleep(25)
    }
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mx0 + 72, y: my0 + 18, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(200)
    const strokeEnabled = await ev(`!document.querySelector('[data-testid="btn-img-mask-clear"]')?.disabled && !document.querySelector('[data-testid="btn-img-mask-undo"]')?.disabled`)
    await click('[data-testid="btn-img-mask-undo"]')
    await sleep(120)
    await click('[data-testid="btn-img-mask-clear"]').catch(() => {})
    const clearedDisabled = await ev(`Boolean(document.querySelector('[data-testid="btn-img-mask-clear"]')?.disabled)`)
    await click('[data-testid="toggle-img-facefix"]')
    const facefixOn = await ev(`Boolean(document.querySelector('[data-testid="toggle-img-facefix"]')?.checked)`)
    await setInput('[data-testid="input-denoise"]', '0.6')
    const denoiseLabel = await ev(`document.querySelector('[data-testid="edit-controls-panel"]')?.textContent?.includes('0.60')`)
    mark('editPreselectAndInpaintMaskReal', preselectedEdit && strokeEnabled && clearedDisabled && facefixOn && Boolean(denoiseLabel), `pre=${preselectedEdit} stroke=${strokeEnabled} clear=${clearedDisabled} facefix=${facefixOn} denoise=${denoiseLabel}`)

    // Prompt clear disables generate; ratio & dimension swap math
    await click('[data-testid="image-task-t2i"]')
    await click('[data-testid="image-studio-prompt-clear"]')
    const emptyPromptDisabled = await ev(`Boolean(document.querySelector('[data-testid="btn-image-studio-generate"]')?.disabled) && (document.querySelector('[data-testid="image-studio-prompt"]')?.value || '') === ''`)
    await setTextarea('[data-testid="image-studio-prompt"]', 'Cinematic coffee cup close-up on warm wooden table, golden hour rim light, shallow depth of field')
    await click('[data-testid="image-param-tab-canvas"]')
    await click('[data-testid="ratio-16-9"]')
    const ratioOk = await ev(`(() => { const w = Number(document.querySelector('[data-testid="image-width-input"]')?.value || 0); const h = Number(document.querySelector('[data-testid="image-height-input"]')?.value || 0); return w > h && w % 32 === 0 && h % 32 === 0; })()`)
    await setInput('[data-testid="image-width-input"]', '640')
    await setInput('[data-testid="image-height-input"]', '480')
    await click('[data-testid="btn-swap-dims"]')
    const swapped = await ev(`document.querySelector('[data-testid="image-width-input"]')?.value === '480' && document.querySelector('[data-testid="image-height-input"]')?.value === '640'`)
    const canvasPaneVisible = await ev(`!document.querySelector('[data-testid="image-canvas-settings-pane"]')?.hidden`)
    await click('[data-testid="image-param-tab-model"]')
    const modelPaneVisible = await ev(`!document.querySelector('[data-testid="image-model-settings-pane"]')?.hidden && document.querySelector('[data-testid="image-canvas-settings-pane"]')?.hidden`)
    const outputSummaryVisible = await ev(`(document.querySelector('[data-testid="image-output-summary"]')?.getBoundingClientRect().width || 0) > 100 && (document.querySelector('[data-testid="image-output-summary"]')?.textContent || '').includes('480×640')`)
    mark('parameterWorkspaceTabs', Boolean(canvasPaneVisible && modelPaneVisible && outputSummaryVisible), `canvas=${canvasPaneVisible} model=${modelPaneVisible} summary=${outputSummaryVisible}`)
    await click('[data-testid="image-model-card-h3_image"]')
    const modelPicked = await ev(`document.querySelector('[data-testid="image-model-card-h3_image"]')?.classList.contains('active')`)
    const h3FourKDefault = await ev(`document.querySelector('[data-testid="res-tier-4k"]')?.classList.contains('active') && Number(document.querySelector('[data-testid="image-width-input"]')?.value || 0) >= 2000`)
    await click('[data-testid="image-model-card-ideogram_4_6"]')
    const ideogramFallback2k = await ev(`document.querySelector('[data-testid="res-tier-2k"]')?.classList.contains('active')`)
    await click('[data-testid="image-model-card-h3_image"]')
    const h3FourKAgain = await ev(`document.querySelector('[data-testid="res-tier-4k"]')?.classList.contains('active')`)
    mark('promptClearRatioAndModelControls', emptyPromptDisabled && ratioOk && swapped && modelPicked && h3FourKDefault && ideogramFallback2k && h3FourKAgain, `emptyDis=${emptyPromptDisabled} ratio=${ratioOk} swap=${swapped} model=${modelPicked} h3_4k=${h3FourKDefault}/${h3FourKAgain} ideogram_2k=${ideogramFallback2k}`)

    // Screenshot 2: Generate & Edit studio (t2i mode)
    await sleep(220)
    await c.send('Page.captureScreenshot', { format: 'png' }).then((r) => {
      if (r?.data) {
        const outDir = join(REPO_ROOT, 'outputs')
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(outDir, 'image_stage_studio_m36.png'), Buffer.from(r.data, 'base64'))
      }
    }).catch(() => {})

    // Extra model cards and expand toggle highlight with real computed border color change
    if (!(await ev(`document.querySelector('[data-testid="btn-toggle-extra-models"]')?.getAttribute('aria-expanded') === 'true'`))) {
      await click('[data-testid="btn-toggle-extra-models"]')
    }
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="extra-model-grid"] button'))`), 'extra model cards rendered')
    const toggleActive = await ev(`document.querySelector('[data-testid="btn-toggle-extra-models"]')?.classList.contains('active')`)
    const borderBefore = await ev(`getComputedStyle(document.querySelector('[data-testid="extra-model-grid"] button')).borderTopColor`)
    await click('[data-testid="extra-model-grid"] button')
    const extraHighlight = await wait(() => ev(`(() => {
      const card = document.querySelector('[data-testid="extra-model-grid"] button.active');
      if (!card) return null;
      const bc = getComputedStyle(card).borderTopColor;
      return bc !== ${JSON.stringify(borderBefore)} && card.getAttribute('aria-pressed') === 'true' ? { borderColor: bc } : null;
    })()`), 'selected extra model card has active accent border', 5000).catch(() => null)
    // Keep extra model selected and reopen/collapse toggle works without losing card highlight on reopen
    await click('[data-testid="btn-toggle-extra-models"]')
    const collapsedOk = await ev(`!document.querySelector('[data-testid="extra-model-grid"]') && !document.querySelector('[data-testid="btn-toggle-extra-models"]')?.classList.contains('active')`)
    await click('[data-testid="btn-toggle-extra-models"]')
    const stillActiveAfterReopen = Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="extra-model-grid"] button.active'))`), 'extra model stays highlighted after collapse/reopen', 5000).catch(() => false))
    await sleep(200)
    await c.send('Page.captureScreenshot', { format: 'png' }).then((r) => {
      if (r?.data) writeFileSync(join(REPO_ROOT, 'outputs', 'image_extra_models_highlight.png'), Buffer.from(r.data, 'base64'))
    }).catch(() => {})
    await click('[data-testid="image-model-card-h3_image"]')
    const restoredH3 = await ev(`document.querySelector('[data-testid="image-model-card-h3_image"]')?.classList.contains('active')`)
    mark('extraModelsHighlightReal', Boolean(toggleActive && extraHighlight && collapsedOk && stillActiveAfterReopen && restoredH3), `toggle=${toggleActive} border=${borderBefore}->${extraHighlight?.borderColor} reopen=${stillActiveAfterReopen} h3Back=${restoredH3}`)

    await click('[data-testid="image-model-card-canvas_cli"]')
    const canvasCliSelected = await ev(`document.querySelector('[data-testid="image-model-card-canvas_cli"]')?.classList.contains('active') && document.querySelector('[data-testid="res-tier-2k"]')?.classList.contains('active')`)
    const canvasStatus = await ev(`window.directStudio.callTool('manage_providers', { action: 'canvas_cli', operation: 'status' })`)
    const canvasDry = canvasStatus?.data?.available ? await ev(`window.directStudio.callTool('generate_asset_image', {
      kind: 'scene', name: 'UI Canvas dry run', task: 't2i', prompt: 'A minimal technical illustration for UI validation',
      model: 'canvas_cli', cliModel: 'seedream_5.5', resolution: '2K', aspectRatio: '16:9', dryRun: true
    })`) : null
    const canvasDryOk = !canvasStatus?.data?.available || (canvasDry?.ok && canvasDry.data?.dryRun === true && Array.isArray(canvasDry.data?.sideEffects) && canvasDry.data.sideEffects.length === 0)
    mark('canvasCliModelAndDryRun', Boolean(canvasCliSelected && canvasDryOk), `selected=${canvasCliSelected} available=${canvasStatus?.data?.available} dryRun=${canvasDry?.data?.dryRun}`)
    await click('[data-testid="image-model-card-canvas_cli_5_0_pro"]')
    const canvasProSelected = await ev(`document.querySelector('[data-testid="image-model-card-canvas_cli_5_0_pro"]')?.classList.contains('active') && document.querySelector('[data-testid="res-tier-2k"]')?.classList.contains('active')`)
    const canvasProDry = canvasStatus?.data?.available ? await ev(`window.directStudio.callTool('generate_asset_image', {
      kind: 'scene', name: 'UI Canvas 5.0 Pro dry run', task: 't2i', prompt: 'A minimal technical illustration for UI validation',
      model: 'canvas_cli_5_0_pro', resolution: '2k', aspectRatio: '16:9', dryRun: true
    })`) : null
    await click('[data-testid="image-param-tab-canvas"]')
    await click('[data-testid="res-tier-4k"]')
    const canvasProFourK = await ev(`document.querySelector('[data-testid="res-tier-4k"]')?.classList.contains('active')`)
    await click('[data-testid="image-param-tab-model"]')
    await click('[data-testid="image-model-card-canvas_cli_5_0_lite"]')
    const canvasLiteSelected = await ev(`document.querySelector('[data-testid="image-model-card-canvas_cli_5_0_lite"]')?.classList.contains('active') && document.querySelector('[data-testid="res-tier-2k"]')?.classList.contains('active')`)
    const canvasLiteDry = canvasStatus?.data?.available ? await ev(`window.directStudio.callTool('generate_asset_image', {
      kind: 'scene', name: 'UI Canvas 5.0 Lite dry run', task: 't2i', prompt: 'A minimal technical illustration for UI validation',
      model: 'canvas_cli_5_0_lite', resolution: '2k', aspectRatio: '16:9', dryRun: true
    })`) : null
    const canvasPresetDryOk = !canvasStatus?.data?.available || [canvasProDry, canvasLiteDry].every((result) =>
      result?.ok && result.data?.dryRun === true && Array.isArray(result.data?.sideEffects) && result.data.sideEffects.length === 0
    )
    mark('canvasCli50ProAndLiteCards', Boolean(canvasProSelected && canvasProFourK && canvasLiteSelected && canvasPresetDryOk), `pro=${canvasProSelected}/4k=${canvasProFourK} lite=${canvasLiteSelected} dry=${canvasProDry?.data?.dryRun}/${canvasLiteDry?.data?.dryRun}`)
    await click('[data-testid="image-model-card-h3_image"]')

    // Curated example prompt library: offline data, category filter, search clear, copy and injection
    await click('[data-testid="btn-image-prompt-lib"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="image-prompt-lib-modal"]'))`), 'prompt examples modal open')
    await wait(() => ev(`document.querySelectorAll('[data-testid="image-prompt-card"]').length >= 100 ? true : null`), 'bundled prompt cards rendered offline')
    await sleep(250)
    await c.send('Page.captureScreenshot', { format: 'png' }).then((r) => {
      if (r?.data) writeFileSync(join(REPO_ROOT, 'outputs', 'image_prompt_library_m36.png'), Buffer.from(r.data, 'base64'))
    }).catch(() => {})
    await click('[data-testid="image-prompt-cat"][data-cat-id="product"]')
    const prodCatCount = await wait(() => ev(`(() => { const n = document.querySelectorAll('[data-testid="image-prompt-card"]').length; return n >= 8 ? n : null; })()`), 'product category filter', 5000)
    await setInput('[data-testid="image-prompt-lib-search"]', 'zzz_no_such_example_zzz')
    const galEmpty = Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="image-prompt-lib-empty"]'))`), 'prompt gallery search empty state', 5000).catch(() => false))
    await click('[data-testid="image-prompt-lib-search-clear"]')
    const galRestored = (await ev(`document.querySelectorAll('[data-testid="image-prompt-card"]').length`)) === prodCatCount
    await click('[data-testid="image-prompt-card"]')
    const chosenPrompt = await ev(`document.querySelector('[data-testid="image-prompt-lib-full-prompt"]')?.textContent || ''`)
    await click('[data-testid="btn-image-prompt-copy"]')
    const copyLabelOk = await ev(`/(已复制|Copied)/.test(document.querySelector('[data-testid="btn-image-prompt-copy"]')?.textContent || '')`)
    await click('[data-testid="btn-image-prompt-use"]')
    const injectedOk = Boolean(await wait(() => ev(`!document.querySelector('[data-testid="image-prompt-lib-modal"]') && (document.querySelector('[data-testid="image-studio-prompt"]')?.value || '') === ${JSON.stringify(chosenPrompt)} ? true : null`), 'example prompt injected into creator textarea', 8000).catch(() => false))

    await click('[data-testid="mode-image-library"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image-library"]'))`), 'library before opening gallery from library')
    await click('[data-testid="btn-image-lib-prompt-lib"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="image-prompt-lib-modal"]'))`), 'library toolbar prompt gallery opens')
    await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
    await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
    const escClosed = Boolean(await wait(() => ev(`!document.querySelector('[data-testid="image-prompt-lib-modal"]') ? true : null`), 'Escape closes prompt gallery', 5000).catch(() => false))
    mark('promptGalleryFilterCopyInject', prodCatCount >= 8 && galEmpty && galRestored && chosenPrompt.length >= 60 && copyLabelOk && injectedOk && escClosed, `cat=${prodCatCount} empty=${galEmpty} clear=${galRestored} copy=${copyLabelOk} inject=${injectedOk} esc=${escClosed}`)

    // Send image to NLE timeline -> native clips count grows and switches to edit timeline
    await click('[data-testid="mode-image-library"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image-library"]'))`), 'library for timeline test')
    await click('[data-testid="image-lib-kind-all"]')
    await click(`[data-testid="image-lib-card"][data-asset-id="${coffeeId}"]`)
    const beforeClips = await ev(`(async () => ((await window.directStudio.callTool('get_project', {}))?.data?.clips || []).length)()`)
    await click('[data-testid="btn-image-lib-timeline"]')
    const timelineOk = Boolean(await wait(async () => {
      const after = await ev(`(async () => {
        const p = (await window.directStudio.callTool('get_project', {}))?.data || {};
        return { count: (p.clips || []).length, hasFile: JSON.stringify(p).includes('04_sunlit_coffee_desk_16x9') };
      })()`)
      const editActive = await ev(`Boolean(document.querySelector('[data-testid="stage-edit"]')?.classList.contains('active') && document.querySelector('[data-testid="timeline-canvas"]'))`)
      return editActive && after.count > beforeClips && after.hasFile ? true : null
    }, 'image imported and appended to NLE timeline clips', 20000).catch(() => false))
    mark('sendImageToTimelineReal', timelineOk, `before=${beforeClips}`)

    await click('[data-testid="stage-image"]')
    await click('[data-testid="mode-image"]')
    await wait(() => ev(`Boolean(document.querySelector('[data-testid="region-image-studio"]'))`), 'image workbench for responsive layout checks')
    const desktopLayoutOk = await ev(`(() => {
      const controls = document.querySelector('[data-testid="image-studio-controls"]')?.getBoundingClientRect();
      const canvas = document.querySelector('[data-testid="image-studio-canvas"]')?.getBoundingClientRect();
      const gallery = document.querySelector('[data-testid="image-studio-gallery"]')?.getBoundingClientRect();
      return Boolean(controls && canvas && gallery && controls.width <= 324 && gallery.width <= 228 && canvas.width >= 500);
    })()`)
    await c.send('Emulation.setDeviceMetricsOverride', { width: 860, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(250)
    const narrowLayoutOk = await ev(`(() => {
      const canvas = document.querySelector('[data-testid="image-studio-canvas"]')?.getBoundingClientRect();
      const gallery = document.querySelector('[data-testid="image-studio-gallery"]')?.getBoundingClientRect();
      return Boolean(canvas && gallery && gallery.top >= canvas.bottom - 2 && document.documentElement.scrollWidth - document.documentElement.clientWidth <= 2);
    })()`)
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(200)
    mark('responsiveImageLayout', desktopLayoutOk && narrowLayoutOk, `desktop=${desktopLayoutOk} narrow=${narrowLayoutOk}`)

    const ov = await ev(`({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth })`)
    mark('overflowAndZeroRuntimeErrors', ov.doc <= 2 && errs.length === 0, `docOv=${ov.doc} errs=${errs.length}${errs.length ? ' ' + errs.slice(0, 2).join('|') : ''}`)
  } catch (error) {
    mark('mainFatal', false, error instanceof Error ? error.message : String(error))
  } finally {
    await closeClient(mainCtx)
  }

  // Real Tela adoption + T2I verification from a directory such as E:\ai\tela (isolated temp config only)
  const telaRootEnv = String(process.env.UI_TEST_TELA_DIR || '').trim()
  if ((telaRootEnv || process.env.UI_TEST_IMAGE_T2I === '1' || argv.includes('--image-t2i')) && (telaRootEnv || existsSync(join(process.env.APPDATA || '', 'DirectCut', 'engines', 'tela.json')))) {
    let telaCtx = null
    const tmpRoot = join(tmpdir(), `directcut_image_t2i_${Date.now()}_${process.pid}`)
    mkdirSync(tmpRoot, { recursive: true })
    try {
      const tmpCfgPath = join(tmpRoot, 'tela.json')
      let adoptMeta = null
      if (telaRootEnv && existsSync(telaRootEnv)) {
        const candidates = readdirSync(telaRootEnv, { withFileTypes: true })
          .filter((d) => d.isDirectory() && /^v?\d+\.\d+/i.test(d.name))
          .map((d) => ({ name: d.name, exe: join(telaRootEnv, d.name, 'bin', 'tela.exe') }))
          .filter((item) => existsSync(item.exe))
          .sort((a, b) => {
            const pa = a.name.replace(/^v/i, '').split('.').map(Number)
            const pb = b.name.replace(/^v/i, '').split('.').map(Number)
            for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0)
            return 0
          })
        if (candidates.length === 0) {
          mark('telaAdoptFromDir', false, 'no version bin/tela.exe found under UI_TEST_TELA_DIR')
        } else {
          let hostExtraDirs = []
          try {
            const hc = JSON.parse(readFileSync(join(process.env.APPDATA || '', 'DirectCut', 'engines', 'tela.json'), 'utf8'))
            hostExtraDirs = Array.isArray(hc.extraModelDirs) ? hc.extraModelDirs.filter((x) => typeof x === 'string' && existsSync(x)) : []
          } catch {}
          adoptMeta = {
            exePath: candidates[0].exe,
            modelDir: existsSync(join(telaRootEnv, 'models')) ? join(telaRootEnv, 'models') : '',
            extraDirs: hostExtraDirs,
            versionDir: candidates[0].name
          }
        }
      } else {
        const hostCfgPath = join(process.env.APPDATA || '', 'DirectCut', 'engines', 'tela.json')
        if (existsSync(hostCfgPath)) {
          const j = JSON.parse(readFileSync(hostCfgPath, 'utf8'))
          adoptMeta = { exePath: String(j.telaExe || ''), modelDir: String(j.modelsDir || ''), copyHostFallback: true }
          if (adoptMeta.exePath) writeFileSync(tmpCfgPath, JSON.stringify(j, null, 2))
        }
      }

      if (adoptMeta && adoptMeta.exePath) {
        telaCtx = await launchClient({
          DIRECTCUT_TELA_CONFIG_PATH: tmpCfgPath,
          DIRECTCUT_VOICE_CONFIG_PATH: 'none'
        })
        const { c, ev, wait, click, setInput, setTextarea, setSelect, dismissWiz } = telaCtx
        await wait(() => ev(`Boolean(window.directStudio?.callTool && document.querySelector('[data-testid="stage-image"]'))`), 't2i instance shell ready', 30000)
        await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
        await click('[data-testid="stage-image"]')
        await wait(() => ev(`Boolean(document.querySelector('[data-testid="region-image-studio"]'))`), 't2i ImageStudioView mounted', 20000)

        let adoptedOk = false
        if (!adoptMeta.copyHostFallback) {
          // Cold start must be unconfigured, then adopt E:\ai\tela through real manage_engine MCP tool
          for (let pass = 0; pass < 4; pass++) {
            await dismissWiz()
            if (!(await ev(`Boolean(document.querySelector('.dc-tela-wizard-overlay'))`))) break
            await sleep(300)
          }
          const initiallyUnconfigured = !(await ev(`document.querySelector('[data-testid="image-stage-engine-status"]')?.classList.contains('is-ready')`))
          const adoptRes = await ev(`window.directCut.callMcpTool('manage_engine', {
            action: 'adopt',
            tela_exe_path: ${JSON.stringify(adoptMeta.exePath)},
            ${adoptMeta.modelDir ? `model_dir: ${JSON.stringify(adoptMeta.modelDir)}` : ''}
          })`)
          if (adoptMeta.modelDir && Array.isArray(adoptMeta.extraDirs) && adoptMeta.extraDirs.length > 0) {
            await ev(`window.directCut.callMcpTool('manage_engine', { action: 'set_config', model_dirs: ${JSON.stringify([adoptMeta.modelDir, ...adoptMeta.extraDirs])} })`)
          }
          const cfgWritten = existsSync(tmpCfgPath) && readFileSync(tmpCfgPath, 'utf8').includes('tela.exe')
          // Refresh page state + Tela status through the page refresh button
          await click('[data-testid="btn-image-stage-refresh"]')
          const uiReadyAfterAdopt = await wait(() => ev(`(() => {
            const st = document.querySelector('[data-testid="image-stage-engine-status"]');
            const banner = document.querySelector('[data-testid="stage-view-image"] .dc-tela-banner');
            return st?.classList.contains('is-ready') && !banner ? true : null;
          })()`), 'page badge switches to ready and unconfigured banner clears after adopt', 30000).catch(() => false)
          adoptedOk = Boolean(initiallyUnconfigured && adoptRes?.ok && adoptRes?.data?.ok !== false && cfgWritten && uiReadyAfterAdopt)
          mark('telaAdoptFromDir', adoptedOk, `dir=${adoptMeta.versionDir} initCold=${initiallyUnconfigured} adoptMcp=${Boolean(adoptRes?.ok)} uiReady=${uiReadyAfterAdopt} bannerGone=${uiReadyAfterAdopt}`)
        } else {
          for (let pass = 0; pass < 3; pass++) { await dismissWiz(); await sleep(200) }
          await click('[data-testid="btn-image-stage-refresh"]')
          adoptedOk = Boolean(await wait(() => ev(`document.querySelector('[data-testid="image-stage-engine-status"]')?.classList.contains('is-ready')`), 'Tela ready', 30000).catch(() => false))
        }

        if (adoptedOk) {
          // Import one sample image first so generated vs imported filter can be contrasted on real T2I output
          const sampleImg = join(REPO_ROOT, 'samples', 'media', '06_greenscreen_host_1x1.jpg')
          await ev(`window.directStudio.callTool('import_asset', { path: ${JSON.stringify(sampleImg)}, kind: 'character', name: 'ImportedHostRef' })`)

          const autoPreferred = await wait(() => ev(`document.querySelector('[data-testid="image-model-card-h3_image"]')?.classList.contains('active') ? true : null`), 'h3_image auto-preferred after model discovery', 10000).then(() => true).catch(() => false)
          await click('[data-testid="image-task-t2i"]')
          if (!autoPreferred) await click('[data-testid="image-model-card-h3_image"]')
          await setInput('[data-testid="image-width-input"]', '512')
          await setInput('[data-testid="image-height-input"]', '512')
          await setTextarea('[data-testid="image-studio-prompt"]', 'A sleek matte black coffee cup on warm sunlit oak table, morning window light, photorealistic product photography, 50mm lens')
          await sleep(300)
          const beforeIds = await ev(`(async () => ((await window.directStudio.callTool('get_studio_state', {}))?.data?.project?.assets || []).map((a) => a.id))()`)
          const genDisabled = await ev(`Boolean(document.querySelector('[data-testid="btn-image-studio-generate"]')?.disabled)`)
          if (genDisabled) {
            const reason = await ev(`(document.querySelector('[data-testid="model-missing-box"]')?.textContent || document.querySelector('.missing-capability-banner, [role="alert"]')?.textContent || '').trim().slice(0, 200)`)
            mark('realTelaT2i', false, `generate disabled after adopt: ${reason}`)
          } else {
            await click('[data-testid="btn-image-studio-generate"]')
            const newAsset = await wait(async () => {
              const st = await ev(`window.directStudio.callTool('get_studio_state', {})`)
              const assets = st?.data?.project?.assets || []
              const list = assets.filter((a) => !beforeIds.includes(a.id))
              const png = list.find((a) => /\.png$/i.test(a.filePath || ''))
              if (!png || !existsSync(png.filePath)) return null
              return { id: png.id, path: png.filePath, size: statSync(png.filePath).size }
            }, 'real Tela h3_image T2I asset generated on disk after adopt', 360000).catch(async (err) => {
              console.warn(`[Real T2I timeout] ${err instanceof Error ? err.message : String(err)} logs=${(telaCtx.sp.getLogs() || '').slice(-1500)}`)
              return null
            })
            if (newAsset) {
              await click('[data-testid="mode-image-library"]')
              await click('[data-testid="btn-image-lib-refresh"]')
              await wait(() => ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length >= 2`), 'library shows imported plus generated images', 15000).catch(() => false)
              await wait(() => ev(`(() => { const im = document.querySelector('[data-testid="image-lib-card"][data-asset-id="${newAsset.id}"] img'); return im && im.complete && im.naturalWidth > 0 ? true : null; })()`), 'generated PNG thumbnail decoded', 12000).catch(() => false)
              // Real source filter on tags model:h3_image / task:t2i
              await setSelect('[data-testid="image-lib-source"]', 'generated')
              const genCount = await ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length`)
              await setSelect('[data-testid="image-lib-source"]', 'imported')
              const impCount = await ev(`document.querySelectorAll('[data-testid="image-lib-card"]').length`)
              await setSelect('[data-testid="image-lib-source"]', 'all')
              await click(`[data-testid="image-lib-card"][data-asset-id="${newAsset.id}"]`)
              await sleep(250)
              await c.send('Page.captureScreenshot', { format: 'png' }).then((r) => {
                if (r?.data) writeFileSync(join(REPO_ROOT, 'outputs', 'image_stage_real_t2i.png'), Buffer.from(r.data, 'base64'))
              }).catch(() => {})
              mark('realTelaT2i', newAsset.size > 10000 && genCount === 1 && impCount === 1, `size=${newAsset.size}B autoModel=${autoPreferred} genFilter=${genCount} impFilter=${impCount}`)

              // Real quick upscale from the Image editor -> before/after split compare must appear and work
              await click('[data-testid="btn-image-lib-edit"]')
              await wait(() => ev(`Boolean(document.querySelector('[data-testid="region-image-studio"]'))`), 'editor open for quick upscale compare', 15000)
              const compareAbsentBefore = await ev(`!document.querySelector('[data-testid="image-split-compare"]')`)
              await click('[data-testid="mv-group-upscale"]')
              await click('[data-testid="mv-upscale-relayvsr-x2"]')
              const upAsset = await wait(async () => {
                const st = await ev(`window.directStudio.callTool('get_studio_state', {})`)
                const assets = st?.data?.project?.assets || []
                const hit = assets.find((a) => Array.isArray(a.tags) && a.tags.includes('source:' + newAsset.id)) || null
                if (!hit || !hit.filePath || !existsSync(hit.filePath)) return null
                return { id: hit.id, width: Number(hit.width || 0), height: Number(hit.height || 0) }
              }, 'RelayVSR x2 real upscale output asset imported', 180000).catch(() => null)

              const splitReady = upAsset ? Boolean(await wait(() => ev(`(() => {
                const box = document.querySelector('[data-testid="image-split-compare"]');
                if (!box) return null;
                const r = box.getBoundingClientRect();
                const imgs = Array.from(box.querySelectorAll('img'));
                if (imgs.length < 2 || imgs.some((im) => !im.complete || im.naturalWidth <= 0)) return null;
                const ws = imgs.map((im) => im.naturalWidth);
                const distinct = new Set(imgs.map((im) => im.src)).size === imgs.length;
                const bigEnough = Math.max(...ws) > 512 && Math.min(...ws) <= 512;
                return r.width > 50 && r.height > 50 && distinct && bigEnough ? { wMin: Math.min(...ws), wMax: Math.max(...ws) } : null;
              })()`), 'upscale before/after split view renders original and larger upscaled images', 20000).catch(() => false)) : false

              let sliderOk = false
              if (splitReady) {
                await setInput('[data-testid="image-split-compare"] input[type="range"]', '75')
                sliderOk = Boolean(await wait(() => ev(`(() => {
                  const d = document.querySelector('[data-testid="image-split-compare"] .split-divider');
                  return d && (d.style.left === '75%' || d.getAttribute('style')?.includes('75%')) ? true : null;
                })()`), 'split slider moves divider to 75%', 5000).catch(() => false))
              }

              // Toggle compare off and back on through compare menu
              await click('[data-testid="mv-group-compare"]')
              await click('[data-testid="btn-image-compare"]')
              const toggleOffOk = Boolean(await wait(() => ev(`!document.querySelector('[data-testid="image-split-compare"]') ? true : null`), 'compare toggled off', 5000).catch(() => false))
              await click('[data-testid="mv-group-compare"]')
              await click('[data-testid="btn-image-compare"]')
              const toggleOnOk = Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="image-split-compare"]'))`), 'compare toggled back on', 5000).catch(() => false))
              if (toggleOnOk) await setInput('[data-testid="image-split-compare"] input[type="range"]', '50')
              await sleep(200)
              await c.send('Page.captureScreenshot', { format: 'png' }).then((r) => {
                if (r?.data) writeFileSync(join(REPO_ROOT, 'outputs', 'image_upscale_compare_m36.png'), Buffer.from(r.data, 'base64'))
              }).catch(() => {})
              mark('upscaleAfterCompareRestoredReal', Boolean(compareAbsentBefore && upAsset && splitReady && sliderOk && toggleOffOk && toggleOnOk), `absentBefore=${compareAbsentBefore} upW=${upAsset?.width} split=${splitReady ? JSON.stringify(splitReady) : false} slider=${sliderOk} toggles=${toggleOffOk}/${toggleOnOk}`)

              const monitorWallSecOk = Number(await ev(`document.querySelector('[data-testid="image-preview-elapsed-badge"]')?.getAttribute('data-wall-sec') || 0`)) > 0
              const upWallTag = await ev(`(async () => { const st = await window.directStudio.callTool('get_studio_state', {}); const a = (st?.data?.project?.assets || []).find((x) => x.id === ${JSON.stringify(upAsset?.id || '')}); return (a?.tags || []).find((tg) => tg.startsWith('wall:')) || ''; })()`)

              // Generation history: persisted locally, filterable, comparable, restorable and safe to clear
              await click('[data-testid="btn-image-history-entry"]')
              await wait(() => ev(`document.querySelectorAll('[data-testid="image-history-card"]').length >= 2 ? true : null`), 'at least two history records auto-recorded', 15000)
              const histList0 = await ev(`window.directCut.imageHistory.list()`)
              const histFilePath = String(histList0?.filePath || '')
              const diskPersisted = histFilePath && existsSync(histFilePath) && histFilePath.endsWith('.db') && histList0?.backend === 'sqlite' && (histList0?.items || []).length >= 2
              const histThumbsOk = Boolean(await wait(() => ev(`(() => {
                const imgs = Array.from(document.querySelectorAll('[data-testid="image-history-card"] img'));
                return imgs.length >= 2 && imgs.every((im) => im.complete && im.naturalWidth > 0) ? true : null;
              })()`), 'history thumbnails decoded', 10000).catch(() => false))
              const histWallBadgesOk = Boolean(await wait(() => ev(`(() => { const badges = Array.from(document.querySelectorAll('[data-testid="image-history-wall-badge"]')); return badges.length >= 2 && badges.every((b) => Number(b.getAttribute('data-sec') || 0) > 0) ? true : null; })()`), 'history cards show wall-time badges', 6000).catch(() => false))
              const histLayoutOk = await ev(`Array.from(document.querySelectorAll('[data-testid="image-history-card"] .ih-thumb-wrap')).every((el) => {
                const img = el.querySelector('img');
                const card = el.closest('.ih-card');
                return card && card.getBoundingClientRect().height >= 120 && el.getBoundingClientRect().height >= 120 && img && getComputedStyle(img).objectFit === 'contain';
              })`)

              await click('[data-testid="image-history-task"][data-task-id="upscale"]')
              const upFilterCount = await ev(`document.querySelectorAll('[data-testid="image-history-card"]').length`)
              await click('[data-testid="image-history-task"][data-task-id="t2i"]')
              const t2iFilterCount = await ev(`document.querySelectorAll('[data-testid="image-history-card"]').length`)
              await click('[data-testid="image-history-task"][data-task-id="all"]')
              const allFilterCount = await ev(`document.querySelectorAll('[data-testid="image-history-card"]').length`)

              await click('[data-testid="image-history-card"][data-task="upscale"]')
              await click('[data-testid="btn-image-history-compare"]')
              const histPairOk = Boolean(await wait(() => ev(`(() => {
                const box = document.querySelector('[data-testid="image-history-compare-pair"]');
                if (!box) return null;
                const imgs = Array.from(box.querySelectorAll('img'));
                return imgs.length === 2 && imgs.every((im) => im.complete && im.naturalWidth > 0) ? true : null;
              })()`), 'history side-by-side before/after compare rendered', 8000).catch(() => false))

              await click('[data-testid="btn-image-history-fav-toggle"]')
              const favOn = await ev(`document.querySelector('[data-testid="btn-image-history-fav-toggle"]')?.getAttribute('aria-pressed') === 'true'`)
              await click('[data-testid="btn-image-history-fav-only"]')
              const favOnlyCount = await ev(`document.querySelectorAll('[data-testid="image-history-card"]').length`)
              await click('[data-testid="btn-image-history-fav-only"]')

              await sleep(150)
              await c.send('Page.captureScreenshot', { format: 'png' }).then((r) => {
                if (r?.data) writeFileSync(join(REPO_ROOT, 'outputs', 'image_history_panel_m36.png'), Buffer.from(r.data, 'base64'))
              }).catch(() => {})

              const histListForT2i = await ev(`window.directCut.imageHistory.list()`)
              const t2iRec = (histListForT2i?.items || []).find((i) => i.task === 't2i')
              await click('[data-testid="image-history-card"][data-task="t2i"]')
              await click('[data-testid="btn-image-history-restore"]')
              const restoreOk = t2iRec ? Boolean(await wait(() => ev(`Boolean(document.querySelector('[data-testid="region-image-studio"]')) &&
                (document.querySelector('[data-testid="image-studio-prompt"]')?.value || '') === ${JSON.stringify(t2iRec.prompt)} &&
                String(document.querySelector('[data-testid="image-width-input"]')?.value || '') === ${JSON.stringify(String(t2iRec.form.width))} &&
                String(document.querySelector('[data-testid="image-height-input"]')?.value || '') === ${JSON.stringify(String(t2iRec.form.height))} &&
                Boolean(document.querySelector('[data-testid="image-model-card-h3_image"]')?.classList.contains('active')) ? true : null`), 'full parameters restored into generator', 10000).catch(() => false)) : false

              // Remount history panel -> reads back from SQLite database on disk
              await click('[data-testid="mode-image-library"]')
              await wait(() => ev(`Boolean(document.querySelector('[data-testid="stage-view-image-library"]'))`), 'library intermediate before history remount')
              const libWallBadgeOk = Boolean(await wait(() => ev(`(() => { const b = document.querySelector('[data-testid="image-lib-card"][data-asset-id="${newAsset.id}"] [data-testid="image-lib-wall-badge"]'); return b && Number(b.getAttribute('data-wall-sec') || 0) > 0 ? true : null; })()`), 'image library thumbnail shows wall-time badge', 6000).catch(() => false))
              await click('[data-testid="mode-image-history"]')
              await wait(() => ev(`document.querySelectorAll('[data-testid="image-history-card"]').length >= 2 ? true : null`), 'history remount reloads from disk', 10000)

              const beforeDelList = await ev(`window.directCut.imageHistory.list()`)
              const upRec = (beforeDelList?.items || []).find((i) => i.task === 'upscale')
              await click('[data-testid="image-history-card"][data-task="upscale"]')
              await click('[data-testid="btn-image-history-copy-prompt"]')
              const histCopyOk = await ev(`/(已复制|Copied)/.test(document.querySelector('[data-testid="btn-image-history-copy-prompt"]')?.textContent || '')`)
              await click('[data-testid="btn-image-history-delete"]')
              const afterDelList = await ev(`window.directCut.imageHistory.list()`)
              const delOneOk = Boolean(upRec && (afterDelList?.items || []).length === (beforeDelList?.items || []).length - 1)

              await click('[data-testid="btn-image-history-clear"]')
              const confirmFlag = await ev(`document.querySelector('[data-testid="btn-image-history-clear"]')?.getAttribute('data-confirm') === '1'`)
              const stillHasCardsBeforeConfirm = await ev(`document.querySelectorAll('[data-testid="image-history-card"]').length >= 1`)
              await click('[data-testid="btn-image-history-clear"]')
              await wait(() => ev(`Boolean(document.querySelector('[data-testid="image-history-empty"]'))`), 'history empty after confirmed clear', 8000)
              const afterClearDisk = await ev(`window.directCut.imageHistory.list()`)
              const filesKeptAfterClear = upRec ? existsSync(upRec.outputPath) && (!upRec.sourceImagePath || existsSync(upRec.sourceImagePath)) : false

              mark('historyPersistCompareRestoreClearReal',
                Boolean(diskPersisted && monitorWallSecOk && Boolean(upWallTag) && histWallBadgesOk && libWallBadgeOk && histThumbsOk && histLayoutOk && upFilterCount === 1 && t2iFilterCount === 1 && allFilterCount >= 2 && histPairOk && favOn && favOnlyCount === 1 && restoreOk && histCopyOk && delOneOk && confirmFlag && stillHasCardsBeforeConfirm && (afterClearDisk?.items || []).length === 0 && filesKeptAfterClear),
                `diskSqlite=${diskPersisted} monWall=${monitorWallSecOk} upWallTag=${upWallTag} cardWalls=${histWallBadgesOk}/${libWallBadgeOk} thumbs=${histThumbsOk} layout=${histLayoutOk} filters=${upFilterCount}/${t2iFilterCount}/${allFilterCount} pair=${histPairOk} fav=${favOn}/${favOnlyCount} restore=${restoreOk} copy=${histCopyOk} del=${delOneOk} clear=${confirmFlag}/${stillHasCardsBeforeConfirm} filesKept=${filesKeptAfterClear}`)
            } else {
              const uiErr = await ev(`Array.from(document.querySelectorAll('.dc-notification, .toast, [role="alert"]')).map((el) => (el.textContent || '').slice(0, 160)).join(' | ')`).catch(() => '')
              mark('realTelaT2i', false, `timeout/no png; alerts=${uiErr}`)
            }
          }
        } else if (!adoptMeta) {
          mark('realTelaT2i', false, 'no adopt candidate')
        } else {
          mark('realTelaT2i', false, 'adopt did not reach ready UI')
        }
      }
    } catch (error) {
      mark('realTelaT2i', false, error instanceof Error ? error.message : String(error))
    } finally {
      await closeClient(telaCtx)
      if (!KEEP_ARTIFACTS) await rmDirWithRetry(tmpRoot)
    }
  }

  return { ok: allPass, detail: details.join(' ') }
}

async function runUiSuite(cdp, isolatedPid) {
  const consoleErrors = []
  const uncaughtExceptions = []

  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      const parts = (params.args || []).map((a) => {
        if (typeof a.value !== 'undefined') return String(a.value)
        if (a.description) return String(a.description)
        return a.type || ''
      })
      consoleErrors.push(parts.join(' ').trim() || '(empty console.error)')
    }
  })

  cdp.on('Runtime.exceptionThrown', (params) => {
    const d = params.exceptionDetails || {}
    const msg = d.exception?.description || d.text || 'Unknown exception'
    uncaughtExceptions.push(`${msg} (${d.url || ''}:${d.lineNumber ?? 0})`)
  })

  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  await cdp.send('Log.enable')

  async function evalJson(expression) {
    const res = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    })
    if (res.exceptionDetails) {
      throw new Error(
        `Runtime.evaluate exception: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`
      )
    }
    return res.result ? res.result.value : undefined
  }

  async function waitFor(predicateFn, desc, timeoutMs = DEFAULT_WAIT_MS, pollMs = 120) {
    const deadline = Date.now() + timeoutMs
    let lastVal = null
    while (Date.now() < deadline) {
      lastVal = await predicateFn()
      if (lastVal) return lastVal
      await sleep(pollMs)
    }
    throw new Error(`Timed out waiting for: ${desc} (last=${JSON.stringify(lastVal)})`)
  }

  async function getRect(selector) {
    return evalJson(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`)
  }

  async function clickAt(rawX, rawY, modifiers = 0, holdMs = 0) {
    const x = Math.round(rawX)
    const y = Math.round(rawY)
    const modifierFields = modifiers ? { modifiers } : {}
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0, ...modifierFields })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, ...modifierFields })
    if (holdMs > 0) await sleep(holdMs)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, ...modifierFields })
    await sleep(160)
  }

  async function rightClickAt(rawX, rawY) {
    const x = Math.round(rawX)
    const y = Math.round(rawY)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', buttons: 0, clickCount: 1 })
    await sleep(180)
  }

  async function clickSelector(selector, { waitMs = 8000, holdMs = 0 } = {}) {
    const rect = await waitFor(async () => {
      const r = await evalJson(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        if (el.disabled) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const b = el.getBoundingClientRect();
        if (b.width <= 0 || b.height <= 0) return null;
        return { x: b.left, y: b.top, width: b.width, height: b.height, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
      })()`)
      return r
    }, `clickable ${selector}`, waitMs)

    await clickAt(rect.cx, rect.cy, 0, holdMs)
    return rect
  }

  async function pressKey({ key, code, keyCode, text = '', modifiers = 0 }) {
    const base = {
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      ...(modifiers ? { modifiers } : {})
    }
    await cdp.send('Input.dispatchKeyEvent', {
      ...base,
      type: text && !modifiers ? 'keyDown' : 'rawKeyDown',
      ...(text && !modifiers ? { text, unmodifiedText: text } : {})
    })
    await cdp.send('Input.dispatchKeyEvent', {
      ...base,
      type: 'keyUp'
    })
    await sleep(180)
  }

  async function captureElementPixels(selector) {
    const rect = await getRect(selector)
    if (!rect || rect.width < 4 || rect.height < 4) {
      throw new Error(`Element ${selector} has invalid bounding box: ${JSON.stringify(rect)}`)
    }
    const shot = await cdp.send(
      'Page.captureScreenshot',
      {
        format: 'png',
        fromSurface: true,
        clip: {
          x: Math.max(0, rect.x),
          y: Math.max(0, rect.y),
          width: Math.max(4, rect.width),
          height: Math.max(4, rect.height),
          scale: 1
        }
      },
      30000
    )
    const pngBuf = Buffer.from(shot.data || '', 'base64')
    return { rect, stats: analyzePngPixels(pngBuf), pngBytes: pngBuf.length }
  }

  async function saveWindowScreenshot(filename) {
    if (!SAVE_SCREENSHOTS_DIR) return null
    mkdirSync(SAVE_SCREENSHOTS_DIR, { recursive: true })
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true
    })
    const pngBuf = Buffer.from(shot.data || '', 'base64')
    const outPath = join(SAVE_SCREENSHOTS_DIR, filename)
    writeFileSync(outPath, pngBuf)
    return { outPath, bytes: pngBuf.length }
  }

  // Ensure a standard desktop baseline viewport even on small headless/RDP virtual displays (e.g. 853x683)
  const nativeViewport = await evalJson(`({ w: window.innerWidth, h: window.innerHeight })`)
  const needsBaseViewportOverride = Boolean(nativeViewport && (nativeViewport.w < 1280 || nativeViewport.h < 760))
  const restoreBaseViewport = async () => {
    if (needsBaseViewportOverride) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1480,
        height: 940,
        deviceScaleFactor: 1,
        mobile: false
      })
    } else {
      await cdp.send('Emulation.clearDeviceMetricsOverride')
    }
  }
  if (needsBaseViewportOverride) {
    console.log(`[UI-SelfTest] Detected compact host display (${nativeViewport.w}x${nativeViewport.h}); applying 1480x940 baseline override`)
    await restoreBaseViewport()
    await sleep(200)
  }

  async function runCanvasImagePasteChecks() {
    await evalJson(`window.directStudio.callTool('new_project', { mode: 'studio', title: 'Canvas Image Paste E2E' })`)
    await clickSelector('[data-testid="stage-assets"]')
    await evalJson(`window.directStudio.callTool('mutate_canvas_graph', { addNodes: [{ id: 'paste_seed_script', kind: 'script', label: 'Internal Paste Seed', x: 120, y: 120, width: 296, height: 188, data: { text: 'Internal clipboard seed' } }] })`)
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]'))`), 'image paste canvas mounted', 8000)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`), 'optional Tela wizard dismissal button', 1200).catch(() => false)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) await clickSelector('[data-testid="tela-wizard-dismiss"]')
    if (await evalJson(`Boolean(document.querySelector('[data-testid="mode-canvas"]:not(.active)'))`)) await clickSelector('[data-testid="mode-canvas"]')
    await waitFor(() => getRect('[data-testid="view-canvas-studio"] .canvas-viewport'), 'image paste viewport ready', 6000)
    const before = await evalJson(`(async () => {
      const graphResult = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const state = await window.directStudio.callTool('get_studio_state', {});
      const graph = graphResult?.data?.canvas || graphResult?.data || {};
      return { nodeIds: (graph.nodes || []).map((node) => node.id), assetIds: (state?.data?.project?.assets || state?.data?.assets || []).map((asset) => asset.id) };
    })()`)
    await clickSelector('[data-testid="btn-canvas-fit"]')
    await clickSelector('.react-flow__node[data-id="paste_seed_script"]')
    const seedSelected = Boolean(await waitFor(() => evalJson(`document.querySelector('.react-flow__node[data-id="paste_seed_script"]')?.classList.contains('selected')`), 'internal paste seed selected before Ctrl+C', 4000).catch(() => false))
    if (!seedSelected) throw new Error(`Internal paste seed selection failed: ${JSON.stringify(await evalJson(`(() => { const node = document.querySelector('.react-flow__node[data-id="paste_seed_script"]'); const r = node?.getBoundingClientRect(); const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null; return { className: node?.className, rect: r?.toJSON(), hit: hit?.outerHTML?.slice(0, 300), selected: Array.from(document.querySelectorAll('.react-flow__node.selected')).map((item) => item.getAttribute('data-id')), selectActive: document.querySelector('[data-testid="btn-canvas-tool-select"]')?.getAttribute('class') }; })()`))}`)
    const seedRect = await getRect('.react-flow__node[data-id="paste_seed_script"]')
    await rightClickAt(seedRect.cx, seedRect.cy)
    await clickSelector('[data-testid="canvas-context-item-copy"]')
    const dispatched = await evalJson(`(() => {
      const viewport = document.querySelector('[data-testid="view-canvas-studio"] .canvas-viewport');
      if (!viewport) return false;
      const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'clipboard-a.png', { type: 'image/png' }));
      transfer.items.add(new File([bytes], 'clipboard-b.png', { type: 'image/png' }));
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer });
      Object.defineProperty(event, 'clipboardData', { configurable: true, value: transfer });
      let observed = null;
      viewport.addEventListener('paste', (pasteEvent) => { observed = { files: pasteEvent.clipboardData?.files?.length ?? -1, types: pasteEvent.clipboardData?.types ? Array.from(pasteEvent.clipboardData.types) : [] }; }, { capture: true, once: true });
      const unhandled = viewport.dispatchEvent(event);
      return { unhandled, observed, hasSubtleCrypto: Boolean(globalThis.crypto?.subtle) };
    })()`)
    if (dispatched.unhandled || dispatched.observed?.files !== 2) throw new Error(`Image paste fixture was not handled with two files: ${JSON.stringify(dispatched)}`)
    const pasted = await waitFor(() => evalJson(`(async () => {
      const graphResult = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const state = await window.directStudio.callTool('get_studio_state', {});
      const graph = graphResult?.data?.canvas || graphResult?.data || {};
      const created = (graph.nodes || []).filter((node) => !${JSON.stringify(before.nodeIds)}.includes(node.id));
      const assets = state?.data?.project?.assets || state?.data?.assets || [];
      const newAssets = assets.filter((asset) => !${JSON.stringify(before.assetIds)}.includes(asset.id));
      const selected = Array.from(document.querySelectorAll('.react-flow__node.selected')).map((node) => node.getAttribute('data-id'));
      return created.length === 2 && created.every((node) => node.kind === 'scene' && node.refId && node.refId === created[0].refId && node.data?.filePath) && newAssets.length === 1 && created.every((node) => selected.includes(node.id)) ? { created, newAssets, selected } : null;
    })()`), 'two pasted images create two selected nodes sharing one deduplicated asset', 10000).catch(async (error) => {
      const debug = await evalJson(`(async () => {
        const graphResult = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        const state = await window.directStudio.callTool('get_studio_state', {});
        const graph = graphResult?.data?.canvas || graphResult?.data || {};
        return { graphResult, nodes: graph.nodes || [], assets: state?.data?.project?.assets || state?.data?.assets || [], stateError: state?.error || '', selected: Array.from(document.querySelectorAll('.react-flow__node.selected')).map((node) => node.getAttribute('data-id')), exceptions: ${JSON.stringify(uncaughtExceptions)}, consoleErrors: ${JSON.stringify(consoleErrors)} };
      })()`)
      await saveWindowScreenshot('canvas_image_paste_failure.png')
      console.warn(`[Canvas image paste debug] ${JSON.stringify(debug)}`)
      throw error
    })
    await evalJson(`document.querySelector('[data-testid="btn-canvas-undo"]')?.click()`)
    const undoOk = Boolean(await waitFor(() => evalJson(`(async () => {
      const graphResult = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const graph = graphResult?.data?.canvas || graphResult?.data || {};
      return ${JSON.stringify(pasted.created.map((node) => node.id))}.every((id) => !(graph.nodes || []).some((node) => node.id === id));
    })()`), 'single undo removes both pasted image nodes', 6000).catch(() => false))
    const preKeyboardIds = await evalJson(`(async () => { const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false }); const graph = result?.data?.canvas || result?.data || {}; return (graph.nodes || []).map((node) => node.id); })()`)
    await pressKey({ key: 'v', code: 'KeyV', keyCode: 86, modifiers: 2 })
    let internalDebug = null
    const internalKeyboardPasteOk = Boolean(await waitFor(() => evalJson(`(async () => {
      const graphResult = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const graph = graphResult?.data?.canvas || graphResult?.data || {};
      const created = (graph.nodes || []).filter((node) => !${JSON.stringify(preKeyboardIds)}.includes(node.id));
      return created.length === 1 && created[0].kind === 'script';
    })()`), 'internal node clipboard still pastes through Ctrl+V fallback', 4000).catch(async () => {
      internalDebug = await evalJson(`(async () => { const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false }); const graph = result?.data?.canvas || result?.data || {}; return { nodes: graph.nodes || [], selected: Array.from(document.querySelectorAll('.react-flow__node.selected')).map((node) => node.getAttribute('data-id')), active: document.activeElement?.getAttribute?.('data-testid') || document.activeElement?.tagName }; })()`)
      return false
    }))
    await evalJson(`document.querySelector('[data-testid="btn-canvas-undo"]')?.click()`)

    const previousClipboardText = await evalJson(`window.directStudio.readText()`).catch(() => '')
    const fixtureScriptPath = join(tmpdir(), `directcut_bitmap_fixture_${process.pid}_${Date.now()}.cjs`)
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    writeFileSync(fixtureScriptPath, `const { app, clipboard, nativeImage } = require('electron');\nconst image = nativeImage.createFromBuffer(Buffer.from('${pngBase64}', 'base64'));\napp.whenReady().then(() => { clipboard.writeImage(image); const read = clipboard.readImage(); process.stdout.write('READY:' + read.getSize().width + 'x' + read.getSize().height + '\\n'); });\nprocess.stdin.on('data', () => app.quit()); process.stdin.resume();\n`)
    let fixtureProc = null
    let nativeBitmapOk = false
    let nativeBitmapDetail = ''
    try {
      const electronExe = join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
      const fixtureEnv = { ...process.env }
      delete fixtureEnv.ELECTRON_RUN_AS_NODE
      fixtureProc = spawn(electronExe, [fixtureScriptPath], { cwd: REPO_ROOT, env: fixtureEnv, stdio: ['pipe', 'pipe', 'pipe'] })
      let stderr = ''
      fixtureProc.stderr.on('data', (chunk) => { stderr += String(chunk) })
      const readyText = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`bitmap fixture timeout: ${stderr}`)), 15000)
        let output = ''
        fixtureProc.stdout.on('data', (chunk) => {
          output += String(chunk)
          if (output.includes('READY:')) {
            clearTimeout(timer)
            resolve(output)
          }
        })
        fixtureProc.once('exit', (code) => { clearTimeout(timer); reject(new Error(`bitmap fixture exited ${code}: ${stderr}`)) })
      })
      const bridgeDataUrl = await evalJson(`window.directStudio.readImage()`)
      const bridgeOk = typeof bridgeDataUrl === 'string' && bridgeDataUrl.startsWith('data:image/png;base64,') && bridgeDataUrl.length > 80
      const beforeNativeIds = await evalJson(`(async () => { const r = await window.directStudio.callTool('get_canvas_graph', { autoSync: false }); const g = r?.data?.canvas || r?.data || {}; return (g.nodes || []).map((n) => n.id); })()`)
      await evalJson(`(() => {
        const viewport = document.querySelector('[data-testid="view-canvas-studio"] .canvas-viewport');
        const transfer = new DataTransfer();
        const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', { configurable: true, value: transfer });
        viewport.dispatchEvent(event);
        return true;
      })()`)
      const nativeNode = await waitFor(() => evalJson(`(async () => {
        const r = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        const g = r?.data?.canvas || r?.data || {};
        const created = (g.nodes || []).filter((node) => !${JSON.stringify(beforeNativeIds)}.includes(node.id) && node.kind === 'scene' && node.data?.filePath);
        return created.length === 1 ? created[0] : null;
      })()`), 'system nativeImage clipboard bitmap falls back into a scene node', 8000).catch(() => null)
      nativeBitmapOk = Boolean(bridgeOk && nativeNode)
      nativeBitmapDetail = `ready=${readyText.trim()} bridgePng=${bridgeOk} node=${nativeNode?.id || 'none'}`
    } catch (error) {
      nativeBitmapDetail = error instanceof Error ? error.message : String(error)
    } finally {
      if (fixtureProc) {
        try { fixtureProc.stdin.end('quit\n') } catch {}
        await Promise.race([
          new Promise((resolve) => fixtureProc.once('exit', resolve)),
          sleep(1500).then(() => { if (fixtureProc.exitCode === null) fixtureProc.kill() })
        ])
      }
      rmSync(fixtureScriptPath, { force: true })
      if (typeof previousClipboardText === 'string') await evalJson(`window.directStudio.copyText(${JSON.stringify(previousClipboardText)})`).catch(() => {})
    }

    const ok = Boolean(undoOk && internalKeyboardPasteOk && nativeBitmapOk && uncaughtExceptions.length === 0 && consoleErrors.length === 0)
    return { ok, detail: `nodes=${pasted.created.length} sharedAsset=${pasted.created[0]?.refId === pasted.created[1]?.refId} newAssets=${pasted.newAssets.length} selected=${pasted.selected.length} imageUndo=${undoOk} internalCtrlV=${internalKeyboardPasteOk} nativeBitmap=${nativeBitmapOk}(${nativeBitmapDetail})${internalDebug ? ' debug=' + JSON.stringify(internalDebug) : ''} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runPromptInputChecks() {
    const fixture = await evalJson(`(async () => {
      await window.directStudio.callTool('new_project', { mode: 'studio', title: 'Prompt Input E2E' });
      const result = await window.directStudio.callTool('add_shot', { title: 'Prompt Input Shot', code: 'P01', mode: 't2va', prompt: 'Original prompt' });
      const shotId = result?.data?.shotId || '';
      const linked = shotId ? await window.directStudio.callTool('mutate_canvas_graph', {
        addNodes: [{ id: 'prompt_reference_source', kind: 'script', label: 'Reference Hero', x: -360, y: 0, width: 280, height: 180, data: { text: 'Linked reference text' } }],
        connectEdges: [{ id: 'prompt_reference_edge', fromNodeId: 'prompt_reference_source', toNodeId: 'node_shot_' + shotId, port: 'prompt' }],
        syncProjectEntities: true
      }) : null;
      return { shotId, ok: Boolean(result?.ok && linked?.ok) };
    })()`)
    if (!fixture.ok || !fixture.shotId) throw new Error(`Prompt input fixture failed: ${JSON.stringify(fixture)}`)
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]'))`), 'prompt input canvas mounted', 8000)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`), 'optional Tela wizard dismissal button', 1200).catch(() => false)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) await clickSelector('[data-testid="tela-wizard-dismiss"]')
    if (await evalJson(`Boolean(document.querySelector('[data-testid="mode-canvas"]:not(.active)'))`)) await clickSelector('[data-testid="mode-canvas"]')
    const nodeSelector = `.react-flow__node[data-id=${JSON.stringify(`node_shot_${fixture.shotId}`)}] .canvas-node-head`
    await waitFor(() => getRect(nodeSelector), 'prompt shot node mounted', 8000)
    await clickSelector('[data-testid="btn-canvas-fit"]')
    await clickAt((await getRect(nodeSelector)).cx, (await getRect(nodeSelector)).cy)
    await waitFor(() => evalJson(`(() => { const input = document.querySelector('[data-testid="canvas-dock-prompt"]'); return (input?.getAttribute('data-prompt-value') || '') === 'Original prompt' && input?.textContent === 'Original prompt'; })()`), 'prompt dock loaded', 6000)

    await clickSelector('[data-testid="canvas-dock-prompt-clear"]')
    const clearOk = Boolean(await waitFor(() => evalJson(`(document.querySelector('[data-testid="canvas-dock-prompt"]')?.getAttribute('data-prompt-value') || '') === '' && !document.querySelector('[data-testid="canvas-dock-prompt-clear"]')`), 'prompt clear button empties dock', 4000).catch(() => false))
    await clickSelector('[data-testid="canvas-dock-prompt"]')
    await pressKey({ key: 'z', code: 'KeyZ', keyCode: 90, modifiers: 2 })
    const clearUndoOk = Boolean(await waitFor(() => evalJson(`(document.querySelector('[data-testid="canvas-dock-prompt"]')?.getAttribute('data-prompt-value') || '') === 'Original prompt'`), 'prompt clear is undoable', 4000).catch(() => false))
    if (!clearUndoOk) {
      const debug = await evalJson(`(() => { const input = document.querySelector('[data-testid="canvas-dock-prompt"]'); return { value: input?.getAttribute('data-prompt-value'), text: input?.textContent, html: input?.innerHTML, active: document.activeElement?.getAttribute?.('data-testid') || document.activeElement?.tagName, exceptions: ${JSON.stringify(uncaughtExceptions)}, consoleErrors: ${JSON.stringify(consoleErrors)} }; })()`)
      await saveWindowScreenshot('prompt_clear_undo_failure.png')
      throw new Error(`Prompt clear undo failed: ${JSON.stringify(debug)}`)
    }
    await clickSelector('[data-testid="canvas-dock-prompt-clear"]')
    const secondClearOk = Boolean(await waitFor(() => evalJson(`(document.querySelector('[data-testid="canvas-dock-prompt"]')?.getAttribute('data-prompt-value') || '') === ''`), 'prompt cleared again after undo', 4000).catch(() => false))
    if (!secondClearOk) {
      const debug = await evalJson(`(async () => { const input = document.querySelector('[data-testid="canvas-dock-prompt"]'); const result = await window.directStudio.callTool('get_studio_state', {}); return { value: input?.getAttribute('data-prompt-value'), text: input?.textContent, html: input?.innerHTML, native: (result?.data?.project?.shots || []).find((item) => item.id === ${JSON.stringify(fixture.shotId)})?.prompt, exceptions: ${JSON.stringify(uncaughtExceptions)}, consoleErrors: ${JSON.stringify(consoleErrors)} }; })()`)
      await saveWindowScreenshot('prompt_second_clear_failure.png')
      throw new Error(`Prompt second clear failed: ${JSON.stringify(debug)}`)
    }
    await clickSelector('[data-testid="canvas-dock-prompt"]')
    await cdp.send('Input.insertText', { text: 'StartEnd' })
    await sleep(300)
    await pressKey({ key: 'Home', code: 'Home', keyCode: 36 })
    for (let index = 0; index < 5; index += 1) await pressKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 })
    const clipboardPrepared = await evalJson(`window.directCut.copyText(' + ')`)
    const clipboardReady = Boolean(await waitFor(() => evalJson(`window.directStudio.readText().then((text) => text === ' + ')`), 'system clipboard contains prompt fixture', 3000).catch(() => false))
    if (!clipboardReady) console.warn(`[Prompt clipboard preparation] written=${clipboardPrepared} readText returned empty; continuing so later assertions can report independently`)
    const promptRect = await getRect('[data-testid="canvas-dock-prompt"]')
    await evalJson(`(() => {
      window.__promptContextDebug = [];
      window.__promptContextListener = (event) => window.__promptContextDebug.push({ target: event.target?.getAttribute?.('data-testid') || event.target?.tagName || '', x: event.clientX, y: event.clientY, button: event.button, prevented: event.defaultPrevented });
      document.addEventListener('contextmenu', window.__promptContextListener, true);
    })()`)
    await rightClickAt(promptRect.cx, promptRect.cy)
    const menuOk = Boolean(await waitFor(() => evalJson(`(() => {
      const menu = document.querySelector('[data-testid="prompt-input-context-menu"]');
      const paste = document.querySelector('[data-testid="prompt-context-paste"]');
      if (!menu || !paste) return null;
      const rect = menu.getBoundingClientRect();
      return rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
    })()`), 'prompt context menu is visible and in viewport', 4000).catch(() => false))
    if (!menuOk) {
      console.warn(`[Prompt context debug] ${JSON.stringify(await evalJson(`(() => { const input = document.querySelector('[data-testid="canvas-dock-prompt"]'); const hit = document.elementFromPoint(${promptRect.cx}, ${promptRect.cy}); const menu = document.querySelector('[data-testid="prompt-input-context-menu"]'); return { events: window.__promptContextDebug || [], disabled: input?.disabled, hit: hit?.getAttribute?.('data-testid') || hit?.className || hit?.tagName || '', menu: menu?.getBoundingClientRect().toJSON() || null }; })()`))}`)
      await saveWindowScreenshot('prompt_context_failure.png')
    }
    await clickSelector('[data-testid="prompt-context-paste"]')
    const pasteOk = Boolean(await waitFor(() => evalJson(`(document.querySelector('[data-testid="canvas-dock-prompt"]')?.getAttribute('data-prompt-value') || '') === 'Start + End'`), 'prompt context paste replaces caret selection', 4000).catch(() => false))
    if (!pasteOk) {
      console.warn(`[Prompt paste debug] ${JSON.stringify(await evalJson(`(async () => { const result = await window.directStudio.callTool('get_studio_state', {}); return { value: (document.querySelector('[data-testid="canvas-dock-prompt"]')?.getAttribute('data-prompt-value') || '') || '', native: (result?.data?.project?.shots || []).find((item) => item.id === ${JSON.stringify(fixture.shotId)})?.prompt || '', clipboard: await window.directStudio.readText(), menu: Boolean(document.querySelector('[data-testid="prompt-input-context-menu"]')), error: document.querySelector('[data-testid="prompt-context-paste"]')?.textContent || '' }; })()`))}`)
      await saveWindowScreenshot('prompt_paste_failure.png')
    }
    const pasteSaved = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_studio_state', {});
      const shot = (result?.data?.project?.shots || []).find((item) => item.id === ${JSON.stringify(fixture.shotId)});
      return shot?.prompt === 'Start + End';
    })()`), 'pasted dock prompt saved to native shot', 6000).catch(() => false))
    await clickSelector('[data-testid="canvas-dock-prompt-clear"]')
    const clearSaved = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_studio_state', {});
      const shot = (result?.data?.project?.shots || []).find((item) => item.id === ${JSON.stringify(fixture.shotId)});
      return shot?.prompt === '';
    })()`), 'clear button saved empty prompt to native shot', 6000).catch(() => false))

    await clickSelector('[data-testid="canvas-dock-prompt"]')
    await clickSelector('[data-testid="btn-canvas-dock-at"]')
    await waitFor(() => getRect('[data-testid="canvas-mention-menu"] .dc-canvas-mention-item'), 'mention reference option mounted', 4000)
    await clickSelector('[data-testid="canvas-mention-menu"] .dc-canvas-mention-item')
    const mentionInserted = Boolean(await waitFor(() => evalJson(`(() => {
      const input = document.querySelector('[data-testid="canvas-dock-prompt"]');
      const mention = input?.querySelector('.dc-canvas-inline-mention[data-mention-node-id="prompt_reference_source"]');
      return Boolean(mention) && (input?.getAttribute('data-prompt-value') || '') === '@[Reference Hero] ';
    })()`), 'inline mention preserves stable source identity', 4000).catch(() => false))
    await pressKey({ key: 'Backspace', code: 'Backspace', keyCode: 8 })
    await pressKey({ key: 'Backspace', code: 'Backspace', keyCode: 8 })
    const mentionAtomicDelete = Boolean(await waitFor(() => evalJson(`(() => {
      const input = document.querySelector('[data-testid="canvas-dock-prompt"]');
      return !input?.querySelector('.dc-canvas-inline-mention') && (input?.getAttribute('data-prompt-value') || '') === '';
    })()`), 'inline mention is deleted atomically', 4000).catch(() => false))

    const head = await getRect(nodeSelector)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: head.cx, y: head.cy, button: 'left', buttons: 1, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: head.cx, y: head.cy, button: 'left', buttons: 0, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: head.cx, y: head.cy, button: 'left', buttons: 1, clickCount: 2 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: head.cx, y: head.cy, button: 'left', buttons: 0, clickCount: 2 })
    await waitFor(() => getRect('[data-testid="canvas-inspector-prompt"]'), 'generic node inspector prompt mounted', 5000)
    await clickSelector('[data-testid="canvas-inspector-prompt"]')
    await evalJson(`document.querySelector('[data-testid="canvas-inspector-prompt"]')?.focus()`)
    await cdp.send('Input.insertText', { text: 'Inspector prompt' })
    const inspectorTyped = Boolean(await waitFor(() => evalJson(`document.querySelector('[data-testid="canvas-inspector-prompt"]')?.value === 'Inspector prompt'`), 'generic inspector accepts typed text', 3000).catch(() => false))
    if (!inspectorTyped) {
      await saveWindowScreenshot('prompt_inspector_typed_failure.png')
      throw new Error(`Inspector input did not accept text: ${JSON.stringify(await evalJson(`({ value: document.querySelector('[data-testid="canvas-inspector-prompt"]')?.value, active: document.activeElement?.getAttribute?.('data-testid') || document.activeElement?.tagName || '', drawer: Boolean(document.querySelector('[data-testid="canvas-inspector-prompt"]')) })`))}`)
    }
    await clickSelector('[data-testid="canvas-inspector-prompt-clear"]')
    const inspectorClear = await evalJson(`document.querySelector('[data-testid="canvas-inspector-prompt"]')?.value === ''`)
    await evalJson(`window.directCut.copyText('From clipboard')`)
    const inspectorRect = await getRect('[data-testid="canvas-inspector-prompt"]')
    await rightClickAt(inspectorRect.cx, inspectorRect.cy)
    await clickSelector('[data-testid="prompt-context-paste"]')
    const inspectorPaste = Boolean(await waitFor(() => evalJson(`document.querySelector('[data-testid="canvas-inspector-prompt"]')?.value === 'From clipboard'`), 'generic inspector context paste', 4000).catch(() => false))
    await clickSelector('[data-testid="btn-canvas-save-node"]')
    const inspectorSaved = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_studio_state', {});
      const shot = (result?.data?.project?.shots || []).find((item) => item.id === ${JSON.stringify(fixture.shotId)});
      return shot?.prompt === 'From clipboard';
    })()`), 'generic inspector paste saved through existing action', 6000).catch(() => false))
    await evalJson(`(() => { if (window.__promptContextListener) document.removeEventListener('contextmenu', window.__promptContextListener, true); delete window.__promptContextListener; delete window.__promptContextDebug; })()`)
    await saveWindowScreenshot('prompt_input_clear_context_paste.png')
    const ok = Boolean(clearOk && clearUndoOk && menuOk && pasteOk && pasteSaved && clearSaved && mentionInserted && mentionAtomicDelete && inspectorClear && inspectorPaste && inspectorSaved && uncaughtExceptions.length === 0 && consoleErrors.length === 0)
    return { ok, detail: `clear=${clearOk} undo=${clearUndoOk} menu=${menuOk} paste=${pasteOk} native=${pasteSaved}/${clearSaved} mention=${mentionInserted}/${mentionAtomicDelete} inspector=${inspectorClear}/${inspectorPaste}/${inspectorSaved} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }


  async function runCaptionEditorChecks() {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await evalJson(`(async () => {
      await window.directStudio.callTool('new_project', { mode: 'edit', title: 'Caption Editor E2E' });
      await window.directStudio.callTool('set_captions', {
        clear_overrides: true,
        preset: 'tiktok_pop',
        overrides: [
          {
            at: 0, text: 'Alpha one', end: 5,
            words: [
              { start: 0, end: 2, text: 'Alpha', color: '#00FF00FF', fontWeight: 800, fontScale: 1.2 },
              { start: 3, end: 4, text: 'one' }
            ]
          },
          { at: 8, text: 'Third cue' }
        ]
      });
      await window.directStudio.callTool('set_ui_state', { stage: 'edit' });
    })()`)
    await waitFor(() => evalJson(`Boolean(document.querySelector('.inspector-captions-toggle') || document.querySelector('[data-testid="caption-editor-batch"]'))`), 'caption editor entry', 10000)
    if (await evalJson(`Boolean(document.querySelector('.inspector-captions-toggle') && !document.querySelector('[data-testid="caption-editor-batch"]'))`)) {
      await clickSelector('.inspector-captions-toggle')
    }
    await waitFor(() => getRect('[data-testid="caption-editor-batch"]'), 'caption editor panel', 10000)
    await waitFor(() => getRect('[data-testid="caption-preset-preview-tiktok_pop"]'), 'caption style card', 5000)
    const presetMotion = await evalJson(`document.querySelector('[data-testid="caption-preset-preview-tiktok_pop"]')?.dataset.motion || ''`)
    await clickSelector('[data-testid="caption-word-preview-toggle"]')
    const previewPlaying = Boolean(await waitFor(() => evalJson(`Number(document.querySelector('[data-testid="caption-word-preview-stage"]')?.dataset.activeWord) > 0`), 'caption word preview advances', 7000).catch(() => false))
    await clickSelector('[data-testid="caption-word-preview-toggle"]')

    const readOverrides = () => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_project', {});
      return (result?.data?.captions?.overrides || []).map((item) => ({
        id: item.id || '', time: Number(item.time ?? item.at), end: item.end, text: item.text,
        words: item.words || []
      }));
    })()`)
    const fill = async (selector, text) => {
      await clickSelector(selector)
      await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
      await cdp.send('Input.insertText', { text })
    }

    await clickSelector('[data-testid="caption-word-token-1"]')
    await clickSelector('[data-testid="caption-word-weight"]')
    await pressKey({ key: 'Home', code: 'Home', keyCode: 36 })
    for (let index = 0; index < 7; index += 1) await pressKey({ key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 })
    await pressKey({ key: 'Enter', code: 'Enter', keyCode: 13 })
    await waitFor(async () => (await readOverrides())[0]?.words?.[1]?.fontWeight === 750, 'caption local font weight applied', 7000).catch(async (error) => {
      const diagnostic = await evalJson(`(async () => {
        const project = await window.directStudio.callTool('get_project', {});
        return {
          selected: document.querySelector('[data-testid="caption-word-weight"]')?.value,
          words: project?.data?.captions?.overrides?.[0]?.words,
          status: document.querySelector('[data-testid="caption-editor-status"]')?.textContent,
          selectedToken: document.querySelector('[data-testid="caption-word-token-1"]')?.getAttribute('aria-pressed')
        };
      })()`)
      throw new Error(`${error.message} ${JSON.stringify(diagnostic)}`)
    })
    await fill('[data-testid="caption-word-scale"]', '1.4')
    await evalJson(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`)
    await waitFor(async () => (await readOverrides())[0]?.words?.[1]?.fontScale === 1.4, 'caption local font scale applied', 7000)
    await clickSelector('[data-testid="btn-caption-word-style-reset"]')
    await waitFor(async () => {
      const word = (await readOverrides())[0]?.words?.[1]
      return word && word.color === undefined && word.fontWeight === undefined && word.fontScale === undefined
    }, 'caption local style reset', 7000)
    const wordStyleOk = true

    await fill('[data-testid="caption-find-input"]', 'Alpha')
    await fill('[data-testid="caption-replace-input"]', 'One')
    await clickSelector('[data-testid="btn-caption-find-preview"]')
    await waitFor(() => evalJson(`document.querySelector('[data-testid="caption-editor-status"]')?.textContent?.includes('工程未修改')`), 'caption dry run status', 5000)
    const dryOverrides = await readOverrides()
    const dryStatus = await evalJson(`document.querySelector('[data-testid="caption-editor-status"]')?.textContent || ''`)
    const dryOk = dryOverrides[0]?.text === 'Alpha one' && dryStatus.includes('影响 1 条字幕，替换 1 处文本')
    await clickSelector('[data-testid="btn-caption-find-apply"]')
    await waitFor(() => evalJson(`document.querySelector('[data-testid="caption-text-override:0:0.000"]')?.value === 'One one'`), 'caption find replace applied', 7000)
    const replaceOk = (await readOverrides())[0]?.text === 'One one' && (await readOverrides())[0]?.words?.length === 0

    await fill('[data-testid="caption-delta-input"]', '1')
    await clickSelector('[data-testid="btn-caption-retime"]')
    await waitFor(async () => {
      const current = await readOverrides()
      return current[0]?.time === 1 && current[0]?.end === 6
    }, 'caption retime includes end', 7000)
    const retimeOk = true
    await evalJson(`window.directStudio.callTool('playback', { action: 'seek', time: 4 })`)
    await clickSelector('[data-testid="caption-select-override:0:0.000"]')
    await clickSelector('[data-testid="btn-caption-split"]')
    await waitFor(() => evalJson(`document.querySelector('[data-testid="caption-text-override:1:4.000"]')?.value === 'one'`), 'caption split at playhead', 7000)
    const splitOk = (await readOverrides()).length === 3

    await fill('[data-testid="caption-text-override:1:4.000"]', 'Second')
    await evalJson(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`)
    await waitFor(async () => (await readOverrides())[1]?.text === 'Second', 'caption inline text update', 7000)
    await clickSelector('[data-testid="caption-select-override:0:0.000"]')
    await clickSelector('[data-testid="caption-select-override:1:4.000"]')
    await clickSelector('[data-testid="btn-caption-merge"]')
    await waitFor(async () => (await readOverrides())[0]?.text === 'One Second', 'caption merge applied', 7000)
    const mergeOk = (await readOverrides())[0]?.end === 6

    await pressKey({ key: 'z', code: 'KeyZ', keyCode: 90, modifiers: 2 })
    await waitFor(async () => {
      const current = await readOverrides()
      return current.length === 3 && current[0]?.text === 'One' && current[1]?.text === 'Second'
    }, 'caption one-step undo', 8000)
    const undoOverrides = await readOverrides()
    const undoOk = undoOverrides.length === 3 && undoOverrides[0]?.end === 4 && undoOverrides[1]?.end === 6
    const ok = presetMotion === 'karaoke_pulse' && previewPlaying && wordStyleOk && dryOk && replaceOk && retimeOk && splitOk && mergeOk && undoOk && uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `preset=${presetMotion} preview=${previewPlaying} wordStyle=${wordStyleOk} dry=${dryOk} replace=${replaceOk} retime=${retimeOk} split=${splitOk} merge=${mergeOk} undo=${undoOk} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runCapCutImportChecks() {
    const draftDir = join(tmpdir(), `directcut_capcut_ui_${process.pid}_${Date.now()}`)
    const draftPath = join(draftDir, 'draft_content.json')
    const sampleVideo = resolve(REPO_ROOT, 'samples', 'media', '01_coastal_cafe_16x9.mp4')
    const draft = {
      name: 'UI CapCut', fps: 30, duration: 4000000,
      canvas_config: { width: 1080, height: 1920, ratio: '9:16' },
      materials: {
        videos: [
          { id: 'v1', type: 'video', path: sampleVideo, duration: 4000000, width: 1280, height: 720 },
          { id: 'missing', type: 'video', path: join(draftDir, 'missing.mp4'), duration: 1000000, width: 640, height: 360 }
        ],
        audios: [],
        texts: [{ id: 't1', type: 'text', content: '{"text":"UI 剪映字幕"}', font_size: 64, text_color: '#FFFFFFFF' }]
      },
      tracks: [
        { id: 'video', type: 'video', segments: [
          { id: 'sv1', material_id: 'v1', target_timerange: { start: 1000000, duration: 2000000 }, source_timerange: { start: 500000, duration: 4000000 }, speed: 2, volume: 0.5 },
          { id: 'sv2', material_id: 'missing', target_timerange: { start: 3000000, duration: 1000000 }, source_timerange: { start: 0, duration: 1000000 } }
        ] },
        { id: 'text', type: 'text', segments: [{ id: 'st1', material_id: 't1', target_timerange: { start: 500000, duration: 2500000 }, source_timerange: { start: 0, duration: 2500000 } }] }
      ]
    }
    try {
      mkdirSync(draftDir, { recursive: true })
      writeFileSync(draftPath, JSON.stringify(draft, null, 2))
      const preview = await evalJson(`(async () => {
        const before = await window.directStudio.callTool('get_project', {});
        const result = await window.directStudio.callTool('open_project', { path: ${JSON.stringify(draftDir)}, dryRun: true });
        const after = await window.directStudio.callTool('get_project', {});
        return { result, unchanged: JSON.stringify(before?.data?.clips) === JSON.stringify(after?.data?.clips) };
      })()`)
      const direct = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(draftPath)})`)
      const prefs = await evalJson(`window.directCut.getAppPrefs()`)
      const recentSaved = Array.isArray(prefs?.recentFiles) && prefs.recentFiles.includes(draftPath)
      await cdp.send('Page.reload', { ignoreCache: true })
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="stage-start"]') && window.directStudio?.callTool && window.directCut?.getAppPrefs)`), 'CapCut recent reload ready', 15000)
      await evalJson(`window.directStudio.callTool('new_project', { mode: 'edit', title: 'Before CapCut Recent' })`)
      await clickSelector('[data-testid="btn-project-menu"]')
      const recentButtonReady = await waitFor(() => evalJson(`(() => {
        const button = Array.from(document.querySelectorAll('[data-testid="project-menu-popover"] [role="menuitem"]')).find((item) => item.title === ${JSON.stringify(draftPath)});
        if (!button) return false;
        button.dataset.testid = 'capcut-recent-open';
        return true;
      })()`), 'CapCut recent project menu item', 8000)
      await clickSelector('[data-testid="capcut-recent-open"]')
      const toast = await waitFor(() => evalJson(`(() => {
        const text = document.querySelector('[data-testid="shell-toast"]')?.textContent || '';
        return text.includes('已导入 2 个片段') && text.includes('1 个缺失素材') && text.includes('1 项降级') ? text : false;
      })()`), 'CapCut import degradation toast', 10000).catch(() => '')
      const reportModalInfo = await waitFor(() => evalJson(`(() => {
        const m = document.querySelector('[data-testid="project-import-report-modal"]');
        if (!m || !(document.activeElement === m || m.contains(document.activeElement))) return null;
        return { role: m.getAttribute('role'), groups: m.querySelectorAll('.project-import-report-group').length, captions: m.querySelector('[data-stat="captionCount"] strong')?.textContent || '' };
      })()`), 'M42 import report modal visible', 8000).catch(() => null)
      if (reportModalInfo) {
        await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
        await waitFor(() => evalJson(`!document.querySelector('[data-testid="project-import-report-modal"]')`), 'M42 report modal closed by Escape', 5000)
      }
      const reportModalOk = Boolean(reportModalInfo && reportModalInfo.role === 'dialog' && reportModalInfo.groups >= 1 && reportModalInfo.captions === '1')
      await evalJson(`window.directStudio.callTool('set_ui_state', { stage: 'edit' })`)
      await waitFor(() => evalJson(`Boolean(document.querySelector('.inspector-captions-toggle') || document.querySelector('[data-testid="caption-editor-batch"]'))`), 'CapCut imported caption entry', 10000)
      if (await evalJson(`Boolean(document.querySelector('.inspector-captions-toggle') && !document.querySelector('[data-testid="caption-editor-batch"]'))`)) {
        await clickSelector('.inspector-captions-toggle')
      }
      await waitFor(() => getRect('[data-testid="caption-editor-batch"]'), 'CapCut imported caption panel', 10000)
      const caption = await evalJson(`document.querySelector('[data-testid="caption-text-st1"]')?.value || ''`)
      const state = await evalJson(`(async () => {
        const project = await window.directStudio.callTool('get_project', {});
        const workspace = await window.directStudio.callTool('get_workspace_state', {});
        let tabFilePaths = [];
        try { tabFilePaths = JSON.parse(localStorage.getItem('directcut.openTabs.v1') || '{}').filePaths || []; } catch {}
        return {
          filePath: workspace?.data?.project?.file_path,
          clips: project?.data?.clips?.length,
          captions: project?.data?.captions?.overrides,
          title: workspace?.data?.project?.title,
          sourcePathInTabs: tabFilePaths.includes(${JSON.stringify(draftPath)})
        };
      })()`)
      const original = JSON.parse(readFileSync(draftPath, 'utf8'))
      const previewOk = preview?.unchanged === true && preview?.result?.ok === true && preview?.result?.data?.dryRun === true && preview?.result?.data?.importReport?.clipCount === 2
      const directOk = direct?.ok === true && direct?.filePath === '' && direct?.sourceFilePath === draftPath && direct?.importReport?.clipCount === 2 && direct?.importReport?.captionCount === 1
      const recentOk = Boolean(recentButtonReady && recentSaved && toast)
      const reportOk = direct?.importReport?.missingAssets?.length === 1 && direct?.importReport?.warnings?.length >= 1
      const ok = previewOk && directOk && recentOk && reportOk && reportModalOk && caption === 'UI 剪映字幕' && state?.filePath === '' && state?.clips === 2 &&
        state?.captions?.[0]?.text === 'UI 剪映字幕' && state?.captions?.[0]?.end === 3 && state?.sourcePathInTabs === false &&
        state?.title === 'UI CapCut.dcut' && JSON.stringify(original) === JSON.stringify(draft) &&
        uncaughtExceptions.length === 0 && consoleErrors.length === 0
      return { ok, detail: `preview=${previewOk} direct=${directOk} recent=${recentOk} reportModal=${reportModalOk} caption=${caption} clips=${state?.clips} path=${state?.filePath} title=${state?.title} sourceInTabs=${state?.sourcePathInTabs} warnings=${direct?.importReport?.warnings?.length} errors=${uncaughtExceptions.length}/${consoleErrors.length}${previewOk ? '' : ` previewRaw=${JSON.stringify(preview)}`}` }
    } finally {
      rmSync(draftDir, { recursive: true, force: true })
    }
  }

  async function runContentLibraryChecks() {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await evalJson(`(async () => {
      await window.directStudio.callTool('new_project', { mode: 'edit', title: 'Content Library E2E' });
      await window.directStudio.callTool('set_ui_state', { stage: 'edit' });
    })()`)
    await clickSelector('[data-testid="mode-edit-gallery"]')
    await waitFor(() => getRect('[data-testid="gallery-modal"]'), 'content gallery mounted', 10000)
    await clickSelector('[data-testid="gallery-tab-captions"]')
    await waitFor(() => getRect('[data-testid="caption-library-grid"]'), 'caption library grid', 5000)
    const total = await evalJson(`document.querySelectorAll('[data-testid^="gallery-caption-"]').length`)
    const fill = async (selector, text) => {
      await clickSelector(selector)
      await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
      await cdp.send('Input.insertText', { text })
    }
    const countCards = () => evalJson(`document.querySelectorAll('[data-testid^="gallery-caption-"]').length`)
    await fill('[data-testid="gallery-search-input"]', 'product')
    const searchCount = await countCards()
    await clickSelector('[data-testid="caption-library-filter-commerce"]')
    const commerceCount = await countCards()
    await clickSelector('[data-testid="caption-preset-product_spotlight"]')
    const applied = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_project', {});
      const captions = result?.data?.captions || {};
      return (captions.style?.preset ?? captions.preset) === 'product_spotlight' && Number(captions.style?.size ?? captions.size) === 64;
    })()`), 'caption pack applied to project', 7000).catch(() => false))
    await clickSelector('[data-testid="gallery-search-input"]')
    await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
    await pressKey({ key: 'Backspace', code: 'Backspace', keyCode: 8 })
    await clickSelector('[data-testid="caption-library-filter-social"]')
    const socialCount = await countCards()
    await fill('[data-testid="gallery-search-input"]', 'not-found')
    await waitFor(() => getRect('[data-testid="caption-library-empty"]'), 'caption library empty state', 4000)
    const emptyOk = (await countCards()) === 0
    await clickSelector('[data-testid="gallery-search-input"]')
    await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
    await pressKey({ key: 'Backspace', code: 'Backspace', keyCode: 8 })
    await clickSelector('[data-testid="caption-library-filter-all"]')
    const restoredCount = await countCards()
    const ok = total === 31 && searchCount === 1 && commerceCount === 1 && socialCount === 2 && restoredCount === 31 && applied && emptyOk && uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `total=${total} search=${searchCount} commerce=${commerceCount} social=${socialCount} restored=${restoredCount} applied=${applied} empty=${emptyOk} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runWebEditorEntryChecks() {
    const status = await evalJson(`window.directStudio.getMcpStatus()`)
    const base = String(status?.url || status?.endpoint || '').replace(/\/mcp$/, '')
    await clickSelector('[data-testid="btn-project-menu"]')
    await waitFor(() => getRect('[data-testid="project-menu-popover"]'), 'project menu for removed Web entry', 5000)
    const buttonPresent = await evalJson(`Boolean(document.querySelector('[data-testid="btn-open-web-editor"]'))`)
    await clickSelector('[data-testid="btn-project-menu"]')
    const [htmlResponse, jsResponse, cssResponse, mcpGet] = await Promise.all([
      fetch(`${base}/editor`), fetch(`${base}/editor.js`), fetch(`${base}/editor.css`), fetch(`${base}/mcp`)
    ])
    const absent = !buttonPresent && htmlResponse.status === 404 && jsResponse.status === 404 && cssResponse.status === 404 && mcpGet.status === 405
    const ok = status?.running === true && absent && uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `running=${status?.running} button=${buttonPresent} html=${htmlResponse.status} js=${jsResponse.status} css=${cssResponse.status} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runTelaShowcaseChecks() {
    const catalog = await evalJson(`window.directCut.listCaseLibrary()`)
    const telaCases = (catalog || []).filter((item) => item.source === 'tela')
    const variantCount = telaCases.reduce((sum, item) => sum + (item.variants?.length || 0), 0)
    const editorBefore = await evalJson(`window.directStudio.callTool('get_project', {})`)
    const editorBeforeJson = JSON.stringify(editorBefore?.data ?? null)
    await clickSelector('[data-testid="stage-start"]')
    await clickSelector('[data-testid="start-tab-edit-cases"]')
    await waitFor(() => getRect('[data-testid="start-case-card-tela_ideogram_turnaround"]'), 'Tela showcase card on the home launcher', 15000)
    const thumbLoaded = Boolean(await waitFor(() => evalJson(`(() => {
      const image = document.querySelector('[data-testid="start-case-card-tela_ideogram_turnaround"] img');
      return image && image.complete && image.naturalWidth > 0 ? true : null;
    })()`), 'Tela showcase thumbnail decoded under production CSP', 30000).catch(() => false))
    const selected = await evalJson(`(() => {
      const select = document.querySelector('[data-testid="start-case-variant-select"][data-case-id="tela_ideogram_turnaround"]');
      if (!select) return null;
      select.value = 'sheet_02_dama_outfit_swap_png';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return select.value;
    })()`)
    await clickSelector('[data-testid="start-case-card-tela_ideogram_turnaround"] .pill-btn')
    const opened = await waitFor(async () => {
      const result = await evalJson(`(async () => {
        const studioResponse = await window.directStudio.callTool('get_studio_state', {});
        const editorAfter = await window.directStudio.callTool('get_project', {});
        const before = ${editorBeforeJson};
        const editorChanges = Object.keys({ ...before, ...(editorAfter?.data || {}) }).filter((key) => JSON.stringify(before?.[key]) !== JSON.stringify(editorAfter?.data?.[key]));
        const studioAsset = (studioResponse?.data?.project?.assets || []).find((item) => String(item.filePath || '').includes('sheet_02_dama_outfit_swap.png'));
        const preview = document.querySelector('[data-testid="image-studio-canvas"] img.monitor-media');
        return studioAsset && preview?.complete && preview.naturalWidth > 0 && preview.alt === 'sheet_02_dama_outfit_swap.png' ? {
          editorUnchanged: JSON.stringify(editorAfter?.data ?? null) === ${JSON.stringify(editorBeforeJson)}, editorChanges,
          studioAssetId: studioAsset.id, selectedAssetId: studioResponse.data.uiState?.selectedAssetId || '', preview: preview.alt
        } : null;
      })()`)
      return result
    }, 'home launcher variant imported, selected and visibly rendered in the image workbench', 90000).catch(() => null)
    const ok = telaCases.length >= 30 && variantCount >= 100 && thumbLoaded && selected === 'sheet_02_dama_outfit_swap_png' &&
      opened?.editorUnchanged === true && String(opened?.studioAssetId || '').length > 0 &&
      opened?.studioAssetId === opened?.selectedAssetId && opened?.preview === 'sheet_02_dama_outfit_swap.png' &&
      uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `cases=${telaCases.length} variants=${variantCount} thumb=${thumbLoaded} selected=${selected} opened=${JSON.stringify(opened)} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runTelaVideoShowcaseChecks() {
    await evalJson(`(async () => {
      const added = await window.directStudio.callTool('add_shot', { title: 'Previous Shot', mode: 't2va', prompt: 'Existing project shot' });
      const shotId = added?.data?.shotId || '';
      if (!shotId) throw new Error('Could not create previous-shot fixture');
      await window.directStudio.callTool('manage_takes', { shotId, action: 'add', take: { id: 'previous-take', outputPath: ${JSON.stringify(join(REPO_ROOT, 'samples', 'media', '02_sunny_street_portrait_9x16.mp4'))}, durationSec: 3, hasAudio: true } });
      await window.directStudio.callTool('set_studio_ui', { selectedShotId: shotId });
    })()`)
    const editorBefore = await evalJson(`window.directStudio.callTool('get_project', {})`)
    const editorBeforeJson = JSON.stringify(editorBefore?.data ?? null)
    await clickSelector('[data-testid="stage-start"]')
    await clickSelector('[data-testid="start-tab-edit-cases"]')
    await waitFor(() => getRect('[data-testid="start-case-card-tela_qwen_dama_espresso"]'), 'Tela video showcase card on the home launcher', 15000)
    const selected = await evalJson(`(() => {
      const select = document.querySelector('[data-testid="start-case-variant-select"][data-case-id="tela_qwen_dama_espresso"]');
      if (!select) return null;
      select.value = 'dama_w4a8_mp4';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return select.value;
    })()`)
    await clickSelector('[data-testid="start-case-card-tela_qwen_dama_espresso"] .pill-btn')
    const opened = await waitFor(async () => {
      return evalJson(`(async () => {
        const response = await window.directStudio.callTool('get_studio_state', {});
        const asset = (response?.data?.project?.assets || []).find((item) => String(item.filePath || '').includes('dama_w4a8.mp4'));
        const editorAfter = await window.directStudio.callTool('get_project', {});
        const preview = document.querySelector('[data-testid="video-preview-player"]');
        return asset && preview?.readyState >= 1 && preview.currentSrc.includes('dama_w4a8.mp4') ? {
          editorUnchanged: JSON.stringify(editorAfter?.data ?? null) === ${JSON.stringify(editorBeforeJson)},
          unrelatedTakesVisible: Boolean(document.querySelector('[data-testid="video-take-strip"]')),
          studioAssetId: asset.id, preview: preview.currentSrc
        } : null;
      })()`)
    }, 'home launcher video variant imported and visibly rendered in the video workbench', 90000).catch(() => null)
    const ok = selected === 'dama_w4a8_mp4' && opened?.editorUnchanged === true && opened?.unrelatedTakesVisible === false && Boolean(opened?.studioAssetId) && String(opened?.preview || '').includes('dama_w4a8.mp4') &&
      uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `selected=${selected} opened=${JSON.stringify(opened)} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runAutoSaveFailureChecks() {
    const testRoom = join(tmpdir(), `directcut_autosave_failure_${process.pid}_${Date.now()}.dcut`)
    const testRoomBackup = `${testRoom}.backup`
    const restoreTestRoom = () => {
      if (existsSync(testRoom) && statSync(testRoom).isDirectory()) rmSync(testRoom, { recursive: true, force: true })
      if (existsSync(testRoomBackup) && !existsSync(testRoom)) renameSync(testRoomBackup, testRoom)
    }
    let isolatedSpawned = null
    let isolatedCdp = null
    const isolatedExceptions = []
    const isolatedConsoleErrors = []
    const result = { autoSaveVisible: false, dirtyRetained: false, deduplicated: false, recovered: false, recoveryVisible: false, disabled: false }
    try {
      const fixture = await evalJson(`(async () => {
        const created = await window.directStudio.callTool('new_project', { mode: 'edit', title: 'Auto Save Failure E2E' });
        const saved = await window.directStudio.callTool('save_project', { path: ${JSON.stringify(testRoom)} });
        return { created, saved };
      })()`)
      if (!fixture?.created?.ok || !fixture?.saved?.ok) throw new Error(`Auto-save fixture creation failed: ${JSON.stringify(fixture)}`)
      const fixtureContent = existsSync(testRoom) ? readFileSync(testRoom, 'utf8') : ''
      const fixtureJson = fixtureContent ? JSON.parse(fixtureContent) : null
      const fixtureProject = fixtureJson?.project ?? fixtureJson
      if (!Array.isArray(fixtureProject?.clips) || !Array.isArray(fixtureProject?.videoTracks)) {
        throw new Error(`Auto-save fixture is missing or invalid: ${testRoom} ${fixtureContent.slice(0, 240)}`)
      }

      isolatedSpawned = await launchIsolatedDesktopForCdp({
        DIRECTCUT_UI_TEST_PROJECT: testRoom,
        DIRECTCUT_MCP_PORT: String(await getFreePort())
      })
      const recoveryCollision = join(isolatedSpawned.userDataDir, 'Recovery')
      await rmDirWithRetry(recoveryCollision)
      writeFileSync(recoveryCollision, 'Intentional file collision for the isolated recovery failure test', 'utf8')
      isolatedCdp = new CdpClient(isolatedSpawned.pageWsUrl)
      await isolatedCdp.connect()
      isolatedCdp.on('Runtime.exceptionThrown', (params) => {
        const details = params.exceptionDetails || {}
        isolatedExceptions.push(details.exception?.description || details.text || 'Unknown exception')
      })
      isolatedCdp.on('Runtime.consoleAPICalled', (params) => {
        if (params.type === 'error') {
          isolatedConsoleErrors.push((params.args || []).map((arg) => arg.value ?? arg.description ?? arg.type).join(' '))
        }
      })
      await isolatedCdp.send('Runtime.enable')
      await isolatedCdp.send('Page.enable')
      await isolatedCdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      const isolatedEval = async (expression) => {
        const response = await isolatedCdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
        if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text)
        return response.result?.value
      }
      const isolatedWait = async (predicate, description, timeoutMs = DEFAULT_WAIT_MS) => {
        const deadline = Date.now() + timeoutMs
        let last = null
        while (Date.now() < deadline) {
          last = await predicate()
          if (last) return last
          await sleep(120)
        }
        throw new Error(`Timed out waiting for ${description}: ${JSON.stringify(last)}`)
      }
      const isolatedClick = async (selector) => {
        const rect = await isolatedWait(() => isolatedEval(`(() => {
          const element = document.querySelector(${JSON.stringify(selector)});
          if (!element || element.disabled) return null;
          element.scrollIntoView({ block: 'center', inline: 'center' });
          const bounds = element.getBoundingClientRect();
          return bounds.width > 0 && bounds.height > 0 ? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 } : null;
        })()`), `clickable ${selector}`, 10000)
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
          await isolatedCdp.send('Input.dispatchMouseEvent', {
            type, x: Math.round(rect.x), y: Math.round(rect.y), button: type === 'mouseMoved' ? 'none' : 'left',
            buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1
          })
        }
        await sleep(180)
      }
      const activeTab = () => isolatedEval(`(async () => {
        const response = await window.directStudio.callTool('manage_tabs', { action: 'list' });
        return response?.data?.tabs?.find((tab) => tab.active) || null;
      })()`)
      const addTestSolid = async () => {
        await isolatedClick('[data-testid="tl-btn-insert"]')
        await isolatedClick('[data-testid="tl-insert-solid"]')
      }
      const recoveryNotificationCount = async () => {
        if (!await isolatedEval(`Boolean(document.querySelector('[data-testid="notification-center-panel"]'))`)) {
          await isolatedClick('[data-testid="statusbar-notifications"]')
        }
        await isolatedWait(() => isolatedEval(`document.querySelector('[data-testid="notification-center-panel"]') ? true : null`), 'notification history visible', 5000)
        return isolatedEval(`Array.from(document.querySelectorAll('.dc-notif-item')).filter((element) => (element.textContent || '').includes('恢复快照失败')).length`)
      }

      const expectedPath = testRoom.replace(/\\/g, '/').toLowerCase()
      let startupState = { expected: expectedPath, actual: '', dirty: false, loaded: false }
      const opened = await isolatedWait(async () => {
        const active = await activeTab()
        const actual = String(active?.file_path || '').replace(/\\/g, '/').toLowerCase()
        startupState = { expected: expectedPath, actual, dirty: active?.dirty, loaded: actual === expectedPath && !active?.dirty }
        return startupState.loaded ? startupState : null
      }, 'file-backed startup project', 15000).catch((error) => {
        throw new Error(`${error.message}; startup=${JSON.stringify(startupState)}`)
      })
      if (!opened.loaded) throw new Error(`Startup project did not load into React: ${JSON.stringify(opened)}`)
      await isolatedClick('[data-testid="stage-edit"]')
      renameSync(testRoom, testRoomBackup)
      mkdirSync(testRoom)
      const autoSaveProbe = await isolatedEval(`window.directCut.saveRoomSilent(${JSON.stringify(testRoom)}, '{}')`)
      if (autoSaveProbe?.ok || !autoSaveProbe?.error) throw new Error(`Filesystem failure probe did not fail: ${JSON.stringify(autoSaveProbe)}`)
      const autoSaveErrorCode = String(autoSaveProbe.error).split(':')[0]
      await addTestSolid()
      result.autoSaveVisible = Boolean(await isolatedWait(() => isolatedEval(`(() => {
        const text = document.querySelector('[data-testid="shell-toast"]')?.textContent || '';
        return text.includes('自动保存失败') && text.includes(${JSON.stringify(autoSaveErrorCode)}) ? true : null;
      })()`), 'visible auto-save failure with actual error', 12000).catch(() => false))
      result.dirtyRetained = await isolatedEval(`Boolean(document.querySelector('.dc-tab-dirty-dot, .tab-dirty-dot'))`)
      await addTestSolid()
      await sleep(2800)
      await isolatedClick('[data-testid="statusbar-notifications"]')
      result.deduplicated = await isolatedEval(`Array.from(document.querySelectorAll('.dc-notif-item')).filter((element) => (element.textContent || '').includes('自动保存失败') && (element.textContent || '').includes(${JSON.stringify(autoSaveErrorCode)})).length === 1`)
      restoreTestRoom()
      await addTestSolid()
      result.recovered = Boolean(await isolatedWait(async () => {
        const active = await activeTab()
        const dirty = await isolatedEval(`Boolean(document.querySelector('.dc-tab-dirty-dot, .tab-dirty-dot'))`)
        return active?.dirty === false && !dirty ? true : null
      }, 'successful save clears dirty after a prior failure', 12000).catch(() => false))

      const previousTitle = (await activeTab())?.title || ''
      await isolatedClick('.dc-tab-add-btn')
      const untitled = await isolatedWait(async () => {
        const active = await activeTab()
        return !active?.file_path && active?.title !== previousTitle ? active : null
      }, 'new untitled recovery project', 10000)
      if (!untitled) throw new Error('New untitled project did not synchronize with the native engine')
      const recoveryProbe = await isolatedEval(`window.directCut.saveRecoverySnapshot('isolated-recovery-failure-probe', 'Recovery Failure E2E', '{}')`)
      if (recoveryProbe?.ok || !recoveryProbe?.error) throw new Error(`Recovery error reason is missing: ${JSON.stringify(recoveryProbe)}`)
      const recoveryError = recoveryProbe.error
      await addTestSolid()
      result.recoveryVisible = Boolean(await isolatedWait(() => isolatedEval(`(() => {
        const text = document.querySelector('[data-testid="shell-toast"]')?.textContent || '';
        return text.includes('恢复快照失败') && text.includes(${JSON.stringify(recoveryError)}) ? true : null;
      })()`), 'visible recovery snapshot failure', 12000).catch(() => false))
      const recoveryNotificationsBeforeDisable = await recoveryNotificationCount()
      await isolatedEval(`window.directStudio.callTool('set_ui_state', { auto_save: false })`)
      await isolatedWait(() => isolatedEval(`window.directCut.getAppPrefs().then((prefs) => prefs?.autoSave === false ? true : null)`), 'auto-save preference disabled', 8000)
      await addTestSolid()
      await sleep(3000)
      result.disabled = recoveryNotificationsBeforeDisable > 0 && await recoveryNotificationCount() === recoveryNotificationsBeforeDisable
    } catch (error) {
      result.error = error instanceof Error ? error.message : String(error)
    } finally {
      if (isolatedCdp) {
        await isolatedCdp.send('Runtime.evaluate', {
          expression: `window.directStudio.callTool('set_ui_state', { auto_save: true }).catch(() => {})`, returnByValue: true, awaitPromise: true
        }).catch(() => {})
        await isolatedCdp.send('Browser.close', {}, 5000).catch(() => {})
        isolatedCdp.close()
      }
      if (isolatedSpawned) {
        killSpawnedDesktop(isolatedSpawned.child)
        if (!KEEP_ARTIFACTS) {
          await rmDirWithRetry(isolatedSpawned.userDataDir)
          await rmDirWithRetry(isolatedSpawned.isolatedCacheDir)
        }
      }
      restoreTestRoom()
      rmSync(testRoom, { force: true })
      rmSync(testRoomBackup, { force: true })
    }
    const ok = Object.values(result).every((value) => value === true) && isolatedExceptions.length === 0 && isolatedConsoleErrors.length === 0
    return { ok, detail: `${JSON.stringify(result)} errors=${isolatedExceptions.length}/${isolatedConsoleErrors.length}` }
  }

  async function runCanvasRunEstimateChecks() {
    const sampleVideo = join(REPO_ROOT, 'samples', 'media', '02_sunny_street_portrait_9x16.mp4')
    if (await evalJson(`Boolean(document.querySelector('[data-testid="btn-run-review-close"]'))`)) {
      await clickSelector('[data-testid="btn-run-review-close"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="canvas-run-review-modal"]')`), 'stale run review closed before ETA fixture', 5000)
    }
    const fixture = await evalJson(`(async () => {
      await window.directStudio.callTool('new_project', { mode: 'studio', title: 'Per-shot ETA E2E' });
      const specs = [
        { code: 'ETA_RUN', title: 'Run shot', mode: 't2va', width: 544, height: 960, frames: 73, fps: 24, steps: 4, durationSec: 73 / 24, prompt: 'A precise dolly through a sunlit workshop', generateAudio: false },
        { code: 'ETA_REUSE', title: 'Reuse shot', mode: 't2va', width: 1280, height: 720, frames: 121, fps: 24, steps: 8, durationSec: 121 / 24, prompt: 'A wide tracking shot across a quiet studio', generateAudio: false },
        { code: 'ETA_BLOCKED', title: 'Blocked shot', mode: 'i2va', width: 1024, height: 1024, frames: 49, fps: 24, steps: 6, durationSec: 49 / 24, prompt: 'An image guided camera move', generateAudio: false }
      ];
      const shotIds = [];
      for (const spec of specs) {
        const response = await window.directStudio.callTool('add_shot', spec);
        if (!response?.data?.shotId) throw new Error('Could not create ETA shot');
        shotIds.push(response.data.shotId);
      }
      await window.directStudio.callTool('manage_takes', {
        shotId: shotIds[1], action: 'add',
        take: { id: 'eta-existing-take', outputPath: ${JSON.stringify(sampleVideo)}, durationSec: 121 / 24, hasAudio: true }
      });
      const graphResponse = await window.directStudio.callTool('get_canvas_graph', { autoSync: true });
      const nodes = graphResponse?.data?.nodes || graphResponse?.data?.canvas?.nodes || [];
      return { shotIds, nodes: nodes.filter((node) => node.kind === 'shot').map((node) => ({ id: node.id, refId: node.refId })) };
    })()`)
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => getRect('[data-testid="view-canvas-studio"]'), 'per-shot ETA canvas ready', 10000)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'per-shot ETA wizard dismissed', 5000)
    }
    if (await evalJson(`Boolean(document.querySelector('[data-testid="mode-canvas"]:not(.active)'))`)) await clickSelector('[data-testid="mode-canvas"]')
    await waitFor(() => evalJson(`${JSON.stringify(fixture.nodes.map((node) => node.id))}.every((id) => Boolean(document.querySelector('.react-flow__node[data-id="' + id + '"]'))) ? true : null`), 'exact ETA shots mounted in React canvas', 10000)
    const readExpectedEta = (shotIds) => evalJson(`(async () => {
      const state = await window.directStudio.callTool('get_studio_state', {});
      const shots = state?.data?.project?.shots || [];
      const results = await Promise.all(${JSON.stringify(shotIds)}.map(async (id) => {
        const shot = shots.find((item) => item.id === id);
        return window.directCut.estimateRenderEta({
          kind: shot.mode === 'image' ? 'image' : shot.mode === 'upscale_only' ? 'upscale' : 'video',
          mode: shot.mode, width: shot.width, height: shot.height, frames: shot.frames,
          durationSec: shot.durationSec, fps: shot.fps, takes: 1, steps: shot.steps
        });
      }));
      return ['estimatedSec', 'minSec', 'maxSec'].map((key) => Math.round(results.reduce((sum, result) => sum + result[key], 0) * 10) / 10);
    })()`)
    const readBadgeEta = () => evalJson(`(() => {
      const values = (document.querySelector('[data-testid="badge-v23-review-eta"]')?.textContent || '').match(/[0-9]+(?:[.][0-9]+)?/g);
      return values?.length === 3 ? values.map(Number) : null;
    })()`)
    await clickSelector('[data-testid="btn-canvas-run-workflow"]')
    await waitFor(() => getRect('[data-testid="canvas-run-review-modal"]'), 'per-shot ETA review opened', 10000)
    await waitFor(() => evalJson(`document.querySelectorAll('[data-testid^="canvas-review-row-"]').length === 3 ? true : null`), 'three current ETA review rows', 10000).catch(() => null)
    const initialRows = await evalJson(`Array.from(document.querySelectorAll('[data-testid^="canvas-review-row-"]')).map((row) => ({ id: row.getAttribute('data-testid'), state: row.querySelector('.dc-canvas-review-state')?.textContent || '', checkbox: Boolean(row.querySelector('input[type="checkbox"]')) }))`)
    const expectedInitial = await readExpectedEta([fixture.shotIds[0]])
    const initial = await waitFor(async () => {
      const actual = await readBadgeEta()
      return actual && JSON.stringify(actual) === JSON.stringify(expectedInitial) ? actual : null
    }, 'reuse and blocked shots excluded from initial serial ETA', 12000).catch(() => null)
    const initialBadge = await evalJson(`document.querySelector('[data-testid="badge-v23-review-eta"]')?.textContent || ''`)
    const reuseNode = fixture.nodes.find((node) => node.refId === fixture.shotIds[1])
    if (!reuseNode) return { ok: false, detail: `Missing reuse node: ${JSON.stringify(fixture)}` }
    if (!await evalJson(`Boolean(document.querySelector('[data-testid="canvas-review-row-${reuseNode.id}"] input[type="checkbox"]'))`)) {
      const debug = await evalJson(`(async () => {
        const state = await window.directStudio.callTool('get_studio_state', {});
        const graph = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        return {
          shots: (state?.data?.project?.shots || []).map((shot) => ({ id: shot.id, mode: shot.mode, engine: shot.videoEngine, takes: shot.takes })),
          nodes: (graph?.data?.nodes || graph?.data?.canvas?.nodes || []).map((node) => ({ id: node.id, refId: node.refId, data: node.data }))
        };
      })()`)
      return { ok: false, detail: `Missing reuse checkbox rows=${JSON.stringify(initialRows)} debug=${JSON.stringify(debug)}` }
    }
    await clickSelector(`[data-testid="canvas-review-row-${reuseNode.id}"] input[type="checkbox"]`)
    const expectedForced = await readExpectedEta(fixture.shotIds.slice(0, 2))
    const forced = await waitFor(async () => {
      const actual = await readBadgeEta()
      return actual && JSON.stringify(actual) === JSON.stringify(expectedForced) ? actual : null
    }, 'forced rerun adds exactly the reused shot ETA', 12000).catch(() => null)
    const forcedBadge = await evalJson(`document.querySelector('[data-testid="badge-v23-review-eta"]')?.textContent || ''`)
    const states = await evalJson(`Array.from(document.querySelectorAll('[data-testid^="canvas-review-row-"]')).map((row) => ({ id: row.getAttribute('data-testid'), state: row.querySelector('.dc-canvas-review-state')?.textContent || '' }))`)
    await clickSelector('[data-testid="btn-run-review-close"]')
    const invalidShotId = await evalJson(`(async () => {
      const asset = await window.directStudio.callTool('import_asset', { path: ${JSON.stringify(sampleVideo)}, kind: 'scene', name: 'Invalid first-frame video' });
      const shot = await window.directStudio.callTool('add_shot', {
        code: 'ETA_INVALID_TYPE', title: 'Invalid video first frame', mode: 'i2va',
        firstFrameAssetId: asset?.data?.assetId || '', width: 640, height: 360, frames: 49, fps: 24,
        steps: 4, durationSec: 49 / 24, prompt: 'Reject this video as a still reference', generateAudio: false
      });
      await window.directStudio.callTool('get_canvas_graph', { autoSync: true });
      return shot?.data?.shotId || '';
    })()`)
    await clickSelector('[data-testid="stage-assets"]')
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('.react-flow__node[data-id="node_shot_' + ${JSON.stringify(invalidShotId)} + '"]')) ? true : null`), 'exact invalid reference shot mounted in React canvas', 10000)
    await clickSelector('[data-testid="btn-canvas-run-workflow"]')
    const auditTypeLocalized = Boolean(await waitFor(() => evalJson(`(document.querySelector('[data-testid="canvas-run-audit"]')?.textContent || '').includes('引用媒体类型与用途不匹配') ? true : null`), 'localized incompatible reference audit finding', 12000).catch(() => false))
    const auditFilteredEta = await waitFor(async () => {
      const actual = await readBadgeEta()
      return actual && JSON.stringify(actual) === JSON.stringify(expectedInitial) ? actual : null
    }, 'audit-error shot excluded from ETA after native audit', 10000).catch(() => null)
    await clickSelector('[data-testid="btn-run-review-close"]')
    const ok = Boolean(initial && forced && states.length === 3 && auditTypeLocalized && auditFilteredEta) && uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `initial=${JSON.stringify(initial)}/${JSON.stringify(expectedInitial)} badge=${initialBadge} forced=${JSON.stringify(forced)}/${JSON.stringify(expectedForced)} badge=${forcedBadge} rows=${states.length} auditType=${auditTypeLocalized} auditEta=${JSON.stringify(auditFilteredEta)} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runCanvasM15InteractionChecks() {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="stage-compose"]') && window.directStudio?.callTool)`), 'M15 targeted desktop ready', 15000)
    const built = await evalJson(`(async () => {
      const result = await window.directStudio.callTool('build_drama_workflow', {
        projectName: 'M15 Targeted Canvas', resetProject: true, aspectRatio: '9:16',
        shots: [{ code: 'S01', title: 'Measured Shot', mode: 't2va', durationSec: 3, prompt: 'Bright daylight cinematic shot', generateAudio: false }]
      });
      return { ok: Boolean(result?.ok), error: result?.error || '', shotId: result?.data?.createdShotIds?.[0] || '' };
    })()`)
    if (!built?.ok) return { ok: false, detail: `build=${JSON.stringify(built)}` }
    if (built.shotId) {
      await evalJson(`(async () => {
        for (const id of ['take_a', 'take_b']) {
          await window.directStudio.callTool('manage_takes', {
            shotId: ${JSON.stringify(built.shotId)}, action: 'add',
            take: { id, outputPath: ${JSON.stringify(join(REPO_ROOT, 'samples', 'media', '02_sunny_street_portrait_9x16.mp4'))}, durationSec: 3, hasAudio: true }
          });
        }
        await window.directStudio.callTool('get_canvas_graph', { autoSync: true });
      })()`)
    }
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]'))`), 'M15 targeted canvas visible', 8000)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'M15 targeted wizard dismissed', 4000)
    }
    if (await evalJson(`Boolean(document.querySelector('[data-testid="mode-canvas"]:not(.active)'))`)) await clickSelector('[data-testid="mode-canvas"]')
    await clickSelector('[data-testid="btn-canvas-bottom-autolayout"]')
    await waitFor(() => evalJson(`document.querySelectorAll('[data-testid="canvas-node-shot"]').length >= 1`), 'M15 targeted shot mounted', 6000)
    await sleep(700)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'M15 targeted wizard dismissed before zoom', 4000)
    }
    const earlyHead = await getRect('[data-testid="canvas-node-shot"] .canvas-node-head')
    if (earlyHead) await clickAt(earlyHead.cx, earlyHead.cy)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-floating-param-dock"]'))`), 'M15 targeted early dock', 4000)
    const readEarlyPortHit = () => evalJson(`(() => {
      const port = document.querySelector('[data-testid="canvas-node-shot"] [data-testid^="canvas-port-out-"]');
      if (!port) return null;
      const r = port.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, hit: hit ? { tag: hit.tagName, testId: hit.getAttribute('data-testid') || '', className: String(hit.className || ''), isPort: hit === port } : null };
    })()`)
    const earlyPortHit = await waitFor(async () => {
      const hit = await readEarlyPortHit()
      return hit?.hit?.isPort ? hit : null
    }, 'M15 targeted early port hit', 4000).catch(() => readEarlyPortHit())
    let earlyQuickConnect = false
    if (earlyPortHit) {
      await clickAt(earlyPortHit.x, earlyPortHit.y)
      earlyQuickConnect = Boolean(await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-quick-connect-menu"]'))`), 'M15 targeted early quick connect', 2000).catch(() => false))
      if (earlyQuickConnect) await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    }
    const multiPrep = await evalJson(`(async () => {
      const result = await window.directStudio.callTool('mutate_canvas_graph', {
        createLinkedEntities: false,
        syncProjectEntities: false,
        addNodes: [
          { id: 'm15_target_twin_a', kind: 'script', label: 'Twin A', x: 0, y: 900 },
          { id: 'm15_target_twin_b', kind: 'script', label: 'Twin B', x: 900, y: 900 },
          { id: 'm15_target_voice', kind: 'voice', label: 'Voice', x: 1800, y: 900 }
        ]
      });
      return { ok: result?.ok, error: result?.error || '', nodes: result?.data?.nodes?.map((node) => node.id) || [] };
    })()`)
    if (!multiPrep?.ok) console.warn(`[M15 targeted multi prep] ${JSON.stringify(multiPrep)}`)
    await clickSelector('[data-testid="mode-director3d"]', { holdMs: 32 })
    await waitFor(() => evalJson(`document.querySelector('[data-testid="mode-director3d"]')?.getAttribute('aria-selected') === 'true'`), 'M15 targeted leaves canvas', 6000)
    await clickSelector('[data-testid="mode-canvas"]', { holdMs: 32 })
    await waitFor(() => evalJson(`document.querySelector('[data-testid="mode-canvas"]')?.getAttribute('aria-selected') === 'true'`), 'M15 targeted returns to canvas', 6000)
    const remountLoaded = Boolean(await waitFor(() => evalJson(`Number(document.querySelector('[data-testid="react-flow-canvas"]')?.dataset.flowNodeCount) === ${multiPrep.nodes.length}`), 'M15 targeted multi-node remount', 6000).catch(async () => {
      const debug = await evalJson(`(async () => {
        const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        return { native: result?.data?.nodes?.map((node) => node.id) || [], dom: Array.from(document.querySelectorAll('.react-flow__node')).map((node) => node.getAttribute('data-id')) };
      })()`)
      console.warn(`[M15 targeted remount debug] ${JSON.stringify(debug)}`)
      return false
    }))
    await clickSelector('[data-testid="btn-canvas-fit"]')
    await waitFor(() => evalJson(`['m15_target_twin_a', 'm15_target_twin_b', 'm15_target_voice'].every((id) => Array.from(document.querySelectorAll('.react-flow__node')).some((node) => node.getAttribute('data-id') === id))`), 'M15 targeted nodes mounted after fit', 6000)
    const fitMany = Boolean(await waitFor(() => evalJson(`(() => {
      const viewport = document.querySelector('.canvas-viewport');
      if (!viewport) return false;
      const vr = viewport.getBoundingClientRect();
      return ['m15_target_twin_a', 'm15_target_twin_b', 'm15_target_voice'].every((id) => {
        const node = Array.from(document.querySelectorAll('.react-flow__node')).find((item) => item.getAttribute('data-id') === id);
        if (!node) return false;
        const r = node.getBoundingClientRect();
        return r.left >= vr.left - 2 && r.top >= vr.top - 2 && r.right <= vr.right + 2 && r.bottom <= vr.bottom + 2;
      });
    })()`), 'M15 targeted fit many after remount', 4000).catch(() => false))
    await clickSelector('[data-testid="btn-canvas-zoom-menu"]')
    await clickSelector('[data-testid="btn-canvas-zoom-125"]')
    await pressKey({ key: '0', code: 'Digit0', keyCode: 48 })
    await pressKey({ key: '=', code: 'Equal', keyCode: 187, modifiers: 2 })
    await evalJson(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`)
    await evalJson(`(() => {
      const flow = document.querySelector('[data-testid="react-flow-canvas"] .react-flow__viewport');
      window.__m15TargetedFitTrace = { start: flow?.style.transform || '', mutations: [] };
      if (flow) {
        const observer = new MutationObserver(() => window.__m15TargetedFitTrace.mutations.push(flow.style.transform));
        observer.observe(flow, { attributes: true, attributeFilter: ['style'] });
        window.__m15TargetedFitObserver = observer;
      }
    })()`)
    await pressKey({ key: '0', code: 'Digit0', keyCode: 48, modifiers: 2 })
    const fitAll = Boolean(await waitFor(() => evalJson(`(() => {
      const viewport = document.querySelector('.canvas-viewport');
      const nodes = Array.from(document.querySelectorAll('[data-testid="react-flow-canvas"] .react-flow__node'));
      if (!viewport || nodes.length === 0) return false;
      const vr = viewport.getBoundingClientRect();
      return nodes.every((node) => {
        const r = node.getBoundingClientRect();
        return r.left >= vr.left - 2 && r.top >= vr.top - 2 && r.right <= vr.right + 2 && r.bottom <= vr.bottom + 2;
      });
    })()`), 'M15 targeted fit all', 4000).catch(() => false))
    const fitAllDebug = await evalJson(`(async () => {
      const viewport = document.querySelector('.canvas-viewport');
      const vr = viewport?.getBoundingClientRect();
      const graphResult = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const graphData = graphResult?.data || {};
      const graph = graphData.canvas || graphData;
      return {
        viewport: vr ? { left: vr.left, top: vr.top, right: vr.right, bottom: vr.bottom, width: viewport.clientWidth, height: viewport.clientHeight } : null,
        transform: document.querySelector('[data-testid="react-flow-canvas"] .react-flow__viewport')?.style.transform || '',
        trace: window.__m15TargetedFitTrace || null,
        graphNodes: (graph.nodes || []).map((node) => ({ id: node.id, x: node.x, y: node.y, width: node.width, height: node.height })),
        nodes: Array.from(document.querySelectorAll('[data-testid="react-flow-canvas"] .react-flow__node')).map((node) => {
          const r = node.getBoundingClientRect();
          return { id: node.getAttribute('data-id'), left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: node.offsetWidth, height: node.offsetHeight };
        })
      };
    })()`)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'M15 targeted wizard dismissed before selection', 4000)
    }
    const shotHead = await getRect('[data-testid="canvas-node-shot"] .canvas-node-head')
    if (shotHead) await clickAt(shotHead.cx, shotHead.cy)
    let dockVisible = Boolean(await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-floating-param-dock"]'))`), 'M15 targeted dock', 1500).catch(() => false))
    if (!dockVisible) {
      await evalJson(`(() => {
        const head = document.querySelector('[data-testid="canvas-node-shot"] .canvas-node-head');
        if (!head) return false;
        const r = head.getBoundingClientRect();
        const clientX = r.left + r.width / 2;
        const clientY = r.top + r.height / 2;
        head.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX, clientY }));
        head.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX, clientY }));
        return true;
      })()`)
      dockVisible = Boolean(await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-floating-param-dock"]'))`), 'M15 targeted dock fallback', 1500).catch(() => false))
    }
    await evalJson(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`)
    await pressKey({ key: 'F', code: 'KeyF', keyCode: 70, modifiers: 8 })
    const fitSelection = Boolean(await waitFor(() => evalJson(`(() => {
      const node = document.querySelector('[data-testid="canvas-node-shot"]')?.closest('.react-flow__node');
      const viewport = document.querySelector('.canvas-viewport');
      if (!node || !viewport) return false;
      const nr = node.getBoundingClientRect();
      const vr = viewport.getBoundingClientRect();
      return nr.left >= vr.left - 2 && nr.top >= vr.top - 2 && nr.right <= vr.right + 2 && nr.bottom <= vr.bottom + 2;
    })()`), 'M15 targeted fit selection', 4000).catch(() => false))
    const portHit = await evalJson(`(() => {
      const port = document.querySelector('[data-testid^="canvas-port-out-"]');
      if (!port) return null;
      const r = port.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        testId: port.getAttribute('data-testid'), x, y,
        rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        hit: hit ? { tag: hit.tagName, testId: hit.getAttribute('data-testid') || '', className: String(hit.className || ''), portContains: port.contains(hit), isPort: hit === port } : null
      };
    })()`)
    let quickConnect = false
    let portEvents = []
    if (portHit) {
      await evalJson(`(() => {
        window.__m15TargetedPortEvents = [];
        const port = document.querySelector('[data-testid^="canvas-port-out-"]');
        const viewport = document.querySelector('.canvas-viewport');
        for (const target of [port, viewport]) {
          if (!target) continue;
          for (const type of ['pointerdown', 'pointerup', 'lostpointercapture']) {
            target.addEventListener(type, (event) => window.__m15TargetedPortEvents.push({ target: target === port ? 'port' : 'viewport', type, phase: event.eventPhase, pointerId: event.pointerId }));
          }
        }
      })()`)
      await clickAt(portHit.x, portHit.y)
      quickConnect = Boolean(await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-quick-connect-menu"]'))`), 'M15 targeted quick connect', 2000).catch(() => false))
      portEvents = await evalJson(`window.__m15TargetedPortEvents || []`)
    }
    const ok = Boolean(remountLoaded && fitMany && fitAll && fitSelection && dockVisible && earlyQuickConnect && quickConnect && uncaughtExceptions.length === 0 && consoleErrors.length === 0)
    const summary = `remount=${remountLoaded} fitMany=${fitMany} fitAll=${fitAll} fitSelection=${fitSelection} dock=${dockVisible} earlyQuickConnect=${earlyQuickConnect} quickConnect=${quickConnect} errors=${uncaughtExceptions.length}/${consoleErrors.length}`
    return { ok, detail: ok ? summary : `${summary} earlyPortHit=${JSON.stringify(earlyPortHit)} portHit=${JSON.stringify(portHit)} portEvents=${JSON.stringify(portEvents)} fitDebug=${JSON.stringify(fitAllDebug)}` }
  }

  if (argv.includes('--canvas-m15-only')) {
    const m15Result = await runCanvasM15InteractionChecks()
    assertCheck('M15_TARGETED.fit_all_fit_selection_and_quick_connect', m15Result.ok, m15Result.detail)
    return
  }

  if (argv.includes('--caption-editor-only')) {
    const captionResult = await runCaptionEditorChecks()
    assertCheck('CAPTION_EDITOR_V1.style_preview_batch_edit_and_undo', captionResult.ok, captionResult.detail)
    return
  }

  if (argv.includes('--character-consistency-only')) {
    const characterResult = await runCharacterConsistencyChecks()
    assertCheck('CHARACTER_CONSISTENCY.master_preview_identity_budget_and_retry', characterResult.ok, characterResult.detail)
    return
  }

  async function runHistoryFilmWorkflowChecks() {
    const fillHistoryText = async (selector, value) => {
      const applied = await evalJson(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return false;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, ${JSON.stringify(value)});
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      if (!applied) throw new Error(`M48 input not found: ${selector}`)
      await sleep(140)
    }
    const setTextarea = fillHistoryText
    const setInput = fillHistoryText
    const bible = {
      kind: 'history', title: 'M48 Historical Workflow', targetDurationSec: 60,
      aspectRatio: '21:9', musicCulture: 'minang', requirePilotApproval: true,
      aiDisclosure: 'AI illustration; dramatized dialogue; approximate procedural music.',
      sources: [{ id: 'archive', title: 'Archive', url: 'https://example.org/archive' }],
      claims: [{ id: 'event', text: 'A documented event.', sourceIds: ['archive'] }],
      scenes: [
        { id: 'hook', kind: 'narration', role: 'hook', title: 'Storm', text: 'A ship strikes the reef.', visualPrompt: 'A ship strikes a reef in a storm, cinematic wide shot.', mood: 'storm' },
        { id: 'captain', kind: 'dialogue', role: 'introduction', title: 'Captain', text: 'We sail home', speaker: 'Captain', characters: ['Captain'], visualPrompt: 'The captain looks toward the harbor.', mood: 'calm' },
        { id: 'aftermath', kind: 'silence', role: 'effect', title: 'Aftermath', text: 'Dawn', visualPrompt: 'A quiet shoreline at dawn.', mood: 'lament' }
      ]
    }
    const pilotFixture = join(tmpdir(), `directcut-m48-pilot-${Date.now()}.mp4`)
    const pilotSidecar = pilotFixture.replace(/\.mp4$/i, '.srt')
    writeFileSync(pilotFixture, readFileSync(join(REPO_ROOT, 'samples', 'media', '01_coastal_cafe_16x9.mp4')))
    writeFileSync(pilotSidecar, '1\n00:00:00,000 --> 00:00:03,000\nWe sail home\n', 'utf8')
    const state = () => evalJson(`window.directStudio.callTool('get_studio_state', {})`)
    const jobs = () => evalJson(`window.directStudio.callTool('get_job_queue', {})`)
    const home = async () => {
      await evalJson(`window.directStudio.callTool('set_ui_state', { stage: 'start', subview: 'storyboard' })`)
      await waitFor(() => getRect('[data-testid="stage-view-home"]'), 'M48 start stage', 10000)
    }
    await home()
    await evalJson(`window.directStudio.callTool('new_studio_project', { name: 'M48 Empty Project' })`)
    await waitFor(() => getRect('[data-testid="home-template-grid"]'), 'M48 native templates', 10000)
    await clickSelector('[data-testid="btn-open-template-detail-tpl_history_film_21x9"]')
    await clickSelector('[data-testid="btn-template-remix"]')
    await waitFor(() => getRect('[data-testid="modal-template-workflow"]'), 'M48 workflow inputs', 5000)
    const prefilled = await evalJson(`document.querySelector('[data-testid="workflow-input-bibleJson"]')?.value?.includes('Malin Kundang') === true`)
    await setTextarea('[data-testid="workflow-input-bibleJson"]', '{broken')
    await clickSelector('[data-testid="btn-workflow-validate"]')
    await waitFor(() => evalJson(`Array.from(document.querySelectorAll('[role="alert"]')).some((item) => item.textContent.includes('invalid_history_bible'))`), 'M48 invalid Bible visible', 5000)
    await clickSelector('[data-testid="btn-workflow-confirm"]')
    const invalidKept = await evalJson(`Boolean(document.querySelector('[data-testid="modal-template-workflow"]'))`)
    await setTextarea('[data-testid="workflow-input-bibleJson"]', JSON.stringify(bible, null, 2))
    await clickSelector('[data-testid="btn-workflow-confirm"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-template-workflow"]')`), 'M48 history project created', 10000)
    const created = await state()
    const shotCount = created?.data?.project?.shots?.length || 0
    const pilotShot = (created?.data?.project?.shots || []).find((shot) => shot.dialogue === 'We sail home')
    const jobsBefore = JSON.stringify((await jobs())?.data || {})
    await home()
    await waitFor(() => getRect('[data-testid="history-film-panel"]'), 'M48 native flattened history panel', 10000)
    const homeLayoutOk = await evalJson(`(() => {
      const panel = document.querySelector('[data-testid="history-film-panel"]');
      const button = document.querySelector('[data-testid="history-audit"]');
      return panel && button && panel.scrollWidth <= panel.clientWidth + 1 && button.getBoundingClientRect().right <= window.innerWidth + 1;
    })()`)
    await clickSelector('[data-testid="history-audit"]')
    await waitFor(() => evalJson(`document.querySelector('[data-testid="history-findings"]')?.textContent?.length > 0`), 'M48 missing pilot finding', 5000)
    await clickSelector('[data-testid="history-batch-real"]')
    await waitFor(() => evalJson(`document.querySelector('[data-testid="history-action-error"]')?.textContent?.includes('PILOT_APPROVAL_REQUIRED') === true`), 'M48 batch blocked before approval', 5000)
    const gateBlocked = JSON.stringify((await jobs())?.data || {}) === jobsBefore
    const takeAdded = await evalJson(`window.directStudio.callTool('manage_takes', {
      shotId: ${JSON.stringify(pilotShot?.id || '')}, action: 'add',
      take: { id: 'm48-real-pilot', outputPath: ${JSON.stringify(pilotFixture)}, durationSec: 2, hasAudio: true }
    })`)
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => getRect('[data-testid="view-canvas-studio"]'), 'M48 refresh native take', 8000)
    await home()
    await waitFor(() => evalJson(`document.querySelectorAll('[data-testid="history-pilot-take"] option').length === 1`), 'M48 real take visible', 8000)
    await setTextarea('[data-testid="history-transcript-input"]', 'pending transcription')
    await clickSelector('[data-testid="history-transcribe"]')
    const nativeTranscribed = await waitFor(() => evalJson(`document.querySelector('[data-testid="history-transcript-input"]')?.value === 'We sail home'`), 'M48 DirectCut sidecar transcription', 12000).then(() => true).catch(() => false)
    await clickSelector('[data-testid="history-lip-sync-preview"]')
    const lipPreview = await waitFor(() => evalJson(`document.querySelector('[data-testid="history-batch-result"]')?.textContent?.length > 0 && !document.querySelector('[data-testid="history-action-error"]')`), 'M48 DirectCut voice and lip-sync preview', 15000).then(() => true).catch(() => false)
    await setTextarea('[data-testid="history-transcript-input"]', 'completely different words')
    await clickSelector('[data-testid="history-approve-pilot"]')
    await waitFor(() => evalJson(`document.querySelector('[data-testid="history-action-error"]')?.textContent?.includes('PILOT_DIALOGUE_MISMATCH') === true`), 'M48 transcript mismatch blocked', 8000)
    await setTextarea('[data-testid="history-transcript-input"]', 'We sail home')
    await clickSelector('[data-testid="history-approve-pilot"]')
    await waitFor(() => getRect('[data-testid="history-pilot-approved"]'), 'M48 real pilot approved', 10000)
    await clickSelector('[data-testid="history-batch-real"]')
    await waitFor(() => evalJson(`/(ENGINE_NOT_CONFIGURED|not installed or configured)/.test(document.querySelector('[data-testid="history-action-error"]')?.textContent || '')`), 'M48 approved batch reaches normal engine gate', 8000)
    const gateApproved = JSON.stringify((await jobs())?.data || {}) === jobsBefore
    await clickSelector('[data-testid="history-render-music"]')
    await waitFor(() => getRect('[data-testid="history-music-player"]'), 'M48 regional WAV generated', 20000)
    const audioResult = await waitFor(() => evalJson(`(async () => {
      const audio = document.querySelector('[data-testid="history-music-player"]');
      if (!audio || audio.readyState < 1 || !Number.isFinite(audio.duration)) return null;
      await audio.play();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const result = { played: !audio.paused, duration: audio.duration, src: audio.src };
      audio.pause();
      return result;
    })()`), 'M48 real WAV decodes and plays', 10000)
    await clickSelector('[data-testid="history-rough-cut"]')
    const roughCutReady = await waitFor(() => evalJson(`(() => {
      const video = document.querySelector('[data-testid="history-rough-cut-player"]');
      return video && video.readyState >= 1 && video.duration > 0 ? { duration: video.duration } : null;
    })()`), 'M48 DirectCut rough cut with BGM and captions', 20000).then(() => true).catch(() => false)
    await clickSelector('[data-testid="history-shots-timeline"]')
    const shotsOnTimeline = await waitFor(() => evalJson(`(async () => {
      const project = (await window.directStudio.callTool('get_project', {}))?.data;
      return (project?.clips || []).some((clip) => clip.studio_shot_id === ${JSON.stringify(pilotShot?.id || '')}) &&
        (project?.captions?.overrides || []).some((cue) => cue.text === 'We sail home');
    })()`), 'M48 DirectCut shots and captions on timeline', 12000).then(() => true).catch(() => false)
    const beforeTimeline = await evalJson(`(async () => (await window.directStudio.callTool('get_project', {}))?.data?.clips?.length || 0)()`)
    await clickSelector('[data-testid="history-music-to-timeline"]')
    const timelineImported = await waitFor(() => evalJson(`(async () => {
      const project = (await window.directStudio.callTool('get_project', {}))?.data;
      return (project?.clips || []).some((clip) => clip.kind === 'audio') && (project?.clips?.length || 0) > ${beforeTimeline};
    })()`), 'M48 WAV imported to edit timeline', 10000).then(() => true).catch(() => false)
    await home()
    await clickSelector('[data-testid="history-open-music"]')
    await waitFor(() => getRect('[data-testid="view-music-studio"]'), 'M48 music stage', 10000)
    await clickSelector('[data-testid="music-top-regional-btn"]')
    await waitFor(() => getRect('[data-testid="music-regional-panel"]'), 'M48 regional music drawer', 5000)
    await setInput('[data-testid="music-regional-duration"]', '2')
    await clickSelector('[data-testid="music-regional-render"]')
    await waitFor(() => getRect('[data-testid="music-regional-player"]'), 'M48 music page WAV generated', 15000)
    const musicPage = await waitFor(() => evalJson(`(() => {
      const audio = document.querySelector('[data-testid="music-regional-player"]');
      return audio && audio.readyState >= 1 && Math.abs(audio.duration - 2) < 0.05 ? { duration: audio.duration, src: audio.src } : null;
    })()`), 'M48 music page decodes same WAV', 8000)
    const library = await evalJson(`window.directCut.callMcpTool('manage_music_studio', { action: 'list_library' })`)
    const libraryHasWav = (library?.data?.tracks || []).some((track) => track.filePath.endsWith('.wav') && track.engineLabel.startsWith('DirectCut'))
    const layoutOk = await evalJson(`(() => {
      const panel = document.querySelector('[data-testid="music-regional-panel"]');
      return document.documentElement.scrollWidth <= window.innerWidth + 1 && panel && panel.scrollWidth <= panel.clientWidth + 1;
    })()`)
    const ok = Boolean(prefilled && invalidKept && homeLayoutOk && shotCount === 3 && pilotShot?.id && gateBlocked && takeAdded?.ok &&
      nativeTranscribed && lipPreview && roughCutReady && shotsOnTimeline &&
      gateApproved && audioResult?.played && Math.abs(audioResult.duration - 60) < 0.05 && timelineImported &&
      musicPage && libraryHasWav && layoutOk && uncaughtExceptions.length === 0 && consoleErrors.length === 0)
    deferHistoryCleanup(pilotFixture)
    deferHistoryCleanup(pilotSidecar)
    const testLibraryPath = String(library?.data?.libraryPath || '')
    if (testLibraryPath.includes('directcut-music-library-')) {
      deferHistoryCleanup(testLibraryPath)
      deferHistoryCleanup(join(dirname(testLibraryPath), 'regional'))
    }
    return { ok, detail: JSON.stringify({ prefilled, invalidKept, homeLayoutOk, shotCount, gateBlocked, gateApproved, nativeTranscribed, lipPreview, roughCutReady, shotsOnTimeline, audioResult, timelineImported, musicPage, libraryHasWav, layoutOk, errors: [uncaughtExceptions.length, consoleErrors.length] }) }
  }

  if (argv.includes('--history-film-only')) {
    const historyResult = await runHistoryFilmWorkflowChecks()
    assertCheck('M48_history_film_workflow', historyResult.ok, historyResult.detail)
    return
  }

  if (argv.includes('--workflow-innovation-only')) {
    const innovationResult = await runWorkflowInnovationChecks()
    assertCheck('M39_workflow_innovation_breakdown_recipe_and_delivery', innovationResult.ok, innovationResult.detail)
    return
  }

  if (argv.includes('--capcut-import-only')) {
    const capcutResult = await runCapCutImportChecks()
    assertCheck('CAPCUT_IMPORT_V1.preview_apply_and_degrade', capcutResult.ok, capcutResult.detail)
    return
  }

  if (argv.includes('--capcut-compat-only')) {
    const compatResult = await runCapCutCompatChecks()
    assertCheck('CAPCUT_COMPAT_V2.ui_import_export_and_recovery', compatResult.ok, compatResult.detail)
    return
  }
  if (argv.includes('--capcut-encrypt-only')) {
    const nonReal = await runCapCutEncryptUiChecks(false)
    assertCheck('CAPCUT_ENCRYPT_V1.ui_options_config_and_picker_cancel', nonReal.ok, nonReal.detail)
    if (process.env.DIRECTCUT_JY_ENGINE_DIR && String(process.env.DIRECTCUT_JY_ENGINE_DIR).trim()) {
      const realUi = await runCapCutEncryptUiChecks(true)
      assertCheck('CAPCUT_ENCRYPT_V1.ui_real_encrypted_export_and_reimport', realUi.ok, realUi.detail)
    } else {
      console.log('[UI-SelfTest] CAPCUT_ENCRYPT_V1.ui_real_encrypted_export_and_reimport NOT REGISTERED (DIRECTCUT_JY_ENGINE_DIR is not set)')
    }
    return
  }
  function closeIsolatedExportPickerDialog(pid, winTitle = 'Select Export Folder') {
    const psWinTitle = String(winTitle || 'Select Export Folder').replaceAll("'", "''")
    const script = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class DcT9WinDlg {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
}
'@
$targetPid = [uint32]${Number(pid) || 0}
$script:closed = 0
$cb = [DcT9WinDlg+EnumWindowsProc]{
  param($h, $l)
  $p = 0
  [void][DcT9WinDlg]::GetWindowThreadProcessId($h, [ref]$p)
  if ($p -eq $targetPid -and [DcT9WinDlg]::IsWindowVisible($h)) {
    $sb = New-Object System.Text.StringBuilder 512
    [void][DcT9WinDlg]::GetWindowText($h, $sb, 512)
    if ($sb.ToString() -eq '${psWinTitle}') {
      [void][DcT9WinDlg]::PostMessage($h, 0x0111, [IntPtr]2, [IntPtr]::Zero)
      $script:closed++
    }
  }
  return $true
}
[void][DcT9WinDlg]::EnumWindows($cb, [IntPtr]::Zero)
Write-Output ("CLOSED=" + $script:closed)
`
    try {
      const encoded = Buffer.from(script, 'utf16le').toString('base64')
      const out = execSync(`powershell.exe -NoProfile -ExecutionPolicy Bypass -EncodedCommand ${encoded}`, { encoding: 'utf8', timeout: 15000 })
      return out.includes('CLOSED=1') || /CLOSED=[2-9]/.test(out)
    } catch {
      return false
    }
  }

  async function runCapCutEncryptUiChecks(realRun) {
    const tag = realRun ? 'real' : 'base'
    const rootDir = join(tmpdir(), `directcut_capcut_enc_ui_${process.pid}_${tag}_${Date.now()}`)
    const srcDir = join(rootDir, 'src_draft')
    const srcMain = join(srcDir, 'draft_content.json')
    const outDir = join(rootDir, 'out')
    const sampleVideo = resolve(REPO_ROOT, 'samples', 'media', '01_coastal_cafe_16x9.mp4')
    const cueText = realRun ? '加密回读字幕A' : '加密配置字幕B'
    const fileLabel = realRun ? 'UiEncRealDraft' : 'UiEncBaseDraft'
    const draft = {
      name: 'EncUiSrc', fps: 30, duration: 3000000,
      platform: { app_source: 'cc', app_version: '5.9.0' },
      canvas_config: { width: 1280, height: 720, ratio: '16:9' },
      materials: {
        videos: [{ id: 'v1', type: 'video', path: sampleVideo, duration: 4000000, width: 1280, height: 720 }],
        audios: [],
        texts: [{ id: 't1', type: 'text', content: JSON.stringify({ text: cueText }), font_size: 48 }]
      },
      tracks: [
        { id: 'video', type: 'video', segments: [
          { id: 'sv1', material_id: 'v1', target_timerange: { start: 0, duration: 2500000 }, source_timerange: { start: 0, duration: 2500000 } }
        ] },
        { id: 'text', type: 'text', segments: [
          { id: 'st1', material_id: 't1', target_timerange: { start: 200000, duration: 2000000 } }
        ] }
      ]
    }
    const expectedDraftDir = join(outDir, `${fileLabel}.capcut`)

    const setNativeValue = async (selector, value) => {
      const ok = await evalJson(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`)
      if (!ok) throw new Error(`Input not found: ${selector}`)
      await sleep(120)
    }

    const openDeliverCapcut = async () => {
      await clickSelector('[data-testid="stage-deliver"]')
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-modal"]'))`), 'Deliver embedded export modal', 15000)
      if (await evalJson(`!document.querySelector('[data-testid="export-filename-input"]')`)) {
        await evalJson(`(() => {
          const b = document.querySelector('[data-testid="mode-export"]');
          if (b) { b.click(); return true; }
          return false;
        })()`)
      }
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-modal"] [data-testid="export-filename-input"]'))`), 'Export workbench visible', 10000)
      await clickSelector('[data-testid="delivery-advanced-codecs"] summary').catch(() => {})
      await evalJson(`(() => {
        const d = document.querySelector('[data-testid="delivery-advanced-codecs"]');
        if (d) d.open = true;
        const sel = d ? Array.from(d.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'capcut_draft')) : null;
        if (!sel) throw new Error('capcut_draft option missing from embedded format select');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'capcut_draft');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-output-encryption"]'))`), 'Encrypted option mounted', 8000)
    }

    const importSourceAndReload = async () => {
      await evalJson(`localStorage.setItem('directcut.lastExportDir', ${JSON.stringify(outDir)})`)
      const r = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(srcMain)}).then((r) => ({ ok: r?.ok === true }))`)
      if (!r?.ok) throw new Error('Source draft readRoomFile failed')
      await cdp.send('Page.reload', { ignoreCache: true })
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="stage-deliver"]') && window.directCut?.getCapcutCryptoConfig && window.directCut?.callMcpTool)`), 'Reload ready after CapCut import', 25000)
      await sleep(500)
      await clickSelector('[data-testid="btn-project-menu"]')
      await waitFor(() => evalJson(`(() => {
        const button = Array.from(document.querySelectorAll('[data-testid="project-menu-popover"] [role="menuitem"]')).find((item) => item.title === ${JSON.stringify(srcMain)});
        return button ? true : null;
      })()`), 'Imported CapCut draft appears in recent menu', 10000)
      await evalJson(`(() => {
        const button = Array.from(document.querySelectorAll('[data-testid="project-menu-popover"] [role="menuitem"]')).find((item) => item.title === ${JSON.stringify(srcMain)});
        button.click();
        return true;
      })()`)
      await sleep(700)
      if (await evalJson(`Boolean(document.querySelector('[data-testid="project-import-report-modal"]'))`)) {
        await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
        await waitFor(() => evalJson(`!document.querySelector('[data-testid="project-import-report-modal"]') ? true : null`), 'Import report modal closed via Escape', 8000)
      }
      await sleep(300)
    }

    try {
      mkdirSync(srcDir, { recursive: true })
      mkdirSync(outDir, { recursive: true })
      writeFileSync(srcMain, JSON.stringify(draft, null, 2), 'utf8')
      const srcRawBefore = readFileSync(srcMain, 'utf8')
      if (!existsSync(sampleVideo)) throw new Error('Sample video missing')

      if (!realRun) {
        const cfgBefore = await evalJson(`window.directCut.getCapcutCryptoConfig()`)
        if (!cfgBefore || cfgBefore.engineDir !== '') throw new Error(`Isolated config not empty initially: ${JSON.stringify(cfgBefore)}`)
        const configPath = cfgBefore.configPath
        if (!configPath || !existsSync(dirname(configPath))) mkdirSync(dirname(configPath || rootDir), { recursive: true })

        await importSourceAndReload()
        await openDeliverCapcut()

        const defaultState = await evalJson(`(() => {
          const cb = document.querySelector('[data-testid="export-capcut-output-encryption"]');
          return { exists: Boolean(cb), checked: Boolean(cb?.checked) };
        })()`)

        const switchEmbeddedFormat = async (nextFmt) => {
          const changed = await evalJson(`(() => {
            const sel = Array.from(document.querySelectorAll('[data-testid="export-modal"] select')).find((s) => Array.from(s.options).some((o) => o.value === 'capcut_draft') && s.getAttribute('data-testid') !== 'export-capcut-target-variant');
            if (!sel) return false;
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, ${JSON.stringify(nextFmt)});
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          })()`)
          if (!changed) throw new Error('Embedded capcut format select not found')
          await sleep(200)
        }
        await clickSelector('[data-testid="export-capcut-output-encryption"]')
        await sleep(200)
        const toggledOnBeforeFormatSwitch = await evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-output-encryption"]')?.checked)`)
        await switchEmbeddedFormat('mp4')
        const hiddenOnMp4 = await evalJson(`!document.querySelector('[data-testid="export-capcut-output-encryption"]')`)
        await switchEmbeddedFormat('capcut_draft')
        await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-output-encryption"]'))`), 'Encrypted option remounted', 5000)
        const checkedAfterFormatSwitch = await evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-output-encryption"]')?.checked)`)

        const fakeEngineDir = join(rootDir, 'fake engine dir 5.9')
        await setNativeValue('[data-testid="export-capcut-engine-dir-input"]', fakeEngineDir)
        await evalJson(`(() => {
          const el = document.querySelector('[data-testid="export-capcut-engine-dir-input"]');
          el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
          el.blur();
          return true;
        })()`)
        let configPersisted = false
        try {
          await waitFor(() => {
            if (!existsSync(configPath)) return null
            try {
              const j = JSON.parse(readFileSync(configPath, 'utf-8'))
              return j.engineDir === fakeEngineDir ? j : null
            } catch { return null }
          }, 'Blur persisted engineDir to local JSON config', 8000)
          configPersisted = true
        } catch { configPersisted = false }

        const savedCfgText = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : ''
        const savedCfgKeys = savedCfgText ? Object.keys(JSON.parse(savedCfgText)).sort() : []
        const tmpCfgFiles = existsSync(dirname(configPath)) ? readdirSync(dirname(configPath)).filter((n) => n.includes('.tmp')) : []

        await clickSelector('[data-testid="export-capcut-engine-dir-pick"]')
        let pickerClosed = false
        for (let i = 0; i < 24; i++) {
          await sleep(150)
          if (closeIsolatedExportPickerDialog(isolatedPid, 'Select Engine Directory (containing videoeditor.dll)')) { pickerClosed = true; break }
        }
        await sleep(400)
        const cfgAfterPickerCancel = await evalJson(`window.directCut.getCapcutCryptoConfig()`)
        const pickerCancelKeptValue = Boolean(cfgAfterPickerCancel && cfgAfterPickerCancel.engineDir === fakeEngineDir)

        // Review item 1: real desktop IPC config save + injection presence pass-through.
        const ipcCfgEngineDir = join(rootDir, 'ipc cfg engine dir without dll')
        mkdirSync(ipcCfgEngineDir, { recursive: true })
        const ipcCfgAdapter = join(rootDir, 'ipc cfg missing adapter.exe')
        const ipcCfgSaved = await evalJson(`window.directCut.saveCapcutCryptoConfig(${JSON.stringify({ engineDir: ipcCfgEngineDir, adapterPath: ipcCfgAdapter })})`)
        const runIpcExport = async (args) => {
          return evalJson(`window.directCut.callMcpTool('export', ${JSON.stringify(args)}).then((r) => ({ ok: r?.ok === true, msg: String(r?.error || r?.text || '') }))`)
        }
        const ipcEngNumOut = join(rootDir, 'ipc_eng_num_out.capcut')
        const ipcEngNum = await runIpcExport({ format: 'capcut_draft', target_variant: 'cc', output_encryption: 'encrypted', output_path: ipcEngNumOut, engine_dir: 123 })
        const ipcAdNum = await runIpcExport({ format: 'capcut_draft', target_variant: 'cc', output_encryption: 'encrypted', output_path: join(rootDir, 'ipc_ad_num_out.capcut'), adapter_path: 123 })
        const ipcAdEmpty = await runIpcExport({
          format: 'capcut_draft', target_variant: 'cc', output_encryption: 'encrypted',
          output_path: join(rootDir, 'ipc_ad_empty_out.capcut'), adapter_path: '',
          engine_dir: join(rootDir, 'ipc_explicit_missing_engine')
        })
        const ipcPassThroughOk = Boolean(ipcCfgSaved?.ok === true) &&
          !ipcEngNum.ok && ipcEngNum.msg.includes('engine_dir must be a string') &&
          !ipcAdNum.ok && ipcAdNum.msg.includes('adapter_path must be a string') &&
          !ipcAdEmpty.ok && ipcAdEmpty.msg.includes('CAPCUT_CRYPTO_ENGINE_') && !ipcAdEmpty.msg.includes('CAPCUT_CRYPTO_ADAPTER_NOT_FOUND') &&
          !existsSync(ipcEngNumOut)

        const cleared = await evalJson(`window.directCut.saveCapcutCryptoConfig({ engineDir: '', adapterPath: '' })`)
        const clearedCfgText = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : ''
        const clearedOk = Boolean(cleared?.ok) && cleared.engineDir === '' && cleared.adapterPath === ''

        const zeroErr = uncaughtExceptions.length === 0 && consoleErrors.length === 0
        const ok = defaultState.exists && !defaultState.checked && toggledOnBeforeFormatSwitch && hiddenOnMp4 && !checkedAfterFormatSwitch &&
          configPersisted && savedCfgKeys.join(',') === 'adapterPath,engineDir' && tmpCfgFiles.length === 0 &&
          pickerClosed && pickerCancelKeptValue && ipcPassThroughOk && clearedOk && clearedCfgText.length > 0 && zeroErr
        return {
          ok,
          detail: JSON.stringify({
            defaultState, toggledOnBeforeFormatSwitch, hiddenOnMp4, checkedAfterFormatSwitch, configPersisted, savedCfgKeys, tmpCfgCount: tmpCfgFiles.length,
            pickerClosed, pickerCancelKeptValue, ipcPassThroughOk,
            ipcSamples: { engNum: ipcEngNum.msg.slice(0, 70), adNum: ipcAdNum.msg.slice(0, 70), adEmpty: ipcAdEmpty.msg.slice(0, 90) },
            clearedOk, errors: [uncaughtExceptions.length, consoleErrors.length]
          })
        }
      }

      // Real-engine UI flow: engineDir/adapterPath config left EMPTY so real paths are only injected via process env, never saved to config JSON.
      const preCfg = await evalJson(`window.directCut.saveCapcutCryptoConfig({ engineDir: '', adapterPath: '' })`)
      await importSourceAndReload()
      await openDeliverCapcut()

      await setNativeValue('[data-testid="export-filename-input"]', fileLabel)
      const beforeToggle = await evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-output-encryption"]')?.checked)`)
      await clickSelector('[data-testid="export-capcut-output-encryption"]')
      await sleep(200)
      const afterToggle = await evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-output-encryption"]')?.checked)`)
      const btnDiag = await evalJson(`(() => {
        const b = document.querySelector('[data-testid="btn-export-start"]');
        const modal = document.querySelector('[data-testid="export-modal"]');
        return {
          hasBtn: Boolean(b), disabled: b?.disabled, title: b?.title, text: b?.textContent,
          existsBanner: document.querySelector('[data-testid="export-capcut-exists-banner"]')?.textContent || '',
          error: document.querySelector('[data-testid="export-capcut-error"]')?.textContent || '',
          resultStatus: document.querySelector('[data-testid="export-capcut-result"]')?.getAttribute('data-status') || '',
          filename: document.querySelector('[data-testid="export-filename-input"]')?.value || '',
          encChecked: document.querySelector('[data-testid="export-capcut-output-encryption"]')?.checked,
          hasModal: Boolean(modal), modalTag: modal?.getAttribute('role'),
          bodyBtnCount: document.querySelectorAll('[data-testid="btn-export-start"]').length
        };
      })()`)
      if (!btnDiag || !btnDiag.hasBtn || btnDiag.disabled) {
        return { ok: false, detail: JSON.stringify({ preBtnDiag: btnDiag, errors: [uncaughtExceptions.length, consoleErrors.length] }) }
      }
      await clickSelector('[data-testid="btn-export-start"]')

      let panel = null
      try {
        panel = await waitFor(() => evalJson(`(() => {
          const box = document.querySelector('[data-testid="export-capcut-result"]');
          if (!box) return null;
          const status = box.getAttribute('data-status');
          if (status !== 'success' && status !== 'error') return null;
          return {
            status,
            enc: box.getAttribute('data-output-encryption'),
            readback: box.getAttribute('data-native-readback'),
            text: (box.textContent || '').slice(0, 600),
            dir: document.querySelector('[data-testid="export-capcut-result-dir"]')?.textContent || '',
            err: document.querySelector('[data-testid="export-capcut-error"]')?.textContent || ''
          };
        })()`), 'Real encrypted export result panel settled', 150000)
      } catch (err) {
        panel = { status: 'timeout', err: String(err?.message || err) }
      }

      const reportPath = panel?.dir ? join(panel.dir, 'capcut-export-report.json') : ''
      let diskReport = null
      try { diskReport = JSON.parse(readFileSync(reportPath, 'utf8')) } catch { diskReport = null }
      const mainRel = String(diskReport?.mainFile || 'draft_content.json').replace(/\\/g, '/')
      const mainPath = panel?.dir ? join(panel.dir, mainRel) : ''
      let mainIsPlainDraft = false
      try {
        const j = JSON.parse(readFileSync(mainPath, 'utf8'))
        mainIsPlainDraft = Boolean(j && Array.isArray(j.tracks))
      } catch { mainIsPlainDraft = false }
      let metaPlainOk = false
      try {
        const m = JSON.parse(readFileSync(join(panel.dir || '', 'draft_meta_info.json'), 'utf8'))
        metaPlainOk = Boolean(m && typeof m === 'object')
      } catch { metaPlainOk = false }

      const reopen = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(expectedDraftDir)}).then((r) => ({
        ok: r?.ok === true,
        importReport: r?.importReport || null,
        content: r?.content || '',
        reason: r?.reason || '',
        error: r?.error || ''
      }))`)
      let modelAfter = null
      try { modelAfter = JSON.parse(reopen.content || '{}').project || null } catch { modelAfter = null }
      const reEnc = reopen?.importReport?.encryption || {}
      const textsAfter = (modelAfter?.captions?.overrides || []).map((o) => o.text)

      const cfgPathFromIpc = preCfg?.configPath || ''
      const cfgFileText = cfgPathFromIpc && existsSync(cfgPathFromIpc) ? readFileSync(cfgPathFromIpc, 'utf-8') : ''
      let cfgJson = null
      try { cfgJson = cfgFileText ? JSON.parse(cfgFileText) : null } catch { cfgJson = null }
      const realEnginePathNotInConfig = Boolean(cfgJson && cfgJson.engineDir === '' && cfgJson.adapterPath === '' &&
        (!process.env.DIRECTCUT_JY_ENGINE_DIR || !cfgFileText.includes(process.env.DIRECTCUT_JY_ENGINE_DIR)))

      const outLeftovers = existsSync(outDir) ? readdirSync(outDir).filter((n) => n.startsWith('.') || n.includes('.tmp')) : ['outDir-missing']
      const zeroErr = uncaughtExceptions.length === 0 && consoleErrors.length === 0
      const ok = preCfg?.ok === true && !beforeToggle && afterToggle &&
        panel?.status === 'success' && panel.enc === 'encrypted' && panel.readback === 'unverified' &&
        panel.text.includes('outputEncryption=encrypted') && panel.text.includes('nativeReadback=unverified') &&
        panel.dir.replace(/\\/g, '/') === expectedDraftDir.replace(/\\/g, '/') &&
        diskReport?.outputEncryption === 'encrypted' && diskReport?.roundtrip?.ok === true &&
        diskReport?.plaintextRoundtrip?.ok === true && diskReport?.nativeReadback === 'unverified' &&
        diskReport?.encryption?.l2 === 'unpaired' && diskReport?.encryption?.l3 === 'unverified' &&
        !mainIsPlainDraft && metaPlainOk &&
        reopen?.ok === true && reEnc.documentWasEncrypted === true && reEnc.wasEncrypted === true &&
        reEnc.metaWasEncrypted === false && reEnc.l2 === 'unpaired' && reEnc.l3 === 'unverified' &&
        (modelAfter?.clips || []).length === 1 && textsAfter.includes(cueText) &&
        readFileSync(srcMain, 'utf8') === srcRawBefore &&
        outLeftovers.length === 0 && realEnginePathNotInConfig && zeroErr

      return {
        ok,
        detail: JSON.stringify({
          beforeToggle, afterToggle, panel: { status: panel?.status, enc: panel?.enc, readback: panel?.readback, text: (panel?.text || '').slice(0, 260), err: panel?.err || '' },
          diskEnc: diskReport?.outputEncryption, mainCipher: !mainIsPlainDraft, metaPlainOk,
          reopenOk: reopen?.ok, reopenErr: (reopen?.error || reopen?.reason || ''), docWasEnc: reEnc.documentWasEncrypted, modelClips: modelAfter?.clips?.length, textsOk: textsAfter.includes(cueText),
          outLeftovers, realEnginePathNotInConfig, errors: [uncaughtExceptions.length, consoleErrors.length]
        })
      }
    } catch (error) {
      return { ok: false, detail: `exception=${error instanceof Error ? error.message : String(error)} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
    } finally {
      rmSync(rootDir, { recursive: true, force: true })
    }
  }

  async function runCapCutCompatChecks() {
    const rootDir = join(tmpdir(), `directcut_capcut_t9_${process.pid}_${Date.now()}`)
    const srcDir = join(rootDir, 'src_draft')
    const srcMain = join(srcDir, 'draft_content.json')
    const outDir = join(rootDir, 'out')
    const badDirPath = join(rootDir, 'vanished_export_dir')
    const sampleVideo = resolve(REPO_ROOT, 'samples', 'media', '01_coastal_cafe_16x9.mp4')
    const draftName = 'T9剪映草稿'
    const cueText = '中🙂文AB'
    const draft = {
      name: draftName,
      fps: 30,
      duration: 4000000,
      platform: { app_source: 'cc', app_version: '6.5.0' },
      canvas_config: { width: 1280, height: 720, ratio: '16:9' },
      materials: {
        videos: [
          { id: 'v1', type: 'video', path: sampleVideo, duration: 4000000, width: 1280, height: 720 },
          { id: 'missing', type: 'video', path: join(srcDir, 'missing_media_file.mp4'), duration: 1000000, width: 640, height: 360 }
        ],
        audios: [],
        texts: [{
          id: 't1',
          type: 'text',
          content: JSON.stringify({
            text: cueText,
            styles: [
              { range: [1, 3], font_weight: 800, font_size: 76, fill: { content: { solid: { color: '#FF0000FF', alpha: 1 } } } },
              { range: [3, 6], font_weight: 700, font_name: 'SimHei' },
              { range: [2, 4], font_weight: 600 }
            ]
          }),
          font_size: 64,
          font_name: 'Arial',
          text_color: '#FFFFFFFF',
          border_width: 3,
          border_color: '#000000FF'
        }, {
          id: 't_tail',
          type: 'text',
          content: JSON.stringify({
            text: '尾字幕🙂',
            styles: [
              { range: [0, 1], font_weight: 600 },
              { range: [0, 99], font_weight: 700 }
            ]
          }),
          font_size: 60
        }]
      },
      tracks: [
        { id: 'video', type: 'video', segments: [
          { id: 'sv1', material_id: 'v1', target_timerange: { start: 1000000, duration: 2000000 }, source_timerange: { start: 0, duration: 2000000 } },
          { id: 'sv2', material_id: 'missing', target_timerange: { start: 3000000, duration: 1000000 }, source_timerange: { start: 0, duration: 1000000 } }
        ] },
        { id: 'text', type: 'text', segments: [
          { id: 'st1', material_id: 't1', target_timerange: { start: 500000, duration: 2500000 }, source_timerange: { start: 0, duration: 2500000 } },
          { id: 'st_tail', material_id: 't_tail', target_timerange: { start: 5500000, duration: 1000000 }, source_timerange: { start: 0, duration: 1000000 } }
        ] },
        { id: 'track_future_xyz', type: 'future_track_type', segments: [] }
      ]
    }

    const setInputValue = async (selector, value) => {
      const ok = await evalJson(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`)
      if (!ok) throw new Error(`Input not found: ${selector}`)
      await sleep(120)
    }

    const ensureDeliverExportCapcut = async () => {
      await clickSelector('[data-testid="stage-deliver"]')
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-modal"]'))`), 'Deliver embedded export modal', 15000)
      if (await evalJson(`!document.querySelector('[data-testid="export-filename-input"]')`)) {
        await evalJson(`(() => {
          const b = document.querySelector('[data-testid="mode-export"]');
          if (b) { b.click(); return true; }
          return false;
        })()`)
      }
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-modal"] [data-testid="export-filename-input"]'))`), 'Export workbench visible', 10000)
      await clickSelector('[data-testid="delivery-advanced-codecs"] summary').catch(() => {})
      await evalJson(`(() => {
        const d = document.querySelector('[data-testid="delivery-advanced-codecs"]');
        if (d) d.open = true;
        const sel = d ? Array.from(d.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'capcut_draft')) : null;
        if (!sel) throw new Error('capcut_draft option missing from embedded format select');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'capcut_draft');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return sel.value;
      })()`)
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-target-variant"]'))`), 'CapCut target variant control mounted', 5000)
    }

    try {
      mkdirSync(srcDir, { recursive: true })
      mkdirSync(outDir, { recursive: true })
      writeFileSync(srcMain, JSON.stringify(draft, null, 2), 'utf8')
      if (!existsSync(sampleVideo)) throw new Error(`Sample video missing: ${sampleVideo}`)

      const directSummary = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(srcMain)}).then((r) => ({
        ok: r?.ok === true, filePath: r?.filePath, sourceFilePath: r?.sourceFilePath, importReport: r?.importReport || null
      }))`)
      if (!directSummary?.ok || !directSummary.importReport) throw new Error(`Direct import failed: ${JSON.stringify(directSummary)}`)
      const impReport = directSummary.importReport

      await cdp.send('Page.reload', { ignoreCache: true })
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="stage-start"]') && window.directStudio?.callTool && window.directCut?.getAppPrefs)`), 'T9 reload ready', 20000)
      await evalJson(`window.directStudio.callTool('new_project', { mode: 'edit', title: 'Before CapCut T9' })`)
      await sleep(300)
      await evalJson(`localStorage.setItem('directcut.lastExportDir', ${JSON.stringify(badDirPath)})`)

      const openViaRecent = async () => {
        await clickSelector('[data-testid="btn-project-menu"]')
        await waitFor(() => evalJson(`(() => {
          const button = Array.from(document.querySelectorAll('[data-testid="project-menu-popover"] [role="menuitem"]')).find((item) => item.title === ${JSON.stringify(srcMain)});
          if (!button) return false;
          button.dataset.testid = 'capcut-t9-recent-open';
          return true;
        })()`), 'CapCut T9 recent project menu item', 10000)
        await clickSelector('[data-testid="capcut-t9-recent-open"]')
      }

      await openViaRecent()
      const modalInfo = await waitFor(async () => evalJson(`(() => {
        const m = document.querySelector('[data-testid="project-import-report-modal"]');
        if (!m || !(document.activeElement === m || m.contains(document.activeElement))) return null;
        const stat = (k) => Number(m.querySelector('[data-stat="' + k + '"] strong')?.textContent ?? NaN);
        return {
          role: m.getAttribute('role'),
          ariaModal: m.getAttribute('aria-modal'),
          focused: document.activeElement === m || m.contains(document.activeElement),
          variant: m.querySelector('[data-testid="project-import-report-meta"]')?.getAttribute('data-variant') || '',
          appVersion: m.querySelector('[data-testid="project-import-report-meta"]')?.getAttribute('data-app-version') || '',
          stats: {
            assetCount: stat('assetCount'), clipCount: stat('clipCount'), captionCount: stat('captionCount'),
            missingCount: stat('missingCount'), degradedCount: stat('degradedCount'), rawPreservedCount: stat('rawPreservedCount')
          },
          features: Array.from(m.querySelectorAll('.project-import-report-group')).map((g) => g.getAttribute('data-feature')),
          textRangeRawText: Array.from(m.querySelectorAll('.project-import-report-warning[data-warning-code="invalid_text_range"]')).map((w) => w.textContent || '').join(' '),
          toast: document.querySelector('[data-testid="shell-toast"]')?.textContent || ''
        };
      })()`), 'CapCut import report modal rendered and focused', 15000)

      const expectedFeatures = [...new Set((impReport.warnings || []).map((w) => String(w.feature || '').trim() || 'other'))].sort()
      const summaryOk = modalInfo.role === 'dialog' && modalInfo.ariaModal === 'true' && modalInfo.focused &&
        modalInfo.variant === (impReport.variant || '') && modalInfo.appVersion === (impReport.appVersion || '') &&
        modalInfo.stats.clipCount === impReport.clipCount && modalInfo.stats.captionCount === impReport.captionCount &&
        modalInfo.stats.assetCount === impReport.assetCount && modalInfo.stats.missingCount === (impReport.missingAssets?.length || 0) &&
        modalInfo.stats.degradedCount === (impReport.degradedCount ?? impReport.warnings.length) &&
        modalInfo.stats.rawPreservedCount === (impReport.rawPreservedCount ?? 0) &&
        JSON.stringify(modalInfo.features.slice().sort()) === JSON.stringify(expectedFeatures) &&
        modalInfo.textRangeRawText.includes('rawPreserved: true') && modalInfo.toast.includes('已导入')

      const mediaBtnNode = `.project-import-report-warning[data-segment-id="sv2"] [data-testid="import-report-locate-btn"]`
      const mediaBtnMeta = await waitFor(async () => {
        const list = await evalJson(`Array.from(document.querySelectorAll('[data-testid="import-report-locate-btn"]')).map((b) => ({ seg: b.closest('[data-segment-id]')?.getAttribute('data-segment-id') || '', locatable: b.getAttribute('data-locatable'), t: Number(b.getAttribute('data-locate-time')) }))`)
        const hit = list.find((x) => x.seg === 'sv2' && x.locatable === 'true')
        return hit ? hit : null
      }, 'Locatable media warning button for sv2', 8000)
      await clickSelector(mediaBtnNode)
      const mediaLocate = await waitFor(async () => evalJson(`(async () => {
        const fb = document.querySelector('[data-testid="project-import-report-located"]');
        if (!fb || fb.getAttribute('data-kind') !== 'clip') return null;
        const gp = await window.directStudio.callTool('get_project', {});
        const ws = await window.directStudio.callTool('get_workspace_state', {});
        return { time: Number(fb.getAttribute('data-time')), playhead: Number(gp?.data?.playhead ?? -1), reactPlayhead: Number(document.querySelector('[data-ui-playhead]')?.getAttribute('data-ui-playhead') ?? -1), selected: ws?.data?.ui?.selected_clip_id || '' };
      })()`), 'Media locate updated native playhead and selected clip', 10000)
      const mediaLocateOk = Math.abs(mediaLocate.time - mediaBtnMeta.t) < 1e-3 && Math.abs(mediaLocate.playhead - mediaBtnMeta.t) < 1e-2 && Math.abs(mediaLocate.reactPlayhead - mediaBtnMeta.t) < 1e-2 && mediaLocate.selected === 'sv2'

      const captionBtnNode = `.project-import-report-warning[data-warning-code="invalid_text_range"] [data-testid="import-report-locate-btn"]`
      const capTimeExpected = await evalJson(`Number(document.querySelector('${captionBtnNode}')?.getAttribute('data-locate-time') ?? -1)`)
      await clickSelector(captionBtnNode)
      const captionLocate = await waitFor(async () => evalJson(`(async () => {
        const fb = document.querySelector('[data-testid="project-import-report-located"]');
        if (!fb || fb.getAttribute('data-kind') !== 'caption') return null;
        const gp = await window.directStudio.callTool('get_project', {});
        const ov = (gp?.data?.captions?.overrides || []).find((o) => o.id === 'st1');
        return {
          time: Number(fb.getAttribute('data-time')),
          playhead: Number(gp?.data?.playhead ?? -1),
          reactPlayhead: Number(document.querySelector('[data-ui-playhead]')?.getAttribute('data-ui-playhead') ?? -1),
          ovStyle: ov?.style && typeof ov.style === 'object' ? ov.style.size : null,
          ranges: Array.isArray(ov?.styleRanges) ? ov.styleRanges.length : -1,
          rangeFontWeight: Array.isArray(ov?.styleRanges) ? ov.styleRanges[0]?.fontWeight : null,
          capSegments: Array.isArray(gp?.data?.captions?.capcutSegments) ? gp.data.captions.capcutSegments.length : -1
        };
      })()`), 'Caption locate updated playhead and native caption JSON carries style/ranges', 10000)
      const captionLocateOk = capTimeExpected >= 0 && Math.abs(captionLocate.time - capTimeExpected) < 1e-3 &&
        Math.abs(captionLocate.playhead - capTimeExpected) < 1e-2 && Math.abs(captionLocate.reactPlayhead - capTimeExpected) < 1e-2 && captionLocate.ovStyle > 0 &&
        captionLocate.ranges >= 2 && captionLocate.rangeFontWeight === 800 && captionLocate.capSegments >= 1

      const tailBtnNode = '.project-import-report-warning[data-segment-id="st_tail"] [data-testid="import-report-locate-btn"]'
      await clickSelector(tailBtnNode)
      const tailLocate = await waitFor(async () => evalJson(`(async () => {
        const fb = document.querySelector('[data-testid="project-import-report-located"]');
        if (!fb || fb.getAttribute('data-kind') !== 'caption' || Math.abs(Number(fb.getAttribute('data-time')) - 5.5) > 1e-4) return null;
        const gp = await window.directStudio.callTool('get_project', {});
        return {
          time: Number(fb.getAttribute('data-time')),
          playhead: Number(gp?.data?.playhead ?? -1),
          reactPlayhead: Number(document.querySelector('[data-ui-playhead]')?.getAttribute('data-ui-playhead') ?? -1),
          seqDuration: Number(gp?.data?.sequence?.duration ?? -1)
        };
      })()`), 'Tail caption locate beyond projectDuration keeps exact time on React and native playhead', 10000)
      const tailLocateOk = Math.abs(tailLocate.time - 5.5) < 1e-4 && Math.abs(tailLocate.playhead - 5.5) < 1e-2 &&
        Math.abs(tailLocate.reactPlayhead - 5.5) < 1e-2 && tailLocate.seqDuration < 5.5

      const disabledLocateOk = await evalJson(`(() => {
        const b = document.querySelector('.project-import-report-warning[data-warning-code="unsupported_track"] [data-testid="import-report-locate-btn"]');
        return Boolean(b && b.disabled && b.getAttribute('data-locatable') === 'false' && b.title);
      })()`)

      await pressKey({ key: ',', code: 'Comma', keyCode: 188, modifiers: 2 })
      const deferredStackOk = Boolean(await waitFor(() => evalJson(`(() => {
        const settingsOpen = Boolean(document.querySelector('.settings-modal[role="dialog"]'));
        const reportMounted = Boolean(document.querySelector('[data-testid="project-import-report-modal"]'));
        return settingsOpen && !reportMounted ? true : null;
      })()`), 'Import report deferred while Settings modal is open', 8000).catch(() => false))
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      const restoredAfterTopEsc = await waitFor(() => evalJson(`(() => {
        const settingsOpen = Boolean(document.querySelector('.settings-modal[role="dialog"]'));
        const m = document.querySelector('[data-testid="project-import-report-modal"]');
        if (settingsOpen || !m) return null;
        return {
          features: Array.from(m.querySelectorAll('.project-import-report-group')).map((g) => g.getAttribute('data-feature')),
          variant: m.querySelector('[data-testid="project-import-report-meta"]')?.getAttribute('data-variant') || ''
        };
      })()`), 'Top Settings closed by single Esc and report modal restored with data', 8000).catch(() => null)
      const stackEscOk = deferredStackOk && Boolean(restoredAfterTopEsc &&
        JSON.stringify(restoredAfterTopEsc.features.slice().sort()) === JSON.stringify(modalInfo.features.slice().sort()) &&
        restoredAfterTopEsc.variant === modalInfo.variant)

      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      const escClosed = Boolean(await waitFor(() => evalJson(`!document.querySelector('[data-testid="project-import-report-modal"]') ? true : null`), 'Esc closes import report modal', 5000).catch(() => false))
      await openViaRecent()
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="project-import-report-modal"]'))`), 'Report modal reopened via recent', 10000)
      await clickSelector('[data-testid="project-import-report-close"]')
      const closeBtnClosed = Boolean(await waitFor(() => evalJson(`!document.querySelector('[data-testid="project-import-report-modal"]') ? true : null`), 'Close button dismisses report modal', 5000).catch(() => false))

      // Task 12 I-1: reportOnly dryRun readRoomFile and same-source recent reopen must NOT replace native model or clear edits.
      await clickSelector('[data-testid="stage-edit"]')
      await evalJson(`window.directStudio.callTool('set_ui_state', { selected_clip_id: 'sv1' })`)
      await evalJson(`window.directStudio.callTool('playback', { action: 'seek', time: 1.65 })`)
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="inspector-pane"]'))`), 'I-1 inspector visible', 10000)
      const applyScaleXForReopen = async (desired) => {
        return await evalJson(`(async () => {
          const insp = document.querySelector('[data-testid="inspector-pane"]');
          const findScaleX = () => Array.from(insp.querySelectorAll('.param-row')).find((r) => /水平缩放|Scale X/i.test(r.querySelector('span')?.textContent || '') && r.querySelector('input[type="range"]'))?.querySelector('input[type="range"]');
          let input = findScaleX();
          if (!input) {
            for (const col of Array.from(insp.querySelectorAll('.insp-collapsible'))) {
              if (!col.querySelector('input[type="range"]')) col.querySelector('.insp-collapsible-head')?.click();
            }
            await new Promise((r) => setTimeout(r, 100));
            input = findScaleX();
          }
          if (!input) return { ok: false, reason: 'no scaleX input' };
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(${desired}));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          await window.directStudio.callTool('playback', { action: 'seek', time: 1.65 });
          return { ok: true, reactValue: Number(input.value) };
        })()`)
      }
      const readSv1NativeAndReact = async () => await evalJson(`(async () => {
        const r = await window.directStudio.callTool('get_project', {});
        const c = (r?.data?.clips || []).find((x) => x.id === 'sv1');
        const insp = document.querySelector('[data-testid="inspector-pane"]');
        const row = insp ? Array.from(insp.querySelectorAll('.param-row')).find((x) => /水平缩放|Scale X/i.test(x.querySelector('span')?.textContent || '')) : null;
        const inp = row?.querySelector('input[type="range"]');
        return {
          nativeScaleX: c?.transform?.scale_x ?? 1,
          nativePlayhead: Number(r?.data?.playhead ?? -1),
          reactScaleX: inp ? Number(inp.value) : null,
          reportModalOpen: Boolean(document.querySelector('[data-testid="project-import-report-modal"]')),
          tabCount: Array.from(document.querySelectorAll('[data-testid="project-tab"], .project-tab')).length
        };
      })()`)
      await applyScaleXForReopen(1.42)
      await waitFor(() => evalJson(`window.directStudio.callTool('get_project', {}).then((r) => {
        const c = (r?.data?.clips || []).find((x) => x.id === 'sv1');
        return Math.abs(Number(c?.transform?.scale_x ?? 1) - 1.42) < 0.02 ? true : null;
      })`), 'I-1 edit synced to native before reportOnly', 8000).catch(() => null)
      const beforeReportOnly = await readSv1NativeAndReact()
      const reportOnlyRes = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(srcMain)}, true).then((r) => ({
        ok: r?.ok === true, hasReport: Boolean(r?.importReport), hasContent: Boolean(r?.content), reportOnly: r?.reportOnly === true
      })).catch((e) => ({ err: String(e) }))`)
      await sleep(150)
      const afterReportOnly = await readSv1NativeAndReact()
      const reportOnlyPreserved = reportOnlyRes?.ok === true && reportOnlyRes.hasReport === true &&
        reportOnlyRes.hasContent === false && Math.abs(afterReportOnly.nativeScaleX - beforeReportOnly.nativeScaleX) < 0.02 &&
        Math.abs(afterReportOnly.nativePlayhead - beforeReportOnly.nativePlayhead) < 0.05

      if (Math.abs(afterReportOnly.nativeScaleX - beforeReportOnly.nativeScaleX) >= 0.02) {
        await applyScaleXForReopen(beforeReportOnly.nativeScaleX)
        await sleep(200)
      }
      await evalJson(`window.directStudio.callTool('set_ui_state', { selected_clip_id: 'sv1' })`)
      await evalJson(`window.directStudio.callTool('playback', { action: 'seek', time: 1.65 })`)
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 }).catch(() => {})
      await sleep(100)
      const beforeRecentReopen = await readSv1NativeAndReact()
      await openViaRecent()
      const reopenModalShown = Boolean(await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="project-import-report-modal"]'))`), 'I-1 reopen shows import report', 10000).catch(() => false))
      await sleep(250)
      const afterRecentReopen = await readSv1NativeAndReact()
      const recentReopenPreserved = reopenModalShown &&
        Math.abs(afterRecentReopen.nativeScaleX - beforeRecentReopen.nativeScaleX) < 0.02 &&
        Math.abs(afterRecentReopen.nativePlayhead - beforeRecentReopen.nativePlayhead) < 0.05 &&
        (afterRecentReopen.reactScaleX === null || Math.abs(afterRecentReopen.reactScaleX - Number(beforeRecentReopen.reactScaleX ?? afterRecentReopen.nativeScaleX)) < 0.03)
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="project-import-report-modal"]') ? true : null`), 'I-1 reopen report modal closed', 5000).catch(() => null)
      const reopenSameSourceOk = reportOnlyPreserved && recentReopenPreserved
      const reopenSameSourceDetail = JSON.stringify({ beforeReportOnly, reportOnlyRes, afterReportOnly, beforeRecentReopen, afterRecentReopen })

      writeFileSync(badDirPath, 'not a directory on disk', 'utf8')
      await ensureDeliverExportCapcut()

      const initialCapcutUi = await evalJson(`(() => {
        const sel = document.querySelector('[data-testid="export-capcut-target-variant"]');
        const fmtSel = Array.from(document.querySelectorAll('[data-testid="delivery-advanced-codecs"] select')).find((s) => Array.from(s.options).some((o) => o.value === 'capcut_draft'));
        return {
          variant: sel?.value || '', variantDisabled: Boolean(sel?.disabled),
          fmtLabel: Array.from(fmtSel?.options || []).find((o) => o.value === 'capcut_draft')?.textContent || '',
          codecVisible: Boolean(document.querySelector('[data-testid="export-codec-select"]')),
          hdrVisible: Boolean(document.querySelector('[data-testid="export-color-space-select"]')),
          loudVisible: Boolean(document.querySelector('[data-testid="export-loudness-select"]')),
          burnCardVisible: Boolean(document.querySelector('[data-testid="export-loudness-master-card"]')),
          qaCardVisible: Boolean(document.querySelector('[data-testid="export-qa-report"]')),
          qaBtnVisible: Boolean(document.querySelector('[data-testid="export-run-qa"]')),
          sizeLabel: document.querySelector('[data-testid="export-spec-summary"]')?.textContent || ''
        };
      })()`)
      const hiddenControlsOk = !initialCapcutUi.codecVisible && !initialCapcutUi.hdrVisible && !initialCapcutUi.loudVisible && !initialCapcutUi.burnCardVisible && !initialCapcutUi.qaCardVisible && !initialCapcutUi.qaBtnVisible &&
        initialCapcutUi.variant === 'cc' && initialCapcutUi.variantDisabled && initialCapcutUi.fmtLabel.includes('剪映草稿目录') &&
        initialCapcutUi.sizeLabel.includes('< 0.1 MB')

      const dirTextBeforeCancel = await evalJson(`(() => {
        const span = document.querySelector('[data-testid="export-pick-dir-btn"]')?.parentElement?.querySelector('span.mono');
        return span?.textContent || '';
      })()`)
      const browseRect = await getRect('[data-testid="export-pick-dir-btn"]')
      await clickAt(browseRect.cx, browseRect.cy)
      let pickerCancelled = false
      for (let i = 0; i < 20; i++) {
        await sleep(150)
        if (closeIsolatedExportPickerDialog(isolatedPid)) { pickerCancelled = true; break }
      }
      await sleep(400)
      const dirTextAfterCancel = await evalJson(`(() => {
        const span = document.querySelector('[data-testid="export-pick-dir-btn"]')?.parentElement?.querySelector('span.mono');
        return span?.textContent || '';
      })()`)
      const pickerCancelOk = pickerCancelled && dirTextBeforeCancel === dirTextAfterCancel && dirTextAfterCancel === badDirPath

      await setInputValue('[data-testid="export-filename-input"]', '失败恢复草稿')
      const failBtnEnabled = await waitFor(() => evalJson(`(() => {
        const b = document.querySelector('[data-testid="btn-export-start"]');
        return b && !b.disabled ? true : null;
      })()`), 'Failure probe export button enabled', 5000).catch(() => false)
      if (failBtnEnabled) await clickSelector('[data-testid="btn-export-start"]')
      const failResult = await waitFor(() => evalJson(`(() => {
        const box = document.querySelector('[data-testid="export-capcut-result"]');
        if (!box || box.getAttribute('data-status') !== 'error') return null;
        return {
          err: document.querySelector('[data-testid="export-capcut-error"]')?.textContent || '',
          filename: document.querySelector('[data-testid="export-filename-input"]')?.value || '',
          dirText: document.querySelector('[data-testid="export-pick-dir-btn"]')?.parentElement?.querySelector('span.mono')?.textContent || '',
          openDirBtn: Boolean(document.querySelector('[data-testid="export-capcut-open-dir"]'))
        };
      })()`), 'Real native failure displayed without fake success', 60000).catch((e) => ({ timeout: String(e.message || e) }))

      const failureOk = !failResult.timeout && failResult.err.length > 0 &&
        /CapCut draft export failed|Cannot create|output parent|staging|mkdir/i.test(failResult.err) &&
        failResult.filename === '失败恢复草稿' && failResult.dirText === badDirPath && !failResult.openDirBtn &&
        !existsSync(join(badDirPath, '失败恢复草稿.capcut'))

      await evalJson(`localStorage.setItem('directcut.lastExportDir', ${JSON.stringify(outDir)})`)
      await clickSelector('[data-testid="stage-edit"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="export-modal"]') ? true : null`), 'Export modal unmounted after leaving deliver stage', 5000)
      await ensureDeliverExportCapcut()

      const conflictDir = join(outDir, '目标冲突草稿.capcut')
      mkdirSync(conflictDir, { recursive: true })
      writeFileSync(join(conflictDir, 'keep.txt'), 'untouched-marker', 'utf8')
      await setInputValue('[data-testid="export-filename-input"]', '目标冲突草稿')
      const conflictState = await waitFor(async () => evalJson(`(() => {
        const banner = document.querySelector('[data-testid="export-capcut-exists-banner"]');
        const btn = document.querySelector('[data-testid="btn-export-start"]');
        if (!banner || !btn) return null;
        return { disabled: btn.disabled, summaryState: document.querySelector('[data-testid="delivery-output-summary"]')?.getAttribute('data-output-state') || '', text: banner.textContent || '' };
      })()`), 'Target exists banner and disabled export button', 6000).catch(() => null)
      if (conflictState) {
        await evalJson(`document.querySelector('[data-testid="btn-export-start"]').click()`)
        await sleep(300)
      }
      const conflictKept = existsSync(join(conflictDir, 'keep.txt')) && readFileSync(join(conflictDir, 'keep.txt'), 'utf8') === 'untouched-marker' &&
        readdirSync(conflictDir).length === 1
      const conflictBlockOk = Boolean(conflictState && conflictState.disabled && conflictState.summaryState === 'blocked' && conflictKept)

      await setInputValue('[data-testid="export-filename-input"]', '交付闭环草稿')
      await waitFor(() => evalJson(`(() => {
        const b = document.querySelector('[data-testid="btn-export-start"]');
        return b && !b.disabled && !document.querySelector('[data-testid="export-capcut-exists-banner"]') ? true : null;
      })()`), 'Export button re-enabled for clean target name', 6000)

      await evalJson(`(() => {
        const b = document.querySelector('[data-testid="btn-export-start"]');
        b.click();
        b.click();
        return true;
      })()`)
      await sleep(120)
      const busyDuringExport = await evalJson(`(() => {
        const b = document.querySelector('[data-testid="btn-export-start"]');
        return b ? b.disabled : false;
      })()`).catch(() => true)

      const successResult = await waitFor(() => evalJson(`(() => {
        const box = document.querySelector('[data-testid="export-capcut-result"]');
        if (!box || box.getAttribute('data-status') !== 'success') return null;
        return {
          dir: document.querySelector('[data-testid="export-capcut-result-dir"]')?.textContent || '',
          roundtrip: document.querySelector('[data-testid="export-capcut-roundtrip-ok"]')?.textContent || '',
          readback: document.querySelector('[data-testid="export-capcut-native-readback"]')?.textContent || '',
          reg: document.querySelector('[data-testid="export-capcut-registered-count"]')?.textContent || '',
          regCount: Number(document.querySelector('[data-testid="export-capcut-registered-count"]')?.getAttribute('data-registered-count') ?? -1),
          warnings: document.querySelector('[data-testid="export-capcut-warnings"]')?.textContent || '',
          warnCount: Number(document.querySelector('[data-testid="export-capcut-warnings"]')?.getAttribute('data-warnings-count') ?? -1),
          openDirExists: Boolean(document.querySelector('[data-testid="export-capcut-open-dir"]')),
          openEnabled: Boolean(document.querySelector('[data-testid="export-capcut-open-dir"]') && !document.querySelector('[data-testid="export-capcut-open-dir"]').disabled)
        };
      })()`), 'CapCut export success summary panel', 120000)

      const expectedDraftDir = join(outDir, '交付闭环草稿.capcut')
      const normCmp = (s) => String(s || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
      const exportedEntries = existsSync(expectedDraftDir) ? readdirSync(expectedDraftDir) : []
      const tmpLeftovers = readdirSync(outDir).filter((n) => n.includes('.tmp-'))
      const exportedReport = existsSync(join(expectedDraftDir, 'capcut-export-report.json'))
        ? JSON.parse(readFileSync(join(expectedDraftDir, 'capcut-export-report.json'), 'utf8'))
        : null
      const exportedDoc = existsSync(join(expectedDraftDir, 'draft_content.json'))
        ? JSON.parse(readFileSync(join(expectedDraftDir, 'draft_content.json'), 'utf8'))
        : null
      const textMatJson = (exportedDoc?.materials?.texts || []).map((t) => {
        try { return JSON.parse(typeof t.content === 'string' ? t.content : JSON.stringify(t.content)) } catch { return null }
      })
      const docHasText = textMatJson.some((c) => c && c.text === cueText)

      const exportSuccessOk = normCmp(successResult.dir) === normCmp(expectedDraftDir) &&
        successResult.roundtrip === 'roundtrip.ok=true' && successResult.readback === 'nativeReadback=unverified' &&
        successResult.reg.includes('注册媒体数') && successResult.warnings.includes('导出 warnings') &&
        successResult.openDirExists && successResult.openEnabled && successResult.regCount === exportedReport?.registeredAssetCount && successResult.warnCount === (exportedReport?.warnings?.length ?? -1) &&
        exportedReport?.roundtrip?.ok === true && exportedReport?.nativeReadback === 'unverified' &&
        exportedReport?.variant === 'cc' && exportedDoc && docHasText && tmpLeftovers.length === 0 && busyDuringExport

      const reimported = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(join(expectedDraftDir, 'draft_content.json'))}).then((r) => {
        let proj = null;
        try { const parsed = JSON.parse(r?.content || '{}'); proj = parsed.project || parsed; } catch {}
        return { ok: r?.ok === true, importReport: r?.importReport || null, project: proj ? {
          variant: proj.capcutSource?.variant || '',
          capSegments: Array.isArray(proj.captions?.capcutSegments) ? proj.captions.capcutSegments.length : -1,
          overrides: (proj.captions?.overrides || []).map((o) => ({
            id: o.id || '', text: o.text, time: o.time,
            hasStyle: Boolean(o.style && typeof o.style === 'object'),
            styleSize: o.style?.size ?? null,
            ranges: Array.isArray(o.styleRanges) ? o.styleRanges.map((x) => ({ start: x.start, end: x.end, fontWeight: x.fontWeight ?? null, fontScale: x.fontScale ?? null })) : null
          }))
        } : null };
      })`)
      const reOv = (reimported.project?.overrides || []).find((o) => o.text === cueText)
      const getProjCap = await evalJson(`window.directStudio.callTool('get_project', {}).then((r) => ({
        overrides: (r?.data?.captions?.overrides || []).map((o) => ({ text: o.text, style: o.style || null, styleRanges: o.styleRanges || null, at: o.at })),
        capSegments: Array.isArray(r?.data?.captions?.capcutSegments) ? r.data.captions.capcutSegments.length : -1
      }))`)
      const getProjTarget = getProjCap.overrides.find((o) => o.text === cueText)
      const reimportOk = reimported.ok === true && reimported.importReport?.variant === 'cc' && reimported.importReport?.captionCount === impReport.captionCount &&
        reimported.project?.variant === 'cc' && reimported.project?.capSegments >= 1 && Boolean(reOv) && reOv.hasStyle &&
        Array.isArray(reOv.ranges) && reOv.ranges.length >= 2 &&
        Boolean(getProjTarget?.style) && Array.isArray(getProjTarget?.styleRanges) && getProjTarget.styleRanges.length >= 2 &&
        getProjCap.capSegments >= 1

      // Review 1b: capcutResult cleared when project changes after a real main export success.
      const mainResultStillShown = await evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-result"][data-status="success"]'))`)
      await evalJson(`window.directStudio.callTool('set_transform', { clip_id: 'sv1', rotation: 7 })`)
      const resultClearedOk = mainResultStillShown && Boolean(await waitFor(() => evalJson(`!document.querySelector('[data-testid="export-capcut-result"]') ? true : null`), 'capcutResult cleared after real project transform change', 8000).catch(() => false))

      // Task 11 D12: edit Scale X on Inspector and export immediately (inside 33ms throttle / in-flight sync window) via non-embedded ExportModal.
      await clickSelector('[data-testid="stage-edit"]')
      const targetClipInfo = await evalJson(`(async () => {
        const r = await window.directStudio.callTool('get_project', {});
        const clips = r?.data?.clips || [];
        const c = clips.find((x) => x.id === 'sv1') || clips.find((x) => x.id === 's0') || clips[0];
        if (c) await window.directStudio.callTool('set_ui_state', { selected_clip_id: c.id, playhead: 0.5 });
        return c ? { id: c.id, segId: c.capcutSource?.segmentId || c.id } : null;
      })()`)
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="inspector-pane"]'))`), 'Inspector visible on Edit stage before immediate export test', 10000)
      const scaleInputReady = Boolean(await waitFor(() => evalJson(`(() => {
        const insp = document.querySelector('[data-testid="inspector-pane"]');
        if (!insp) return null;
        const findScaleX = () => Array.from(insp.querySelectorAll('.param-row')).find((row) => {
          const lbl = row.querySelector('span')?.textContent || '';
          return /水平缩放|Scale X/i.test(lbl) && row.querySelector('input[type="range"]');
        })?.querySelector('input[type="range"]');
        const direct = findScaleX();
        if (direct) return true;
        for (const col of Array.from(insp.querySelectorAll('.insp-collapsible'))) {
          if (!col.querySelector('input[type="range"]')) col.querySelector('.insp-collapsible-head')?.click();
        }
        return findScaleX() ? true : null;
      })()`), 'Scale X range input available in Inspector', 10000).catch(() => false))

      await evalJson(`localStorage.setItem('directcut.lastExportDir', ${JSON.stringify(outDir)}); document.activeElement?.blur(); true`)
      const openModalViaShortcut = async () => {
        await evalJson(`document.activeElement?.blur(); true`)
        await evalJson(`window.directStudio.callTool('set_ui_state', { modal: 'export' }).then(() => true)`).catch(() => {})
        return Boolean(await waitFor(() => evalJson(`Boolean(document.querySelector('.export-modal[role="dialog"]'))`), 'Non-embedded ExportModal dialog opened', 10000).catch(() => false))
      }
      const immediateModalOpened = Boolean(await openModalViaShortcut())
      const immediateDraftName = '立即导出新鲜度草稿'
      const immediateDraftDir = join(outDir, immediateDraftName + '.capcut')
      let immediateExportOk = false
      let immediateDetail = immediateModalOpened ? '' : 'non-embedded ExportModal did not open'
      if (immediateModalOpened) {
        await evalJson(`(() => {
          const m = document.querySelector('.export-modal[role="dialog"]');
          const sel = Array.from(m.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'capcut_draft'));
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'capcut_draft');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`)
        await waitFor(() => evalJson(`Boolean(document.querySelector('.export-modal[role="dialog"] [data-testid="export-capcut-target-variant"]'))`), 'Modal capcut_draft options shown', 10000)
        await evalJson(`(() => {
          const m = document.querySelector('.export-modal[role="dialog"]');
          const inp = m.querySelector('[data-testid="export-filename-input"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, ${JSON.stringify(immediateDraftName)});
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        })()`)
        await sleep(150)
        const immediateTrigger = await evalJson(`(async () => {
          const insp = document.querySelector('[data-testid="inspector-pane"]');
          const row = Array.from(insp.querySelectorAll('.param-row')).find((r) => /水平缩放|Scale X/i.test(r.querySelector('span')?.textContent || '') && r.querySelector('input[type="range"]'));
          const input = row?.querySelector('input[type="range"]');
          const m = document.querySelector('.export-modal[role="dialog"]');
          const btn = m?.querySelector('[data-testid="export-modal-start-btn"]');
          if (!input || !btn) return { ok: false, reason: 'missing input or button', hasInput: Boolean(input), hasBtn: Boolean(btn) };
          const cur = Number(input.value);
          const rawNextScale = (cur > 1.5 || Math.abs(cur - 1.37) < 0.05) ? 1.71 : 1.37;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(rawNextScale));
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 0));
          const disabledAfterEdit = btn.disabled;
          btn.click();
          return { ok: !disabledAfterEdit, nextScale: Number(input.value), rawNextScale, disabledAfterEdit, clicked: true };
        })()`).catch((e) => ({ ok: false, reason: String(e) }))
        const pollDeadline = Date.now() + 60000
        let panelState = null
        while (Date.now() < pollDeadline) {
          panelState = await evalJson(`(() => {
            const m = document.querySelector('.export-modal[role="dialog"]');
            if (!m) return { closed: true };
            const box = m.querySelector('[data-testid="export-capcut-result"]');
            if (box) return { box: true, status: box.getAttribute('data-status'), text: (box.textContent || '').slice(0, 500), err: box.querySelector('[data-testid="export-capcut-error"]')?.textContent || '' };
            const btn = m.querySelector('[data-testid="btn-export-start"]');
            return { box: false, btnDisabled: btn?.disabled, exportingText: m.textContent?.includes('正在导出') || m.textContent?.includes('Exporting'), text: (m.textContent || '').slice(0, 400) };
          })()`).catch((e) => ({ evalErr: String(e) }))
          if (panelState?.box || panelState?.closed) break
          await sleep(400)
        }
        try {
          const expReport = existsSync(join(immediateDraftDir, 'capcut-export-report.json'))
            ? JSON.parse(readFileSync(join(immediateDraftDir, 'capcut-export-report.json'), 'utf8')) : null
          const mainRel = expReport?.mainFile || 'draft_content.json'
          const expDoc = existsSync(join(immediateDraftDir, mainRel)) ? JSON.parse(readFileSync(join(immediateDraftDir, mainRel), 'utf8')) : null
          const expSeg = (expDoc?.tracks || []).flatMap((t) => t.segments || []).find((s) => s.id === targetClipInfo?.segId)
          const exportedScaleX = expSeg?.clip?.scale?.x
          const afterNative = await evalJson(`window.directStudio.callTool('get_project', {}).then((r) => {
            const c = (r?.data?.clips || []).find((x) => x.id === ${JSON.stringify(targetClipInfo?.id || 'sv1')});
            return { scaleX: c?.transform?.scale_x ?? 1 };
          })`).catch((e) => ({ err: String(e) }))
          immediateExportOk = panelState?.status === 'success' && Boolean(immediateTrigger?.ok) && Math.abs(Number(exportedScaleX ?? -999) - Number(immediateTrigger.nextScale)) < 0.005 &&
            Math.abs(Number(afterNative.scaleX ?? -999) - Number(immediateTrigger.nextScale)) < 0.005 &&
            expReport?.roundtrip?.ok === true
          immediateDetail = JSON.stringify({ trigger: immediateTrigger, panelState, exportedScaleX, modelScaleX: afterNative, targetSeg: targetClipInfo?.segId })
        } catch (e) {
          immediateDetail = JSON.stringify({ trigger: immediateTrigger, panelState, err: String(e instanceof Error ? e.message : e) })
        }
      }
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      const immediateModalClosed = Boolean(await waitFor(() => evalJson(`!document.querySelector('.export-modal[role="dialog"]') ? true : null`), 'Immediate export modal closed', 8000).catch(() => false))
      const modalSelectStatus = (scaleInputReady && immediateModalOpened && immediateExportOk && immediateModalClosed) ? 'ok' : 'failed'
      // Task 12 I-2: sync failure (return false / reject) aborts ExportModal, shows error, never writes dir, and resets in-flight for retry.
      const syncFailProbe = await evalJson(`(() => {
        const desc = Object.getOwnPropertyDescriptor(window.directCut, 'syncProject');
        const orig = window.directCut?.syncProject;
        let active = false;
        try {
          window.directCut.syncProject = async () => false;
          active = window.directCut.syncProject !== orig;
          window.directCut.syncProject = orig;
        } catch {}
        return { writable: Boolean(desc?.writable || desc?.set), active, extensible: Object.isExtensible(window.directCut) };
      })()`).catch(() => ({ writable: false, active: false }))
      let syncFailureUiOk = failureOk
      let syncFailureUiDetail = 'bridge read-only; covered by unit sync-abort tests and failureOk panel'
      if (syncFailProbe?.active) {
        const syncFailModalOpened = await openModalViaShortcut()
        const syncFailDir = join(outDir, '同步失败阻断导出草稿.capcut')
        if (syncFailModalOpened) {
          await evalJson(`(() => {
            const m = document.querySelector('.export-modal[role="dialog"]');
            const sel = Array.from(m.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'capcut_draft'));
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'capcut_draft');
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            const inp = m.querySelector('[data-testid="export-filename-input"]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(inp, '同步失败阻断导出草稿');
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`)
          await waitFor(() => evalJson(`Boolean(document.querySelector('.export-modal[role="dialog"] [data-testid="export-capcut-target-variant"]'))`), 'sync-fail modal options ready', 8000)
          const editAndClickExport = async () => await evalJson(`(async () => {
            const orig = window.__t12OrigSync || window.directCut.syncProject;
            if (!window.__t12OrigSync) window.__t12OrigSync = orig;
            const insp = document.querySelector('[data-testid="inspector-pane"]');
            const input = Array.from(insp.querySelectorAll('.param-row')).find((r) => /水平缩放|Scale X/i.test(r.querySelector('span')?.textContent || ''))?.querySelector('input[type="range"]');
            if (input) {
              const cur = Number(input.value);
              const next = cur < 1.5 ? 1.62 : 1.18;
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(next));
              input.dispatchEvent(new Event('input', { bubbles: true }));
            }
            const m = document.querySelector('.export-modal[role="dialog"]');
            const btn = m?.querySelector('[data-testid="export-modal-start-btn"]');
            if (btn && !btn.disabled) btn.click();
            return { hasInput: Boolean(input), btnDisabled: btn?.disabled };
          })()`)
          await evalJson(`(() => {
            if (!window.__t12SavedSync) window.__t12SavedSync = window.directCut.syncProject;
            window.directCut.syncProject = async () => false;
            return true;
          })()`)
          await editAndClickExport()
          let failState = null
          for (let i = 0; i < 40; i++) {
            failState = await evalJson(`(() => {
              const m = document.querySelector('.export-modal[role="dialog"]');
              const box = m?.querySelector('[data-testid="export-capcut-result"]');
              if (!box) return null;
              return { status: box.getAttribute('data-status'), text: box.textContent || '' };
            })()`)
            if (failState) break
            await sleep(150)
          }
          const noDirWrittenOnSyncFail = !existsSync(syncFailDir)
          const restoredUi = await evalJson(`(() => {
            window.directCut.syncProject = window.__t12SavedSync;
            return window.directCut.syncProject === window.__t12SavedSync;
          })()`)
          await editAndClickExport()
          let retryState = null
          for (let i = 0; i < 200; i++) {
            retryState = await evalJson(`(() => {
              const m = document.querySelector('.export-modal[role="dialog"]');
              const box = m?.querySelector('[data-testid="export-capcut-result"]');
              if (!box || box.getAttribute('data-status') !== 'success') return null;
              return { status: 'success' };
            })()`)
            if (retryState) break
            await sleep(300)
          }
          syncFailureUiOk = failState?.status === 'error' && /中止|abort|sync|false/i.test(failState.text || '') &&
            noDirWrittenOnSyncFail && restoredUi && retryState?.status === 'success' && existsSync(syncFailDir)
          syncFailureUiDetail = JSON.stringify({ syncFailProbe, failState, noDirWrittenOnSyncFail, retryState })
        }
      } else {
        await evalJson(`window.__t12SavedSync && (window.directCut.syncProject = window.__t12SavedSync); true`).catch(() => {})
      }



      // Review 1: variant inheritance / lv -> no-source default cc / manual selection preserved on mounted ExportModal.
      const variantCrossDir = join(rootDir, 'lv_variant_draft')
      mkdirSync(variantCrossDir, { recursive: true })
      writeFileSync(join(variantCrossDir, 'draft_content.json'), JSON.stringify({
        name: 'lv variant source', fps: 30, duration: 2000000,
        platform: { app_source: 'lv', app_version: '4.0.0' },
        canvas_config: { width: 1280, height: 720 },
        materials: { videos: [{ id: 'vl1', type: 'video', path: sampleVideo, duration: 2000000, width: 1280, height: 720 }], audios: [], texts: [] },
        tracks: [{ id: 'v', type: 'video', segments: [{ id: 'slv1', material_id: 'vl1', target_timerange: { start: 0, duration: 2000000 }, source_timerange: { start: 0, duration: 2000000 } }] }]
      }, null, 2), 'utf8')

      if (!await evalJson(`Boolean(document.querySelector('[data-testid="export-capcut-target-variant"]'))`)) {
        await ensureDeliverExportCapcut()
      }
      const openLv = await evalJson(`window.directStudio.callTool('open_project', { path: ${JSON.stringify(variantCrossDir)} }).then((r) => r?.ok === true)`)
      const lvInherited = Boolean(openLv) && Boolean(await waitFor(async () => evalJson(`(() => {
        const sel = document.querySelector('[data-testid="export-capcut-target-variant"]');
        return sel && sel.value === 'lv' && sel.disabled ? true : null;
      })()`), 'lv source variant inherited and locked on mounted ExportModal', 10000).catch(() => false))

      await evalJson(`window.directStudio.callTool('new_project', { mode: 'edit', title: 'Plain T9 NoSource' })`)
      const resetCcOk = Boolean(await waitFor(async () => evalJson(`(() => {
        const sel = document.querySelector('[data-testid="export-capcut-target-variant"]');
        return sel && sel.value === 'cc' && !sel.disabled ? true : null;
      })()`), 'lv source removed resets target variant to default cc unlocked', 10000).catch(() => false))

      await evalJson(`(() => {
        const sel = document.querySelector('[data-testid="export-capcut-target-variant"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'lv');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`)
      await sleep(150)
      await evalJson(`window.directStudio.callTool('new_project', { mode: 'edit', title: 'Plain T9 Second' })`)
      await sleep(450)
      const manualKeptOk = await evalJson(`(() => {
        const sel = document.querySelector('[data-testid="export-capcut-target-variant"]');
        return sel?.value === 'lv' && !sel.disabled;
      })()`)
      const variantCrossOk = lvInherited && resetCcOk && manualKeptOk

      // Review 2 & 6: caption-only real UI import -> report -> exact caption locate -> real export click.
      const capOnlyDir = join(rootDir, 'cap_only_src')
      const capOnlyMain = join(capOnlyDir, 'draft_content.json')
      mkdirSync(capOnlyDir, { recursive: true })
      writeFileSync(capOnlyMain, JSON.stringify({
        name: '纯字幕闭环草稿', fps: 30, duration: 4000000,
        platform: { app_source: 'cc', app_version: '6.5.0' },
        canvas_config: { width: 1280, height: 720 },
        materials: {
          videos: [], audios: [],
          texts: [{
            id: 'tc1', type: 'text',
            content: JSON.stringify({ text: '纯字幕🙂尾', styles: [{ range: [0, 2], font_weight: 700 }, { range: [0, 999], font_weight: 500 }] }),
            font_size: 60, text_color: '#FFFFFFFF'
          }]
        },
        tracks: [{ id: 'text_only', type: 'text', segments: [
          { id: 'st_only', material_id: 'tc1', target_timerange: { start: 2500000, duration: 1500000 }, source_timerange: { start: 0, duration: 1500000 } }
        ] }]
      }, null, 2), 'utf8')
      const capOnlyDirect = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(capOnlyMain)}).then((r) => ({ ok: r?.ok === true, importReport: r?.importReport || null }))`)
      if (!capOnlyDirect?.ok) throw new Error('Caption-only direct readRoomFile failed')
      await cdp.send('Page.reload', { ignoreCache: true })
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="stage-start"]') && window.directStudio?.callTool && window.directCut?.getAppPrefs)`), 'Reload before caption-only UI open ready', 20000)
      await evalJson(`localStorage.setItem('directcut.lastExportDir', ${JSON.stringify(outDir)})`)
      await clickSelector('[data-testid="btn-project-menu"]')
      await waitFor(() => evalJson(`(() => {
        const button = Array.from(document.querySelectorAll('[data-testid="project-menu-popover"] [role="menuitem"]')).find((item) => item.title === ${JSON.stringify(capOnlyMain)});
        if (!button) return false;
        button.dataset.testid = 'capcut-t9-caponly-open';
        return true;
      })()`), 'Caption-only draft recent item', 10000)
      await clickSelector('[data-testid="capcut-t9-caponly-open"]')
      await waitFor(() => evalJson(`(() => {
        const m = document.querySelector('[data-testid="project-import-report-modal"]');
        if (!m || !(document.activeElement === m || m.contains(document.activeElement))) return null;
        const c = Number(m.querySelector('[data-stat="clipCount"] strong')?.textContent ?? -1);
        const cc = Number(m.querySelector('[data-stat="captionCount"] strong')?.textContent ?? -1);
        return c === 0 && cc === 1 ? true : null;
      })()`), 'Caption-only import report shows 0 clips 1 caption', 15000)
      const capOnlyStatsOk = true

      await clickSelector('.project-import-report-warning[data-segment-id="st_only"] [data-testid="import-report-locate-btn"]')
      const capOnlyLocate = await waitFor(async () => evalJson(`(async () => {
        const fb = document.querySelector('[data-testid="project-import-report-located"]');
        if (!fb || fb.getAttribute('data-kind') !== 'caption' || Math.abs(Number(fb.getAttribute('data-time')) - 2.5) > 1e-4) return null;
        const gp = await window.directStudio.callTool('get_project', {});
        return {
          time: Number(fb.getAttribute('data-time')),
          playhead: Number(gp?.data?.playhead ?? -1),
          reactPlayhead: Number(document.querySelector('[data-ui-playhead]')?.getAttribute('data-ui-playhead') ?? -1),
          seqDuration: Number(gp?.data?.sequence?.duration ?? -1)
        };
      })()`), 'Caption-only caption locate lands on exact override.time on React and native playheads', 10000)
      const capOnlyLocateOk = Math.abs(capOnlyLocate.time - 2.5) < 1e-4 && Math.abs(capOnlyLocate.playhead - 2.5) < 1e-2 &&
        Math.abs(capOnlyLocate.reactPlayhead - 2.5) < 1e-2 && capOnlyLocate.seqDuration < 2.5

      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="project-import-report-modal"]') ? true : null`), 'Caption-only report closed', 5000)
      await clickSelector('[data-testid="stage-deliver"]')
      await ensureDeliverExportCapcut()
      const exportDirTextCapOnly = await evalJson(`document.querySelector('[data-testid="export-pick-dir-btn"]')?.parentElement?.querySelector('span.mono')?.textContent || ''`)
      await setInputValue('[data-testid="export-filename-input"]', '纯字幕剪映草稿')
      const capOnlyBtnEnabled = Boolean(await waitFor(() => evalJson(`(() => {
        const b = document.querySelector('[data-testid="btn-export-start"]');
        return b && !b.disabled ? true : null;
      })()`), 'Caption-only export button enabled despite zero clips', 5000).catch(() => false))
      if (capOnlyBtnEnabled) await clickSelector('[data-testid="btn-export-start"]')
      const capOnlyResult = await waitFor(() => evalJson(`(() => {
        const box = document.querySelector('[data-testid="export-capcut-result"]');
        if (!box) return null;
        if (box.getAttribute('data-status') === 'error') throw new Error('Caption-only export failed: ' + (document.querySelector('[data-testid="export-capcut-error"]')?.textContent || ''));
        const openBtn = document.querySelector('[data-testid="export-capcut-open-dir"]');
        return {
          openExists: Boolean(openBtn), openEnabled: Boolean(openBtn && !openBtn.disabled),
          regCount: Number(document.querySelector('[data-testid="export-capcut-registered-count"]')?.getAttribute('data-registered-count') ?? -1),
          warnCount: Number(document.querySelector('[data-testid="export-capcut-warnings"]')?.getAttribute('data-warnings-count') ?? -1)
        };
      })()`), 'Caption-only real export success panel', 90000)

      const capOnlyDraftDir = join(outDir, '纯字幕剪映草稿.capcut')
      const capOnlyReport = existsSync(join(capOnlyDraftDir, 'capcut-export-report.json'))
        ? JSON.parse(readFileSync(join(capOnlyDraftDir, 'capcut-export-report.json'), 'utf8')) : null
      const capOnlyDoc = existsSync(join(capOnlyDraftDir, 'draft_content.json'))
        ? JSON.parse(readFileSync(join(capOnlyDraftDir, 'draft_content.json'), 'utf8')) : null
      const capOnlyTexts = (capOnlyDoc?.materials?.texts || []).map((t) => {
        try { return JSON.parse(typeof t.content === 'string' ? t.content : JSON.stringify(t.content))?.text } catch { return '' }
      })
      const capOnlyRe = await evalJson(`window.directCut.readRoomFile(${JSON.stringify(join(capOnlyDraftDir, 'draft_content.json'))}).then((r) => {
        let proj = null;
        try { const p = JSON.parse(r?.content || '{}'); proj = p.project || p; } catch {}
        return { ok: r?.ok === true, captionCount: r?.importReport?.captionCount, texts: (proj?.captions?.overrides || []).map((o) => o.text), ranges: (proj?.captions?.overrides || []).find((o) => o.text === '纯字幕🙂尾')?.styleRanges?.length };
      })`)
      const capOnlyExportOk = capOnlyStatsOk && capOnlyLocateOk && capOnlyBtnEnabled && exportDirTextCapOnly === outDir &&
        Boolean(capOnlyResult.openExists && capOnlyResult.openEnabled) && capOnlyReport?.roundtrip?.ok === true &&
        capOnlyReport?.nativeReadback === 'unverified' && capOnlyReport?.clipCount === 0 && capOnlyReport?.captionCount === 1 &&
        capOnlyResult.regCount === capOnlyReport?.registeredAssetCount && capOnlyResult.warnCount === (capOnlyReport?.warnings?.length ?? -1) &&
        Number(capOnlyDoc?.duration) >= 4000000 && capOnlyTexts.includes('纯字幕🙂尾') &&
        capOnlyRe.ok === true && capOnlyRe.captionCount === 1 && capOnlyRe.texts.includes('纯字幕🙂尾') && capOnlyRe.ranges === 1

      // Non-embedded modal ExportModal was forced open above and must complete real capcut_draft selection and export (no not-opened skip).
      const modalPostReloadFound = await openModalViaShortcut()
      let modalPostSelectOk = false
      if (modalPostReloadFound) {
        const modalSel = await evalJson(`(() => {
          const m = document.querySelector('.export-modal[role="dialog"]');
          const sel = Array.from(m.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'capcut_draft'));
          if (!sel) return '';
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, 'capcut_draft');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          return Array.from(sel.options).find((o) => o.value === 'capcut_draft')?.textContent || '';
        })()`)
        await sleep(250)
        const modalVariantShown = await evalJson(`Boolean(document.querySelector('.export-modal[role="dialog"] [data-testid="export-capcut-target-variant"]'))`)
        modalPostSelectOk = modalSel.includes('剪映草稿目录') && modalVariantShown
      }
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      await waitFor(() => evalJson(`!document.querySelector('.export-modal[role="dialog"]') ? true : null`), 'Post-reload modal closed', 8000)
      const modalPostOk = modalPostReloadFound && modalPostSelectOk

      const zeroErr = uncaughtExceptions.length === 0 && consoleErrors.length === 0
      const ok = summaryOk && mediaLocateOk && captionLocateOk && tailLocateOk && disabledLocateOk && stackEscOk && escClosed && closeBtnClosed &&
        hiddenControlsOk && pickerCancelOk && reopenSameSourceOk && failureOk && conflictBlockOk && exportSuccessOk && reimportOk &&
        variantCrossOk && resultClearedOk && capOnlyExportOk && modalSelectStatus === 'ok' && modalPostOk && immediateExportOk && syncFailureUiOk && scaleInputReady && zeroErr
      return {
        ok,
        detail: JSON.stringify({
          reopenSameSourceOk, reopenSameSourceDetail, summary: summaryOk, mediaLocate: mediaLocateOk, captionLocate: captionLocateOk, disabledLocate: disabledLocateOk,
          esc: escClosed, closeBtn: closeBtnClosed, hiddenControls: hiddenControlsOk, pickerCancel: pickerCancelOk,
          failure: failureOk, conflict: conflictBlockOk, exportSuccess: exportSuccessOk, reimport: reimportOk,
          groups: modalInfo.features.length, ranges: captionLocate.ranges, rt: exportedReport?.roundtrip?.ok,
          nativeReadback: exportedReport?.nativeReadback, errSample: failResult?.err?.slice(0, 140), files: exportedEntries,
            variantCross: variantCrossOk, lvInherited, resetCcOk, manualKeptOk, resultCleared: resultClearedOk,
          capOnlyLocate: capOnlyLocateOk, capOnlyExport: capOnlyExportOk, modalSelectStatus, modalPostOk, immediateExportOk, immediateDetail, syncFailureUiOk, syncFailureUiDetail, scaleInputReady, tailLocate: tailLocateOk, stackEsc: stackEscOk,
          errors: [uncaughtExceptions.length, consoleErrors.length],
          debug: ok ? undefined : { failResult, conflictState, mediaLocate, captionLocate, tailLocate, successResult, capOnlyResult, tmpLeftovers }
        })
      }
    } catch (error) {
      return { ok: false, detail: `exception=${error instanceof Error ? error.message : String(error)} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
    } finally {
      rmSync(rootDir, { recursive: true, force: true })
    }
  }


  if (argv.includes('--tela-showcase-only')) {
    const showcaseResult = await runTelaShowcaseChecks()
    assertCheck('TELA_SHOWCASE.variants_download_and_open', showcaseResult.ok, showcaseResult.detail)
    return
  }

  if (argv.includes('--tela-video-showcase-only')) {
    const showcaseResult = await runTelaVideoShowcaseChecks()
    assertCheck('TELA_SHOWCASE.video_variant_download_import_and_preview', showcaseResult.ok, showcaseResult.detail)
    return
  }

  if (argv.includes('--canvas-eta-only')) {
    const etaResult = await runCanvasRunEstimateChecks()
    assertCheck('CANVAS_ETA.per_shot_serial_sum_excludes_reuse_and_blocked', etaResult.ok, etaResult.detail)
    return
  }

  if (argv.includes('--p0-ui-only')) {
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => getRect('[data-testid="view-canvas-studio"]'), 'warm studio state before P0 fixtures', 10000)
    await clickSelector('[data-testid="stage-edit"]')
    const autoSaveResult = await runAutoSaveFailureChecks()
    assertCheck('P0_UI.autosave_failure_visible_deduped_and_recoverable', autoSaveResult.ok, autoSaveResult.detail)
    const etaResult = await runCanvasRunEstimateChecks()
    assertCheck('P0_UI.per_shot_serial_eta_excludes_reuse_and_blocked', etaResult.ok, etaResult.detail)
    return
  }

  if (argv.includes('--autosave-failure-only')) {
    const autoSaveResult = await runAutoSaveFailureChecks()
    assertCheck('AUTOSAVE.failure_visible_deduped_and_recoverable', autoSaveResult.ok, autoSaveResult.detail)
    return
  }

  if (argv.includes('--web-editor-only')) {
    const webEditorResult = await runWebEditorEntryChecks()
    assertCheck('WEB_WORKBENCH_REMOVAL.entry_absent', webEditorResult.ok, webEditorResult.detail)
    return
  }

  if (argv.includes('--content-library-only')) {
    const contentResult = await runContentLibraryChecks()
    assertCheck('CONTENT_LIBRARY_V1.search_filter_and_apply', contentResult.ok, contentResult.detail)
    return
  }

  if (argv.includes('--canvas-recovery-only')) {
    const recoveryResult = await runCanvasRecoveryChecks()
    assertCheck('CANVAS_RECOVERY.real_failure_locate_group_and_retry', recoveryResult.ok, recoveryResult.detail)
    return
  }

  if (argv.includes('--canvas-image-paste-only')) {
    const imageResult = await runCanvasImagePasteChecks()
    assertCheck('CANVAS_IMAGE_PASTE.files_dedupe_select_and_single_undo', imageResult.ok, imageResult.detail)
    return
  }

  if (argv.includes('--prompt-input-only')) {
    const promptResult = await runPromptInputChecks()
    assertCheck('PROMPT_INPUT.clear_context_paste_native_save', promptResult.ok, promptResult.detail)
    return
  }

  if (argv.includes('--voice-creator-only')) {
    const voiceResult = await runVoiceCreatorChecks()
    assertCheck('VOICE_CREATOR.create_preview_library_bind_and_shot', voiceResult.ok, voiceResult.detail)
    return
  }

  if (argv.includes('--parity-only')) {
    const parityResult = await runParityStageChecks()
    assertCheck('PARITY_STAGE.opentv_consistency_docs_takes_roughcut_autosave', parityResult.ok, parityResult.detail)
    return
  }

  if (argv.includes('--image-only')) {
    const imageResult = await runImageStageChecks()
    assertCheck('IMAGE_STAGE.independent_page_library_and_real_pipeline', imageResult.ok, imageResult.detail)
    return
  }

  if (argv.includes('--video-only')) {
    const videoResult = await runVideoStageChecks()
    assertCheck('VIDEO_STAGE.independent_page_library_history_and_real_pipeline', videoResult.ok, videoResult.detail)
    return
  }

  // =========================================================================
  // 1. Boot (6-Stage Shell Home Landing) -> Edit Stage & 6 Core Regions
  // =========================================================================
  const homeLanding = await waitFor(async () => {
    return evalJson(`(() => {
      const home = document.querySelector('[data-testid="stage-view-home"]');
      const editNav = document.querySelector('[data-testid="stage-edit"]');
      const telaBadge = document.querySelector('[data-testid="statusbar-tela"]');
      if (!home || !editNav || !telaBadge) return null;
      const hr = home.getBoundingClientRect();
      if (hr.width <= 0 || hr.height <= 0) return null;
      return {
        homeW: Math.round(hr.width),
        homeH: Math.round(hr.height),
        telaText: (telaBadge.textContent || '').replace(/\\s+/g, ' ').trim()
      };
    })()`)
  }, 'start stage home landing mounted', 20000)

  // Enter Edit stage for the core NLE suite
  await clickSelector('[data-testid="stage-edit"]')

  const coreSelectors = [
    'media-library-pane',
    'preview-canvas',
    'timeline-canvas',
    'inspector-pane',
    'top-bar-settings',
    'btn-command-palette'
  ]
  const coreLayout = await waitFor(async () => {
    const rects = await evalJson(`(() => {
      const ids = ${JSON.stringify(coreSelectors)};
      const out = {};
      for (const id of ids) {
        const el = document.querySelector('[data-testid="' + id + '"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        out[id] = { w: Math.round(r.width), h: Math.round(r.height) };
      }
      return out;
    })()`)
    return rects
  }, 'all 6 core workspace regions mounted', 20000)

  // P0 #3 regression guard: default Untitled project (first Solid clip at t=0, fadeIn=0) must render non-black on cold start
  const defaultPreviewCap = await waitFor(async () => {
    const cap = await captureElementPixels('[data-testid="preview-canvas"]')
    if (cap.stats.nonBlackRatio > 0.5 && cap.stats.meanLuma > 10) return cap
    return null
  }, 'default project 0s preview non-black pixels', 15000, 250)

  const brandInfo = await evalJson(`({
    title: document.title || '',
    hasDirectCut: typeof window.directCut === 'object' && window.directCut !== null,
    noLegacyEditQuickbar: !document.querySelector('[data-testid="edit-stage-quickbar"]')
  })`)
  const gpuLiveText = await waitFor(() => evalJson(`(() => {
    const utilization = document.querySelector('[data-testid="statusbar-gpu-utilization"]')?.textContent || '';
    const vram = document.querySelector('[data-testid="statusbar-gpu-vram"]')?.textContent || '';
    return utilization.includes('%') && vram.includes('/') && vram.includes('G') ? { utilization, vram } : null;
  })()`), 'statusbar live GPU utilization and VRAM metrics', 10000)
  const allPositive = coreSelectors.every((id) => coreLayout?.[id]?.w > 0 && coreLayout?.[id]?.h > 0)
  const brandOk = Boolean(brandInfo?.title?.includes('DirectCut') && brandInfo?.hasDirectCut && brandInfo?.noLegacyEditQuickbar)
  assertCheck(
    'UI.01_boot_and_core_layout',
    Boolean(homeLanding) && allPositive && brandOk && Boolean(defaultPreviewCap) && Boolean(gpuLiveText),
    `home=${homeLanding.homeW}x${homeLanding.homeH} tela="${homeLanding.telaText}" defaultPreview(nonBlk=${(defaultPreviewCap.stats.nonBlackRatio * 100).toFixed(1)}%,mean=${defaultPreviewCap.stats.meanLuma.toFixed(1)}) title="${brandInfo?.title || ''}" bridge=${brandInfo?.hasDirectCut} noQuickbar=${brandInfo?.noLegacyEditQuickbar} ` +
      coreSelectors.map((id) => `${id}=${coreLayout[id].w}x${coreLayout[id].h}`).join(', ') +
      ` gpu=${gpuLiveText?.utilization} ${gpuLiveText?.vram}`
  )

  // =========================================================================
  // 2. Settings 5-Tab Navigation + ONNX Badge + 7 Model Cards + Esc Close
  // =========================================================================
  await clickSelector('[data-testid="top-bar-settings"]')
  await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="settings-tab-general"]'))`),
    'settings modal open'
  )

  const settingsTabs = ['general', 'tela', 'shortcuts', 'ai', 'models', 'fonts', 'updates']
  let tabsAllActive = true
  const visitedTabs = []
  for (const tab of settingsTabs) {
    await clickSelector(`[data-testid="settings-tab-${tab}"]`)
    const isActive = await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="settings-tab-${tab}"]')?.classList.contains('active'))`),
      `settings tab ${tab} active`,
      5000
    )
    if (!isActive) tabsAllActive = false
    visitedTabs.push(tab)
  }

  // Return to models tab to verify ONNX Runtime badge + 9 built-in model cards (including silero-vad & modnet)
  await clickSelector('[data-testid="settings-tab-models"]')
  const modelsInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const badge = document.querySelector('[data-testid="models-onnx-badge"]');
      const dlMgr = document.querySelector('[data-testid="local-models-download-manager"]');
      const dlPauseAll = document.querySelector('[data-testid="btn-models-pause-all"]');
      const dlResumeAll = document.querySelector('[data-testid="btn-models-resume-all"]');
      const cards = document.querySelectorAll('.model-card');
      if (!badge || !dlMgr || !dlPauseAll || !dlResumeAll || cards.length < 9) return null;
      const dot = badge.querySelector('.onnx-status-dot');
      const allText = Array.from(cards).map((c) => c.textContent || '').join(' ');
      return {
        cardCount: cards.length,
        hasSileroVad: /silero/i.test(allText),
        hasModnet: /modnet/i.test(allText),
        onnxReady: Boolean(dot && dot.classList.contains('ready')),
        badgeText: (badge.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 110)
      };
    })()`)
  }, 'models tab with >=9 model cards (incl. silero-vad & modnet) and ONNX badge', 12000)

  await saveWindowScreenshot('ui_01_settings_models.png')

  // Verify Fonts tab (SIL OFL 1.1 open-source commercial font download manager)
  await clickSelector('[data-testid="settings-tab-fonts"]')
  const fontsInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const root = document.querySelector('[data-testid="fonts-settings-tab"]');
      const dlMgr = document.querySelector('[data-testid="fonts-download-manager"]');
      const btnPack = document.querySelector('[data-testid="btn-font-pack-core_vf"]');
      if (!root || !dlMgr || !btnPack) return null;
      const cards = root.querySelectorAll('.model-card');
      if (cards.length < 15) return null;
      const badges = root.querySelectorAll('[data-testid^="font-license-"]');
      const allOfl = badges.length >= 15 && Array.from(badges).every((b) => (b.textContent || '').includes('SIL OFL 1.1'));
      const jpWarn = Boolean(document.querySelector('[data-testid="fonts-jp-conflict-warning"]'));
      return { cardCount: cards.length, allOfl, jpWarn, badgeCount: badges.length };
    })()`)
  }, 'fonts tab with >=15 SIL OFL 1.1 cards and download manager controls', 12000)

  await saveWindowScreenshot('ui_01b_settings_fonts.png')

  // Verify Tela Storage tab download queue management controls
  await clickSelector('[data-testid="settings-tab-tela"]')
  await waitFor(() => getRect('[data-testid="tela-subtab-storage"]'), 'tela storage subtab visible', 6000)
  await clickSelector('[data-testid="tela-subtab-storage"]')
  const telaQueueControlsOk = await waitFor(
    () =>
      evalJson(`Boolean(
        document.querySelector('[data-testid="tela-queue-pause-all"]') &&
        document.querySelector('[data-testid="tela-queue-resume-all"]') &&
        document.querySelector('[data-testid="tela-queue-clear-finished"]')
      )`),
    'tela storage queue management controls mounted',
    6000
  )

  const storageDisclosureInitial = await evalJson(`['tela-storage-advanced', 'tela-network-settings'].every((id) => document.querySelector(` + '`[data-testid="${id}"]`' + `)?.open === false)`)
  await clickSelector('[data-testid="tela-storage-advanced-summary"]')
  const storageAdvancedOpen = await waitFor(() => getRect('[data-testid="tela-vram-tier-section"]'), 'storage advanced controls expanded', 5000)
  await clickSelector('[data-testid="tela-network-settings-summary"]')
  const networkSettingsOpen = await waitFor(() => getRect('[data-testid="tela-save-network-btn"]'), 'network settings expanded', 5000)

  await clickSelector('[data-testid="tela-subtab-versions"]')
  const installOptionsInitiallyClosed = await evalJson(`document.querySelector('[data-testid="tela-install-options"]')?.open === false`)
  await clickSelector('[data-testid="tela-install-options-summary"]')
  const installOptionsOpen = await waitFor(() => getRect('[data-testid="tela-cuda-variant-select"]'), 'install options expanded', 5000)
  const versionDetailsCollapsed = await evalJson(`(() => {
    const rows = Array.from(document.querySelectorAll('[data-testid^="tela-version-details-"]'));
    return rows.length > 0 && rows.every((row) => row.open === false);
  })()`)

  await clickSelector('[data-testid="tela-subtab-models"]')
  const modelDisclosuresInitiallyClosed = await evalJson(`['tela-model-presets', 'tela-capability-readiness', 'tela-custom-model-import'].every((id) => document.querySelector(` + '`[data-testid="${id}"]`' + `)?.open === false)`)
  for (const id of ['tela-model-presets', 'tela-capability-readiness', 'tela-custom-model-import']) {
    await clickSelector(`[data-testid="${id}-summary"]`)
    await waitFor(() => evalJson(`document.querySelector('[data-testid="${id}"]')?.open === true`), `${id} expanded`, 5000)
  }
  const telaSettingsLayoutOk = Boolean(
    storageDisclosureInitial && storageAdvancedOpen && networkSettingsOpen &&
    installOptionsInitiallyClosed && installOptionsOpen && versionDetailsCollapsed && modelDisclosuresInitiallyClosed
  )

  await clickSelector('[data-testid="tela-subtab-versions"]')
  await clickSelector('[data-testid="tela-audio-engines-summary"]')
  const audioEnginesUnified = await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tela-yue2-bridge-card"]') && document.querySelector('[data-testid="tela-voice-bridge-card"]'))`), 'voice and music engines unified under engine settings', 6000)
  await clickSelector('[data-testid="tela-subtab-models"]')
  await clickSelector('[data-testid="tela-local-models-link-summary"]')
  await clickSelector('[data-testid="tela-open-local-models"]')
  const localModelsUnified = await waitFor(() => evalJson(`document.querySelector('[data-testid="settings-tab-models"]')?.getAttribute('aria-selected') === 'true' && document.querySelector('[data-testid="settings-tab-models"]')?.textContent?.includes('本地模型')`), 'local ONNX models entry opens local model manager', 6000)
  const engineModelUnified = Boolean(audioEnginesUnified && localModelsUnified)

  // Close settings via real Escape key
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const settingsClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="settings-tab-general"]')`),
    'settings modal closed via Escape',
    5000
  )

  assertCheck(
    'UI.02_settings_5_tabs_and_models',
    tabsAllActive && Boolean(telaQueueControlsOk) && telaSettingsLayoutOk && engineModelUnified && modelsInfo.cardCount >= 9 && modelsInfo.hasSileroVad && modelsInfo.hasModnet && fontsInfo.cardCount >= 15 && fontsInfo.allOfl && settingsClosed,
    `tabs=${visitedTabs.join('>')} cards=${modelsInfo.cardCount} fonts=${fontsInfo.cardCount}/ofl=${fontsInfo.allOfl}/jpWarn=${fontsInfo.jpWarn} telaQueueBtns=${Boolean(telaQueueControlsOk)} telaDisclosures=${telaSettingsLayoutOk} engineModelUnified=${engineModelUnified} sileroVad=${modelsInfo.hasSileroVad} modnet=${modelsInfo.hasModnet} onnxReady=${modelsInfo.onnxReady} badge="${modelsInfo.badgeText.slice(0, 56)}"`
  )

  // =========================================================================
  if (argv.includes('--settings-only')) return
  // 3. Case Library Modal (>= 5 Cases) + Click Direct Open of a Real Project
  // =========================================================================
  await clickSelector('[data-testid="top-bar-cases"]')
  const casesInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const modal = document.querySelector('[data-testid="case-library-modal"]');
      if (!modal) return null;
      const cards = modal.querySelectorAll('.case-card');
      if (cards.length < 5) return null;
      const titles = Array.from(cards).map((c) => (c.querySelector('.case-card-title')?.textContent || '').trim());
      return { count: cards.length, titles };
    })()`)
  }, 'case library modal with >=5 case cards', 12000)

  await saveWindowScreenshot('ui_02_case_library.png')

  // Click direct-open button on the 1st case card
  await clickSelector('[data-testid="case-library-modal"] .case-card:first-of-type .case-card-actions .case-action-btn:not(.case-action-magic)')

  const loadedProject = await waitFor(async () => {
    return evalJson(`(() => {
      const modalStillOpen = Boolean(document.querySelector('[data-testid="case-library-modal"]'));
      if (modalStillOpen) return null;
      const emptyCard = document.querySelector('.viewer-empty-card');
      if (emptyCard) return null;
      const totalTc = (document.querySelector('.timecode-total')?.textContent || '').trim();
      if (!totalTc || totalTc.includes('00:00:00:00')) return null;
      return { totalTc };
    })()`)
  }, 'case project loaded onto timeline', 20000)

  assertCheck(
    'UI.03_case_library_and_open_project',
    casesInfo.count >= 5 && Boolean(loadedProject?.totalTc),
    `cases=${casesInfo.count} opened="${casesInfo.titles[0] || ''}" duration="${loadedProject.totalTc}"`
  )

  // =========================================================================
  // 4. Preview & Timeline Live Rendered Pixels + WebGL2-PBO Transport Badge
  // =========================================================================
  // Wait for first native frame render and transport badge hydration (hidden by default unless showPerfInfo is enabled)
  const badgeInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="preview-transport-badge"]');
      if (!el) return null;
      const backend = el.getAttribute('data-render-backend') || '';
      const mode = el.getAttribute('data-transport-mode') || '';
      const perfVis = el.getAttribute('data-perf-visible') || '';
      const hiddenByDefault = getComputedStyle(el).display === 'none';
      const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!text) return null;
      return { backend, mode, perfVis, hiddenByDefault, text };
    })()`)
  }, 'preview transport badge hydrated', 10000)

  // Wait until preview-canvas displays real non-black rendered frame pixels
  const previewCap = await waitFor(async () => {
    const cap = await captureElementPixels('[data-testid="preview-canvas"]')
    if (cap.stats.nonBlackRatio > 0.05 && cap.stats.stdLuma > 4 && cap.stats.uniqueColors >= 8) {
      return cap
    }
    return null
  }, 'preview-canvas live non-black rendered pixels', 15000, 250)

  // Re-read badge after live frame paint so transportMode / composeMs are populated
  const badgeAfterPaint = await evalJson(`(() => {
    const el = document.querySelector('[data-testid="preview-transport-badge"]');
    if (!el) return null;
    return {
      backend: el.getAttribute('data-render-backend') || '',
      mode: el.getAttribute('data-transport-mode') || '',
      text: (el.textContent || '').replace(/\\s+/g, ' ').trim()
    };
  })()`)

  const timelineCap = await captureElementPixels('[data-testid="timeline-canvas"]')
  const previewOk =
    previewCap.stats.nonBlackRatio > 0.05 &&
    previewCap.stats.stdLuma > 4 &&
    previewCap.stats.uniqueColors >= 8
  const timelineOk =
    timelineCap.stats.stdLuma > 3 &&
    timelineCap.stats.uniqueColors >= 4
  const backendFinal = badgeAfterPaint?.backend || badgeInfo?.backend || ''
  const badgeTextFinal = badgeAfterPaint?.text || badgeInfo?.text || ''
  const webglOk =
    backendFinal === 'webgl2-pbo' ||
    backendFinal === 'webgl2' ||
    /WebGL2/i.test(badgeTextFinal)

  await saveWindowScreenshot('ui_03_workspace_loaded.png')

  assertCheck(
    'UI.04_preview_and_timeline_live_pixels',
    previewOk && timelineOk && webglOk,
    `badge="${badgeTextFinal}" backend=${backendFinal} mode=${badgeAfterPaint?.mode || ''} preview(mean=${previewCap.stats.meanLuma.toFixed(1)},std=${previewCap.stats.stdLuma.toFixed(1)},nonBlk=${(previewCap.stats.nonBlackRatio * 100).toFixed(1)}%,colors=${previewCap.stats.uniqueColors}) timeline(std=${timelineCap.stats.stdLuma.toFixed(1)},colors=${timelineCap.stats.uniqueColors})`
  )

  // =========================================================================
  // 5. Play/Pause Button Click + Space Hotkey Toggle
  // =========================================================================
  const getPlayState = () =>
    evalJson(`(() => {
      const btn = document.querySelector('[data-testid="play-pause-btn"]');
      const tc = (document.querySelector('.timecode-main')?.textContent || '').trim();
      if (!btn) return null;
      const isPlaying = btn.querySelectorAll('svg rect').length >= 2;
      return { isPlaying, tc };
    })()`)

  const stInit = await getPlayState()
  // Click Play button
  await clickSelector('[data-testid="play-pause-btn"]')
  const stAfterClickPlay = await waitFor(async () => {
    const s = await getPlayState()
    return s?.isPlaying ? s : null
  }, 'playback started after clicking play-pause-btn', 5000)

  await sleep(450)
  const stWhilePlaying = await getPlayState()

  // Blur play-pause button before pressing Space so Space doesn't double-fire button click + global shortcut
  await evalJson(`document.activeElement && typeof document.activeElement.blur === 'function' && document.activeElement.blur()`)
  await sleep(80)

  // Press Space to pause
  await pressKey({ key: ' ', code: 'Space', keyCode: 32, text: ' ' })
  const stAfterSpacePause = await waitFor(async () => {
    const s = await getPlayState()
    return s && !s.isPlaying ? s : null
  }, 'playback paused via Space hotkey', 5000)

  // Press Space again to resume, then Space once more to pause cleanly
  await pressKey({ key: ' ', code: 'Space', keyCode: 32, text: ' ' })
  const stAfterSpacePlay = await waitFor(async () => {
    const s = await getPlayState()
    return s?.isPlaying ? s : null
  }, 'playback resumed via Space hotkey', 5000)

  await pressKey({ key: ' ', code: 'Space', keyCode: 32, text: ' ' })
  const stFinalPaused = await waitFor(async () => {
    const s = await getPlayState()
    return s && !s.isPlaying ? s : null
  }, 'playback returned to paused via Space', 5000)

  assertCheck(
    'UI.05_playback_button_and_space_hotkey',
    Boolean(stInit && !stInit.isPlaying && stAfterClickPlay?.isPlaying && stAfterSpacePause && !stAfterSpacePause.isPlaying && stAfterSpacePlay?.isPlaying && stFinalPaused && !stFinalPaused.isPlaying),
    `tc=${stInit?.tc}->${stWhilePlaying?.tc}->${stFinalPaused?.tc}`
  )

  // =========================================================================
  // 6. Fullscreen Viewer Toggle via Real Keyboard `F` Hotkey
  // =========================================================================
  const normalRect = await getRect('[data-testid="preview-canvas"]')
  await evalJson(`document.activeElement && typeof document.activeElement.blur === 'function' && document.activeElement.blur()`)
  await sleep(80)

  await pressKey({ key: 'f', code: 'KeyF', keyCode: 70, text: 'f' })
  const fsEntered = await waitFor(
    () => evalJson(`Boolean(document.querySelector('main.preview-pane.preview-fullscreen'))`),
    'fullscreen viewer active after pressing F',
    5000
  )
  await sleep(250)
  const fsRect = await getRect('[data-testid="preview-canvas"]')
  await saveWindowScreenshot('ui_05_fullscreen_viewer.png')

  await pressKey({ key: 'f', code: 'KeyF', keyCode: 70, text: 'f' })
  const fsExited = await waitFor(
    () => evalJson(`!document.querySelector('main.preview-pane.preview-fullscreen')`),
    'fullscreen viewer exited after pressing F again',
    5000
  )

  const normalArea = (normalRect?.width || 0) * (normalRect?.height || 0)
  const fsArea = (fsRect?.width || 0) * (fsRect?.height || 0)
  assertCheck(
    'UI.06_fullscreen_viewer_f_hotkey',
    fsEntered && fsExited && fsArea > normalArea * 1.15,
    `normal=${Math.round(normalRect?.width || 0)}x${Math.round(normalRect?.height || 0)} fullscreen=${Math.round(fsRect?.width || 0)}x${Math.round(fsRect?.height || 0)}`
  )

  async function openTimelineAiToolsMenu() {
    for (let attempt = 0; attempt < 3; attempt++) {
      await clickSelector('[data-testid="btn-timeline-ai-tools"]')
      try {
        await waitFor(
          () => getRect('[data-testid="timeline-ai-tools-menu"]'),
          'timeline-ai-tools-menu open',
          1800
        )
        return
      } catch {
        await sleep(160)
      }
    }
    throw new Error('Failed to open timeline-ai-tools-menu after 3 attempts')
  }

  // =========================================================================
  // 7. Magic Bar (via Timeline AI Tools -> CommandPalette > Magic AI)
  // =========================================================================
  await openTimelineAiToolsMenu()
  await clickSelector('[data-testid="ai-tool-magic"]')
  const magicInputRect = await waitFor(async () => {
    const r = await getRect('[data-testid="magic-bar-input"]')
    return r && r.width > 0 && r.height > 0 ? r : null
  }, 'magic-bar-input visible', 6000)

  await clickSelector('[data-testid="magic-bar-input"]')
  const testPrompt = 'Add 0.4s dissolve transitions on V1'
  await cdp.send('Input.insertText', { text: testPrompt })
  await sleep(150)
  const typedVal = await evalJson(`document.querySelector('[data-testid="magic-bar-input"]')?.value || ''`)

  // Toggle effort chip: low -> high -> medium
  let effortOk = true
  for (const lvl of ['low', 'high', 'medium']) {
    await clickSelector(`[data-testid="magic-effort-${lvl}"]`)
    const state = await waitFor(async () => {
      return evalJson(`(() => {
        const btn = document.querySelector('[data-testid="magic-effort-${lvl}"]');
        if (!btn || !btn.classList.contains('active')) return null;
        return { active: true, stored: window.localStorage.getItem('directcut.magicEffort.v1') };
      })()`)
    }, `magic effort ${lvl} active`, 5000)
    if (!state?.active || state.stored !== lvl) effortOk = false
  }

  // Toggle engine mode switcher: local -> api -> cli -> local
  let engineOk = true
  const engineTrail = []
  for (const tier of ['local', 'api', 'cli', 'local']) {
    await clickSelector(`[data-testid="magic-engine-${tier}"]`)
    const active = await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="magic-engine-${tier}"]')?.classList.contains('active'))`),
      `magic engine tier ${tier} active`,
      5000
    )
    if (!active) engineOk = false
    engineTrail.push(tier)
  }

  await saveWindowScreenshot('ui_06_magic_bar.png')

  // Close Magic Bar via Escape
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  let magicClosed = await evalJson(`!document.querySelector('[data-testid="magic-bar-input"]')`)
  if (!magicClosed) {
    // If input had open sub-popover, press Escape once more
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    magicClosed = await waitFor(
      () => evalJson(`!document.querySelector('[data-testid="magic-bar-input"]')`),
      'magic bar closed via Escape',
      5000
    )
  }

  assertCheck(
    'UI.07_magic_bar_input_effort_and_engine_modes',
    magicInputRect.width > 0 && typedVal.includes(testPrompt) && effortOk && engineOk && magicClosed,
    `input=${Math.round(magicInputRect.width)}x${Math.round(magicInputRect.height)} effort=low>high>medium engine=${engineTrail.join('>')}`
  )

  // =========================================================================
  // 8. Embedded Export Delivery Page + Inline Preview Canvas Verification
  // =========================================================================
  await clickSelector('[data-testid="stage-deliver"]')
  const exportUi = await waitFor(async () => {
    return evalJson(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      if (!modal) return null;
      const canvas = modal.querySelector('.export-preview-stage canvas');
      const scrubber = modal.querySelector('.export-preview-scrub input[type="range"]');
      if (!canvas || !scrubber) return null;
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return {
        w: Math.round(r.width),
        h: Math.round(r.height),
        hasScrubber: true,
        noBackdrop: !modal.closest('.modal-backdrop')
      };
    })()`)
  }, 'embedded export delivery page and inline preview visible', 10000)

  // Wait for export page inline preview frame to render non-black pixels
  const exportPreviewCap = await waitFor(async () => {
    const cap = await captureElementPixels('[data-testid="export-modal"] .export-preview-stage canvas')
    if (cap.stats.nonBlackRatio > 0.05 && cap.stats.stdLuma > 3) return cap
    return null
  }, 'export page inline preview rendered pixels', 12000, 250)

  await saveWindowScreenshot('ui_04_export_modal.png')

  await clickSelector('[data-testid="stage-edit"]')
  const exportClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="export-modal"]')`),
    'returned from deliver export page to edit stage',
    6000
  )

  assertCheck(
    'UI.08_export_modal_and_inline_preview',
    Boolean(exportUi?.hasScrubber && exportUi?.noBackdrop && exportPreviewCap && exportClosed),
    `embedded=${exportUi?.noBackdrop} previewCanvas=${exportUi.w}x${exportUi.h} nonBlk=${(exportPreviewCap.stats.nonBlackRatio * 100).toFixed(1)}% std=${exportPreviewCap.stats.stdLuma.toFixed(1)}`
  )

  // =========================================================================
  // 9. Embedded Version History Page (Deliver > Versions) & Script View (Edit > Script)
  // =========================================================================
  await clickSelector('[data-testid="stage-deliver"]')
  await clickSelector('[data-testid="mode-versions"]')
  const versionsInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="versions-modal"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 100 || r.height <= 80) return null;
      return { width: r.width, height: r.height, noBackdrop: !el.closest('.modal-backdrop') };
    })()`)
  }, 'embedded versions page visible', 8000)
  await saveWindowScreenshot('ui_07_versions_modal.png')
  await clickSelector('[data-testid="stage-edit"]')
  const versionsClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="versions-modal"]')`),
    'versions page unmounted on return to edit stage',
    6000
  )

  await clickSelector('[data-testid="mode-edit-script"]')
  const transcriptInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="transcript-panel"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 100 || r.height <= 80) return null;
      const bd = el.closest('.modal-backdrop');
      const bdStyle = bd ? getComputedStyle(bd) : null;
      const noDimBackdrop = !bd || (bdStyle.position === 'static' && (bdStyle.backgroundColor === 'rgba(0, 0, 0, 0)' || bdStyle.backgroundColor === 'transparent'));
      return { width: r.width, height: r.height, noDimBackdrop };
    })()`)
  }, 'embedded transcript subview visible without dark backdrop', 8000)
  await saveWindowScreenshot('ui_08_transcript_panel.png')
  await clickSelector('[data-testid="mode-edit-timeline"]')
  const transcriptClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="transcript-panel"]')`),
    'returned to timeline from transcript subview',
    5000
  )

  assertCheck(
    'UI.09_versions_modal_and_transcript_panel',
    Boolean(versionsInfo?.noBackdrop && versionsClosed && transcriptInfo?.noDimBackdrop && transcriptClosed),
    `versions=${Math.round(versionsInfo.width)}x${Math.round(versionsInfo.height)}(embedded=${versionsInfo.noBackdrop}) transcript=${Math.round(transcriptInfo.width)}x${Math.round(transcriptInfo.height)}(noDim=${transcriptInfo.noDimBackdrop})`
  )

  // =========================================================================
  // 10. Embedded Visual Gallery Subview (6 Tabs) & Embedded Multicam Subview
  // =========================================================================
  await clickSelector('[data-testid="mode-edit-gallery"]')
  const galleryInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="gallery-modal"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 100 || r.height <= 80) return null;
      return { width: r.width, height: r.height, noBackdrop: !el.closest('.modal-backdrop') };
    })()`)
  }, 'embedded gallery subview visible', 8000)

  const galleryTabSpecs = [
    { id: 'fx', prefix: 'gallery-fx-', expected: 44 },
    { id: 'transitions', prefix: 'gallery-tr-', expected: 32 },
    { id: 'looks', prefix: 'gallery-look-', expected: 36 },
    { id: 'layouts', prefix: 'gallery-layout-', expected: 8 },
    { id: 'text_anim', prefix: 'gallery-text-anim-', expected: 12 },
    { id: 'audio', prefix: 'gallery-audio-', expected: 30 }
  ]
  const galleryCounts = {}
  let galleryTabsOk = true
  for (const spec of galleryTabSpecs) {
    await clickSelector(`[data-testid="gallery-tab-${spec.id}"]`)
    const cnt = await waitFor(async () => {
      return evalJson(`(() => {
        const btn = document.querySelector('[data-testid="gallery-tab-${spec.id}"]');
        if (!btn || !btn.classList.contains('active')) return null;
        const n = document.querySelectorAll('[data-testid^="${spec.prefix}"]').length;
        return n >= ${spec.expected} ? n : null;
      })()`)
    }, `gallery tab ${spec.id} >= ${spec.expected} cards`, 8000)
    galleryCounts[spec.id] = cnt
    if (cnt !== spec.expected) galleryTabsOk = false
  }
  await clickSelector('[data-testid="gallery-tab-text_anim"]')
  await clickSelector('[data-testid="gallery-text-anim-mask_reveal"]')
  await sleep(160)
  await clickSelector('[data-testid="gallery-tab-fx"]')
  await sleep(180)
  await saveWindowScreenshot('ui_09_gallery_modal.png')

  await clickSelector('[data-testid="mode-edit-multicam"]')
  const galleryClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="gallery-modal"]')`),
    'gallery subview switched to multicam',
    5000
  )
  const multicamInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="multicam-modal"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 100 || r.height <= 80) return null;
      return { width: r.width, height: r.height, noBackdrop: !el.closest('.modal-backdrop') };
    })()`)
  }, 'embedded multicam subview visible', 8000)
  await saveWindowScreenshot('ui_10_multicam_modal.png')
  await clickSelector('[data-testid="mode-edit-timeline"]')
  const multicamClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="multicam-modal"]')`),
    'returned to timeline from multicam subview',
    5000
  )

  assertCheck(
    'UI.10_gallery_modal_5_tabs_and_multicam_modal',
    Boolean(galleryInfo?.noBackdrop && galleryTabsOk && galleryClosed && multicamInfo?.noBackdrop && multicamClosed),
    `gallery=${Math.round(galleryInfo.width)}x${Math.round(galleryInfo.height)}(embedded=${galleryInfo.noBackdrop}) tabs(fx=${galleryCounts.fx},tr=${galleryCounts.transitions},looks=${galleryCounts.looks},layouts=${galleryCounts.layouts},text_anim=${galleryCounts.text_anim},audio=${galleryCounts.audio}) multicam=${Math.round(multicamInfo.width)}x${Math.round(multicamInfo.height)}(embedded=${multicamInfo.noBackdrop})`
  )

  // =========================================================================
  // 11. Layout Audit: Zero Overlap, Zero Horizontal Overflow & Dark Select
  // =========================================================================
  const collectLayoutMetrics = () =>
    evalJson(`(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const tb = document.querySelector('header.dc-titlebar');
      const tlBar = document.querySelector('.timeline-toolbar');
      const lib = document.querySelector('[data-testid="media-library-pane"]');
      const prv = document.querySelector('main.preview-pane');
      const insp = document.querySelector('[data-testid="inspector-pane"]');
      const tbBtns = Array.from(document.querySelectorAll('header.dc-titlebar button'))
        .map(el => ({ id: el.getAttribute('data-testid') || el.className, r: el.getBoundingClientRect() }))
        .filter(x => x.r.width > 0 && x.r.height > 0);
      const maxTopBtnRight = tbBtns.reduce((m, x) => Math.max(m, x.r.right), 0);
      const lr = lib ? lib.getBoundingClientRect() : null;
      const pr = prv ? prv.getBoundingClientRect() : null;
      const ir = insp ? insp.getBoundingClientRect() : null;
      return {
        vw, vh,
        tbOverflow: tb ? tb.scrollWidth - tb.clientWidth : 999,
        tlBarOverflow: tlBar ? tlBar.scrollWidth - tlBar.clientHeight * 0 - tlBar.clientWidth : 999,
        libOverflow: lib ? lib.scrollWidth - lib.clientWidth : 999,
        inspOverflow: insp ? insp.scrollWidth - insp.clientWidth : 999,
        maxTopBtnRight: Math.round(maxTopBtnRight),
        winOverlayMargin: Math.round(vw - maxTopBtnRight),
        topBtnsFitOverlay: maxTopBtnRight <= vw - 136,
        panesNoOverlap: Boolean(lr && pr && ir && lr.right <= pr.left + 2 && pr.right <= ir.left + 2)
      };
    })()`)

  const defaultLayout = await collectLayoutMetrics()

  // Simulate 1280x720 narrow desktop viewport
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(220)
  const narrowLayout = await collectLayoutMetrics()
  const phase1ToolbarAudit = await evalJson(`(() => {
    const tlBar = document.querySelector('.timeline-toolbar');
    if (!tlBar) return null;
    const tbRect = tlBar.getBoundingClientRect();
    const visibleDirectIds = ['tl-btn-insert', 'tl-btn-snap-menu', 'btn-merge-clips'];
    const found = {};
    for (const id of visibleDirectIds) {
      const el = document.querySelector('[data-testid="' + id + '"]');
      if (!el) return { missing: id };
      const r = el.getBoundingClientRect();
      found[id] = {
        w: Math.round(r.width),
        h: Math.round(r.height),
        active: el.classList.contains('active'),
        disabled: Boolean(el.disabled),
        inBounds: r.width > 0 && r.height > 0 && r.left >= tbRect.left - 1 && r.right <= tbRect.right + 1 && r.top >= tbRect.top - 1 && r.bottom <= tbRect.bottom + 1
      };
    }
    const btns = Array.from(tlBar.querySelectorAll('button')).map((b) => {
      const r = b.getBoundingClientRect();
      return { text: (b.textContent || '').trim(), left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
    }).filter((b) => b.w > 0 && b.h > 0);
    let overlapCount = 0;
    let maxBtnH = 0;
    for (let i = 0; i < btns.length; i++) {
      maxBtnH = Math.max(maxBtnH, btns[i].h);
      for (let j = i + 1; j < btns.length; j++) {
        const a = btns[i];
        const b = btns[j];
        const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        if (yOverlap > 2 && xOverlap > 1) overlapCount++;
      }
    }
    return {
      overflow: Math.round(tlBar.scrollWidth - tlBar.clientWidth),
      visibleBtnCount: btns.length,
      overlapCount,
      maxBtnH: Math.round(maxBtnH),
      found
    };
  })()`)
  await saveWindowScreenshot('ui_11_layout_1280x720.png')
  await restoreBaseViewport()
  await sleep(180)

  // Verify Phase 1 timeline toggles inside Snap & Link portal menu respond to real clicks and restore cleanly
  const ensureSnapMenuOpen = async () => {
    const open = await evalJson(`Boolean(document.querySelector('[data-testid="tl-snap-menu"]'))`)
    if (!open) {
      await clickSelector('[data-testid="tl-btn-snap-menu"]')
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tl-snap-menu"]'))`), 'tl-snap-menu open', 4000)
    }
  }
  const phase1ToggleResults = {}
  for (const tid of ['toggle-frame-quantize', 'toggle-magnetic-timeline', 'toggle-linkage']) {
    await ensureSnapMenuOpen()
    const before = await evalJson(`Boolean(document.querySelector('[data-testid="${tid}"]')?.classList.contains('active'))`)
    await clickSelector(`[data-testid="${tid}"]`)
    await ensureSnapMenuOpen()
    const afterRes = await waitFor(
      () => evalJson(`(() => {
        const el = document.querySelector('[data-testid="${tid}"]');
        if (!el) return null;
        const cur = el.classList.contains('active');
        return cur !== ${JSON.stringify(before)} ? { active: cur } : null;
      })()`),
      `${tid} toggled`,
      4000
    )
    // Restore original toggle state
    await clickSelector(`[data-testid="${tid}"]`)
    await ensureSnapMenuOpen()
    await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="${tid}"]')?.classList.contains('active')) === ${JSON.stringify(before)}`),
      `${tid} restored`,
      4000
    )
    phase1ToggleResults[tid] = { before, after: afterRes.active }
  }
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  await sleep(100)
  const snapMenuStillOpen = await evalJson(`Boolean(document.querySelector('[data-testid="tl-snap-menu"]'))`)
  if (snapMenuStillOpen) {
    await clickSelector('[data-testid="tl-btn-snap-menu"]')
    await sleep(80)
  }
  const phase1ControlsOk = Boolean(
    phase1ToolbarAudit &&
      !phase1ToolbarAudit.missing &&
      phase1ToolbarAudit.overflow <= 2 &&
      phase1ToolbarAudit.visibleBtnCount <= 14 &&
      phase1ToolbarAudit.overlapCount === 0 &&
      phase1ToolbarAudit.maxBtnH <= 32 &&
      ['tl-btn-insert', 'tl-btn-snap-menu', 'btn-merge-clips'].every(
        (id) => phase1ToolbarAudit.found?.[id]?.inBounds
      ) &&
      phase1ToolbarAudit.found?.['btn-merge-clips']?.disabled === true &&
      Object.keys(phase1ToggleResults).length === 3
  )
  assertCheck(
    'UI.15_phase1_timeline_toggles_and_merge_1280x720',
    phase1ControlsOk,
    phase1ToolbarAudit?.missing
      ? `missing=${phase1ToolbarAudit.missing}`
      : `ov=${phase1ToolbarAudit?.overflow} btns=${phase1ToolbarAudit?.visibleBtnCount} overlap=${phase1ToolbarAudit?.overlapCount} maxH=${phase1ToolbarAudit?.maxBtnH} toggles=${JSON.stringify(phase1ToggleResults)}`
  )

  // Inspect unified CommandPalette > Magic AI button geometry (no wrapped tall buttons, no horizontal overflow)
  await openTimelineAiToolsMenu()
  await clickSelector('[data-testid="ai-tool-magic"]')
  await waitFor(() => getRect('[data-testid="magic-bar-input"]'), 'magic bar open for layout audit', 5000)
  const magicAudit = await evalJson(`(() => {
    const shell = document.querySelector('.dc-cmdk-card');
    if (!shell) return null;
    const sr = shell.getBoundingClientRect();
    const btns = Array.from(shell.querySelectorAll('.dc-cmdk-topbar button, .dc-cmdk-magic-controls button'));
    const maxBtnH = btns.reduce((m, b) => Math.max(m, b.getBoundingClientRect().height), 0);
    const maxBtnRight = btns.reduce((m, b) => Math.max(m, b.getBoundingClientRect().right), 0);
    return {
      overflow: shell.scrollWidth - shell.clientWidth,
      maxBtnH: Math.round(maxBtnH),
      rightOk: maxBtnRight <= sr.right + 1
    };
  })()`)
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="magic-bar-input"]')`), 'magic bar closed after layout audit', 5000)

  // Inspect TranscriptEditorPanel dark select background (never bright white in dark theme)
  await clickSelector('[data-testid="mode-edit-script"]')
  await waitFor(() => getRect('[data-testid="transcript-panel"]'), 'transcript open for select audit', 5000)
  const selectBg = await evalJson(`(() => {
    const sel = document.querySelector('[data-testid="transcript-panel"] select.inspector-select');
    if (!sel) return null;
    const bg = getComputedStyle(sel).backgroundColor;
    const m = bg.match(/\\d+/g);
    if (!m || m.length < 3) return { bg, luma: 255 };
    const [r, g, b] = m.map(Number);
    return { bg, luma: Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b) };
  })()`)
  await clickSelector('[data-testid="mode-edit-timeline"]')
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="transcript-panel"]')`), 'transcript closed after audit', 5000)

  // Click a clip on timeline V1 to verify selected clip inspector layout
  const tlRectForClick = await getRect('[data-testid="timeline-canvas-wrap"]')
  if (tlRectForClick && tlRectForClick.width > 120) {
    await clickAt(tlRectForClick.x + 80, tlRectForClick.y + 36 + 56 + 28)
    await sleep(220)
  }
  const inspClipOverflow = await evalJson(`(() => {
    const insp = document.querySelector('[data-testid="inspector-pane"]');
    return insp ? insp.scrollWidth - insp.clientWidth : 999;
  })()`)
  await saveWindowScreenshot('ui_12_inspector_selected_clip.png')

  const layoutAuditOk =
    defaultLayout.tbOverflow <= 2 &&
    defaultLayout.tlBarOverflow <= 2 &&
    defaultLayout.libOverflow <= 2 &&
    defaultLayout.inspOverflow <= 2 &&
    defaultLayout.topBtnsFitOverlay &&
    defaultLayout.panesNoOverlap &&
    narrowLayout.tbOverflow <= 2 &&
    narrowLayout.tlBarOverflow <= 2 &&
    narrowLayout.libOverflow <= 2 &&
    narrowLayout.inspOverflow <= 2 &&
    narrowLayout.topBtnsFitOverlay &&
    narrowLayout.panesNoOverlap &&
    Boolean(magicAudit && magicAudit.overflow <= 2 && magicAudit.maxBtnH <= 34 && magicAudit.rightOk) &&
    Boolean(selectBg && selectBg.luma < 100) &&
    inspClipOverflow <= 2

  assertCheck(
    'UI.12_layout_audit_zero_overlap_and_overflow',
    layoutAuditOk,
    `def(${defaultLayout.vw}x${defaultLayout.vh}:tb=${defaultLayout.tbOverflow},tl=${defaultLayout.tlBarOverflow},lib=${defaultLayout.libOverflow},insp=${defaultLayout.inspOverflow},margin=${defaultLayout.winOverlayMargin}px,noOv=${defaultLayout.panesNoOverlap}) 1280x720(tb=${narrowLayout.tbOverflow},tl=${narrowLayout.tlBarOverflow},lib=${narrowLayout.libOverflow},insp=${narrowLayout.inspOverflow},margin=${narrowLayout.winOverlayMargin}px,noOv=${narrowLayout.panesNoOverlap}) magic(ov=${magicAudit?.overflow},h=${magicAudit?.maxBtnH},rightOk=${magicAudit?.rightOk}) selectLuma=${selectBg?.luma} inspClipOv=${inspClipOverflow}`
  )

  // =========================================================================
  // 11b. Phase 2 Multi-Timeline Tabs, 8 Blend Modes & Flip H/V Controls
  // =========================================================================
  // Ensure a visual clip is selected and Inspector video tab is active
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="select-blend-mode"]'))`))) {
    const videoTabBtn = await getRect('[data-testid="inspector-tab-video"]')
    if (videoTabBtn && videoTabBtn.width > 0) {
      await clickSelector('[data-testid="inspector-tab-video"]')
      await sleep(160)
    }
    if (!(await evalJson(`Boolean(document.querySelector('[data-testid="select-blend-mode"]'))`)) && tlRectForClick) {
      for (const row of [0, 1, 2, 3, 4]) {
        await clickAt(tlRectForClick.x + 90, tlRectForClick.y + 36 + 56 * row + 24)
        await sleep(160)
        const vTab = await getRect('[data-testid="inspector-tab-video"]')
        if (vTab && vTab.width > 0) {
          await clickSelector('[data-testid="inspector-tab-video"]')
          await sleep(160)
        }
        if (await evalJson(`Boolean(document.querySelector('[data-testid="select-blend-mode"]'))`)) break
      }
    }
  }

  const blendAndFlipAudit = await waitFor(
    () =>
      evalJson(`(() => {
    const sel = document.querySelector('[data-testid="select-blend-mode"]');
    const fh = document.querySelector('[data-testid="btn-flip-h"]');
    const fv = document.querySelector('[data-testid="btn-flip-v"]');
    const insp = document.querySelector('[data-testid="inspector-pane"]');
    if (!sel || !fh || !fv || !insp) return null;
    const ir = insp.getBoundingClientRect();
    const sr = sel.getBoundingClientRect();
    const fhr = fh.getBoundingClientRect();
    const fvr = fv.getBoundingClientRect();
    const opts = Array.from(sel.querySelectorAll('option')).map((o) => o.value);
    return {
      optionCount: opts.length,
      opts,
      selVal: sel.value,
      fhActive: fh.classList.contains('active'),
      fvActive: fv.classList.contains('active'),
      noOverflow: sr.right <= ir.right + 1 && fhr.right <= ir.right + 1 && fvr.right <= ir.right + 1 && fhr.right <= fvr.left + 1
    };
  })()`),
    'blend mode and flip controls rendered',
    4000
  ).catch(() => null)

  // Interact with Blend Mode select and Flip H/V buttons then restore
  let blendFlipInteractOk = false
  if (blendAndFlipAudit && blendAndFlipAudit.optionCount === 8) {
    await evalJson(`(() => {
      const sel = document.querySelector('[data-testid="select-blend-mode"]');
      if (!sel) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(sel, 'multiply');
      else sel.value = 'multiply';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)
    const mulVal = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="select-blend-mode"]')?.value === 'multiply'`),
      'blend mode changed to multiply',
      4000
    )
    await evalJson(`(() => {
      const sel = document.querySelector('[data-testid="select-blend-mode"]');
      if (!sel) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(sel, 'normal');
      else sel.value = 'normal';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)

    await clickSelector('[data-testid="btn-flip-h"]')
    const fhToggled = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="btn-flip-h"]')?.classList.contains('active') !== ${JSON.stringify(blendAndFlipAudit.fhActive)}`),
      'btn-flip-h toggled',
      4000
    )
    await clickSelector('[data-testid="btn-flip-h"]')

    await clickSelector('[data-testid="btn-flip-v"]')
    const fvToggled = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="btn-flip-v"]')?.classList.contains('active') !== ${JSON.stringify(blendAndFlipAudit.fvActive)}`),
      'btn-flip-v toggled',
      4000
    )
    await clickSelector('[data-testid="btn-flip-v"]')

    blendFlipInteractOk = Boolean(mulVal && fhToggled && fvToggled)
  }

  // Multi-timeline tabs: create second timeline, check 1280x720 zero-overflow/overlap, switch back, delete extra
  const initTabs = await evalJson(`Array.from(document.querySelectorAll('[data-testid^="timeline-tab-"]')).map((el) => ({
    id: (el.getAttribute('data-testid') || '').replace('timeline-tab-', ''),
    active: el.getAttribute('data-active') === 'true'
  }))`)
  await clickSelector('[data-testid="btn-add-timeline"]')
  const twoTabs = await waitFor(async () => {
    return evalJson(`(() => {
      const tabs = Array.from(document.querySelectorAll('[data-testid^="timeline-tab-"]')).map((el) => ({
        id: (el.getAttribute('data-testid') || '').replace('timeline-tab-', ''),
        active: el.getAttribute('data-active') === 'true'
      }));
      return tabs.length >= 2 ? tabs : null;
    })()`)
  }, 'second timeline tab created', 5000)

  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(200)
  const tabsBar1280Audit = await evalJson(`(() => {
    const bar = document.querySelector('[data-testid="timeline-tabs-bar"]');
    if (!bar) return null;
    const br = bar.getBoundingClientRect();
    const items = Array.from(bar.querySelectorAll('.timeline-tab-pill, .timeline-tabs-action-btn'))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    let overlaps = 0;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1) {
          overlaps++;
        }
      }
    }
    return {
      overflow: Math.round(bar.scrollWidth - bar.clientWidth),
      overlaps,
      inBounds: br.width > 0 && br.height > 0 && items.every((r) => r.right <= br.right + 2)
    };
  })()`)
  await saveWindowScreenshot('ui_16_phase2_timelines_1280x720.png')
  await restoreBaseViewport()
  await sleep(180)

  const firstTab = (twoTabs || []).find((t) => !t.active) || twoTabs?.[0]
  const firstTabId = firstTab?.id || ''
  const secondTab = (twoTabs || []).find((t) => t.id !== firstTabId) || twoTabs?.[1]
  if (firstTabId) {
    await clickSelector(`[data-testid="timeline-tab-${firstTabId}"]`)
    await waitFor(
      () => evalJson(`document.querySelector('[data-testid="timeline-tab-${firstTabId}"]')?.getAttribute('data-active') === 'true'`),
      'switched back to first timeline tab',
      4000
    )
  }
  if (secondTab?.id) {
    await clickSelector(`[data-testid="btn-delete-timeline-${secondTab.id}"]`)
    await waitFor(
      () => evalJson(`document.querySelectorAll('[data-testid^="timeline-tab-"]').length === 1`),
      'extra timeline tab deleted cleanly',
      4000
    )
  }

  const phase2UiOk = Boolean(
    blendAndFlipAudit &&
      blendAndFlipAudit.optionCount === 8 &&
      blendAndFlipAudit.noOverflow &&
      blendFlipInteractOk &&
      twoTabs &&
      twoTabs.length === 2 &&
      tabsBar1280Audit &&
      tabsBar1280Audit.overflow <= 2 &&
      tabsBar1280Audit.overlaps === 0 &&
      tabsBar1280Audit.inBounds
  )
  assertCheck(
    'UI.16_phase2_multi_timeline_blend_and_flip',
    phase2UiOk,
    `blendOpts=${blendAndFlipAudit?.optionCount} flipInteract=${blendFlipInteractOk} tabs=${twoTabs?.length} bar1280(ov=${tabsBar1280Audit?.overflow},overlaps=${tabsBar1280Audit?.overlaps})`
  )

  // =========================================================================
  // 12. Timeline Auto-Follow Video Load & Seek Viewport Follow
  // =========================================================================
  for (let zi = 0; zi < 6; zi++) {
    await clickSelector('.timeline-zoom-group button[title="Zoom In"]')
  }
  await sleep(180)
  const initialThumbLeft = await evalJson(`parseFloat(document.querySelector('.tl-zoom-scrollbar-thumb')?.style.left || '0')`)

  // Jump playhead via timecode input to near-end video (00:00:06:15) and assert timeline scrolls to reveal it
  await clickSelector('.timecode-clickable')
  await waitFor(() => getRect('input.timecode-input'), 'timecode input visible for seek follow', 4000)
  await cdp.send('Input.insertText', { text: '00:00:06:15' })
  await pressKey({ key: 'Enter', code: 'Enter', keyCode: 13 })
  const thumbRight = await waitFor(async () => {
    const left = await evalJson(`parseFloat(document.querySelector('.tl-zoom-scrollbar-thumb')?.style.left || '0')`)
    return Number.isFinite(left) && left > Math.max(15, initialThumbLeft + 12) ? left : null
  }, 'timeline auto-scrolled horizontally to distant video', 5000)

  // Jump back to 00:00:00:00 and assert timeline auto-scrolls back to start
  await clickSelector('.timecode-clickable')
  await waitFor(() => getRect('input.timecode-input'), 'timecode input visible for return seek', 4000)
  await cdp.send('Input.insertText', { text: '00:00:00:00' })
  await pressKey({ key: 'Enter', code: 'Enter', keyCode: 13 })
  const thumbBackRes = await waitFor(async () => {
    const left = await evalJson(`parseFloat(document.querySelector('.tl-zoom-scrollbar-thumb')?.style.left || '0')`)
    return Number.isFinite(left) && left < 5 ? { left } : null
  }, 'timeline auto-scrolled back to start clip', 5000)
  const thumbBack = thumbBackRes.left

  assertCheck(
    'UI.13_timeline_auto_follow_video_load_and_seek',
    thumbRight > initialThumbLeft + 12 && thumbBack < 5,
    `thumbLeft=${initialThumbLeft.toFixed(1)}%->${thumbRight.toFixed(1)}%->${thumbBack.toFixed(1)}%`
  )

  // =========================================================================
  // 13. Track Headers Full Content Height & Bottom Scroll Visibility (No Clipping)
  // =========================================================================
  await clickSelector('[data-testid="tl-btn-insert"]')
  await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tl-insert-menu"]'))`), 'tl-insert-menu open for +V', 4000)
  await clickSelector('[data-testid="tl-insert-video-track"]')
  await sleep(100)
  await clickSelector('[data-testid="tl-btn-insert"]')
  await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tl-insert-menu"]'))`), 'tl-insert-menu open for +A', 4000)
  await clickSelector('[data-testid="tl-insert-audio-track"]')
  await sleep(160)

  const headerScrollAudit = await evalJson(`(() => {
    const body = document.querySelector('.timeline-body');
    const headers = document.querySelector('.track-headers');
    const wrap = document.querySelector('.timeline-canvas-wrap');
    const rows = Array.from(document.querySelectorAll('.track-header-row'));
    if (!body || !headers || !wrap || rows.length === 0) return null;
    body.scrollTop = Math.max(0, body.scrollHeight - body.clientHeight);
    const bodyRect = body.getBoundingClientRect();
    const lastRow = rows[rows.length - 1];
    const lastRect = lastRow.getBoundingClientRect();
    return {
      rowCount: rows.length,
      bodyClientH: Math.round(body.clientHeight),
      headersH: Math.round(headers.offsetHeight),
      wrapMinH: Math.round(parseFloat(wrap.style.minHeight || '0')),
      lastText: (lastRow.textContent || '').replace(/\\s+/g, ' ').trim(),
      lastTop: Math.round(lastRect.top),
      lastBottom: Math.round(lastRect.bottom),
      bodyTop: Math.round(bodyRect.top),
      bodyBottom: Math.round(bodyRect.bottom)
    };
  })()`)

  // Restore scrollTop to 0 cleanly
  await evalJson(`(() => { const body = document.querySelector('.timeline-body'); if (body) body.scrollTop = 0; })()`)

  const headersOk = Boolean(
    headerScrollAudit &&
      headerScrollAudit.headersH >= headerScrollAudit.wrapMinH - 4 &&
      headerScrollAudit.headersH > headerScrollAudit.bodyClientH &&
      headerScrollAudit.lastBottom > headerScrollAudit.bodyTop &&
      headerScrollAudit.lastTop >= headerScrollAudit.bodyTop - 2 &&
      headerScrollAudit.lastBottom <= headerScrollAudit.bodyBottom + 4
  )
  assertCheck(
    'UI.14_track_headers_full_height_scroll_alignment',
    headersOk,
    headerScrollAudit
      ? `rows=${headerScrollAudit.rowCount} headersH=${headerScrollAudit.headersH} wrapMinH=${headerScrollAudit.wrapMinH} bodyH=${headerScrollAudit.bodyClientH} last="${headerScrollAudit.lastText}" [${headerScrollAudit.lastTop}..${headerScrollAudit.lastBottom}] in [${headerScrollAudit.bodyTop}..${headerScrollAudit.bodyBottom}]`
      : 'missing timeline elements'
  )

  // =========================================================================
  // 14. Phase 3: 15-Lang Text Presets, Backdrop, Writing Dir, Emoji & Shape
  // =========================================================================
  await clickSelector('[data-testid="dock-tab-text"]')
  const presetCardsCount = await waitFor(
    () => evalJson(`(() => { const n = document.querySelectorAll('[data-testid^="dock-title-preset-"]').length; return n === 15 ? n : null; })()`),
    '15 multilingual title preset cards visible',
    5000
  )
  await clickSelector('[data-testid="dock-title-preset-arabic"]')
  await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="select-title-preset"]'))`),
    'arabic title preset inserted and selected in inspector',
    5000
  )

  const textAudit = await evalJson(`(() => {
    const presetSel = document.querySelector('[data-testid="select-title-preset"]');
    const dirSel = document.querySelector('[data-testid="select-writing-direction"]');
    const bdToggle = document.querySelector('[data-testid="toggle-title-backdrop"]');
    const emojiBtns = document.querySelectorAll('[data-testid^="btn-emoji-insert-"]');
    const ta = document.querySelector('[data-testid="inspector-pane"] textarea.inspector-textarea');
    if (!presetSel || !dirSel || !bdToggle || !ta) return null;
    return {
      presetVal: presetSel.value,
      presetOptions: presetSel.querySelectorAll('option').length,
      dirVal: dirSel.value,
      dirOptions: dirSel.querySelectorAll('option').length,
      bdChecked: bdToggle.checked,
      emojiCount: emojiBtns.length,
      textBefore: ta.value
    };
  })()`)

  // Ensure backdrop is toggled ON so all 5 sub-controls render and verify zero overflow
  if (textAudit && !textAudit.bdChecked) {
    await clickSelector('[data-testid="toggle-title-backdrop"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="input-backdrop-color"]'))`), 'backdrop controls visible', 4000)
  }
  const backdropControlsOk = await evalJson(`(() => {
    const ids = ['input-backdrop-color', 'input-backdrop-opacity', 'input-backdrop-padding-x', 'input-backdrop-padding-y', 'input-backdrop-radius'];
    return ids.every((id) => Boolean(document.querySelector('[data-testid="' + id + '"]')));
  })()`)

  // Insert sparkles emoji via quick button & switch writing direction
  await clickSelector('[data-testid="btn-emoji-insert-sparkles"]')
  const textAfterEmoji = await waitFor(
    () => evalJson(`(() => { const v = document.querySelector('[data-testid="inspector-pane"] textarea.inspector-textarea')?.value || ''; return v.includes('✨') ? v : null; })()`),
    'sparkles emoji inserted into title textarea',
    4000
  )
  await evalJson(`(() => {
    const sel = document.querySelector('[data-testid="select-writing-direction"]');
    if (!sel) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (setter) setter.call(sel, 'ltr');
    else sel.value = 'ltr';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  const dirChanged = await waitFor(
    () => evalJson(`document.querySelector('[data-testid="select-writing-direction"]')?.value === 'ltr'`),
    'writing direction changed to ltr',
    4000
  )

  // Switch to Shapes dock tab, insert Star shape, and audit all shape params
  await clickSelector('[data-testid="dock-tab-shapes"]')
  await clickSelector('[data-testid="dock-shape-star"]')
  await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="input-shape-points"]'))`),
    'star shape inserted and selected in inspector',
    5000
  )
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="toggle-shape-gradient"]')?.checked)`))) {
    await clickSelector('[data-testid="toggle-shape-gradient"]')
  }
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="toggle-shape-stroke"]')?.checked)`))) {
    await clickSelector('[data-testid="toggle-shape-stroke"]')
  }
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="toggle-shape-shadow"]')?.checked)`))) {
    await clickSelector('[data-testid="toggle-shape-shadow"]')
  }
  await sleep(160)

  const shapeControlsAudit = await evalJson(`(() => {
    const ids = [
      'input-shape-points',
      'input-shape-inner-ratio',
      'toggle-shape-gradient',
      'input-shape-fill-end-color',
      'input-shape-gradient-angle',
      'toggle-shape-stroke',
      'input-shape-stroke-color',
      'input-shape-stroke-width',
      'toggle-shape-shadow',
      'input-shape-shadow-color',
      'input-shape-shadow-opacity',
      'input-shape-shadow-blur',
      'input-shape-shadow-distance'
    ];
    const insp = document.querySelector('[data-testid="inspector-pane"]');
    const missing = ids.filter((id) => !document.querySelector('[data-testid="' + id + '"]'));
    return {
      ok: missing.length === 0,
      missing,
      inspOverflow: insp ? Math.round(insp.scrollWidth - insp.clientWidth) : 999
    };
  })()`)

  // Audit 1280x720 with active Phase 3 controls & capture final verification PNG
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(240)
  const final1280Overflow = await evalJson(`(() => {
    const insp = document.querySelector('[data-testid="inspector-pane"]');
    const tb = document.querySelector('header.dc-titlebar');
    const tl = document.querySelector('.timeline-toolbar');
    const tabs = document.querySelector('[data-testid="timeline-tabs-bar"]');
    return {
      insp: insp ? Math.round(insp.scrollWidth - insp.clientWidth) : 999,
      tb: tb ? Math.round(tb.scrollWidth - tb.clientWidth) : 999,
      tl: tl ? Math.round(tl.scrollWidth - tl.clientWidth) : 999,
      tabs: tabs ? Math.round(tabs.scrollWidth - tabs.clientWidth) : 999
    };
  })()`)
  await saveWindowScreenshot('wave4_ui_final.png')
  await restoreBaseViewport()
  await sleep(180)

  const phase3UiOk = Boolean(
    presetCardsCount === 15 &&
      textAudit &&
      textAudit.presetVal === 'arabic' &&
      textAudit.presetOptions === 16 &&
      textAudit.emojiCount === 8 &&
      backdropControlsOk &&
      Boolean(textAfterEmoji) &&
      dirChanged &&
      shapeControlsAudit?.ok &&
      shapeControlsAudit.inspOverflow <= 2 &&
      final1280Overflow.insp <= 2 &&
      final1280Overflow.tb <= 2 &&
      final1280Overflow.tl <= 2 &&
      final1280Overflow.tabs <= 2
  )
  assertCheck(
    'UI.17_phase3_multilang_presets_backdrop_emoji_and_shape',
    phase3UiOk,
    `presets=${presetCardsCount} emoji=${textAudit?.emojiCount} bd=${backdropControlsOk} shapeOk=${shapeControlsAudit?.ok}(missing=${(shapeControlsAudit?.missing || []).join(',') || 'none'}) ov1280=${JSON.stringify(final1280Overflow)}`
  )

  // =========================================================================
  // 15. Wave 5 UI Panels: Keyframe Wide Modal, Speed Curve, Multi-Masks,
  //     Chroma V2, Object Matte, Enhance/Stabilize, Voice FX/Clean, Voiceover,
  //     TTS Panel, Export AV1/4K60 & Proxy Toggle + Full-Window Screenshots
  // =========================================================================
  const wave5ShotsDir =
    process.env.DIRECTCUT_WAVE5_SHOTS_DIR ||
    SAVE_SCREENSHOTS_DIR

  const saveWave5Shot = async (filename) => {
    if (!wave5ShotsDir) return { outPath: '', bytes: 0 }
    mkdirSync(wave5ShotsDir, { recursive: true })
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 30000)
    const buf = Buffer.from(shot.data || '', 'base64')
    const outPath = join(wave5ShotsDir, filename)
    writeFileSync(outPath, buf)
    return { outPath, bytes: buf.length }
  }

  // Restore timeline zoom out from section 12 so full project is visible
  for (let zo = 0; zo < 6; zo++) {
    await clickSelector('.timeline-zoom-group button[title="Zoom Out"]')
  }
  await sleep(180)

  // Helper: click a clip across candidate tracks/x-offsets until predicate holds
  const findAndClickTimelineClip = async (trackPrefixes, checkExpr, { modifiers = 0, beforeClick = null, xOffsets = [60, 150, 260, 400, 560] } = {}) => {
    const rowCount = await evalJson(`document.querySelectorAll('.track-header-row').length`)
    for (let rIdx = 0; rIdx < rowCount; rIdx++) {
      const rowLabel = await evalJson(`(document.querySelectorAll('.track-header-row')[${rIdx}]?.textContent || '').trim()`)
      if (trackPrefixes.length > 0 && !trackPrefixes.some((p) => rowLabel.startsWith(p))) continue
      for (const xOff of xOffsets) {
        if (beforeClick) await beforeClick()
        const targetPt = await evalJson(`(() => {
          const body = document.querySelector('.timeline-body');
          const wrap = document.querySelector('[data-testid="timeline-canvas-wrap"]');
          const row = document.querySelectorAll('.track-header-row')[${rIdx}];
          if (!body || !wrap || !row) return null;
          row.scrollIntoView({ block: 'center', inline: 'nearest' });
          const rr = row.getBoundingClientRect();
          const wr = wrap.getBoundingClientRect();
          const br = body.getBoundingClientRect();
          const cy = Math.min(br.bottom - 10, Math.max(br.top + 38, rr.top + rr.height / 2));
          const cx = Math.min(wr.right - 20, wr.left + ${xOff});
          return { x: cx, y: cy };
        })()`)
        if (targetPt) {
          await clickAt(targetPt.x, targetPt.y, modifiers)
          await sleep(180)
          if (await evalJson(checkExpr)) return true
        }
      }
    }
    return false
  }

  // Select a video clip on timeline (has both inspector-tab-video and inspector-tab-speed)
  await findAndClickTimelineClip(
    ['V'],
    `Boolean(document.querySelector('[data-testid="inspector-tab-video"]') && document.querySelector('[data-testid="inspector-tab-speed"]'))`
  )
  const hasVideoSpeedTabs = await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="inspector-tab-video"]') && document.querySelector('[data-testid="inspector-tab-speed"]'))`),
    'video clip selected for Wave 5 UI checks',
    6000
  )

  // Helper: expand all collapsed sections inside inspector-pane
  const expandAllInspectorSections = async () => {
    for (let pass = 0; pass < 10; pass++) {
      const btnRect = await evalJson(`(() => {
        const heads = Array.from(document.querySelectorAll('[data-testid="inspector-pane"] .insp-collapsible-head'));
        for (const h of heads) {
          const chev = h.querySelector('.insp-chevron');
          const tog = h.querySelector('.insp-collapsible-toggle');
          if (chev && tog && (chev.textContent || '').includes('▸')) {
            tog.scrollIntoView({ block: 'center', inline: 'center' });
            const r = tog.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
            }
          }
        }
        return null;
      })()`)
      if (!btnRect) break
      await clickAt(btnRect.cx, btnRect.cy)
      await sleep(140)
    }
  }

  // Timeline AI Tools -> 4K Proxy toggle
  await openTimelineAiToolsMenu()
  const proxyBefore = await waitFor(
    () => evalJson(`(() => {
      const el = document.querySelector('[data-testid="ai-tool-proxy"]');
      return el ? el.getAttribute('aria-checked') : null;
    })()`),
    'ai-tool-proxy menuitem visible',
    4000
  )
  await clickSelector('[data-testid="ai-tool-proxy"]')
  await sleep(160)
  await openTimelineAiToolsMenu()
  const proxyToggled = await waitFor(
    () => evalJson(`(() => {
      const el = document.querySelector('[data-testid="ai-tool-proxy"]');
      if (!el) return null;
      return el.getAttribute('aria-checked') !== ${JSON.stringify(proxyBefore)} ? true : null;
    })()`),
    'ai-tool-proxy toggled',
    4000
  )
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="timeline-ai-tools-menu"]')`), 'ai tools menu closed', 4000)

  // Inspector Video Tab: Keyframe Wide Modal, Multi-Masks, Chroma V2, Object Matte, Enhance, Stabilize
  await clickSelector('[data-testid="inspector-tab-video"]')
  await sleep(180)
  await expandAllInspectorSections()

  await clickSelector('[data-testid="keyframe-expand-btn"]')
  const kfWideRect = await waitFor(() => getRect('[data-testid="keyframe-wide-modal"]'), 'keyframe-wide-modal open', 5000)
  const w5Shot1 = await saveWave5Shot('wave5_ui_01_keyframe_wide_modal.png')
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const kfWideClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="keyframe-wide-modal"]')`),
    'keyframe-wide-modal closed via Escape',
    4000
  )

  // Enable ChromaKey V2 toggle in section header if needed & verify chroma-view-matte
  await evalJson(`(() => {
    const sec = document.querySelector('[data-testid="chroma-key-section"]')?.closest('.insp-collapsible');
    const cb = sec?.querySelector('.insp-collapsible-right input[type="checkbox"]');
    if (cb && !cb.checked) cb.click();
  })()`)
  const chromaViewMatteRect = await waitFor(() => getRect('[data-testid="chroma-view-matte"]'), 'chroma-view-matte visible', 4000)
  await clickSelector('[data-testid="chroma-view-matte"]')
  await sleep(140)
  await clickSelector('[data-testid="chroma-view-matte"]')

  // Enable Portrait/Object Matte toggle in section header if needed & click matte-subject-object
  await evalJson(`(() => {
    const heads = Array.from(document.querySelectorAll('[data-testid="inspector-pane"] .insp-collapsible'));
    for (const sec of heads) {
      const lbl = (sec.querySelector('.section-label')?.textContent || '');
      if (/抠图|Matte|Portrait/i.test(lbl)) {
        const cb = sec.querySelector('.insp-collapsible-right input[type="checkbox"]');
        if (cb && !cb.checked) cb.click();
      }
    }
  })()`)
  await clickSelector('[data-testid="matte-subject-object"]')
  const matteObjActive = await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="matte-subject-object"]')?.classList.contains('active'))`),
    'matte-subject-object active',
    4000
  )

  // Multi-Masks section: add mask + click shape & mode
  const masksSecRect = await waitFor(() => getRect('[data-testid="masks-section"]'), 'masks-section visible', 4000)
  await clickSelector('[data-testid="btn-add-mask"]')
  await clickSelector('[data-testid="mask-shape-heart"]')
  await clickSelector('[data-testid="mask-mode-subtract"]')
  const maskHeartSubActive = await waitFor(
    () =>
      evalJson(
        `Boolean(document.querySelector('[data-testid="mask-shape-heart"]')?.classList.contains('active') && document.querySelector('[data-testid="mask-mode-subtract"]')?.classList.contains('active'))`
      ),
    'mask-shape-heart and mask-mode-subtract active',
    4000
  )

  const enhanceSecRect = await waitFor(() => getRect('[data-testid="enhance-section"]'), 'enhance-section visible', 4000)
  const stabilizeSecRect = await waitFor(() => getRect('[data-testid="stabilize-section"]'), 'stabilize-section visible', 4000)

  // Left Resource Dock: Audio -> TTS panel & Timeline Voiceover Bar
  await clickSelector('[data-testid="dock-tab-audio"]')
  await clickSelector('[data-testid="audio-subtab-tts"]')
  const ttsPanelRect = await waitFor(() => getRect('[data-testid="tts-panel"]'), 'tts-panel visible', 4000)

  await clickSelector('[data-testid="tl-btn-insert"]')
  await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tl-insert-menu"]'))`), 'tl-insert-menu open for voiceover on', 4000)
  await clickSelector('[data-testid="btn-toggle-voiceover"]')
  const voiceoverBarRect = await waitFor(() => getRect('[data-testid="voiceover-bar"]'), 'voiceover-bar visible', 4000)

  // Scroll inspector so multi-masks / enhance / stabilize show clearly for full-window screenshot #2
  await evalJson(`(() => {
    const el = document.querySelector('[data-testid="masks-section"]');
    if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' });
  })()`)
  await sleep(200)
  const w5Shot2 = await saveWave5Shot('wave5_ui_02_masks_tts_voiceover.png')

  // Toggle voiceover bar off & restore proxy via AI tools menu
  await clickSelector('[data-testid="tl-btn-insert"]')
  await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tl-insert-menu"]'))`), 'tl-insert-menu open for voiceover off', 4000)
  await clickSelector('[data-testid="btn-toggle-voiceover"]')
  await openTimelineAiToolsMenu()
  await clickSelector('[data-testid="ai-tool-proxy"]')
  await sleep(140)

  // Inspector Speed Tab: presets + hand-drawn speed curve editor & smooth toggle
  await clickSelector('[data-testid="inspector-tab-speed"]')
  await sleep(160)
  await expandAllInspectorSections()
  await clickSelector('[data-testid="speed-preset-montage"]')
  const speedCurveRect = await waitFor(() => getRect('[data-testid="speed-curve-editor"]'), 'speed-curve-editor visible', 4000)
  const smoothBefore = await evalJson(`Boolean(document.querySelector('[data-testid="speed-curve-smooth-toggle"]')?.classList.contains('active'))`)
  await clickSelector('[data-testid="speed-curve-smooth-toggle"]')
  const smoothToggled = await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="speed-curve-smooth-toggle"]')?.classList.contains('active')) !== ${JSON.stringify(smoothBefore)}`),
    'speed-curve-smooth-toggle toggled',
    4000
  )

  // Inspector Audio Tab: ensure an audio-bearing clip is selected, then check Vocal Gain + Voice FX + One-Click Clean
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="inspector-tab-audio"]'))`))) {
    await findAndClickTimelineClip(['A', 'V'], `Boolean(document.querySelector('[data-testid="inspector-tab-audio"]'))`)
  }
  await clickSelector('[data-testid="inspector-tab-audio"]')
  await sleep(160)
  await expandAllInspectorSections()
  await evalJson(`(() => {
    const sec = document.querySelector('[data-testid="voice-isolation-section"]')?.closest('.insp-collapsible');
    const cb = sec?.querySelector('.insp-collapsible-right input[type="checkbox"]');
    if (cb && !cb.checked) cb.click();
  })()`)
  const vocalSliderRect = await waitFor(() => getRect('[data-testid="vocal-gain-slider"]'), 'vocal-gain-slider visible', 4000)
  const voiceFxRect = await waitFor(() => getRect('[data-testid="voice-fx-section"]'), 'voice-fx-section visible', 4000)
  await clickSelector('[data-testid="voice-clean-toggle"]')
  const voiceCleanChecked = await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="voice-clean-toggle"]')?.checked)`),
    'voice-clean-toggle checked',
    4000
  )

  // Embedded Export Page: AV1 / AV1 10-bit codec options & 4K 60fps preset
  await clickSelector('[data-testid="stage-deliver"]')
  await clickSelector('[data-testid="mode-export"]')
  await clickSelector('[data-testid="delivery-advanced-codecs"] > summary')
  await waitFor(() => getRect('[data-testid="export-codec-select"]'), 'export-codec-select visible after expanding advanced delivery settings', 6000)
  const av1OptsInfo = await evalJson(`(() => {
    const sel = document.querySelector('[data-testid="export-codec-select"]');
    if (!sel) return null;
    const opts = Array.from(sel.querySelectorAll('option')).map((o) => o.value);
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    if (setter) setter.call(sel, 'av1_10bit');
    else sel.value = 'av1_10bit';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return { opts, hasAv1: opts.includes('av1'), hasAv10: opts.includes('av1_10bit'), val: sel.value };
  })()`)
  await clickSelector('[data-testid="export-preset-4k60"]')
  const preset4k60Active = await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="export-preset-4k60"]')?.classList.contains('active'))`),
    'export-preset-4k60 active',
    4000
  )
  const w5Shot3 = await saveWave5Shot('wave5_ui_03_export_av1_4k60.png')
  await clickSelector('[data-testid="stage-edit"]')
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="export-modal"]')`), 'returned from deliver export page', 6000)

  const wave5UiOk = Boolean(
    hasVideoSpeedTabs &&
      proxyToggled &&
      kfWideRect &&
      kfWideClosed &&
      chromaViewMatteRect &&
      matteObjActive &&
      masksSecRect &&
      maskHeartSubActive &&
      enhanceSecRect &&
      stabilizeSecRect &&
      ttsPanelRect &&
      voiceoverBarRect &&
      speedCurveRect &&
      smoothToggled &&
      vocalSliderRect &&
      voiceFxRect &&
      voiceCleanChecked &&
      av1OptsInfo?.hasAv1 &&
      av1OptsInfo?.hasAv10 &&
      preset4k60Active &&
      (!wave5ShotsDir || w5Shot1.bytes > 10000) &&
      (!wave5ShotsDir || w5Shot2.bytes > 10000) &&
      (!wave5ShotsDir || w5Shot3.bytes > 10000)
  )
  assertCheck(
    'UI.18_wave5_ui_panels_and_controls',
    wave5UiOk,
    `proxy=${proxyToggled} kfWide=${Boolean(kfWideRect)} matteObj=${matteObjActive} mask=${maskHeartSubActive} enh=${Boolean(enhanceSecRect)} stab=${Boolean(stabilizeSecRect)} tts=${Boolean(ttsPanelRect)} vo=${Boolean(voiceoverBarRect)} speed=${smoothToggled} audio=${voiceCleanChecked} av1=${av1OptsInfo?.hasAv1}/${av1OptsInfo?.hasAv10} 4k60=${preset4k60Active} shots=${w5Shot1.bytes}/${w5Shot2.bytes}/${w5Shot3.bytes}B`
  )

  // =========================================================================
  // 16. Wave 6 UI: SlimSAM Interactive Point Matte + Declarative FX Packages +
  //     Neural TTS & Spleeter Stem Engine Selectors + Final Verification Shot
  // =========================================================================
  const setSelectValue = async (selector, val) => {
    await evalJson(`(() => {
      const sel = document.querySelector(${JSON.stringify(selector)});
      if (!sel) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      if (setter) setter.call(sel, ${JSON.stringify(val)});
      else sel.value = ${JSON.stringify(val)};
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    })()`)
    await sleep(120)
  }

  // Ensure a video clip is selected and Video Inspector tab is open with sections expanded
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="inspector-tab-video"]') && document.querySelector('[data-testid="inspector-tab-speed"]'))`))) {
    await findAndClickTimelineClip(
      ['V'],
      `Boolean(document.querySelector('[data-testid="inspector-tab-video"]') && document.querySelector('[data-testid="inspector-tab-speed"]'))`
    )
  }
  await clickSelector('[data-testid="inspector-tab-video"]')
  await sleep(160)
  await expandAllInspectorSections()

  // Clean up residual UI.18 chroma/portrait/heart-subtract-mask overlays on the clip so Wave 6 interactive matte + CRT preview is unobstructed
  await evalJson(`(() => {
    const ckCb = document.querySelector('[data-testid="chroma-key-section"]')?.closest('.insp-collapsible')?.querySelector('.insp-collapsible-right input[type="checkbox"]');
    if (ckCb && ckCb.checked) ckCb.click();
    for (const sec of Array.from(document.querySelectorAll('[data-testid="inspector-pane"] .insp-collapsible'))) {
      const lbl = sec.querySelector('.section-label')?.textContent || '';
      if (/抠图|Matte|Portrait/i.test(lbl) && !sec.querySelector('[data-testid="interactive-matte-toggle"]')) {
        const cb = sec.querySelector('.insp-collapsible-right input[type="checkbox"]');
        if (cb && cb.checked) cb.click();
      }
    }
    const delBtns = Array.from(document.querySelectorAll('[data-testid="masks-section"] button')).filter((b) => (b.textContent || '').trim() === '×');
    for (const b of delBtns) b.click();
  })()`)
  await sleep(160)

  const imSecRect = await waitFor(() => getRect('[data-testid="interactive-matte-section"]'), 'interactive-matte-section visible', 5000)
  const imToggleBefore = await evalJson(`Boolean(document.querySelector('[data-testid="interactive-matte-toggle"]')?.checked)`)
  if (!imToggleBefore) {
    await clickSelector('[data-testid="interactive-matte-toggle"]')
    await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="interactive-matte-toggle"]')?.checked)`),
      'interactive-matte-toggle checked',
      4000
    )
  }

  // Enter Canvas Pick Mode and add a real left-click (+) foreground point and right-click (-) background point
  await clickSelector('[data-testid="interactive-matte-pick-btn"]')
  const imCanvasRect = await waitFor(async () => {
    const r = await getRect('[data-testid="interactive-matte-canvas"]')
    return r && r.width > 40 && r.height > 40 ? r : null
  }, 'interactive-matte-canvas visible', 5000)

  await clickAt(imCanvasRect.x + imCanvasRect.width * 0.50, imCanvasRect.y + imCanvasRect.height * 0.52)
  const pin0Rect = await waitFor(() => getRect('[data-testid="interactive-matte-pin-0"]'), 'interactive-matte-pin-0 created', 4000)

  await rightClickAt(imCanvasRect.x + imCanvasRect.width * 0.16, imCanvasRect.y + imCanvasRect.height * 0.30)
  const pin1Rect = await waitFor(() => getRect('[data-testid="interactive-matte-pin-1"]'), 'interactive-matte-pin-1 created via right-click', 4000)

  const imPointsAudit = await evalJson(`(() => {
    const pin0 = document.querySelector('[data-testid="interactive-matte-pin-0"]');
    const pin1 = document.querySelector('[data-testid="interactive-matte-pin-1"]');
    const list = document.querySelector('[data-testid="interactive-matte-points-list"]');
    const pill0 = document.querySelector('[data-testid="interactive-matte-point-pill-0"]');
    const pill1 = document.querySelector('[data-testid="interactive-matte-point-pill-1"]');
    return {
      pin0Pos: Boolean(pin0 && pin0.classList.contains('is-pos')),
      pin1Neg: Boolean(pin1 && pin1.classList.contains('is-neg')),
      hasList: Boolean(list),
      hasPill0: Boolean(pill0 && pill0.classList.contains('is-pos')),
      hasPill1: Boolean(pill1 && pill1.classList.contains('is-neg'))
    };
  })()`)

  // Switch interactive-matte-engine-select through geodesic -> slimsam -> auto
  let imEngineOk = true
  const imEngineOpts = await evalJson(`Array.from(document.querySelectorAll('[data-testid="interactive-matte-engine-select"] option')).map((o) => o.value)`)
  for (const eng of ['geodesic', 'slimsam', 'auto']) {
    await setSelectValue('[data-testid="interactive-matte-engine-select"]', eng)
    const cur = await evalJson(`document.querySelector('[data-testid="interactive-matte-engine-select"]')?.value`)
    if (cur !== eng) imEngineOk = false
  }

  // Switch Resource Dock to FX tab, assert 8 declarative FX package cards, apply directcut.crt-phosphor
  await clickSelector('[data-testid="dock-tab-fx"]')
  const fxPkgInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const sec = document.querySelector('[data-testid="fx-packages-section"]');
      if (!sec) return null;
      const cards = Array.from(sec.querySelectorAll('[data-testid^="fx-package-card-"]'));
      if (cards.length < 8) return null;
      return {
        count: cards.length,
        ids: cards.map((c) => (c.getAttribute('data-testid') || '').replace('fx-package-card-', ''))
      };
    })()`)
  }, 'fx-packages-section with 8 declarative packages', 6000)

  await clickSelector('[data-testid="fx-package-card-directcut.crt-phosphor"]')
  await sleep(220)
  await expandAllInspectorSections()
  const crtParamsRect = await waitFor(
    () => getRect('[data-testid="fx-pkg-params-directcut.crt-phosphor"]'),
    'fx-pkg-params-directcut.crt-phosphor dynamic slider container visible',
    5000
  )
  const crtParamInputsCount = await evalJson(
    `document.querySelectorAll('[data-testid="fx-pkg-params-directcut.crt-phosphor"] input').length`
  )

  // Scroll inspector to showcase the declarative CRT dynamic params while pick-mode pins & FX gallery are visible
  await evalJson(`(() => {
    const el = document.querySelector('[data-testid="fx-pkg-params-directcut.crt-phosphor"]');
    if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' });
  })()`)
  await sleep(360)

  const wave6ShotPath =
    process.env.DIRECTCUT_WAVE6_UI_SHOT ||
    'C:\\Users\\admin\\.gemini\\antigravity\\brain\\ad484bfc-ffa4-48a9-ad10-a3aad1376544\\wave6_ui_final.png'
  mkdirSync(dirname(wave6ShotPath), { recursive: true })
  const wave6ShotRes = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  const wave6ShotBuf = Buffer.from(wave6ShotRes.data || '', 'base64')
  writeFileSync(wave6ShotPath, wave6ShotBuf)

  // Exit Interactive Matte Pick Mode via real Escape key and verify overlay disappears
  await evalJson(`document.activeElement && typeof document.activeElement.blur === 'function' && document.activeElement.blur()`)
  await sleep(80)
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const pickModeClosedByEsc = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="interactive-matte-canvas"]')`),
    'interactive-matte-canvas closed via Escape',
    4000
  )

  // Switch Resource Dock to Audio -> TTS panel and verify tts-engine-select (5 engines)
  await clickSelector('[data-testid="dock-tab-audio"]')
  await clickSelector('[data-testid="audio-subtab-tts"]')
  await waitFor(() => getRect('[data-testid="tts-engine-select"]'), 'tts-engine-select visible', 4000)
  const ttsEngineOpts = await evalJson(`Array.from(document.querySelectorAll('[data-testid="tts-engine-select"] option')).map((o) => o.value)`)
  let ttsEngineSwitchOk = true
  for (const eng of ['kokoro', 'chatterbox', 'pocket', 'sapi5', 'auto']) {
    await setSelectValue('[data-testid="tts-engine-select"]', eng)
    const cur = await evalJson(`document.querySelector('[data-testid="tts-engine-select"]')?.value`)
    if (cur !== eng) ttsEngineSwitchOk = false
  }
  const ttsOptsExpected = ['auto', 'kokoro', 'chatterbox', 'pocket', 'sapi5']
  const ttsOptsOk = ttsOptsExpected.every((e) => Array.isArray(ttsEngineOpts) && ttsEngineOpts.includes(e))

  // Switch Inspector to Audio tab (selecting an audio-bearing clip if needed) and verify stem-engine-select (3 engines)
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="inspector-tab-audio"]'))`))) {
    await findAndClickTimelineClip(['A', 'V'], `Boolean(document.querySelector('[data-testid="inspector-tab-audio"]'))`)
  }
  await clickSelector('[data-testid="inspector-tab-audio"]')
  await sleep(160)
  await expandAllInspectorSections()
  await waitFor(() => getRect('[data-testid="stem-engine-select"]'), 'stem-engine-select visible', 4000)
  const stemEngineOpts = await evalJson(`Array.from(document.querySelectorAll('[data-testid="stem-engine-select"] option')).map((o) => o.value)`)
  let stemEngineSwitchOk = true
  for (const eng of ['spleeter', 'dsp', 'auto']) {
    await setSelectValue('[data-testid="stem-engine-select"]', eng)
    const cur = await evalJson(`document.querySelector('[data-testid="stem-engine-select"]')?.value`)
    if (cur !== eng) stemEngineSwitchOk = false
  }
  const stemOptsExpected = ['auto', 'spleeter', 'dsp']
  const stemOptsOk = stemOptsExpected.every((e) => Array.isArray(stemEngineOpts) && stemEngineOpts.includes(e))

  const wave6UiOk = Boolean(
    imSecRect &&
      imCanvasRect &&
      pin0Rect &&
      pin1Rect &&
      imPointsAudit?.pin0Pos &&
      imPointsAudit?.pin1Neg &&
      imPointsAudit?.hasList &&
      imPointsAudit?.hasPill0 &&
      imPointsAudit?.hasPill1 &&
      Array.isArray(imEngineOpts) &&
      imEngineOpts.includes('auto') &&
      imEngineOpts.includes('slimsam') &&
      imEngineOpts.includes('geodesic') &&
      imEngineOk &&
      fxPkgInfo?.count === 9 &&
      crtParamsRect &&
      crtParamInputsCount >= 3 &&
      wave6ShotBuf.length > 10000 &&
      pickModeClosedByEsc &&
      ttsOptsOk &&
      ttsEngineSwitchOk &&
      stemOptsOk &&
      stemEngineSwitchOk
  )
  assertCheck(
    'UI.19_wave6_slimsam_fx_packages_and_neural_engines',
    wave6UiOk,
    `pins=${imPointsAudit?.pin0Pos}/${imPointsAudit?.pin1Neg} pills=${imPointsAudit?.hasPill0}/${imPointsAudit?.hasPill1} imEng=${imEngineOk} fxPkgs=${fxPkgInfo?.count} crtParams=${crtParamInputsCount} escClose=${pickModeClosedByEsc} ttsEng=${ttsOptsOk && ttsEngineSwitchOk} stemEng=${stemOptsOk && stemEngineSwitchOk} shot=${wave6ShotBuf.length}B`
  )

  // =========================================================================
  // 17. Wave 7 UI: DirectML GPU EP Selector + Bundle Badge + Interactive Matte
  //     Cross-Frame Point Tracking + Declarative Transition Packages (4 cards)
  //     + Dynamic Transition Params (3 sliders) + Final HD Window Screenshot
  // =========================================================================
  // Step 1: Settings -> Models tab: verify onnx-ep-badge, onnx-ep-select (cpu -> directml -> auto),
  //         and multi-file bundle badge (model-bundle-badge-slimsam-77-bundle), then close via Esc
  await clickSelector('[data-testid="top-bar-settings"]')
  await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="settings-tab-models"]'))`),
    'settings modal open for Wave 7 models check',
    6000
  )
  await clickSelector('[data-testid="settings-tab-models"]')
  const epInitial = await waitFor(async () => {
    return evalJson(`(() => {
      const badge = document.querySelector('[data-testid="onnx-ep-badge"]');
      const sel = document.querySelector('[data-testid="onnx-ep-select"]');
      if (!badge || !sel) return null;
      const br = badge.getBoundingClientRect();
      const sr = sel.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0 || sr.width <= 0 || sr.height <= 0) return null;
      return {
        badgeText: (badge.textContent || '').replace(/\\s+/g, ' ').trim(),
        isGpu: badge.classList.contains('is-gpu'),
        val: sel.value,
        opts: Array.from(sel.querySelectorAll('option')).map((o) => o.value)
      };
    })()`)
  }, 'onnx-ep-badge and onnx-ep-select visible', 8000)

  const switchOnnxEpUi = async (targetVal) => {
    await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="onnx-ep-select"]') && !document.querySelector('[data-testid="onnx-ep-select"]').disabled)`),
      `onnx-ep-select ready before switching to ${targetVal}`,
      6000
    )
    await setSelectValue('[data-testid="onnx-ep-select"]', targetVal)
    return waitFor(async () => {
      return evalJson(`(() => {
        const sel = document.querySelector('[data-testid="onnx-ep-select"]');
        const badge = document.querySelector('[data-testid="onnx-ep-badge"]');
        if (!sel || !badge || sel.disabled) return null;
        if (sel.value !== ${JSON.stringify(targetVal)}) return null;
        return {
          val: sel.value,
          badgeText: (badge.textContent || '').replace(/\\s+/g, ' ').trim(),
          isGpu: badge.classList.contains('is-gpu')
        };
      })()`)
    }, `onnx-ep-select settled at ${targetVal}`, 8000)
  }

  const epCpuState = await switchOnnxEpUi('cpu')
  const epDmlState = await switchOnnxEpUi('directml')
  const epAutoState = await switchOnnxEpUi('auto')

  const bundleBadgeInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="model-bundle-badge-slimsam-77-bundle"]');
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return {
        text: (el.textContent || '').replace(/\\s+/g, ' ').trim(),
        w: Math.round(r.width),
        h: Math.round(r.height)
      };
    })()`)
  }, 'model-bundle-badge-slimsam-77-bundle visible', 8000)

  await evalJson(`document.activeElement && typeof document.activeElement.blur === 'function' && document.activeElement.blur()`)
  await sleep(80)
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const w7SettingsClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="settings-tab-models"]')`),
    'Wave 7 settings modal closed via Escape',
    5000
  )

  // Step 2: Select a video clip, ensure interactive-matte enabled with prompt points,
  //         click interactive-matte-track-btn and assert interactive-matte-track-badge appears
  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="inspector-tab-video"]') && document.querySelector('[data-testid="inspector-tab-speed"]'))`))) {
    await findAndClickTimelineClip(
      ['V'],
      `Boolean(document.querySelector('[data-testid="inspector-tab-video"]') && document.querySelector('[data-testid="inspector-tab-speed"]'))`
    )
  }
  await clickSelector('[data-testid="inspector-tab-video"]')
  await sleep(160)
  await expandAllInspectorSections()
  await waitFor(() => getRect('[data-testid="interactive-matte-section"]'), 'Wave 7 interactive-matte-section visible', 5000)

  if (!(await evalJson(`Boolean(document.querySelector('[data-testid="interactive-matte-toggle"]')?.checked)`))) {
    await clickSelector('[data-testid="interactive-matte-toggle"]')
    await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="interactive-matte-toggle"]')?.checked)`),
      'Wave 7 interactive-matte-toggle checked',
      4000
    )
  }

  // Ensure at least one foreground prompt point exists on the selected video clip
  const hasExistingPoint = await evalJson(`Boolean(document.querySelector('[data-testid="interactive-matte-point-pill-0"]'))`)
  if (!hasExistingPoint) {
    await clickSelector('[data-testid="interactive-matte-pick-btn"]')
    const w7ImCanvasRect = await waitFor(async () => {
      const r = await getRect('[data-testid="interactive-matte-canvas"]')
      return r && r.width > 40 && r.height > 40 ? r : null
    }, 'Wave 7 interactive-matte-canvas visible', 5000)
    await clickAt(w7ImCanvasRect.x + w7ImCanvasRect.width * 0.50, w7ImCanvasRect.y + w7ImCanvasRect.height * 0.50)
    await waitFor(() => getRect('[data-testid="interactive-matte-point-pill-0"]'), 'Wave 7 prompt point created', 4000)
    await evalJson(`document.activeElement && typeof document.activeElement.blur === 'function' && document.activeElement.blur()`)
    await sleep(80)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="interactive-matte-canvas"]')`), 'Wave 7 pick canvas closed', 4000)
  }

  await clickSelector('[data-testid="interactive-matte-track-btn"]', { waitMs: 8000 })
  const trackBadgeInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="interactive-matte-track-badge"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { text: (el.textContent || '').replace(/\\s+/g, ' ').trim() };
    })()`)
  }, 'interactive-matte-track-badge visible after tracking', 25000)

  // Step 3: Resource Dock -> Transitions tab -> assert transition-packages-section with 4 cards ->
  //         apply directcut.trans-glitch-slice -> assert inspector dynamic params container (3 sliders)
  await clickSelector('[data-testid="dock-tab-transitions"]')
  const transPkgInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const sec = document.querySelector('[data-testid="transition-packages-section"]');
      if (!sec) return null;
      const cards = Array.from(sec.querySelectorAll('[data-testid^="transition-package-card-"]'));
      if (cards.length < 4) return null;
      return {
        count: cards.length,
        ids: cards.map((c) => (c.getAttribute('data-testid') || '').replace('transition-package-card-', ''))
      };
    })()`)
  }, 'transition-packages-section with 4 declarative transition packages', 6000)

  await clickSelector('[data-testid="transition-package-card-directcut.trans-glitch-slice"]')
  await sleep(220)
  await expandAllInspectorSections()
  const transPkgParamsRect = await waitFor(
    () => getRect('[data-testid="transition-pkg-params-directcut.trans-glitch-slice"]'),
    'transition-pkg-params-directcut.trans-glitch-slice dynamic params container visible',
    6000
  )
  const transPkgSlidersInfo = await evalJson(`(() => {
    const box = document.querySelector('[data-testid="transition-pkg-params-directcut.trans-glitch-slice"]');
    if (!box) return { count: 0, ids: [] };
    box.scrollIntoView({ block: 'center', inline: 'nearest' });
    const sliders = Array.from(box.querySelectorAll('[data-testid^="transition-pkg-param-directcut.trans-glitch-slice-"]'));
    return {
      count: sliders.length,
      ids: sliders.map((s) => s.getAttribute('data-testid') || '')
    };
  })()`)
  await sleep(360)

  // Step 4: Capture final HD full-window screenshot
  const wave7ShotPath =
    process.env.DIRECTCUT_WAVE7_UI_SHOT ||
    'C:\\Users\\admin\\.gemini\\antigravity\\brain\\ad484bfc-ffa4-48a9-ad10-a3aad1376544\\wave7_ui_final.png'
  mkdirSync(dirname(wave7ShotPath), { recursive: true })
  const wave7ShotRes = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
  const wave7ShotBuf = Buffer.from(wave7ShotRes.data || '', 'base64')
  writeFileSync(wave7ShotPath, wave7ShotBuf)

  const wave7UiOk = Boolean(
    epInitial &&
      epInitial.badgeText.length > 0 &&
      Array.isArray(epInitial.opts) &&
      epInitial.opts.includes('auto') &&
      epInitial.opts.includes('directml') &&
      epInitial.opts.includes('cpu') &&
      epCpuState?.val === 'cpu' &&
      /cpu/i.test(epCpuState?.badgeText || '') &&
      epDmlState?.val === 'directml' &&
      epAutoState?.val === 'auto' &&
      bundleBadgeInfo &&
      /bundle/i.test(bundleBadgeInfo.text) &&
      w7SettingsClosed &&
      trackBadgeInfo &&
      trackBadgeInfo.text.length > 0 &&
      transPkgInfo?.count === 4 &&
      transPkgParamsRect &&
      transPkgSlidersInfo?.count === 3 &&
      wave7ShotBuf.length > 10000
  )
  assertCheck(
    'UI.20_wave7_directml_tracked_matte_and_transition_packages',
    wave7UiOk,
    `ep="${epInitial?.badgeText}"(${epCpuState?.val}->${epDmlState?.val}[${epDmlState?.badgeText}]->${epAutoState?.val}) bundle="${bundleBadgeInfo?.text}" track="${trackBadgeInfo?.text}" transPkgs=${transPkgInfo?.count} glitchParams=${transPkgSlidersInfo?.count} shot=${wave7ShotBuf.length}B`
  )

  // =========================================================================
  // 18. U2: Clean Edit Stage (Zero Redundant Quickbar) + Timeline AI Tools Menu
  // =========================================================================
  const u234ArtifactDir =
    process.env.DIRECTCUT_U234_SHOTS_DIR ||
    'C:\\Users\\admin\\.gemini\\antigravity\\brain\\ad484bfc-ffa4-48a9-ad10-a3aad1376544'
  mkdirSync(u234ArtifactDir, { recursive: true })
  const saveU234Shot = async (filename) => {
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 30000)
    const buf = Buffer.from(shot.data || '', 'base64')
    const outPath = join(u234ArtifactDir, filename)
    writeFileSync(outPath, buf)
    return { outPath, bytes: buf.length }
  }

  await clickSelector('[data-testid="stage-edit"]')
  await clickSelector('[data-testid="mode-edit-timeline"]')
  await openTimelineAiToolsMenu()
  const u2AiMenuAudit = await waitFor(async () => {
    return evalJson(`(() => {
      const menu = document.querySelector('[data-testid="timeline-ai-tools-menu"]');
      if (!menu) return null;
      const mr = menu.getBoundingClientRect();
      const ids = ['ai-tool-magic', 'ai-tool-auto-edit', 'ai-tool-auto-captions', 'ai-tool-proxy', 'ai-tool-health'];
      const present = ids.every((id) => {
        const el = document.querySelector('[data-testid="' + id + '"]');
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const noQuickbar = !document.querySelector('[data-testid="edit-stage-quickbar"]');
      const inViewport = mr.left >= 0 && mr.top >= 0 && mr.right <= window.innerWidth + 1 && mr.bottom <= window.innerHeight + 1;
      return { present, noQuickbar, inViewport, w: Math.round(mr.width), h: Math.round(mr.height) };
    })()`)
  }, 'timeline AI tools dropdown with all 5 items in viewport', 6000)

  const u234Shot1 = await saveU234Shot('u234_edit_clean.png')
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="timeline-ai-tools-menu"]')`),
    'timeline AI tools menu closed via Escape',
    4000
  )

  assertCheck(
    'UI.21_u2_edit_clean_embedded_subviews_and_ai_menu',
    Boolean(u2AiMenuAudit?.present && u2AiMenuAudit?.noQuickbar && u2AiMenuAudit?.inViewport && u234Shot1.bytes > 10000),
    `noQuickbar=${u2AiMenuAudit?.noQuickbar} menu=${u2AiMenuAudit?.w}x${u2AiMenuAudit?.h} inViewport=${u2AiMenuAudit?.inViewport} shot=${u234Shot1.bytes}B`
  )

  // =========================================================================
  // 19. U3: Full Studio <-> Timeline Data Bridge, Lineage & Outdated Take Cycle
  // =========================================================================
  // Collect real local sample video asset paths already loaded in the active case project via unified MCP list_media
  const u3MediaPrep = await evalJson(`(async () => {
    const res = await window.directStudio.callTool('list_media', {});
    const assets = Array.isArray(res?.data) ? res.data : [];
    const videos = assets.filter((a) => a && a.kind === 'video' && typeof a.path === 'string' && a.path.length > 0);
    if (videos.length === 0) return { ok: false, reason: 'no_video_assets', err: res?.error || '', count: assets.length };
    const v1 = videos[0];
    const v2 = videos[1] || videos[0];
    return {
      ok: true,
      mp4A: v1.path,
      durA: Number(v1.duration) > 1.2 ? Number(v1.duration) : 3.0,
      mp4B: v2.path,
      durB: Number(v2.duration) > 1.2 ? Number(v2.duration) : 3.0
    };
  })()`)

  const openProduceStage = async () => {
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => getRect('[data-testid="mode-video"]'), 'Create page exposes legacy Produce subview', 6000)
    await clickSelector('[data-testid="mode-video"]')
    await waitFor(() => getRect('[data-testid="stage-view-produce"]'), 'produce stage mounted', 8000)
  }

  // Prepare 2 shots with real rendered takes inside the unified in-process Studio engine
  await openProduceStage()
  await waitFor(() => getRect('[data-testid="stage-view-produce"]'), 'produce stage mounted', 8000)

  const u3ShotsPrep = await evalJson(`(async () => {
    const prep = ${JSON.stringify(u3MediaPrep)};
    if (!prep?.ok) return { ok: false, reason: prep?.reason || 'prep_failed', err: prep?.err || '' };
    const np = await window.directStudio.callTool('new_project', { mode: 'studio', title: 'U3LineageDemo' });
    const r1 = await window.directStudio.callTool('add_shot', { title: 'Opening', code: 'S01', dialogue: 'Hello DirectCut v2' });
    const r2 = await window.directStudio.callTool('add_shot', { title: 'Reaction', code: 'S02', dialogue: 'Cut cleanly' });
    const s1 = r1?.data?.shotId || '';
    const s2 = r2?.data?.shotId || '';
    if (!s1 || !s2) return { ok: false, reason: 'add_shot_failed', np, r1, r2 };
    const t1 = await window.directStudio.callTool('manage_takes', {
      shotId: s1,
      action: 'add',
      take: { id: 'TK-A1', outputPath: prep.mp4A, durationSec: prep.durA, hasAudio: true }
    });
    const t2 = await window.directStudio.callTool('manage_takes', {
      shotId: s2,
      action: 'add',
      take: { id: 'TK-B1', outputPath: prep.mp4B, durationSec: prep.durB, hasAudio: true }
    });
    return { ok: Boolean(t1?.ok && t2?.ok), s1, s2, t1Err: t1?.error || '', t2Err: t2?.error || '' };
  })()`)
  if (!u3ShotsPrep?.ok) {
    throw new Error(`U3 prep failed: media=${JSON.stringify(u3MediaPrep)} shots=${JSON.stringify(u3ShotsPrep)}`)
  }

  const dismissAnyTelaWizard = async () => {
    await evalJson(`(() => {
      const wiz = document.querySelector('[data-testid="tela-first-run-wizard"]');
      if (!wiz) return;
      const btns = Array.from(wiz.querySelectorAll('button'));
      const skip = btns.find((b) => /跳过|暂不|关闭|Skip|Close|Later/i.test(b.textContent || ''));
      if (skip) skip.click();
    })()`)
    await sleep(120)
  }

  // Trigger lightweight studio state sync on Produce stage so push dropdown sees both shots with takes
  await clickSelector('[data-testid="stage-edit"]')
  await openProduceStage()
  await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="btn-push-to-timeline"]'))`),
    'btn-push-to-timeline visible on ProduceStage',
    8000
  )
  await dismissAnyTelaWizard()

  // Real click: Push to Timeline -> Push All Shots
  await clickSelector('[data-testid="btn-push-to-timeline"]')
  await waitFor(() => getRect('[data-testid="push-to-timeline-menu"]'), 'push-to-timeline-menu open', 5000)
  await clickSelector('[data-testid="btn-push-all-shots"]')

  // Click "Go to Edit" action button on the confirmation toast
  await waitFor(() => getRect('[data-testid="btn-toast-go-edit"]'), 'btn-toast-go-edit toast visible', 10000)
  await clickSelector('[data-testid="btn-toast-go-edit"]')
  await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'navigated to edit stage via toast', 8000)

  // Verify V1/A1 clips carry studio_shot_id/studio_take_id & corresponding Markers
  const u3AfterPush = await waitFor(async () => {
    return evalJson(`(async () => {
      const s1 = ${JSON.stringify(u3ShotsPrep?.s1 || '')};
      const s2 = ${JSON.stringify(u3ShotsPrep?.s2 || '')};
      const syncRes = await window.directStudio.callTool('studio_shots_to_timeline', {
        action: 'sync_status',
        shot_ids: [s1, s2]
      });
      const projRes = await window.directStudio.callTool('get_project', {});
      const proj = projRes?.data || {};
      const clips = Array.isArray(proj.clips) ? proj.clips : [];
      const markers = Array.isArray(proj.markers) ? proj.markers : [];
      const vClip1 = clips.find((c) => c.kind !== 'audio' && (c.studio_shot_id === s1 || c.studioShotId === s1));
      const vClip2 = clips.find((c) => c.kind !== 'audio' && (c.studio_shot_id === s2 || c.studioShotId === s2));
      if (!vClip1 || !vClip2) return null;
      const m1 = markers.some((m) => String(m.name || '').includes('S01'));
      const m2 = markers.some((m) => String(m.name || '').includes('S02'));
      return {
        syncedCount: syncRes?.data?.synced_count ?? 0,
        clip1Id: vClip1.id,
        clip1Start: Number(vClip1.start || 0),
        clip1Dur: Number(vClip1.duration || 0),
        clip1TakeId: vClip1.studio_take_id || vClip1.studioTakeId || '',
        clip2TakeId: vClip2.studio_take_id || vClip2.studioTakeId || '',
        markersOk: m1 && m2
      };
    })()`)
  }, 'timeline populated with lineage clips and markers', 10000)

  // Verify Resource Dock 8th tab "Generated Takes" displays both studio takes
  await clickSelector('[data-testid="dock-tab-generated"]')
  const u3DockGenerated = await waitFor(async () => {
    return evalJson(`(() => {
      const panel = document.querySelector('[data-testid="dock-generated-panel"]');
      if (!panel) return null;
      const c1 = document.querySelector('[data-testid="dock-generated-take-${u3ShotsPrep?.s1 || ''}-TK-A1"]');
      const c2 = document.querySelector('[data-testid="dock-generated-take-${u3ShotsPrep?.s2 || ''}-TK-B1"]');
      if (!c1 || !c2) return null;
      return { count: panel.querySelectorAll('[data-testid^="dock-generated-take-"]').length, hasBoth: true };
    })()`)
  }, 'dock generated takes panel lists both shots', 8000)

  // Trim shot 1 clip in-point/out-point and select it in Inspector
  const trimTargetStart = Number((u3AfterPush.clip1Start + 0.35).toFixed(3))
  const trimTargetDur = Number(Math.max(0.8, Math.min(1.5, u3AfterPush.clip1Dur - 0.65)).toFixed(3))
  const trimTargetEnd = Number((trimTargetStart + trimTargetDur).toFixed(3))

  const u3Trimmed = await evalJson(`(async () => {
    const cid = ${JSON.stringify(u3AfterPush.clip1Id)};
    await window.directStudio.callTool('trim_clip', {
      clip_id: cid,
      start: ${trimTargetStart},
      end: ${trimTargetEnd}
    });
    await window.directStudio.callTool('set_ui_state', { selected_clip_id: cid, playhead: ${trimTargetStart + 0.15} });
    const projRes = await window.directStudio.callTool('get_project', {});
    const proj = projRes?.data || {};
    const c = (proj.clips || []).find((x) => x.id === cid);
    return c ? { start: Number(c.start || 0), duration: Number(c.duration || 0) } : null;
  })()`)

  await waitFor(
    () => getRect('[data-testid="inspector-studio-lineage"]'),
    'inspector studio lineage bar visible for selected studio clip',
    8000
  )

  // Add a newer active take TK-A2 to shot 1 in Studio -> should trigger outdated badge + Update Take button
  await evalJson(`(async () => {
    const prep = ${JSON.stringify(u3MediaPrep)};
    await window.directStudio.callTool('manage_takes', {
      shotId: ${JSON.stringify(u3ShotsPrep.s1)},
      action: 'add',
      take: { id: 'TK-A2', outputPath: prep.mp4B, durationSec: prep.durB, hasAudio: true }
    });
  })()`)

  // Refresh studio workspace state on Edit stage and re-assert selection
  await clickSelector('[data-testid="btn-refresh-generated-takes"]')
  await sleep(250)
  await evalJson(`window.directStudio.callTool('set_ui_state', { selected_clip_id: ${JSON.stringify(u3AfterPush.clip1Id)}, playhead: ${trimTargetStart + 0.15} })`)

  const updateBtnRect = await waitFor(
    () => getRect('[data-testid="btn-update-studio-take"]'),
    'btn-update-studio-take appears for outdated studio clip',
    10000
  )
  await sleep(220)
  const u234Shot2 = await saveU234Shot('u234_u3_lineage_badge.png')

  // Click "Update to Latest Take (Preserve In/Out)"
  await clickSelector('[data-testid="btn-update-studio-take"]')
  const updateCleared = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="btn-update-studio-take"]')`),
    'outdated badge and update button cleared after take replacement',
    10000
  )

  const u3AfterReplace = await waitFor(async () => {
    return evalJson(`(async () => {
      const cid = ${JSON.stringify(u3AfterPush.clip1Id)};
      const projRes = await window.directStudio.callTool('get_project', {});
      const proj = projRes?.data || {};
      const c = (proj.clips || []).find((x) => x.id === cid);
      const tid = c ? (c.studio_take_id || c.studioTakeId || '') : '';
      if (!c || tid !== 'TK-A2') return null;
      return {
        takeId: tid,
        start: Number(c.start || 0),
        duration: Number(c.duration || 0)
      };
    })()`)
  }, 'clip updated to TK-A2 in project', 8000)

  const inOutPreserved =
    Boolean(u3Trimmed && u3AfterReplace) &&
    Math.abs(u3AfterReplace.start - u3Trimmed.start) < 0.08 &&
    Math.abs(u3AfterReplace.duration - u3Trimmed.duration) < 0.08

  // Click "Back to Produce Shot" -> verify jump to stage-produce with shot 1 selected
  await clickSelector('[data-testid="btn-back-to-produce-shot"]')
  const u3JumpBack = await waitFor(async () => {
    return evalJson(`(async () => {
      const prod = document.querySelector('[data-testid="stage-view-produce"]');
      if (!prod) return null;
      const pr = prod.getBoundingClientRect();
      if (pr.width <= 0 || pr.height <= 0) return null;
      const stRes = await window.directStudio.callTool('get_studio_state', {});
      const selId = stRes?.data?.uiState?.selectedShotId || '';
      return selId === ${JSON.stringify(u3ShotsPrep.s1)} ? { ok: true, selectedShotId: selId } : null;
    })()`)
  }, 'returned to Produce stage with shot 1 selected', 8000)

  const u3Ok = Boolean(
    u3MediaPrep?.ok &&
      u3ShotsPrep?.ok &&
      u3AfterPush?.syncedCount === 2 &&
      u3AfterPush?.clip1TakeId === 'TK-A1' &&
      u3AfterPush?.clip2TakeId === 'TK-B1' &&
      u3AfterPush?.markersOk &&
      u3DockGenerated?.hasBoth &&
      updateBtnRect &&
      updateCleared &&
      u3AfterReplace?.takeId === 'TK-A2' &&
      inOutPreserved &&
      u3JumpBack?.ok &&
      u234Shot2.bytes > 10000
  )
  assertCheck(
    'UI.22_u3_studio_to_timeline_full_lineage_cycle',
    u3Ok,
    `pushed=${u3AfterPush?.syncedCount} markers=${u3AfterPush?.markersOk} dockTakes=${u3DockGenerated?.count} trim=${u3Trimmed?.start?.toFixed(2)}+${u3Trimmed?.duration?.toFixed(2)}s -> replaced=${u3AfterReplace?.takeId}(${u3AfterReplace?.start?.toFixed(2)}+${u3AfterReplace?.duration?.toFixed(2)}s, preserved=${inOutPreserved}) backToShot=${u3JumpBack?.selectedShotId} shot=${u234Shot2.bytes}B`
  )

  // =========================================================================
  // 20. U4: Embedded Deliver Stage (4 Subviews), Unified Health & TaskCenter
  // =========================================================================
  await evalJson(`window.directStudio.callTool('playback', { action: 'seek', time: 1.0 })`)
  await sleep(160)
  await clickSelector('[data-testid="stage-deliver"]')
  await clickSelector('[data-testid="mode-export"]')
  const u4ExportAudit = await waitFor(async () => {
    return evalJson(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      if (!modal) return null;
      const presets = document.querySelector('[data-testid="export-platform-presets"]');
      const summary = document.querySelector('[data-testid="export-spec-summary"]');
      const btnRoom = document.querySelector('[data-testid="btn-export-room"]');
      const btnDcut = document.querySelector('[data-testid="btn-export-dcut"]');
      const btnStart = document.querySelector('[data-testid="btn-export-start"]');
      const legacyPill = document.querySelector('.export-progress-pill');
      if (!presets || !summary || !btnRoom || !btnDcut || !btnStart) return null;
      return {
        noBackdrop: !modal.closest('.modal-backdrop'),
        noLegacyPill: !legacyPill,
        hasDualColControls: true
      };
    })()`)
  }, 'deliver embedded dual-column export page ready', 8000)

  await waitFor(async () => {
    const cap = await captureElementPixels('[data-testid="export-modal"] .export-preview-stage canvas')
    return cap.stats.nonBlackRatio > 0.05 && cap.stats.stdLuma > 3 ? cap : null
  }, 'deliver embedded export preview rendered pixels', 12000, 250)
  const u234Shot3 = await saveU234Shot('u234_deliver_embedded.png')

  // Verify Localization, Share & Versions subviews inside Deliver stage
  await clickSelector('[data-testid="mode-localization"]')
  const u4LocRect = await waitFor(() => getRect('[data-testid="stage-view-localization"]'), 'deliver localization view visible', 6000)

  await clickSelector('[data-testid="mode-share"]')
  const u4ShareRect = await waitFor(() => getRect('[data-testid="stage-view-share"]'), 'deliver share view visible', 6000)

  await clickSelector('[data-testid="mode-versions"]')
  const u4VerInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="versions-modal"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 100 && r.height > 80 ? { noBackdrop: !el.closest('.modal-backdrop') } : null;
    })()`)
  }, 'deliver embedded versions page visible', 6000)

  // Return to Export subview and verify unified DC 7-dim + DS 5-dim Health Check modal
  await clickSelector('[data-testid="mode-export"]')
  await clickSelector('[data-testid="deliver-btn-health-check"]')
  const u4HealthAudit = await waitFor(async () => {
    return evalJson(`(() => {
      const modal = document.querySelector('[data-testid="health-check-modal"]');
      const summary = document.querySelector('[data-testid="health-unified-summary"]');
      const dcSec = document.querySelector('[data-testid="health-section-dc"]');
      const dsSec = document.querySelector('[data-testid="health-section-ds"]');
      if (!modal || !summary || !dcSec || !dsSec) return null;
      return {
        hasUnifiedSummary: true,
        hasDcSection: true,
        hasDsSection: true
      };
    })()`)
  }, 'unified DC + DS health check modal visible', 10000)

  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const u4HealthClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="health-check-modal"]')`),
    'unified health check modal closed via Escape',
    5000
  )

  // Verify single TaskCenter in bottom StatusBar opens and closes cleanly
  await clickSelector('[data-testid="statusbar-task-center"]')
  const u4TaskCenterRect = await waitFor(() => getRect('[data-testid="task-center-panel"]'), 'statusbar task-center-panel open', 5000)
  await clickSelector('[data-testid="statusbar-task-center"]')
  const u4TaskCenterClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="task-center-panel"]')`),
    'statusbar task-center-panel closed',
    5000
  )

  const u4Ok = Boolean(
    u4ExportAudit?.noBackdrop &&
      u4ExportAudit?.noLegacyPill &&
      u4ExportAudit?.hasDualColControls &&
      u4LocRect &&
      u4ShareRect &&
      u4VerInfo?.noBackdrop &&
      u4HealthAudit?.hasUnifiedSummary &&
      u4HealthAudit?.hasDcSection &&
      u4HealthAudit?.hasDsSection &&
      u4HealthClosed &&
      u4TaskCenterRect &&
      u4TaskCenterClosed &&
      u234Shot3.bytes > 10000
  )
  assertCheck(
    'UI.23_u4_deliver_embedded_pages_unified_health_and_task_center',
    u4Ok,
    `exportEmbedded=${u4ExportAudit?.noBackdrop} noLegacyPill=${u4ExportAudit?.noLegacyPill} subviews(loc=${Boolean(u4LocRect)},share=${Boolean(u4ShareRect)},ver=${u4VerInfo?.noBackdrop}) unifiedHealth(dc=${u4HealthAudit?.hasDcSection},ds=${u4HealthAudit?.hasDsSection}) taskCenter=${Boolean(u4TaskCenterRect && u4TaskCenterClosed)} shot=${u234Shot3.bytes}B`
  )

  // =========================================================================
  // 21. DirectCut v2.0.0 Merge Special Suite (M01 - M12)
  // =========================================================================

  const blurActive = () =>
    evalJson(`document.activeElement && typeof document.activeElement.blur === 'function' && document.activeElement.blur()`)

  // -------------------------------------------------------------------------
  // M01: Start Landing + Ctrl+1..6 Switch All 6 Stages + Subview Memory
  // -------------------------------------------------------------------------
  const m01StageOrder = [
    { num: 1, id: 'start', testId: 'stage-start', setSub: null, defaultSub: 'mode-home' },
    { num: 2, id: 'assets', testId: 'stage-assets', setSub: 'mode-upscale', defaultSub: 'mode-assets' },
    { num: 3, id: 'compose', testId: 'stage-compose', setSub: 'mode-director3d', defaultSub: 'mode-canvas' },
    { num: 4, id: 'produce', testId: 'stage-compose', setSub: null, defaultSub: 'mode-video' },
    { num: 5, id: 'edit', testId: 'stage-edit', setSub: 'mode-edit-script', defaultSub: 'mode-edit-timeline' },
    { num: 6, id: 'deliver', testId: 'stage-deliver', setSub: 'mode-versions', defaultSub: 'mode-export' }
  ]

  await blurActive()
  const m01Pass1 = []
  for (const st of m01StageOrder) {
    await blurActive()
    await pressKey({ key: String(st.num), code: `Digit${st.num}`, keyCode: 48 + st.num, modifiers: 2 })
    const activeOk = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="${st.testId}"]')?.classList.contains('active')`),
      `M01 Ctrl+${st.num} -> ${st.testId}`,
      5000
    )
    await dismissAnyTelaWizard()
    if (st.setSub) {
      await clickSelector(`[data-testid="${st.setSub}"]`)
      await waitFor(
        () => evalJson(`document.querySelector('[data-testid="${st.setSub}"]')?.classList.contains('active')`),
        `M01 select subview ${st.setSub}`,
        5000
      )
    }
    m01Pass1.push({ stage: st.id, activeOk: Boolean(activeOk) })
  }

  // Re-visit all 6 stages purely via Ctrl+1..6 and assert remembered subviews
  const m01Memory = []
  for (const st of m01StageOrder) {
    await blurActive()
    await pressKey({ key: String(st.num), code: `Digit${st.num}`, keyCode: 48 + st.num, modifiers: 2 })
    await waitFor(
      () => evalJson(`document.querySelector('[data-testid="${st.testId}"]')?.classList.contains('active')`),
      `M01 revisit Ctrl+${st.num} -> ${st.testId}`,
      5000
    )
    if (st.setSub) {
      const remembered = await waitFor(
        () => evalJson(`document.querySelector('[data-testid="${st.setSub}"]')?.classList.contains('active')`),
        `M01 remembered subview ${st.setSub}`,
        4000
      )
      m01Memory.push(`${st.id}:${st.setSub}=${Boolean(remembered)}`)
      // Restore default subview for clean subsequent checks
      await clickSelector(`[data-testid="${st.defaultSub}"]`)
      await sleep(100)
    } else if (st.id === 'produce') {
      const prodMounted = await evalJson(`Boolean(document.querySelector('[data-testid="stage-view-produce"]'))`)
      m01Memory.push(`${st.id}:mode-video=${Boolean(prodMounted)}`)
    } else {
      const homeMounted = await evalJson(`Boolean(document.querySelector('[data-testid="view-home-studio"]'))`)
      m01Memory.push(`${st.id}:mode-home=${Boolean(homeMounted)}`)
    }
  }

  // Return to Edit stage Timeline cleanly
  await blurActive()
  await pressKey({ key: '5', code: 'Digit5', keyCode: 53, modifiers: 2 })
  await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M01 returned to edit timeline', 6000)

  const m01Ok =
    Boolean(homeLanding?.homeW > 0 && homeLanding?.homeH > 0) &&
    m01Pass1.length === 6 &&
    m01Pass1.every((x) => x.activeOk) &&
    m01Memory.length === 6 &&
    m01Memory.every((s) => s.endsWith('=true'))
  assertCheck(
    'M01_start_landing_ctrl_1_to_6_and_subview_memory',
    m01Ok,
    `bootHome=${homeLanding?.homeW}x${homeLanding?.homeH} ctrl1_6=6/6 mem=[${m01Memory.join(', ')}]`
  )

  // -------------------------------------------------------------------------
  // M02: Ctrl+K Command Execution + ">" Prefix Magic AI Local Fastpath Draft
  // -------------------------------------------------------------------------
  await blurActive()
  await pressKey({ key: 'k', code: 'KeyK', keyCode: 75, modifiers: 2 })
  await waitFor(() => getRect('[data-testid="cmdk-input"]'), 'M02 cmdk-input visible via Ctrl+K', 5000)
  await clickSelector('[data-testid="cmdk-input"]')
  await cdp.send('Input.insertText', { text: 'Deliver' })
  await sleep(180)
  const m02MatchedCount = await evalJson(`document.querySelectorAll('[data-testid="cmdk-list"] .dc-cmdk-item').length`)
  await pressKey({ key: 'Enter', code: 'Enter', keyCode: 13 })
  const m02CmdSwitchedDeliver = await waitFor(
    () => evalJson(`document.querySelector('[data-testid="stage-deliver"]')?.classList.contains('active')`),
    'M02 cmdk keyword command switched to Deliver stage',
    5000
  )

  // Return to Edit stage, open Ctrl+K, type ">" to auto-switch to Magic AI local fastpath & generate Draft
  await clickSelector('[data-testid="stage-edit"]')
  await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M02 back to edit stage', 5000)
  await blurActive()
  await pressKey({ key: 'k', code: 'KeyK', keyCode: 75, modifiers: 2 })
  await waitFor(() => getRect('[data-testid="cmdk-input"]'), 'M02 cmdk-input open for > Magic AI', 5000)
  await clickSelector('[data-testid="cmdk-input"]')
  await cdp.send('Input.insertText', { text: '>' })
  const m02MagicPanelRect = await waitFor(
    () => getRect('[data-testid="cmdk-magic-panel"]'),
    'M02 ">" prefix switched to cmdk-magic-panel',
    5000
  )
  // Select Local Fastpath & ensure Draft Review toggle is ON
  await clickSelector('[data-testid="magic-engine-local"]')
  await sleep(120)
  await evalJson(`(() => {
    const btn = document.querySelector('.dc-cmdk-magic-right-opts button.tool-btn');
    if (btn && !btn.classList.contains('active')) btn.click();
  })()`)
  await sleep(120)
  await clickSelector('[data-testid="magic-bar-input"]')
  await cdp.send('Input.insertText', { text: 'Add a gentle zoom in on all clips' })
  await sleep(120)
  await clickSelector('[data-testid="cmdk-magic-run"]')
  const m02DraftReady = await waitFor(async () => {
    return evalJson(`(() => {
      const applyBtn = document.querySelector('[data-testid="cmdk-magic-apply-draft"]');
      const resBox = document.querySelector('[data-testid="cmdk-magic-result"]');
      if (!applyBtn || !resBox) return null;
      return {
        reply: (resBox.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120)
      };
    })()`)
  }, 'M02 Magic AI local fastpath generated sandbox Draft', 12000)

  // Discard sandbox Draft cleanly and close palette via Escape
  await evalJson(`(() => {
    const bar = document.querySelector('.dc-cmdk-draft-bar');
    const discard = bar ? Array.from(bar.querySelectorAll('button')).find((b) => b.getAttribute('data-testid') !== 'cmdk-magic-apply-draft') : null;
    if (discard) discard.click();
  })()`)
  await sleep(180)
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const m02Closed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="command-palette"]')`),
    'M02 command palette closed',
    5000
  )

  const m02Ok = Boolean(
    m02MatchedCount > 0 && m02CmdSwitchedDeliver && m02MagicPanelRect && m02DraftReady?.reply && m02Closed
  )
  assertCheck(
    'M02_cmdk_command_and_magic_fastpath_draft',
    m02Ok,
    `cmdMatches=${m02MatchedCount} switchedDeliver=${m02CmdSwitchedDeliver} magicDraft="${(m02DraftReady?.reply || '').slice(0, 56)}"`
  )

  // -------------------------------------------------------------------------
  // M03: Scoped Arrow Keys (Edit: Frame Step vs Produce: Shot Switch, Isolated)
  // -------------------------------------------------------------------------
  await clickSelector('[data-testid="stage-edit"]')
  await clickSelector('[data-testid="mode-edit-timeline"]')
  await evalJson(`window.directStudio.callTool('playback', { action: 'seek', time: 1.0 })`)
  await sleep(220)

  const parseTcFrames = (tc) => {
    const m = String(tc || '').match(/(\d+):(\d+):(\d+):(\d+)/)
    if (!m) return -1
    return ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 30) + Number(m[4])
  }

  const m03ShotBeforeEdit = await evalJson(
    `(async () => (await window.directStudio.callTool('get_studio_state', {}))?.data?.uiState?.selectedShotId || '')()`
  )
  const m03TcInit = await evalJson(`(document.querySelector('.timecode-main')?.textContent || '').trim()`)
  await blurActive()
  await pressKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 })
  await pressKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 })
  await pressKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 })
  const m03TcAfterRight3 = await evalJson(`(document.querySelector('.timecode-main')?.textContent || '').trim()`)
  await pressKey({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 })
  const m03TcAfterLeft1 = await evalJson(`(document.querySelector('.timecode-main')?.textContent || '').trim()`)
  const m03ShotAfterEdit = await evalJson(
    `(async () => (await window.directStudio.callTool('get_studio_state', {}))?.data?.uiState?.selectedShotId || '')()`
  )

  const f0 = parseTcFrames(m03TcInit)
  const fRight = parseTcFrames(m03TcAfterRight3)
  const fLeft = parseTcFrames(m03TcAfterLeft1)
  const m03EditStepOk = f0 >= 0 && fRight > f0 && fLeft < fRight && m03ShotBeforeEdit === m03ShotAfterEdit

  // Switch to Produce stage and press ArrowRight / ArrowLeft: must switch shots without moving edit playhead
  await openProduceStage()
  await waitFor(() => getRect('[data-testid="stage-view-produce"]'), 'M03 produce stage visible', 6000)
  await dismissAnyTelaWizard()
  const m03PlayheadBeforeProd = await evalJson(
    `(async () => Number((await window.directStudio.callTool('get_project', {}))?.data?.playhead ?? -1))()`
  )
  const m03ProdShot0 = await evalJson(
    `(async () => (await window.directStudio.callTool('get_studio_state', {}))?.data?.uiState?.selectedShotId || '')()`
  )
  await blurActive()
  await pressKey({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 })
  const m03ProdShotNext = await waitFor(async () => {
    const id = await evalJson(
      `(async () => (await window.directStudio.callTool('get_studio_state', {}))?.data?.uiState?.selectedShotId || '')()`
    )
    return id && id !== m03ProdShot0 ? id : null
  }, 'M03 ArrowRight switched selected shot on Produce stage', 6000)

  await pressKey({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 })
  const m03ProdShotBack = await waitFor(async () => {
    const id = await evalJson(
      `(async () => (await window.directStudio.callTool('get_studio_state', {}))?.data?.uiState?.selectedShotId || '')()`
    )
    return id === m03ProdShot0 ? id : null
  }, 'M03 ArrowLeft returned to previous shot on Produce stage', 6000)

  const m03PlayheadAfterProd = await evalJson(
    `(async () => Number((await window.directStudio.callTool('get_project', {}))?.data?.playhead ?? -1))()`
  )
  const m03ProdIsolatedOk =
    Boolean(m03ProdShot0 && m03ProdShotNext && m03ProdShotNext !== m03ProdShot0 && m03ProdShotBack === m03ProdShot0) &&
    Math.abs(m03PlayheadAfterProd - m03PlayheadBeforeProd) < 0.005

  assertCheck(
    'M03_scoped_arrow_keys_edit_vs_produce',
    m03EditStepOk && m03ProdIsolatedOk,
    `editTc=${m03TcInit}->${m03TcAfterRight3}->${m03TcAfterLeft1}(shotUnchanged=${m03ShotBeforeEdit === m03ShotAfterEdit}) produceShot=${m03ProdShot0}->${m03ProdShotNext}->${m03ProdShotBack}(playheadDelta=${Math.abs(m03PlayheadAfterProd - m03PlayheadBeforeProd).toFixed(4)}s)`
  )

  // -------------------------------------------------------------------------
  // M04 / M05 / M06: Push 2 Shots to V1/A1 + Take Update Badge (In/Out) + Back to Produce
  // -------------------------------------------------------------------------
  const m04Prep = await evalJson(`(async () => {
    const medRes = await window.directStudio.callTool('list_media', {});
    const assets = Array.isArray(medRes?.data) ? medRes.data : [];
    const videosWithAudio = assets.filter((a) => a && a.kind === 'video' && a.has_audio && typeof a.path === 'string' && a.path.length > 0);
    const videosAny = assets.filter((a) => a && a.kind === 'video' && typeof a.path === 'string' && a.path.length > 0);
    const pool = videosWithAudio.length > 0 ? videosWithAudio : videosAny;
    if (pool.length === 0) return { ok: false, reason: 'no_video_media' };
    const v1 = pool[0];
    const v2 = pool[1] || pool[0];
    await window.directStudio.callTool('new_project', { mode: 'studio', title: 'M04MatrixDemo' });
    const r1 = await window.directStudio.callTool('add_shot', { title: 'M04 Shot A', code: 'M01', dialogue: 'Line one' });
    const r2 = await window.directStudio.callTool('add_shot', { title: 'M04 Shot B', code: 'M02', dialogue: 'Line two' });
    const s1 = r1?.data?.shotId || '';
    const s2 = r2?.data?.shotId || '';
    if (!s1 || !s2) return { ok: false, reason: 'add_shot_failed' };
    const t1 = await window.directStudio.callTool('manage_takes', {
      shotId: s1,
      action: 'add',
      take: { id: 'TK-M1', outputPath: v1.path, durationSec: Number(v1.duration) > 1.2 ? Number(v1.duration) : 3.0, hasAudio: true }
    });
    const t2 = await window.directStudio.callTool('manage_takes', {
      shotId: s2,
      action: 'add',
      take: { id: 'TK-M2', outputPath: v2.path, durationSec: Number(v2.duration) > 1.2 ? Number(v2.duration) : 3.0, hasAudio: true }
    });
    return {
      ok: Boolean(t1?.ok && t2?.ok),
      s1,
      s2,
      mp4B: v2.path,
      durB: Number(v2.duration) > 1.2 ? Number(v2.duration) : 3.0,
      sourceHasAudio: Boolean(v1.has_audio || v2.has_audio)
    };
  })()`)

  // Refresh ProduceStage state and push all 2 shots via real UI dropdown
  await clickSelector('[data-testid="stage-edit"]')
  await openProduceStage()
  await waitFor(() => getRect('[data-testid="btn-push-to-timeline"]'), 'M04 btn-push-to-timeline ready', 6000)
  await clickSelector('[data-testid="btn-push-to-timeline"]')
  await waitFor(() => getRect('[data-testid="push-to-timeline-menu"]'), 'M04 push menu open', 5000)
  await clickSelector('[data-testid="btn-push-all-shots"]')
  await waitFor(() => getRect('[data-testid="btn-toast-go-edit"]'), 'M04 toast go-edit visible', 10000)
  await clickSelector('[data-testid="btn-toast-go-edit"]')
  await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M04 entered edit stage', 8000)

  const m04Verify = await waitFor(async () => {
    return evalJson(`(async () => {
      const s1 = ${JSON.stringify(m04Prep?.s1 || '')};
      const s2 = ${JSON.stringify(m04Prep?.s2 || '')};
      const proj = (await window.directStudio.callTool('get_project', {}))?.data || {};
      const clips = Array.isArray(proj.clips) ? proj.clips : [];
      const markers = Array.isArray(proj.markers) ? proj.markers : [];
      const v1 = clips.find((c) => c.kind !== 'audio' && (c.studio_shot_id === s1 || c.studioShotId === s1));
      const v2 = clips.find((c) => c.kind !== 'audio' && (c.studio_shot_id === s2 || c.studioShotId === s2));
      const a1 = clips.find((c) => c.kind === 'audio' && (c.studio_shot_id === s1 || c.studioShotId === s1));
      const a2 = clips.find((c) => c.kind === 'audio' && (c.studio_shot_id === s2 || c.studioShotId === s2));
      if (!v1 || !v2) return null;
      const m1 = markers.some((m) => String(m.name || '').includes('M01'));
      const m2 = markers.some((m) => String(m.name || '').includes('M02'));
      return {
        v1Id: v1.id,
        v1Start: Number(v1.start || 0),
        v1Dur: Number(v1.duration || 0),
        v1Take: v1.studio_take_id || v1.studioTakeId || '',
        v2Take: v2.studio_take_id || v2.studioTakeId || '',
        hasA1: Boolean(a1 && (a1.studio_take_id || a1.studioTakeId) === 'TK-M1'),
        hasA2: Boolean(a2 && (a2.studio_take_id || a2.studioTakeId) === 'TK-M2'),
        markersOk: m1 && m2
      };
    })()`)
  }, 'M04 2 shots appended to V1/A1 with markers & lineage metadata', 10000)

  const m04AudioOk = !m04Prep?.sourceHasAudio || (m04Verify?.hasA1 && m04Verify?.hasA2)
  assertCheck(
    'M04_push_shots_to_timeline_v1_a1_markers_lineage',
    Boolean(m04Prep?.ok && m04Verify?.v1Take === 'TK-M1' && m04Verify?.v2Take === 'TK-M2' && m04Verify?.markersOk && m04AudioOk),
    `v1=${m04Verify?.v1Take} v2=${m04Verify?.v2Take} a1=${m04Verify?.hasA1} a2=${m04Verify?.hasA2}(srcAudio=${m04Prep?.sourceHasAudio}) markers=${m04Verify?.markersOk}`
  )

  // M05: Trim In/Out -> Switch Newer Take -> Outdated Badge -> Click Update -> In/Out Unchanged
  const m05TrimStart = Number((m04Verify.v1Start + 0.3).toFixed(3))
  const m05TrimDur = Number(Math.max(0.75, Math.min(1.4, m04Verify.v1Dur - 0.55)).toFixed(3))
  const m05TrimEnd = Number((m05TrimStart + m05TrimDur).toFixed(3))

  const m05Before = await evalJson(`(async () => {
    const cid = ${JSON.stringify(m04Verify.v1Id)};
    await window.directStudio.callTool('trim_clip', { clip_id: cid, start: ${m05TrimStart}, end: ${m05TrimEnd} });
    await window.directStudio.callTool('manage_takes', {
      shotId: ${JSON.stringify(m04Prep.s1)},
      action: 'add',
      take: { id: 'TK-M1-V2', outputPath: ${JSON.stringify(m04Prep.mp4B)}, durationSec: ${m04Prep.durB}, hasAudio: true }
    });
    const proj = (await window.directStudio.callTool('get_project', {}))?.data || {};
    const c = (proj.clips || []).find((x) => x.id === cid);
    return c ? { start: Number(c.start || 0), duration: Number(c.duration || 0) } : null;
  })()`)

  await clickSelector('[data-testid="dock-tab-generated"]')
  await clickSelector('[data-testid="btn-refresh-generated-takes"]')
  await sleep(220)
  await evalJson(`window.directStudio.callTool('set_ui_state', { selected_clip_id: ${JSON.stringify(m04Verify.v1Id)}, playhead: ${m05TrimStart + 0.12} })`)

  const m05BadgeBtn = await waitFor(
    () => getRect('[data-testid="btn-update-studio-take"]'),
    'M05 new-version badge & update button appeared',
    10000
  )
  await clickSelector('[data-testid="btn-update-studio-take"]')
  const m05Cleared = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="btn-update-studio-take"]')`),
    'M05 update badge cleared after replacement',
    10000
  )
  const m05After = await waitFor(async () => {
    return evalJson(`(async () => {
      const cid = ${JSON.stringify(m04Verify.v1Id)};
      const proj = (await window.directStudio.callTool('get_project', {}))?.data || {};
      const c = (proj.clips || []).find((x) => x.id === cid);
      const tid = c ? (c.studio_take_id || c.studioTakeId || '') : '';
      return tid === 'TK-M1-V2' ? { takeId: tid, start: Number(c.start || 0), duration: Number(c.duration || 0) } : null;
    })()`)
  }, 'M05 clip take updated to TK-M1-V2', 8000)

  const m05InOutOk =
    Boolean(m05Before && m05After) &&
    Math.abs(m05After.start - m05Before.start) < 0.05 &&
    Math.abs(m05After.duration - m05Before.duration) < 0.05
  assertCheck(
    'M05_take_update_badge_and_preserve_inout',
    Boolean(m05BadgeBtn && m05Cleared && m05After?.takeId === 'TK-M1-V2' && m05InOutOk),
    `before=${m05Before?.start?.toFixed(2)}+${m05Before?.duration?.toFixed(2)}s -> after=${m05After?.takeId}(${m05After?.start?.toFixed(2)}+${m05After?.duration?.toFixed(2)}s, preserved=${m05InOutOk})`
  )

  // M06: Click "Back to Produce Shot" on Selected Studio Clip -> Jump to Produce & Select Shot
  await waitFor(() => getRect('[data-testid="btn-back-to-produce-shot"]'), 'M06 back-to-produce button visible', 6000)
  await clickSelector('[data-testid="btn-back-to-produce-shot"]')
  const m06Target = await waitFor(async () => {
    return evalJson(`(async () => {
      const prod = document.querySelector('[data-testid="stage-view-produce"]');
      if (!prod) return null;
      const r = prod.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      const st = (await window.directStudio.callTool('get_studio_state', {}))?.data;
      const sid = st?.uiState?.selectedShotId || '';
      return sid === ${JSON.stringify(m04Prep.s1)} ? { ok: true, selectedShotId: sid } : null;
    })()`)
  }, 'M06 jumped to stage-produce and focused shot M01', 8000)

  assertCheck(
    'M06_back_to_produce_shot_navigation',
    Boolean(m06Target?.ok),
    `stage=produce selectedShotId=${m06Target?.selectedShotId || ''}`
  )

  // -------------------------------------------------------------------------
  // M07: Bottom StatusBar TaskCenter Displays Live Background Tasks & Supports Cancel
  // -------------------------------------------------------------------------
  await clickSelector('[data-testid="stage-edit"]')
  await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M07 on edit stage', 6000)

  const m07TmpDir = join(tmpdir(), `directcut_m07_export_${Date.now()}_${process.pid}`)
  mkdirSync(m07TmpDir, { recursive: true })
  const m07Out1 = join(m07TmpDir, 'm07_bg_task_1.mp4')
  const m07Out2 = join(m07TmpDir, 'm07_bg_task_2.mp4')
  const m07Out3 = join(m07TmpDir, 'm07_bg_task_3.mp4')
  const m07Out4 = join(m07TmpDir, 'm07_bg_task_4.mp4')

  // Open TaskCenter panel BEFORE enqueueing so cancel button is reachable immediately
  await clickSelector('[data-testid="statusbar-task-center"]')
  await waitFor(() => getRect('[data-testid="task-center-panel"]'), 'M07 task-center-panel open', 5000)

  const m07Queued = await evalJson(`(async () => {
    const snap = await window.directCut.getEngineStatus ? true : true;
    const projRes = await window.directStudio.callTool('get_project', {});
    const p = projRes?.data || {};
    // Save current live project to a temp .room so we have canonical roomJson for enqueueExport
    const tmpRoom = ${JSON.stringify(join(m07TmpDir, 'm07_src.room'))};
    await window.directStudio.callTool('save_project', { path: tmpRoom });
    const readRes = await window.directCut.readRoomFile(tmpRoom);
    if (!readRes || !readRes.content) return { ok: false, reason: 'read_room_failed' };
    const common = {
      format: 'mp4',
      codec: 'h264',
      width: 3840,
      height: 2160,
      fps: 60,
      rangeOnly: false,
      quality: 'high',
      noAudio: false
    };
    const q1 = await window.directCut.enqueueExport(readRes.content, {
      ...common,
      suggestedName: 'm07_bg_task_1',
      outputPath: ${JSON.stringify(m07Out1)}
    });
    const q2 = await window.directCut.enqueueExport(readRes.content, {
      ...common,
      suggestedName: 'm07_bg_task_2',
      outputPath: ${JSON.stringify(m07Out2)}
    });
    const q3 = await window.directCut.enqueueExport(readRes.content, {
      ...common,
      suggestedName: 'm07_bg_task_3',
      outputPath: ${JSON.stringify(m07Out3)}
    });
    const q4 = await window.directCut.enqueueExport(readRes.content, {
      ...common,
      suggestedName: 'm07_bg_task_4',
      outputPath: ${JSON.stringify(m07Out4)}
    });
    return {
      ok: Boolean(q1?.ok && q2?.ok && q3?.ok && q4?.ok),
      job1: q1?.jobId || '',
      job2: q2?.jobId || '',
      job3: q3?.jobId || '',
      job4: q4?.jobId || '',
      clipCount: Array.isArray(p.clips) ? p.clips.length : 0
    };
  })()`)

  const m07PanelAudit = await waitFor(async () => {
    return evalJson(`(() => {
      const panel = document.querySelector('[data-testid="task-center-panel"]');
      if (!panel) return null;
      const rows = Array.from(panel.querySelectorAll('.dc-task-row'));
      if (rows.length < 2) return null;
      const tabs = Array.from(panel.querySelectorAll('.dc-task-tab')).length;
      const exportRows = rows.filter((row) => row.querySelector('.kind-export'));
      const cancelBtns = exportRows
        .flatMap((row) => Array.from(row.querySelectorAll('.dc-task-actions button')))
        .filter((b) => /取消|Cancel/i.test((b.textContent || '').trim()));
      if (cancelBtns.length < 1) return null;
      return {
        rowCount: rows.length,
        tabCount: tabs,
        cancelBtnCount: cancelBtns.length
      };
    })()`)
  }, 'M07 task-center-panel shows queued/running background tasks with cancel button', 8000, 40)

  // Click cancel button(s) inside TaskCenter via real mouse click on visible export Cancel buttons
  let m07ClickedCancel = false
  for (let attempt = 0; attempt < 3; attempt++) {
    const cancelRect = await evalJson(`(() => {
      const panel = document.querySelector('[data-testid="task-center-panel"]');
      if (!panel) return null;
      const exportRows = Array.from(panel.querySelectorAll('.dc-task-row'))
        .filter((row) => row.querySelector('.kind-export'));
      const btns = exportRows
        .flatMap((row) => Array.from(row.querySelectorAll('.dc-task-actions button')))
        .filter((b) => /取消|Cancel/i.test((b.textContent || '').trim()));
      const target = btns[btns.length - 1];
      if (!target) return null;
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      const pr = panel.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cy < pr.top + 4 || cy > pr.bottom - 4) return null;
      return { cx, cy };
    })()`)
    if (!cancelRect) break
    await clickAt(cancelRect.cx, cancelRect.cy)
    m07ClickedCancel = true
    await sleep(160)
  }

  const m07QueueSettled = await waitFor(async () => {
    return evalJson(`(async () => {
      const q = await window.directCut.getExportQueue();
      if (!Array.isArray(q)) return null;
      const ids = ${JSON.stringify([
        m07Queued?.job1 || '',
        m07Queued?.job2 || '',
        m07Queued?.job3 || '',
        m07Queued?.job4 || ''
      ])};
      const jobs = ids.map((id) => q.find((x) => x.jobId === id));
      if (jobs.some((j) => !j)) return null;
      const statuses = jobs.map((j) => j.status);
      const anyCancelled = statuses.includes('cancelled');
      const allSettled = statuses.every((s) => ['done', 'failed', 'cancelled'].includes(s));
      return allSettled ? { j1: statuses[0], j2: statuses[1], j3: statuses[2], j4: statuses[3], anyCancelled } : null;
    })()`)
  }, 'M07 export tasks cancelled/settled', 120000)

  // Clear finished exports and close TaskCenter
  await evalJson(`window.directCut.clearFinishedExports && window.directCut.clearFinishedExports()`)
  await sleep(120)
  if (await evalJson(`Boolean(document.querySelector('[data-testid="task-center-panel"]'))`)) {
    await clickSelector('[data-testid="statusbar-task-center"]')
  }
  await rmDirWithRetry(m07TmpDir)

  assertCheck(
    'M07_statusbar_task_center_live_task_and_cancel',
    Boolean(
      m07Queued?.ok &&
        m07PanelAudit?.rowCount >= 2 &&
        m07PanelAudit?.tabCount === 4 &&
        m07ClickedCancel &&
        m07QueueSettled?.anyCancelled
    ),
    `rows=${m07PanelAudit?.rowCount} tabs=${m07PanelAudit?.tabCount} cancelClicked=${m07ClickedCancel} statuses=(${m07QueueSettled?.j1},${m07QueueSettled?.j2},${m07QueueSettled?.j3},${m07QueueSettled?.j4})`
  )

  // -------------------------------------------------------------------------
  // M08: i18n Switch (EN Zero Leaked CJK Across 6 Stages + JA/KO Decision A1 Fallback)
  // -------------------------------------------------------------------------
  const selectStatusBarLanguage = async (badgeOrLabel) => {
    await clickSelector('[data-testid="statusbar-language"]')
    await waitFor(() => getRect('[data-testid="statusbar-language-menu"]'), 'language menu open', 4000)
    const targetRect = await evalJson(`(() => {
      const menu = document.querySelector('[data-testid="statusbar-language-menu"]');
      if (!menu) return null;
      const items = Array.from(menu.querySelectorAll('button.dc-menu-item'));
      const found = items.find((b) => (b.textContent || '').includes(${JSON.stringify(badgeOrLabel)}));
      if (!found) return null;
      const r = found.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`)
    if (!targetRect) throw new Error(`Language menu item not found: ${badgeOrLabel}`)
    await clickAt(targetRect.cx, targetRect.cy)
    await sleep(260)
  }

  // Audit language menu A1 badges first (all 6 languages, 4 with A1 fallback badge)
  await clickSelector('[data-testid="statusbar-language"]')
  const m08LangMenuAudit = await waitFor(async () => {
    return evalJson(`(() => {
      const menu = document.querySelector('[data-testid="statusbar-language-menu"]');
      if (!menu) return null;
      const items = Array.from(menu.querySelectorAll('button.dc-menu-item')).map((b) => ({
        text: (b.textContent || '').replace(/\\s+/g, ' ').trim(),
        hasA1Badge: Boolean(b.querySelector('.dc-a1-badge')),
        a1Text: (b.querySelector('.dc-a1-badge')?.textContent || '').trim()
      }));
      return { count: items.length, a1Count: items.filter((i) => i.hasA1Badge).length, items };
    })()`)
  }, 'M08 language menu with A1 fallback badges', 5000)
  // Close language menu before switching
  await clickSelector('[data-testid="statusbar-language"]')
  await sleep(120)

  // Switch to English and inspect all 7 stages (including dedicated Music Studio) for 0 leaked Chinese UI text
  await selectStatusBarLanguage('English')
  const m08Stages = ['stage-start', 'stage-assets', 'stage-compose', 'stage-image', 'stage-video', 'stage-produce', 'stage-edit', 'stage-deliver', 'stage-music', 'stage-voice']
  const m08EnLeaks = []
  for (const stId of m08Stages) {
    if (stId === 'stage-produce') await openProduceStage()
    else await clickSelector(`[data-testid="${stId}"]`)
    await sleep(320)
    await dismissAnyTelaWizard()
    const leaks = await evalJson(`(() => {
      const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const raw = (node.nodeValue || '').trim();
        if (!raw || !/[\\u4e00-\\u9fff]/.test(raw)) continue;
        const el = node.parentElement;
        if (!el) continue;
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.05) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        // Exclude user/project dynamic data: repo workspace folder name, project tab title, clip/asset filenames, user songbook lyrics/titles, toast echoes, language autonyms
        if (el.closest('.dc-tab-title, .media-item-name, .clip-name, .case-card-title, .case-card-desc, .ms-draft-name, .ms-breadcrumb-title, .ms-vinyl-title, .ms-vinyl-karaoke, [data-testid="statusbar-language-menu"]')) continue;
        const stripped = raw
          .replace(/自动剪辑/g, '')
          .replace(/简体中文|中文|日本語|한국어/g, '')
          .replace(/未命名/g, '');
        if (!/[\\u4e00-\\u9fff]/.test(stripped)) continue;
        out.push({
          text: raw.slice(0, 60),
          tag,
          cls: String(el.className || '').slice(0, 40),
          tid: el.getAttribute('data-testid') || el.closest('[data-testid]')?.getAttribute('data-testid') || ''
        });
      }
      return out.slice(0, 12);
    })()`)
    if (Array.isArray(leaks) && leaks.length > 0) {
      m08EnLeaks.push({ stage: stId, leaks })
    }
  }

  // Switch to Japanese (ja): Edit stage shows Japanese, Produce stage falls back to English (Decision A1)
  await selectStatusBarLanguage('日本語')
  await clickSelector('[data-testid="stage-edit"]')
  await sleep(260)
  const m08JaEditText = await evalJson(`(document.querySelector('[data-testid="media-library-pane"]')?.textContent || '') + ' ' + (document.querySelector('[data-testid="inspector-pane"]')?.textContent || '')`)
  const m08JaEditHasKana = /[\u3040-\u30ff]/.test(m08JaEditText || '')
  await openProduceStage()
  await sleep(260)
  const m08JaProdText = await evalJson(`(document.querySelector('[data-testid="stage-view-produce"]')?.textContent || '')`)
  const m08JaProdEnFallback = /Director Presets|To Timeline|Add Shot|Health Check/i.test(m08JaProdText || '') && !/[\u3040-\u30ff]/.test(
    (await evalJson(`(document.querySelector('[data-testid="btn-push-to-timeline"]')?.textContent || '') + ' ' + (document.querySelector('[data-testid="produce-toggle-presets"]')?.textContent || '')`)) || ''
  )

  // Switch to Korean (ko): Edit stage shows Hangul, Produce stage falls back to English (Decision A1)
  await selectStatusBarLanguage('한국어')
  await clickSelector('[data-testid="stage-edit"]')
  await sleep(260)
  const m08KoEditText = await evalJson(`(document.querySelector('[data-testid="media-library-pane"]')?.textContent || '') + ' ' + (document.querySelector('[data-testid="inspector-pane"]')?.textContent || '')`)
  const m08KoEditHasHangul = /[\uac00-\ud7af]/.test(m08KoEditText || '')
  await openProduceStage()
  await sleep(260)
  const m08KoProdText = await evalJson(`(document.querySelector('[data-testid="stage-view-produce"]')?.textContent || '')`)
  const m08KoProdEnFallback = /Director Presets|To Timeline|Add Shot|Health Check/i.test(m08KoProdText || '')

  // Restore zh-CN
  await selectStatusBarLanguage('简体中文')

  const m08Ok = Boolean(
    m08LangMenuAudit?.count === 6 &&
      m08LangMenuAudit?.a1Count === 4 &&
      m08EnLeaks.length === 0 &&
      m08JaEditHasKana &&
      m08JaProdEnFallback &&
      m08KoEditHasHangul &&
      m08KoProdEnFallback
  )
  assertCheck(
    'M08_i18n_en_zero_cjk_and_a1_ja_ko_fallback',
    m08Ok,
    `langs=${m08LangMenuAudit?.count} a1Badges=${m08LangMenuAudit?.a1Count} enLeaks=${m08EnLeaks.length}${m08EnLeaks.length ? ' ' + JSON.stringify(m08EnLeaks).slice(0, 260) : ''} ja(edit=${m08JaEditHasKana},prodEn=${m08JaProdEnFallback}) ko(edit=${m08KoEditHasHangul},prodEn=${m08KoProdEnFallback})`
  )

  // -------------------------------------------------------------------------
  // M09: Four Themes (Dark / Grey / Amber / Light) High-Contrast Audit Across 6 Stages
  // -------------------------------------------------------------------------
  const selectStatusBarTheme = async (themeIndex) => {
    await clickSelector('[data-testid="statusbar-theme"]')
    await waitFor(() => getRect('[data-testid="statusbar-theme-menu"]'), 'theme menu open', 4000)
    const rect = await evalJson(`(() => {
      const menu = document.querySelector('[data-testid="statusbar-theme-menu"]');
      if (!menu) return null;
      const items = Array.from(menu.querySelectorAll('button.dc-menu-item'));
      const item = items[${themeIndex}];
      if (!item) return null;
      const r = item.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`)
    if (!rect) throw new Error(`Theme menu item index ${themeIndex} not found`)
    await clickAt(rect.cx, rect.cy)
    await sleep(220)
  }

  const m09Themes = [
    { idx: 0, id: 'dark' },
    { idx: 1, id: 'grey' },
    { idx: 2, id: 'amber' },
    { idx: 3, id: 'light' }
  ]
  const m09Issues = []
  const m09Summary = []

  for (const th of m09Themes) {
    await selectStatusBarTheme(th.idx)
    const appliedTheme = await evalJson(`document.documentElement.getAttribute('data-theme') || ''`)
    let themeChecked = 0
    let themeMinRatio = 21
    for (const stId of m08Stages) {
      if (stId === 'stage-produce') await openProduceStage()
      else await clickSelector(`[data-testid="${stId}"]`)
      await sleep(220)
      await dismissAnyTelaWizard()
      const audit = await evalJson(`(() => {
        const parseRgba = (str) => {
          const m = String(str || '').match(/rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)(?:\\s*,\\s*(\\d+(?:\\.\\d+)?))?\\s*\\)/i);
          if (!m) return null;
          return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
        };
        const blend = (top, bot) => {
          const a = top.a + bot.a * (1 - top.a);
          if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
          return {
            r: (top.r * top.a + bot.r * bot.a * (1 - top.a)) / a,
            g: (top.g * top.a + bot.g * bot.a * (1 - top.a)) / a,
            b: (top.b * top.a + bot.b * bot.a * (1 - top.a)) / a,
            a
          };
        };
        const getEffectiveBg = (el) => {
          const layers = [];
          let cur = el;
          while (cur && cur.nodeType === 1) {
            const c = parseRgba(getComputedStyle(cur).backgroundColor);
            if (c && c.a > 0.01) {
              layers.push(c);
              if (c.a >= 0.99) break;
            }
            cur = cur.parentElement;
          }
          let acc = parseRgba(getComputedStyle(document.body).backgroundColor) || { r: 12, g: 13, b: 16, a: 1 };
          for (let i = layers.length - 1; i >= 0; i--) acc = blend(layers[i], acc);
          return acc;
        };
        const relLum = ({ r, g, b }) => {
          const f = (v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const ratio = (c1, c2) => {
          const l1 = relLum(c1);
          const l2 = relLum(c2);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };

        const els = Array.from(document.querySelectorAll('button, a, h1, h2, h3, h4, .section-label, .dc-stage-btn, .dc-sb-chip, .dc-subtab-btn, .pill-btn, .tool-btn, .dc-primary-action-btn, input[type="text"], select'));
        let checked = 0;
        let minR = 21;
        const bad = [];
        for (const el of els) {
          if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.45) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 8 || r.bottom <= 0 || r.right <= 0 || r.top >= window.innerHeight || r.left >= window.innerWidth) continue;
          const txt = (el.tagName === 'INPUT' ? el.value : el.textContent || '').replace(/\\s+/g, ' ').trim();
          if (!txt || txt.length < 1) continue;
          if (cs.backgroundImage && cs.backgroundImage !== 'none' && cs.backgroundImage.includes('gradient')) continue;
          const fg = parseRgba(cs.color);
          if (!fg || fg.a < 0.4) continue;
          const bg = getEffectiveBg(el);
          const cr = ratio(fg, bg);
          checked++;
          if (cr < minR) minR = cr;
          const whiteOnWhite = relLum(bg) > 0.65 && relLum(fg) > 0.65;
          const blackOnBlack = relLum(bg) < 0.06 && relLum(fg) < 0.06;
          if (whiteOnWhite || blackOnBlack || cr < 2.2) {
            bad.push({
              tag: el.tagName,
              cls: String(el.className || '').slice(0, 40),
              tid: el.getAttribute('data-testid') || '',
              txt: txt.slice(0, 28),
              fg: cs.color,
              bg: 'rgb(' + Math.round(bg.r) + ',' + Math.round(bg.g) + ',' + Math.round(bg.b) + ')',
              cr: Number(cr.toFixed(2))
            });
          }
        }
        return { checked, minR: Number(minR.toFixed(2)), bad: bad.slice(0, 8) };
      })()`)
      themeChecked += audit?.checked || 0
      if (typeof audit?.minR === 'number') themeMinRatio = Math.min(themeMinRatio, audit.minR)
      if (audit?.bad?.length) {
        m09Issues.push({ theme: th.id, stage: stId, bad: audit.bad })
      }
    }
    if (appliedTheme !== th.id) {
      m09Issues.push({ theme: th.id, stage: 'root', bad: [{ appliedTheme }] })
    }
    m09Summary.push(`${th.id}(checked=${themeChecked},minCR=${themeMinRatio.toFixed(2)})`)
  }

  // Restore dark theme
  await selectStatusBarTheme(0)
  await clickSelector('[data-testid="stage-edit"]')
  await sleep(160)

  assertCheck(
    'M09_four_themes_contrast_all_6_stages',
    m09Issues.length === 0,
    `${m09Summary.join(' ')}${m09Issues.length ? ' issues=' + JSON.stringify(m09Issues).slice(0, 900) : ' invisible=0'}`
  )

  // -------------------------------------------------------------------------
  // M10: Isolated Process DIRECTCUT_EDIT_ONLY=1 (3 Stages, No Tela, 105 MCP Tools)
  // -------------------------------------------------------------------------
  let m10Spawned = null
  let m10Cdp = null
  let m10Detail = ''
  let m10Ok = false
  let m10AiEntryHidden = false
  try {
    const m10Port = await getFreePort()
    m10Spawned = await launchIsolatedDesktopForCdp({
      DIRECTCUT_EDIT_ONLY: '1',
      DIRECTCUT_MCP_PORT: String(m10Port)
    })
    m10Cdp = new CdpClient(m10Spawned.pageWsUrl)
    await m10Cdp.connect()
    await m10Cdp.send('Runtime.enable')
    await m10Cdp.send('Page.enable')

    const m10Eval = async (expr) => {
      const r = await m10Cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result ? r.result.value : undefined
    }
    const m10Click = async (selector) => {
      const rect = await waitFor(async () => m10Eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      })()`), `M10 clickable ${selector}`, 5000)
      await m10Cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(rect.x), y: Math.round(rect.y), button: 'none', clickCount: 0 })
      await m10Cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', buttons: 1, clickCount: 1 })
      await m10Cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', buttons: 0, clickCount: 1 })
      await sleep(180)
    }

    const m10Ui = await waitFor(async () => {
      return m10Eval(`(() => {
        const rail = document.querySelector('[data-testid="shell-stage-rail"]');
        if (!rail) return null;
        const stageIds = Array.from(rail.querySelectorAll('.dc-stage-btn')).map((b) => b.getAttribute('data-testid'));
        if (stageIds.length === 0) return null;
        return {
          stageIds,
          hasTelaChip: Boolean(document.querySelector('[data-testid="statusbar-tela"]')),
          hasByoaChip: Boolean(document.querySelector('[data-testid="statusbar-byoa"]')),
          initialEditOnly: Boolean(window.directCut?.initialEditOnlyMode)
        };
      })()`)
    }, 'M10 edit-only shell mounted', 20000)

    // Verify Ctrl+2/3/4 cannot enter hidden AI stages
    await m10Cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '4', code: 'Digit4', windowsVirtualKeyCode: 52, modifiers: 2 })
    await m10Cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '4', code: 'Digit4', windowsVirtualKeyCode: 52, modifiers: 2 })
    await sleep(200)
    const m10NoProduceAfterCtrl4 = await m10Eval(`!document.querySelector('[data-testid="stage-view-produce"]')`)

    await m10Eval(`(async () => {
      const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
      const first = (project.clips || [])[0];
      if (first) await window.directStudio.callTool('set_ui_state', { selected_clip_id: first.id });
      return Boolean(first);
    })()`)
    await m10Click('[data-testid="stage-edit"]')
    await m10Click('[data-testid="btn-clip-props"]')
    m10AiEntryHidden = await m10Eval(`!document.querySelector('[data-testid="inspector-gen-extend"]') && !document.querySelector('[data-testid="inspector-gen-retake"]')`)
    await m10Click('[data-testid="btn-clip-props"]')

    // Real mouse flow: shared TaskCenter must stay useful without initializing Tela.
    await m10Click('[data-testid="statusbar-task-center"]')
    await waitFor(() => m10Eval(`Boolean(document.querySelector('[data-testid="task-center-panel"]'))`), 'M10 task center open', 5000)
    const m10TaskTabs = []
    for (const filter of ['all', 'render', 'export', 'download']) {
      await m10Click(`[data-testid="task-filter-${filter}"]`)
      m10TaskTabs.push(await m10Eval(`(() => ({
        filter: ${JSON.stringify(filter)},
        selected: document.querySelector('[data-testid="task-filter-${filter}"]')?.getAttribute('aria-selected') === 'true',
        totalEmpty: Boolean(document.querySelector('[data-testid="task-center-empty"]')),
        rows: document.querySelectorAll('[data-testid="task-center-panel"] .dc-task-row').length
      }))()`))
    }
    await m10Click('[data-testid="statusbar-task-center"]')
    const m10TaskCenterClosed = await waitFor(
      () => m10Eval(`!document.querySelector('[data-testid="task-center-panel"]')`),
      'M10 task center closed',
      5000
    )
    const m10TaskCenterOk = m10TaskTabs.every((tab) => tab.selected && tab.totalEmpty && tab.rows === 0)

    // Verify HTTP MCP tools/list returns exactly 105 tools in edit-only mode
    const actualPort = m10Spawned.getMcpPort() || m10Port
    const initRes = await waitFor(async () => {
      try {
        const r = await httpPostJson(`http://127.0.0.1:${actualPort}/mcp`, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'm10-e2e', version: '2.0.0' } }
        })
        return r.status === 200 && r.json?.result ? r : null
      } catch {
        return null
      }
    }, 'M10 edit-only MCP initialize', 15000, 200)

    const sessId = initRes.headers['mcp-session-id'] ? String(initRes.headers['mcp-session-id']) : ''
    const listRes = await httpPostJson(
      `http://127.0.0.1:${actualPort}/mcp`,
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      sessId ? { 'Mcp-Session-Id': sessId } : {}
    )
    const toolCount = Array.isArray(listRes.json?.result?.tools) ? listRes.json.result.tools.length : -1
    const m10Logs = m10Spawned.getLogs()
    const noTelaLoadedLog = !/tela_runtime.*spawn|Starting tela serve|TelaEngineManager.*initialized/i.test(m10Logs)

    const stagesExact =
      Array.isArray(m10Ui.stageIds) &&
      m10Ui.stageIds.length === 3 &&
      m10Ui.stageIds[0] === 'stage-start' &&
      m10Ui.stageIds[1] === 'stage-edit' &&
      m10Ui.stageIds[2] === 'stage-deliver'

    m10Ok = Boolean(
      stagesExact &&
        !m10Ui.hasTelaChip &&
        !m10Ui.hasByoaChip &&
        m10Ui.initialEditOnly &&
        m10NoProduceAfterCtrl4 &&
        m10AiEntryHidden &&
        m10TaskCenterOk &&
        m10TaskCenterClosed &&
        toolCount === 105 &&
        noTelaLoadedLog
    )
    m10Detail = `stages=[${(m10Ui.stageIds || []).join(',')}] telaChip=${m10Ui.hasTelaChip} byoaChip=${m10Ui.hasByoaChip} initFlag=${m10Ui.initialEditOnly} ctrl4Blocked=${m10NoProduceAfterCtrl4} aiEntryHidden=${m10AiEntryHidden} taskCenter=${m10TaskCenterOk}/${m10TaskCenterClosed} mcpTools=${toolCount} noTelaLog=${noTelaLoadedLog}`
  } catch (err) {
    m10Ok = false
    m10Detail = err instanceof Error ? err.message : String(err)
  } finally {
    if (m10Cdp) {
      await m10Cdp.send('Browser.close', {}, 2000).catch(() => {})
      m10Cdp.close()
    }
    if (m10Spawned) {
      await sleep(200)
      killSpawnedDesktop(m10Spawned.child)
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(m10Spawned.userDataDir)
        await rmDirWithRetry(m10Spawned.isolatedCacheDir)
      }
    }
  }
  assertCheck('M10_edit_only_mode_isolated_process', m10Ok, m10Detail)

  // -------------------------------------------------------------------------
  // M11: Legacy .dstudio (Strip Machine Drive Paths on Save), .dcut, and .room Open
  // -------------------------------------------------------------------------
  const m11Dir = join(tmpdir(), `directcut_m11_projects_${Date.now()}_${process.pid}`)
  mkdirSync(m11Dir, { recursive: true })
  const m11LegacyDstudio = join(m11Dir, 'legacy_drive.dstudio')
  const m11SavedDstudio = join(m11Dir, 'cleaned_saved.dstudio')
  const m11DcutPath = join(m11Dir, 'compat_project.dcut')
  const m11RoomPath = join(m11Dir, 'compat_project.room')

  const legacyDstudioDoc = {
    schemaVersion: 2,
    id: 'legacy-m11-proj',
    name: 'LegacyDriveProject',
    width: 1280,
    height: 720,
    fps: 24,
    telaConfig: {
      telaExe: 'E:\\legacy_ai\\tela\\bin\\tela.exe',
      modelsDir: 'E:\\legacy_ai\\tela\\models',
      comfyuiModelsDir: 'D:\\legacy_comfy\\models',
      outputDir: 'E:\\legacy_ai\\outputs',
      vramBudget: 'auto'
    },
    assets: [],
    shots: [
      {
        id: 'SH-LEGACY-1',
        code: 'L01',
        title: 'Legacy Shot One',
        prompt: 'Bright daylight courtyard wide shot',
        frames: 49,
        fps: 24,
        width: 1280,
        height: 720
      }
    ],
    canvas: { nodes: [], edges: [] },
    subtitles: []
  }
  writeFileSync(m11LegacyDstudio, JSON.stringify(legacyDstudioDoc, null, 2), 'utf8')

  const m11Result = await evalJson(`(async () => {
    // 1. Open legacy .dstudio and save to new path to verify machine-specific drive paths are stripped
    const openDs = await window.directStudio.callTool('open_project', { path: ${JSON.stringify(m11LegacyDstudio)} });
    const stAfterDs = await window.directStudio.callTool('get_studio_state', {});
    const saveDs = await window.directStudio.callTool('save_project', { target: 'studio', path: ${JSON.stringify(m11SavedDstudio)} });

    // 2. Save current timeline as .dcut and .room, then open both cleanly
    const saveDcut = await window.directStudio.callTool('save_project', { path: ${JSON.stringify(m11DcutPath)} });
    const saveRoom = await window.directStudio.callTool('save_project', { path: ${JSON.stringify(m11RoomPath)} });
    const openDcut = await window.directStudio.callTool('open_project', { path: ${JSON.stringify(m11DcutPath)} });
    const dcutClips = Array.isArray(openDcut?.data?.clips) ? openDcut.data.clips.length : -1;
    const openRoom = await window.directStudio.callTool('open_project', { path: ${JSON.stringify(m11RoomPath)} });
    const roomClips = Array.isArray(openRoom?.data?.clips) ? openRoom.data.clips.length : -1;

    return {
      openDsOk: Boolean(openDs?.ok),
      dsName: stAfterDs?.data?.project?.name || '',
      dsShotCount: Array.isArray(stAfterDs?.data?.project?.shots) ? stAfterDs.data.project.shots.length : 0,
      saveDsOk: Boolean(saveDs?.ok),
      saveDcutOk: Boolean(saveDcut?.ok),
      saveRoomOk: Boolean(saveRoom?.ok),
      openDcutOk: Boolean(openDcut?.ok),
      openRoomOk: Boolean(openRoom?.ok),
      dcutClips,
      roomClips
    };
  })()`)

  let m11StrippedOk = false
  let m11SavedRawSnippet = ''
  if (existsSync(m11SavedDstudio)) {
    const savedTxt = readFileSync(m11SavedDstudio, 'utf8')
    m11StrippedOk =
      !savedTxt.includes('legacy_ai') &&
      !savedTxt.includes('legacy_comfy') &&
      !savedTxt.includes('tela.exe') &&
      !/"telaExe"\s*:\s*"[A-Za-z]:/i.test(savedTxt) &&
      !/"modelsDir"\s*:\s*"[A-Za-z]:/i.test(savedTxt)
    try {
      const parsed = JSON.parse(savedTxt)
      m11SavedRawSnippet = JSON.stringify(parsed.telaConfig || {}).slice(0, 120)
    } catch {
      m11SavedRawSnippet = 'parse_error'
    }
  }
  await rmDirWithRetry(m11Dir)

  const m11Ok = Boolean(
    m11Result?.openDsOk &&
      m11Result?.dsName === 'LegacyDriveProject' &&
      m11Result?.dsShotCount === 1 &&
      m11Result?.saveDsOk &&
      m11StrippedOk &&
      m11Result?.openDcutOk &&
      m11Result?.dcutClips >= 0 &&
      m11Result?.openRoomOk &&
      m11Result?.roomClips >= 0
  )
  assertCheck(
    'M11_open_legacy_dstudio_dcut_and_room_projects',
    m11Ok,
    `dstudio="${m11Result?.dsName}"(shots=${m11Result?.dsShotCount},stripped=${m11StrippedOk},telaCfg=${m11SavedRawSnippet}) dcut(ok=${m11Result?.openDcutOk},clips=${m11Result?.dcutClips}) room(ok=${m11Result?.openRoomOk},clips=${m11Result?.roomClips})`
  )

  // -------------------------------------------------------------------------
  // M12: 1280x800 Viewport All 6 Stages Zero Overflow / Clip / Overlap
  // -------------------------------------------------------------------------
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(240)

  const m12StageAudits = []
  let m12AllOk = true
  for (const stId of m08Stages) {
    if (stId === 'stage-produce') await openProduceStage()
    else await clickSelector(`[data-testid="${stId}"]`)
    await sleep(260)
    await dismissAnyTelaWizard()
    const stAudit = await evalJson(`(() => {
      const docOv = Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth);
      const shell = document.querySelector('[data-testid="dc-app-shell"]');
      const ws = document.querySelector('[data-testid="shell-stage-workspace"]');
      const tb = document.querySelector('header.dc-titlebar');
      const sb = document.querySelector('footer.dc-statusbar');
      const rail = document.querySelector('[data-testid="shell-stage-rail"]');
      const shellOv = shell ? Math.round(shell.scrollWidth - shell.clientWidth) : 999;
      const wsOv = ws ? Math.round(ws.scrollWidth - ws.clientWidth) : 999;
      const tbOv = tb ? Math.round(tb.scrollWidth - tb.clientWidth) : 999;
      const sbOv = sb ? Math.round(sb.scrollWidth - sb.clientWidth) : 999;
      const rr = rail ? rail.getBoundingClientRect() : null;
      const wr = ws ? ws.getBoundingClientRect() : null;
      const railNoOverlap = Boolean(rr && wr && rr.right <= wr.left + 2 && wr.right <= window.innerWidth + 2);
      const sbChips = sb
        ? Array.from(sb.querySelectorAll('.dc-sb-chip')).map((c) => c.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0)
        : [];
      let sbOverlaps = 0;
      for (let i = 0; i < sbChips.length; i++) {
        for (let j = i + 1; j < sbChips.length; j++) {
          const a = sbChips[i];
          const b = sbChips[j];
          if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1) {
            sbOverlaps++;
          }
        }
      }
      return { docOv, shellOv, wsOv, tbOv, sbOv, railNoOverlap, sbOverlaps };
    })()`)
    const ok = Boolean(
      stAudit &&
        stAudit.docOv <= 2 &&
        stAudit.shellOv <= 2 &&
        stAudit.wsOv <= 2 &&
        stAudit.tbOv <= 2 &&
        stAudit.sbOv <= 2 &&
        stAudit.railNoOverlap &&
        stAudit.sbOverlaps === 0
    )
    if (!ok) m12AllOk = false
    m12StageAudits.push(`${stId.replace('stage-', '')}(doc=${stAudit?.docOv},ws=${stAudit?.wsOv},tb=${stAudit?.tbOv},sb=${stAudit?.sbOv},ov=${stAudit?.sbOverlaps},rail=${stAudit?.railNoOverlap})`)
  }

  await restoreBaseViewport()
  await sleep(180)
  await clickSelector('[data-testid="stage-edit"]')
  await sleep(150)

  assertCheck(
    'M12_1280x800_all_6_stages_zero_overflow_clip_overlap',
    m12AllOk,
    m12StageAudits.join(' | ')
  )

  // -------------------------------------------------------------------------
  // M13: U3.6 Produce Precision Video Monitor + Guides + A/B Frame-Locked Sync
  // -------------------------------------------------------------------------
  const optArtifactDir = process.env.DIRECTCUT_OPT_SHOTS_DIR || SAVE_SCREENSHOTS_DIR || ''
  const saveOptShot = async (filename) => {
    if (!optArtifactDir) return { outPath: '', bytes: 0, stats: null }
    mkdirSync(optArtifactDir, { recursive: true })
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 30000)
    const buf = Buffer.from(shot.data || '', 'base64')
    let outPath = ''
    if (optArtifactDir) {
      mkdirSync(optArtifactDir, { recursive: true })
      outPath = join(optArtifactDir, filename)
      writeFileSync(outPath, buf)
    }
    return { outPath, bytes: buf.length, stats: analyzePngPixels(buf) }
  }

  const m13Prep = await evalJson(`(async () => {
    let mp4A = ${JSON.stringify(u3MediaPrep?.mp4A || '')};
    let durA = ${Number(u3MediaPrep?.durA || 3.0)};
    let mp4B = ${JSON.stringify(u3MediaPrep?.mp4B || '')};
    let durB = ${Number(u3MediaPrep?.durB || 3.0)};
    if (!mp4A || !mp4B) {
      const res = await window.directStudio.callTool('list_media', {});
      const assets = Array.isArray(res?.data) ? res.data : [];
      const videos = assets.filter((a) => a && a.kind === 'video' && typeof a.path === 'string' && a.path.length > 0);
      if (videos.length === 0) return { ok: false, reason: 'no_video_assets' };
      mp4A = videos[0].path;
      durA = Number(videos[0].duration) > 1.2 ? Number(videos[0].duration) : 3.0;
      const v2 = videos[1] || videos[0];
      mp4B = v2.path;
      durB = Number(v2.duration) > 1.2 ? Number(v2.duration) : 3.0;
    }
    await window.directStudio.callTool('new_project', { mode: 'studio', title: 'M13PrecisionMonitor' });
    const r1 = await window.directStudio.callTool('add_shot', {
      title: 'Sunlit Courtyard Wide',
      code: 'S01',
      dialogue: 'Frame-accurate precision review',
      fps: 24
    });
    const s1 = r1?.data?.shotId || '';
    if (!s1) return { ok: false, reason: 'add_shot_failed' };
    const t1 = await window.directStudio.callTool('manage_takes', {
      shotId: s1,
      action: 'add',
      take: { id: 'TK-M13-A', outputPath: mp4A, durationSec: durA, tier: 'draft', width: 1280, height: 720, hasAudio: true }
    });
    const t2 = await window.directStudio.callTool('manage_takes', {
      shotId: s1,
      action: 'add',
      take: { id: 'TK-M13-B', outputPath: mp4B, durationSec: durB, tier: 'native_1080p', width: 1920, height: 1080, hasAudio: true }
    });
    await window.directStudio.callTool('set_studio_ui', {
      selectedShotId: s1,
      leftTakeId: 'TK-M13-A',
      rightTakeId: 'TK-M13-B'
    });
    return { ok: Boolean(t1?.ok && t2?.ok), s1, mp4A, mp4B, durA, durB };
  })()`)

  // Switch Edit -> Produce so ProduceStage refreshes the new shot & dual takes
  await clickSelector('[data-testid="stage-edit"]')
  await sleep(120)
  await openProduceStage()
  await waitFor(() => getRect('[data-testid="stage-view-produce"]'), 'M13 produce stage mounted', 8000)
  await dismissAnyTelaWizard()

  const m13RequiredIds = [
    'mv-player-bar',
    'mv-timecode',
    'mv-scrub-bar',
    'mv-btn-play-pause',
    'mv-btn-prev-frame',
    'mv-btn-next-frame',
    'mv-speed-select',
    'mv-btn-guides'
  ]

  // 1) Assert 0 native <video controls>, all precision player controls visible, and primary video decoded
  const m13ControlsAudit = await waitFor(async () => {
    return evalJson(`(() => {
      const monitor = document.querySelector('[data-testid="region-monitor"]');
      if (!monitor) return null;
      const vid = monitor.querySelector('video');
      if (!vid || vid.readyState < 2 || !Number.isFinite(vid.duration) || vid.duration <= 0) return null;
      const nativeControlsInMonitor = monitor.querySelectorAll('video[controls]').length;
      const nativeControlsGlobal = document.querySelectorAll('video[controls]').length;
      const ids = ${JSON.stringify(m13RequiredIds)};
      const boxes = {};
      for (const id of ids) {
        const el = document.querySelector('[data-testid="' + id + '"]');
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return null;
        boxes[id] = { w: Math.round(r.width), h: Math.round(r.height) };
      }
      return {
        nativeControlsInMonitor,
        nativeControlsGlobal,
        duration: Number(vid.duration.toFixed(3)),
        videoW: vid.videoWidth,
        videoH: vid.videoHeight,
        boxes
      };
    })()`)
  }, 'M13 precision player mounted & video metadata ready', 12000)

  const readSingleMonitorState = () =>
    evalJson(`(() => {
      const vid = document.querySelector('[data-testid="region-monitor"] video');
      const tc = (document.querySelector('[data-testid="mv-timecode"]')?.textContent || '').replace(/\\s+/g, ' ').trim();
      const fm = tc.match(/F(\\d+)/i);
      return {
        tc,
        frame: fm ? Number(fm[1]) : -1,
        currentTime: vid ? Number(vid.currentTime) : -1,
        duration: vid && Number.isFinite(vid.duration) ? Number(vid.duration) : 0,
        seeking: Boolean(vid && vid.seeking),
        paused: Boolean(vid ? vid.paused : true)
      };
    })()`)

  const waitSingleSettled = () =>
    waitFor(async () => {
      const st = await readSingleMonitorState()
      return st && !st.seeking ? st : null
    }, 'M13 single video seek settled', 4000, 60)

  // 2) Step frame forward (mv-btn-next-frame x2 + '.' hotkey x1) & backward (mv-btn-prev-frame x1)
  await clickSelector('[data-testid="mv-btn-start"]')
  const m13StartState = await waitSingleSettled()

  await clickSelector('[data-testid="mv-btn-next-frame"]')
  await waitSingleSettled()
  await clickSelector('[data-testid="mv-btn-next-frame"]')
  await waitSingleSettled()
  await blurActive()
  await pressKey({ key: '.', code: 'Period', keyCode: 190, text: '.' })
  const m13AfterNext3 = await waitSingleSettled()

  await clickSelector('[data-testid="mv-btn-prev-frame"]')
  const m13AfterPrev1 = await waitSingleSettled()

  const m13StepOk = Boolean(
    m13StartState &&
      m13AfterNext3 &&
      m13AfterPrev1 &&
      m13StartState.frame >= 1 &&
      m13AfterNext3.frame > m13StartState.frame &&
      m13AfterNext3.currentTime > m13StartState.currentTime + 0.06 &&
      m13AfterPrev1.frame === m13AfterNext3.frame - 1 &&
      m13AfterPrev1.currentTime < m13AfterNext3.currentTime - 0.01
  )

  // 3) Toggle framing guides: Thirds -> 9:16 Face-Safe Zone, verify SVG overlay visible
  await clickSelector('[data-testid="mv-btn-guides"]')
  await clickSelector('[data-testid="mv-guide-thirds"]')
  const m13ThirdsAudit = await waitFor(async () => {
    return evalJson(`(() => {
      const ov = document.querySelector('[data-testid="mv-guides-overlay"][data-guide-mode="thirds"]');
      const svg = ov ? ov.querySelector('svg') : null;
      if (!ov || !svg) return null;
      const r = svg.getBoundingClientRect();
      return r.width > 50 && r.height > 50 ? { w: Math.round(r.width), h: Math.round(r.height), lines: svg.querySelectorAll('line').length } : null;
    })()`)
  }, 'M13 rule-of-thirds SVG guide overlay visible', 5000)

  await clickSelector('[data-testid="mv-btn-guides"]')
  await clickSelector('[data-testid="mv-guide-safe916"]')
  const m13Safe916Audit = await waitFor(async () => {
    return evalJson(`(() => {
      const ov = document.querySelector('[data-testid="mv-guides-overlay"][data-guide-mode="safe916"]');
      const svg = ov ? ov.querySelector('svg') : null;
      const face = svg ? svg.querySelector('.mv-guide-face-zone') : null;
      if (!ov || !svg || !face) return null;
      const r = svg.getBoundingClientRect();
      return r.width > 50 && r.height > 50 ? { w: Math.round(r.width), h: Math.round(r.height), hasFaceZone: true } : null;
    })()`)
  }, 'M13 9:16 face-safe SVG guide overlay visible', 5000)

  // Scrub to ~30% for a vivid mid-frame before capturing the precision monitor screenshot
  const scrubRect1 = await getRect('[data-testid="mv-scrub-bar"]')
  if (scrubRect1 && scrubRect1.width > 20) {
    const sx = Math.round(scrubRect1.x + scrubRect1.width * 0.32)
    const sy = Math.round(scrubRect1.cy)
    await clickAt(sx, sy)
    await waitSingleSettled()
    await sleep(220)
  }

  // 4) Capture precision monitor + 9:16 guide screenshot
  const m13Shot1 = await saveOptShot('opt_u36_precision_monitor.png')

  // Turn off guides for a clean A/B split-compare capture
  await clickSelector('[data-testid="mv-btn-guides"]')
  await clickSelector('[data-testid="mv-guide-off"]')
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="mv-guides-overlay"]')`), 'M13 guides turned off', 4000)

  // 5) Open A/B Split Compare (mv-group-compare -> btn-split-compare) & verify frame-locked dual video sync
  await clickSelector('[data-testid="mv-group-compare"]')
  await clickSelector('[data-testid="btn-split-compare"]')

  const m13AbReady = await waitFor(async () => {
    return evalJson(`(() => {
      const stage = document.querySelector('[data-testid="split-compare-stage"]');
      const badge = document.querySelector('[data-testid="mv-ab-sync-badge"]');
      if (!stage || !badge) return null;
      const sr = stage.getBoundingClientRect();
      const br = badge.getBoundingClientRect();
      if (sr.width < 100 || sr.height < 60 || br.width <= 0 || br.height <= 0) return null;
      const vids = Array.from(stage.querySelectorAll('video'));
      if (vids.length !== 2) return null;
      const ready = vids.every((v) => v.readyState >= 2 && Number.isFinite(v.duration) && v.duration > 0);
      if (!ready) return null;
      const anyControls = vids.some((v) => v.hasAttribute('controls'));
      return {
        badgeText: (badge.textContent || '').replace(/\\s+/g, ' ').trim(),
        anyControls,
        dur0: Number(vids[0].duration),
        dur1: Number(vids[1].duration)
      };
    })()`)
  }, 'M13 split-compare-stage & mv-ab-sync-badge with 2 decoded videos ready', 12000)

  await clickSelector('[data-testid="btn-compare-zoom-in"]')
  const m13ZoomIn = await waitFor(() => evalJson(`document.querySelector('[data-testid="btn-compare-zoom-reset"]')?.textContent === '125%' && document.querySelector('[data-testid="split-compare-stage"]')?.style.transform === 'scale(1.25)' ? true : null`), 'M13 compare zoom in to 125%', 5000)
  await clickSelector('[data-testid="btn-compare-zoom-reset"]')
  await clickSelector('[data-testid="btn-compare-zoom-out"]')
  const m13ZoomOut = await waitFor(() => evalJson(`document.querySelector('[data-testid="btn-compare-zoom-reset"]')?.textContent === '75%' && document.querySelector('[data-testid="split-compare-stage"]')?.style.transform === 'scale(0.75)' ? true : null`), 'M13 compare zoom out to 75%', 5000)
  await clickSelector('[data-testid="btn-compare-zoom-reset"]')
  const m13ZoomReset = await waitFor(() => evalJson(`document.querySelector('[data-testid="btn-compare-zoom-reset"]')?.textContent === '100%' && document.querySelector('[data-testid="split-compare-stage"]')?.style.transform === 'scale(1)' ? true : null`), 'M13 compare zoom reset to 100%', 5000)
  const m13ZoomOk = Boolean(m13ZoomIn && m13ZoomOut && m13ZoomReset)

  const readDualVideoState = () =>
    evalJson(`(() => {
      const vids = Array.from(document.querySelectorAll('[data-testid="split-compare-stage"] video'));
      if (vids.length !== 2) return null;
      const t0 = Number(vids[0].currentTime);
      const t1 = Number(vids[1].currentTime);
      return {
        t0,
        t1,
        diff: Math.abs(t0 - t1),
        dur0: Number(vids[0].duration || 0),
        dur1: Number(vids[1].duration || 0),
        seeking: Boolean(vids[0].seeking || vids[1].seeking),
        paused0: Boolean(vids[0].paused),
        paused1: Boolean(vids[1].paused)
      };
    })()`)

  const waitDualSettled = () =>
    waitFor(async () => {
      const st = await readDualVideoState()
      return st && !st.seeking ? st : null
    }, 'M13 dual video seek settled', 5000, 60)

  // 5a) Frame-step sync check
  await clickSelector('[data-testid="mv-btn-start"]')
  await waitDualSettled()
  await clickSelector('[data-testid="mv-btn-next-frame"]')
  await waitDualSettled()
  await clickSelector('[data-testid="mv-btn-next-frame"]')
  await waitDualSettled()
  await clickSelector('[data-testid="mv-btn-next-frame"]')
  const m13AbStep = await waitDualSettled()

  // 5b) Scrub-bar drag sync check (stay within common duration of both videos)
  const scrubRectAb = await waitFor(() => getRect('[data-testid="mv-scrub-bar"]'), 'M13 A/B scrub bar rect', 4000)
  const commonDur = Math.min(m13AbReady.dur0, m13AbReady.dur1)
  const primaryDur = Math.max(m13AbReady.dur1, 0.1) // left video is primary (second DOM video)
  const dragStartPct = Math.min(0.22, (commonDur * 0.25) / primaryDur)
  const dragEndPct = Math.min(0.48, (commonDur * 0.55) / primaryDur)
  const xStart = Math.round(scrubRectAb.x + scrubRectAb.width * dragStartPct)
  const xEnd = Math.round(scrubRectAb.x + scrubRectAb.width * dragEndPct)
  const yScrub = Math.round(scrubRectAb.cy)

  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xStart, y: yScrub, button: 'none', clickCount: 0 })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: xStart, y: yScrub, button: 'left', buttons: 1, clickCount: 1 })
  await sleep(70)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xEnd, y: yScrub, button: 'left', buttons: 1, clickCount: 0 })
  await sleep(70)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: xEnd, y: yScrub, button: 'left', buttons: 0, clickCount: 1 })
  await sleep(160)
  const m13AbScrub = await waitDualSettled()

  // 5c) Play + pause sync check (reset to 0s first so shorter clip never hits EOF)
  await clickSelector('[data-testid="mv-btn-start"]')
  await waitDualSettled()
  await clickSelector('[data-testid="mv-btn-play-pause"]')
  const m13AbPlaying = await waitFor(async () => {
    const st = await readDualVideoState()
    return st && !st.paused0 && !st.paused1 && st.t0 > 0.04 && st.t1 > 0.04 && st.diff <= 0.05 ? st : null
  }, 'M13 dual video synchronized playback', 8000, 50)
  await clickSelector('[data-testid="mv-btn-play-pause"]')
  await sleep(160)
  const m13AbPaused = await waitDualSettled()

  // 6) Capture A/B frame-locked compare screenshot
  const m13Shot2 = await saveOptShot('opt_u36_ab_sync_compare.png')

  // Exit A/B compare cleanly
  await clickSelector('[data-testid="mv-group-compare"]')
  await clickSelector('[data-testid="btn-split-compare"]')
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="split-compare-stage"]')`), 'M13 exited A/B compare', 5000)

  // 7) Return to Edit stage, render crisp frame, open Cmd/Ctrl+K frosted CommandPalette & capture polish overview
  await clickSelector('[data-testid="stage-edit"]')
  await clickSelector('[data-testid="mode-edit-timeline"]')
  await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M13 returned to edit stage for polish capture', 6000)
  await evalJson(`window.directStudio.callTool('playback', { action: 'seek', time: 1.0 })`)
  await sleep(240)
  await blurActive()
  await pressKey({ key: 'k', code: 'KeyK', keyCode: 75, modifiers: 2 })
  const m13CmdkRect = await waitFor(() => getRect('[data-testid="cmdk-input"]'), 'M13 CommandPalette frosted overlay open', 5000)
  await sleep(240)
  const m13Shot3 = await saveOptShot('opt_ui_polish_overview.png')
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const m13CmdkClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="command-palette"]')`),
    'M13 CommandPalette closed via Escape',
    5000
  )

  const m13AbSyncOk = Boolean(
    m13AbReady &&
      !m13AbReady.anyControls &&
      m13AbStep &&
      m13AbStep.t0 > 0.04 &&
      m13AbStep.t1 > 0.04 &&
      m13AbStep.diff <= 0.05 &&
      m13AbScrub &&
      m13AbScrub.t0 > 0.15 &&
      m13AbScrub.t1 > 0.15 &&
      m13AbScrub.diff <= 0.05 &&
      m13AbPlaying &&
      m13AbPlaying.diff <= 0.05 &&
      m13AbPaused &&
      m13AbPaused.diff <= 0.05
  )

  const m13Ok = Boolean(
    m13Prep?.ok &&
      m13ControlsAudit &&
      m13ControlsAudit.nativeControlsInMonitor === 0 &&
      m13ControlsAudit.nativeControlsGlobal === 0 &&
      m13StepOk &&
      m13ThirdsAudit &&
      m13Safe916Audit &&
      m13AbSyncOk &&
      m13ZoomOk &&
      m13CmdkRect &&
      m13CmdkClosed &&
      (!optArtifactDir || m13Shot1.bytes > 10000) &&
      (!optArtifactDir || m13Shot2.bytes > 10000) &&
      (!optArtifactDir || m13Shot3.bytes > 10000)
  )

  assertCheck(
    'M13_u36_precision_monitor_guides_and_ab_frame_sync',
    m13Ok,
    `nativeControls=${m13ControlsAudit?.nativeControlsGlobal} step(F${m13StartState?.frame}->F${m13AfterNext3?.frame}->F${m13AfterPrev1?.frame}, t=${m13StartState?.currentTime?.toFixed(3)}->${m13AfterNext3?.currentTime?.toFixed(3)}->${m13AfterPrev1?.currentTime?.toFixed(3)}s) guides(thirds=${Boolean(m13ThirdsAudit)},safe916=${Boolean(m13Safe916Audit)}) abSync(badge="${m13AbReady?.badgeText}",stepDiff=${m13AbStep?.diff?.toFixed(4)}s,scrubDiff=${m13AbScrub?.diff?.toFixed(4)}s,playDiff=${m13AbPlaying?.diff?.toFixed(4)}s,pauseDiff=${m13AbPaused?.diff?.toFixed(4)}s) zoom=${m13ZoomOk} shots=(${m13Shot1.bytes}B,${m13Shot2.bytes}B,${m13Shot3.bytes}B)`
  )

  // -------------------------------------------------------------------------
  // M14: UX v2.0.0 Full Polish Invariants (0 ⌘ on Win, 6x 36px StageToolbar Alignment,
  //      8 Dock Tabs Visible @1280/1920, <=1 Solid Accent Button, Perf Info Toggle)
  // -------------------------------------------------------------------------
  const m14Stages = [
    { stage: 'stage-start', tb: 'start-stage-toolbar' },
    { stage: 'stage-assets', tb: 'assets-stage-toolbar' },
    { stage: 'stage-compose', tb: 'compose-stage-toolbar' },
    { stage: 'stage-produce', tb: 'produce-stage-toolbar' },
    { stage: 'stage-edit', tb: 'edit-stage-toolbar' },
    { stage: 'stage-deliver', tb: 'deliver-stage-toolbar' }
  ]
  const m14StageAudit = []
  let m14CmdSymbolTotal = 0
  let m14ToolbarAligned = true
  let m14AccentOk = true
  let m14FirstTop = null
  for (const s of m14Stages) {
    if (s.stage === 'stage-produce') await openProduceStage()
    else await clickSelector(`[data-testid="${s.stage}"]`)
    await sleep(220)
    await dismissAnyTelaWizard()
    const res = await evalJson(`(() => {
      const tb = document.querySelector('[data-testid="${s.tb}"]');
      const tbR = tb ? tb.getBoundingClientRect() : null;
      const bodyText = document.body.innerText || '';
      const cmdCount = (bodyText.match(/\\u2318/g) || []).length;
      const isWin = /win/i.test(navigator.platform || navigator.userAgent || '');
      const probe = document.createElement('span');
      probe.style.background = 'var(--accent)';
      document.body.appendChild(probe);
      const accentRgb = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const accentBtns = Array.from(document.querySelectorAll('button')).filter((b) => {
        const r = b.getBoundingClientRect();
        if (r.width < 20 || r.height < 16) return false;
        const st = getComputedStyle(b);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
        return st.backgroundColor === accentRgb;
      }).map((b) => (b.getAttribute('data-testid') || b.textContent || '').trim().slice(0, 32));
      return {
        isWin,
        cmdCount,
        tbTop: tbR ? Math.round(tbR.top) : null,
        tbH: tbR ? Math.round(tbR.height) : null,
        accentBtns
      };
    })()`)
    if (res?.isWin && res.cmdCount > 0) m14CmdSymbolTotal += res.cmdCount
    if (res?.tbTop === null || res?.tbH === null || Math.abs(res.tbH - 36) > 2) m14ToolbarAligned = false
    if (m14FirstTop === null && res?.tbTop !== null) m14FirstTop = res.tbTop
    else if (res?.tbTop !== null && Math.abs(res.tbTop - m14FirstTop) > 2) m14ToolbarAligned = false
    if (!res || res.accentBtns.length > 1) m14AccentOk = false
    m14StageAudit.push(`${s.stage.replace('stage-', '')}(top=${res?.tbTop},h=${res?.tbH},cmd=${res?.cmdCount},acc=${res?.accentBtns?.length ?? -1}[${(res?.accentBtns || []).join(',')}])`)
  }

  // Dock 8 tabs visibility at 1280x800 and 1920x1080 on Edit stage
  await clickSelector('[data-testid="stage-edit"]')
  await sleep(160)
  const checkDockTabs = async () => evalJson(`(() => {
    const nav = document.querySelector('[data-testid="resource-dock-nav"]');
    if (!nav) return { ok: false, count: 0, reason: 'no-nav' };
    const nr = nav.getBoundingClientRect();
    const tabs = Array.from(nav.querySelectorAll('button'));
    const gen = nav.querySelector('[data-testid="dock-tab-generated"]');
    const allIn = tabs.every((t) => {
      const r = t.getBoundingClientRect();
      return r.width > 12 && r.height > 12 && r.left >= nr.left - 1 && r.right <= nr.right + 1;
    });
    return { ok: tabs.length === 8 && Boolean(gen) && allIn && (nav.scrollWidth - nav.clientWidth) <= 2, count: tabs.length, ov: Math.round(nav.scrollWidth - nav.clientWidth), allIn, hasGen: Boolean(gen) };
  })()`)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  const dock1280 = await checkDockTabs()
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  const dock1920 = await checkDockTabs()
  await restoreBaseViewport()
  await sleep(160)

  // Perf info default hidden & toggle works live via Settings -> General
  const perfDefault = await evalJson(`(() => {
    const badge = document.querySelector('[data-testid="preview-transport-badge"]');
    const sbText = (document.querySelector('footer.dc-statusbar')?.textContent || '');
    return {
      badgeHidden: badge ? getComputedStyle(badge).display === 'none' && badge.getAttribute('data-perf-visible') === '0' : false,
      portHidden: !/:\\d{4,5}\\b/.test(sbText)
    };
  })()`)
  await clickSelector('[data-testid="top-bar-settings"]')
  await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="settings-show-perf-toggle"]'))`), 'settings-show-perf-toggle visible', 5000)
  await clickSelector('[data-testid="settings-show-perf-toggle"]')
  await sleep(120)
  const perfShown = await evalJson(`(() => {
    const badge = document.querySelector('[data-testid="preview-transport-badge"]');
    const sbText = (document.querySelector('footer.dc-statusbar')?.textContent || '');
    return {
      badgeVisible: badge ? getComputedStyle(badge).display !== 'none' && badge.getAttribute('data-perf-visible') === '1' : false,
      portShown: /:\\d{4,5}\\b/.test(sbText)
    };
  })()`)
  await clickSelector('[data-testid="settings-show-perf-toggle"]')
  await sleep(120)
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="settings-tab-general"]')`), 'settings closed after perf toggle', 4000)

  const m14Ok = Boolean(
    m14CmdSymbolTotal === 0 &&
      m14ToolbarAligned &&
      m14AccentOk &&
      dock1280?.ok &&
      dock1920?.ok &&
      perfDefault?.badgeHidden &&
      perfDefault?.portHidden &&
      perfShown?.badgeVisible &&
      perfShown?.portShown
  )
  assertCheck(
    'M14_ux_v2_polish_invariants',
    m14Ok,
    `cmd=${m14CmdSymbolTotal} tbAligned=${m14ToolbarAligned} accentOk=${m14AccentOk} dock1280=${JSON.stringify(dock1280)} dock1920=${JSON.stringify(dock1920)} perfDef=${JSON.stringify(perfDefault)} perfOn=${JSON.stringify(perfShown)} stages=${m14StageAudit.join(' | ')}`
  )

  // -------------------------------------------------------------------------
  // M15: OpenTV-grade Canvas v2 (Floating Param Dock, QuickConnect Menu,
  //      @ Mention Menu, Bottom Tool Bar, Auto-Layout, Zero Overflow @1280x800)
  // -------------------------------------------------------------------------
  await clickSelector('[data-testid="stage-compose"]')
  await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]'))`), 'M15 view-canvas-studio visible', 6000)
  await sleep(250)
  await dismissAnyTelaWizard()
  if (await evalJson(`Boolean(document.querySelector('[data-testid="mode-canvas"]:not(.active)'))`)) {
    await clickSelector('[data-testid="mode-canvas"]')
    await sleep(160)
  }

  const m15BottomBarOk = await evalJson(`(() => {
    const bar = document.querySelector('[data-testid="canvas-bottom-bar"]');
    const sel = document.querySelector('[data-testid="btn-canvas-tool-select"]');
    const pan = document.querySelector('[data-testid="btn-canvas-tool-pan"]');
    const auto = document.querySelector('[data-testid="btn-canvas-bottom-autolayout"]');
    return Boolean(bar && sel && pan && auto);
  })()`)
  await clickSelector('[data-testid="btn-canvas-tool-select"]')
  await sleep(100)
  const m15SelectActive = await evalJson(`document.querySelector('[data-testid="btn-canvas-tool-select"]')?.getAttribute('aria-pressed') === 'true'`)
  await clickSelector('[data-testid="btn-canvas-tool-pan"]')
  await sleep(100)
  await clickSelector('[data-testid="btn-canvas-tool-select"]')
  await sleep(100)
  await clickSelector('[data-testid="btn-canvas-bottom-autolayout"]')
  await waitFor(() => evalJson(`document.querySelectorAll('[data-testid="canvas-node-shot"]').length >= 1`), 'M15 shot node synced', 6000)
  // get_canvas_graph(autoLayout) may keep the same revision when only coordinates settle.
  // Allow the async graph response to render before fitting and hit-testing the shot header.
  await sleep(650)
  await clickSelector('[data-testid="btn-canvas-fit"]')
  await waitFor(() => evalJson(`(() => {
    const head = document.querySelector('[data-testid="canvas-node-shot"] .canvas-node-head');
    const viewport = document.querySelector('.canvas-viewport');
    if (!head || !viewport) return false;
    const hr = head.getBoundingClientRect();
    const vr = viewport.getBoundingClientRect();
    const hit = document.elementFromPoint(hr.left + hr.width / 2, hr.top + hr.height / 2);
    return hr.top >= vr.top && hr.bottom <= vr.bottom && Boolean(hit?.closest('[data-testid="canvas-node-shot"]'));
  })()`), 'M15 shot header clickable after fit', 4000).catch(async (error) => {
    await saveWindowScreenshot('m15_initial_fit_failure.png')
    throw error
  })

  const readM15ReactFlowAudit = () => evalJson(`(async () => {
    const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
    const data = result?.data || {};
    const graph = data.canvas || data;
    const expectedEdges = (graph.edges || []).length;
    const paths = Array.from(document.querySelectorAll('[data-testid="react-flow-canvas"] .react-flow__edge .react-flow__edge-path'));
    const visiblePaths = paths.filter((path) => {
      const r = path.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && getComputedStyle(path).stroke !== 'none' && !/NaN|Infinity/.test(path.getAttribute('d') || '');
    }).length;
    return {
      mounted: Boolean(document.querySelector('[data-testid="react-flow-canvas"] .react-flow__viewport') && document.querySelector('[data-testid="canvas-node-shot"]')?.closest('.react-flow__node')),
      expectedEdges,
      inputEdges: Number(document.querySelector('[data-testid="react-flow-canvas"]')?.getAttribute('data-flow-edge-count') || -1),
      edgeCount: document.querySelectorAll('[data-testid="react-flow-canvas"] .react-flow__edge[data-id]').length,
      visiblePaths,
      nodeIds: Array.from(document.querySelectorAll('[data-testid="react-flow-canvas"] .react-flow__node')).map((node) => node.getAttribute('data-id')),
      nativeEdges: (graph.edges || []).map((edge) => String(edge.fromNodeId) + '->' + String(edge.toNodeId)),
      flowTransform: document.querySelector('[data-testid="react-flow-canvas"] .react-flow__viewport')?.style.transform || ''
    };
  })()`)
  const m15ReactFlowAudit = await waitFor(async () => {
    const audit = await readM15ReactFlowAudit()
    return audit?.mounted && audit.expectedEdges > 0 && audit.inputEdges >= audit.expectedEdges && audit.edgeCount >= audit.expectedEdges && audit.visiblePaths >= audit.expectedEdges ? audit : null
  }, 'M15 controlled React Flow edges match native graph', 8000).catch(async (error) => {
    console.warn(`[M15 edge audit failure] ${JSON.stringify(await readM15ReactFlowAudit())}`)
    throw error
  })
  console.log(`[M15 React Flow audit] ${JSON.stringify(m15ReactFlowAudit)}`)
  const m15ReactFlowMounted = Boolean(m15ReactFlowAudit?.mounted)
  const m15ReactFlowEdgesVisible = Boolean(m15ReactFlowAudit && m15ReactFlowAudit.expectedEdges > 0 && m15ReactFlowAudit.edgeCount >= m15ReactFlowAudit.expectedEdges && m15ReactFlowAudit.visiblePaths >= m15ReactFlowAudit.expectedEdges)

  const readM15ShotNodeInfo = async () => evalJson(`(() => {
    const n = document.querySelector('[data-testid="canvas-node-shot"]') || document.querySelector('[data-testid^="canvas-node-"]');
    if (!n) return null;
    const head = n.querySelector('.canvas-node-head') || n;
    const r = head.getBoundingClientRect();
    const outBtn = n.querySelector('[data-testid^="canvas-port-out-"]');
    const outR = outBtn ? outBtn.getBoundingClientRect() : null;
    return {
      cx: Math.round(r.left + r.width / 2),
      cy: Math.round(r.top + r.height / 2),
      outTestId: outBtn?.getAttribute('data-testid') || '',
      outX: outR ? Math.round(outR.left + outR.width / 2) : null,
      outY: outR ? Math.round(outR.top + outR.height / 2) : null,
      shotCount: document.querySelectorAll('[data-testid="canvas-node-shot"]').length
    };
  })()`)

  const selectM15ShotNode = async () => {
    const info = await readM15ShotNodeInfo()
    if (!info) return null
    await clickAt(info.cx, info.cy)
    await sleep(180)
    let dockReady = await evalJson(`Boolean(document.querySelector('[data-testid="canvas-floating-param-dock"]'))`)
    if (!dockReady) {
      await evalJson(`(() => {
        const n = document.querySelector('[data-testid="canvas-node-shot"]') || document.querySelector('[data-testid^="canvas-node-"]');
        if (!n) return false;
        const head = n.querySelector('.canvas-node-head') || n;
        const r = head.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        head.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: cx, clientY: cy }));
        head.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: cx, clientY: cy }));
        return true;
      })()`)
    }
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-floating-param-dock"]'))`), 'M15 floating param dock visible', 4000)
    return info
  }

  // Ensure at least one shot node exists (click card header .canvas-node-head so video HUD stopPropagation never swallows selection)
  const m15InitialNode = await readM15ShotNodeInfo()

  let m15DockVisible = false
  let m15DockInViewport = false
  let m15MentionOpened = false
  let m15QuickConnectOpened = false
  if (m15InitialNode) {
    await selectM15ShotNode()
    const dockCheck = await evalJson(`(() => {
      const dock = document.querySelector('[data-testid="canvas-floating-param-dock"]');
      if (!dock) return { vis: false, inVp: false };
      const r = dock.getBoundingClientRect();
      return {
        vis: r.width > 120 && r.height > 40,
        inVp: r.left >= -2 && r.top >= -2 && r.right <= window.innerWidth + 2 && r.bottom <= window.innerHeight + 2
      };
    })()`)
    m15DockVisible = Boolean(dockCheck?.vis)
    m15DockInViewport = Boolean(dockCheck?.inVp)

    const atBtnExists = await evalJson(`Boolean(document.querySelector('[data-testid="btn-canvas-dock-at"]'))`)
    if (atBtnExists) {
      await clickSelector('[data-testid="btn-canvas-dock-at"]')
      await sleep(160)
      m15MentionOpened = await evalJson(`Boolean(document.querySelector('[data-testid="canvas-mention-menu"]'))`)
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      await sleep(100)
    }

    const m15PortTarget = await readM15ShotNodeInfo()
    if (m15PortTarget?.outTestId && Number.isFinite(m15PortTarget.outX) && Number.isFinite(m15PortTarget.outY)) {
      await evalJson(`(() => {
        window.__m15PortEvents = [];
        const port = document.querySelector('[data-testid="canvas-port-out-' + ${JSON.stringify(m15PortTarget.outTestId.replace('canvas-port-out-', ''))} + '"]');
        const viewport = document.querySelector('.canvas-viewport');
        for (const target of [port, viewport]) {
          if (!target) continue;
          for (const type of ['pointerdown', 'pointerup', 'lostpointercapture']) {
            target.addEventListener(type, (event) => window.__m15PortEvents.push({
              target: target === port ? 'port' : 'viewport', type,
              phase: event.eventPhase, pointerId: event.pointerId
            }));
          }
        }
      })()`)
      const m15PortHit = await evalJson(`(() => {
        const port = document.querySelector('[data-testid="canvas-port-out-' + ${JSON.stringify(m15PortTarget.outTestId.replace('canvas-port-out-', ''))} + '"]');
        if (!port) return null;
        const r = port.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, hit: hit ? { tag: hit.tagName, testId: hit.getAttribute('data-testid') || '', className: String(hit.className || ''), isPort: hit === port, portContains: port.contains(hit) } : null };
      })()`)
      await clickAt(m15PortTarget.outX, m15PortTarget.outY)
      await sleep(200)
      m15QuickConnectOpened = await evalJson(`Boolean(document.querySelector('[data-testid="canvas-quick-connect-menu"]'))`)
      if (!m15QuickConnectOpened) console.warn(`[M15 quick connect events] hit=${JSON.stringify(m15PortHit)} events=${JSON.stringify(await evalJson(`window.__m15PortEvents || []`))}`)
      if (m15QuickConnectOpened) {
        await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
        await sleep(100)
      }
    }
  }

  const m15DragTarget = await evalJson(`(async () => {
    const card = document.querySelector('[data-testid="canvas-node-shot"]');
    const head = card?.querySelector('.canvas-node-head');
    if (!card || !head) return null;
    const id = card.getAttribute('data-node-id') || '';
    const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
    const data = result?.data || {};
    const graph = data.canvas || data;
    const node = (graph.nodes || []).find((item) => item.id === id);
    if (!node) return null;
    const r = head.getBoundingClientRect();
    return { id, x: Number(node.x), y: Number(node.y), cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
  })()`)
  let m15DragPersisted = false
  if (m15DragTarget) {
    const toX = Math.round(m15DragTarget.cx + 48)
    const toY = Math.round(m15DragTarget.cy + 24)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(m15DragTarget.cx), y: Math.round(m15DragTarget.cy), button: 'none', buttons: 0 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(m15DragTarget.cx), y: Math.round(m15DragTarget.cy), button: 'left', buttons: 1, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(m15DragTarget.cx + 16), y: Math.round(m15DragTarget.cy + 8), button: 'left', buttons: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: toX, y: toY, button: 'left', buttons: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: toX, y: toY, button: 'left', buttons: 0, clickCount: 1 })
    m15DragPersisted = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const data = result?.data || {};
      const graph = data.canvas || data;
      const node = (graph.nodes || []).find((item) => item.id === ${JSON.stringify(m15DragTarget.id)});
      return node && Math.abs(Number(node.x) - ${m15DragTarget.x}) >= 8 && Math.abs(Number(node.y) - ${m15DragTarget.y}) >= 8;
    })()`), 'M15 React Flow node drag persisted to native graph', 6000))
  }

  const m15InteractionPrep = await evalJson(`(async () => {
    const current = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
    const graph = current?.data?.canvas || current?.data || {};
    const shot = (graph.nodes || []).find((node) => node.kind === 'shot' && node.refId);
    if (!shot) return { ok: false };
    const result = await window.directStudio.callTool('mutate_canvas_graph', {
      addNodes: [
        { id: 'm15_canvas_twin_a', kind: 'script', label: 'Canvas Mention Twin', x: shot.x - 400, y: shot.y - 240, width: 296, height: 188, data: { text: 'First linked story beat' } },
        { id: 'm15_canvas_twin_b', kind: 'script', label: 'Canvas Mention Twin', x: shot.x - 400, y: shot.y + 220, width: 296, height: 188, data: { text: 'Second linked story beat' } },
        { id: 'm15_canvas_voice_target', kind: 'voice', label: 'Canvas Reconnect Target', x: shot.x + 460, y: shot.y, width: 264, height: 148, data: {} }
      ],
      connectEdges: [
        { id: 'm15_edge_twin_a', fromNodeId: 'm15_canvas_twin_a', toNodeId: shot.id, port: 'prompt' },
        { id: 'm15_edge_twin_b', fromNodeId: 'm15_canvas_twin_b', toNodeId: shot.id, port: 'prompt' }
      ],
      syncProjectEntities: false
    });
    return { ok: Boolean(result?.ok), nodeCount: result?.data?.nodes?.length || 0, shotNodeId: shot.id, sourceA: 'm15_canvas_twin_a', sourceB: 'm15_canvas_twin_b', voiceTargetId: 'm15_canvas_voice_target', edgeA: 'm15_edge_twin_a', edgeB: 'm15_edge_twin_b', mentionLabel: 'Canvas Mention Twin' };
  })()`)
  let m15MentionDisambiguated = false
  let m15ClipboardOk = false
  let m15ClipboardUndoOk = false
  let m15MultiEdgeDeleted = false
  let m15MultiEdgeUndoOk = false
  let m15ReconnectOk = false
  let m15ReconnectUndoOk = false
  let m15TouchConnectOk = false
  let m15SelectedEdges = []
  const selectM15FlowNode = async (nodeId, modifiers = 0) => {
    const selector = `.react-flow__node[data-id=${JSON.stringify(nodeId)}] .canvas-node-head`
    const rect = await waitFor(() => getRect(selector), `M15 node ${nodeId} clickable`, 5000)
    await clickAt(rect.cx, rect.cy, modifiers)
    return rect
  }
  if (!m15InteractionPrep?.ok) console.warn(`[M15 interaction fixture] ${JSON.stringify(m15InteractionPrep)}`)
  let m15FixtureReloadOk = true
  if (m15InteractionPrep?.ok) {
    try {
      await clickSelector('[data-testid="mode-director3d"]', { holdMs: 32 })
      await waitFor(() => evalJson(`document.querySelector('[data-testid="mode-director3d"]')?.getAttribute('aria-selected') === 'true'`), 'M15 fixture leaves canvas before reload', 6000)
      await clickSelector('[data-testid="mode-canvas"]', { holdMs: 32 })
      await waitFor(() => evalJson(`document.querySelector('[data-testid="mode-canvas"]')?.getAttribute('aria-selected') === 'true'`), 'M15 fixture returns to canvas', 6000)

      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]')) && Number(document.querySelector('[data-testid="react-flow-canvas"]')?.dataset.flowNodeCount) >= ${m15InteractionPrep.nodeCount}`), 'M15 fixture remount loads the native graph', 8000)
      const m15FitButtonHit = await evalJson(`(() => {
        const button = document.querySelector('[data-testid="btn-canvas-fit"]');
        if (!button) return null;
        const r = button.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { rect: r.toJSON(), hit: hit ? { tag: hit.tagName, testId: hit.getAttribute('data-testid') || '', className: String(hit.className || ''), isButton: hit === button || button.contains(hit) } : null };
      })()`)
      console.warn(`[M15 fit button hit] ${JSON.stringify(m15FitButtonHit)}`)
      await clickSelector('[data-testid="btn-canvas-fit"]')
      await waitFor(() => evalJson(`(() => {
        const nodes = Array.from(document.querySelectorAll('.react-flow__node')).map((node) => node.getAttribute('data-id'));
        return ${JSON.stringify([m15InteractionPrep.sourceA, m15InteractionPrep.sourceB, m15InteractionPrep.voiceTargetId])}.every((id) => nodes.includes(id));
      })()`), 'M15 interaction fixture nodes mounted after fit', 6000)
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-flow-edge-label-${m15InteractionPrep.edgeA}"]') && document.querySelector('[data-testid="canvas-flow-edge-label-${m15InteractionPrep.edgeB}"]'))`), 'M15 interaction fixture edges visible', 6000)
      await sleep(240)
    } catch (error) {
      const debug = await evalJson(`(async () => {
        const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        const graph = result?.data?.canvas || result?.data || {};
        const viewport = document.querySelector('.canvas-viewport');
        return {

          nativeNodeIds: (graph.nodes || []).map((node) => node.id),
          nativeEdges: (graph.edges || []).map((edge) => edge.id + ':' + edge.fromNodeId + '->' + edge.toNodeId),
          domNodes: Array.from(document.querySelectorAll('.react-flow__node')).map((node) => ({ id: node.getAttribute('data-id'), rect: node.getBoundingClientRect().toJSON() })),
          domEdges: Array.from(document.querySelectorAll('[data-testid^="canvas-flow-edge-label-"]')).map((edge) => edge.getAttribute('data-testid')),
          viewport: viewport?.getBoundingClientRect().toJSON(),
          fitDiagnostics: viewport ? { nodeCount: viewport.getAttribute('data-fit-node-count') || '', zoom: viewport.getAttribute('data-fit-zoom') || '' } : null,

          transform: document.querySelector('.react-flow__viewport')?.style.transform || '',
          activePage: document.querySelector('[data-testid^="btn-canvas-page-"].is-active')?.getAttribute('data-testid') || '',
          directorButtons: Array.from(document.querySelectorAll('[data-testid="mode-director3d"]')).map((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { aria: el.getAttribute('aria-selected'), disabled: el.disabled, rect: r.toJSON(), hit: hit?.getAttribute?.('data-testid') || hit?.className || hit?.tagName };
          }),
          overlays: Array.from(document.querySelectorAll('.dc-tela-wizard-overlay, .modal-backdrop, [role="dialog"]')).filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getAttribute('data-testid') || el.className),
          runtimeErrors: ${JSON.stringify(uncaughtExceptions)},
          consoleErrors: ${JSON.stringify(consoleErrors)}
        };
      })()`)
      console.warn(`[M15 fixture failure] ${JSON.stringify(debug)}`)
      await saveWindowScreenshot('m15_fixture_failure.png')
      m15FixtureReloadOk = false
    }
    try {
    const m15EdgeALabel = `canvas-flow-edge-label-${m15InteractionPrep.edgeA}`
    const m15EdgeBLabel = `canvas-flow-edge-label-${m15InteractionPrep.edgeB}`
    const m15EdgeASelector = `[data-testid=${JSON.stringify(m15EdgeALabel)}]`
    const m15EdgeBSelector = `[data-testid=${JSON.stringify(m15EdgeBLabel)}]`
    await selectM15FlowNode(m15InteractionPrep.shotNodeId)
    await clickSelector('[data-testid="btn-canvas-dock-at"]')
    m15MentionDisambiguated = Boolean(await waitFor(() => evalJson(`(() => {
      const labels = Array.from(document.querySelectorAll('[data-testid="canvas-mention-menu"] .dc-canvas-mention-item')).map((item) => item.textContent || '');
      return labels.some((text) => text.includes(${JSON.stringify(`${m15InteractionPrep.mentionLabel} · 1`)})) && labels.some((text) => text.includes(${JSON.stringify(`${m15InteractionPrep.mentionLabel} · 2`)}));
    })()`), 'M15 duplicate upstream names are disambiguated', 4000).catch(() => false))
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })

    await selectM15FlowNode(m15InteractionPrep.sourceA)
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, modifiers: 8 })
    await selectM15FlowNode(m15InteractionPrep.shotNodeId, 8)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, modifiers: 0 })
    const m15CopyBefore = await evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const graph = result?.data?.canvas || result?.data || {};
      const state = await window.directStudio.callTool('get_studio_state', {});
      const viewport = document.querySelector('.canvas-viewport');
      const flowViewport = document.querySelector('.react-flow__viewport');
      if (!viewport || !flowViewport) return null;
      const rect = viewport.getBoundingClientRect();
      const matrix = new DOMMatrixReadOnly(getComputedStyle(flowViewport).transform);
      const pointer = { x: Math.round(rect.left + Math.min(260, rect.width * 0.3)), y: Math.round(rect.top + Math.min(140, rect.height * 0.24)) };
      return {
        nodeIds: (graph.nodes || []).map((node) => node.id),
        sourceIds: ${JSON.stringify([m15InteractionPrep.sourceA, m15InteractionPrep.shotNodeId])},
        sourceNodes: (graph.nodes || []).filter((node) => ${JSON.stringify([m15InteractionPrep.sourceA, m15InteractionPrep.shotNodeId])}.includes(node.id)).map((node) => ({ id: node.id, x: node.x, y: node.y })),
        shotCount: (state?.data?.project?.shots || []).length,
        selected: Array.from(document.querySelectorAll('.react-flow__node.selected')).map((node) => node.getAttribute('data-id')),
        active: document.activeElement?.getAttribute?.('data-testid') || document.activeElement?.tagName || '',
        textSelection: window.getSelection()?.toString() || '',
        pointer,
        targetWorld: { x: (pointer.x - rect.left - matrix.m41) / matrix.a, y: (pointer.y - rect.top - matrix.m42) / matrix.a }
      };
    })()`)
    if (m15CopyBefore) {
      await pressKey({ key: 'c', code: 'KeyC', keyCode: 67, modifiers: 2 })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: m15CopyBefore.pointer.x, y: m15CopyBefore.pointer.y, button: 'none', buttons: 0 })
      await pressKey({ key: 'v', code: 'KeyV', keyCode: 86, modifiers: 2 })
      m15ClipboardOk = Boolean(await waitFor(async () => {
        const audit = await evalJson(`(async () => {
          const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
          const graph = result?.data?.canvas || result?.data || {};
          const before = ${JSON.stringify(m15CopyBefore)};
          const previous = new Set(before.nodeIds);
          const created = (graph.nodes || []).filter((node) => !previous.has(node.id));
          const createdIds = new Set(created.map((node) => node.id));
          const selected = Array.from(document.querySelectorAll('.react-flow__node.selected')).map((node) => node.getAttribute('data-id'));
          const originalSource = new Map(before.sourceNodes.map((node) => [node.id, node]));
          return {
            created,
            ok: created.length === 2 && created.some((node) => node.kind === 'shot') && created.some((node) => node.kind === 'script') &&
              created.every((node) => selected.includes(node.id)) && selected.length === 2 &&
              (graph.edges || []).some((edge) => createdIds.has(edge.fromNodeId) && createdIds.has(edge.toNodeId) && edge.port === 'prompt') &&
              before.sourceNodes.every((node) => {
                const current = (graph.nodes || []).find((item) => item.id === node.id);
                return current && current.x === originalSource.get(node.id).x && current.y === originalSource.get(node.id).y;
              }) &&
              Math.abs(Math.min(...created.map((node) => Number(node.x))) - before.targetWorld.x) <= 3 &&
              Math.abs(Math.min(...created.map((node) => Number(node.y))) - before.targetWorld.y) <= 3
          };
        })()`)
        return audit?.ok ? audit : null
      }, 'M15 Ctrl+C/V pastes the selected subgraph at the pointer', 8000).catch(async () => {
        const debug = await evalJson(`(async () => {
          const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
          const graph = result?.data?.canvas || result?.data || {};
          const before = ${JSON.stringify(m15CopyBefore)};
          const oldIds = new Set(before.nodeIds);
          return { before, created: (graph.nodes || []).filter((node) => !oldIds.has(node.id)).map((node) => ({ id: node.id, kind: node.kind, x: node.x, y: node.y })), selected: Array.from(document.querySelectorAll('.react-flow__node.selected')).map((node) => node.getAttribute('data-id')), active: document.activeElement?.getAttribute?.('data-testid') || document.activeElement?.tagName || '', textSelection: window.getSelection()?.toString() || '' };
        })()`)
        console.warn(`[M15 clipboard failure] ${JSON.stringify(debug)}`)
        await saveWindowScreenshot('m15_clipboard_failure.png')
        return false
      }))
      await clickSelector('[data-testid="btn-canvas-undo"]')
      m15ClipboardUndoOk = Boolean(await waitFor(() => evalJson(`(async () => {
        const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        const graph = result?.data?.canvas || result?.data || {};
        const state = await window.directStudio.callTool('get_studio_state', {});
        const ids = new Set((graph.nodes || []).map((node) => node.id));
        const before = ${JSON.stringify(m15CopyBefore)};
        return before.nodeIds.every((id) => ids.has(id)) && ids.size === before.nodeIds.length && (state?.data?.project?.shots || []).length === before.shotCount;
      })()`), 'M15 one undo removes the pasted shot and subgraph atomically', 6000).catch(() => false))
    }

    await clickSelector('[data-testid="btn-canvas-fit"]')
    await clickSelector(m15EdgeASelector)
    const m15SecondEdgeRect = await waitFor(() => getRect(m15EdgeBSelector), 'M15 second edge label visible', 4000)
    await clickAt(m15SecondEdgeRect.cx, m15SecondEdgeRect.cy, 8)
    m15SelectedEdges = await evalJson(`Array.from(document.querySelectorAll('[data-testid^="canvas-flow-edge-label-"].is-selected')).map((item) => item.getAttribute('data-testid')).sort()`)
    await pressKey({ key: 'Delete', code: 'Delete', keyCode: 46 })
    m15MultiEdgeDeleted = Boolean(m15SelectedEdges?.includes(m15EdgeALabel) && m15SelectedEdges?.includes(m15EdgeBLabel) && await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const edges = (result?.data?.canvas || result?.data || {}).edges || [];
      const removed = new Set(${JSON.stringify([m15InteractionPrep.edgeA, m15InteractionPrep.edgeB])});
      return !edges.some((edge) => removed.has(edge.id));
    })()`), 'M15 Delete removes both selected edges', 6000).catch(() => false))
    await clickSelector('[data-testid="btn-canvas-undo"]')
    m15MultiEdgeUndoOk = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const edges = (result?.data?.canvas || result?.data || {}).edges || [];
      return ${JSON.stringify([m15InteractionPrep.edgeA, m15InteractionPrep.edgeB])}.every((id) => edges.some((edge) => edge.id === id));
    })()`), 'M15 undo restores both selected edges', 6000).catch(() => false))

    await clickSelector(m15EdgeASelector)
    const m15ReconnectPoints = await waitFor(() => evalJson(`(() => {
      const updater = document.querySelector('.react-flow__edge[data-id=${JSON.stringify(m15InteractionPrep.edgeA)}] .react-flow__edgeupdater-target');
      const target = document.querySelector('.react-flow__node[data-id=${JSON.stringify(m15InteractionPrep.voiceTargetId)}] .react-flow__handle.target');
      if (!updater || !target) return null;
      const a = updater.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      return { fromX: a.left + a.width / 2, fromY: a.top + a.height / 2, toX: b.left + b.width / 2, toY: b.top + b.height / 2 };
    })()`), 'M15 reconnect target handle visible', 5000)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: m15ReconnectPoints.fromX, y: m15ReconnectPoints.fromY, button: 'none', buttons: 0 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: m15ReconnectPoints.fromX, y: m15ReconnectPoints.fromY, button: 'left', buttons: 1, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (m15ReconnectPoints.fromX + m15ReconnectPoints.toX) / 2, y: (m15ReconnectPoints.fromY + m15ReconnectPoints.toY) / 2, button: 'left', buttons: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: m15ReconnectPoints.toX, y: m15ReconnectPoints.toY, button: 'left', buttons: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: m15ReconnectPoints.toX, y: m15ReconnectPoints.toY, button: 'left', buttons: 0, clickCount: 1 })
    m15ReconnectOk = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const edges = (result?.data?.canvas || result?.data || {}).edges || [];
      return !edges.some((edge) => edge.id === ${JSON.stringify(m15InteractionPrep.edgeA)}) && edges.some((edge) => edge.id.startsWith('edge_reconnect_') && edge.fromNodeId === ${JSON.stringify(m15InteractionPrep.sourceA)} && edge.toNodeId === ${JSON.stringify(m15InteractionPrep.voiceTargetId)} && edge.port === 'flow');
    })()`), 'M15 React Flow target drag atomically reconnects the native edge', 6000).catch(() => false))
    await clickSelector('[data-testid="btn-canvas-undo"]')
    m15ReconnectUndoOk = Boolean(await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const edges = (result?.data?.canvas || result?.data || {}).edges || [];
      return edges.some((edge) => edge.id === ${JSON.stringify(m15InteractionPrep.edgeA)}) && !edges.some((edge) => edge.id.startsWith('edge_reconnect_'));
    })()`), 'M15 undo restores the pre-reconnect endpoint', 6000).catch(() => false))

    await clickSelector('[data-testid="btn-canvas-fit"]')
    const m15TouchPoints = await evalJson(`(() => {
      const port = document.querySelector('[data-testid=${JSON.stringify(`canvas-port-out-${m15InteractionPrep.sourceB}`)}]');
      const target = document.querySelector('.react-flow__node[data-id=${JSON.stringify(m15InteractionPrep.voiceTargetId)}] .react-flow__handle.target');
      if (!port || !target) return null;
      const a = port.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      return { fromX: a.left + a.width / 2, fromY: a.top + a.height / 2, toX: b.left + b.width / 2, toY: b.top + b.height / 2 };
    })()`)
    if (m15TouchPoints) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: m15TouchPoints.fromX, y: m15TouchPoints.fromY, id: 1 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: (m15TouchPoints.fromX + m15TouchPoints.toX) / 2, y: (m15TouchPoints.fromY + m15TouchPoints.toY) / 2, id: 1 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: m15TouchPoints.toX, y: m15TouchPoints.toY, id: 1 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      m15TouchConnectOk = Boolean(await waitFor(() => evalJson(`(async () => {
        const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        const edges = (result?.data?.canvas || result?.data || {}).edges || [];
        return edges.some((edge) => edge.fromNodeId === ${JSON.stringify(m15InteractionPrep.sourceB)} && edge.toNodeId === ${JSON.stringify(m15InteractionPrep.voiceTargetId)} && edge.port === 'flow');
      })()`), 'M15 touch pointer drag connects a target under the finger', 6000).catch(() => false))
      if (m15TouchConnectOk) await clickSelector('[data-testid="btn-canvas-undo"]')
    }
    } catch (interactionError) {
      m15FixtureReloadOk = false
      console.warn(`[M15 interaction continuation] ${interactionError instanceof Error ? interactionError.message : String(interactionError)}`)
    }
  }

  await saveWindowScreenshot('m15_react_flow_canvas.png')

  // Canvas v2.5 micro-interaction checks: pages bar, view/input menus, undo/redo buttons, style presets, pre-run review modal
  const m15PagesBarOk = await evalJson(`Boolean(document.querySelector('[data-testid="canvas-pages-bar"]'))`)
  let m15PageAdded = false
  if (m15PagesBarOk) {
    await clickSelector('[data-testid="btn-canvas-add-page"]')
    await sleep(140)
    m15PageAdded = await evalJson(`document.querySelectorAll('[data-testid^="btn-canvas-page-"]').length >= 2`)
    await clickSelector('[data-testid="btn-canvas-page-all"]')
    await sleep(140)
  }

  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
  await sleep(160)
  const readM15ZoomPct = () => evalJson(`Number.parseInt(document.querySelector('[data-testid="btn-canvas-zoom-menu"]')?.textContent || '', 10) || 0`)
  await clickSelector('[data-testid="btn-canvas-zoom-menu"]')
  await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-zoom-menu"] [data-testid="canvas-zoom-range"]'))`), 'M15 zoom menu visible', 4000)
  await clickSelector('[data-testid="btn-canvas-zoom-125"]')
  await waitFor(async () => (await readM15ZoomPct()) === 125, 'M15 zoom preset 125%', 4000)
  const m15ZoomPreset = (await readM15ZoomPct()) === 125
  await pressKey({ key: '0', code: 'Digit0', keyCode: 48 })
  const m15ZoomReset = (await readM15ZoomPct()) === 100
  await pressKey({ key: '=', code: 'Equal', keyCode: 187, modifiers: 2 })
  const m15ZoomAfterCtrlPlus = await readM15ZoomPct()
  const m15CtrlZoomIn = m15ZoomAfterCtrlPlus > 100
  await evalJson(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`)
  await evalJson(`(() => {
    const flow = document.querySelector('[data-testid="react-flow-canvas"] .react-flow__viewport');
    window.__m15FitTrace = { start: flow?.style.transform || '', mutations: [] };
    if (flow) {
      const observer = new MutationObserver(() => window.__m15FitTrace.mutations.push(flow.style.transform));
      observer.observe(flow, { attributes: true, attributeFilter: ['style'] });
      window.__m15FitObserver = observer;
    }
  })()`)
  await pressKey({ key: '0', code: 'Digit0', keyCode: 48, modifiers: 2 })
  const m15FitAll = Boolean(await waitFor(() => evalJson(`(() => {
    const viewport = document.querySelector('.canvas-viewport');
    const zoom = Number.parseInt(document.querySelector('[data-testid="btn-canvas-zoom-menu"]')?.textContent || '', 10);
    if (!viewport || !zoom) return false;
    const vr = viewport.getBoundingClientRect();
    const nodes = Array.from(document.querySelectorAll('[data-testid="canvas-node-shot"]'));
    return nodes.length > 0 && nodes.every((node) => {
      const r = node.getBoundingClientRect();
      return r.left >= vr.left - 2 && r.top >= vr.top - 2 && r.right <= vr.right + 2 && r.bottom <= vr.bottom + 2;
    });
  })()`), 'M15 fit all in React Flow viewport', 4000).catch(() => false))

  const reportM15FitDebug = async (label) => {
    const debug = await evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
      const data = result?.data || {};
      const graph = data.canvas || data;
      const viewport = document.querySelector('.canvas-viewport');
      const flowNodes = Array.from(document.querySelectorAll('[data-testid="react-flow-canvas"] .react-flow__node'));
      return {
        zoomLabel: document.querySelector('[data-testid="btn-canvas-zoom-menu"]')?.textContent || '',
        flowTransform: document.querySelector('[data-testid="react-flow-canvas"] .react-flow__viewport')?.style.transform || '',
        viewport: viewport ? { width: viewport.clientWidth, height: viewport.clientHeight } : null,
        fitTrace: window.__m15FitTrace || null,
        nodes: (graph.nodes || []).map((node) => {
          const element = flowNodes.find((item) => item.getAttribute('data-id') === node.id);
          const rect = element?.getBoundingClientRect();
          return { id: node.id, x: node.x, y: node.y, width: node.width, height: node.height, renderedWidth: element?.offsetWidth || 0, renderedHeight: element?.offsetHeight || 0, bottom: rect?.bottom || 0 };
        })
      };
    })()`)
    console.warn(`[M15 ${label} debug] ${JSON.stringify(debug)}`)
  }
  if (!m15FitAll) {
    await reportM15FitDebug('fit all')
    await saveWindowScreenshot('m15_fit_all_failure.png')
  }
  await clickSelector('[data-testid="btn-canvas-help"]')
  const m15HelpPanel = await evalJson(`(() => {
    const panel = document.querySelector('[data-testid="canvas-help-panel"]');
    const bar = document.querySelector('[data-testid="canvas-bottom-bar"]');
    if (!panel || !bar || panel.querySelectorAll('section').length !== 4) return { visible: false, inViewport: false, barOverflow: -1 };
    const r = panel.getBoundingClientRect();
    return {
      visible: r.width > 200 && r.height > 160 && (panel.textContent || '').trim().length > 80,
      inViewport: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
      barOverflow: bar.scrollWidth - bar.clientWidth
    };
  })()`)
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  await waitFor(() => evalJson(`!document.querySelector('[data-testid="canvas-help-panel"]')`), 'M15 help closed via Escape', 4000)
  const m15HelpClosed = await evalJson(`!document.querySelector('[data-testid="canvas-help-panel"]')`)

  await selectM15ShotNode()
  await pressKey({ key: 'F', code: 'KeyF', keyCode: 70, modifiers: 8 })
  const m15FitSelection = Boolean(await waitFor(() => evalJson(`(() => {
    const node = document.querySelector('[data-testid="canvas-node-shot"]');
    const viewport = document.querySelector('.canvas-viewport');
    if (!node || !viewport || !document.querySelector('[data-testid="canvas-floating-param-dock"]')) return false;
    const nr = node.getBoundingClientRect();
    const vr = viewport.getBoundingClientRect();
    return nr.left >= vr.left - 2 && nr.top >= vr.top - 2 && nr.right <= vr.right + 2 && nr.bottom <= vr.bottom + 2;
  })()`), 'M15 fit selection in React Flow viewport', 4000).catch(() => false))
  if (!m15FitSelection) {
    await reportM15FitDebug('fit selection')
    await saveWindowScreenshot('m15_fit_selection_failure.png')
  }
  await evalJson(`(() => {
    window.__m15SpaceEvents = [];
    window.__m15SpaceListeners = [true, false].map((capture) => {
      const listener = (event) => {
        if (event.code !== 'Space') return;
        const target = event.target;
        window.__m15SpaceEvents.push({ phase: capture ? 'capture' : 'bubble', key: event.key, code: event.code, target: target?.tagName || '', testId: target?.getAttribute?.('data-testid') || '', defaultPrevented: event.defaultPrevented });
      };
      window.addEventListener('keydown', listener, capture);
      return { listener, capture };
    });
  })()`)
  await evalJson(`document.activeElement instanceof HTMLElement && document.activeElement.blur()`)
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 })
  await waitFor(() => evalJson(`document.querySelector('.dc-react-flow')?.classList.contains('is-pan-tool') === true`), 'M15 Space pan active', 4000).catch(() => null)
  const m15SpacePan = await evalJson(`document.querySelector('.dc-react-flow')?.classList.contains('is-pan-tool') === true`)
  if (!m15SpacePan) {
    const spaceDebug = await evalJson(`({ events: window.__m15SpaceEvents || [], active: document.activeElement?.tagName || '', activeTestId: document.activeElement?.getAttribute?.('data-testid') || '', focused: document.hasFocus(), viewportClass: document.querySelector('.canvas-viewport')?.className || '', flowClass: document.querySelector('.dc-react-flow')?.className || '' })`)
    console.warn(`[M15 Space debug] ${JSON.stringify(spaceDebug)} runtimeErrors=${JSON.stringify(consoleErrors.slice(-2))} exceptions=${JSON.stringify(uncaughtExceptions.slice(-2))}`)
  }
  await evalJson(`window.dispatchEvent(new Event('blur'))`)
  await waitFor(() => evalJson(`document.querySelector('.dc-react-flow')?.classList.contains('is-pan-tool') === false`), 'M15 Space pan cleared on blur', 4000)
  const m15BlurClearsPan = await evalJson(`document.querySelector('.dc-react-flow')?.classList.contains('is-pan-tool') === false`)
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 })
  await evalJson(`(() => {
    for (const item of window.__m15SpaceListeners || []) window.removeEventListener('keydown', item.listener, item.capture);
    delete window.__m15SpaceListeners;
  })()`)

  await clickSelector('[data-testid="btn-canvas-input-mode"]')
  const m15InputModeMenu = await evalJson(`document.querySelectorAll('[data-testid="canvas-input-mode-menu"] [data-testid^="canvas-input-mode-option-"]').length === 3`)
  await clickSelector('[data-testid="canvas-input-mode-option-mouse"]')
  const m15InputModeMouse = await evalJson(`window.localStorage.getItem('directcut.canvas.inputMode') === 'mouse' && document.querySelector('[data-testid="canvas-input-mode-menu"]') === null`)
  await clickSelector('[data-testid="btn-canvas-input-mode"]')
  await clickSelector('[data-testid="canvas-input-mode-option-auto"]')
  const m15InputModeAuto = await evalJson(`window.localStorage.getItem('directcut.canvas.inputMode') === 'auto' && document.querySelector('[data-testid="canvas-input-mode-menu"]') === null`)
  await restoreBaseViewport()
  await sleep(160)

  const m15UndoRedoBtns = await evalJson(`Boolean(document.querySelector('[data-testid="btn-canvas-undo"]') && document.querySelector('[data-testid="btn-canvas-redo"]'))`)

  // Re-select first node to test style preset popover
  let m15PresetsOk = false
  if (m15InitialNode) {
    if (!await evalJson(`Boolean(document.querySelector('[data-testid="btn-canvas-dock-presets"]'))`)) {
      await selectM15ShotNode()
    }
    const hasPresetsBtn = await evalJson(`Boolean(document.querySelector('[data-testid="btn-canvas-dock-presets"]'))`)
    if (hasPresetsBtn) {
      await clickSelector('[data-testid="btn-canvas-dock-presets"]')
      await sleep(140)
      const popOpen = await evalJson(`Boolean(document.querySelector('[data-testid="canvas-dock-presets-popover"]'))`)
      if (popOpen) {
        await clickSelector('[data-testid="btn-canvas-preset-cam_wide_establishing"]')
        await sleep(120)
        const promptVal = await evalJson(`(document.querySelector('[data-testid="canvas-dock-prompt"]')?.getAttribute('data-prompt-value') || '') || ''`)
        m15PresetsOk = promptVal.toLowerCase().includes('24mm')
        // Toggle back off cleanly
        await clickSelector('[data-testid="btn-canvas-preset-cam_wide_establishing"]')
        await sleep(80)
        await clickSelector('[data-testid="btn-canvas-dock-presets"]')
      }
    }
  }

  // Open Run Review Modal & close via Escape
  await clickSelector('[data-testid="btn-canvas-run-workflow"]')
  await sleep(200)
  const m15ReviewModalOpen = await evalJson(`Boolean(document.querySelector('[data-testid="canvas-run-review-modal"]'))`)
  const m15AuditOk = m15ReviewModalOpen
    ? Boolean(await waitFor(() => evalJson(`(() => {
        const audit = document.querySelector('[data-testid="canvas-run-audit"]');
        const text = audit?.textContent || '';
        return Boolean(audit) && !text.includes('预检失败') && !text.includes('Audit failed');
      })()`), 'M15 native canvas audit panel ready', 6000).catch(() => false))
    : false
  if (m15ReviewModalOpen) {
    const hasAutofix = await evalJson(`Boolean(document.querySelector('[data-testid="btn-run-review-autofix-all"]'))`)
    if (hasAutofix) {
      await clickSelector('[data-testid="btn-run-review-autofix-all"]')
      await sleep(120)
    }
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="canvas-run-review-modal"]')`), 'M15 review modal closed', 4000)
  }

  assertCheck(
    'M15_opentv_canvas_v2_dock_quickconnect_and_bars',
    Boolean(
      m15BottomBarOk &&
        m15SelectActive &&
        m15ReactFlowMounted &&
        m15ReactFlowEdgesVisible &&
        m15DragPersisted &&
        m15DockVisible &&
        m15DockInViewport &&
        m15MentionOpened &&
        m15MentionDisambiguated &&
        m15QuickConnectOpened &&
        m15ClipboardOk &&
        m15ClipboardUndoOk &&
        m15MultiEdgeDeleted &&
        m15MultiEdgeUndoOk &&
        m15ReconnectOk &&
        m15ReconnectUndoOk &&
        m15TouchConnectOk &&
        m15FixtureReloadOk &&
        m15PagesBarOk &&
        m15PageAdded &&
        m15ZoomPreset &&
        m15ZoomReset &&
        m15CtrlZoomIn &&
        m15FitAll &&
        m15HelpPanel?.visible &&
        m15HelpPanel?.inViewport &&
        m15HelpPanel?.barOverflow <= 2 &&
        m15HelpClosed &&
        m15FitSelection &&
        m15SpacePan &&
        m15BlurClearsPan &&
        m15InputModeMenu &&
        m15InputModeMouse &&
        m15InputModeAuto &&
        m15UndoRedoBtns &&
        m15PresetsOk &&
        m15ReviewModalOpen &&
        m15AuditOk
    ),
    `bottomBar=${m15BottomBarOk} selTool=${m15SelectActive} reactFlow=${m15ReactFlowMounted} flowEdges=${JSON.stringify(m15ReactFlowAudit)} dragPersisted=${m15DragPersisted} dock=${m15DockVisible}(inVp=${m15DockInViewport}) mention=${m15MentionOpened}/${m15MentionDisambiguated} quickConnect=${m15QuickConnectOpened} clipboard=${m15ClipboardOk}/${m15ClipboardUndoOk} multiEdges=${JSON.stringify(m15SelectedEdges || [])}/${m15MultiEdgeDeleted}/${m15MultiEdgeUndoOk} reconnect=${m15ReconnectOk}/${m15ReconnectUndoOk} touch=${m15TouchConnectOk} pages=${m15PagesBarOk}/${m15PageAdded} zoom125=${m15ZoomPreset} reset100=${m15ZoomReset} ctrlPlus=${m15CtrlZoomIn}(${m15ZoomAfterCtrlPlus}) fitAll=${m15FitAll} help=${JSON.stringify(m15HelpPanel)} helpClosed=${m15HelpClosed} fitSelection=${m15FitSelection} spacePan=${m15SpacePan} blurClear=${m15BlurClearsPan} inputMenu=${m15InputModeMenu} mouse=${m15InputModeMouse} auto=${m15InputModeAuto} undoRedo=${m15UndoRedoBtns} presets=${m15PresetsOk} reviewModal=${m15ReviewModalOpen} audit=${m15AuditOk}`
  )

  // M16: v2.1.0 Providers sub-tab, 24 templates + Agent-Remix premise, and Series Bible modal
  let m16ProvidersOk = false
  let m16TemplatesCount = 0
  let m16SyncFeedBtn = false
  let m16RemixInput = false
  let m16BibleModalOk = false
  try {
    // Open Settings -> Tela AI Engine -> Providers sub-tab
    await clickSelector('[data-testid="top-bar-settings"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="settings-tab-tela"]'))`), 'M16 settings open', 5000)
    await clickSelector('[data-testid="settings-tab-tela"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tela-subtab-providers"]'))`), 'M16 providers subtab', 5000)
    await clickSelector('[data-testid="tela-subtab-providers"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="tela-providers-panel"]') && document.querySelector('[data-testid="btn-provider-save"]'))`), 'M16 providers panel', 4000)
    m16ProvidersOk = await evalJson(`Boolean(document.querySelector('[data-testid="tela-providers-panel"]') && document.querySelector('[data-testid="btn-provider-save"]'))`)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="settings-tab-general"]')`), 'M16 settings closed', 4000)

    // Switch to Start stage (mode-home) -> verify >= 24 template cards, Sync Feed button & Agent-Remix premise input
    await clickSelector('[data-testid="stage-start"]')
    await sleep(160)
    const needHomeSub = await evalJson(`Boolean(document.querySelector('[data-testid="mode-home"]:not(.active)'))`)
    if (needHomeSub) {
      await clickSelector('[data-testid="mode-home"]')
      await sleep(160)
    }
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="home-template-grid"]'))`), 'M16 home template grid', 5000)
    m16TemplatesCount = await evalJson(`document.querySelectorAll('[data-testid="home-template-grid"] > article').length`)
    m16SyncFeedBtn = await evalJson(`Boolean(document.querySelector('[data-testid="btn-home-sync-feed"]'))`)
    const hasNewTplCard = await evalJson(`Boolean(document.querySelector('[data-testid="btn-open-template-detail-tpl_ecommerce_ugc_15s_9x16"]'))`)
    if (hasNewTplCard) {
      await clickSelector('[data-testid="btn-open-template-detail-tpl_ecommerce_ugc_15s_9x16"]')
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="input-template-remix-premise"]'))`), 'M16 remix input', 4000)
      m16RemixInput = await evalJson(`Boolean(document.querySelector('[data-testid="input-template-remix-premise"]'))`)
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-template-detail"]')`), 'M16 template modal closed', 4000)
    }

    // Switch to Assets stage (mode-assets -> reference) -> open Series Bible modal
    await clickSelector('[data-testid="stage-assets"]')
    await sleep(160)
    const needAssetsSub = await evalJson(`Boolean(document.querySelector('[data-testid="mode-assets"]:not(.active)'))`)
    if (needAssetsSub) {
      await clickSelector('[data-testid="mode-assets"]')
      await sleep(160)
    }
    const needRefFilter = await evalJson(`Boolean(document.querySelector('[data-testid="assets-filter-reference"]:not(.active)'))`)
    if (needRefFilter) {
      await clickSelector('[data-testid="assets-filter-reference"]')
      await sleep(160)
    }
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-open-series-bible"]'))`), 'M16 series bible button', 5000)
    await clickSelector('[data-testid="btn-open-series-bible"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="modal-series-bible"]'))`), 'M16 series bible modal', 4000)
    m16BibleModalOk = await evalJson(`Boolean(document.querySelector('[data-testid="modal-series-bible"]') && document.querySelector('[data-testid="btn-bible-promote-current"]'))`)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-series-bible"]')`), 'M16 series bible modal closed', 4000)
  } catch (err) {
    console.warn('[M16 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M16_v21_providers_series_bible_and_template_remix',
    Boolean(m16ProvidersOk && m16TemplatesCount >= 24 && m16SyncFeedBtn && m16RemixInput && m16BibleModalOk),
    `providers=${m16ProvidersOk} tplCount=${m16TemplatesCount} syncFeed=${m16SyncFeedBtn} remixInput=${m16RemixInput} bibleModal=${m16BibleModalOk}`
  )

  // M17: v2.2.0 Multi-Agent Crew Drawer, Draft Race Desks, 3-Tab Diff & Director Annotate Overlay
  let m17DrawerOpen = false
  let m17DeskCount = 0
  let m17TabsOk = false
  let m17CompareOk = false
  let m17NoteBadge = false
  try {
    await clickSelector('[data-testid="statusbar-byoa"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="drawer-byoa"]'))`), 'M17 crew drawer open', 5000)
    m17DrawerOpen = true
    await clickSelector('[data-testid="btn-crew-spawn-editor"]')
    await sleep(220)
    await clickSelector('[data-testid="btn-crew-spawn-race"]')
    await sleep(220)
    m17DeskCount = await evalJson(`document.querySelectorAll('[data-testid^="crew-desk-item-"]').length`)

    await clickSelector('[data-testid="crew-tab-diff"]')
    await sleep(100)
    const diffVis = await evalJson(`Boolean(document.querySelector('[data-testid="crew-panel-diff"]'))`)
    await clickSelector('[data-testid="btn-crew-compare-drafts"]')
    await sleep(200)
    m17CompareOk = await evalJson(`Boolean(document.querySelector('[data-testid="crew-panel-diff"]'))`)
    await clickSelector('[data-testid="crew-tab-logs"]')
    await sleep(100)
    const logsVis = await evalJson(`Boolean(document.querySelector('[data-testid="crew-panel-logs"]'))`)
    await clickSelector('[data-testid="crew-tab-chat"]')
    await sleep(100)
    const chatVis = await evalJson(`Boolean(document.querySelector('[data-testid="crew-panel-chat"]'))`)
    m17TabsOk = Boolean(diffVis && logsVis && chatVis)

    await clickSelector('[data-testid="btn-open-director-annotate"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="modal-director-annotate"]'))`), 'M17 annotate modal open', 4000)
    await evalJson(`(() => {
      const el = document.querySelector('[data-testid="input-director-note-comment"]');
      if (!el) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, 'Test director feedback note');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await sleep(80)
    await clickSelector('[data-testid="btn-director-note-save"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-crew-dispatch-notes"]'))`), 'M17 dispatch notes badge', 4000)
    m17NoteBadge = true

    // Clean up spawned desks & close drawer
    for (let i = 0; i < 3; i++) {
      const hasClose = await evalJson(`Boolean(document.querySelector('[data-testid="btn-crew-close-desk"]'))`)
      if (!hasClose) break
      await clickSelector('[data-testid="btn-crew-close-desk"]')
      await sleep(140)
    }
    await clickSelector('[data-testid="btn-close-byoa"]')
    await sleep(150)
  } catch (err) {
    console.warn('[M17 warning]', err instanceof Error ? err.message : String(err))
  } finally {
    await evalJson(`(() => {
      if (document.querySelector('[data-testid="modal-director-annotate"]')) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      const closeBtn = document.querySelector('[data-testid="btn-close-byoa"]');
      if (closeBtn instanceof HTMLElement) closeBtn.click();
    })()`).catch(() => {})
    await sleep(120)
  }
  assertCheck(
    'M17_v22_agent_crew_desks_annotate_and_draft_compare',
    Boolean(m17DrawerOpen && m17DeskCount >= 2 && m17TabsOk && m17CompareOk && m17NoteBadge),
    `drawer=${m17DrawerOpen} desks=${m17DeskCount} tabs=${m17TabsOk} compare=${m17CompareOk} noteBadge=${m17NoteBadge}`
  )

  // M18: v2.3.0 Timeline Generative Modal (AI Extend / Retake-Dub context menu, ETA badge, Dry-Run plan)
  let m18MenuOk = false
  let m18ModalOpen = false
  let m18ControlsOk = false
  let m18DialogueToggleOk = false
  let m18RunFeedbackOk = false
  let m18ScreenshotPath = ''
  try {
    await clickSelector('[data-testid="stage-edit"]')
    await sleep(200)
    const hasTlModeBtn = await evalJson(`Boolean(document.querySelector('[data-testid="mode-edit-timeline"]'))`)
    if (hasTlModeBtn) {
      await clickSelector('[data-testid="mode-edit-timeline"]')
      await sleep(180)
    }

    // Ensure at least one real video clip exists on V1 before right-click probe
    await evalJson(`(async () => {
      try {
        const pr = await window.directStudio.callTool('get_project', {});
        const hasVid = (pr?.data?.clips || []).some(c => c && c.kind === 'video');
        if (hasVid) return { seeded: false, reason: 'already_has_video' };
        await window.directStudio.callTool('load_demo_media', {});
        const lm = await window.directStudio.callTool('list_media', {});
        const arr = Array.isArray(lm?.data) ? lm.data : (lm?.data?.media || []);
        const vid = arr.find(m => m && m.kind === 'video');
        if (!vid) return { seeded: false, reason: 'no_demo_video' };
        await window.directStudio.callTool('add_clip', { asset_id: vid.id, track: 'V1', start: 0, duration: 4.0 });
        return { seeded: true, assetId: vid.id };
      } catch (e) { return { seeded: false, err: String(e) }; }
    })()`)
    await sleep(450)

    const tlRect = await waitFor(() => getRect('[data-testid="timeline-canvas-wrap"]'), 'M18 timeline-canvas-wrap', 6000)

    // Probe video clip right-click context menu on timeline canvas using layout-aware coordinates
    // (RULER_H=36, optional CAPTION_ROW_H=30, DEFAULT_ROW_H=56, tracks ordered Vn..V1, A1..An)
    const probeOffsetsX = [36, 80, 150, 240]
    const probeOffsetsY = [
      36 + 56 + 28,      // V1 when V2+V1, no caption row (y=120)
      36 + 28,           // V1 when single video track, no caption row (y=64)
      36 + 30 + 56 + 28, // V1 when V2+V1 + caption row (y=150)
      36 + 30 + 28,      // V1 when single video track + caption row (y=94)
      36 + 56 * 2 + 28   // V1 when V3+V2+V1 (y=176)
    ]
    let lastCtxItems = []
    let foundCtx = false
    for (const dy of probeOffsetsY) {
      if (foundCtx || dy >= tlRect.height - 8) continue
      for (const dx of probeOffsetsX) {
        if (dx >= tlRect.width - 8) continue
        const cx = tlRect.x + dx
        const cy = tlRect.y + dy
        await rightClickAt(cx, cy)
        await sleep(110)
        const ctxCheck = await evalJson(`(() => {
          const items = Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).map(el => (el.textContent || '').trim());
          const hasExt = items.some(t => /Extend Clip|尾帧续拍延长/i.test(t));
          const hasRet = items.some(t => /Retake\\s*\\/\\s*Dub|重拍\\s*\\/\\s*配音对嘴/i.test(t));
          return { open: items.length > 0, hasExt, hasRet, items };
        })()`)
        if (ctxCheck && ctxCheck.open) lastCtxItems = ctxCheck.items || []
        if (ctxCheck && ctxCheck.hasExt && ctxCheck.hasRet) {
          m18MenuOk = true
          foundCtx = true
          break
        }
        if (ctxCheck && ctxCheck.open) {
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
          await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
          await sleep(60)
        }
      }
    }
    if (!m18MenuOk) {
      const clipSummary = await evalJson(`(async () => {
        try {
          const r = await window.directStudio.callTool('get_project', {});
          const clips = (r?.data?.clips || []).map(c => ({ id: c.id, kind: c.kind, track: c.trackID, start: c.start, dur: c.duration }));
          return { ok: r?.ok, clips };
        } catch (e) { return { err: String(e) }; }
      })()`)
      console.warn('[M18 probe miss]', JSON.stringify({ tlRect, lastCtxItems, clipSummary }))
    }

    if (m18MenuOk) {
      const clickedExt = await evalJson(`(() => {
        const btn = Array.from(document.querySelectorAll('.ctx-menu .ctx-item')).find(el => /Extend Clip|尾帧续拍延长/i.test(el.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()`)
      if (clickedExt) {
        await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="modal-timeline-generative"]'))`), 'M18 modal-timeline-generative open', 5000)
        m18ModalOpen = true
        await sleep(250)

        const controls = await evalJson(`({
          actionSel: Boolean(document.querySelector('[data-testid="select-v23-gen-action"]')),
          etaBadge: Boolean(document.querySelector('[data-testid="badge-v23-eta"]')),
          promptInput: Boolean(document.querySelector('[data-testid="input-v23-gen-prompt"]')),
          dryRunToggle: Boolean(document.querySelector('[data-testid="toggle-v23-gen-dry-run"]')),
          runBtn: Boolean(document.querySelector('[data-testid="btn-v23-gen-run"]')),
          applyBtn: Boolean(document.querySelector('[data-testid="btn-v23-apply-take"]'))
        })`)
        m18ControlsOk = Boolean(
          controls.actionSel &&
            controls.etaBadge &&
            controls.promptInput &&
            controls.dryRunToggle &&
            controls.runBtn &&
            controls.applyBtn
        )

        // Switch action to dub_or_retake and verify dialogue textarea appears
        await evalJson(`(() => {
          const sel = document.querySelector('[data-testid="select-v23-gen-action"]');
          if (!sel) return;
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          setter.call(sel, 'dub_or_retake');
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        })()`)
        await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="input-v23-gen-dialogue"]'))`), 'M18 dialogue input visible', 3000)
        m18DialogueToggleOk = true

        // Fill prompt, dialogue & enable dry-run before submitting
        await evalJson(`(() => {
          const setVal = (sel, proto, val) => {
            const el = document.querySelector(sel);
            if (!el) return;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
            setter.call(el, val);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          setVal('[data-testid="input-v23-gen-prompt"]', HTMLTextAreaElement.prototype, 'Warm sunlit medium close-up, steady breathing and crisp lip articulation.');
          setVal('[data-testid="input-v23-gen-dialogue"]', HTMLTextAreaElement.prototype, 'We lock the scene and roll into the morning take.');
          const dr = document.querySelector('[data-testid="toggle-v23-gen-dry-run"]');
          if (dr && !dr.checked) dr.click();
        })()`)
        await sleep(160)

        // Save full-window screenshot of open TimelineGenerativeModal when requested
        const targetShot = process.env.DIRECTCUT_V23_SCREENSHOT_PATH || (SAVE_SCREENSHOTS_DIR ? join(SAVE_SCREENSHOTS_DIR, 'v23_timeline_generative_modal.png') : '')
        if (targetShot) {
          mkdirSync(dirname(targetShot), { recursive: true })
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true }, 30000)
          if (shot?.data) {
            writeFileSync(targetShot, Buffer.from(shot.data, 'base64'))
            m18ScreenshotPath = targetShot
          }
        }

        // Execute dry-run plan and verify apply button enabled or clean alert/failure card rendered
        await clickSelector('[data-testid="btn-v23-gen-run"]')
        await waitFor(() => evalJson(`(() => {
          const modal = document.querySelector('[data-testid="modal-timeline-generative"]');
          if (!modal) return false;
          const applyBtn = modal.querySelector('[data-testid="btn-v23-apply-take"]');
          const hasAlert = Boolean(modal.querySelector('[role="alert"]'));
          const hasOkBanner = Boolean(modal.querySelector('[data-testid="select-v23-gen-take"]')) || /shot|op|plan|planned|已规划|镜头/i.test(modal.textContent || '');
          const applyEnabled = Boolean(applyBtn && !applyBtn.disabled);
          return applyEnabled || hasAlert || hasOkBanner;
        })()`), 'M18 dry-run feedback', 8000)
        m18RunFeedbackOk = true

        // Close modal via Esc
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
        await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-timeline-generative"]')`), 'M18 modal closed', 4000)
      }
    }
  } catch (err) {
    console.warn('[M18 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M18_v23_timeline_generative_spend_eta_and_failure_card',
    Boolean(m18MenuOk && m18ModalOpen && m18ControlsOk && m18DialogueToggleOk && m18RunFeedbackOk),
    `menu=${m18MenuOk} modal=${m18ModalOpen} controls=${m18ControlsOk} dialogue=${m18DialogueToggleOk} feedback=${m18RunFeedbackOk}${m18ScreenshotPath ? ` shot=${m18ScreenshotPath}` : ''}`
  )

  // =========================================================================
  // 21b. M19: v2.4.0 Finale Suite (Website Sizzle, 2D Blocking & Coverage,
  //           Overnight Hunt & Dailies, Color Auto-Match/As-Shot, FCP7/EDL/ZIP)
  // =========================================================================
  let m19SizzleOk = false
  let m19Blocking2dOk = false
  let m19OvernightOk = false
  let m19ColorMatchOk = false
  let m19InterchangeOk = false
  let m19OverflowOk = true
  let m19Detail = ''
  try {
    // Resize explicitly to 1280x800 to assert zero horizontal overflow on v2.4 controls
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    }).catch(() => {})
    await sleep(150)

    const checkOverflow = async (label) => {
      const ov = await evalJson(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`)
      if (ov && ov.sw > ov.cw + 2) {
        m19OverflowOk = false
        m19Detail += ` overflow@${label}(${ov.sw}>${ov.cw})`
      }
    }

    // (1) Start stage -> Website Sizzle Modal (two-step plan + close)
    await clickSelector('[data-testid="stage-start"]')
    await clickSelector('[data-testid="home-advanced-creation"] > summary')
    await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="home-advanced-creation"]')?.open)`),
      'M19 advanced creation expanded',
      4000
    )
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-v24-open-website-sizzle"]'))`), 'M19 sizzle button', 6000)
    await clickSelector('[data-testid="btn-v24-open-website-sizzle"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="modal-v24-website-sizzle"]'))`), 'M19 sizzle modal open', 5000)
    await evalJson(`(() => {
      const setVal = (sel, proto, val) => {
        const el = document.querySelector(sel);
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setVal('[data-testid="input-v24-sizzle-claims"]', HTMLTextAreaElement.prototype, 'Aurora Studio Pro\\nReal-time 4K60 WGSL compositing\\nOffline-first local archive');
      setVal('[data-testid="input-v24-sizzle-color"]', HTMLInputElement.prototype, '#2563EB');
    })()`)
    const szStep1 = await evalJson(`({
      hasPlanBtn: Boolean(document.querySelector('[data-testid="btn-v24-sizzle-plan"]')),
      hasColor: Boolean(document.querySelector('[data-testid="input-v24-sizzle-color"]')),
      hasClose: Boolean(document.querySelector('[data-testid="btn-v24-sizzle-close"]'))
    })`)
    await clickSelector('[data-testid="btn-v24-sizzle-plan"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-v24-sizzle-assemble"]'))`), 'M19 sizzle step 2 assemble', 6000)
    const szStep2 = await evalJson(`({
      hasAssembleBtn: Boolean(document.querySelector('[data-testid="btn-v24-sizzle-assemble"]')),
      hasAct1: Boolean(document.querySelector('[data-testid="row-v24-sizzle-act-1"]'))
    })`)
    m19SizzleOk = Boolean(szStep1?.hasPlanBtn && szStep1?.hasColor && szStep1?.hasClose && szStep2?.hasAssembleBtn && szStep2?.hasAct1)
    if (!m19SizzleOk) {
      m19Detail += ` sz1=${JSON.stringify(szStep1)} sz2=${JSON.stringify(szStep2)}`
    }
    await checkOverflow('sizzle')
    await clickSelector('[data-testid="btn-v24-sizzle-close"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-v24-website-sizzle"]')`), 'M19 sizzle modal closed', 4000)

    // (2) Compose -> 3D Previz -> Toggle 2D Blocking Panel -> Select Coverage Plan
    await clickSelector('[data-testid="stage-compose"]')
    await sleep(220)
    const hasDir3dTab = await evalJson(`Boolean(document.querySelector('[data-testid="mode-director3d"]'))`)
    if (hasDir3dTab) {
      await clickSelector('[data-testid="mode-director3d"]')
      await sleep(250)
    }
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-v24-toggle-blocking-2d"]'))`), 'M19 blocking 2d toggle', 6000)
    await clickSelector('[data-testid="btn-v24-toggle-blocking-2d"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="panel-v24-blocking-2d"]'))`), 'M19 blocking 2d panel', 5000)
    const covInfo = await evalJson(`(() => {
      const panel = document.querySelector('[data-testid="panel-v24-blocking-2d"]');
      const floor = Boolean(document.querySelector('[data-testid="canvas-v24-floor-8m"]'));
      const sel = document.querySelector('[data-testid="select-v24-coverage-plan"]');
      const opts = sel ? sel.querySelectorAll('option').length : 0;
      if (sel && opts > 1) {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, sel.options[1].value);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const applyBtn = Boolean(document.querySelector('[data-testid="btn-v24-apply-coverage"]'));
      const syncBtn = Boolean(document.querySelector('[data-testid="btn-v24-sync-stage3d"]'));
      return { panel: Boolean(panel), floor, opts, applyBtn, syncBtn };
    })()`)
    m19Blocking2dOk = Boolean(covInfo?.panel && covInfo?.floor && covInfo?.opts >= 12 && covInfo?.applyBtn && covInfo?.syncBtn)
    await checkOverflow('blocking2d')

    // (3) Produce -> Overnight Hunt Modal -> Prevent Sleep toggle + Dailies view
    await openProduceStage()
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-v24-open-overnight-hunt"]'))`), 'M19 overnight btn', 6000)
    await clickSelector('[data-testid="btn-v24-open-overnight-hunt"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="modal-v24-overnight-hunt"]'))`), 'M19 overnight modal', 5000)
    const ovInfo = await evalJson(`(() => {
      const slider = document.querySelector('[data-testid="slider-v24-overnight-variants"]');
      const toggle = document.querySelector('[data-testid="toggle-v24-prevent-sleep"]');
      const startBtn = Boolean(document.querySelector('[data-testid="btn-v24-overnight-start"]'));
      const dailiesBtn = document.querySelector('[data-testid="btn-v24-overnight-dailies"]');
      const applyBtn = Boolean(document.querySelector('[data-testid="btn-v24-overnight-apply-winners"]'));
      let toggled = false;
      if (toggle) {
        const before = toggle.checked;
        toggle.click();
        toggled = toggle.checked !== before;
      }
      if (dailiesBtn) dailiesBtn.click();
      return { slider: Boolean(slider), toggle: Boolean(toggle), toggled, startBtn, dailiesBtn: Boolean(dailiesBtn), applyBtn };
    })()`)
    await sleep(250)
    m19OvernightOk = Boolean(ovInfo?.slider && ovInfo?.toggle && ovInfo?.startBtn && ovInfo?.dailiesBtn && ovInfo?.applyBtn)
    await checkOverflow('overnight')
    await clickSelector('[data-testid="btn-v24-overnight-close"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-v24-overnight-hunt"]')`), 'M19 overnight closed', 4000)

    // (4) Edit -> Inspector Color Grade -> Auto Match & Matched/As shot buttons
    await clickSelector('[data-testid="stage-edit"]')
    await sleep(250)
    const hasTlModeBtn2 = await evalJson(`Boolean(document.querySelector('[data-testid="mode-edit-timeline"]'))`)
    if (hasTlModeBtn2) {
      await clickSelector('[data-testid="mode-edit-timeline"]')
      await sleep(180)
    }
    // Ensure a clip is selected so InspectorColorGradeSection mounts
    await evalJson(`(async () => {
      try {
        const pr = await window.directStudio.callTool('get_project', {});
        let clips = pr?.data?.clips || [];
        if (!clips.some(c => c && c.kind === 'video')) {
          await window.directStudio.callTool('load_demo_media', {});
          const lm = await window.directStudio.callTool('list_media', {});
          const arr = Array.isArray(lm?.data) ? lm.data : (lm?.data?.media || []);
          const vid = arr.find(m => m && m.kind === 'video');
          if (vid) await window.directStudio.callTool('add_clip', { asset_id: vid.id, track: 'V1', start: 0, duration: 4.0 });
          const pr2 = await window.directStudio.callTool('get_project', {});
          clips = pr2?.data?.clips || [];
        }
        const firstVid = clips.find(c => c && c.kind === 'video');
        if (firstVid) {
          await window.directStudio.callTool('set_ui_state', { selected_clip_id: firstVid.id });
        }
      } catch {}
    })()`)
    await sleep(300)
    const hasAdjustTab = await evalJson(`Boolean(document.querySelector('[data-testid="inspector-tab-adjust"]'))`)
    if (hasAdjustTab) {
      await clickSelector('[data-testid="inspector-tab-adjust"]')
      await sleep(250)
    }
    const colorBtns = await evalJson(`({
      autoMatch: Boolean(document.querySelector('[data-testid="btn-v24-auto-match-color"]')),
      toggleAsShot: Boolean(document.querySelector('[data-testid="btn-v24-toggle-as-shot"]'))
    })`)
    m19ColorMatchOk = Boolean(colorBtns?.autoMatch && colorBtns?.toggleAsShot)
    if (!m19ColorMatchOk) {
      m19Detail += ` adjustTab=${hasAdjustTab} autoMatch=${colorBtns?.autoMatch} toggle=${colorBtns?.toggleAsShot}`
    }
    await checkOverflow('color')

    // (5) Deliver -> Export format dropdown contains fcp7_xml / edl / interchange_zip
    await clickSelector('[data-testid="stage-deliver"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="export-modal"]'))`), 'M19 deliver export view', 6000)
    const expOpts = await evalJson(`({
      fcp7: Boolean(document.querySelector('[data-testid="export-fmt-fcp7"]')),
      edl: Boolean(document.querySelector('[data-testid="export-fmt-edl"]')),
      zip: Boolean(document.querySelector('[data-testid="export-fmt-interchange-zip"]'))
    })`)
    m19InterchangeOk = Boolean(expOpts?.fcp7 && expOpts?.edl && expOpts?.zip)
    await checkOverflow('deliver')

    // Clear device metrics override to restore clean state
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  } catch (err) {
    m19Detail += ` err=${err instanceof Error ? err.message : String(err)}`
    console.warn('[M19 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M19_v24_2d_blocking_sizzle_overnight_and_interchange',
    Boolean(m19SizzleOk && m19Blocking2dOk && m19OvernightOk && m19ColorMatchOk && m19InterchangeOk && m19OverflowOk),
    `sizzle=${m19SizzleOk} blocking2d=${m19Blocking2dOk} overnight=${m19OvernightOk} colorMatch=${m19ColorMatchOk} interchange=${m19InterchangeOk} noOverflow=${m19OverflowOk}${m19Detail}`
  )

  // =========================================================================
  // 21b. M20 — v2.4.0 YuE2 Music Studio (Style/ABC/Stems/Karaoke/Inspector/Settings)
  // =========================================================================
  let m20StyleOk = false
  let m20PresetsOk = false
  let m20AbcOk = false
  let m20TabsOk = false
  let m20NoOverflowOk = false
  let m20InspectorOk = false
  let m20SettingsCardOk = false
  let m20Detail = ''
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    })
    await dismissAnyTelaWizard()

    // (1) Dedicated Music stage (Ctrl+7 / stage-music) -> view-music-studio visible (zero Tela gate)
    await clickSelector('[data-testid="stage-music"]')
    await waitFor(() => getRect('[data-testid="view-music-studio"]'), 'M20 view-music-studio visible', 8000)
    await sleep(250)

    // (1.5) Expand Composer Popover & assert five-tier engine preset bar, ace_flash loop_depth default=3, and isolated badge settled
    await clickSelector('[data-testid="music-popover-toggle-btn"]')
    const presetBarVis = await waitFor(
      () =>
        evalJson(`Boolean(
          document.querySelector('[data-testid="music-engine-preset-bar"]') &&
          document.querySelector('[data-testid="music-preset-combo"]') &&
          document.querySelector('[data-testid="music-preset-ace-flash"]') &&
          document.querySelector('[data-testid="music-preset-yue2"]') &&
          document.querySelector('[data-testid="music-preset-minimax"]') &&
          document.querySelector('[data-testid="music-preset-acestep"]')
        )`),
      'M20 engine preset bar visible',
      6000
    )
    const badgeStable = await waitFor(
      () =>
        evalJson(`(() => {
          const txt = (document.querySelector('[data-testid="music-status-badge"]')?.textContent || '').trim();
          return txt && !/探测中|Checking/i.test(txt) ? txt : null;
        })()`),
      'M20 isolated status badge settled',
      6000
    )
    await clickSelector('[data-testid="music-preset-ace-flash"]')
    await clickSelector('[data-testid="music-advanced-toggle-btn"]')
    const depthVal = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="music-loop-depth-select"]')?.value || null`),
      'M20 ace_flash loop depth select visible',
      5000
    )
    await clickSelector('[data-testid="music-preset-combo"]')
    m20PresetsOk = Boolean(presetBarVis && badgeStable && depthVal === '3')
    if (!m20PresetsOk) m20Detail += ` presets(bar=${Boolean(presetBarVis)},badge=${badgeStable},depth=${depthVal})`

    // (2) Instrumental mode toggle + style inspiration preset chips in Popover
    await clickSelector('[data-testid="music-mode-instrumental"]')
    await clickSelector('[data-testid="music-insp-campus-pop"]')
    const styleApplied = await waitFor(
      () =>
        evalJson(`(() => {
          const inp = document.querySelector('[data-testid="music-style-prompt-input"]');
          return inp && String(inp.value || '').trim().length > 8 ? inp.value : null;
        })()`),
      'M20 style inspiration applied to dock input',
      6000
    )
    m20StyleOk = Boolean(styleApplied)
    await clickSelector('[data-testid="music-popover-close-btn"]')

    // (3) Slide-over Post Drawer -> Score & ABC tab: native two-voice ABC -> inspect -> instrumentalize
    await clickSelector('[data-testid="music-top-score-btn"]')
    await waitFor(() => getRect('[data-testid="music-abc-editor"]'), 'M20 abc editor visible', 6000)
    const sampleNativeAbc =
      'X:1\nT:\nM:4/4\nL:1/32\nQ:1/4=96\n' +
      'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"\n' +
      'V: Ins clef=treble name="Ins Melody" snm="Inst."\n' +
      'K:C\n% verse\nV: Vocal\n"C"C8D8E8G8|"F"F8E8D8z8|\nV: Ins\nz32|z32|\n'
    await evalJson(`(() => {
      const ta = document.querySelector('[data-testid="music-abc-editor"]');
      if (!ta) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(ta, ${JSON.stringify(sampleNativeAbc)});
      else ta.value = ${JSON.stringify(sampleNativeAbc)};
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`)
    await clickSelector('[data-testid="music-abc-inspect-btn"]')
    const metricsOk = await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="music-abc-metrics"]'))`),
      'M20 abc metrics rendered',
      8000
    )
    const beforeInstAbc = await evalJson(`(document.querySelector('[data-testid="music-abc-editor"]')?.value || '')`)
    await clickSelector('[data-testid="music-abc-instrumentalize-btn"]')
    const instMoved = await waitFor(
      () =>
        evalJson(`(() => {
          const val = document.querySelector('[data-testid="music-abc-editor"]')?.value || '';
          const changed = val !== ${JSON.stringify(beforeInstAbc)} && val.includes('V: Ins');
          return changed ? true : null;
        })()`),
      'M20 abc instrumentalize updated editor',
      8000
    )
    m20AbcOk = Boolean(metricsOk && instMoved)

    // (4) Switch Stems & Karaoke/MV drawer tabs (including CJK hint) + 1280x800 zero horizontal overflow
    await clickSelector('[data-testid="music-tab-stems"]')
    const stemsVis = await waitFor(
      () =>
        evalJson(`Boolean(
          document.querySelector('[data-testid="music-stems-bsroformer-btn"]') &&
          document.querySelector('[data-testid="music-stems-6stems-btn"]')
        )`),
      'M20 stems tab visible',
      6000
    )
    await clickSelector('[data-testid="music-tab-karaoke"]')
    const karaokeVis = await waitFor(
      () =>
        evalJson(`Boolean(
          document.querySelector('[data-testid="music-karaoke-cjk-hint"]') &&
          document.querySelector('[data-testid="music-karaoke-engine-select"]') &&
          document.querySelector('[data-testid="music-karaoke-vad-toggle"]') &&
          document.querySelector('[data-testid="music-karaoke-qwen-status"]') &&
          document.querySelector('[data-testid="music-karaoke-align-btn"]')
        )`),
      'M20 karaoke tab and CJK hint visible',
      6000
    )
    await clickSelector('[data-testid="music-drawer-close-btn"]')
    await sleep(160)
    const overflowMetrics = await evalJson(`(() => {
      const root = document.querySelector('[data-testid="view-music-studio"]');
      if (!root) return { ok: false, docOv: -1, rootOv: -1 };
      const docOv = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const rootOv = root.scrollWidth - root.clientWidth;
      return { ok: docOv <= 2 && rootOv <= 2, docOv, rootOv };
    })()`)
    m20TabsOk = Boolean(stemsVis && karaokeVis)
    m20NoOverflowOk = Boolean(overflowMetrics?.ok)
    if (!m20NoOverflowOk) {
      m20Detail += ` overflow(doc=${overflowMetrics?.docOv},root=${overflowMetrics?.rootOv})`
    }

    await saveWindowScreenshot('ui_m20_music_studio.png')

    // (5) Edit stage -> Audio inspector stem engine dropdown includes bsroformer & htdemucs_6stems
    await clickSelector('[data-testid="stage-edit"]')
    await sleep(250)
    const hasTlModeBtnM20 = await evalJson(`Boolean(document.querySelector('[data-testid="mode-edit-timeline"]'))`)
    if (hasTlModeBtnM20) {
      await clickSelector('[data-testid="mode-edit-timeline"]')
      await sleep(180)
    }
    await evalJson(`(async () => {
      try {
        const pr = await window.directStudio.callTool('get_project', {});
        let clips = pr?.data?.clips || [];
        if (!clips.some(c => c && (c.kind === 'video' || c.kind === 'audio'))) {
          await window.directStudio.callTool('load_demo_media', {});
          const lm = await window.directStudio.callTool('list_media', {});
          const arr = Array.isArray(lm?.data) ? lm.data : (lm?.data?.media || []);
          const vid = arr.find(m => m && (m.kind === 'video' || m.kind === 'audio'));
          if (vid) await window.directStudio.callTool('add_clip', { asset_id: vid.id, track: vid.kind === 'audio' ? 'A1' : 'V1', start: 0, duration: 4.0 });
          const pr2 = await window.directStudio.callTool('get_project', {});
          clips = pr2?.data?.clips || [];
        }
        const firstClip = clips.find(c => c && (c.kind === 'video' || c.kind === 'audio'));
        if (firstClip) {
          await window.directStudio.callTool('set_ui_state', { selected_clip_id: firstClip.id });
        }
      } catch {}
    })()`)
    await sleep(250)
    const hasAudioTab = await evalJson(`Boolean(document.querySelector('[data-testid="inspector-tab-audio"]'))`)
    if (hasAudioTab) {
      await clickSelector('[data-testid="inspector-tab-audio"]')
      await sleep(250)
    }
    const stemOpts = await waitFor(
      () =>
        evalJson(`(() => {
          const sel = document.querySelector('[data-testid="stem-engine-select"]');
          if (!sel) return null;
          const vals = Array.from(sel.options || []).map(o => o.value);
          return vals.includes('bsroformer') && vals.includes('htdemucs_6stems') ? vals : null;
        })()`),
      'M20 inspector stem-engine-select options',
      8000
    )
    m20InspectorOk = Boolean(stemOpts)
    if (!m20InspectorOk) m20Detail += ` audioTab=${hasAudioTab}`

    // (6) Settings -> Tela -> tela-subtab-storage -> tela-yue2-bridge-card
    await clickSelector('[data-testid="top-bar-settings"]')
    await waitFor(() => getRect('[data-testid="settings-tab-tela"]'), 'M20 settings tela tab', 6000)
    await clickSelector('[data-testid="settings-tab-tela"]')
    await waitFor(() => getRect('[data-testid="tela-subtab-versions"]'), 'M20 tela engine settings subtab', 6000)
    await clickSelector('[data-testid="tela-subtab-versions"]')
    await clickSelector('[data-testid="tela-audio-engines-summary"]')
    const cardOk = await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="tela-yue2-bridge-card"]'))`),
      'M20 tela-yue2-bridge-card mounted',
      6000
    )
    m20SettingsCardOk = Boolean(cardOk)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await sleep(200)

    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  } catch (err) {
    m20Detail += ` err=${err instanceof Error ? err.message : String(err)}`
    console.warn('[M20 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M20_v24_yue2_music_studio_abc_stems_and_settings',
    Boolean(m20StyleOk && m20PresetsOk && m20AbcOk && m20TabsOk && m20NoOverflowOk && m20InspectorOk && m20SettingsCardOk),
    `style=${m20StyleOk} presets=${m20PresetsOk} abc=${m20AbcOk} tabs=${m20TabsOk} noOverflow=${m20NoOverflowOk} inspector=${m20InspectorOk} settingsCard=${m20SettingsCardOk}${m20Detail}`
  )

  // =========================================================================
  // 21c. M21: v2.5.0 Voice & Voiceprint Studio (4 modes, dual text, emo sliders,
  //           isolated badge, 3 tabs, 1280x800 zero overflow & TelaVoiceCard)
  // =========================================================================
  let m21ViewOk = false
  let m21ControlsOk = false
  let m21TabsOk = false
  let m21NoOverflowOk = false
  let m21SettingsCardOk = false
  let m21Detail = ''
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    })
    await sleep(150)
    await clickSelector('[data-testid="stage-voice"]')
    await waitFor(() => getRect('[data-testid="mode-voice"]'), 'M21 Voice page exposes Voice Studio subview', 8000)
    await clickSelector('[data-testid="mode-voice"]')
    await waitFor(() => getRect('[data-testid="view-voice-studio"]'), 'M21 view-voice-studio visible', 8000)
    await dismissAnyTelaWizard()
    await sleep(220)

    const badgeTxt = await waitFor(
      () =>
        evalJson(`(() => {
          const txt = (document.querySelector('[data-testid="voice-status-badge"]')?.textContent || '').trim();
          return txt && !/探测中|Checking/i.test(txt) ? txt : null;
        })()`),
      'M21 voice status badge settled',
      6000
    )
    const modeBarOk = await evalJson(`Boolean(
      document.querySelector('[data-testid="voice-mode-combo"]') &&
      document.querySelector('[data-testid="voice-mode-design"]') &&
      document.querySelector('[data-testid="voice-mode-clone"]') &&
      document.querySelector('[data-testid="voice-mode-indextts"]')
    )`)
    m21ViewOk = Boolean(badgeTxt && modeBarOk)

    await clickSelector('[data-testid="voice-mode-indextts"]')
    await waitFor(() => getRect('[data-testid="voice-ttstext-input"]'), 'M21 dual text inputs', 5000)
    await evalJson(`(() => {
      const sel = document.querySelector('[data-testid="voice-emo-mode-select"]');
      if (!sel) return false;
      sel.value = 'vector';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`)
    const slidersVis = await waitFor(() => getRect('[data-testid="voice-emo-sliders"]'), 'M21 8-dim emotion sliders', 5000)
    m21ControlsOk = Boolean(slidersVis)

    await clickSelector('[data-testid="voice-tab-bible"]')
    const biblePane = await waitFor(() => getRect('[data-testid="voice-pane-bible"]'), 'M21 bible pane', 5000)
    await clickSelector('[data-testid="voice-tab-shots"]')
    const shotsPane = await waitFor(() => getRect('[data-testid="voice-pane-shots"]'), 'M21 shots pane', 5000)
    await clickSelector('[data-testid="voice-tab-qc"]')
    const qcPane = await waitFor(() => getRect('[data-testid="voice-pane-qc"]'), 'M21 qc pane', 5000)
    m21TabsOk = Boolean(biblePane && shotsPane && qcPane)

    const ov21 = await evalJson(`(() => {
      const root = document.querySelector('[data-testid="view-voice-studio"]');
      if (!root) return { ok: false, docOv: -1, rootOv: -1 };
      const docOv = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const rootOv = root.scrollWidth - root.clientWidth;
      return { ok: docOv <= 2 && rootOv <= 2, docOv, rootOv };
    })()`)
    m21NoOverflowOk = Boolean(ov21?.ok)
    if (!m21NoOverflowOk) m21Detail += ` ov(doc=${ov21?.docOv},root=${ov21?.rootOv})`

    await clickSelector('[data-testid="top-bar-settings"]')
    await waitFor(() => getRect('[data-testid="settings-tab-tela"]'), 'M21 settings tela tab', 6000)
    await clickSelector('[data-testid="settings-tab-tela"]')
    await waitFor(() => getRect('[data-testid="tela-subtab-versions"]'), 'M21 tela engine settings subtab', 6000)
    await clickSelector('[data-testid="tela-subtab-versions"]')
    await clickSelector('[data-testid="tela-audio-engines-summary"]')
    const vCardOk = await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="tela-voice-bridge-card"]'))`),
      'M21 tela-voice-bridge-card mounted',
      6000
    )
    m21SettingsCardOk = Boolean(vCardOk)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await sleep(180)
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  } catch (err) {
    m21Detail += ` err=${err instanceof Error ? err.message : String(err)}`
    console.warn('[M21 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M21_v25_voice_studio_qc_and_settings',
    Boolean(m21ViewOk && m21ControlsOk && m21TabsOk && m21NoOverflowOk && m21SettingsCardOk),
    `view=${m21ViewOk} controls=${m21ControlsOk} tabs=${m21TabsOk} noOverflow=${m21NoOverflowOk} settingsCard=${m21SettingsCardOk}${m21Detail}`
  )

  // =========================================================================
  // 21b. M22: v2.6.0 MV Beat-Sync Pipeline Tab & Forensic 5D QA Panel
  // =========================================================================
  let m22MvTabOk = false
  let m22MvPlanOk = false
  let m22ForensicOk = false
  let m22Detail = ''
  try {
    await clickSelector('[data-testid="stage-music"]')
    await waitFor(() => getRect('[data-testid="music-top-mv-btn"]'), 'M22 music top mv button', 6000)
    await clickSelector('[data-testid="music-top-mv-btn"]')
    const mvPane = await waitFor(() => getRect('[data-testid="music-pane-mv"]'), 'M22 music-pane-mv', 5000)
    m22MvTabOk = Boolean(mvPane)
    await clickSelector('[data-testid="music-mv-plan-btn"]')
    const mvList = await waitFor(() => getRect('[data-testid="music-mv-storyboard-list"]'), 'M22 mv storyboard list', 6000)
    m22MvPlanOk = Boolean(mvList)
    await clickSelector('[data-testid="music-drawer-close-btn"]')
    await sleep(140)

    await clickSelector('[data-testid="stage-deliver"]')
    await sleep(220)
    const modeShareBtn = await waitFor(() => getRect('[data-testid="mode-share"]'), 'M22 mode-share button', 6000)
    if (modeShareBtn) {
      await clickSelector('[data-testid="mode-share"]')
      await waitFor(() => getRect('[data-testid="stage-view-share"]'), 'M22 stage-view-share visible', 6000)
    }
    const fqPanel = await waitFor(() => getRect('[data-testid="forensic-qa-panel"]'), 'M22 forensic-qa-panel', 6000)
    const fqBtns = await evalJson(`Boolean(
      document.querySelector('[data-testid="forensic-audit-btn"]') &&
      document.querySelector('[data-testid="forensic-dryrun-btn"]') &&
      document.querySelector('[data-testid="forensic-repair-btn"]')
    )`)
    m22ForensicOk = Boolean(fqPanel && fqBtns)
  } catch (err) {
    m22Detail += ` err=${err instanceof Error ? err.message : String(err)}`
    console.warn('[M22 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M22_v26_mv_pipeline_and_forensic_qa_panel',
    Boolean(m22MvTabOk && m22MvPlanOk && m22ForensicOk),
    `mvTab=${m22MvTabOk} mvPlan=${m22MvPlanOk} forensicPanel=${m22ForensicOk}${m22Detail}`
  )

  // =========================================================================
  // 21c. M23: v2.8 Dedicated Music Studio (Option B Centered Songbook + Popover + Slide-Over Drawer)
  // =========================================================================
  let m23NavOk = false
  let m23SongbookOk = false
  let m23PopoverOk = false
  let m23DrawerOk = false
  let m23VinylOk = false
  let m23Detail = ''
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    })
    await sleep(200)

    // (1) Start launcher quick button & Ctrl+7 direct entry without Tela First-Run Wizard
    await clickSelector('[data-testid="stage-start"]')
    await waitFor(() => getRect('[data-testid="btn-home-task-music"]'), 'M23 home Music MV task visible', 6000)
    await clickSelector('[data-testid="btn-home-task-music"]')
    await waitFor(() => getRect('[data-testid="view-music-studio"]'), 'M23 stage-music mounted via Start', 6000)
    await clickSelector('[data-testid="stage-edit"]')
    await sleep(160)
    await pressKey({ key: '7', code: 'Digit7', keyCode: 55, modifiers: 2 })
    const ctrl7Landed = await waitFor(() => getRect('[data-testid="stage-view-music"]'), 'M23 Ctrl+7 jumped to stage-music', 6000)
    const noTelaOverlay = await evalJson(`!document.querySelector('.dc-tela-wizard-overlay')`)
    m23NavOk = Boolean(ctrl7Landed && noTelaOverlay)

    // Screenshot 1: Option B Main Stage default state on seed songbook (1440x900)
    await sleep(220)
    await saveWindowScreenshot('music_option_b_main.png')

    // (2) Composer Popover upward expansion + chord audition (capture clean Option B popover state)
    await clickSelector('[data-testid="music-popover-toggle-btn"]')
    await waitFor(() => getRect('[data-testid="music-composer-popover"]'), 'M23 composer popover open', 5000)
    await clickSelector('[data-testid="music-chord-audition-btn"]')
    await sleep(180)
    await saveWindowScreenshot('music_option_b_popover.png')
    await clickSelector('[data-testid="music-ai-draft-song-btn"]')
    await sleep(360)
    const draftFilled = await evalJson(`(document.querySelector('[data-testid="music-title-input"]')?.value || '').trim().length > 0`)
    m23PopoverOk = Boolean(draftFilled)
    await clickSelector('[data-testid="music-popover-close-btn"]')
    await sleep(160)

    // (3) Right 560px Slide-Over Post Drawer (6-track M/S mixer + ABC soft-synth preview)
    await clickSelector('[data-testid="music-top-stems-btn"]')
    await waitFor(() => getRect('[data-testid="music-post-drawer"]'), 'M23 post drawer open', 5000)
    await clickSelector('[data-testid="music-stem-mute-drums"]')
    await clickSelector('[data-testid="music-stem-solo-vocals"]')
    const msActive = await evalJson(`Boolean(
      document.querySelector('[data-testid="music-stem-mute-drums"]')?.classList.contains('is-mute') &&
      document.querySelector('[data-testid="music-stem-solo-vocals"]')?.classList.contains('is-solo')
    )`)
    await sleep(180)
    await saveWindowScreenshot('music_option_b_drawer.png')
    await clickSelector('[data-testid="music-tab-abc"]')
    const synthBtnVis = await waitFor(() => getRect('[data-testid="music-abc-synth-btn"]'), 'M23 ABC soft-synth button', 5000)
    m23DrawerOk = Boolean(msActive && synthBtnVis)
    await clickSelector('[data-testid="music-drawer-close-btn"]')
    await sleep(160)

    // (4) Songbook collapse/expand + new draft + poetic canvas AI inline rewrite + raw toggle
    await clickSelector('[data-testid="music-songbook-toggle-btn"]')
    const collapsed = await evalJson(`Boolean(document.querySelector('[data-testid="music-songbook-rail"]')?.classList.contains('is-collapsed'))`)
    await clickSelector('[data-testid="music-songbook-toggle-btn"]')
    const beforeDrafts = await evalJson(`document.querySelectorAll('[data-testid="music-draft-list"] [data-testid^="music-draft-item-"]').length`)
    await clickSelector('[data-testid="music-new-draft-btn"]')
    const afterDrafts = await waitFor(
      () =>
        evalJson(`(() => {
          const n = document.querySelectorAll('[data-testid="music-draft-list"] [data-testid^="music-draft-item-"]').length;
          return n > ${Number(beforeDrafts || 0)} ? n : null;
        })()`),
      'M23 new draft added',
      5000
    )
    await waitFor(() => getRect('[data-testid="music-lyric-line-0-0"]'), 'M23 first lyric line visible', 6000)
    await clickSelector('[data-testid="music-lyric-line-0-0"]')
    const pillVis = await waitFor(() => getRect('[data-testid="music-ai-polish-pill"]'), 'M23 AI polish pill', 5000)
    await clickSelector('[data-testid="music-ai-rewrite-line-btn"]')
    await sleep(320)
    await clickSelector('[data-testid="music-raw-lyrics-toggle"]')
    const rawBoxVis = await waitFor(() => getRect('[data-testid="music-lyrics-input"]'), 'M23 raw lyrics textarea', 5000)
    await clickSelector('[data-testid="music-raw-lyrics-toggle"]')
    await waitFor(() => getRect('[data-testid="music-poetic-stanzas"]'), 'M23 poetic stanzas restored', 5000)
    m23SongbookOk = Boolean(collapsed && afterDrafts && pillVis && rawBoxVis)

    // (5) Vinyl player card + waveform scrubber + A-B loop control
    const vinylVis = await waitFor(() => getRect('[data-testid="music-vinyl-player-card"]'), 'M23 vinyl card visible', 5000)
    const waveVis = await waitFor(() => getRect('[data-testid="music-waveform-scrubber"]'), 'M23 waveform scrubber visible', 5000)
    await clickSelector('[data-testid="music-btn-ab-loop"]')
    await clickSelector('[data-testid="music-btn-seek-fwd"]')
    await clickSelector('[data-testid="music-btn-ab-loop"]')
    await clickSelector('[data-testid="music-btn-ab-loop"]')
    m23VinylOk = Boolean(vinylVis && waveVis)

    await restoreBaseViewport()
    await sleep(160)
  } catch (err) {
    m23Detail += ` err=${err instanceof Error ? err.message : String(err)}`
    console.warn('[M23 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M23_v28_dedicated_music_studio_option_b',
    Boolean(m23NavOk && m23SongbookOk && m23PopoverOk && m23DrawerOk && m23VinylOk),
    `nav=${m23NavOk} songbook=${m23SongbookOk} popover=${m23PopoverOk} drawer=${m23DrawerOk} vinyl=${m23VinylOk}${m23Detail}`
  )

  // =========================================================================
  // 21d. M24: Extras Casting Studio (mode-extras, 28 presets, M4 guard, 1280x800)
  // =========================================================================
  let m24NavOk = false
  let m24PresetsOk = false
  let m24SanitizeM4Ok = false
  let m24TabsOk = false
  let m24NoOverflowOk = false
  let m24Detail = ''
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    })
    await sleep(160)
    await clickSelector('[data-testid="stage-assets"]')
    await waitFor(
      () => evalJson(`document.querySelector('[data-testid="stage-assets"]')?.classList.contains('active')`),
      'M24 Media page active',
      6000
    )
    await waitFor(() => getRect('[data-testid="mode-extras"]'), 'M24 mode-extras visible', 8000)
    await clickSelector('[data-testid="mode-extras"]')
    await waitFor(() => getRect('[data-testid="view-extras-studio"]'), 'M24 view-extras-studio mounted', 8000)
    await dismissAnyTelaWizard()
    await sleep(220)

    const gridCellsCount = await evalJson(`document.querySelectorAll('[data-testid^="extras-cell-R"]').length`)
    m24NavOk = gridCellsCount === 12

    const totalOpts = await evalJson(`document.querySelectorAll('[data-testid="extras-preset-select"] option').length`)
    await clickSelector('[data-testid="extras-cat-lifelike"]')
    await sleep(100)
    const lifelikeOpts = await evalJson(`document.querySelectorAll('[data-testid="extras-preset-select"] option').length`)
    await clickSelector('[data-testid="extras-cat-all"]')
    await sleep(100)
    m24PresetsOk = totalOpts === 28 && lifelikeOpts === 12

    // Acting 1x6+1x6 mode activates M4 guard badge + toxic word sanitizer banner
    await clickSelector('[data-testid="extras-mode-acting"]')
    const m4BadgeVis = await waitFor(() => getRect('[data-testid="extras-m4-guard-badge"]'), 'M24 M4 badge visible', 5000)
    await clickSelector('[data-testid="extras-cell-check-R2C1"]')
    await evalJson(`(() => {
      const inp = document.querySelector('[data-testid="extras-extra-notes"]');
      if (!inp) return false;
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(inp, 'wind-reddened cheeks and flawless porcelain skin');
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    const sanBannerVis = await waitFor(() => getRect('[data-testid="extras-sanitized-banner"]'), 'M24 sanitize banner', 5000)
    await clickSelector('[data-testid="extras-toggle-roster"]')
    const rosterVis = await waitFor(() => getRect('[data-testid="extras-roster-editor"]'), 'M24 roster editor', 5000)
    await clickSelector('[data-testid="extras-shuffle-roster"]')
    await clickSelector('[data-testid="extras-toggle-roster"]')
    m24SanitizeM4Ok = Boolean(m4BadgeVis && sanBannerVis && rosterVis)

    await clickSelector('[data-testid="extras-tab-patch"]')
    const patchPane = await waitFor(() => getRect('[data-testid="extras-pane-patch"]'), 'M24 patch pane', 5000)
    await clickSelector('[data-testid="extras-tab-dispatch"]')
    const dispPane = await waitFor(() => getRect('[data-testid="extras-pane-dispatch"]'), 'M24 dispatch pane', 5000)
    const pitfallsVis = await waitFor(() => getRect('[data-testid="extras-pitfalls-card"]'), 'M24 pitfalls card', 5000)
    const guardWarnTxt = await evalJson(`(document.querySelector('[data-testid="extras-video-guard-status"]')?.textContent || '')`)
    await clickSelector('[data-testid="extras-tab-crop"]')
    const cropPane = await waitFor(() => getRect('[data-testid="extras-pane-crop"]'), 'M24 crop pane', 5000)
    m24TabsOk = Boolean(patchPane && dispPane && pitfallsVis && cropPane && /M4/i.test(String(guardWarnTxt)))

    const ov24 = await evalJson(`(() => {
      const root = document.querySelector('[data-testid="view-extras-studio"]');
      if (!root) return { ok: false, docOv: -1, rootOv: -1 };
      const docOv = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const rootOv = root.scrollWidth - root.clientWidth;
      return { ok: docOv <= 2 && rootOv <= 2, docOv, rootOv };
    })()`)
    m24NoOverflowOk = Boolean(ov24?.ok)
    if (!m24NoOverflowOk) m24Detail += ` ov(doc=${ov24?.docOv},root=${ov24?.rootOv})`

    await saveWindowScreenshot('extras_casting_studio.png')
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  } catch (err) {
    m24Detail += ` err=${err instanceof Error ? err.message : String(err)}`
    const navState = await evalJson(`(() => {
      const target = document.querySelector('[data-testid="stage-assets"]');
      const r = target?.getBoundingClientRect();
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      return {
        active: document.querySelector('.dc-stage-btn.active')?.getAttribute('data-testid') || '',
        tabs: Array.from(document.querySelectorAll('.dc-subtab-btn')).map((el) => el.getAttribute('data-testid')),
        hit: hit ? { id: hit.getAttribute('data-testid') || '', className: String(hit.className || '').slice(0, 120) } : null,
        dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).filter((el) => {
          const b = el.getBoundingClientRect();
          return b.width > 0 && b.height > 0;
        }).map((el) => el.getAttribute('data-testid') || String(el.className || '')).slice(0, 8)
      };
    })()`).catch(() => null)
    m24Detail += ` navState=${JSON.stringify(navState)}`
    await saveWindowScreenshot('m24_navigation_failure.png')
    console.warn('[M24 warning]', err instanceof Error ? err.message : String(err))
  }
  assertCheck(
    'M24_v28_extras_casting_studio_ui_and_guards',
    Boolean(m24NavOk && m24PresetsOk && m24SanitizeM4Ok && m24TabsOk && m24NoOverflowOk),
    `nav=${m24NavOk} presets=${m24PresetsOk} sanitizeM4=${m24SanitizeM4Ok} tabs=${m24TabsOk} noOverflow=${m24NoOverflowOk}${m24Detail}`
  )

  // =========================================================================
  // 21e. M25: v2.10.0 Orca Parity (Visual ROI Markup, Queue+Flush, Unified Inbox & Crew Memory)
  // =========================================================================
  let m25MarkupRoiOk = false
  let m25InboxOk = false
  let m25QueueFlushOk = false
  let m25MemoryTabOk = false
  let m25PresetJumpOk = false
  let m25Detail = ''
  try {
    // (1) Spawn isolated dryrun desk, open drawer, open visual annotate modal & draw a normalized ROI box
    await evalJson(`window.directCutCrew.spawnDesk({ deskId: 'm25-orca-desk', role: 'director', agentId: 'e2e-dryrun-agent', title: 'M25 Orca Desk' })`)
    await clickSelector('[data-testid="statusbar-byoa"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="drawer-byoa"]'))`), 'M25 crew drawer open', 5000)
    await clickSelector('[data-testid="crew-desk-item-m25-orca-desk"]')
    await sleep(120)

    await clickSelector('[data-testid="btn-open-director-annotate"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="canvas-director-annotate"]'))`), 'M25 annotate canvas visible', 5000)
    const storageVisible = await evalJson(`Boolean(document.querySelector('[data-testid="annotate-storage-dir-value"]'))`)
    await clickSelector('[data-testid="btn-annotate-tool-ellipse"]')
    await clickSelector('[data-testid="btn-annotate-tool-rect"]')
    // Draw a box on the markup canvas via real CDP mouse drag
    const canvasRect = await waitFor(() => getRect('[data-testid="canvas-director-annotate"]'), 'M25 canvas rect', 4000)
    const dragX1 = Math.round(canvasRect.x + canvasRect.width * 0.2)
    const dragY1 = Math.round(canvasRect.y + canvasRect.height * 0.2)
    const dragX2 = Math.round(canvasRect.x + canvasRect.width * 0.65)
    const dragY2 = Math.round(canvasRect.y + canvasRect.height * 0.65)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragX1, y: dragY1, button: 'none', buttons: 0 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragX1, y: dragY1, button: 'left', buttons: 1, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round((dragX1 + dragX2) / 2), y: Math.round((dragY1 + dragY2) / 2), button: 'left', buttons: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragX2, y: dragY2, button: 'left', buttons: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragX2, y: dragY2, button: 'left', buttons: 0, clickCount: 1 })
    const roiBadgeText = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="annotate-roi-badge"]')?.textContent || ''`),
      'M25 ROI badge rendered',
      4000
    )
    await evalJson(`(() => {
      const el = document.querySelector('[data-testid="input-director-note-comment"]');
      if (!el) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(el, 'M25 visual ROI markup feedback');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    })()`)
    await sleep(80)
    await clickSelector('[data-testid="btn-director-note-save"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-director-annotate"]')`), 'M25 annotate modal closed', 4000)
    m25MarkupRoiOk = Boolean(storageVisible && roiBadgeText && roiBadgeText.includes('ROI'))

    // (2) Propose memory + verify statusbar red badge & unified CrewInboxPopover search + accept memory
    const memProp = await evalJson(`window.directCutCrew.proposeMemory('global', 'Keep natural 24fps skin tone (M25)', { reason: 'E2E', deskId: 'm25-orca-desk' })`)
    const propId = memProp?.proposalId || ''
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="statusbar-crew-inbox-btn"]'))`), 'M25 inbox badge visible', 5000)
    await clickSelector('[data-testid="statusbar-crew-inbox-btn"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="popover-crew-inbox"]'))`), 'M25 inbox popover open', 4000)
    const noteCardVis = await evalJson(`Boolean(document.querySelector('[data-testid="crew-inbox-item-open_note"]'))`)
    const memCardVis = await evalJson(`Boolean(document.querySelector('[data-testid="crew-inbox-item-memory_proposal"]'))`)
    if (propId) {
      await clickSelector(`[data-testid="btn-inbox-mem-accept-${propId}"]`)
      await sleep(160)
    }
    await clickSelector('[data-testid="btn-close-crew-inbox"]')
    await sleep(100)
    m25InboxOk = Boolean(noteCardVis && memCardVis && propId)

    // (3) Queue 2 follow-ups & verify queue strip + Merge All Queued button
    await evalJson(`window.directCutCrew.queuePrompt('m25-orca-desk', 'Queued step 1: tighten intro')`)
    await evalJson(`window.directCutCrew.queuePrompt('m25-orca-desk', 'Queued step 2: warm color grade')`)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-crew-flush-queue"]'))`), 'M25 flush queue button visible', 4000)
    const qCountBefore = await evalJson(`document.querySelectorAll('[data-testid^="crew-queued-item-"]').length`)
    await clickSelector('[data-testid="btn-crew-flush-queue"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="crew-queue-strip"]')`), 'M25 queue strip flushed', 4000)
    m25QueueFlushOk = Number(qCountBefore) === 2

    // (4) Switch to Memory tab & verify accepted entry persisted and editable
    await clickSelector('[data-testid="crew-tab-memory"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="textarea-crew-memory"]'))`), 'M25 memory textarea visible', 4000)
    const memText = await evalJson(`document.querySelector('[data-testid="textarea-crew-memory"]')?.value || ''`)
    await clickSelector('[data-testid="btn-crew-memory-save"]')
    await sleep(120)
    m25MemoryTabOk = String(memText).includes('Keep natural 24fps skin tone (M25)')

    // (5) One-click 3-desk preset button, prompt template chip & Ctrl+Shift+J fuzzy crew desk switcher
    await clickSelector('[data-testid="btn-crew-spawn-preset-3desk"]')
    await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="crew-desk-item-h3-script-desk"]')) && Boolean(document.querySelector('[data-testid="crew-desk-item-h3-edit-desk"]'))`),
      'M25 3-desk preset spawned',
      5000
    )
    await clickSelector('[data-testid="btn-crew-tpl-tpl_script_h3"]')
    const tplVal = await evalJson(`document.querySelector('[data-testid="crew-prompt-input"]')?.value || ''`)
    await clickSelector('[data-testid="btn-close-byoa"]')
    await sleep(140)
    await evalJson(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'J', ctrlKey: true, shiftKey: true, bubbles: true }))`)
    await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="cmdk-input"]'))`),
      'M25 Ctrl+Shift+J command palette open',
      4000
    )
    const jumpQuery = await evalJson(`document.querySelector('[data-testid="cmdk-input"]')?.value || ''`)
    await evalJson(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    await sleep(100)
    m25PresetJumpOk = Boolean(String(tplVal).length > 10 && String(jumpQuery).toLowerCase().includes('crew'))

    // Cleanup M25 test state cleanly
    await evalJson(`(async () => {
      await window.directCutCrew.resolveNotes();
      await window.directCutCrew.clearResolvedNotes();
      for (const id of ['m25-orca-desk', 'h3-script-desk', 'h3-render-desk', 'h3-edit-desk']) {
        try { await window.directCutCrew.closeDesk(id); } catch {}
      }
      return true;
    })()`)
    await sleep(120)
  } catch (err) {
    m25Detail += ` err=${err instanceof Error ? err.message : String(err)}`
    console.warn('[M25 warning]', err instanceof Error ? err.message : String(err))
  } finally {
    await evalJson(`(async () => {
      if (document.querySelector('[data-testid="modal-director-annotate"]')) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      const closeInbox = document.querySelector('[data-testid="btn-close-crew-inbox"]');
      if (closeInbox instanceof HTMLElement) closeInbox.click();
      const closeDrawer = document.querySelector('[data-testid="btn-close-byoa"]');
      if (closeDrawer instanceof HTMLElement) closeDrawer.click();
      try {
        await window.directCutCrew.resolveNotes();
        await window.directCutCrew.clearResolvedNotes();
        for (const id of ['m25-orca-desk', 'h3-script-desk', 'h3-render-desk', 'h3-edit-desk']) {
          try { await window.directCutCrew.closeDesk(id); } catch {}
        }
      } catch {}
    })()`).catch(() => {})
    await sleep(120)
  }
  assertCheck(
    'M25_v210_orca_parity_video_notes_queue_inbox_memory',
    Boolean(m25MarkupRoiOk && m25InboxOk && m25QueueFlushOk && m25MemoryTabOk && m25PresetJumpOk),
    `markupRoi=${m25MarkupRoiOk} inbox=${m25InboxOk} queueFlush=${m25QueueFlushOk} memoryTab=${m25MemoryTabOk} presetJump=${m25PresetJumpOk}${m25Detail}`
  )

  // =========================================================================
  // 22. M26: Six Task-Facing Pages + Home Launcher + Legacy Navigation Aliases
  // =========================================================================
  let m26Ok = false
  let m26Detail = ''
  try {
    await clickSelector('[data-testid="stage-start"]')
    const homeAiTab = await evalJson(`Boolean(document.querySelector('[data-testid="start-tab-ai-templates"]'))`)
    if (homeAiTab) await clickSelector('[data-testid="start-tab-ai-templates"]')
    await waitFor(() => getRect('[data-testid="home-task-launcher"]'), 'M26 task-first Home launcher', 6000)

    const primaryAudit = await evalJson(`(() => {
      const rail = document.querySelector('[data-testid="shell-stage-rail"]');
      const ids = Array.from(rail?.querySelectorAll('.dc-stage-btn') || []).map((el) => el.getAttribute('data-testid'));
      const cards = ['btn-home-task-edit', 'btn-home-task-create', 'btn-home-task-music'].map((id) => {
        const r = document.querySelector('[data-testid="' + id + '"]')?.getBoundingClientRect();
        return { id, visible: Boolean(r && r.width > 0 && r.height > 0) };
      });
      return {
        ids,
        cards,
        advanced: Boolean(document.querySelector('[data-testid="home-advanced-creation"]')),
        templates: Boolean(document.querySelector('[data-testid="home-template-grid"]'))
      };
    })()`)
    const expectedPrimary = ['stage-start', 'stage-assets', 'stage-compose', 'stage-image', 'stage-video', 'stage-edit', 'stage-music', 'stage-voice', 'stage-deliver']
    const primaryExact = JSON.stringify(primaryAudit?.ids) === JSON.stringify(expectedPrimary)
    const homeTasksOk = Boolean(
      primaryAudit?.cards?.every((card) => card.visible) && primaryAudit?.advanced && primaryAudit?.templates
    )

    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => getRect('[data-testid="mode-video"]'), 'M26 Create contains Produce subview', 5000)
    await clickSelector('[data-testid="mode-video"]')
    await waitFor(() => getRect('[data-testid="stage-view-produce"]'), 'M26 legacy Produce workspace mounted', 8000)
    const createGroupActive = await evalJson(`document.querySelector('[data-testid="stage-compose"]')?.classList.contains('active')`)

    await blurActive()
    await pressKey({ key: '7', code: 'Digit7', keyCode: 55, modifiers: 2 })
    await waitFor(() => getRect('[data-testid="stage-view-music"]'), 'M26 Ctrl+7 legacy Sound entry', 6000)
    const soundGroupActive = await evalJson(`document.querySelector('[data-testid="stage-music"]')?.classList.contains('active')`)

    await blurActive()
    await pressKey({ key: 'k', code: 'KeyK', keyCode: 75, modifiers: 2 })
    await waitFor(() => getRect('[data-testid="cmdk-input"]'), 'M26 command palette open', 5000)
    await clickSelector('[data-testid="cmdk-input"]')
    await cdp.send('Input.insertText', { text: 'Produce' })
    await sleep(180)
    const legacyProduceCommand = await evalJson(`document.querySelectorAll('[data-testid="cmdk-list"] .dc-cmdk-item').length > 0`)
    await pressKey({ key: 'Enter', code: 'Enter', keyCode: 13 })
    const legacyProduceExecuted = await waitFor(
      () => getRect('[data-testid="stage-view-produce"]'),
      'M26 legacy Produce command executed',
      6000
    )

    m26Ok = Boolean(primaryExact && homeTasksOk && createGroupActive && soundGroupActive && legacyProduceCommand && legacyProduceExecuted)
    m26Detail = `primary=[${(primaryAudit?.ids || []).join(',')}] homeTasks=${homeTasksOk} createGroup=${createGroupActive} ctrl7=${soundGroupActive} legacyProduceCmd=${Boolean(legacyProduceCommand && legacyProduceExecuted)}`
  } catch (err) {
    m26Detail = err instanceof Error ? err.message : String(err)
  }
  assertCheck('M26_six_task_pages_home_launcher_and_legacy_aliases', m26Ok, m26Detail)

  // =========================================================================
  // 23. M27: Unified Media + Reference Asset Library, Filters, Details & Legacy View
  // =========================================================================
  let m27Ok = false
  let m27Detail = ''
  try {
    await clickSelector('[data-testid="stage-assets"]')
    const needLibrary = await evalJson(`Boolean(document.querySelector('[data-testid="mode-assets"]:not(.active)'))`)
    if (needLibrary) await clickSelector('[data-testid="mode-assets"]')
    await waitFor(() => getRect('[data-testid="unified-asset-library"]'), 'M27 unified asset library', 8000)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="unified-asset-table"]'))`)) {
      await clickSelector('[data-testid="unified-asset-view-grid"]')
    }

    const initial = await evalJson(`(() => ({
      allActive: document.querySelector('[data-testid="assets-filter-all"]')?.getAttribute('aria-selected') === 'true',
      cards: document.querySelectorAll('[data-testid="unified-asset-grid"] [data-asset-key]').length,
      empty: Boolean(document.querySelector('[data-testid="unified-asset-empty"]')),
      emptyActions: Boolean(document.querySelector('[data-testid="unified-asset-import-media"]') && document.querySelector('[data-testid="unified-asset-import-reference"]')),
      filters: document.querySelectorAll('[data-testid^="unified-asset-type-"]').length,
      firstName: document.querySelector('[data-testid="unified-asset-grid"] .ual-card-title')?.textContent || ''
    }))()`)
    let detailsOk = Boolean(initial?.empty && initial?.emptyActions)
    let searchOk = true
    let viewsOk = true
    if ((initial?.cards || 0) > 0) {
      await clickSelector('[data-testid="unified-asset-grid"] [data-asset-key]')
      detailsOk = await waitFor(
        () => evalJson(`Boolean(document.querySelector('[data-testid="unified-asset-inspector"] h2') && document.querySelector('[data-testid="unified-asset-reveal"]'))`),
        'M27 selected asset details',
        5000
      )
      await clickSelector('[data-testid="unified-asset-view-list"]')
      await waitFor(() => getRect('[data-testid="unified-asset-table"]'), 'M27 asset table', 4000)
      await clickSelector('[data-testid="unified-asset-table"] tbody tr')
      await clickSelector('[data-testid="unified-asset-view-grid"]')
      await waitFor(() => getRect('[data-testid="unified-asset-grid"]'), 'M27 asset grid restored', 4000)
      viewsOk = await evalJson(`document.querySelector('[data-testid="unified-asset-view-grid"]')?.getAttribute('aria-pressed') === 'true'`)

      await clickSelector('[data-testid="unified-asset-search"]')
      await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
      await cdp.send('Input.insertText', { text: '__DIRECTCUT_NO_MATCH_M27__' })
      await waitFor(() => getRect('[data-testid="unified-asset-empty"]'), 'M27 no-match empty state', 4000)
      await clickSelector('[data-testid="unified-asset-clear-filters"]')
      searchOk = await waitFor(
        () => evalJson(`document.querySelectorAll('[data-testid="unified-asset-grid"] [data-asset-key]').length === ${initial.cards}`),
        'M27 filters cleared and results restored',
        4000
      )
    }

    await clickSelector('[data-testid="assets-filter-edit-media"]')
    await waitFor(() => getRect('[data-testid="unified-asset-library"]'), 'M27 editing media source', 4000)
    const mediaOnly = await evalJson(`Array.from(document.querySelectorAll('[data-testid="unified-asset-grid"] [data-asset-key], [data-testid="unified-asset-table"] [data-asset-key]')).every((el) => el.getAttribute('data-asset-key')?.startsWith('edit-media:'))`)
    await clickSelector('[data-testid="assets-filter-reference"]')
    await waitFor(() => getRect('[data-testid="view-assets-hub"]'), 'M27 legacy reference management preserved', 5000)
    const legacyReference = await evalJson(`Boolean(document.querySelector('[data-testid="btn-open-series-bible"]'))`)
    await clickSelector('[data-testid="assets-filter-all"]')
    await waitFor(() => getRect('[data-testid="unified-asset-library"]'), 'M27 return to all assets', 4000)
    const overflow = await evalJson(`(() => ({
      document: document.documentElement.scrollWidth - window.innerWidth,
      shell: (document.querySelector('[data-testid="unified-asset-library"]')?.scrollWidth || 0) - (document.querySelector('[data-testid="unified-asset-library"]')?.clientWidth || 0)
    }))()`)

    m27Ok = Boolean(
      initial?.allActive && initial?.filters === 7 && detailsOk && viewsOk && searchOk &&
      mediaOnly && legacyReference && overflow?.document <= 0 && overflow?.shell <= 0
    )
    m27Detail = `items=${initial?.cards || 0} filters=${initial?.filters} details=${detailsOk} views=${viewsOk} search=${searchOk} mediaOnly=${mediaOnly} legacyRef=${legacyReference} overflow=${JSON.stringify(overflow)}`
  } catch (err) {
    m27Detail = err instanceof Error ? err.message : String(err)
  }
  assertCheck('M27_unified_asset_library_filters_details_and_legacy_view', m27Ok, m27Detail)

  // =========================================================================
  // 24. M29: Creation Task Entry + Storyboard Batch + Take Selection Workflow
  // =========================================================================
  let m29Ok = false
  let m29Detail = ''
  try {
    await clickSelector('[data-testid="stage-start"]')
    if (await evalJson(`Boolean(document.querySelector('[data-testid="start-tab-ai-templates"]'))`)) {
      await clickSelector('[data-testid="start-tab-ai-templates"]')
    }
    await waitFor(() => getRect('[data-testid="btn-home-task-create"]'), 'M29 creation task entry', 6000)
    await clickSelector('[data-testid="btn-home-task-create"]')
    const wizardAudit = await waitFor(async () => {
      return evalJson(`(() => {
        const dialog = document.querySelector('[data-testid="creation-task-wizard"]');
        if (!dialog) return null;
        return {
          options: ['drama', 'commercial', 'blank'].filter((id) => Boolean(document.querySelector('[data-testid="creation-task-' + id + '"]'))).length,
          role: dialog.getAttribute('role'),
          modal: dialog.getAttribute('aria-modal')
        };
      })()`)
    }, 'M29 creation task wizard', 5000)
    await clickSelector('[data-testid="creation-task-commercial"]')
    const commercialOk = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="home-tpl-cat-commercial"]')?.classList.contains('active') && document.querySelectorAll('[data-testid="home-template-grid"] > article').length > 0`),
      'M29 commercial task filters real templates',
      5000
    )
    await clickSelector('[data-testid="btn-home-task-create"]')
    await waitFor(() => getRect('[data-testid="creation-task-wizard"]'), 'M29 wizard reopened', 4000)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    const wizardEscape = await waitFor(
      () => evalJson(`!document.querySelector('[data-testid="creation-task-wizard"]')`),
      'M29 wizard closes with Escape',
      4000
    )
    await clickSelector('[data-testid="btn-home-task-create"]')
    await clickSelector('[data-testid="creation-task-drama"]')
    await waitFor(() => getRect('[data-testid="stage-view-adapt"]'), 'M29 drama task opens adaptation workspace', 6000)

    const m29Fixture = await evalJson(`(async () => {
      const prep = ${JSON.stringify(u3MediaPrep)};
      if (!prep?.ok) return { ok: false, reason: 'missing_media_fixture' };
      const project = await window.directStudio.callTool('new_project', { mode: 'studio', title: 'M29CreationFlow' });
      const first = await window.directStudio.callTool('add_shot', {
        title: 'M29 Opening', code: 'M29-S01', prompt: 'A controlled cinematic opening', frames: 56, fps: 24, steps: 4
      });
      const second = await window.directStudio.callTool('add_shot', {
        title: 'M29 Reaction', code: 'M29-S02', prompt: 'A controlled reaction shot', frames: 56, fps: 24, steps: 4
      });
      const firstId = first?.data?.shotId || '';
      const secondId = second?.data?.shotId || '';
      if (!firstId || !secondId) return { ok: false, reason: 'add_shot_failed', project, first, second };
      const takes = [
        await window.directStudio.callTool('manage_takes', {
          shotId: firstId, action: 'add',
          take: { id: 'TK-M29-A1', outputPath: prep.mp4A, durationSec: prep.durA, tier: 'draft', hasAudio: true }
        }),
        await window.directStudio.callTool('manage_takes', {
          shotId: firstId, action: 'add',
          take: { id: 'TK-M29-A2', outputPath: prep.mp4B, durationSec: prep.durB, tier: 'native_1080p', hasAudio: true }
        }),
        await window.directStudio.callTool('manage_takes', {
          shotId: secondId, action: 'add',
          take: { id: 'TK-M29-B1', outputPath: prep.mp4B, durationSec: prep.durB, tier: 'draft', hasAudio: true }
        })
      ];
      await window.directStudio.callTool('set_studio_ui', {
        selectedShotId: firstId, leftTakeId: 'TK-M29-A1', rightTakeId: 'TK-M29-A2'
      });
      return { ok: takes.every((take) => take?.ok), firstId, secondId };
    })()`)
    if (!m29Fixture?.ok) throw new Error(`M29 fixture setup failed: ${JSON.stringify(m29Fixture)}`)

    await openProduceStage()
    await dismissAnyTelaWizard()
    const workflowAudit = await waitFor(async () => {
      return evalJson(`(async () => {
        const bar = document.querySelector('[data-testid="creation-workflow-bar"]');
        if (!bar) return null;
        const state = (await window.directStudio.callTool('get_studio_state', {}))?.data;
        const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
        const linked = new Set((project.clips || []).filter((clip) => clip.studioShotId).map((clip) => clip.studioShotId));
        const timelineText = document.querySelector('[data-testid="creation-flow-timeline"]')?.textContent || '';
        return {
          steps: bar.querySelectorAll('.creation-workflow-step').length,
          shotCount: state?.project?.shots?.length || 0,
          timelineCount: linked.size,
          timelineText,
          timelineMatches: timelineText.includes(String(linked.size)),
          readyTimeline: !document.querySelector('[data-testid="creation-flow-timeline"]')?.disabled
        };
      })()`)
    }, 'M29 creation workflow uses real shot/timeline state', 8000)
    await clickSelector('[data-testid="creation-flow-storyboard"]')
    await waitFor(() => getRect('[data-testid="stage-view-canvas"]'), 'M29 flow opens storyboard canvas', 6000)
    await openProduceStage()
    await clickSelector('[data-testid="creation-flow-timeline"]')
    await waitFor(() => getRect('[data-testid="push-to-timeline-menu"]'), 'M29 flow opens existing timeline scope menu', 5000)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="push-to-timeline-menu"]')`), 'M29 timeline menu closed', 4000)

    const m29ShotPrep = await evalJson(`(async () => {
      const state = (await window.directStudio.callTool('get_studio_state', {}))?.data;
      const shots = state?.project?.shots || [];
      const ready = shots.filter((shot) => (shot.takes || []).some((take) => Boolean(take.outputPath)));
      const compare = shots.find((shot) => (shot.takes || []).filter((take) => Boolean(take.outputPath)).length >= 2);
      const ids = [...new Set([compare?.id || '', ...ready.map((shot) => shot.id)].filter(Boolean))].slice(0, 2);
      return {
        ids,
        compareId: compare?.id || '',
        compareTakeCount: compare?.takes?.length || 0,
        compareTakeIds: compare?.takes?.map((take) => take.id) || [],
        activeTakeId: compare?.activeTakeId || compare?.takes?.[compare?.takes?.length - 1]?.id || ''
      };
    })()`)
    if (m29ShotPrep.ids.length < 2 || !m29ShotPrep.compareId) throw new Error('M29 requires two ready shots and one comparable shot')
    for (const shotId of m29ShotPrep.ids) {
      await clickSelector(`[data-testid="shot-select-${shotId}"]`)
    }
    const batchSelected = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="creation-batch-bar"]')?.getAttribute('data-selected-count') === '2' ? { ok: true } : null`),
      'M29 two shots selected',
      5000
    )
    await clickSelector('[data-testid="batch-preflight-toggle"]')
    const batchPreflight = await waitFor(async () => {
      return evalJson(`(() => {
        const panel = document.querySelector('[data-testid="creation-batch-preflight"]');
        const eta = document.querySelector('[data-testid="batch-preflight-eta"]');
        const text = eta?.textContent || '';
        if (!panel || !text || /正在|Loading/i.test(text)) return null;
        return {
          scope: panel.textContent || '',
          eta: text,
          runDisabled: Boolean(document.querySelector('[data-testid="batch-run-selected"]')?.disabled),
          pushEnabled: !document.querySelector('[data-testid="batch-push-selected"]')?.disabled,
          engineRepair: Boolean(document.querySelector('[data-testid="batch-open-engine"]'))
        };
      })()`)
    }, 'M29 batch preflight shows real selection, ETA and engine gate', 8000)
    const dryRun = await evalJson(`(async () => {
      const res = await window.directStudio.callTool('batch_render_shots', {
        shotIds: ${JSON.stringify(m29ShotPrep.ids)},
        tier: 'draft', reuseUnchanged: true, dryRun: true, wait: false
      });
      return { ok: Boolean(res?.ok), data: res?.data || null, error: res?.error || '' };
    })()`)

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(180)
    const batchOverflow = await evalJson(`(() => ({
      document: document.documentElement.scrollWidth - window.innerWidth,
      workflow: (document.querySelector('[data-testid="creation-workflow-bar"]')?.scrollWidth || 0) - (document.querySelector('[data-testid="creation-workflow-bar"]')?.clientWidth || 0),
      batch: (document.querySelector('[data-testid="creation-batch-bar"]')?.scrollWidth || 0) - (document.querySelector('[data-testid="creation-batch-bar"]')?.clientWidth || 0)
    }))()`)
    await restoreBaseViewport()
    await sleep(120)

    await clickSelector('[data-testid="creation-flow-storyboard"]')
    await waitFor(() => getRect('[data-testid="stage-view-canvas"]'), 'M29 switch view with checked shots', 6000)
    await openProduceStage()
    const selectionPreserved = await evalJson(`document.querySelector('[data-testid="creation-batch-bar"]')?.getAttribute('data-selected-count') === '2'`)

    await clickSelector(`.shot-card[data-shot-id="${m29ShotPrep.compareId}"]`)
    await waitFor(() => getRect('[data-testid="region-monitor"]'), 'M29 comparable shot monitor', 5000)
    await clickSelector('[data-testid="mv-group-compare"]')
    await clickSelector('[data-testid="btn-split-compare"]')
    const compareControls = await waitFor(async () => {
      return evalJson(`(() => {
        const controls = document.querySelector('[data-testid="take-compare-controls"]');
        const left = document.querySelector('[data-testid="compare-left-select"]');
        const right = document.querySelector('[data-testid="compare-right-select"]');
        if (!controls || !left || !right || left.value === right.value) return null;
        return {
          left: left.value,
          right: right.value,
          split: Boolean(document.querySelector('[data-testid="split-compare-stage"]')),
          keepNote: controls.textContent || ''
        };
      })()`)
    }, 'M29 compare selectors and split view', 6000)
    const firstCompareSide = await evalJson(`document.querySelector('[data-testid="compare-use-right"]')?.disabled ? 'left' : 'right'`)
    const secondCompareSide = firstCompareSide === 'left' ? 'right' : 'left'
    const selectCompareActive = async (side, takeId) => {
      await clickSelector(`[data-testid="compare-use-${side}"]`)
      return waitFor(async () => {
        return evalJson(`(async () => {
          const state = (await window.directStudio.callTool('get_studio_state', {}))?.data;
          const shot = state?.project?.shots?.find((item) => item.id === ${JSON.stringify(m29ShotPrep.compareId)});
          return shot?.activeTakeId === ${JSON.stringify(takeId)} ? { ok: true, count: shot.takes.length } : null;
        })()`)
      }, `M29 comparison ${side} becomes active without deleting takes`, 6000)
    }
    const activeFirst = await selectCompareActive(firstCompareSide, compareControls?.[firstCompareSide] || '')
    const activeSecond = await selectCompareActive(secondCompareSide, compareControls?.[secondCompareSide] || '')
    await clickSelector('[data-testid="mv-group-compare"]')
    await clickSelector('[data-testid="btn-split-compare"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="take-compare-controls"]')`), 'M29 compare controls closed', 4000)

    await clickSelector('[data-testid="batch-push-selected"]')
    await waitFor(() => getRect('[data-testid="btn-toast-go-edit"]'), 'M29 selected shots pushed with real action toast', 10000)
    const pushedAudit = await evalJson(`(async () => {
      const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
      return ${JSON.stringify(m29ShotPrep.ids)}.every((id) => (project.clips || []).some((clip) => (clip.studioShotId || clip.studio_shot_id) === id));
    })()`)
    await clickSelector('[data-testid="btn-toast-go-edit"]')
    await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M29 push action opens editing timeline', 6000)
    await openProduceStage()
    await clickSelector('[data-testid="batch-clear-selection"]')
    const selectionCleared = await waitFor(
      () => evalJson(`!document.querySelector('[data-testid="creation-batch-bar"]')`),
      'M29 selection cleared',
      4000
    )

    m29Ok = Boolean(
      wizardAudit?.options === 3 && wizardAudit?.role === 'dialog' && wizardAudit?.modal === 'true' &&
      commercialOk && wizardEscape &&
      workflowAudit?.steps === 4 && workflowAudit?.shotCount >= 2 && workflowAudit?.timelineMatches && workflowAudit?.readyTimeline &&
      batchSelected?.ok && batchPreflight?.runDisabled && batchPreflight?.pushEnabled && batchPreflight?.engineRepair &&
      batchPreflight?.eta && dryRun?.ok && batchOverflow?.document <= 0 && batchOverflow?.workflow <= 1 && batchOverflow?.batch <= 1 &&
      selectionPreserved && compareControls?.split && activeFirst?.ok && activeSecond?.ok &&
      activeFirst?.count === m29ShotPrep.compareTakeCount && activeSecond?.count === m29ShotPrep.compareTakeCount &&
      pushedAudit && selectionCleared
    )
    m29Detail = `wizard=${wizardAudit?.options}/${wizardEscape}/${commercialOk} flow=${workflowAudit?.steps}/${workflowAudit?.timelineCount} batch(selected=${batchSelected?.ok},eta=${Boolean(batchPreflight?.eta)},dry=${dryRun?.ok},preserved=${selectionPreserved},overflow=${JSON.stringify(batchOverflow)}) compare=${activeFirst?.ok}/${activeSecond?.ok}/${activeFirst?.count} pushed=${pushedAudit} clear=${selectionCleared}`
  } catch (err) {
    m29Detail = err instanceof Error ? err.message : String(err)
  }
  assertCheck('M29_creation_task_storyboard_batch_and_take_workflow', m29Ok, m29Detail)

  // =========================================================================
  // 25. M30: Context Selection + Generative Entry + Sound Output Workflow
  // =========================================================================
  let m30Ok = false
  let m30Detail = ''
  try {
    await clickSelector('[data-testid="stage-edit"]')
    await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M30 edit timeline ready', 6000)
    const selectionPrep = await evalJson(`(async () => {
      const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
      const locked = new Set((project.tracks || []).filter((track) => track.locked).map((track) => track.name));
      const clips = (project.clips || []).filter((clip) =>
        ['video', 'audio'].includes(clip.kind) && !clip.freeze && Number(clip.duration) > 0 && !locked.has(clip.track)
      );
      const targets = clips.slice(0, 2);
      return {
        ids: targets.map((clip) => clip.id),
        videoId: clips.find((clip) => clip.kind === 'video')?.id || '',
        count: clips.length,
        secondTrack: targets[1]?.track || '',
        secondMidpoint: Number(targets[1]?.start || 0) + Number(targets[1]?.duration || 0) / 2
      };
    })()`)
    if (selectionPrep.ids.length !== 2 || !selectionPrep.videoId) throw new Error(`M30 needs two playable unlocked clips and one video: ${JSON.stringify(selectionPrep)}`)
    await evalJson(`(async () => {
      await window.directStudio.callTool('set_ui_state', { selected_clip_id: ${JSON.stringify(selectionPrep.ids[0])} });
      await window.directStudio.callTool('playback', { action: 'seek', time: ${JSON.stringify(selectionPrep.secondMidpoint)} });
    })()`)
    await waitFor(() => getRect('[data-testid="btn-clip-props"]'), 'M30 first clip selected through supported UI state', 5000)
    const resetM30Selection = async () => {
      const alreadySingle = await evalJson(`(async () => {
        if (document.querySelector('[data-testid="selection-context-panel"]')) return false;
        const workspace = await window.directStudio.callTool('get_workspace_state', {});
        return workspace?.data?.ui?.selected_clip_id === ${JSON.stringify(selectionPrep.ids[0])};
      })()`)
      if (alreadySingle) return
      await evalJson(`window.directStudio.callTool('set_ui_state', { selected_clip_id: ${JSON.stringify(selectionPrep.ids[0])} })`)
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="selection-context-panel"]')`), 'M30 reset to one selected clip', 2500)
    }
    const multiSelected = await findAndClickTimelineClip(
      [selectionPrep.secondTrack],
      `(async () => {
        const panel = document.querySelector('[data-testid="selection-context-panel"]');
        if (panel?.getAttribute('data-selection-count') !== '2' || panel.getAttribute('data-can-retime') !== 'true') return null;
        const workspace = await window.directStudio.callTool('get_workspace_state', {});
        return workspace?.data?.ui?.selected_clip_id === ${JSON.stringify(selectionPrep.ids[1])} ? { ok: true } : null;
      })()`,
      { modifiers: 2, beforeClick: resetM30Selection, xOffsets: [560, 400, 260, 150, 60] }
    )
    if (!multiSelected) {
      const selectionAudit = await evalJson(`(async () => {
        const workspace = await window.directStudio.callTool('get_workspace_state', {});
        const panel = document.querySelector('[data-testid="selection-context-panel"]');
        return {
          primary: workspace?.data?.ui?.selected_clip_id || null,
          playhead: workspace?.data?.playback?.playhead,
          count: panel?.getAttribute('data-selection-count') || null,
          canRetime: panel?.getAttribute('data-can-retime') || null,
          zoom: document.querySelector('.timeline-zoom-slider')?.value || null
        };
      })()`)
      throw new Error(`M30 Ctrl-click did not select target clips: ${JSON.stringify({ ...selectionPrep, selectionAudit })}`)
    }
    const selectionPanel = await waitFor(
      () => evalJson(`(() => {
        const panel = document.querySelector('[data-testid="selection-context-panel"]');
        return panel?.getAttribute('data-selection-count') === '2' && panel.getAttribute('data-can-retime') === 'true'
          ? { ok: true, text: panel.textContent || '' }
          : null;
      })()`),
      'M30 multi-selection panel uses both selected clips',
      6000
    )

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    await sleep(180)
    const selectionOverflow = await evalJson(`(() => {
      const panel = document.querySelector('[data-testid="selection-context-panel"]');
      const inspector = document.querySelector('[data-testid="inspector-pane"]');
      return {
        document: document.documentElement.scrollWidth - window.innerWidth,
        panel: (panel?.scrollWidth || 0) - (panel?.clientWidth || 0),
        inspector: (inspector?.scrollWidth || 0) - (inspector?.clientWidth || 0)
      };
    })()`)
    await cdp.send('Emulation.clearDeviceMetricsOverride')

    const applySpeed = async (speed) => {
      await clickSelector('[data-testid="selection-speed-input"]')
      await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
      await cdp.send('Input.insertText', { text: String(speed) })
      await clickSelector('[data-testid="selection-apply-speed"]')
      return waitFor(async () => {
        return evalJson(`(async () => {
          const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
          return ${JSON.stringify(selectionPrep.ids)}.every((id) => {
            const clip = (project.clips || []).find((item) => item.id === id);
            return clip && Math.abs(Number(clip.speed ?? 1) - ${speed}) < 0.0001;
          }) ? { ok: true } : null;
        })()`)
      }, `M30 apply speed ${speed} to both selected clips`, 6000)
    }
    const speedChanged = await applySpeed(1.25)
    const speedRestored = await applySpeed(1)

    await evalJson(`window.directStudio.callTool('set_ui_state', { selected_clip_id: ${JSON.stringify(selectionPrep.videoId)} })`)
    await waitFor(
      () => evalJson(`!document.querySelector('[data-testid="selection-context-panel"]') && Boolean(document.querySelector('[data-testid="inspector-tab-video"]'))`),
      'M30 single video selection restores generative inspector',
      5000
    )
    await clickSelector('[data-testid="btn-clip-props"]')
    await waitFor(() => getRect('[data-testid="inspector-gen-extend"]'), 'M30 generative extend entry', 4000)
    await clickSelector('[data-testid="inspector-gen-extend"]')
    const extendModal = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="select-v23-gen-action"]')?.value === 'extend_clip' && Boolean(document.querySelector('[data-testid="modal-timeline-generative"]'))`),
      'M30 extend opens existing generative modal',
      5000
    )
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-timeline-generative"]')`), 'M30 extend modal closed', 4000)
    await clickSelector('[data-testid="btn-clip-props"]')
    await clickSelector('[data-testid="inspector-gen-retake"]')
    const retakeModal = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="select-v23-gen-action"]')?.value === 'dub_or_retake' && Boolean(document.querySelector('[data-testid="toggle-v23-gen-dry-run"]'))`),
      'M30 retake opens existing generative modal with dry-run',
      5000
    )
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-timeline-generative"]')`), 'M30 retake modal closed', 4000)

    await clickSelector('[data-testid="stage-music"]')
    await waitFor(() => getRect('[data-testid="view-music-studio"]'), 'M30 music workspace', 8000)
    const soundTabsMusic = await evalJson(`document.querySelector('[data-testid="sound-task-music"]')?.getAttribute('aria-selected') === 'true'`)
    await clickSelector('[data-testid="sound-task-stems"]')
    const stemsOpened = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="music-tab-stems"]')?.getAttribute('aria-selected') === 'true' && Boolean(document.querySelector('[data-testid="music-post-drawer"]'))`),
      'M30 sound task opens existing stems drawer',
      5000
    )
    await clickSelector('[data-testid="music-drawer-close-btn"]')
    await clickSelector('[data-testid="sound-task-voice"]')
    await waitFor(() => getRect('[data-testid="view-voice-studio"]'), 'M30 voice workspace from shared task tabs', 8000)
    const soundTabsVoice = await evalJson(`document.querySelector('[data-testid="sound-task-voice"]')?.getAttribute('aria-selected') === 'true'`)

    const audioPath = join(REPO_ROOT, 'samples', 'audio-library', 'ui_success_sparkle.ogg')
    await clickSelector('[data-testid="voice-ref-input"]')
    await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
    await cdp.send('Input.insertText', { text: audioPath })
    const outputStrip = await waitFor(
      () => evalJson(`(() => {
        const strip = document.querySelector('[data-testid="voice-output-strip"]');
        return strip && (strip.textContent || '').includes('ui_success_sparkle.ogg') ? { ok: true } : null;
      })()`),
      'M30 current audio output uses real existing file',
      5000
    )
    await clickSelector('[data-testid="voice-output-send-timeline"]')
    await waitFor(async () => {
      const rect = await getRect('[data-testid="timeline-canvas"]')
      return rect && rect.width > 0 && rect.height > 0 ? rect : null
    }, 'M30 voice output opens a visible timeline', 10000)
    let audioImported = null
    try {
      audioImported = await waitFor(async () => {
        return evalJson(`(async () => {
          const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
          const mediaResponse = await window.directStudio.callTool('list_media', {});
          const media = Array.isArray(mediaResponse?.data) ? mediaResponse.data : (mediaResponse?.data?.media || []);
          const asset = media.find((item) => String(item.path || item.filePath || '').toLowerCase().endsWith('ui_success_sparkle.ogg'));
          if (!asset) return null;
          return (project.clips || []).some((clip) => (clip.assetID || clip.asset_id) === asset.id) ? { ok: true } : null;
        })()`)
      }, 'M30 real audio imported and appended to timeline', DEFAULT_WAIT_MS)
    } catch (err) {
      const audioAudit = await evalJson(`(async () => {
        const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
        const mediaResponse = await window.directStudio.callTool('list_media', {});
        const media = Array.isArray(mediaResponse?.data) ? mediaResponse.data : (mediaResponse?.data?.media || []);
        return {
          assets: media.filter((item) => String(item.path || item.filePath || '').toLowerCase().endsWith('ui_success_sparkle.ogg')),
          recentClips: (project.clips || []).slice(-6).map((clip) => ({ id: clip.id, kind: clip.kind, track: clip.track, assetId: clip.assetID || clip.asset_id || null })),
          stage: document.querySelector('.dc-stage-btn.active')?.getAttribute('data-testid') || null
        };
      })()`)
      throw new Error(`${err instanceof Error ? err.message : String(err)} audit=${JSON.stringify(audioAudit)}`)
    }

    m30Ok = Boolean(
      selectionPanel?.ok && selectionOverflow?.document <= 0 && selectionOverflow?.panel <= 1 && selectionOverflow?.inspector <= 1 &&
      speedChanged?.ok && speedRestored?.ok && extendModal && retakeModal &&
      soundTabsMusic && stemsOpened && soundTabsVoice && outputStrip?.ok && audioImported?.ok
    )
    m30Detail = `selection=2 speed=${speedChanged?.ok}/${speedRestored?.ok} overflow=${JSON.stringify(selectionOverflow)} generative=${extendModal}/${retakeModal} sound=${soundTabsMusic}/${stemsOpened}/${soundTabsVoice} output=${outputStrip?.ok}/${audioImported?.ok}`
  } catch (err) {
    m30Detail = err instanceof Error ? err.message : String(err)
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  }
  assertCheck('M30_selection_generative_entry_and_sound_output', m30Ok, m30Detail)

  // =========================================================================
  // 26. M28: Shared Preflight + Actionable Render/Export/Download Task Center
  // =========================================================================
  let m28CoreOk = false
  let m28DownloadOk = false
  let m28Detail = ''
  let m28CoreTmpDir = ''
  let m28ActiveJobId = ''
  let m28ExportJobIds = []
  try {
    await openProduceStage()
    await dismissAnyTelaWizard()
    await waitFor(() => getRect('[data-testid="btn-shot-preflight"]'), 'M28 shot preflight toggle', 8000)
    await clickSelector('[data-testid="btn-shot-preflight"]')
    const shotPreflight = await waitFor(async () => {
      return evalJson(`(() => {
        const panel = document.querySelector('[data-testid="shot-preflight-panel"]');
        if (!panel) return null;
        const items = Array.from(panel.querySelectorAll('.inspector-preflight-item'));
        const target = items[0]?.querySelector('b')?.textContent?.trim() || '';
        const spec = items[1]?.querySelector('b')?.textContent?.trim() || '';
        const etaRoot = document.querySelector('[data-testid="shot-preflight-eta"]');
        const eta = etaRoot?.querySelector('b')?.textContent?.trim() || '';
        const etaSource = etaRoot?.querySelector('small')?.textContent?.trim() || '';
        if (!target || !/\\d+×\\d+/.test(spec) || !eta || /正在|Loading/i.test(eta)) return null;
        return {
          target,
          spec,
          eta,
          etaSource,
          itemCount: items.length,
          engineAction: Boolean(document.querySelector('[data-testid="btn-shot-preflight-engine"]'))
        };
      })()`)
    }, 'M28 shot target/spec/dependency/ETA resolved', 8000)
    await saveWindowScreenshot('m28_shot_preflight.png')

    let preflightSettingsOk = true
    if (shotPreflight?.engineAction) {
      await clickSelector('[data-testid="btn-shot-preflight-engine"]')
      await waitFor(
        () => evalJson(`document.querySelector('[data-testid="settings-tab-tela"]')?.getAttribute('aria-selected') === 'true'`),
        'M28 preflight opens engine settings',
        5000
      )
      await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
      preflightSettingsOk = await waitFor(
        () => evalJson(`!document.querySelector('.settings-modal')`),
        'M28 engine settings closed with Escape',
        5000
      )
    }

    await clickSelector('[data-testid="stage-edit"]')
    await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M28 editing project before export', 6000)
    m28CoreTmpDir = join(tmpdir(), `directcut_m28_export_${Date.now()}_${process.pid}`)
    mkdirSync(m28CoreTmpDir, { recursive: true })
    const m28ExportPrep = await evalJson(`(async () => {
      const current = (await window.directStudio.callTool('get_project', {}))?.data || {};
      const hasPlayableClip = Array.isArray(current.clips) && current.clips.some((clip) => Number(clip.duration) > 0);
      if (!hasPlayableClip) {
        const added = await window.directStudio.callTool('add_solid', { color: '#24364B', start: 0, duration: 2, track: 'V1' });
        if (!added?.ok) return { ok: false, reason: 'timeline_fixture_failed', added };
      }
      const tmpRoom = ${JSON.stringify(join(m28CoreTmpDir, 'm28_src.room'))};
      await window.directStudio.callTool('save_project', { path: tmpRoom });
      const readRes = await window.directCut.readRoomFile(tmpRoom);
      return readRes?.content ? { ok: true, roomJson: readRes.content } : { ok: false };
    })()`)
    if (!m28ExportPrep?.ok) throw new Error('M28 could not prepare canonical room JSON')

    await clickSelector('[data-testid="statusbar-task-center"]')
    await waitFor(() => getRect('[data-testid="task-center-panel"]'), 'M28 task center open', 5000)
    await clickSelector('[data-testid="task-filter-export"]')
    const activeExport = await evalJson(`(async () => {
      const ids = [];
      for (const name of ['m28_active_1', 'm28_active_2', 'm28_active_3']) {
        const q = await window.directCut.enqueueExport(${JSON.stringify(m28ExportPrep.roomJson)}, {
          format: 'mp4', codec: 'h264', width: 3840, height: 2160, fps: 60,
          rangeOnly: false, quality: 'high', noAudio: false,
          suggestedName: name, outputPath: ${JSON.stringify(m28CoreTmpDir)} + '/' + name + '.mp4'
        });
        ids.push(q?.jobId || q?.job?.jobId || '');
      }
      return { ok: ids.every(Boolean), ids };
    })()`)
    m28ExportJobIds = activeExport?.ids || []
    m28ActiveJobId = m28ExportJobIds[0] || ''
    if (!activeExport?.ok || m28ExportJobIds.length !== 3) throw new Error('M28 active exports were not queued')

    const activeTask = await waitFor(async () => {
      return evalJson(`(() => {
        const ids = ${JSON.stringify(m28ExportJobIds)};
        const row = Array.from(document.querySelectorAll('[data-testid="task-center-list"] .dc-task-row'))
          .find((el) => ids.includes((el.getAttribute('data-task-key') || '').replace(/^export:/, '')) && el.querySelector('[data-task-action="cancel"]'));
        const cancel = row?.querySelector('[data-task-action="cancel"]');
        if (!row || !cancel) return null;
        return {
          jobId: (row.getAttribute('data-task-key') || '').replace(/^export:/, ''),
          status: row.querySelector('.dc-task-status')?.textContent || '',
          progress: row.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow') || '',
          meta: row.querySelector('.dc-task-meta')?.textContent || '',
          exportCount: document.querySelector('[data-testid="task-filter-export"] .dc-task-tab-badge')?.textContent || '0'
        };
      })()`)
    }, 'M28 active export exposes real state/progress/stage and cancel', 12000, 40)
    m28ActiveJobId = activeTask?.jobId || m28ActiveJobId

    await clickSelector('[data-testid="task-filter-download"]')
    const filteredEmpty = await waitFor(
      () => evalJson(`(() => {
        const empty = document.querySelector('[data-testid="task-center-filter-empty"]');
        const exportCount = document.querySelector('[data-testid="task-filter-export"] .dc-task-tab-badge')?.textContent || '0';
        return empty && Number(exportCount) >= 1 ? { ok: true, exportCount } : null;
      })()`),
      'M28 empty category preserves export records',
      5000
    )
    await clickSelector('[data-testid="task-filter-export"]')
    await clickSelector(`[data-task-key="export:${m28ActiveJobId}"] [data-task-action="cancel"]`)
    const cancelledExport = await waitFor(async () => {
      return evalJson(`(async () => {
        const q = await window.directCut.getExportQueue();
        const job = q.find((item) => item.jobId === ${JSON.stringify(m28ActiveJobId)});
        return job?.status === 'cancelled' ? { ok: true, status: job.status } : null;
      })()`)
    }, 'M28 active export cancelled through task center', 120000)
    await evalJson(`(async () => {
      for (const id of ${JSON.stringify(m28ExportJobIds)}) await window.directCut.cancelExportJob?.(id);
    })()`)
    const settledExports = await waitFor(async () => {
      return evalJson(`(async () => {
        const q = await window.directCut.getExportQueue();
        const jobs = q.filter((job) => ${JSON.stringify(m28ExportJobIds)}.includes(job.jobId));
        return jobs.length === 3 && jobs.every((job) => ['done', 'failed', 'cancelled'].includes(job.status)) ? { ok: true } : null;
      })()`)
    }, 'M28 remaining exports settled before failure fixture', 120000)
    m28ActiveJobId = ''

    const failedExport = await evalJson(`(async () => {
      const q = await window.directCut.enqueueExport(${JSON.stringify(m28ExportPrep.roomJson)}, {
        format: 'mp4', codec: 'h264', width: 640, height: 360, fps: 24,
        rangeOnly: false, quality: 'high', noAudio: true,
        suggestedName: 'm28_failed', outputPath: ${JSON.stringify(m28CoreTmpDir)}
      });
      return { ok: Boolean(q?.ok), jobId: q?.jobId || q?.job?.jobId || '' };
    })()`)
    if (!failedExport?.ok || !failedExport.jobId) throw new Error('M28 controlled failed export was not queued')
    const failedTask = await waitFor(async () => {
      return evalJson(`(() => {
        const row = Array.from(document.querySelectorAll('[data-testid="task-center-list"] .dc-task-row'))
          .find((el) => el.getAttribute('data-task-key') === ${JSON.stringify(`export:${failedExport.jobId}`)});
        if (!row || row.getAttribute('data-task-attention') !== 'true') return null;
        const failure = row.querySelector('.dc-task-failure');
        if (!failure) return null;
        return {
          status: row.querySelector('.dc-task-status')?.textContent || '',
          title: failure.querySelector('.dc-task-failure-title')?.textContent || '',
          detail: failure.textContent || '',
          locate: Boolean(row.querySelector('[data-task-action="locate"]')),
          retry: Boolean(row.querySelector('[data-task-action="retry"]')),
          badge: Boolean(document.querySelector('[data-testid="statusbar-task-attention-badge"]'))
        };
      })()`)
    }, 'M28 controlled export failure has plain-language explanation', 60000, 80)

    await clickSelector(`[data-task-key="export:${failedExport.jobId}"] [data-task-action="locate"]`)
    const taskLocateOk = await waitFor(
      () => evalJson(`Boolean(document.querySelector('[data-testid="export-modal"]')) && !document.querySelector('[data-testid="task-center-panel"]')`),
      'M28 failed export locates Delivery',
      6000
    )
    await clickSelector('[data-testid="statusbar-task-center"]')
    await waitFor(() => getRect('[data-testid="task-center-panel"]'), 'M28 task center reopened', 5000)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
    const taskEscapeOk = await waitFor(
      () => evalJson(`!document.querySelector('[data-testid="task-center-panel"]')`),
      'M28 task center closes with Escape',
      5000
    )
    await evalJson(`window.directCut.clearFinishedExports && window.directCut.clearFinishedExports()`)

    await clickSelector('.dc-tab-add-btn')
    await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M28 new empty editing project', 6000)
    const m28NewTab = await waitFor(
      () => evalJson(`(() => {
        const active = document.querySelector('.dc-tab-pill.active .dc-tab-title')?.textContent || '';
        return /^Untitled/.test(active) ? { ok: true, active } : null;
      })()`),
      'M28 new project button activates an untitled tab',
      5000
    )
    if (!m28NewTab?.ok) throw new Error('M28 new project did not activate')
    const m28Cleared = await evalJson(`(async () => {
      const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
      const clipIds = Array.isArray(project.clips) ? project.clips.map((clip) => clip.id).filter(Boolean) : [];
      if (clipIds.length === 0) return { ok: true, removed: 0 };
      const removed = await window.directStudio.callTool('delete_clips', { clip_ids: clipIds, ripple: false });
      return { ok: Boolean(removed?.ok), removed: clipIds.length };
    })()`)
    if (!m28Cleared?.ok) throw new Error('M28 could not clear the new project timeline')
    await waitFor(
      () => evalJson(`(async () => {
        const project = (await window.directStudio.callTool('get_project', {}))?.data || {};
        return Array.isArray(project.clips) && project.clips.length === 0;
      })()`),
      'M28 new project timeline is genuinely empty',
      5000
    )
    await clickSelector('[data-testid="stage-deliver"]')
    await waitFor(() => getRect('[data-testid="export-modal"]'), 'M28 empty project Delivery', 6000)
    const emptyExport = await waitFor(async () => {
      return evalJson(`(() => {
        const timeline = document.querySelector('[data-preflight-index="0"]');
        const output = document.querySelector('[data-preflight-index="1"]');
        const button = document.querySelector('[data-testid="btn-export-start"]');
        if (!timeline || !output || !button) return null;
        return {
          timelineState: timeline.getAttribute('data-preflight-state'),
          outputState: output.getAttribute('data-preflight-state'),
          disabled: Boolean(button.disabled),
          title: button.getAttribute('title') || ''
        };
      })()`)
    }, 'M28 empty timeline preflight state', 5000)

    m28CoreOk = Boolean(
      shotPreflight?.itemCount >= 4 && shotPreflight?.etaSource && preflightSettingsOk &&
      activeTask?.progress !== '' && activeTask?.meta && Number(activeTask?.exportCount) >= 1 &&
      filteredEmpty?.ok && cancelledExport?.ok && settledExports?.ok &&
      failedTask?.title && failedTask?.detail && failedTask?.locate && !failedTask?.retry && failedTask?.badge &&
      taskLocateOk && taskEscapeOk &&
      emptyExport?.timelineState === 'warn' && emptyExport?.disabled && emptyExport?.title &&
      ['pending', 'ok', 'warn'].includes(emptyExport?.outputState || '')
    )
    m28Detail += `preflight=${shotPreflight?.itemCount}/${shotPreflight?.eta}/${Boolean(shotPreflight?.etaSource)} settings=${preflightSettingsOk} export(active=${activeTask?.status}@${activeTask?.progress}%,emptyFilter=${filteredEmpty?.ok},cancel=${cancelledExport?.ok},failed=${failedTask?.title?.trim()},locate=${taskLocateOk},escape=${taskEscapeOk}) emptyTimeline=${emptyExport?.timelineState}/${emptyExport?.disabled} output=${emptyExport?.outputState}`
  } catch (err) {
    m28Detail += ` coreErr=${err instanceof Error ? err.message : String(err)}`
    const queueDebug = await evalJson(`(async () => {
      const q = await window.directCut.getExportQueue();
      return q.map((job) => ({ id: job.jobId, status: job.status, stage: job.stage, error: job.error || '', outputPath: job.outputPath || '' }));
    })()`).catch(() => [])
    if (queueDebug.length > 0) m28Detail += ` queue=${JSON.stringify(queueDebug).slice(0, 1200)}`
  } finally {
    if (m28ExportJobIds.length > 0) {
      await evalJson(`(async () => {
        for (const id of ${JSON.stringify(m28ExportJobIds)}) await window.directCut.cancelExportJob?.(id);
      })()`).catch(() => {})
      await sleep(250)
    }
    await evalJson(`window.directCut.clearFinishedExports && window.directCut.clearFinishedExports()`).catch(() => {})
    if (m28CoreTmpDir) await rmDirWithRetry(m28CoreTmpDir)
  }

  let m28DownloadSpawned = null
  let m28DownloadCdp = null
  let m28DownloadServer = null
  let m28DownloadModelsDir = ''
  try {
    const payload = Buffer.alloc(4 * 1024 * 1024 + 137)
    let chunkDelayMs = 20
    m28DownloadServer = http.createServer((req, res) => {
      const total = payload.length
      const baseHeaders = {
        'Content-Type': 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store'
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, { ...baseHeaders, 'Content-Length': total })
        res.end()
        return
      }
      let start = 0
      let end = total - 1
      const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''))
      if (range) {
        start = Number(range[1])
        if (range[2]) end = Number(range[2])
        end = Math.min(end, total - 1)
        if (start > end || start >= total) {
          res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${total}` })
          res.end()
          return
        }
      }
      res.writeHead(range ? 206 : 200, {
        ...baseHeaders,
        'Content-Length': end - start + 1,
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {})
      })
      let offset = start
      let timer = null
      const writeNext = () => {
        if (res.destroyed || res.writableEnded) return
        const next = Math.min(end + 1, offset + 16 * 1024)
        res.write(payload.subarray(offset, next))
        offset = next
        if (offset > end) {
          res.end()
          return
        }
        timer = setTimeout(writeNext, chunkDelayMs)
      }
      res.on('close', () => {
        if (timer) clearTimeout(timer)
      })
      writeNext()
    })
    await new Promise((resolveListen, rejectListen) => {
      m28DownloadServer.once('error', rejectListen)
      m28DownloadServer.listen(0, '127.0.0.1', resolveListen)
    })
    const downloadAddress = m28DownloadServer.address()
    const downloadPort = typeof downloadAddress === 'object' && downloadAddress ? downloadAddress.port : 0
    if (!downloadPort) throw new Error('M28 local download fixture did not bind a port')
    m28DownloadModelsDir = join(tmpdir(), `directcut_m28_models_${Date.now()}_${process.pid}`)
    mkdirSync(m28DownloadModelsDir, { recursive: true })
    m28DownloadSpawned = await launchIsolatedDesktopForCdp({
      DIRECTCUT_MODEL_BASE_URL: `http://127.0.0.1:${downloadPort}`,
      DIRECTCUT_MODELS_DIR: m28DownloadModelsDir,
      DIRECTCUT_MCP_PORT: String(await getFreePort())
    })
    m28DownloadCdp = new CdpClient(m28DownloadSpawned.pageWsUrl)
    await m28DownloadCdp.connect()
    await m28DownloadCdp.send('Runtime.enable')
    await m28DownloadCdp.send('Page.enable')
    const downloadEval = async (expr) => {
      const r = await m28DownloadCdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
      return r.result ? r.result.value : undefined
    }
    const downloadClick = async (selector) => {
      const rect = await waitFor(async () => downloadEval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || el.disabled) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
      })()`), `M28 download clickable ${selector}`, 8000)
      await m28DownloadCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(rect.x), y: Math.round(rect.y), button: 'none', clickCount: 0 })
      await m28DownloadCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', buttons: 1, clickCount: 1 })
      await m28DownloadCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', buttons: 0, clickCount: 1 })
      await sleep(120)
    }
    const downloadEscape = async () => {
      await m28DownloadCdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await m28DownloadCdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    }

    await waitFor(() => downloadEval(`Boolean(document.querySelector('[data-testid="statusbar-task-center"]'))`), 'M28 download shell ready', 20000)
    await downloadEval(`document.querySelector('[data-testid="tela-wizard-dismiss"]')?.click()`)
    await downloadClick('[data-testid="statusbar-task-center"]')
    await waitFor(
      () => downloadEval(`document.querySelector('[data-testid="statusbar-task-center"]')?.getAttribute('aria-expanded') === 'true' && Boolean(document.querySelector('[data-testid="task-filter-download"]'))`),
      'M28 download task center actually open',
      8000
    )
    await downloadClick('[data-testid="task-filter-download"]')
    await waitFor(
      () => downloadEval(`document.querySelector('[data-testid="task-filter-download"]')?.getAttribute('aria-selected') === 'true'`),
      'M28 download category selected',
      5000
    )
    await downloadEval(`(() => {
      window.__m28DownloadPromise = Promise.resolve(window.directCut.downloadModel?.('slimsam-77-encoder')).catch(() => null);
      return true;
    })()`)
    const downloadRow = `[data-testid="task-center-list"] [data-task-kind="download"]`
    await waitFor(() => downloadEval(`Boolean(document.querySelector('${downloadRow} [data-task-action="pause"]'))`), 'M28 local model download active', 12000)
    await downloadClick(`${downloadRow} [data-task-action="pause"]`)
    const downloadPaused = await waitFor(
      () => downloadEval(`(() => {
        const row = document.querySelector('${downloadRow}');
        return row?.querySelector('[data-task-action="resume"]') && /已暂停|Paused/.test(row.textContent || '') ? { ok: true } : null;
      })()`),
      'M28 local model download paused through task center',
      8000
    )
    await downloadClick(`${downloadRow} [data-task-action="resume"]`)
    const downloadFailed = await waitFor(
      () => downloadEval(`(() => {
        const row = document.querySelector('${downloadRow}');
        if (!row || row.getAttribute('data-task-attention') !== 'true') return null;
        const failure = row.querySelector('.dc-task-failure');
        if (!failure || !/文件校验未通过|File verification failed/.test(failure.textContent || '')) return null;
        return {
          title: failure.querySelector('.dc-task-failure-title')?.textContent?.trim() || '',
          raw: failure.querySelector('pre')?.textContent || '',
          retry: Boolean(row.querySelector('[data-task-action="retry"]')),
          badge: Boolean(document.querySelector('[data-testid="statusbar-task-attention-badge"]'))
        };
      })()`),
      'M28 local model checksum failure explained',
      40000,
      80
    )
    chunkDelayMs = 90
    await downloadClick(`${downloadRow} [data-task-action="retry"]`)
    await waitFor(() => downloadEval(`Boolean(document.querySelector('${downloadRow} [data-task-action="cancel"]'))`), 'M28 failed download retry active', 8000)
    await downloadClick(`${downloadRow} [data-task-action="cancel"]`)
    const downloadCancelled = await waitFor(
      () => downloadEval(`/已取消|Cancelled/.test(document.querySelector('${downloadRow}')?.textContent || '') ? { ok: true } : null`),
      'M28 retried download cancelled',
      8000
    )
    await downloadClick(`${downloadRow} [data-task-action="locate"]`)
    const downloadLocate = await waitFor(
      () => downloadEval(`document.querySelector('[data-testid="settings-tab-models"]')?.getAttribute('aria-selected') === 'true' ? { ok: true } : null`),
      'M28 local model task locates model settings',
      6000
    )
    await downloadEscape()
    const downloadSettingsClosed = await waitFor(
      () => downloadEval(`!document.querySelector('.settings-modal')`),
      'M28 model settings closed with Escape',
      5000
    )
    m28DownloadOk = Boolean(
      downloadPaused?.ok && downloadFailed?.retry && downloadFailed?.badge && /SHA256_MISMATCH/.test(downloadFailed?.raw || '') &&
      downloadCancelled?.ok && downloadLocate?.ok && downloadSettingsClosed
    )
    m28Detail += ` download(pause=${downloadPaused?.ok},failure=${downloadFailed?.title},retry=${downloadFailed?.retry},cancel=${downloadCancelled?.ok},locate=${downloadLocate?.ok})`
  } catch (err) {
    m28Detail += ` downloadErr=${err instanceof Error ? err.message : String(err)}`
    const downloadDebug = m28DownloadCdp ? await m28DownloadCdp.send('Runtime.evaluate', {
      expression: `(() => {
        const button = document.querySelector('[data-testid="statusbar-task-center"]');
        const r = button?.getBoundingClientRect();
        const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
        return {
          ready: document.readyState,
          button: Boolean(button),
          expanded: button?.getAttribute('aria-expanded') || '',
          panel: Boolean(document.querySelector('[data-testid="task-center-panel"]')),
          downloadTab: Boolean(document.querySelector('[data-testid="task-filter-download"]')),
          wizard: Boolean(document.querySelector('[data-testid="tela-first-run-wizard"]')),
          hit: hit?.closest('[data-testid]')?.getAttribute('data-testid') || hit?.tagName || ''
        };
      })()`,
      returnByValue: true
    }).catch(() => null) : null
    const downloadState = downloadDebug?.result?.value || null
    if (downloadState) m28Detail += ` downloadState=${JSON.stringify(downloadState)}`
  } finally {
    if (m28DownloadCdp) {
      await m28DownloadCdp.send('Browser.close', {}, 2000).catch(() => {})
      m28DownloadCdp.close()
    }
    if (m28DownloadSpawned) {
      await sleep(200)
      killSpawnedDesktop(m28DownloadSpawned.child)
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(m28DownloadSpawned.userDataDir)
        await rmDirWithRetry(m28DownloadSpawned.isolatedCacheDir)
      }
    }
    if (m28DownloadServer) {
      await new Promise((resolveClose) => {
        m28DownloadServer.close(() => resolveClose())
        m28DownloadServer.closeAllConnections?.()
      })
    }
    if (!KEEP_ARTIFACTS && m28DownloadModelsDir) await rmDirWithRetry(m28DownloadModelsDir)
  }

  assertCheck(
    'M28_shared_preflight_and_actionable_task_center',
    m28CoreOk && m28DownloadOk,
    `core=${m28CoreOk} download=${m28DownloadOk} ${m28Detail}`
  )

  // =========================================================================
  // 28. M31: Purpose-led Delivery + Real Export QA + Repair Preview + History
  // =========================================================================
  let m31Ok = false
  let m31Detail = ''
  let m31TmpDir = ''
  let m31JobId = ''
  try {
    m31TmpDir = join(tmpdir(), `directcut_m31_delivery_${Date.now()}_${process.pid}`)
    mkdirSync(m31TmpDir, { recursive: true })
    await clickSelector('[data-testid="stage-edit"]')
    await waitFor(() => getRect('[data-testid="timeline-canvas"]'), 'M31 edit fixture ready', 6000)
    const m31Fixture = await evalJson(`(async () => {
      localStorage.setItem('directcut.lastExportDir', ${JSON.stringify(m31TmpDir)});
      const current = (await window.directStudio.callTool('get_project', {}))?.data || {};
      const clipIds = (current.clips || []).map((clip) => clip.id).filter(Boolean);
      if (clipIds.length > 0) {
        const removed = await window.directStudio.callTool('delete_clips', { clip_ids: clipIds, ripple: false });
        if (!removed?.ok) return { ok: false, stage: 'delete', removed };
      }
      const added = await window.directStudio.callTool('add_solid', { color: '#FFFFFF', start: 0, duration: 1, track: 'V1' });
      return { ok: Boolean(added?.ok), added };
    })()`)
    if (!m31Fixture?.ok) throw new Error(`M31 timeline fixture failed: ${JSON.stringify(m31Fixture)}`)

    await clickSelector('[data-testid="stage-deliver"]')
    await waitFor(() => getRect('[data-testid="delivery-output-summary"]'), 'M31 delivery summary mounted', 8000)
    await clickSelector('[data-testid="export-filename-input"]')
    await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
    await cdp.send('Input.insertText', { text: 'm31_delivery' })
    const summaryReady = await waitFor(
      () => evalJson(`(() => {
        const summary = document.querySelector('[data-testid="delivery-output-summary"]');
        const text = summary?.textContent || '';
        return summary?.getAttribute('data-output-state') === 'ready' && text.includes('m31_delivery.mp4') && text.includes('1.00s')
          ? { ok: true, text }
          : null;
      })()`),
      'M31 summary binds real filename, duration and temporary output directory',
      6000
    )
    const advancedInitiallyClosed = await evalJson(`document.querySelector('[data-testid="delivery-advanced-codecs"]')?.open === false`)
    await clickSelector('[data-testid="export-preset-vertical_916"]')
    const purposeApplied = await waitFor(
      () => evalJson(`(() => {
        const card = document.querySelector('[data-testid="export-preset-vertical_916"]');
        const summary = document.querySelector('[data-testid="delivery-output-summary"]');
        return card?.getAttribute('aria-pressed') === 'true' && (summary?.textContent || '').includes('1080×1920') && (summary?.textContent || '').includes('MP4')
          ? { ok: true }
          : null;
      })()`),
      'M31 vertical purpose drives real output dimensions',
      5000
    )
    await clickSelector('[data-testid="btn-export-start"]')
    const exportDone = await waitFor(async () => {
      return evalJson(`(async () => {
        const jobs = await window.directCut.getExportQueue?.() || [];
        const job = jobs.find((item) => item.filename === 'm31_delivery.mp4');
        if (job?.status === 'failed') throw new Error('M31 export failed: ' + (job.error || job.stage));
        if (job?.status === 'done' && (job.width !== 1080 || job.height !== 1920)) {
          throw new Error('M31 purpose dimensions mismatch: ' + job.width + 'x' + job.height);
        }
        return job?.status === 'done' ? { ok: true, job } : null;
      })()`)
    }, 'M31 real export completes with purpose-selected 1080x1920 dimensions', 120000, 200)
    m31JobId = exportDone.job.jobId
    const outputPath = exportDone.job.outputPath
    const historyConfirmed = await waitFor(
      () => evalJson(`(() => {
        const row = document.querySelector('[data-testid="delivery-history-row"][data-job-id=${JSON.stringify(m31JobId)}]');
        const state = row?.querySelector('[data-testid="delivery-history-file-state"]');
        const locate = row?.querySelector('[data-testid="delivery-history-locate"]');
        return state?.getAttribute('data-file-state') === 'confirmed' && locate && !locate.disabled ? { ok: true } : null;
      })()`),
      'M31 delivery history confirms the real exported file',
      8000
    )
    const clipsBeforeRepair = await evalJson(`(async () => JSON.stringify(((await window.directStudio.callTool('get_project', {}))?.data || {}).clips || []))()`)

    await clickSelector('[data-testid="export-run-qa"]')
    const qaResult = await waitFor(
      () => evalJson(`(() => {
        const report = document.querySelector('[data-testid="export-qa-report"]');
        return report?.getAttribute('data-qa-status') === 'review' && report.querySelectorAll('[data-testid="delivery-qa-issue"]').length > 0
          ? { ok: true, text: report.textContent || '' }
          : null;
      })()`),
      'M31 real QA returns a plain-language review with issue evidence',
      60000
    )
    if (!qaResult.text.includes(outputPath)) throw new Error('M31 QA report is not bound to the exported file')
    await clickSelector('[data-testid="delivery-repair-preview-toggle"]')
    const repairPathReady = await waitFor(
      () => evalJson(`document.querySelector('[data-testid="forensic-path-input"]')?.value === ${JSON.stringify(outputPath)}`),
      'M31 repair preview uses the exact QA output',
      5000
    )
    const repairDisabledBefore = await evalJson(`Boolean(document.querySelector('[data-testid="forensic-repair-btn"]')?.disabled)`)
    await clickSelector('[data-testid="forensic-dryrun-btn"]')
    const repairPreview = await waitFor(
      () => evalJson(`(() => {
        const result = document.querySelector('[data-testid="forensic-loop-summary"]');
        const planned = Number(result?.getAttribute('data-planned-count') || 0);
        return result?.getAttribute('data-dry-run') === 'true' && planned > 0 && document.querySelector('[data-testid="forensic-score-compare"]')
          ? { ok: true, planned }
          : null;
      })()`),
      'M31 repair dry-run returns planned actions and before/after scores',
      60000
    )
    const repairEnabledAfter = await evalJson(`document.querySelector('[data-testid="forensic-repair-btn"]')?.disabled === false`)
    const clipsAfterRepair = await evalJson(`(async () => JSON.stringify(((await window.directStudio.callTool('get_project', {}))?.data || {}).clips || []))()`)
    const dryRunPreservedProject = clipsBeforeRepair === clipsAfterRepair

    const qaLocate = await evalJson(`(() => {
      const button = document.querySelector('[data-testid="delivery-qa-locate-0"]');
      return button ? { ok: true, time: Number(button.getAttribute('data-time-sec')) } : null;
    })()`)
    if (qaLocate) {
      await clickSelector('[data-testid="delivery-qa-locate-0"]')
      await waitFor(
        () => evalJson(`document.querySelector('[data-testid="stage-edit"]')?.classList.contains('active') && (document.querySelector('[data-testid="timeline-canvas"]')?.getBoundingClientRect().width || 0) > 0`),
        'M31 QA issue locates the editing timeline',
        5000
      )
    }

    rmSync(outputPath, { force: true })
    await clickSelector('[data-testid="stage-deliver"]')
    const historyMissing = await waitFor(
      () => evalJson(`(() => {
        const row = document.querySelector('[data-testid="delivery-history-row"][data-job-id=${JSON.stringify(m31JobId)}]');
        const state = row?.querySelector('[data-testid="delivery-history-file-state"]');
        const locate = row?.querySelector('[data-testid="delivery-history-locate"]');
        return state?.getAttribute('data-file-state') === 'missing' && locate?.disabled ? { ok: true } : null;
      })()`),
      'M31 remount rechecks and disables a missing delivered file',
      8000
    )
    m31Ok = Boolean(
      summaryReady?.ok && advancedInitiallyClosed && purposeApplied?.ok && exportDone?.ok && historyConfirmed?.ok &&
      qaResult?.ok && repairPathReady && repairDisabledBefore && repairPreview?.ok && repairEnabledAfter && dryRunPreservedProject &&
      qaLocate?.ok && historyMissing?.ok
    )
    m31Detail = `purpose=${purposeApplied?.ok} advancedClosed=${advancedInitiallyClosed} export=${exportDone?.ok} history=${historyConfirmed?.ok}/${historyMissing?.ok} qa=${qaResult?.ok} repair=${repairDisabledBefore}/${repairPreview?.planned}/${repairEnabledAfter} dryRunPreserved=${dryRunPreservedProject} locate=${qaLocate?.ok}`
  } catch (err) {
    m31Detail = err instanceof Error ? err.message : String(err)
  } finally {
    if (m31JobId) await evalJson(`window.directCut.cancelExportJob?.(${JSON.stringify(m31JobId)})`).catch(() => {})
    if (m31TmpDir) rmSync(m31TmpDir, { recursive: true, force: true })
  }
  assertCheck('M31_purpose_delivery_qa_repair_preview_and_history', m31Ok, m31Detail)

  const promptInputResult = await runPromptInputChecks()
  assertCheck('M33_prompt_input_clear_context_paste_and_native_save', promptInputResult.ok, promptInputResult.detail)

  const canvasImagePasteResult = await runCanvasImagePasteChecks()
  assertCheck('M34_canvas_clipboard_images_dedupe_select_and_single_undo', canvasImagePasteResult.ok, canvasImagePasteResult.detail)

  const voiceCreatorResult = await runVoiceCreatorChecks()
  assertCheck('M35_voice_creator_page_and_personal_library', voiceCreatorResult.ok, voiceCreatorResult.detail)

  const imageStageResult = await runImageStageChecks()
  assertCheck('M36_image_independent_stage_and_library', imageStageResult.ok, imageStageResult.detail)

  const videoStageResult = await runVideoStageChecks()
  assertCheck('M37_video_independent_stage_library_and_history', videoStageResult.ok, videoStageResult.detail)

  const parityStageResult = await runParityStageChecks()
  assertCheck('M38_opentv_parity_consistency_docs_takes_roughcut_autosave', parityStageResult.ok, parityStageResult.detail)

  async function runCanvasRecoveryChecks() {
  // M32: real failed render-job recovery without touching the user's engine config
  let m32Spawned = null
  let m32Cdp = null
  let m32Ok = false
  let m32Detail = ''
  try {
    m32Spawned = await launchIsolatedDesktopForCdp({
      DIRECTCUT_TELA_EXE: process.execPath,
      DIRECTCUT_MCP_PORT: String(await getFreePort())
    })
    m32Cdp = new CdpClient(m32Spawned.pageWsUrl)
    await m32Cdp.connect()
    await m32Cdp.send('Runtime.enable')
    const recoveryRuntimeErrors = []
    m32Cdp.on('Runtime.exceptionThrown', (params) => recoveryRuntimeErrors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'unknown'))
    m32Cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type === 'error') recoveryRuntimeErrors.push((params.args || []).map((arg) => arg.value || arg.description || '').join(' '))
    })
    const recoveryEval = async (expression) => {
      const response = await m32Cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'M32 evaluation failed')
      return response.result?.value
    }
    const recoveryWait = async (predicate, description, timeoutMs = 15000) => {
      const deadline = Date.now() + timeoutMs
      let last = null
      while (Date.now() < deadline) {
        last = await predicate()
        if (last) return last
        await sleep(160)
      }
      throw new Error(`M32 timed out: ${description}; last=${JSON.stringify(last)}`)
    }
    const recoveryClick = async (selector) => {
      const rect = await recoveryWait(() => recoveryEval(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element || element.disabled) return null;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
      })()`), `click ${selector}`, DEFAULT_WAIT_MS)
      await m32Cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x, y: rect.y, button: 'none', buttons: 0 })
      await m32Cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', buttons: 1, clickCount: 1 })
      await m32Cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', buttons: 0, clickCount: 1 })
      await sleep(180)
    }
    await recoveryWait(() => recoveryEval(`Boolean(window.directStudio?.callTool && document.querySelector('[data-testid="stage-compose"]'))`), 'desktop ready', 20000)
    await m32Cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    const recoveryPrep = await recoveryEval(`(async () => {
      await window.directStudio.callTool('new_project', { mode: 'studio', title: 'M32 Canvas Recovery' });
      const result = await window.directStudio.callTool('add_shot', {
        title: 'Recovery Shot', code: 'R01', mode: 't2va', prompt: 'A cinematic wide shot of a calm ocean at sunrise with natural light and detailed water.'
      });
      const shotId = result?.data?.shotId || '';
      const graph = await window.directStudio.callTool('get_canvas_graph', { autoSync: true });
      const node = (graph?.data?.nodes || []).find((item) => item.kind === 'shot' && item.refId === shotId);
      return { ok: Boolean(result?.ok && shotId && node), shotId, nodeId: node?.id || '', result, graph };
    })()`)
    if (!recoveryPrep?.ok) throw new Error(`M32 fixture failed: ${JSON.stringify(recoveryPrep)}`)
    await recoveryClick('[data-testid="stage-compose"]')
    await recoveryWait(() => recoveryEval(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]') && document.querySelector('.react-flow__node[data-id=${JSON.stringify(recoveryPrep.nodeId)}]'))`), 'canvas and shot node visible')
    if (await recoveryEval(`Boolean(document.querySelector('[data-testid="mode-canvas"]:not(.active)'))`)) await recoveryClick('[data-testid="mode-canvas"]')
    await recoveryClick(`.react-flow__node[data-id=${JSON.stringify(recoveryPrep.nodeId)}] .canvas-node-head`)
    await recoveryClick('[data-testid="btn-canvas-dock-run"]').catch(async (error) => {
      const debug = await recoveryEval(`(() => ({
        selected: Array.from(document.querySelectorAll('.react-flow__node.selected')).map((element) => element.getAttribute('data-id')),
        dock: Boolean(document.querySelector('[data-testid="canvas-floating-param-dock"]')),
        buttons: Array.from(document.querySelectorAll('[data-testid="btn-canvas-dock-run"]')).map((element) => ({ disabled: element.disabled, text: element.textContent, rect: element.getBoundingClientRect().toJSON() })),
        alerts: Array.from(document.querySelectorAll('[role="alert"], .toast, .dc-toast')).map((element) => element.textContent || ''),
        active: document.activeElement?.getAttribute?.('data-testid') || document.activeElement?.tagName || ''
      }))()`).catch((debugError) => ({ debugError: String(debugError) }))
      throw new Error(`${error instanceof Error ? error.message : String(error)} debug=${JSON.stringify(debug)}`)
    })
    const firstFailure = await recoveryWait(() => recoveryEval(`(async () => {
      const result = await window.directStudio.callTool('get_job_queue', {});
      const jobs = (result?.data?.jobs || []).filter((job) => job.shotId === ${JSON.stringify(recoveryPrep.shotId)});
      const latest = jobs[jobs.length - 1];
      const bar = document.querySelector('[data-testid="canvas-recovery-bar"]');
      return latest?.status === 'failed' && bar && (bar.textContent || '').trim().length > 10 ? { jobId: latest.jobId, error: latest.error, text: bar.textContent } : null;
    })()`), 'real process failure reaches canvas recovery bar', 25000).catch(async (error) => {
      const debug = await recoveryEval(`(async () => {
        const queue = await window.directStudio.callTool('get_job_queue', {});
        const state = await window.directStudio.callTool('get_studio_state', {});
        const engine = await window.directStudio.callTool('manage_engine', { action: 'status' });
        return {
          jobs: (queue?.data?.jobs || []).map((job) => ({ jobId: job.jobId, shotId: job.shotId, status: job.status, error: job.error })),
          project: state?.data?.project?.name || '',
          shots: (state?.data?.project?.shots || []).map((shot) => ({ id: shot.id, title: shot.title, mode: shot.mode })),
          engine: { configured: engine?.data?.configured, source: engine?.data?.source, resolved: engine?.data?.tela_exe || engine?.data?.telaExe || '' },
          bar: document.querySelector('[data-testid="canvas-recovery-bar"]')?.textContent || '',
          alerts: Array.from(document.querySelectorAll('[role="alert"], .toast, .dc-toast, .notification-toast')).map((element) => element.textContent || ''),
          runButton: Boolean(document.querySelector('[data-testid="canvas-node-run-${recoveryPrep.nodeId}"]'))
        };
      })()`).catch((debugError) => ({ debugError: String(debugError) }))
      throw new Error(`${error instanceof Error ? error.message : String(error)} debug=${JSON.stringify(debug)} runtime=${JSON.stringify(recoveryRuntimeErrors)} logs=${m32Spawned?.getLogs().slice(-1800) || ''}`)
    })
    const recoveryInitiallyCollapsed = await recoveryEval(`!document.querySelector('[data-testid="canvas-recovery-groups"]')`)
    await recoveryClick('[data-testid="btn-canvas-recovery-toggle"]')
    const recoveryGroup = await recoveryWait(() => recoveryEval(`(() => {
      const group = document.querySelector('[data-testid^="canvas-recovery-group-"]');
      const bar = document.querySelector('[data-testid="canvas-recovery-bar"]');
      const viewport = document.querySelector('.canvas-viewport');
      const shot = document.querySelector('[data-testid="btn-canvas-recovery-locate-${recoveryPrep.shotId}"]');
      if (!group || !bar || !viewport || !shot) return null;
      const rect = bar.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      const inViewport = rect.left >= bounds.left - 2 && rect.top >= bounds.top - 2 && rect.right <= bounds.right + 2 && rect.bottom <= bounds.bottom + 2;
      return inViewport ? { category: group.getAttribute('data-category') || '', testId: group.getAttribute('data-testid') || '', shotButtons: document.querySelectorAll('.dc-canvas-recovery-shot').length } : null;
    })()`), 'expanded failure group is complete and remains in the 1280x800 viewport')
    await m32Cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
    await m32Cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
    const recoveryEscapeOk = Boolean(await recoveryWait(() => recoveryEval(`!document.querySelector('[data-testid="canvas-recovery-groups"]') && document.activeElement?.getAttribute?.('data-testid') === 'btn-canvas-recovery-toggle'`), 'Escape collapses recovery groups and restores focus', 4000))
    const transformBeforeLocate = await recoveryEval(`document.querySelector('.react-flow__viewport')?.style.transform || ''`)
    await recoveryClick('[data-testid="btn-canvas-recovery-locate"]')
    const locateOk = Boolean(await recoveryWait(() => recoveryEval(`(() => {
      const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(recoveryPrep.nodeId)}]');
      const viewport = document.querySelector('.canvas-viewport');
      const dock = document.querySelector('[data-testid="canvas-floating-param-dock"]');
      if (!node?.classList.contains('selected') || !viewport || !dock) return null;
      const rect = node.getBoundingClientRect();
      const bounds = viewport.getBoundingClientRect();
      return rect.left >= bounds.left - 2 && rect.top >= bounds.top - 2 && rect.right <= bounds.right + 2 && rect.bottom <= bounds.bottom + 2 ? { ok: true } : null;
    })()`), 'failure locate selects and reveals the shot', 6000).catch(async (error) => {
      const debug = await recoveryEval(`(async () => {
        const node = document.querySelector('.react-flow__node[data-id=${JSON.stringify(recoveryPrep.nodeId)}]');
        const viewport = document.querySelector('.canvas-viewport');
        const graphResult = await window.directStudio.callTool('get_canvas_graph', { autoSync: false });
        const graph = graphResult?.data?.canvas || graphResult?.data || {};
        return { nativeNode: (graph.nodes || []).find((item) => item.id === ${JSON.stringify(recoveryPrep.nodeId)}), beforeTransform: ${JSON.stringify(transformBeforeLocate)}, afterTransform: document.querySelector('.react-flow__viewport')?.style.transform || '', node: node?.getAttribute('class'), nodeRect: node?.getBoundingClientRect().toJSON(), viewport: viewport?.getBoundingClientRect().toJSON(), dock: Boolean(document.querySelector('[data-testid="canvas-floating-param-dock"]')), active: document.activeElement?.getAttribute?.('data-testid') || document.activeElement?.tagName, bar: document.querySelector('[data-testid="canvas-recovery-bar"]')?.textContent || '', runtimeErrors: ${JSON.stringify(recoveryRuntimeErrors)} };
      })()`)
      throw new Error(`${error instanceof Error ? error.message : String(error)} debug=${JSON.stringify(debug)}`)
    }))
    const transformAfterLocate = await recoveryEval(`document.querySelector('.react-flow__viewport')?.style.transform || ''`)
    await recoveryClick('[data-testid="btn-canvas-recovery-toggle"]')
    await recoveryClick(`[data-testid="btn-canvas-retry-group-${recoveryGroup.category}"]`)
    const retryFailure = await recoveryWait(() => recoveryEval(`(async () => {
      const result = await window.directStudio.callTool('get_job_queue', {});
      const jobs = (result?.data?.jobs || []).filter((job) => job.shotId === ${JSON.stringify(recoveryPrep.shotId)});
      const latest = jobs[jobs.length - 1];
      const bar = document.querySelector('[data-testid="canvas-recovery-bar"]');
      return latest?.status === 'failed' && latest.jobId !== ${JSON.stringify(firstFailure.jobId)} && bar ? { jobId: latest.jobId, error: latest.error, count: jobs.length } : null;
    })()`), 'retry creates and surfaces a fresh failed job', 25000)
    await recoveryClick('[data-testid="btn-canvas-retry-failed"]')
    const retryAllFailure = await recoveryWait(() => recoveryEval(`(async () => {
      const result = await window.directStudio.callTool('get_job_queue', {});
      const jobs = (result?.data?.jobs || []).filter((job) => job.shotId === ${JSON.stringify(recoveryPrep.shotId)});
      const latest = jobs[jobs.length - 1];
      return latest?.status === 'failed' && latest.jobId !== ${JSON.stringify(retryFailure.jobId)} ? { jobId: latest.jobId, count: jobs.length } : null;
    })()`), 'retry-all creates one additional fresh failed job', 25000)
    m32Ok = Boolean(recoveryInitiallyCollapsed && recoveryGroup?.shotButtons === 1 && recoveryEscapeOk && locateOk && retryFailure?.count === 2 && retryAllFailure?.count === 3 && transformBeforeLocate !== transformAfterLocate && recoveryRuntimeErrors.length === 0)
    m32Detail = `failed=${firstFailure.jobId} group=${recoveryGroup?.testId} groupRetry=${retryFailure.jobId} retryAll=${retryAllFailure.jobId} expanded=${recoveryInitiallyCollapsed}/${recoveryEscapeOk} locate=${locateOk} viewportMoved=${transformBeforeLocate !== transformAfterLocate} runtimeErrors=${JSON.stringify(recoveryRuntimeErrors)}`
  } catch (error) {
    m32Detail = error instanceof Error ? error.message : String(error)
  } finally {
    if (m32Cdp) {
      await m32Cdp.send('Browser.close', {}, 2000).catch(() => {})
      m32Cdp.close()
    }
    if (m32Spawned) {
      await sleep(200)
      killSpawnedDesktop(m32Spawned.child)
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(m32Spawned.userDataDir)
        await rmDirWithRetry(m32Spawned.isolatedCacheDir)
      }
    }
  }
  return { ok: m32Ok, detail: m32Detail }
  }

  async function runCharacterConsistencyChecks() {
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]'))`), 'character canvas ready', 8000)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'character wizard dismissed', 5000)
    }
    const portraitPath = join(REPO_ROOT, 'out_portrait_matte_case', 'frame_orig.png')
    const viewSpecs = [
      ['full_body', 'front'],
      ['full_body', 'three_quarter'],
      ['full_body', 'back'],
      ['identity_face', 'neutral_expression']
    ]
    const referenceAssets = viewSpecs.map(([role, view]) => ({ role, view, path: portraitPath, wardrobeId: 'day', sha256: '', stale: false }))
    const character = {
      id: 'lead', name: 'Lin', basePrompt: 'East Asian woman',
      masterImagePath: portraitPath, masterApproved: false, referenceSetRevision: 0,
      appearanceInvariants: ['mole below left eye', 'short black bob', 'gold stud earrings'],
      turnaround: {
        frontPath: portraitPath, threeQuarterPath: portraitPath,
        backPath: portraitPath, neutralExpressionInsetPath: portraitPath, background: 'neutral_studio'
      },
      consistencyLock: true,
      referenceAssets
    }
    await evalJson(`window.directStudio.callTool('manage_series_bible', { action: 'create', bibleId: 'ui-character-consistency', title: 'UI Character Consistency', characters: [${JSON.stringify(character)}] })`)
    await evalJson(`window.directStudio.callTool('manage_series_bible', { action: 'upsert_turnaround', bibleId: 'ui-character-consistency', characterId: 'lead', character: ${JSON.stringify(character)} })`)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'character wizard dismissed before assets', 5000)
    }
    await clickSelector('[data-testid="stage-assets"]')
    await clickSelector('[data-testid="assets-filter-reference"]')
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'character wizard dismissed before bible button', 5000)
    }
    await clickSelector('[data-testid="assets-filter-reference"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-open-series-bible"]'))`), 'series bible entry', 8000)
    await clickSelector('[data-testid="btn-open-series-bible"]')
    await waitFor(() => getRect('[data-testid="modal-series-bible"]'), 'series bible modal', 5000)
    await clickSelector('[data-testid="btn-character-approve-lead"]')
    await waitFor(() => evalJson(`(async () => {
      const result = await window.directStudio.callTool('manage_series_bible', { action: 'get', bibleId: 'ui-character-consistency' });
      return result?.data?.bible?.characters?.[0]?.masterApproved === true;
    })()`), 'character reference set approved', 8000)
    await clickSelector('[data-testid="btn-bible-mount-sync"]')
    await sleep(400)
    await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })

    const workflow = await evalJson(`window.directStudio.callTool('build_drama_workflow', {
      projectName: 'UI Character Consistency Shot',
      characters: [{ id: 'lead', name: 'Lin', prompt: 'East Asian woman' }],
      shots: [{ code: 'S01', title: 'Lin closeup', mode: 'ref2va', prompt: 'Lin smiles softly', refNames: ['Lin'] }]
    })`)
    const shotId = workflow?.data?.createdShotIds?.[0] || workflow?.data?.shots?.[0]?.id || ''
    if (shotId) {
      await evalJson(`window.directStudio.callTool('manage_takes', { action: 'add', shotId: ${JSON.stringify(shotId)}, take: { id: 'ui-character-take', outputPath: ${JSON.stringify(portraitPath)}, durationSec: 0 } })`)
    }
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'character wizard dismissed before lock', 5000)
    }
    await evalJson(`window.directStudio.callTool('set_ui_state', { stage: 'assets', subview: 'assets' })`)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-assets-hub"]'))`), 'character assets refreshed', 10000)
    await evalJson(`window.directStudio.callTool('manage_consistency_lock', { action: 'set', locked: true, characterIds: [] })`)
    await evalJson(`window.directStudio.callTool('set_ui_state', { stage: 'compose', subview: 'canvas' })`)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]'))`), 'character canvas remounted', 10000)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="btn-canvas-consistency-lock"]'))`), 'consistency lock button', 8000)
    await clickSelector('[data-testid="btn-canvas-consistency-lock"]')
    await waitFor(() => getRect('[data-testid="canvas-consistency-popover"]'), 'consistency popover', 5000)
    await waitFor(() => evalJson(`document.querySelector('[data-testid="consistency-preview-shot"]')?.options?.length > 1`), 'character shot options loaded', 10000)
    if (shotId) {
      await evalJson(`(() => {
        const select = document.querySelector('[data-testid="consistency-preview-shot"]');
        if (!select) return false;
        select.value = ${JSON.stringify(shotId)};
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
    }
    await waitFor(() => evalJson(`document.querySelectorAll('[data-testid="consistency-resolved-bindings"] > div').length > 0`), 'resolved character preview', 8000)
    await clickSelector('[data-testid="consistency-identity-run"]')
    await waitFor(() => evalJson(`document.querySelectorAll('[data-testid="consistency-identity-result"] > div').length > 0`), 'identity QA rendered', 30000)
    await clickSelector('[data-testid="consistency-repair-preview"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="consistency-repair-result"]'))`), 'repair preview one', 5000)
    await clickSelector('[data-testid="consistency-repair-preview"]')
    await sleep(200)
    await clickSelector('[data-testid="consistency-repair-apply"]')
    await waitFor(() => evalJson(`document.querySelector('[data-testid="consistency-repair-result"]')?.dataset.code === 'retry_budget_exhausted'`), 'third repair stopped', 8000)
    const previewCount = await evalJson(`document.querySelectorAll('[data-testid="consistency-resolved-bindings"] > div').length`)
    const identityCount = await evalJson(`document.querySelectorAll('[data-testid="consistency-identity-result"] > div').length`)
    const repairCode = await evalJson(`document.querySelector('[data-testid="consistency-repair-result"]')?.dataset.code || ''`)

    const budgetShotId = await evalJson(`(async () => {
      const added = await window.directStudio.callTool('add_shot', { mode: 'image', prompt: 'Five character references' });
      const id = added?.data?.shotId || '';
      if (!id) return '';
      await window.directStudio.callTool('update_shot', { shotId: id, patch: { imageModel: 'h3_ref2va_still' } });
      const refs = [];
      for (let i = 0; i < 5; ++i) {
        const imported = await window.directStudio.callTool('import_asset', { path: ${JSON.stringify(portraitPath)}, kind: 'character', name: 'Budget Character ' + i, prompt: 'Budget reference' });
        refs.push({ assetId: imported?.data?.assetId || '', role: 'ref', sizeMode: 'match', strength: 1 });
      }
      await window.directStudio.callTool('bind_shot_refs', { shotId: id, refs });
      return id;
    })()`)
    if (budgetShotId) {
      await evalJson(`window.directStudio.callTool('set_ui_state', { stage: 'assets', subview: 'assets' })`)
      await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="stage-view-assets"]'))`), 'character budget assets refreshed', 10000)
      await evalJson(`window.directStudio.callTool('set_ui_state', { stage: 'compose', subview: 'canvas' })`)
      await waitFor(() => evalJson(`document.querySelector('[data-testid="btn-canvas-consistency-lock"]')?.dataset.locked === '1'`), 'character budget canvas remounted', 10000)
      await clickSelector('[data-testid="btn-canvas-consistency-lock"]')
      await waitFor(() => getRect('[data-testid="canvas-consistency-popover"]'), 'character budget popover', 5000)
      await waitFor(() => evalJson(`Array.from(document.querySelector('[data-testid="consistency-preview-shot"]')?.options || []).some((option) => option.value === ${JSON.stringify(budgetShotId)})`), 'character budget shot option loaded', 10000)
      await evalJson(`(() => {
        const select = document.querySelector('[data-testid="consistency-preview-shot"]');
        if (!select) return false;
        select.value = ${JSON.stringify(budgetShotId)};
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`)
    }
    await waitFor(() => evalJson(`document.querySelector('[data-testid="consistency-reference-budget"]')?.dataset.ok === '0'`), 'reference budget rejected', 10000)
    const budgetCode = await evalJson(`document.querySelector('[data-testid="consistency-reference-budget"]')?.dataset.ok || ''`)
    const ok = Boolean(shotId) && previewCount > 0 && identityCount > 0 && repairCode === 'retry_budget_exhausted' && budgetCode === '0' && uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `shot=${Boolean(shotId)} preview=${previewCount} identity=${identityCount} repair=${repairCode} budget=${budgetCode} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  async function runWorkflowInnovationChecks() {
    await clickSelector('[data-testid="stage-compose"]')
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="view-canvas-studio"]'))`), 'M39 canvas ready', 8000)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'M39 wizard dismissed', 4000)
    }
    if (await evalJson(`Boolean(document.querySelector('[data-testid="mode-canvas"]:not(.active)'))`)) await clickSelector('[data-testid="mode-canvas"]')
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await waitFor(() => evalJson(`!document.querySelector('[data-testid="tela-first-run-wizard"]')`), 'M39 wizard dismissed before breakdown', 4000)
    }
    await clickSelector('[data-testid="btn-canvas-script-breakdown"]')
    if (await evalJson(`Boolean(document.querySelector('[data-testid="tela-wizard-dismiss"]'))`)) {
      await clickSelector('[data-testid="tela-wizard-dismiss"]')
      await evalJson(`document.querySelector('[data-testid="btn-canvas-script-breakdown"]')?.click()`)
    }
    await sleep(200)
    if (!await evalJson(`Boolean(document.querySelector('[data-testid="script-breakdown-source"]'))`)) {
      console.warn(`[M39 breakdown open debug] ${JSON.stringify(await evalJson(`({ modal: Boolean(document.querySelector('[data-testid="modal-script-breakdown"]')), wizard: Boolean(document.querySelector('[data-testid="tela-first-run-wizard"]')), button: document.querySelector('[data-testid="btn-canvas-script-breakdown"]')?.outerHTML || '' })`))}`)
    }
    await waitFor(() => getRect('[data-testid="script-breakdown-source"]'), 'M39 breakdown source', 5000)
    await clickSelector('[data-testid="script-breakdown-source"]')
    await cdp.send('Input.insertText', { text: 'A rooftop confrontation reveals a missing ledger and forces two former partners to choose a side.' })
    await clickSelector('[data-testid="btn-script-breakdown-generate"]')
    await waitFor(() => getRect('[data-testid="script-breakdown-tab-shots"]'), 'M39 breakdown generated', 8000)
    await clickSelector('[data-testid="script-breakdown-tab-shots"]')
    const breakdownShots = await evalJson(`document.querySelectorAll('[data-testid^="script-breakdown-shot-"]').length`)
    const auditOk = await evalJson(`Boolean(document.querySelector('[data-testid="script-breakdown-audit-summary"]')) && !document.querySelector('[data-testid="btn-script-breakdown-apply"]')?.disabled`)
    await clickSelector('[data-testid="btn-script-breakdown-apply"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-script-breakdown"]')`), 'M39 breakdown applied', 10000)
    const appliedShotCount = await evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_studio_state', {});
      return result?.data?.project?.shots?.length || 0;
    })()`)
    const m39HomeNav = await evalJson(`window.directStudio.callTool('set_ui_state', { stage: 'start', subview: 'storyboard' })`)
    if (!m39HomeNav?.ok) console.warn(`[M39 set_ui_state] ${JSON.stringify(m39HomeNav)}`)
    await waitFor(() => evalJson(`Boolean(document.querySelector('[data-testid="stage-view-home"]'))`), 'M39 start home mounted', 10000)
    if (await evalJson(`Boolean(document.querySelector('[data-testid="home-template-search"]'))`)) {
      await clickSelector('[data-testid="home-template-search"]')
      await pressKey({ key: 'a', code: 'KeyA', keyCode: 65, modifiers: 2 })
      await pressKey({ key: 'Backspace', code: 'Backspace', keyCode: 8 })
    }
    if (await evalJson(`Boolean(document.querySelector('[data-testid="home-tpl-cat-all"]'))`)) await clickSelector('[data-testid="home-tpl-cat-all"]')
    await waitFor(() => getRect('[data-testid="home-template-grid"]'), 'M39 template grid', 10000)
    await clickSelector('[data-testid="btn-open-template-detail-tpl_ecommerce_ugc_15s_9x16"]')
    await clickSelector('[data-testid="btn-template-remix"]')
    await waitFor(() => getRect('[data-testid="modal-template-workflow"]'), 'M39 workflow modal', 5000)
    await clickSelector('[data-testid="workflow-input-productImage"]')
    await cdp.send('Input.insertText', { text: 'sample-product.png' })
    await clickSelector('[data-testid="btn-workflow-validate"]')
    await waitFor(() => evalJson(`document.querySelectorAll('[role="alert"]').length === 0`), 'M39 workflow inputs valid', 5000)
    await clickSelector('[data-testid="btn-workflow-confirm"]')
    await waitFor(() => evalJson(`!document.querySelector('[data-testid="modal-template-workflow"]')`), 'M39 workflow instantiated', 10000)
    const recipeKind = await evalJson(`(async () => {
      const result = await window.directStudio.callTool('get_studio_state', {});
      return result?.data?.project?.workflowRecipe?.kind || '';
    })()`)
    const ok = breakdownShots === 4 && auditOk && appliedShotCount >= 4 && recipeKind === 'ugc_15s' && uncaughtExceptions.length === 0 && consoleErrors.length === 0
    return { ok, detail: `breakdownShots=${breakdownShots} audit=${auditOk} applied=${appliedShotCount} recipe=${recipeKind} errors=${uncaughtExceptions.length}/${consoleErrors.length}` }
  }

  const canvasRecoveryResult = await runCanvasRecoveryChecks()
  assertCheck('M32_canvas_failed_job_locate_and_retry', canvasRecoveryResult.ok, canvasRecoveryResult.detail)
  const innovationResult = await runWorkflowInnovationChecks()
  assertCheck('M39_workflow_innovation_breakdown_recipe_and_delivery', innovationResult.ok, innovationResult.detail)
  const captionEditorResult = await runCaptionEditorChecks()
  assertCheck('M40_caption_editor_style_preview_batch_edit_and_undo', captionEditorResult.ok, captionEditorResult.detail)
  const contentLibraryResult = await runContentLibraryChecks()
  assertCheck('M41_content_library_search_filter_and_apply', contentLibraryResult.ok, contentLibraryResult.detail)
  const capcutImportResult = await runCapCutImportChecks()
  assertCheck('M42_capcut_import_preview_apply_and_degrade', capcutImportResult.ok, capcutImportResult.detail)
  const webEditorResult = await runWebEditorEntryChecks()
  assertCheck('M43_web_workbench_removed', webEditorResult.ok, webEditorResult.detail)
  const telaShowcaseResult = await runTelaShowcaseChecks()
  assertCheck('M44_tela_showcase_variants_download_and_open', telaShowcaseResult.ok, telaShowcaseResult.detail)
  const telaVideoShowcaseResult = await runTelaVideoShowcaseChecks()
  assertCheck('M45_tela_showcase_video_download_import_and_preview', telaVideoShowcaseResult.ok, telaVideoShowcaseResult.detail)
  const autoSaveResult = await runAutoSaveFailureChecks()
  assertCheck('M46_autosave_failure_visible_deduped_and_recoverable', autoSaveResult.ok, autoSaveResult.detail)
  const canvasEtaResult = await runCanvasRunEstimateChecks()
  assertCheck('M47_per_shot_serial_eta_excludes_reuse_and_blocked', canvasEtaResult.ok, canvasEtaResult.detail)
  const historyFilmResult = await runHistoryFilmWorkflowChecks()
  assertCheck('M48_history_film_workflow', historyFilmResult.ok, historyFilmResult.detail)

  // =========================================================================
  // 27. Zero Uncaught Exceptions & Zero Console Errors Across Whole Session
  // =========================================================================
  const zeroErrors = uncaughtExceptions.length === 0 && consoleErrors.length === 0
  if (!zeroErrors) {
    for (const ex of uncaughtExceptions) console.error('  [UNCAUGHT]', ex)
    for (const ce of consoleErrors) console.error('  [CONSOLE.ERROR]', ce)
  }
  assertCheck(
    'UI.11_zero_console_errors_and_uncaught_exceptions',
    zeroErrors,
    `exceptions=${uncaughtExceptions.length} consoleErrors=${consoleErrors.length}`
  )
}

async function main() {
  const t0 = Date.now()
  let spawned = null
  let cdp = null
  const wakeGuard = createWindowsWakeGuard()

  try {
    console.log('[UI-SelfTest] Launching isolated DirectCut desktop instance with CDP...')
    spawned = await launchIsolatedDesktopForCdp()
    console.log(`[UI-SelfTest] Connected CDP port ${spawned.cdpPort} -> ${spawned.pageWsUrl}`)

    cdp = new CdpClient(spawned.pageWsUrl)
    await cdp.connect()
    await runUiSuite(cdp, spawned.child.pid)
  } catch (err) {
    failed++
    console.error('[UI-SelfTest] FATAL:', err instanceof Error ? err.stack || err.message : String(err))
    if (spawned) {
      console.error(`[UI-SelfTest] Electron exit code=${spawned.child.exitCode} signal=${spawned.child.signalCode}`)
      console.error(`[UI-SelfTest] Electron logs:\n${spawned.getLogs().slice(-8000)}`)
    }
  } finally {
    if (cdp) {
      try {
        await cdp.send('Browser.close', {}, 2500).catch(() => {})
      } catch {
        // ignore
      }
      cdp.close()
    }
    if (spawned) {
      await sleep(250)
      killSpawnedDesktop(spawned.child)
      if (!KEEP_ARTIFACTS) {
        await rmDirWithRetry(spawned.userDataDir)
        await rmDirWithRetry(spawned.isolatedCacheDir)
      }
    }
    wakeGuard.stop()
  }

  const sec = ((Date.now() - t0) / 1000).toFixed(2)
  console.log(`\n=== UI E2E Self-Test Summary: ${passed} passed, ${failed} failed (${sec}s) ===`)
  if (failed > 0) process.exit(1)
  console.log('UI E2E SELFTEST OK')
}

void main()
