#!/usr/bin/env node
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
 */

import { spawn, execSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')

const argv = process.argv.slice(2)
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
      }, timeoutMs)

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

async function launchIsolatedDesktopForCdp() {
  const { bin, shell } = resolveElectronLaunchSpec()
  const stamp = `${Date.now()}_${process.pid}`
  const userDataDir = join(tmpdir(), `directcut_ui_userdata_${stamp}`)
  const isolatedCacheDir = join(tmpdir(), `directcut_ui_cache_${stamp}`)
  mkdirSync(userDataDir, { recursive: true })
  mkdirSync(isolatedCacheDir, { recursive: true })

  const args = ['.', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`]
  const childEnv = { ...process.env }
  delete childEnv.OPENEDITROOM_CACHE_DIR
  delete childEnv.OPENEDITROOM_ALLOW_MULTI_INSTANCE
  delete childEnv.OPENEDITROOM_NO_QUIT_PROMPT
  const child = spawn(bin, args, {
    cwd: DESKTOP_DIR,
    shell,
    env: {
      ...childEnv,
      DIRECTCUT_CACHE_DIR: isolatedCacheDir,
      DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
      DIRECTCUT_NO_QUIT_PROMPT: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let logs = ''
  try {
    const cdpPort = await new Promise((resolvePort, rejectPort) => {
      const timer = setTimeout(() => {
        rejectPort(new Error(`Timed out waiting for Electron CDP DevTools port.\nLogs:\n${logs}`))
      }, 25000)

      const onChunk = (buf) => {
        const text = buf.toString('utf8')
        logs += text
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

    return { child, cdpPort, pageWsUrl, userDataDir, isolatedCacheDir, getLogs: () => logs }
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

async function runUiSuite(cdp) {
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

  async function clickAt(rawX, rawY) {
    const x = Math.round(rawX)
    const y = Math.round(rawY)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(160)
  }

  async function clickSelector(selector, { waitMs = 8000 } = {}) {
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

    await clickAt(rect.cx, rect.cy)
    return rect
  }

  async function pressKey({ key, code, keyCode, text = '' }) {
    const base = {
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode
    }
    await cdp.send('Input.dispatchKeyEvent', {
      ...base,
      type: text ? 'keyDown' : 'rawKeyDown',
      ...(text ? { text, unmodifiedText: text } : {})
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
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      clip: {
        x: Math.max(0, rect.x),
        y: Math.max(0, rect.y),
        width: Math.max(4, rect.width),
        height: Math.max(4, rect.height),
        scale: 1
      }
    })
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

  // =========================================================================
  // 1. Boot & 6 Core Workspace Regions Mounted with Non-Zero Dimensions
  // =========================================================================
  const coreSelectors = [
    'media-library-pane',
    'preview-canvas',
    'timeline-canvas',
    'inspector-pane',
    'top-bar-settings',
    'top-bar-magic'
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

  const brandInfo = await evalJson(`({
    title: document.title || '',
    hasDirectCut: typeof window.directCut === 'object' && window.directCut !== null,
    hasLegacyAlias: typeof window.openEditroom === 'object' && window.openEditroom !== null
  })`)
  const allPositive = coreSelectors.every((id) => coreLayout?.[id]?.w > 0 && coreLayout?.[id]?.h > 0)
  const brandOk = Boolean(brandInfo?.title?.includes('DirectCut') && brandInfo?.hasDirectCut && brandInfo?.hasLegacyAlias)
  assertCheck(
    'UI.01_boot_and_core_layout',
    allPositive && brandOk,
    `title="${brandInfo?.title || ''}" bridge=${brandInfo?.hasDirectCut}/${brandInfo?.hasLegacyAlias} ` +
      coreSelectors.map((id) => `${id}=${coreLayout[id].w}x${coreLayout[id].h}`).join(', ')
  )

  // =========================================================================
  // 2. Settings 5-Tab Navigation + ONNX Badge + 7 Model Cards + Esc Close
  // =========================================================================
  await clickSelector('[data-testid="top-bar-settings"]')
  await waitFor(
    () => evalJson(`Boolean(document.querySelector('[data-testid="settings-tab-general"]'))`),
    'settings modal open'
  )

  const settingsTabs = ['general', 'shortcuts', 'ai', 'models', 'updates']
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

  // Return to models tab to verify ONNX Runtime badge + 8 built-in model cards (including silero-vad)
  await clickSelector('[data-testid="settings-tab-models"]')
  const modelsInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const badge = document.querySelector('[data-testid="models-onnx-badge"]');
      const cards = document.querySelectorAll('.model-card');
      if (!badge || cards.length < 8) return null;
      const dot = badge.querySelector('.onnx-status-dot');
      const allText = Array.from(cards).map((c) => c.textContent || '').join(' ');
      return {
        cardCount: cards.length,
        hasSileroVad: /silero/i.test(allText),
        onnxReady: Boolean(dot && dot.classList.contains('ready')),
        badgeText: (badge.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 110)
      };
    })()`)
  }, 'models tab with >=8 model cards (incl. silero-vad) and ONNX badge', 12000)

  await saveWindowScreenshot('ui_01_settings_models.png')

  // Close settings via real Escape key
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const settingsClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="settings-tab-general"]')`),
    'settings modal closed via Escape',
    5000
  )

  assertCheck(
    'UI.02_settings_5_tabs_and_models',
    tabsAllActive && modelsInfo.cardCount >= 8 && modelsInfo.hasSileroVad && settingsClosed,
    `tabs=${visitedTabs.join('>')} cards=${modelsInfo.cardCount} sileroVad=${modelsInfo.hasSileroVad} onnxReady=${modelsInfo.onnxReady} badge="${modelsInfo.badgeText.slice(0, 56)}"`
  )

  // =========================================================================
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
  // Wait for first native frame render and transport badge hydration
  const badgeInfo = await waitFor(async () => {
    return evalJson(`(() => {
      const el = document.querySelector('[data-testid="preview-transport-badge"]');
      if (!el) return null;
      const backend = el.getAttribute('data-render-backend') || '';
      const mode = el.getAttribute('data-transport-mode') || '';
      const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!text) return null;
      return { backend, mode, text };
    })()`)
  }, 'preview transport badge visible', 10000)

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

  // =========================================================================
  // 7. Magic Bar: Open, Type Text, Toggle Effort (low/high/med) & Engine Modes
  // =========================================================================
  await clickSelector('[data-testid="top-bar-magic"]')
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
  // 8. Export Modal Open + Inline Preview Canvas Verification + Esc Close
  // =========================================================================
  await clickSelector('[data-testid="top-bar-export"]')
  const exportUi = await waitFor(async () => {
    return evalJson(`(() => {
      const modal = document.querySelector('[data-testid="export-modal"]');
      if (!modal) return null;
      const canvas = modal.querySelector('.export-preview-stage canvas');
      const scrubber = modal.querySelector('.export-preview-scrub input[type="range"]');
      if (!canvas || !scrubber) return null;
      const r = canvas.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { w: Math.round(r.width), h: Math.round(r.height), hasScrubber: true };
    })()`)
  }, 'export modal and inline preview visible', 10000)

  // Wait for export modal inline preview frame to render non-black pixels
  const exportPreviewCap = await waitFor(async () => {
    const cap = await captureElementPixels('[data-testid="export-modal"] .export-preview-stage canvas')
    if (cap.stats.nonBlackRatio > 0.05 && cap.stats.stdLuma > 3) return cap
    return null
  }, 'export modal inline preview rendered pixels', 12000, 250)

  await saveWindowScreenshot('ui_04_export_modal.png')

  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const exportClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="export-modal"]')`),
    'export modal closed via Escape',
    5000
  )

  assertCheck(
    'UI.08_export_modal_and_inline_preview',
    Boolean(exportUi?.hasScrubber && exportPreviewCap && exportClosed),
    `previewCanvas=${exportUi.w}x${exportUi.h} nonBlk=${(exportPreviewCap.stats.nonBlackRatio * 100).toFixed(1)}% std=${exportPreviewCap.stats.stdLuma.toFixed(1)}`
  )

  // =========================================================================
  // 9. v1.9.0 Version History Modal & Transcript / timeline.md Script Panel
  // =========================================================================
  await clickSelector('[data-testid="top-bar-versions"]')
  const versionsRect = await waitFor(async () => {
    const r = await getRect('[data-testid="versions-modal"]')
    return r && r.width > 100 && r.height > 80 ? r : null
  }, 'versions modal visible', 8000)
  await saveWindowScreenshot('ui_07_versions_modal.png')
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const versionsClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="versions-modal"]')`),
    'versions modal closed via Escape',
    5000
  )

  await clickSelector('[data-testid="top-bar-transcript"]')
  const transcriptRect = await waitFor(async () => {
    const r = await getRect('[data-testid="transcript-panel"]')
    return r && r.width > 100 && r.height > 80 ? r : null
  }, 'transcript panel visible', 8000)
  await saveWindowScreenshot('ui_08_transcript_panel.png')
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const transcriptClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="transcript-panel"]')`),
    'transcript panel closed via Escape',
    5000
  )

  assertCheck(
    'UI.09_versions_modal_and_transcript_panel',
    Boolean(versionsRect && versionsClosed && transcriptRect && transcriptClosed),
    `versions=${Math.round(versionsRect.width)}x${Math.round(versionsRect.height)} transcript=${Math.round(transcriptRect.width)}x${Math.round(transcriptRect.height)}`
  )

  // =========================================================================
  // 10. v2.0.0 Visual Gallery Modal (4 Tabs: 18 FX / 16 Trans / 14 Looks / 8 Layouts) & Multicam Modal
  // =========================================================================
  await clickSelector('[data-testid="top-bar-gallery"]')
  const galleryRect = await waitFor(async () => {
    const r = await getRect('[data-testid="gallery-modal"]')
    return r && r.width > 100 && r.height > 80 ? r : null
  }, 'gallery modal visible', 8000)

  const galleryTabSpecs = [
    { id: 'fx', prefix: 'gallery-fx-', expected: 18 },
    { id: 'transitions', prefix: 'gallery-tr-', expected: 16 },
    { id: 'looks', prefix: 'gallery-look-', expected: 14 },
    { id: 'layouts', prefix: 'gallery-layout-', expected: 8 },
    { id: 'text_anim', prefix: 'gallery-text-anim-', expected: 12 }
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
  await clickSelector('[data-testid="gallery-text-anim-mask_reveal"]')
  await sleep(160)
  await clickSelector('[data-testid="gallery-tab-fx"]')
  await sleep(180)
  await saveWindowScreenshot('ui_09_gallery_modal.png')
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const galleryClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="gallery-modal"]')`),
    'gallery modal closed via Escape',
    5000
  )

  await clickSelector('[data-testid="top-bar-multicam"]')
  const multicamRect = await waitFor(async () => {
    const r = await getRect('[data-testid="multicam-modal"]')
    return r && r.width > 100 && r.height > 80 ? r : null
  }, 'multicam modal visible', 8000)
  await saveWindowScreenshot('ui_10_multicam_modal.png')
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
  const multicamClosed = await waitFor(
    () => evalJson(`!document.querySelector('[data-testid="multicam-modal"]')`),
    'multicam modal closed via Escape',
    5000
  )

  assertCheck(
    'UI.10_gallery_modal_5_tabs_and_multicam_modal',
    Boolean(galleryRect && galleryTabsOk && galleryClosed && multicamRect && multicamClosed),
    `gallery=${Math.round(galleryRect.width)}x${Math.round(galleryRect.height)} tabs(fx=${galleryCounts.fx},tr=${galleryCounts.transitions},looks=${galleryCounts.looks},layouts=${galleryCounts.layouts},text_anim=${galleryCounts.text_anim}) multicam=${Math.round(multicamRect.width)}x${Math.round(multicamRect.height)}`
  )

  // =========================================================================
  // 11. Layout Audit: Zero Overlap, Zero Horizontal Overflow & Dark Select
  // =========================================================================
  const collectLayoutMetrics = () =>
    evalJson(`(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const tb = document.querySelector('header.titlebar');
      const tlBar = document.querySelector('.timeline-toolbar');
      const lib = document.querySelector('[data-testid="media-library-pane"]');
      const prv = document.querySelector('main.preview-pane');
      const insp = document.querySelector('[data-testid="inspector-pane"]');
      const tbBtns = Array.from(document.querySelectorAll('[data-testid^="top-bar-"]'))
        .map(el => ({ id: el.getAttribute('data-testid'), r: el.getBoundingClientRect() }))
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
  await saveWindowScreenshot('ui_11_layout_1280x720.png')
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await sleep(180)

  // Inspect MagicBar button geometry (no wrapped tall buttons, no horizontal overflow)
  await clickSelector('[data-testid="top-bar-magic"]')
  await waitFor(() => getRect('[data-testid="magic-bar-input"]'), 'magic bar open for layout audit', 5000)
  const magicAudit = await evalJson(`(() => {
    const shell = document.querySelector('.magic-bar-shell');
    if (!shell) return null;
    const sr = shell.getBoundingClientRect();
    const btns = Array.from(shell.querySelectorAll('.magic-bar-header button, .magic-bar-controls-row button'));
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
  await clickSelector('[data-testid="top-bar-transcript"]')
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
  await pressKey({ key: 'Escape', code: 'Escape', keyCode: 27 })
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
    Boolean(magicAudit && magicAudit.overflow <= 2 && magicAudit.maxBtnH <= 32 && magicAudit.rightOk) &&
    Boolean(selectBg && selectBg.luma < 100) &&
    inspClipOverflow <= 2

  assertCheck(
    'UI.12_layout_audit_zero_overlap_and_overflow',
    layoutAuditOk,
    `1280x720(tb=${narrowLayout.tbOverflow},tl=${narrowLayout.tlBarOverflow},margin=${narrowLayout.winOverlayMargin}px) magic(h=${magicAudit?.maxBtnH},rightOk=${magicAudit?.rightOk}) selectLuma=${selectBg?.luma} inspClipOv=${inspClipOverflow}`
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
  await clickSelector('.timeline-toolbar button[title="+ V"]')
  await sleep(100)
  await clickSelector('.timeline-toolbar button[title="+ A"]')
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
  // 13. Zero Uncaught Exceptions & Zero Console Errors Across Whole Session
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

  try {
    console.log('[UI-SelfTest] Launching isolated DirectCut desktop instance with CDP...')
    spawned = await launchIsolatedDesktopForCdp()
    console.log(`[UI-SelfTest] Connected CDP port ${spawned.cdpPort} -> ${spawned.pageWsUrl}`)

    cdp = new CdpClient(spawned.pageWsUrl)
    await cdp.connect()
    await runUiSuite(cdp)
  } catch (err) {
    failed++
    console.error('[UI-SelfTest] FATAL:', err instanceof Error ? err.stack || err.message : String(err))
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
  }

  const sec = ((Date.now() - t0) / 1000).toFixed(2)
  console.log(`\n=== UI E2E Self-Test Summary: ${passed} passed, ${failed} failed (${sec}s) ===`)
  if (failed > 0) process.exit(1)
  console.log('UI E2E SELFTEST OK')
}

void main()
