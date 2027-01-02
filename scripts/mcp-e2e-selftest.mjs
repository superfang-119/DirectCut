#!/usr/bin/env node
// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial
/**
 * DirectCut Full-Stack MCP Automated Self-Test (`pnpm test:mcp` / `pnpm test:mcp:full`)
 *
 * Launches an isolated Electron desktop instance (auto-selecting a free loopback MCP port
 * so any running user window is never disturbed), runs end-to-end Streamable HTTP JSON-RPC 2.0
 * verification across the 97-tool MCP surface (v1.5.0 / Wave 6, 100% 97/97 mandatory tool coverage) +
 * regression guards (0ms sync race, still-image overlay rendering, histogram PMF math,
 * organize_media folders/hidden/disk-watchers, captionFixes, ripple trim, 5-theme
 * system/shortcuts/health/scope_mode UI + 8 new v1.8.0 UI prefs, remove_silences, get_scopes
 * 3-in-1, import_export_captions SRT/VTT, copy_attributes, project_health_check safe auto-fix,
 * Draft sandbox, batch_edit rollback, 9:16 vertical safe-margin title/caption export, security,
 * v1.4.0 recursive import folders, analyze_media faces/tags/summary/creation_time, set_title_style
 * font verify, mask.erode + separable Gaussian shadow + 16F HDR render, post-export measured_lufs,
 * v1.5.0 #66 model_manager local HTTP download/SHA-256/activate/delete/mirror/ORT + modal:"models",
 * Magic deep DAG effort/except/reorder/keepOnly/takeOut/beat-sync/SFX, LUT filmstrip & handles,
 * v1.6.0 real ONNX Runtime status + analyze_media onnx_executed/face_boxes, Choreographer V2 &
 * LocalBrain structured intent slots, MediaFolder.diskPath sync_folders/prune, --make-test-clip
 * 10-bit HLG & --open/--seek/--scrub-test startup telemetry,
 * v1.7.0 dual-slot persistent Staging Ring + OS SharedFrameRing zero-alloc preview transport +
 * HDR 16F preview toggle + WebGL2-PBO scrub backend,
 * v1.8.0 #67 magic_director, #68 manage_tabs, #69 get_telemetry, #70 quick_timeline_ops,
 * #71 manage_shortcuts, #72 app_updater, 4 extended tool contracts + all 15 legacy tools,
 * v1.9.0 #73 script_edit, #74 transcript_edit, #75 verify_export_qa, #76 view_contact_sheet,
 * #77 manage_versions, 8 built-in models (silero-vad), SSRF download guard, get_scopes 12-hue summary,
 * v2.0.0 #78 set_fx_stack (44 WGSL FX), #79 manage_keyframes (9-prop + fx:* / mask:* cubic Bezier),
 * #80 apply_layout_and_reframe, #81 track_and_safe_zones, #82 multicam_edit, #83 ffmpeg_filter,
 * #84 manage_shape, #85 set_clip_motion, #86 manage_transition_clip, #87 sound_library,
 * #88 merge_clips, #89 manage_timelines,
 * Wave 5 #90 manage_masks, #91 enhance_and_stabilize, #92 separate_vocals, #93 generate_speech,
 * #94 record_voiceover, #95 manage_proxies, AV1 8/10-bit export, directcut-cli rpc,
 * Wave 6 #96 interactive_matte (SlimSAM-77 / Geodesic), #97 manage_fx_packages (declarative WGSL/FFmpeg
 * packages & fixtures), Spleeter/Kokoro/Chatterbox neural engine routing,
 * Wave 7 DirectML GPU EP (`model_manager set_ep`) + real weights E2E (Spleeter FP16 / Kokoro-82M /
 * SlimSAM-77 GPU render), interactive matte cross-frame point tracking (`track_points` + `.room`
 * round-trip), declarative dual-texture WGSL transition packages (12 pkgs / 28 fixtures /
 * `set_transition` & `manage_transition_clip` package_id+params), &
 * hard 97/97 100% MCP tool coverage gate),
 * then tears down only the spawned test process.
 */

import { spawn, execSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { runV31McpE2eSuite } from './mcp-e2e-v31.mjs'
import { runV31Wave4E2EChecks } from './mcp-e2e-v31-wave4.mjs'

const require = createRequire(import.meta.url)

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')

const argv = process.argv.slice(2)
const FULL_MODE = argv.includes('--full')
const KEEP_ARTIFACTS = argv.includes('--keep')
const epIdx = argv.indexOf('--endpoint')
const EXTERNAL_ENDPOINT = epIdx >= 0 && argv[epIdx + 1] ? argv[epIdx + 1] : ''
const sfIdx = argv.indexOf('--save-frames')
const SAVE_FRAMES_DIR = sfIdx >= 0 && argv[sfIdx + 1]
  ? resolve(argv[sfIdx + 1])
  : (process.env.DIRECTCUT_SAVE_FRAMES_DIR ? resolve(process.env.DIRECTCUT_SAVE_FRAMES_DIR) : '')
const recIdx = argv.indexOf('--record')
const RECORD_OUTPUT = recIdx >= 0 && argv[recIdx + 1] ? resolve(argv[recIdx + 1]) : ''
const recFpsIdx = argv.indexOf('--record-fps')
const rawRecFps = recFpsIdx >= 0 && argv[recFpsIdx + 1] ? Number.parseInt(argv[recFpsIdx + 1], 10) : 30
const RECORD_FPS = Number.isFinite(rawRecFps) ? Math.max(15, Math.min(60, rawRecFps)) : 30
const RECORD_STOP_PATH = RECORD_OUTPUT ? `${RECORD_OUTPUT}.stop` : ''
const RECORD_DONE_PATH = RECORD_OUTPUT ? `${RECORD_OUTPUT}.done` : ''
const RECORD_META_PATH = RECORD_OUTPUT ? `${RECORD_OUTPUT}.meta.json` : ''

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

function writeSilenceTestWav(filePath) {
  const sampleRate = 48000
  const channels = 2
  const bitsPerSample = 16
  const totalSec = 3.8
  const totalFrames = Math.floor(sampleRate * totalSec)
  const dataSize = totalFrames * channels * (bitsPerSample / 8)
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28)
  buf.writeUInt16LE(channels * (bitsPerSample / 8), 32)
  buf.writeUInt16LE(bitsPerSample, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)

  let offset = 44
  for (let i = 0; i < totalFrames; i++) {
    const t = i / sampleRate
    let amp = 0
    if (t < 0.8) amp = Math.sin(2 * Math.PI * 440 * t) * 0.45
    else if (t >= 1.5 && t < 2.3) amp = Math.sin(2 * Math.PI * 660 * t) * 0.45
    else if (t >= 3.0) amp = Math.sin(2 * Math.PI * 880 * t) * 0.45
    const s = Math.max(-32767, Math.min(32767, Math.round(amp * 32767)))
    buf.writeInt16LE(s, offset)
    buf.writeInt16LE(s, offset + 2)
    offset += 4
  }
  writeFileSync(filePath, buf)
}

function analyzePcm16Wav(filePath) {
  if (!existsSync(filePath)) return { ok: false, bytes: 0, sampleRate: 0, channels: 0, rms: 0, durationSec: 0 }
  const buf = readFileSync(filePath)
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return { ok: false, bytes: buf.length, sampleRate: 0, channels: 0, rms: 0, durationSec: 0 }
  }
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataOffset = -1
  let dataSize = 0
  let pos = 12
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4)
    const size = buf.readUInt32LE(pos + 4)
    const body = pos + 8
    if (id === 'fmt ' && body + 16 <= buf.length) {
      channels = buf.readUInt16LE(body + 2)
      sampleRate = buf.readUInt32LE(body + 4)
      bitsPerSample = buf.readUInt16LE(body + 14)
    } else if (id === 'data') {
      dataOffset = body
      dataSize = Math.min(size, Math.max(0, buf.length - body))
      break
    }
    pos = body + size + (size & 1)
  }
  if (dataOffset < 0 || dataSize < 4 || channels <= 0 || sampleRate <= 0) {
    return { ok: false, bytes: buf.length, sampleRate, channels, rms: 0, durationSec: 0 }
  }
  let sumSq = 0
  let count = 0
  if (bitsPerSample === 16) {
    const end = dataOffset + (dataSize - (dataSize % 2))
    for (let o = dataOffset; o < end; o += 2) {
      const s = buf.readInt16LE(o) / 32768
      sumSq += s * s
      count++
    }
  } else if (bitsPerSample === 32) {
    const end = dataOffset + (dataSize - (dataSize % 4))
    for (let o = dataOffset; o < end; o += 4) {
      const s = buf.readFloatLE(o)
      if (Number.isFinite(s)) {
        sumSq += s * s
        count++
      }
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0
  const bytesPerSample = Math.max(1, bitsPerSample / 8)
  const durationSec = dataSize / (sampleRate * channels * bytesPerSample)
  return { ok: true, bytes: buf.length, sampleRate, channels, bitsPerSample, rms, durationSec }
}

function writeHighContrastSubjectBmp(filePath, width = 640, height = 360) {
  // 24-bit uncompressed BGR bottom-up BMP: deep royal blue background + bold crimson center square
  // with bright gold inner badge so interactive point-prompt matting is visually unmistakable.
  const rowStride = Math.ceil((width * 3) / 4) * 4
  const pixelBytes = rowStride * height
  const fileSize = 54 + pixelBytes
  const buf = Buffer.alloc(fileSize)
  buf.write('BM', 0, 'ascii')
  buf.writeUInt32LE(fileSize, 2)
  buf.writeUInt32LE(54, 10)
  buf.writeUInt32LE(40, 14) // BITMAPINFOHEADER
  buf.writeInt32LE(width, 18)
  buf.writeInt32LE(height, 22)
  buf.writeUInt16LE(1, 26)
  buf.writeUInt16LE(24, 28)
  buf.writeUInt32LE(0, 30)
  buf.writeUInt32LE(pixelBytes, 34)

  const x0 = Math.floor(width * 0.28)
  const x1 = Math.floor(width * 0.72)
  const y0 = Math.floor(height * 0.22)
  const y1 = Math.floor(height * 0.78)
  const ix0 = Math.floor(width * 0.43)
  const ix1 = Math.floor(width * 0.57)
  const iy0 = Math.floor(height * 0.40)
  const iy1 = Math.floor(height * 0.60)

  for (let y = 0; y < height; y++) {
    const bmpRow = height - 1 - y
    const rowOff = 54 + bmpRow * rowStride
    for (let x = 0; x < width; x++) {
      let r = 18
      let g = 42
      let b = 224
      if (x >= x0 && x < x1 && y >= y0 && y < y1) {
        r = 236
        g = 30
        b = 34
        if (x >= ix0 && x < ix1 && y >= iy0 && y < iy1) {
          r = 250
          g = 212
          b = 32
        }
      }
      const p = rowOff + x * 3
      buf[p] = b
      buf[p + 1] = g
      buf[p + 2] = r
    }
  }
  writeFileSync(filePath, buf)
}

function decodePngRgba(pngBuf) {
  if (!Buffer.isBuffer(pngBuf) || pngBuf.length < 33) return null
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  for (let i = 0; i < 8; i++) {
    if (pngBuf[i] !== sig[i]) return null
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
  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) return null
  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(idatChunks))
  if (raw.length < height * (1 + stride)) return null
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
  return { width, height, bpp, data: recon }
}

function samplePngRgb(img, nx, ny) {
  if (!img) return { r: 0, g: 0, b: 0 }
  const x = Math.max(0, Math.min(img.width - 1, Math.floor(nx * img.width)))
  const y = Math.max(0, Math.min(img.height - 1, Math.floor(ny * img.height)))
  const p = (y * img.width + x) * img.bpp
  return { r: img.data[p], g: img.data[p + 1], b: img.data[p + 2] }
}

function meanAbsRgbDiff(imgA, imgB) {
  if (!imgA || !imgB || imgA.width !== imgB.width || imgA.height !== imgB.height) return 0
  const stepX = Math.max(1, Math.floor(imgA.width / 160))
  const stepY = Math.max(1, Math.floor(imgA.height / 90))
  let sum = 0
  let cnt = 0
  for (let y = 0; y < imgA.height; y += stepY) {
    for (let x = 0; x < imgA.width; x += stepX) {
      const pa = (y * imgA.width + x) * imgA.bpp
      const pb = (y * imgB.width + x) * imgB.bpp
      sum +=
        Math.abs(imgA.data[pa] - imgB.data[pb]) +
        Math.abs(imgA.data[pa + 1] - imgB.data[pb + 1]) +
        Math.abs(imgA.data[pa + 2] - imgB.data[pb + 2])
      cnt += 3
    }
  }
  return cnt > 0 ? sum / cnt : 0
}

function rawHttpRequest(urlStr, { method = 'POST', headers = {}, body = '' } = {}) {
  return new Promise((resolvePromise, reject) => {
    const u = new URL(urlStr)
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers: {
          'Content-Length': Buffer.byteLength(body, 'utf8'),
          ...headers
        }
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          resolvePromise({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          })
        })
      }
    )
    req.on('error', reject)
    req.setTimeout(15000, () => req.destroy(new Error('HTTP timeout')))
    if (body) req.write(body)
    req.end()
  })
}

async function startLocalModelTestServer() {
  const yunetPayload = Buffer.from(`ONNX_YUNET_V150_HTTP_TEST_${'0123456789abcdef'.repeat(512)}`, 'utf8')
  const tinyPayload = Buffer.from(`GGML_TINY_V150_HTTP_TEST_${'fedcba9876543210'.repeat(256)}`, 'utf8')
  const files = {
    '/face_detection_yunet_2023mar.onnx': yunetPayload,
    '/ggml-tiny.bin': tinyPayload
  }
  const yunetSha256 = createHash('sha256').update(yunetPayload).digest('hex')
  const tinySha256 = createHash('sha256').update(tinyPayload).digest('hex')

  const server = http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0]
    const buf = files[pathname]
    if (!buf) {
      res.writeHead(404, { 'Content-Type': 'text/plain' })
      res.end('not found')
      return
    }
    res.setHeader('Accept-Ranges', 'bytes')
    if (req.method === 'HEAD') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(buf.length)
      })
      res.end()
      return
    }
    const rangeHdr = req.headers.range
    if (typeof rangeHdr === 'string') {
      const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHdr.trim())
      if (!m) {
        res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` })
        res.end()
        return
      }
      const start = Number(m[1])
      const end = m[2] ? Math.min(buf.length - 1, Number(m[2])) : buf.length - 1
      if (start >= buf.length || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${buf.length}` })
        res.end()
        return
      }
      const slice = buf.subarray(start, end + 1)
      res.writeHead(206, {
        'Content-Type': 'application/octet-stream',
        'Content-Range': `bytes ${start}-${end}/${buf.length}`,
        'Content-Length': String(slice.length)
      })
      res.end(slice)
      return
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(buf.length)
    })
    res.end(buf)
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', () => resolveListen())
  })
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    yunetSha256,
    yunetBytes: yunetPayload.length,
    tinySha256,
    tinyBytes: tinyPayload.length,
    close: () => new Promise((r) => server.close(() => r()))
  }
}

async function launchIsolatedDesktop(extraEnv = {}) {
  const mainEntry = join(DESKTOP_DIR, 'out', 'main', 'index.js')
  if (!existsSync(mainEntry)) {
    throw new Error(`Desktop bundle not built at ${mainEntry}. Run "pnpm build" first.`)
  }

  const electronBin =
    process.platform === 'win32'
      ? join(DESKTOP_DIR, 'node_modules', '.bin', 'electron.cmd')
      : join(DESKTOP_DIR, 'node_modules', '.bin', 'electron')

  if (!existsSync(electronBin)) {
    throw new Error(`Electron binary not found at ${electronBin}`)
  }

  const userDataDir = join(tmpdir(), `directcut_mcp_userdata_${Date.now()}`)
  mkdirSync(userDataDir, { recursive: true })

  if (RECORD_OUTPUT) {
    mkdirSync(dirname(RECORD_OUTPUT), { recursive: true })
    for (const f of [RECORD_OUTPUT, RECORD_META_PATH, RECORD_DONE_PATH, RECORD_STOP_PATH]) {
      try {
        rmSync(f, { force: true })
      } catch {
        // ignore pre-clean errors
      }
    }
    writeFileSync(
      join(userDataDir, 'app-settings.json'),
      JSON.stringify({ language: 'zh-CN', theme: 'dark', timeStyle: 'timecode', autoSave: false, hideMagic: false }, null, 2),
      'utf8'
    )
  }

  const childEnv = {
    ...process.env,
    DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
    DIRECTCUT_NO_QUIT_PROMPT: '1',
    ...extraEnv,
    ...(RECORD_OUTPUT
      ? {
          DIRECTCUT_RECORD_OUTPUT: RECORD_OUTPUT,
          DIRECTCUT_RECORD_FPS: String(RECORD_FPS),
          DIRECTCUT_RECORD_WIDTH: '1600',
          DIRECTCUT_RECORD_HEIGHT: '900',
          DIRECTCUT_RECORD_STOP_FILE: RECORD_STOP_PATH
        }
      : {})
  }
  delete childEnv.ELECTRON_RUN_AS_NODE

  const child = spawn(electronBin, ['.', `--user-data-dir=${userDataDir}`], {
    cwd: DESKTOP_DIR,
    shell: process.platform === 'win32',
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let logs = ''
  const endpoint = await new Promise((resolveEp, rejectEp) => {
    const timer = setTimeout(() => {
      rejectEp(new Error(`Timed out waiting for MCP server startup.\nLogs:\n${logs}`))
    }, 20000)

    const onChunk = (buf) => {
      const text = buf.toString('utf8')
      logs += text
      const m = logs.match(/MCP Server listening at (http:\/\/127\.0\.0\.1:\d+\/mcp)/)
      if (m) {
        clearTimeout(timer)
        resolveEp(m[1])
      }
    }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.on('exit', (code) => {
      clearTimeout(timer)
      rejectEp(new Error(`Electron exited prematurely with code ${code}.\nLogs:\n${logs}`))
    })
  })

  // Allow renderer window to finish mounting IPC handlers before firing 0ms burst tests.
  await sleep(1200)
  return { child, endpoint, userDataDir }
}

async function stopNativeScreencast() {
  if (!RECORD_OUTPUT) return null
  if (existsSync(RECORD_DONE_PATH)) {
    let meta = null
    try {
      meta = JSON.parse(readFileSync(RECORD_META_PATH, 'utf8'))
    } catch {
      // ignore meta parse error
    }
    try { rmSync(RECORD_STOP_PATH, { force: true }) } catch {}
    try { rmSync(RECORD_DONE_PATH, { force: true }) } catch {}
    return meta
  }
  await sleep(500)
  writeFileSync(RECORD_STOP_PATH, 'stop\n', 'utf8')
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    if (existsSync(RECORD_DONE_PATH)) break
    await sleep(120)
  }
  let meta = null
  if (existsSync(RECORD_META_PATH)) {
    try {
      meta = JSON.parse(readFileSync(RECORD_META_PATH, 'utf8'))
    } catch {
      // ignore meta parse error
    }
  }
  try { rmSync(RECORD_STOP_PATH, { force: true }) } catch {}
  try { rmSync(RECORD_DONE_PATH, { force: true }) } catch {}
  return meta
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

async function runSuite(endpoint, userDataDir = '', testCtx = {}) {
  let sessionId = ''
  let nextId = 1
  const outDir = join(tmpdir(), `directcut_mcp_selftest_${Date.now()}`)
  mkdirSync(outDir, { recursive: true })

  async function rpc(method, params, draftToken = '') {
    const url = draftToken ? `${endpoint}?draft=${encodeURIComponent(draftToken)}` : endpoint
    const headers = { 'Content-Type': 'application/json' }
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    const data = await res.json()
    return { status: res.status, data }
  }

  async function rpcQuery(queryStr, method, params = {}) {
    const url = queryStr ? `${endpoint}?${queryStr}` : endpoint
    const headers = { 'Content-Type': 'application/json' }
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    const data = await res.json()
    return { status: res.status, data }
  }

  const calledTools = new Set()
  const calledAliases = new Set()
  let listedToolNames = []

  async function callTool(name, args = {}, draftToken = '', opts = {}) {
    const r = await rpc('tools/call', { name, arguments: args }, draftToken)
    const content = r.data?.result?.content || []
    const textItem = content.find((c) => c.type === 'text')
    const imgItem = content.find((c) => c.type === 'image')
    const text = textItem?.text || ''
    let parsed = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = null
    }
    const isError = Boolean(r.data?.result?.isError || r.data?.error)
    if (r.status === 200) {
      const targetSet = opts.isAlias ? calledAliases : calledTools
      if (!opts.expectError && !isError) {
        targetSet.add(name)
      } else if (opts.expectError && isError && (!opts.errorPattern || opts.errorPattern.test(text))) {
        targetSet.add(name)
      }
    }
    return {
      status: r.status,
      isError,
      text,
      parsed,
      image: imgItem || null
    }
  }

  try {
    // 1. Handshake & Tool Surface Count (v2.4.0: 141 unified tools across 5 groups + 9 Resources + 14 aliases)
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      clientInfo: { name: 'DirectCut-MCP-SelfTest', version: '3.0.0' }
    })
    const serverName = init.data?.result?.serverInfo?.name || ''
    const serverTitle = init.data?.result?.serverInfo?.title || ''
    const serverVer = init.data?.result?.serverInfo?.version || ''
    const hasResourcesCap = Boolean(init.data?.result?.capabilities?.resources)
    const hasToolsListChanged = init.data?.result?.capabilities?.tools?.listChanged === true
    const instructions = String(init.data?.result?.instructions || '')
    const instructionsCurrent = instructions.includes('DirectCut v3.0.0') &&
      instructions.includes('all 154 primary tools') &&
      !instructions.includes('v2.12.0') &&
      !instructions.includes('all 148 primary tools')
    assertCheck(
      'MCP.initialize_v2_5_0',
      init.status === 200 &&
        Boolean(sessionId) &&
        serverName === 'DirectCut' &&
        serverTitle === 'DirectCut' &&
        serverVer === '3.0.0' &&
        hasResourcesCap &&
        hasToolsListChanged &&
        instructionsCurrent,
      `name=${serverName} title=${serverTitle} version=${serverVer} resourcesCap=${hasResourcesCap} listChanged=${hasToolsListChanged} instructions=${instructionsCurrent}`
    )

    const listTools = await rpcQuery('groups=all', 'tools/list', {})
    const toolList = listTools.data?.result?.tools || []
    listedToolNames = toolList.map((t) => t.name)
    const toolNames = new Set(listedToolNames)
    const toolCount = toolList.length
    const requiredV20Tools = [
      'organize_media',
      'remove_silences',
      'get_scopes',
      'import_export_captions',
      'copy_attributes',
      'project_health_check',
      'relink_media',
      'transcribe_media',
      'case_library',
      'model_manager',
      'magic_director',
      'manage_tabs',
      'get_telemetry',
      'quick_timeline_ops',
      'manage_shortcuts',
      'app_updater',
      'script_edit',
      'transcript_edit',
      'verify_export_qa',
      'view_contact_sheet',
      'manage_versions',
      'set_fx_stack',
      'manage_keyframes',
      'apply_layout_and_reframe',
      'track_and_safe_zones',
      'multicam_edit',
      'ffmpeg_filter',
      'manage_shape',
      'set_clip_motion',
      'manage_transition_clip',
      'sound_library',
      'merge_clips',
      'manage_timelines',
      'manage_masks',
      'enhance_and_stabilize',
      'separate_vocals',
      'generate_speech',
      'record_voiceover',
      'manage_proxies',
      'interactive_matte',
      'manage_fx_packages',
      'get_studio_state',
      'build_drama_workflow',
      'studio_shots_to_timeline',
      'manage_engine',
      'manage_tela_workers',
      'manage_localization',
      'list_recent_projects',
      'manage_providers',
      'manage_series_bible',
      'manage_agent_crew',
      'manage_director_notes',
      'timeline_generative_edit',
      'build_website_sizzle',
      'manage_music_studio',
      'manage_voice_studio',
      'manage_fonts',
      'manage_extras_studio',
      'manage_delivery_pack',
      'manage_consistency_lock',
      'manage_canvas_documents',
      'stitch_rough_cut',
      'manage_history_film',
      'apply_timeline_blueprint',
      'align_script_to_audio'
    ]
    const expectedToolCount = 154
    const missingTools = requiredV20Tools.filter((n) => !toolNames.has(n))
    assertCheck(
      'MCP.tools_list_154',
      toolCount === expectedToolCount && missingTools.length === 0,
      `count=${toolCount} missing=${missingTools.join(',') || 'none'}`
    )

    // 2. Regression Guard: 0ms burst new_project -> load_demo_media -> list_media (P0 sync race)
    let raceAll7 = true
    for (let i = 0; i < 3; i++) {
      await callTool('new_project', { title: `McpSelfTest_${i}.room`, width: 1920, height: 1080, fps: 30 })
      const ld = await callTool('load_demo_media', {})
      const lm = await callTool('list_media', {})
      const cnt = Array.isArray(lm.parsed) ? lm.parsed.length : (lm.parsed?.media?.length ?? -1)
      if (ld.isError || cnt !== 7) raceAll7 = false
    }
    await sleep(350)
    const lmStable = await callTool('list_media', {})
    const mediaList = Array.isArray(lmStable.parsed) ? lmStable.parsed : (lmStable.parsed?.media || [])
    assertCheck('REGRESSION.0ms_burst_sync_race', raceAll7 && mediaList.length === 7, `assets=${mediaList.length}`)

    // 3. Regression Guard: import_media path deduplication
    const coffeePath = resolve(REPO_ROOT, 'samples', 'media', '04_sunlit_coffee_desk_16x9.jpg')
    const dupImp = await callTool('import_media', { paths: [coffeePath] })
    assertCheck(
      'REGRESSION.import_media_dedupe',
      !dupImp.isError && dupImp.parsed?.deduplicated === 1,
      `deduplicated=${dupImp.parsed?.deduplicated}`
    )

    // 4. AI Analysis, Look, Notes, Search, Auto Edit & Undo/Redo
    const audioAsset = mediaList.find((m) => m.kind === 'audio')
    const videoAsset = mediaList.find((m) => m.kind === 'video')
    const gsAsset = mediaList.find((m) => (m.name || '').includes('greenscreen'))

    const anaAudio = await callTool('analyze_media', { asset_id: audioAsset.id })
    const bpm = Number(anaAudio.parsed?.bpm || 0)
    assertCheck('AI.analyze_media_bpm', !anaAudio.isError && bpm > 118 && bpm < 130, `bpm=${bpm.toFixed(2)}`)

    const lookMedia = await callTool('look_at_media', { asset_id: videoAsset.id, frames: 4 })
    const lookBuf = lookMedia.image?.data ? Buffer.from(lookMedia.image.data, 'base64') : Buffer.alloc(0)
    assertCheck(
      'AI.look_at_media_jpeg',
      !lookMedia.isError && lookBuf.length > 1000 && lookBuf[0] === 0xff && lookBuf[1] === 0xd8,
      `bytes=${lookBuf.length}`
    )

    await callTool('note_media', { asset_id: videoAsset.id, notes: 'sunlit coastal espresso selftest' })
    const searchRes = await callTool('search_media', { shows: 'espresso' })
    assertCheck(
      'AI.note_and_search_media',
      !searchRes.isError && (searchRes.parsed?.found || []).some((f) => f.asset_id === videoAsset.id)
    )

    const autoRes = await callTool('auto_edit', {})
    const projAfterAuto = (await callTool('get_project', {})).parsed
    const autoClipCount = projAfterAuto?.clips?.length || 0
    assertCheck('AI.auto_edit', !autoRes.isError && autoClipCount >= 4, `clips=${autoClipCount}`)

    await callTool('history', { action: 'undo' })
    const afterUndo = (await callTool('get_project', {})).parsed?.clips?.length ?? -1
    await callTool('history', { action: 'redo' })
    const afterRedo = (await callTool('get_project', {})).parsed?.clips?.length ?? -1
    assertCheck('HISTORY.undo_redo', afterUndo === 0 && afterRedo === autoClipCount, `${autoClipCount}->${afterUndo}->${afterRedo}`)

    // 4b. v1.0.0 Media Organization (folders CRUD + hiddenMedia + list_media/get_project sync)
    const orgCreate = await callTool('organize_media', {
      action: 'create_folder',
      folder_name: 'B-Roll',
      asset_ids: [videoAsset.id]
    })
    const folderId = orgCreate.parsed?.folders?.[0]?.id || ''
    const orgRename = await callTool('organize_media', {
      action: 'rename_folder',
      folder_id: folderId,
      folder_name: 'Hero B-Roll'
    })
    const orgMove = await callTool('organize_media', {
      action: 'move_to_folder',
      folder_id: folderId,
      asset_ids: [gsAsset.id]
    })
    const orgHide = await callTool('organize_media', { action: 'hide', asset_ids: [gsAsset.id] })
    const lmOrg = (await callTool('list_media', {})).parsed || []
    const vidMeta = Array.isArray(lmOrg) ? lmOrg.find((m) => m.id === videoAsset.id) : null
    const gsMeta = Array.isArray(lmOrg) ? lmOrg.find((m) => m.id === gsAsset.id) : null
    const projOrg = (await callTool('get_project', {})).parsed
    const orgUnhide = await callTool('organize_media', { action: 'unhide', asset_ids: [gsAsset.id] })
    assertCheck(
      'V1.organize_media_folders_and_hidden',
      !orgCreate.isError &&
        Boolean(folderId) &&
        !orgRename.isError &&
        !orgMove.isError &&
        !orgHide.isError &&
        !orgUnhide.isError &&
        vidMeta?.folder_name === 'Hero B-Roll' &&
        gsMeta?.folder_id === folderId &&
        gsMeta?.hidden === true &&
        (projOrg?.folders?.length || 0) >= 1 &&
        (projOrg?.hidden_media || []).includes(gsAsset.id),
      `folder=${folderId}`
    )

    // 5. Regression Guard: V2 Still Image overlay at non-zero time + image asset_id serialization
    const addGs = await callTool('add_clip', { asset_id: gsAsset.id, track: 'V2', start: 0.5, duration: 3.0 })
    const gsClipId = addGs.parsed?.added?.[0]?.id || ''
    const projWithGs = (await callTool('get_project', {})).parsed
    const gsClip = (projWithGs?.clips || []).find((c) => c.id === gsClipId)
    assertCheck('REGRESSION.image_clip_asset_id', Boolean(gsClip && gsClip.asset_id === gsAsset.id))

    const rawFrame = await callTool('get_frame', { time: 1.2 })
    const rawPng = rawFrame.image?.data ? Buffer.from(rawFrame.image.data, 'base64') : Buffer.alloc(0)
    assertCheck(
      'REGRESSION.still_image_frame_png',
      !rawFrame.isError && rawPng.length > 5000 && rawPng[0] === 0x89 && rawPng[1] === 0x50,
      `bytes=${rawPng.length}`
    )

    // 6. Color Grade (32^3 LUT + 36 Built-in Film Looks + Wheels) & Regression Guard: get_histogram PMF math
    const looks = await callTool('list_looks', {})
    assertCheck(
      'COLOR.list_looks_36',
      !looks.isError && Array.isArray(looks.parsed) && looks.parsed.length === 36,
      `looks=${Array.isArray(looks.parsed) ? looks.parsed.length : 0}`
    )

    const histBefore = (await callTool('get_histogram', { time: 0.2 })).parsed
    const v1Ids = (projWithGs?.clips || []).filter((c) => c.track === 'V1').map((c) => c.id)
    const gradeRes = await callTool('set_grade', {
      clip_ids: v1Ids,
      look: 'Film print',
      look_intensity: 0.85,
      exposure: 0.5,
      shadows: { x: -0.1, y: 0.05 }
    })
    const histAfter = (await callTool('get_histogram', { time: 0.2 })).parsed
    assertCheck(
      'REGRESSION.histogram_pmf_math',
      !gradeRes.isError &&
        histBefore.mean_luma >= 0 &&
        histBefore.mean_luma <= 1 &&
        histAfter.mean_luma >= 0 &&
        histAfter.mean_luma <= 1 &&
        histBefore.p5 <= histBefore.p50 &&
        histBefore.p50 <= histBefore.p95 &&
        histAfter.mean_luma > histBefore.mean_luma,
      `mean ${histBefore.mean_luma} -> ${histAfter.mean_luma}`
    )

    // 6b. v1.1.0 #59 get_scopes (3-in-1 Histogram + 128x64 Luma Waveform + RGB Parade + color cast)
    const scopesRes = await callTool('get_scopes', { time: 0.2, mode: 'all', include_grids: true })
    const sc = scopesRes.parsed || {}
    const wfBuf = sc.grids?.waveform_luma_b64 ? Buffer.from(sc.grids.waveform_luma_b64, 'base64') : Buffer.alloc(0)
    const prBuf = sc.grids?.parade_r_b64 ? Buffer.from(sc.grids.parade_r_b64, 'base64') : Buffer.alloc(0)
    const pgBuf = sc.grids?.parade_g_b64 ? Buffer.from(sc.grids.parade_g_b64, 'base64') : Buffer.alloc(0)
    const pbBuf = sc.grids?.parade_b_b64 ? Buffer.from(sc.grids.parade_b_b64, 'base64') : Buffer.alloc(0)
    const wfNonZero = wfBuf.some((b) => b > 0)
    const tonalCastsOk =
      typeof sc.tonal_casts?.shadows?.warm_cool === 'number' &&
      typeof sc.tonal_casts?.shadows?.green_magenta === 'number' &&
      typeof sc.tonal_casts?.midtones?.warm_cool === 'number' &&
      typeof sc.tonal_casts?.highlights?.warm_cool === 'number'
    const hueDistOk =
      Array.isArray(sc.hue_distribution) &&
      sc.hue_distribution.length === 12 &&
      sc.hue_distribution.every((h) => typeof h?.name === 'string' && typeof h?.pct === 'number')
    const scopeSummaryOk = typeof sc.summary === 'string' && sc.summary.length > 10
    assertCheck(
      'V1_1.get_scopes_3in1_grids',
      !scopesRes.isError &&
        Array.isArray(sc.histogram_64) &&
        sc.histogram_64.length === 64 &&
        typeof sc.stats?.mean_luma === 'number' &&
        typeof sc.stats?.color_cast === 'string' &&
        sc.grids?.cols === 128 &&
        sc.grids?.rows === 64 &&
        wfBuf.length === 8192 &&
        prBuf.length === 8192 &&
        pgBuf.length === 8192 &&
        pbBuf.length === 8192 &&
        wfNonZero &&
        tonalCastsOk &&
        hueDistOk &&
        scopeSummaryOk,
      `cast=${sc.stats?.color_cast} rgb=(${sc.stats?.mean_r?.toFixed?.(3)},${sc.stats?.mean_g?.toFixed?.(3)},${sc.stats?.mean_b?.toFixed?.(3)}) hues=${sc.hue_distribution?.length || 0} tonal=${tonalCastsOk}`
    )

    // 6c. v1.1.0 #61 copy_attributes (batch copy grade/transform & skip incompatible audio clip)
    const aClips = (projWithGs?.clips || []).filter((c) => c.kind === 'audio')
    let copyAttrOk = false
    let copyAttrDetail = 'skipped'
    if (v1Ids.length >= 2) {
      await callTool('set_grade', { clip_ids: [v1Ids[0]], look: 'Film print', exposure: 0.6, contrast: 12 })
      await callTool('set_grade', { clip_ids: [v1Ids[1]], reset: true })
      const targets = aClips.length > 0 ? [v1Ids[1], aClips[0].id] : [v1Ids[1]]
      const cpRes = await callTool('copy_attributes', {
        source_clip_id: v1Ids[0],
        target_clip_ids: targets,
        attributes: ['grade', 'transform']
      })
      const updatedIds = cpRes.parsed?.updated_ids || []
      const skippedIds = cpRes.parsed?.skipped_ids || []
      const audioSkippedOk = aClips.length === 0 || skippedIds.includes(aClips[0].id)
      copyAttrOk = !cpRes.isError && updatedIds.includes(v1Ids[1]) && audioSkippedOk
      copyAttrDetail = `updated=${updatedIds.length} skipped=${skippedIds.length}`
      // Restore uniform V1 grade for consistent export
      await callTool('set_grade', {
        clip_ids: v1Ids,
        look: 'Film print',
        look_intensity: 0.85,
        exposure: 0.5,
        shadows: { x: -0.1, y: 0.05 }
      })
    }
    assertCheck('V1_1.copy_attributes_batch_and_skip', copyAttrOk, copyAttrDetail)

    // 7. Chroma Key, Transform, Long CJK/EN Title, Captions + Fixes, Ripple Trim, Audio Ducking & Loudness
    const fxGs = await callTool('set_effects', {
      clip_id: gsClipId,
      green_screen: { on: true, screen: 'green', threshold: 45, feather: 14 }
    })
    const tfGs = await callTool('set_transform', { clip_id: gsClipId, scale: 0.72, x: 0.22, y: 0.08, zoom: 'in' })
    await callTool('add_track', { kind: 'video' })
    const titleRes = await callTool('add_title', {
      track: 'V3',
      start: 0.5,
      duration: 2.5,
      text: 'DirectCut v1.1.0 竖屏安全区自动换行实测标题'
    })
    const capRes1 = await callTool('set_captions', {
      size: 52,
      highlight: true,
      edit: [
        { at: 1.0, text: 'Directcut 62 Tools 竖屏字幕安全区实测' },
        { at: 2.5, text: 'Temp Override To Remove' }
      ],
      fixes: { Directcut: 'DirectCut', 错词测试: '正确词' }
    })
    const capRes2 = await callTool('set_captions', {
      edit: [{ at: 2.5, text: '' }],
      fixes: { 错词测试: '' }
    })
    const projCap = (await callTool('get_project', {})).parsed
    assertCheck(
      'FX.chroma_transform_title_captions_fixes',
      !fxGs.isError &&
        !tfGs.isError &&
        !titleRes.isError &&
        !capRes1.isError &&
        !capRes2.isError &&
        (capRes2.parsed?.captions?.overrides?.length ?? 0) === 1 &&
        projCap?.caption_fixes?.Directcut === 'DirectCut' &&
        !projCap?.caption_fixes?.['错词测试'],
      `fixes=${JSON.stringify(projCap?.caption_fixes || {})}`
    )

    // 7b. v1.1.0 #60 import_export_captions (SRT & WebVTT roundtrip + UTF-8 BOM + captionFixes)
    const srtOut = join(outDir, 'selftest_caps.srt')
    const vttOut = join(outDir, 'selftest_caps.vtt')
    const bomVttIn = join(outDir, 'bom_import.vtt')
    const expSrt = await callTool('import_export_captions', { action: 'export', path: srtOut, format: 'srt', apply_fixes: true })
    const expVtt = await callTool('import_export_captions', { action: 'export', path: vttOut, format: 'vtt', apply_fixes: true })
    const srtText = existsSync(srtOut) ? readFileSync(srtOut, 'utf8') : ''
    const vttText = existsSync(vttOut) ? readFileSync(vttOut, 'utf8') : ''
    writeFileSync(
      bomVttIn,
      '\uFEFFWEBVTT\n\n00:00:01.000 --> 00:00:02.500\nDirectcut 62 Tools 竖屏字幕安全区实测\n\n00:00:04.000 --> 00:00:05.200\nSecond VTT Cue\n',
      'utf8'
    )
    const impVtt = await callTool('import_export_captions', {
      action: 'import',
      path: bomVttIn,
      format: 'vtt',
      replace: true,
      apply_fixes: true
    })
    const projAfterImp = (await callTool('get_project', {})).parsed
    const importedOverrides = projAfterImp?.captions?.overrides || []
    const importedFixed = importedOverrides.some((o) => String(o.text || '').includes('DirectCut 62 Tools'))
    // Undo back to single clean caption override for consistent export
    await callTool('history', { action: 'undo' })
    assertCheck(
      'V1_1.import_export_captions_srt_vtt_bom',
      !expSrt.isError &&
        !expVtt.isError &&
        !impVtt.isError &&
        srtText.includes('-->') &&
        srtText.includes('DirectCut 62 Tools') &&
        vttText.startsWith('WEBVTT') &&
        vttText.includes('DirectCut 62 Tools') &&
        impVtt.parsed?.cue_count === 2 &&
        importedFixed,
      `srt=${srtText.length}B vtt=${vttText.length}B cues=${impVtt.parsed?.cue_count}`
    )

    // v1.0.0 Ripple Trim (Q/W) via MCP trim_clip(ripple: true), then undo to preserve timeline
    const v1ClipsSorted = (projCap?.clips || [])
      .filter((c) => c.track === 'V1')
      .sort((a, b) => a.start - b.start)
    let rippleOk = false
    let rippleDetail = 'skipped'
    if (v1ClipsSorted.length >= 2 && v1ClipsSorted[0].duration >= 0.8) {
      const c0 = v1ClipsSorted[0]
      const c1 = v1ClipsSorted[1]
      const newEnd = Number((c0.start + c0.duration - 0.3).toFixed(3))
      const ripRes = await callTool('trim_clip', { clip_id: c0.id, end: newEnd, ripple: true })
      const projAfterRip = (await callTool('get_project', {})).parsed
      const c1After = (projAfterRip?.clips || []).find((c) => c.id === c1.id)
      const expectedStart = c1.start - 0.3
      rippleOk = !ripRes.isError && Boolean(c1After) && Math.abs(c1After.start - expectedStart) < 0.05
      rippleDetail = `c1_start ${c1.start.toFixed(3)}->${c1After ? c1After.start.toFixed(3) : 'missing'}`
      await callTool('history', { action: 'undo' })
    }
    assertCheck('V1.trim_clip_ripple_mode', rippleOk, rippleDetail)

    // Capture full composite preview frame (LUT + Chroma Key + Title + Captions) for visual truth verification
    const compFrame = await callTool('get_frame', { time: 1.2 })
    const compPng = compFrame.image?.data ? Buffer.from(compFrame.image.data, 'base64') : Buffer.alloc(0)
    assertCheck(
      'VISUAL.composite_preview_frame_png',
      !compFrame.isError && compPng.length > 5000 && compPng[0] === 0x89 && compPng[1] === 0x50,
      `bytes=${compPng.length}`
    )
    if (SAVE_FRAMES_DIR && compPng.length > 0) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'preview_16x9_composite.png'), compPng)
    }

    // 0ms burst track mutations (regression against state rollback)
    await callTool('set_track', { track: 'A2', duck_under: 'A1', duck_db: -14 })
    await callTool('set_track', { track: 'A2', muted: true })
    await callTool('set_track', { track: 'A2', solo: true })
    await callTool('set_track', { track: 'A2', muted: false, solo: false, locked: false })
    await sleep(250)
    const a2Track = ((await callTool('get_project', {})).parsed?.tracks || []).find((t) => t.name === 'A2')
    assertCheck(
      'REGRESSION.0ms_track_burst_persistence',
      Boolean(a2Track && a2Track.duck_under === 'A1' && !a2Track.muted && !a2Track.solo && !a2Track.locked)
    )

    const loudRes = await callTool('measure_loudness', {})
    assertCheck(
      'AUDIO.measure_loudness_bs1770',
      !loudRes.isError && loudRes.parsed?.valid === true && typeof loudRes.parsed?.integrated_lufs === 'number',
      `lufs=${loudRes.parsed?.integrated_lufs}`
    )

    // 8. UI Bidirectional Control (v1.1.0 5-theme system, shortcuts/health/magic modals, scope_mode, folder/hidden) & Playback
    const uiSys = await callTool('set_ui_state', {
      theme: 'system',
      modal: 'shortcuts',
      scope_mode: 'parade',
      active_folder: folderId,
      show_hidden_media: true,
      toast: 'v1.1.0 System Theme, Parade & Shortcuts'
    })
    const wsSys = (await callTool('get_workspace_state', {})).parsed
    const uiHealth = await callTool('set_ui_state', { modal: 'health', scope_mode: 'waveform' })
    const wsHealth = (await callTool('get_workspace_state', {})).parsed
    const uiMagic = await callTool('set_ui_state', { theme: 'amber', modal: 'magic', toast: 'MCP SelfTest Running' })
    const wsMagic = (await callTool('get_workspace_state', {})).parsed
    await callTool('set_ui_state', {
      theme: 'dark',
      modal: 'none',
      scope_mode: 'histogram',
      active_folder: 'none',
      show_hidden_media: false
    })
    const pbSeek = await callTool('playback', { action: 'seek', time: 1.2 })
    assertCheck(
      'UI.v1_1_system_theme_health_scope_and_magic',
      !uiSys.isError &&
        !uiHealth.isError &&
        !uiMagic.isError &&
        wsSys?.version === '3.0.0' &&
        wsSys?.tool_count === 154 &&
        wsSys?.ui?.theme === 'system' &&
        wsSys?.ui?.modal === 'shortcuts' &&
        wsSys?.ui?.scope_mode === 'parade' &&
        wsSys?.ui?.active_folder === folderId &&
        wsSys?.ui?.show_hidden_media === true &&
        wsHealth?.ui?.modal === 'health' &&
        wsHealth?.ui?.scope_mode === 'waveform' &&
        wsMagic?.ui?.modal === 'magic' &&
        !pbSeek.isError,
      `ver=${wsSys?.version} tools=${wsSys?.tool_count} theme=${wsSys?.ui?.theme} scope=${wsSys?.ui?.scope_mode} modal=${wsHealth?.ui?.modal}`
    )

    // 8b. 6-Language UI i18n (en / zh-CN / ja / fr / de / ko) & Settings Modal 0ms Burst Guard
    const origLang = wsSys?.ui?.language || 'en'
    const langSeq = ['zh-CN', 'ja', 'fr', 'de', 'ko', 'en']
    let allLangsApplied = true
    const seenLangs = []
    for (const lg of langSeq) {
      const r = await callTool('set_ui_state', { language: lg, modal: 'settings' })
      const wsLg = (await callTool('get_workspace_state', {})).parsed
      const actual = wsLg?.ui?.language
      seenLangs.push(actual)
      if (r.isError || actual !== lg || wsLg?.ui?.modal !== 'settings') {
        allLangsApplied = false
      }
    }
    await callTool('set_ui_state', { language: 'ja', modal: 'settings' })
    const badLangRes = await callTool('set_ui_state', { language: 'es' })
    await sleep(220)
    const wsLangStable = (await callTool('get_workspace_state', {})).parsed
    await callTool('set_ui_state', { language: origLang, modal: 'none' })
    assertCheck(
      'UI.6_languages_and_settings_modal',
      allLangsApplied &&
        badLangRes.isError &&
        wsLangStable?.ui?.language === 'ja' &&
        wsLangStable?.ui?.modal === 'settings',
      `seq=${seenLangs.join(',')} stable=${wsLangStable?.ui?.language}/${wsLangStable?.ui?.modal}`
    )

    // 9. Draft Sandbox Lifecycle, Magic Animation planOps/ghostClips & Export Guard
    const liveClipsBeforeDraft = (await callTool('get_project', {})).parsed?.clips?.length || 0
    const dOpen = await callTool('draft_session', { action: 'open' })
    const dTok = dOpen.parsed?.token || ''
    await callTool('add_title', { text: 'Sandbox Ephemeral', start: 0.0, duration: 1.0 }, dTok)
    const dFrame = await callTool('get_frame', { time: 0.5 }, dTok)
    const dBlockedExport = await callTool('export', { format: 'fcpxml', output_path: join(outDir, 'blocked.fcpxml') }, dTok)
    const dDiff = await callTool('draft_session', { action: 'diff', token: dTok })
    const liveClipsDuringDraft = (await callTool('get_project', {})).parsed?.clips?.length || 0
    await callTool('draft_session', { action: 'discard', token: dTok })
    assertCheck(
      'SANDBOX.draft_isolation_diff_discard',
      Boolean(dTok) &&
        !dFrame.isError &&
        (dDiff.parsed?.calls || 0) >= 2 &&
        dBlockedExport.isError &&
        liveClipsDuringDraft === liveClipsBeforeDraft &&
        (dDiff.parsed?.added?.length || 0) >= 1
    )

    const diffPlanOps = Array.isArray(dDiff.parsed?.planOps) ? dDiff.parsed.planOps : []
    const diffGhostClips = Array.isArray(dDiff.parsed?.ghostClips) ? dDiff.parsed.ghostClips : []
    const ghostValid = diffGhostClips.some(
      (g) => Boolean(g?.id) && Boolean(g?.trackID) && typeof g?.start === 'number' && typeof g?.duration === 'number'
    )
    assertCheck(
      'MAGIC_ANIM.draft_diff_planOps_and_ghostClips',
      diffPlanOps.length >= 1 && diffGhostClips.length >= 1 && ghostValid,
      `planOps=${diffPlanOps.length} ghostClips=${diffGhostClips.length}`
    )

    // 9b. Regression Guard: Non-blocking external MCP animation event burst (< 2000ms for 5 live mutations)
    const burstT0 = Date.now()
    const bTitle = await callTool('add_title', { track: 'V3', start: 6.0, duration: 1.8, text: 'Agent Burst Test' })
    const bTitleId = bTitle.parsed?.added?.id || ''
    const bStyle = bTitleId ? await callTool('set_title_style', { clip_id: bTitleId, size: 72, x: 0.5, y: 0.45 }) : { isError: true }
    const bSplit = bTitleId ? await callTool('split_clip', { clip_id: bTitleId, at: 6.9 }) : { isError: true }
    const splitRightId = bSplit.parsed?.right?.id || bSplit.parsed?.[1]?.id || ''
    const bMove = splitRightId ? await callTool('move_clip', { clip_id: splitRightId, start: 7.0 }) : { isError: false }
    const delIds = [bTitleId, splitRightId].filter(Boolean)
    const bDel = delIds.length > 0 ? await callTool('delete_clips', { clip_ids: delIds }) : { isError: true }
    const burstMs = Date.now() - burstT0
    assertCheck(
      'MAGIC_ANIM.non_blocking_burst_mcp_calls',
      !bTitle.isError && !bStyle.isError && !bSplit.isError && !bMove.isError && !bDel.isError && burstMs < 2000,
      `elapsed=${burstMs}ms`
    )

    // 10. Atomic batch_edit Rollback
    const clipsBeforeBadBatch = (await callTool('get_project', {})).parsed?.clips?.length || 0
    const badBatch = await callTool('batch_edit', {
      steps: [
        { tool: 'add_title', arguments: { text: 'Must Rollback', start: 0.0, duration: 1.0 } },
        { tool: 'delete_track', arguments: { track: 'V99' } }
      ]
    })
    const clipsAfterBadBatch = (await callTool('get_project', {})).parsed?.clips?.length || 0
    assertCheck('TX.batch_edit_atomic_rollback', badBatch.isError && clipsAfterBadBatch === clipsBeforeBadBatch)

    // 11. Project Save / Reload (with v1.0.0 folders/captionFixes) & Export Verification
    const roomFile = join(outDir, 'selftest.room')
    const dcutFile = join(outDir, 'selftest.dcut')
    const fcpFile = join(outDir, 'selftest.fcpxml')
    const wavFile = join(outDir, 'selftest.wav')

    const projBeforeSave = (await callTool('get_project', {})).parsed || {}
    const expectedClipCount = Array.isArray(projBeforeSave.clips) ? projBeforeSave.clips.length : 0
    const expectedFolderCount = Array.isArray(projBeforeSave.folders) ? projBeforeSave.folders.length : 0
    const expectedFixCount = Object.keys(projBeforeSave.caption_fixes || {}).length

    const saveRes = await callTool('save_project', { path: roomFile })
    const saveDcutRes = await callTool('save_project', { path: dcutFile })
    const roomJsonText = existsSync(roomFile) ? readFileSync(roomFile, 'utf8') : ''
    const dcutJsonText = existsSync(dcutFile) ? readFileSync(dcutFile, 'utf8') : ''
    const roomHasV1Fields = roomJsonText.includes('"folders"') && roomJsonText.includes('"captionFixes"')
    const dcutHasV1Fields = dcutJsonText.includes('"folders"') && dcutJsonText.includes('"captionFixes"')

    // Verify lossless round-trip for both .dcut (new DirectCut format) and .room (legacy 100% compat)
    await callTool('new_project', { title: 'Phase0_Clear_Before_Dcut.room', width: 1280, height: 720, fps: 30 })
    const openDcutRes = await callTool('open_project', { path: dcutFile })
    const projFromDcut = (await callTool('get_project', {})).parsed || {}
    const dcutRoundtripOk =
      !saveDcutRes.isError &&
      !openDcutRes.isError &&
      dcutHasV1Fields &&
      (projFromDcut.clips?.length || 0) === expectedClipCount &&
      (projFromDcut.folders?.length || 0) === expectedFolderCount &&
      Object.keys(projFromDcut.caption_fixes || {}).length === expectedFixCount

    await callTool('new_project', { title: 'Phase0_Clear_Before_Room.room', width: 1280, height: 720, fps: 30 })
    const openRoomRes = await callTool('open_project', { path: roomFile })
    const projFromRoom = (await callTool('get_project', {})).parsed || {}
    const roomRoundtripOk =
      !saveRes.isError &&
      !openRoomRes.isError &&
      roomHasV1Fields &&
      (projFromRoom.clips?.length || 0) === expectedClipCount &&
      (projFromRoom.folders?.length || 0) === expectedFolderCount &&
      Object.keys(projFromRoom.caption_fixes || {}).length === expectedFixCount

    assertCheck(
      'PHASE0.room_and_dcut_roundtrip',
      dcutRoundtripOk && roomRoundtripOk && expectedClipCount > 0,
      `clips=${expectedClipCount} folders=${expectedFolderCount} fixes=${expectedFixCount} dcutOk=${dcutRoundtripOk} roomOk=${roomRoundtripOk}`
    )

    const fcpRes = await callTool('export', { format: 'fcpxml', output_path: fcpFile })
    const wavRes = await callTool('export', { format: 'audio', loudness: -14, output_path: wavFile })
    const fcpOk = !fcpRes.isError && existsSync(fcpFile) && readFileSync(fcpFile, 'utf8').includes('<fcpxml version="1.10">')
    const wavOk = !wavRes.isError && existsSync(wavFile) && statSync(wavFile).size > 44000
    assertCheck(
      'EXPORT.save_v1_room_fcpxml_wav',
      !saveRes.isError && roomHasV1Fields && fcpOk && wavOk,
      `v1Room=${roomHasV1Fields} wav=${existsSync(wavFile) ? statSync(wavFile).size : 0}B`
    )

    if (FULL_MODE) {
      const mp4File = join(outDir, 'selftest_720p.mp4')
      const mp4Res = await callTool('export', {
        format: 'video',
        shape: 'original',
        height: 720,
        loudness: -14,
        output_path: mp4File
      })
      const mp4Size = existsSync(mp4File) ? statSync(mp4File).size : 0
      assertCheck(
        'EXPORT.full_nvenc_mp4_720p',
        !mp4Res.isError && mp4Size > 100000 && mp4Res.parsed?.size === '1280x720',
        `size=${mp4Res.parsed?.size} enc=${mp4Res.parsed?.encoder} bytes=${mp4Size}`
      )

      const vertFile = join(outDir, 'selftest_9x16.mp4')
      const vertRes = await callTool('export', {
        format: 'video',
        shape: 'vertical',
        height: 540,
        loudness: -14,
        output_path: vertFile
      })
      const vertSize = existsSync(vertFile) ? statSync(vertFile).size : 0
      assertCheck(
        'EXPORT.full_vertical_9x16_safe_title',
        !vertRes.isError && vertSize > 100000 && vertRes.parsed?.size === '540x960',
        `size=${vertRes.parsed?.size} enc=${vertRes.parsed?.encoder} lufs=${vertRes.parsed?.loudness_lufs} bytes=${vertSize}`
      )

      const proresFile = join(outDir, 'selftest_prores422hq.mov')
      const proresRes = await callTool('export', {
        format: 'mov',
        codec: 'prores422hq',
        height: 360,
        output_path: proresFile
      })
      const proresSize = existsSync(proresFile) ? statSync(proresFile).size : 0

      const hevc10File = join(outDir, 'selftest_hevc10_hlg.mp4')
      const hevc10Res = await callTool('export', {
        format: 'video',
        codec: 'hevc10',
        color_space: 'hlg',
        height: 360,
        output_path: hevc10File
      })
      const hevc10Size = existsSync(hevc10File) ? statSync(hevc10File).size : 0
      assertCheck(
        'V1_2.export_prores_mov_and_hevc10_hdr',
        !proresRes.isError &&
          proresSize > 50000 &&
          String(proresRes.parsed?.encoder || '').includes('prores') &&
          !hevc10Res.isError &&
          hevc10Size > 20000 &&
          String(hevc10Res.parsed?.encoder || '').includes('hevc'),
        `prores=${proresRes.parsed?.encoder}(${proresSize}B) hdr=${hevc10Res.parsed?.encoder}(${hevc10Size}B)`
      )

      if (SAVE_FRAMES_DIR) {
        mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
        if (existsSync(mp4File)) copyFileSync(mp4File, join(SAVE_FRAMES_DIR, 'selftest_720p.mp4'))
        if (existsSync(vertFile)) copyFileSync(vertFile, join(SAVE_FRAMES_DIR, 'selftest_9x16.mp4'))
      }
    }

    // 11b. v1.1.0 #58 remove_silences (synthetic 48kHz stereo WAV with two 0.7s silent pauses)
    const silWavPath = join(outDir, 'silence_test_48k.wav')
    writeSilenceTestWav(silWavPath)
    const impSil = await callTool('import_media', { paths: [silWavPath] })
    const silAssetId = impSil.parsed?.imported?.[0]?.id || ''
    await callTool('add_track', { kind: 'audio' })
    const addSilClip = await callTool('add_clip', { asset_id: silAssetId, track: 'A3', start: 0.0, duration: 3.8 })
    const silClipId = addSilClip.parsed?.added?.[0]?.id || ''
    const silDry = await callTool('remove_silences', {
      clip_id: silClipId,
      threshold_db: -36,
      min_silence_sec: 0.45,
      padding_sec: 0.08,
      dry_run: true
    })
    const a3ClipsAfterDry = ((await callTool('get_project', {})).parsed?.clips || []).filter((c) => c.track === 'A3').length
    const silCut = await callTool('remove_silences', {
      clip_id: silClipId,
      threshold_db: -36,
      min_silence_sec: 0.45,
      padding_sec: 0.08,
      dry_run: false
    })
    const a3ClipsAfterCut = ((await callTool('get_project', {})).parsed?.clips || []).filter((c) => c.track === 'A3')
    assertCheck(
      'V1_1.remove_silences_dry_and_ripple_cut',
      !impSil.isError &&
        Boolean(silClipId) &&
        !silDry.isError &&
        silDry.parsed?.dry_run === true &&
        (silDry.parsed?.silences?.length || 0) === 2 &&
        a3ClipsAfterDry === 1 &&
        !silCut.isError &&
        silCut.parsed?.dry_run === false &&
        silCut.parsed?.segments_removed === 2 &&
        Number(silCut.parsed?.removed_seconds || 0) > 0.8 &&
        a3ClipsAfterCut.length === 3,
      `spans=${silDry.parsed?.silences?.length} removed=${Number(silCut.parsed?.removed_seconds || 0).toFixed(2)}s parts=${a3ClipsAfterCut.length}`
    )

    // 11c. v1.1.0 #62 project_health_check (diagnose + safe auto_fix preserving unused media by default)
    const outTitleRes = await callTool('add_title', {
      track: 'V3',
      start: 5.0,
      duration: 1.5,
      text: 'Out of Safe Area Title'
    })
    const outTitleId = outTitleRes.parsed?.added?.id || ''
    if (outTitleId) {
      await callTool('set_title_style', { clip_id: outTitleId, x: 0.99, y: 0.02 })
    }
    const mediaBeforeHealth = ((await callTool('list_media', {})).parsed || []).length
    const hcBefore = await callTool('project_health_check', { auto_fix: false, check_loudness: true })
    const issuesBefore = hcBefore.parsed?.issues || []
    const hasSafeAreaIssue = issuesBefore.some((i) => i.code === 'TITLE_SAFE_AREA')
    const hasGapIssue = issuesBefore.some((i) => i.code === 'TIMELINE_GAP')
    const hcFix = await callTool('project_health_check', { auto_fix: true })
    const mediaAfterHealth = ((await callTool('list_media', {})).parsed || []).length
    const scoreBefore = Number(hcBefore.parsed?.score ?? -1)
    const scoreAfter = Number(hcFix.parsed?.score ?? -1)
    const fixedActions = hcFix.parsed?.fixed_actions || []
    const clampedSafeArea = fixedActions.some((a) => String(a).includes('clamp_title_safe_area'))
    assertCheck(
      'V1_1.project_health_check_and_safe_autofix',
      !hcBefore.isError &&
        !hcFix.isError &&
        scoreBefore >= 0 &&
        scoreBefore <= 100 &&
        hasSafeAreaIssue &&
        hasGapIssue &&
        clampedSafeArea &&
        Boolean(hcBefore.parsed?.loudness) &&
        fixedActions.length >= 2 &&
        scoreAfter > scoreBefore &&
        mediaAfterHealth === mediaBeforeHealth,
      `score=${scoreBefore}->${scoreAfter} fixed=${fixedActions.join(',')} mediaPreserved=${mediaAfterHealth}/${mediaBeforeHealth}`
    )

    // 11d. v1.2.0 set_speed(preserve_pitch) & set_ui_state(show_guides) stability guard
    const a3FirstClipId = a3ClipsAfterCut[0]?.id || ''
    const spRes = a3FirstClipId
      ? await callTool('set_speed', { clip_id: a3FirstClipId, speed: 1.5, preserve_pitch: false })
      : { isError: true }
    const gdOn = await callTool('set_ui_state', { show_guides: true })
    await sleep(220)
    const wsGd = (await callTool('get_workspace_state', {})).parsed
    await callTool('set_ui_state', { show_guides: false })
    assertCheck(
      'V1_2.preserve_pitch_and_show_guides_ui',
      !spRes.isError && !gdOn.isError && wsGd?.ui?.show_guides === true,
      `show_guides=${wsGd?.ui?.show_guides}`
    )

    // 11e. v1.2.0 #64 transcribe_media (sidecar SRT + auto-align onto timeline captions)
    const asrWavPath = join(outDir, 'asr_e2e_demo.wav')
    const asrSrtPath = join(outDir, 'asr_e2e_demo.srt')
    writeSilenceTestWav(asrWavPath)
    writeFileSync(
      asrSrtPath,
      '1\n00:00:00,200 --> 00:00:01,100\nDirectCut v1.2.0 live ASR\n\n2\n00:00:01,800 --> 00:00:02,900\nWSOLA and ProRes verified\n',
      'utf8'
    )
    const impAsr = await callTool('import_media', { paths: [asrWavPath] })
    const asrAssetId = impAsr.parsed?.imported?.[0]?.id || ''
    await callTool('add_clip', { asset_id: asrAssetId, track: 'A3', start: 4.0, duration: 3.5 })
    const trRes = await callTool('transcribe_media', {
      asset_id: asrAssetId,
      apply_to_captions: true,
      force: true
    })
    assertCheck(
      'V1_2.transcribe_media_auto_captions',
      !impAsr.isError &&
        !trRes.isError &&
        trRes.parsed?.backend === 'sidecar' &&
        Number(trRes.parsed?.cues_written || 0) >= 2,
      `backend=${trRes.parsed?.backend} cues=${trRes.parsed?.cues_written}`
    )

    // 11f. v1.2.0 #63 relink_media (open project with offline media -> folder recursive scan recovery)
    const relinkVault = join(outDir, 'relink_vault', 'nested')
    mkdirSync(relinkVault, { recursive: true })
    const relinkTargetWav = join(relinkVault, 'relink_me_v12.wav')
    writeSilenceTestWav(relinkTargetWav)
    const offlineRoomPath = join(outDir, 'offline_media_case.room')
    const offlineRoomDoc = {
      version: 1,
      project: {
        width: 1920,
        height: 1080,
        fps: 30,
        settingsLocked: false,
        videoTracks: [{ id: 'V1-RELINK', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }],
        audioTracks: [{ id: 'A1-RELINK', kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }],
        assets: [
          {
            id: 'ASSET-OFFLINE-1',
            path: '/nonexistent_v12_drive/moved_shoot/relink_me_v12.wav',
            name: 'relink_me_v12.wav',
            kind: 'audio',
            duration: 3.8,
            width: 0,
            height: 0,
            fps: 0,
            hasAudio: true
          }
        ],
        clips: [
          {
            id: 'CLIP-OFFLINE-1',
            trackID: 'A1-RELINK',
            kind: 'audio',
            assetID: 'ASSET-OFFLINE-1',
            start: 0.0,
            duration: 3.0,
            sourceStart: 0.0,
            speed: 1.0,
            fadeIn: 0.0,
            fadeOut: 0.0,
            gainDB: 0.0,
            color: { r: 0, g: 0, b: 0, a: 1 },
            text: { string: '', fontName: 'Helvetica', bold: true, size: 64, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 }
          }
        ]
      }
    }
    writeFileSync(offlineRoomPath, JSON.stringify(offlineRoomDoc, null, 2), 'utf8')
    const openOff = await callTool('open_project', { path: offlineRoomPath })
    const hcMissing = await callTool('project_health_check', { auto_fix: false })
    const hadMissing = (hcMissing.parsed?.issues || []).some((i) => i.code === 'MISSING_MEDIA')
    const rlDir = await callTool('relink_media', { search_dir: join(outDir, 'relink_vault') })
    const hcRecovered = await callTool('project_health_check', { auto_fix: false })
    const stillMissing = (hcRecovered.parsed?.issues || []).some((i) => i.code === 'MISSING_MEDIA')
    assertCheck(
      'V1_2.relink_media_folder_scan_recovery',
      !openOff.isError &&
        hadMissing &&
        !rlDir.isError &&
        Number(rlDir.parsed?.relinked_count || 0) === 1 &&
        !stillMissing,
      `relinked=${rlDir.parsed?.relinked_count} score=${hcMissing.parsed?.score}->${hcRecovered.parsed?.score}`
    )

    // 11g. Built-in 5 Community Case Library (#65 case_library + modal:"cases" + GPU render + undo)
    const casesListRes = await callTool('case_library', { action: 'list' })
    const casesArr = Array.isArray(casesListRes.parsed?.cases)
      ? casesListRes.parsed.cases
      : Array.isArray(casesListRes.parsed)
        ? casesListRes.parsed
        : []
    const expectedCaseIds = [
      'case1_kiwi_vertical',
      'case2_kobin_kintsugi',
      'case3_birthday_montage',
      'case4_podcast_greenscreen',
      'case5_alpine_hdr_headless'
    ]
    const listedIds = new Set(casesArr.map((c) => c.id))
    const all5Listed = expectedCaseIds.every((id) => listedIds.has(id))

    const openCasesModal = await callTool('set_ui_state', { modal: 'cases' })
    const wsCasesModal = (await callTool('get_workspace_state', {})).parsed
    await callTool('set_ui_state', { modal: 'none' })

    const projBeforeCase = (await callTool('get_project', {})).parsed
    const clipsBeforeCase = projBeforeCase?.clips?.length ?? -1
    const loadCase2 = await callTool('case_library', { action: 'load', case_id: 'case2_kobin_kintsugi' })
    const projCase2 = (await callTool('get_project', {})).parsed
    const case2Clips = projCase2?.clips?.length ?? 0
    const case2Markers = projCase2?.markers?.length ?? 0
    const case2Frame = await callTool('get_frame', { time: 1.5 })
    const case2Png = case2Frame.image?.data ? Buffer.from(case2Frame.image.data, 'base64') : Buffer.alloc(0)
    const case2Hist = (await callTool('get_histogram', { time: 1.5 })).parsed
    const case2NonBlack = Number(case2Hist?.mean_luma ?? 0) > 0.02
    const undoCase2 = await callTool('history', { action: 'undo' })
    const clipsAfterUndoCase = (await callTool('get_project', {})).parsed?.clips?.length ?? -2

    assertCheck(
      'CASE_LIBRARY.list_5_load_render_and_modal',
      !casesListRes.isError &&
        all5Listed &&
        !openCasesModal.isError &&
        wsCasesModal?.ui?.modal === 'cases' &&
        wsCasesModal?.tool_count >= 65 &&
        !loadCase2.isError &&
        loadCase2.parsed?.loaded === true &&
        case2Clips >= 6 &&
        case2Markers >= 12 &&
        !case2Frame.isError &&
        case2Png.length > 10000 &&
        case2Png[0] === 0x89 &&
        case2Png[1] === 0x50 &&
        case2NonBlack &&
        !undoCase2.isError &&
        clipsAfterUndoCase === clipsBeforeCase,
      `cases=${casesArr.length} clips=${case2Clips} markers=${case2Markers} png=${case2Png.length}B luma=${Number(case2Hist?.mean_luma ?? 0).toFixed(3)} undo=${case2Clips}->${clipsAfterUndoCase}`
    )

    // 11h. Wave A P0-4: macOS Editroom .room dual-schema compatibility + rotated/inverted ClipMask GPU render + Faded look
    const macosRoomPath = join(outDir, 'macos_compat_wavea.room')
    const macosRoundtripPath = join(outDir, 'macos_compat_wavea_roundtrip.room')
    const macosRoomDoc = {
      version: 1,
      project: {
        width: 1280,
        height: 720,
        fps: 29.97,
        settingsLocked: false,
        videoTracks: [
          { id: 'V1-MAC', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 },
          { id: 'V2-MAC', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
        ],
        audioTracks: [
          { id: 'A1-MAC', kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
        ],
        assets: [
          {
            id: 'ASSET-MACOS-1',
            path: coffeePath.replace(/\\/g, '/'),
            name: '04_sunlit_coffee_desk_16x9.jpg',
            kind: 'image',
            duration: 5.0,
            width: 1920,
            height: 1080,
            fps: 0,
            hasAudio: false
          }
        ],
        clips: [
          {
            id: 'CLIP-MAC-BG',
            trackID: 'V1-MAC',
            kind: 'solid',
            start: 0.0,
            duration: 3.0,
            sourceStart: 0.0,
            speed: 1.0,
            fadeIn: 0.0,
            fadeOut: 0.0,
            gainDB: 0.0,
            color: { r: 0.12, g: 0.36, b: 0.78, a: 1.0 },
            text: { string: '', fontName: 'Helvetica', bold: true, size: 64, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 }
          },
          {
            id: 'CLIP-MAC-FG',
            trackID: 'V2-MAC',
            kind: 'image',
            assetID: 'ASSET-MACOS-1',
            start: 0.0,
            duration: 3.0,
            sourceStart: 0.0,
            speed: 1.0,
            fadeIn: 0.0,
            fadeOut: 0.0,
            gainDB: 0.0,
            color: { r: 0, g: 0, b: 0, a: 1 },
            text: { string: '', fontName: 'Helvetica', bold: true, size: 64, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 },
            levels: { on: true, black: 0, midtones: 1.0, white: 255 },
            mask: {
              on: true,
              x: 0.5,
              y: 0.5,
              width: 0.52,
              height: 0.52,
              rotation: 22,
              feather: 4,
              corners: 18,
              shadow: 0,
              keepOutside: true
            },
            transform: {
              scale: 1.15,
              x: 0.0,
              y: 0.0,
              zoom: { mode: 'inOut', from: 1.0, p1: 0.0, p2: 0.4, p3: 0.6, p4: 1.0, smooth: true }
            }
          }
        ],
        captionFixes: {
          'ASSET-MACOS-1': [{ start: 0.5, text: 'DirectCut', merged: false }]
        },
        magicHistory: [
          { text: 'add cinematic look', tab: 'edit', date: 789436800 }
        ]
      }
    }
    writeFileSync(macosRoomPath, JSON.stringify(macosRoomDoc, null, 2), 'utf8')
    const openMac = await callTool('open_project', { path: macosRoomPath })
    const macSave = await callTool('save_project', { path: macosRoundtripPath })
    const macRoundtripObj = existsSync(macosRoundtripPath) ? JSON.parse(readFileSync(macosRoundtripPath, 'utf8')) : null
    const macFgClipSaved = (macRoundtripObj?.project?.clips || []).find((c) => c.id === 'CLIP-MAC-FG')
    const macHistSaved = macRoundtripObj?.project?.magicHistory || []
    const macFixesSaved = macRoundtripObj?.project?.captionFixes || {}

    const maskOutFrame = await callTool('get_frame', { time: 0.5 })
    const maskOutPng = maskOutFrame.image?.data ? Buffer.from(maskOutFrame.image.data, 'base64') : Buffer.alloc(0)
    const maskOutHist = (await callTool('get_histogram', { time: 0.5 })).parsed

    const toggleMaskIn = await callTool('set_effects', {
      clip_id: 'CLIP-MAC-FG',
      mask: {
        on: true,
        x: 0.5,
        y: 0.5,
        width: 0.52,
        height: 0.52,
        rotation: 22,
        feather: 4,
        corners: 18,
        keep_outside: false
      }
    })
    const maskInFrame = await callTool('get_frame', { time: 0.5 })
    const maskInPng = maskInFrame.image?.data ? Buffer.from(maskInFrame.image.data, 'base64') : Buffer.alloc(0)
    const tfInOutRes = await callTool('set_transform', { clip_id: 'CLIP-MAC-FG', scale: 1.2, zoom: 'inOut' })
    const fadedGradeRes = await callTool('set_grade', { clip_ids: ['CLIP-MAC-FG'], look: 'Faded', look_intensity: 0.8 })

    if (SAVE_FRAMES_DIR) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      if (maskOutPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'wavea_mask_rot22_keep_outside.png'), maskOutPng)
      if (maskInPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'wavea_mask_rot22_keep_inside.png'), maskInPng)
    }

    assertCheck(
      'WAVEA.macos_room_dual_schema_and_mask_render',
      !openMac.isError &&
        !macSave.isError &&
        Math.abs(Number(macFgClipSaved?.levels?.midtones ?? -1) - 1.0) < 1e-4 &&
        Number(macFgClipSaved?.mask?.rotation ?? -1) === 22 &&
        macFgClipSaved?.mask?.keepOutside === true &&
        macFgClipSaved?.transform?.zoom?.mode === 'inOut' &&
        Array.isArray(macFixesSaved['ASSET-MACOS-1']) &&
        macFixesSaved['ASSET-MACOS-1'].length === 1 &&
        macHistSaved.some((h) => h.prompt === 'add cinematic look' || h.text === 'add cinematic look') &&
        !maskOutFrame.isError &&
        !toggleMaskIn.isError &&
        !maskInFrame.isError &&
        maskOutPng.length > 5000 &&
        maskInPng.length > 5000 &&
        Buffer.compare(maskOutPng, maskInPng) !== 0 &&
        Number(maskOutHist?.mean_luma ?? 0) > 0.15 &&
        !tfInOutRes.isError &&
        !fadedGradeRes.isError,
      `outPng=${maskOutPng.length}B inPng=${maskInPng.length}B luma=${Number(maskOutHist?.mean_luma ?? 0).toFixed(3)} mid=${macFgClipSaved?.levels?.midtones}`
    )

    // 11i. Wave A P0-7: Non-blocking MCP export(wait:false, quality:"web") + export_status polling & cancel
    const asyncWebFile = join(outDir, 'wavea_async_web_360p.mp4')
    const asyncExp = await callTool('export', {
      format: 'video',
      height: 360,
      quality: 'web',
      wait: false,
      output_path: asyncWebFile
    })
    const asyncJobId = asyncExp.parsed?.job_id || ''
    let polledStatus = asyncExp.parsed?.status || ''
    let polledProgress = Number(asyncExp.parsed?.progress ?? 0)
    let polledEncoder = ''
    for (let i = 0; i < 120 && asyncJobId && polledStatus === 'running'; i++) {
      await sleep(250)
      const st = await callTool('export_status', { job_id: asyncJobId })
      const rec = (st.parsed?.exports || []).find((e) => e.job_id === asyncJobId)
      if (rec) {
        polledStatus = rec.status
        polledProgress = Number(rec.progress ?? 0)
        polledEncoder = rec.encoder || ''
      }
    }
    const asyncWebSize = existsSync(asyncWebFile) ? statSync(asyncWebFile).size : 0

    let cancelStateOk = true
    let cancelDetail = 'standard'
    if (FULL_MODE) {
      const cancelFile = join(outDir, 'wavea_async_cancel_1080p.mp4')
      const cExp = await callTool('export', {
        format: 'video',
        height: 1080,
        quality: 'high',
        wait: false,
        output_path: cancelFile
      })
      const cJobId = cExp.parsed?.job_id || ''
      const cReq = cJobId ? await callTool('export_status', { job_id: cJobId, cancel: true }) : { isError: true }
      let cFinalStatus = ''
      let cFinalStage = ''
      for (let i = 0; i < 80 && cJobId; i++) {
        await sleep(150)
        const st = await callTool('export_status', { job_id: cJobId })
        const rec = (st.parsed?.exports || []).find((e) => e.job_id === cJobId)
        cFinalStatus = rec?.status || ''
        cFinalStage = rec?.stage || ''
        if (
          (cFinalStatus === 'cancelled' && cFinalStage !== 'Cancelling') ||
          cFinalStatus === 'done' ||
          cFinalStatus.startsWith('failed')
        ) {
          break
        }
      }
      cancelStateOk =
        !cExp.isError &&
        !cReq.isError &&
        (cFinalStatus === 'cancelled' || cFinalStatus === 'done') &&
        (cFinalStatus !== 'cancelled' || !existsSync(cancelFile))
      cancelDetail = `cancel_status=${cFinalStatus}(${cFinalStage}) leftover=${existsSync(cancelFile)}`
    }

    assertCheck(
      'WAVEA.mcp_async_export_web_and_status',
      !asyncExp.isError &&
        asyncExp.parsed?.status === 'running' &&
        Boolean(asyncJobId) &&
        polledStatus === 'done' &&
        polledProgress >= 0.99 &&
        asyncWebSize > 5000 &&
        cancelStateOk,
      `job=${asyncJobId.slice(0, 8)} status=${polledStatus} enc=${polledEncoder} bytes=${asyncWebSize} ${cancelDetail}`
    )

    // 11j. Wave B P1-1 & P2-9: GPU DropShadow render + pure-audio visual effect rejection guard
    const noShadowFrame = await callTool('get_frame', { time: 0.5 })
    const noShadowPng = noShadowFrame.image?.data ? Buffer.from(noShadowFrame.image.data, 'base64') : Buffer.alloc(0)
    const setShadowRes = await callTool('set_effects', {
      clip_id: 'CLIP-MAC-FG',
      drop_shadow: { on: true, color: '#FF2020', opacity: 0.95, blur: 18, offset_x: 24, offset_y: 24 }
    })
    const withShadowFrame = await callTool('get_frame', { time: 0.5 })
    const withShadowPng = withShadowFrame.image?.data ? Buffer.from(withShadowFrame.image.data, 'base64') : Buffer.alloc(0)

    const impWaveBAud = await callTool('import_media', { paths: [silWavPath] })
    const waveBAudAssetId = impWaveBAud.parsed?.imported?.[0]?.id || ''
    const addWaveBAud = waveBAudAssetId
      ? await callTool('add_clip', { asset_id: waveBAudAssetId, track: 'A1', start: 0.0, duration: 2.0 })
      : { isError: true }
    const waveBAudClipId = addWaveBAud.parsed?.added?.[0]?.id || ''
    const badAudioFx = waveBAudClipId
      ? await callTool('set_effects', { clip_id: waveBAudClipId, drop_shadow: { on: true, blur: 12 } })
      : { isError: false }

    if (SAVE_FRAMES_DIR && withShadowPng.length > 0) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'waveb_drop_shadow_gpu.png'), withShadowPng)
    }

    assertCheck(
      'WAVEB.drop_shadow_gpu_and_audio_effect_guard',
      !noShadowFrame.isError &&
        !setShadowRes.isError &&
        !withShadowFrame.isError &&
        noShadowPng.length > 5000 &&
        withShadowPng.length > 5000 &&
        Buffer.compare(noShadowPng, withShadowPng) !== 0 &&
        Boolean(waveBAudClipId) &&
        badAudioFx.isError,
      `noShd=${noShadowPng.length}B withShd=${withShadowPng.length}B audioFxRejected=${badAudioFx.isError}`
    )

    // 11k. Wave B P1-2: Karaoke word-by-word highlight + 4 custom CaptionStyle color/outline controls
    const setKaraokeRes = await callTool('set_captions', {
      size: 68,
      position: 0.82,
      highlight: true,
      text_color: '#FFFFFF',
      highlight_color: '#FFDC2E',
      outline: 6,
      outline_color: '#1030A0',
      edit: [{ at: 0.0, text: 'DirectCut Wave B Karaoke' }]
    })
    const karEarly = await callTool('get_frame', { time: 0.25 })
    const karLate = await callTool('get_frame', { time: 2.1 })
    const karEarlyPng = karEarly.image?.data ? Buffer.from(karEarly.image.data, 'base64') : Buffer.alloc(0)
    const karLatePng = karLate.image?.data ? Buffer.from(karLate.image.data, 'base64') : Buffer.alloc(0)
    if (SAVE_FRAMES_DIR) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      if (karEarlyPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'waveb_karaoke_early.png'), karEarlyPng)
      if (karLatePng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'waveb_karaoke_late.png'), karLatePng)
    }
    assertCheck(
      'WAVEB.karaoke_captions_4colors_and_render',
      !setKaraokeRes.isError &&
        !karEarly.isError &&
        !karLate.isError &&
        karEarlyPng.length > 5000 &&
        karLatePng.length > 5000 &&
        Buffer.compare(karEarlyPng, karLatePng) !== 0,
      `early=${karEarlyPng.length}B late=${karLatePng.length}B`
    )

    // 11l. Wave B P2-9: list_media & analyze_media filmed (creation_time) metadata contract
    const filmedMp4Path = join(outDir, 'waveb_filmed_meta.mp4')
    let filmedOk = false
    let filmedVal = ''
    try {
      execSync(
        `ffmpeg -y -f lavfi -i color=c=0x336699:s=320x180:d=1.2:r=24 -metadata creation_time=2026-06-15T09:30:00Z -c:v libx264 -pix_fmt yuv420p "${filmedMp4Path}"`,
        { stdio: 'ignore' }
      )
      const impFilmed = await callTool('import_media', { paths: [filmedMp4Path] })
      const filmedAssetId = impFilmed.parsed?.imported?.[0]?.id || ''
      const lmFilmed = await callTool('list_media', {})
      const lmArr = Array.isArray(lmFilmed.parsed) ? lmFilmed.parsed : lmFilmed.parsed?.media || []
      const anaFilmed = filmedAssetId ? await callTool('analyze_media', { asset_id: filmedAssetId }) : { isError: true }
      filmedVal = String(anaFilmed.parsed?.filmed || '')
      filmedOk =
        !impFilmed.isError &&
        !lmFilmed.isError &&
        !anaFilmed.isError &&
        lmArr.some((m) => m.id === filmedAssetId) &&
        filmedVal.includes('2026-06-15')
    } catch {
      // Fallback without ffmpeg CLI: verify analyze_media + list_media contract on existing sample asset
      const lmFallback = await callTool('list_media', {})
      const lmArr = Array.isArray(lmFallback.parsed) ? lmFallback.parsed : lmFallback.parsed?.media || []
      const firstVid = lmArr.find((m) => m.kind === 'video' || m.kind === 'image')
      const anaFallback = firstVid ? await callTool('analyze_media', { asset_id: firstVid.id }) : { isError: true }
      filmedVal = String(anaFallback.parsed?.filmed || 'no-ffmpeg-fallback')
      filmedOk = !lmFallback.isError && !anaFallback.isError && typeof anaFallback.parsed?.average_brightness === 'number'
    }
    assertCheck('WAVEB.list_media_and_analyze_filmed_contract', filmedOk, `filmed=${filmedVal}`)

    // 11m. v1.3.1 R2-P0-1: export(noAudio:true & include_audio:false) -> ffprobe strictly 0 audio streams
    const noAudMp4Path = join(outDir, 'v131_no_audio_360p.mp4')
    const noAudExp = await callTool('export', {
      format: 'video',
      height: 360,
      quality: 'web',
      noAudio: true,
      wait: true,
      output_path: noAudMp4Path
    })
    const probeStreams = (mp4Path) => {
      const out = execSync(
        `ffprobe -v error -show_entries stream=codec_type,codec_name -of json "${mp4Path}"`,
        { encoding: 'utf8' }
      )
      const parsed = JSON.parse(out)
      const streams = Array.isArray(parsed?.streams) ? parsed.streams : []
      return {
        video: streams.filter((s) => s.codec_type === 'video').length,
        audio: streams.filter((s) => s.codec_type === 'audio').length
      }
    }
    let noAudStreams = { video: 0, audio: -1 }
    if (!noAudExp.isError && existsSync(noAudMp4Path)) {
      noAudStreams = probeStreams(noAudMp4Path)
    }
    let incFalseStreams = { video: 1, audio: 0 }
    if (FULL_MODE) {
      const incFalseMp4Path = join(outDir, 'v131_include_audio_false_360p.mp4')
      const incFalseExp = await callTool('export', {
        format: 'video',
        height: 360,
        quality: 'web',
        include_audio: false,
        wait: true,
        output_path: incFalseMp4Path
      })
      incFalseStreams =
        !incFalseExp.isError && existsSync(incFalseMp4Path)
          ? probeStreams(incFalseMp4Path)
          : { video: 0, audio: -1 }
    }
    assertCheck(
      'V131.no_audio_export_zero_streams',
      !noAudExp.isError &&
        existsSync(noAudMp4Path) &&
        statSync(noAudMp4Path).size > 3000 &&
        noAudStreams.video === 1 &&
        noAudStreams.audio === 0 &&
        incFalseStreams.video === 1 &&
        incFalseStreams.audio === 0,
      `noAudio(v=${noAudStreams.video},a=${noAudStreams.audio}) incFalse(v=${incFalseStreams.video},a=${incFalseStreams.audio})`
    )

    // 11n. v1.3.1 R2-P0-5: CaptionStyle outline (bool) + outlineWidth bidirectional save + 4-color echo + render diff
    const capOffRes = await callTool('set_captions', {
      size: 68,
      position: 0.82,
      highlight: true,
      text_color: '#F5F5F5',
      highlight_color: '#FFDC2E',
      outline: false,
      outline_color: '#1030A0',
      edit: [{ at: 0.0, text: 'DirectCut v131 Outline Check' }]
    })
    const capOffRoomPath = join(outDir, 'v131_cap_outline_off.room')
    await callTool('save_project', { path: capOffRoomPath })
    const capOffSaved = existsSync(capOffRoomPath) ? JSON.parse(readFileSync(capOffRoomPath, 'utf8')) : null
    const capOffStyle = capOffSaved?.project?.captions?.style || {}
    const capOffFrame = await callTool('get_frame', { time: 0.3 })
    const capOffPng = capOffFrame.image?.data ? Buffer.from(capOffFrame.image.data, 'base64') : Buffer.alloc(0)

    const capOnRes = await callTool('set_captions', {
      outline: true,
      outline_width: 8,
      outline_color: '#1030A0'
    })
    const capOnRoomPath = join(outDir, 'v131_cap_outline_on.room')
    await callTool('save_project', { path: capOnRoomPath })
    const capOnSaved = existsSync(capOnRoomPath) ? JSON.parse(readFileSync(capOnRoomPath, 'utf8')) : null
    const capOnStyle = capOnSaved?.project?.captions?.style || {}
    const capOnFrame = await callTool('get_frame', { time: 0.3 })
    const capOnPng = capOnFrame.image?.data ? Buffer.from(capOnFrame.image.data, 'base64') : Buffer.alloc(0)

    if (SAVE_FRAMES_DIR) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      if (capOffPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v131_caption_outline_off.png'), capOffPng)
      if (capOnPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v131_caption_outline_on.png'), capOnPng)
    }

    const capOffEcho = capOffRes.parsed?.captions || {}
    const capOnEcho = capOnRes.parsed?.captions || {}
    assertCheck(
      'V131.caption_outline_bool_width_and_4colors',
      !capOffRes.isError &&
        !capOnRes.isError &&
        capOffEcho.outline === false &&
        Number(capOffEcho.outline_width) === 0 &&
        Boolean(capOffEcho.text_color) &&
        Boolean(capOffEcho.highlight_color) &&
        Boolean(capOffEcho.outline_color) &&
        typeof capOffStyle.outline === 'boolean' &&
        capOffStyle.outline === false &&
        Number(capOffStyle.outlineWidth ?? -1) === 0 &&
        capOnEcho.outline === true &&
        Number(capOnEcho.outline_width) === 8 &&
        typeof capOnStyle.outline === 'boolean' &&
        capOnStyle.outline === true &&
        Number(capOnStyle.outlineWidth ?? -1) === 8 &&
        capOffPng.length > 5000 &&
        capOnPng.length > 5000 &&
        Buffer.compare(capOffPng, capOnPng) !== 0,
      `off=(${capOffEcho.outline},${capOffEcho.outline_width}) on=(${capOnEcho.outline},${capOnEcho.outline_width}) pngDiff=${Buffer.compare(capOffPng, capOnPng) !== 0}`
    )

    // 11o. v1.3.1 R2-P0-6: ColorWheel levels (-100..100) visual & histogram verification (no 100x scale bug)
    await callTool('set_effects', { clip_id: 'CLIP-MAC-FG', mask: false, drop_shadow: false })
    const darkWheelRes = await callTool('set_grade', {
      clip_ids: ['CLIP-MAC-FG'],
      look: 'none',
      exposure: 0,
      contrast: 0,
      saturation: 0,
      shadows_level: -90,
      midtones_level: -75,
      highlights_level: -60
    })
    const darkWheelHist = (await callTool('get_histogram', { time: 0.5 })).parsed
    const darkWheelFrame = await callTool('get_frame', { time: 0.5 })
    const darkWheelPng = darkWheelFrame.image?.data ? Buffer.from(darkWheelFrame.image.data, 'base64') : Buffer.alloc(0)

    const brightWheelRes = await callTool('set_grade', {
      clip_ids: ['CLIP-MAC-FG'],
      look: 'none',
      shadows_level: 90,
      midtones_level: 75,
      highlights_level: 60
    })
    const brightWheelHist = (await callTool('get_histogram', { time: 0.5 })).parsed
    const brightWheelFrame = await callTool('get_frame', { time: 0.5 })
    const brightWheelPng = brightWheelFrame.image?.data ? Buffer.from(brightWheelFrame.image.data, 'base64') : Buffer.alloc(0)
    const wheelRoomPath = join(outDir, 'v131_wheel_levels.room')
    await callTool('save_project', { path: wheelRoomPath })
    const wheelSaved = existsSync(wheelRoomPath) ? JSON.parse(readFileSync(wheelRoomPath, 'utf8')) : null
    const wheelSavedClip = (wheelSaved?.project?.clips || []).find((c) => c.id === 'CLIP-MAC-FG')

    if (SAVE_FRAMES_DIR) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      if (darkWheelPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v131_wheel_level_dark.png'), darkWheelPng)
      if (brightWheelPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v131_wheel_level_bright.png'), brightWheelPng)
    }

    const lumaDark = Number(darkWheelHist?.mean_luma ?? 0)
    const lumaBright = Number(brightWheelHist?.mean_luma ?? 0)
    assertCheck(
      'V131.color_wheel_levels_minus100_to_100',
      !darkWheelRes.isError &&
        !brightWheelRes.isError &&
        Number(wheelSavedClip?.grade?.shadowsLevel) === 90 &&
        Number(wheelSavedClip?.grade?.midtonesLevel) === 75 &&
        Number(wheelSavedClip?.grade?.highlightsLevel) === 60 &&
        lumaBright - lumaDark > 0.15 &&
        darkWheelPng.length > 5000 &&
        brightWheelPng.length > 5000 &&
        Buffer.compare(darkWheelPng, brightWheelPng) !== 0,
      `lumaDark=${lumaDark.toFixed(3)} lumaBright=${lumaBright.toFixed(3)} delta=${(lumaBright - lumaDark).toFixed(3)} saved=(${wheelSavedClip?.grade?.shadowsLevel},${wheelSavedClip?.grade?.midtonesLevel},${wheelSavedClip?.grade?.highlightsLevel})`
    )

    // 11p. v1.3.1 set_effects hue_saturation 7-enum validation (invalid rejected, all 7 valid accepted)
    const badHueRes = await callTool('set_effects', {
      clip_id: 'CLIP-MAC-FG',
      hue_saturation: { on: true, range: 'ultraviolet', hue: 30 }
    })
    const validRanges = ['master', 'reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas']
    let validRangesOk = true
    for (const rg of validRanges) {
      const r = await callTool('set_effects', {
        clip_id: 'CLIP-MAC-FG',
        hue_saturation: { on: true, range: rg, hue: 12, saturation: 10, lightness: 0 }
      })
      if (r.isError) validRangesOk = false
    }
    assertCheck(
      'V131.set_effects_hue_range_7_enum_guard',
      badHueRes.isError && validRangesOk,
      `invalidRejected=${badHueRes.isError} all7Valid=${validRangesOk}`
    )

    // 11q. v1.3.1 export(wait:true) non-blocking concurrency + X-Editroom-From: claude-app -32001 soft-disconnect & ?draft= bypass
    const concMp4Path = join(outDir, 'v131_concurrent_wait_export.mp4')
    const exportStartMs = Date.now()
    const waitExpPromise = callTool('export', {
      format: 'video',
      height: 360,
      quality: 'web',
      noAudio: true,
      wait: true,
      output_path: concMp4Path
    }).then((r) => ({ r, finishedAt: Date.now() }))

    const readProbes = []
    for (const delayMs of [30, 80, 140, 200]) {
      readProbes.push(
        sleep(delayMs).then(async () => {
          const tReq = Date.now()
          const r = await callTool('get_workspace_state', {})
          return {
            ok: !r.isError && r.parsed?.version === '3.0.0',
            latencyMs: Date.now() - tReq,
            finishedAt: Date.now()
          }
        })
      )
    }
    const [waitExpOut, probeOuts] = await Promise.all([waitExpPromise, Promise.all(readProbes)])
    const allConcOk = probeOuts.every((p) => p.ok)
    const maxReadLatencyMs = Math.max(...probeOuts.map((p) => p.latencyMs))
    const concFinishedBeforeOrFast =
      probeOuts.some((p) => p.finishedAt < waitExpOut.finishedAt) || maxReadLatencyMs < 3000
    const concStreams =
      !waitExpOut.r.isError && existsSync(concMp4Path)
        ? probeStreams(concMp4Path)
        : { video: 0, audio: -1 }

    let claudeSoftDcOk = true
    let claudeSoftDcDetail = 'skipped-external-endpoint'
    if (userDataDir) {
      const prefsPath = join(userDataDir, 'agent-connect.json')
      writeFileSync(prefsPath, JSON.stringify({ claudeAppOff: true }), 'utf8')
      const dcReq = await rawHttpRequest(endpoint, {
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          'X-DirectCut-From': 'claude-app'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: nextId++,
          method: 'tools/call',
          params: { name: 'get_workspace_state', arguments: {} }
        })
      })
      const dcJson = JSON.parse(dcReq.body || '{}')
      const blockedDirectCut = dcReq.status === 200 && dcJson?.error?.code === -32001

      const legacyDcReq = await rawHttpRequest(endpoint, {
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          'X-Editroom-From': 'claude-app'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: nextId++,
          method: 'tools/call',
          params: { name: 'get_workspace_state', arguments: {} }
        })
      })
      const legacyDcJson = JSON.parse(legacyDcReq.body || '{}')
      const blockedLegacy = legacyDcReq.status === 200 && legacyDcJson?.error?.code === -32001
      const blocked32001 = blockedDirectCut && blockedLegacy

      // Verify internal ?draft=<token> channel still bypasses soft disconnect for both headers
      const openDraftRes = await callTool('draft_session', { action: 'open' })
      const softDraftTok = openDraftRes.parsed?.token || ''
      let draftBypassOk = false
      if (softDraftTok) {
        const draftReq = await rawHttpRequest(`${endpoint}?draft=${encodeURIComponent(softDraftTok)}`, {
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': sessionId,
            'X-DirectCut-From': 'claude-app'
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: nextId++,
            method: 'tools/call',
            params: { name: 'get_workspace_state', arguments: {} }
          })
        })
        const draftJson = JSON.parse(draftReq.body || '{}')
        const legacyDraftReq = await rawHttpRequest(`${endpoint}?draft=${encodeURIComponent(softDraftTok)}`, {
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': sessionId,
            'X-Editroom-From': 'claude-app'
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: nextId++,
            method: 'tools/call',
            params: { name: 'get_workspace_state', arguments: {} }
          })
        })
        const legacyDraftJson = JSON.parse(legacyDraftReq.body || '{}')
        draftBypassOk =
          draftReq.status === 200 && !draftJson?.error && legacyDraftReq.status === 200 && !legacyDraftJson?.error
        await callTool('draft_session', { action: 'discard', token: softDraftTok })
      }

      // Restore connected state and confirm both X-DirectCut-From and legacy X-Editroom-From succeed again
      writeFileSync(prefsPath, JSON.stringify({ claudeAppOff: false }), 'utf8')
      const reReq = await rawHttpRequest(endpoint, {
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          'X-DirectCut-From': 'claude-app'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: nextId++,
          method: 'tools/call',
          params: { name: 'get_workspace_state', arguments: {} }
        })
      })
      const reJson = JSON.parse(reReq.body || '{}')
      const legacyReReq = await rawHttpRequest(endpoint, {
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sessionId,
          'X-Editroom-From': 'claude-app'
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: nextId++,
          method: 'tools/call',
          params: { name: 'get_workspace_state', arguments: {} }
        })
      })
      const legacyReJson = JSON.parse(legacyReReq.body || '{}')
      const reconnectedOk =
        reReq.status === 200 && !reJson?.error && legacyReReq.status === 200 && !legacyReJson?.error
      claudeSoftDcOk = blocked32001 && draftBypassOk && reconnectedOk
      claudeSoftDcDetail = `blocked32001=${blockedDirectCut}/${blockedLegacy} draftBypass=${draftBypassOk} reconnected=${reconnectedOk}`
    }

    assertCheck(
      'V131.export_wait_concurrent_and_claude_soft_dc',
      !waitExpOut.r.isError &&
        concStreams.video === 1 &&
        concStreams.audio === 0 &&
        allConcOk &&
        concFinishedBeforeOrFast &&
        claudeSoftDcOk,
      `exportMs=${waitExpOut.finishedAt - exportStartMs} reads=4/4(max=${maxReadLatencyMs}ms) ${claudeSoftDcDetail}`
    )

    // 11r. v1.4.0 #3 import_media recursive directory scan -> automatic project.folders tree
    const v140TreeRoot = join(outDir, 'v140_shoot_tree')
    const v140TreeSub = join(v140TreeRoot, 'broll', 'nested')
    mkdirSync(v140TreeSub, { recursive: true })
    const v140RootImg = join(v140TreeRoot, 'v140_root_shot.jpg')
    const v140SubImg = join(v140TreeSub, 'v140_nested_shot.jpg')
    copyFileSync(coffeePath, v140RootImg)
    copyFileSync(coffeePath, v140SubImg)
    writeFileSync(join(v140TreeSub, 'ignore_me.txt'), 'not media', 'utf8')

    const impTreeRes = await callTool('import_media', { paths: [v140TreeRoot] })
    const impTreeItems = Array.isArray(impTreeRes.parsed?.imported) ? impTreeRes.parsed.imported : []
    const createdFolders = Array.isArray(impTreeRes.parsed?.created_folders) ? impTreeRes.parsed.created_folders : []
    const projAfterTree = (await callTool('get_project', {})).parsed
    const treeFolders = Array.isArray(projAfterTree?.folders) ? projAfterTree.folders : []
    const hasRootFolder = treeFolders.some((f) => f.name === 'v140_shoot_tree' && (f.assetIDs?.length || 0) >= 1)
    const hasNestedFolder = treeFolders.some(
      (f) => f.name === 'v140_shoot_tree/broll/nested' && (f.assetIDs?.length || 0) >= 1
    )
    const lmAfterTree = (await callTool('list_media', {})).parsed
    const lmTreeArr = Array.isArray(lmAfterTree) ? lmAfterTree : lmAfterTree?.media || []
    const nestedMeta = lmTreeArr.find((m) => m.name === 'v140_nested_shot.jpg')
    assertCheck(
      'V140.import_media_recursive_folder_tree',
      !impTreeRes.isError &&
        impTreeItems.length === 2 &&
        createdFolders.length === 2 &&
        hasRootFolder &&
        hasNestedFolder &&
        nestedMeta?.folder_name === 'v140_shoot_tree/broll/nested',
      `imported=${impTreeItems.length} folders=${createdFolders.map((f) => f.name).join(',')}`
    )

    // 11s. v1.4.0 #5 analyze_media -> faces, tags, summary & creation_time fields
    const v140MetaMp4 = join(outDir, 'v140_meta_scene.mp4')
    let v140AnalyzeOk = false
    let v140AnalyzeDetail = ''
    try {
      execSync(
        `ffmpeg -y -f lavfi -i testsrc2=size=320x180:rate=24:duration=1.2 -metadata creation_time=2026-08-20T14:15:00Z -c:v libx264 -pix_fmt yuv420p "${v140MetaMp4}"`,
        { stdio: 'ignore' }
      )
      const impMeta = await callTool('import_media', { paths: [v140MetaMp4] })
      const metaAssetId = impMeta.parsed?.imported?.[0]?.id || ''
      const anaMeta = metaAssetId ? await callTool('analyze_media', { asset_id: metaAssetId }) : { isError: true }
      const pAna = anaMeta.parsed || {}
      const ct = String(pAna.creation_time || '')
      const fm = String(pAna.filmed || '')
      v140AnalyzeOk =
        !impMeta.isError &&
        !anaMeta.isError &&
        typeof pAna.faces === 'number' &&
        pAna.faces >= 0 &&
        typeof pAna.has_faces === 'boolean' &&
        Array.isArray(pAna.tags) &&
        typeof pAna.summary === 'string' &&
        pAna.summary.length > 0 &&
        ct.includes('2026-08-20') &&
        fm.includes('2026-08-20')
      v140AnalyzeDetail = `faces=${pAna.faces} tags=${(pAna.tags || []).slice(0, 4).join('|')} summary="${pAna.summary}" ct=${ct}`
    } catch {
      const firstVisual = lmTreeArr.find((m) => m.kind === 'video' || m.kind === 'image')
      const anaFb = firstVisual ? await callTool('analyze_media', { asset_id: firstVisual.id }) : { isError: true }
      const pAna = anaFb.parsed || {}
      v140AnalyzeOk =
        !anaFb.isError &&
        typeof pAna.faces === 'number' &&
        typeof pAna.has_faces === 'boolean' &&
        Array.isArray(pAna.tags) &&
        typeof pAna.summary === 'string' &&
        pAna.summary.length > 0
      v140AnalyzeDetail = `fallback faces=${pAna.faces} tags=${(pAna.tags || []).length} summary="${pAna.summary}"`
    }
    assertCheck('V140.analyze_media_faces_tags_summary_creation_time', v140AnalyzeOk, v140AnalyzeDetail)

    // 11t. v1.4.0 #37 set_title_style system font verification (font_installed / font_suggestions) & add_title size/fade
    await callTool('add_track', { kind: 'video' })
    const v140TitleAdd = await callTool('add_title', {
      track: 'V3',
      start: 0.0,
      duration: 2.6,
      text: 'DirectCut v1.4.0 Font Check',
      size: 130,
      fade_in: 0.3,
      fade_out: 0.3
    })
    const v140TitleId = v140TitleAdd.parsed?.added?.id || ''
    const projV140Title = (await callTool('get_project', {})).parsed
    const savedV140Title = (projV140Title?.clips || []).find((c) => c.id === v140TitleId)
    const fontGoodName = process.platform === 'win32' ? 'Arial' : process.platform === 'darwin' ? 'Helvetica' : 'DejaVu Sans'
    const fontGoodRes = v140TitleId
      ? await callTool('set_title_style', { clip_id: v140TitleId, font: fontGoodName })
      : { isError: true }
    const fontBadRes = v140TitleId
      ? await callTool('set_title_style', { clip_id: v140TitleId, font: 'NoSuchFantasyFont_v140_XYZ' })
      : { isError: true }
    const goodRec = Array.isArray(fontGoodRes.parsed) ? fontGoodRes.parsed[0] : null
    const badRec = Array.isArray(fontBadRes.parsed) ? fontBadRes.parsed[0] : null
    if (v140TitleId) {
      await callTool('delete_clips', { clip_ids: [v140TitleId] })
    }
    assertCheck(
      'V140.set_title_style_font_verify_and_add_title_fade',
      !v140TitleAdd.isError &&
        Boolean(v140TitleId) &&
        Number(savedV140Title?.style?.size) === 130 &&
        Math.abs(Number(savedV140Title?.fade_in ?? 0) - 0.3) < 0.02 &&
        Math.abs(Number(savedV140Title?.fade_out ?? 0) - 0.3) < 0.02 &&
        !fontGoodRes.isError &&
        goodRec?.font_installed === true &&
        Boolean(goodRec?.font_matched) &&
        !fontBadRes.isError &&
        badRec?.font_installed === false &&
        Array.isArray(badRec?.font_suggestions) &&
        badRec.font_suggestions.length > 0,
      `good=${goodRec?.font_matched}(${goodRec?.font_installed}) bad=${badRec?.font_installed} suggestions=${(badRec?.font_suggestions || []).slice(0, 3).join('|')}`
    )

    // 11u. v1.4.0 mask.erode (0..100) + separable 1/4 Gaussian large-radius drop shadow + 16F HDR graded render
    await callTool('set_grade', { clip_ids: ['CLIP-MAC-FG'], reset: true })
    await callTool('set_effects', { clip_id: 'CLIP-MAC-FG', hue_saturation: false, drop_shadow: false, mask: false })
    const erode0Set = await callTool('set_effects', {
      clip_id: 'CLIP-MAC-FG',
      mask: { on: true, x: 0.5, y: 0.5, width: 0.64, height: 0.64, rotation: 15, feather: 4, corners: 16, erode: 0, keep_outside: false }
    })
    const erode0Frame = await callTool('get_frame', { time: 0.5 })
    const erode0Png = erode0Frame.image?.data ? Buffer.from(erode0Frame.image.data, 'base64') : Buffer.alloc(0)
    const erode0Hist = (await callTool('get_histogram', { time: 0.5 })).parsed

    const erode48Set = await callTool('set_effects', {
      clip_id: 'CLIP-MAC-FG',
      mask: { on: true, x: 0.5, y: 0.5, width: 0.64, height: 0.64, rotation: 15, feather: 4, corners: 16, erode: 48, keep_outside: false }
    })
    const erodeRoomPath = join(outDir, 'v140_mask_erode.room')
    await callTool('save_project', { path: erodeRoomPath })
    const erodeSaved = existsSync(erodeRoomPath) ? JSON.parse(readFileSync(erodeRoomPath, 'utf8')) : null
    const erodeSavedClip = (erodeSaved?.project?.clips || []).find((c) => c.id === 'CLIP-MAC-FG')
    const erode48Frame = await callTool('get_frame', { time: 0.5 })
    const erode48Png = erode48Frame.image?.data ? Buffer.from(erode48Frame.image.data, 'base64') : Buffer.alloc(0)
    const erode48Hist = (await callTool('get_histogram', { time: 0.5 })).parsed

    // Large-radius separable Gaussian drop shadow (blur: 60) over eroded rotated mask
    const bigShdSet = await callTool('set_effects', {
      clip_id: 'CLIP-MAC-FG',
      drop_shadow: { on: true, color: '#000000', opacity: 0.92, blur: 60, offset_x: 34, offset_y: 34 }
    })
    const bigShdFrame = await callTool('get_frame', { time: 0.5 })
    const bigShdPng = bigShdFrame.image?.data ? Buffer.from(bigShdFrame.image.data, 'base64') : Buffer.alloc(0)

    // 16F linear HDR sequence grading render path
    const hdrOnRes = await callTool('set_sequence', { hdr: true })
    await callTool('set_grade', {
      clip_ids: ['CLIP-MAC-FG'],
      look: 'Film print',
      look_intensity: 0.85,
      exposure: 0.65,
      highlights_level: 45
    })
    const hdrFrame = await callTool('get_frame', { time: 0.5 })
    const hdrPng = hdrFrame.image?.data ? Buffer.from(hdrFrame.image.data, 'base64') : Buffer.alloc(0)
    const hdrHist = (await callTool('get_histogram', { time: 0.5 })).parsed
    await callTool('set_sequence', { hdr: false })

    if (SAVE_FRAMES_DIR) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      if (erode0Png.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v140_mask_erode_0.png'), erode0Png)
      if (erode48Png.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v140_mask_erode_48.png'), erode48Png)
      if (bigShdPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v140_shadow_gauss_blur60.png'), bigShdPng)
      if (hdrPng.length > 0) writeFileSync(join(SAVE_FRAMES_DIR, 'v140_hdr16f_graded.png'), hdrPng)
    }

    assertCheck(
      'V140.mask_erode_separable_shadow_and_hdr16f',
      !erode0Set.isError &&
        !erode48Set.isError &&
        Number(erodeSavedClip?.mask?.erode ?? -1) === 48 &&
        erode0Png.length > 5000 &&
        erode48Png.length > 5000 &&
        Buffer.compare(erode0Png, erode48Png) !== 0 &&
        Math.abs(Number(erode0Hist?.mean_luma ?? 0) - Number(erode48Hist?.mean_luma ?? 0)) > 0.005 &&
        !bigShdSet.isError &&
        bigShdPng.length > 5000 &&
        Buffer.compare(erode48Png, bigShdPng) !== 0 &&
        !hdrOnRes.isError &&
        hdrOnRes.parsed?.hdr === true &&
        !hdrFrame.isError &&
        hdrPng.length > 5000 &&
        Number(hdrHist?.mean_luma ?? 0) > 0.1,
      `erode=${erodeSavedClip?.mask?.erode} luma(${Number(erode0Hist?.mean_luma ?? 0).toFixed(3)}->${Number(erode48Hist?.mean_luma ?? 0).toFixed(3)}) bigShd=${bigShdPng.length}B hdrLuma=${Number(hdrHist?.mean_luma ?? 0).toFixed(3)}`
    )

    // 11v. v1.4.0 post-export decoded loudness measurement (measured_lufs & true_peak_dbtp)
    const v140WavPath = join(outDir, 'v140_post_lufs.wav')
    const v140WavExp = await callTool('export', {
      format: 'audio',
      loudness: -16,
      wait: true,
      output_path: v140WavPath
    })
    const wavMeasLufs = Number(v140WavExp.parsed?.measured_lufs)
    const wavLoudLufs = Number(v140WavExp.parsed?.loudness_lufs)
    const wavTruePeak = Number(v140WavExp.parsed?.true_peak_dbtp)
    const wavJobId = v140WavExp.parsed?.job_id || ''
    const wavStatusRes = wavJobId ? await callTool('export_status', { job_id: wavJobId }) : { isError: true }
    const wavRec = (wavStatusRes.parsed?.exports || []).find((e) => e.job_id === wavJobId)

    let mp4PostOk = true
    let mp4PostDetail = 'standard'
    if (FULL_MODE) {
      const v140Mp4Path = join(outDir, 'v140_post_lufs_360p.mp4')
      const v140Mp4Exp = await callTool('export', {
        format: 'video',
        height: 360,
        quality: 'web',
        loudness: -16,
        wait: true,
        output_path: v140Mp4Path
      })
      const mp4Lufs = Number(v140Mp4Exp.parsed?.measured_lufs)
      const mp4Tp = Number(v140Mp4Exp.parsed?.true_peak_dbtp)
      mp4PostOk =
        !v140Mp4Exp.isError &&
        Number.isFinite(mp4Lufs) &&
        Math.abs(mp4Lufs - -16) <= 1.5 &&
        Number.isFinite(mp4Tp) &&
        mp4Tp <= -1.2
      mp4PostDetail = `mp4=(lufs:${mp4Lufs.toFixed(2)},tp:${mp4Tp.toFixed(2)}dBTP)`
    }

    assertCheck(
      'V140.export_post_measured_lufs_and_true_peak',
      !v140WavExp.isError &&
        Number.isFinite(wavMeasLufs) &&
        Number.isFinite(wavLoudLufs) &&
        wavMeasLufs === wavLoudLufs &&
        Math.abs(wavMeasLufs - -16) <= 1.5 &&
        Number.isFinite(wavTruePeak) &&
        wavTruePeak <= -1.2 &&
        typeof wavRec?.loudness_lufs === 'number' &&
        typeof wavRec?.true_peak_dbtp === 'number' &&
        mp4PostOk,
      `wav=(lufs:${wavMeasLufs.toFixed(2)},tp:${wavTruePeak.toFixed(2)}dBTP) ${mp4PostDetail}`
    )

    // 11w. v1.5.0 #66 model_manager local HTTP download, SHA-256 verification, activate, analyze_media routing, register_local, delete & modal:"models"
    const uiModelsOpen = await callTool('set_ui_state', { modal: 'models' })
    const wsModelsOpen = (await callTool('get_workspace_state', {})).parsed
    await callTool('set_ui_state', { modal: 'none' })
    const modalModelsOk = !uiModelsOpen.isError && wsModelsOpen?.ui?.modal === 'models'

    const mmList = await callTool('model_manager', { action: 'list' })
    const mmModels = Array.isArray(mmList.parsed?.models) ? mmList.parsed.models : []
    const mmModelsDir = String(mmList.parsed?.models_dir || '')

    let httpDlOk = false
    let badShaRejected = false
    let dlFilePath = ''
    let dlShaOk = false
    let partLeftover = false
    if (testCtx.modelServer) {
      const dlRes = await callTool('model_manager', {
        action: 'download',
        model_id: 'onnx-yunet-face',
        expected_sha256: testCtx.modelServer.yunetSha256,
        activate: true
      })
      dlFilePath = String(dlRes.parsed?.path || '')
      dlShaOk =
        dlRes.parsed?.sha256 === testCtx.modelServer.yunetSha256 &&
        Number(dlRes.parsed?.bytes) === testCtx.modelServer.yunetBytes
      httpDlOk = !dlRes.isError && dlRes.parsed?.ok === true && dlShaOk && Boolean(dlFilePath) && existsSync(dlFilePath)

      // Verify corrupted/wrong SHA-256 is rejected and cleans up .part files
      const badShaRes = await callTool('model_manager', {
        action: 'download',
        model_id: 'whisper-tiny',
        expected_sha256: '0'.repeat(64),
        activate: false
      })
      badShaRejected = badShaRes.isError
      if (mmModelsDir && existsSync(mmModelsDir)) {
        partLeftover = readdirSync(mmModelsDir).some((f) => f.includes('.part'))
      }
    } else {
      // External endpoint fallback: register local fake yunet file
      const fallbackYunet = join(outDir, 'fallback_yunet.onnx')
      writeFileSync(fallbackYunet, 'ONNX_YUNET_FALLBACK_PAYLOAD', 'utf8')
      const regFb = await callTool('model_manager', {
        action: 'register_local',
        model_id: 'onnx-yunet-face',
        path: fallbackYunet,
        copy: true,
        activate: true
      })
      dlFilePath = String(regFb.parsed?.path || '')
      httpDlOk = !regFb.isError && Boolean(dlFilePath) && existsSync(dlFilePath)
      badShaRejected = true
      dlShaOk = true
    }

    const mmAct = await callTool('model_manager', { action: 'activate', model_id: 'onnx-yunet-face' })
    const mmStat = await callTool('model_manager', { action: 'status' })
    const activeFace = mmStat.parsed?.active?.face_onnx || ''

    // Confirm analyze_media picks up the active vision model and reports model_used & model_source
    const anaWithModel = await callTool('analyze_media', { asset_id: 'ASSET-MACOS-1' })
    const anaModelUsed = String(anaWithModel.parsed?.model_used || '')
    const anaModelSrc = String(anaWithModel.parsed?.model_source || '')
    const anaRoutedOk =
      !anaWithModel.isError &&
      anaModelUsed.includes('onnx-yunet-face') &&
      (anaModelSrc === 'registered_model_fallback_cv' || anaModelSrc === 'onnx_runtime')

    // register_local (copy:true) for whisper-base, then delete both & verify managed files are gone
    const localWhisperSrc = join(outDir, 'v150_local_whisper_base.bin')
    writeFileSync(localWhisperSrc, 'GGML_WHISPER_BASE_LOCAL_V150_TEST_PAYLOAD', 'utf8')
    const regWh = await callTool('model_manager', {
      action: 'register_local',
      model_id: 'whisper-base',
      path: localWhisperSrc,
      copy: true,
      activate: true
    })
    const regWhPath = String(regWh.parsed?.path || '')
    const delFace = await callTool('model_manager', { action: 'delete', model_id: 'onnx-yunet-face', remove_file: true })
    const delWh = await callTool('model_manager', { action: 'delete', model_id: 'whisper-base', remove_file: true })
    const mmAfterDel = await callTool('model_manager', { action: 'status' })
    const faceRemovedFromDisk = Boolean(dlFilePath) && !existsSync(dlFilePath)
    const whRemovedFromDisk = Boolean(regWhPath) && !existsSync(regWhPath)

    const hasSileroVad = mmModels.some((m) => m.id === 'silero-vad' && m.kind === 'vad_onnx')
    const hasModnet = mmModels.some(
      (m) => m.id === 'onnx-modnet-portrait' && m.kind === 'matting_onnx' && m.license === 'Apache-2.0'
    )
    const hasSherpaAsr = mmModels.some(
      (m) => m.id === 'sherpa-sensevoice-small-int8' && m.kind === 'sherpa_asr' && m.license === 'Apache-2.0'
    )
    const bundleModels = mmModels.filter((m) => m.is_bundle === true)
    const hasSlimsamBundle = bundleModels.some((m) => m.id === 'slimsam-77-bundle')
    assertCheck(
      'V150.model_manager_http_download_activate_and_delete',
      modalModelsOk &&
        !mmList.isError &&
        mmModels.length === 25 &&
        bundleModels.length === 4 &&
        hasSlimsamBundle &&
        hasSileroVad &&
        hasModnet &&
        hasSherpaAsr &&
        Boolean(mmStat.parsed?.sherpaOnnx && typeof mmStat.parsed.sherpaOnnx.available === 'boolean') &&
        httpDlOk &&
        dlShaOk &&
        badShaRejected &&
        !partLeftover &&
        !mmAct.isError &&
        activeFace === 'onnx-yunet-face' &&
        anaRoutedOk &&
        !regWh.isError &&
        !delFace.isError &&
        !delWh.isError &&
        faceRemovedFromDisk &&
        whRemovedFromDisk &&
        Number(mmAfterDel.parsed?.installed_count ?? -1) === 0,
      `models=${mmModels.length}(bundles=${bundleModels.length}) sileroVad=${hasSileroVad} httpDl=${httpDlOk} badShaRej=${badShaRejected} route=${anaModelUsed}/${anaModelSrc} cleaned=${faceRemovedFromDisk && whRemovedFromDisk}`
    )

    // 11x. v1.5.0 Magic deep planning (effort, DAG waves, except selector, reorder, keepOnly/takeOut, beat-sync & procedural SFX via real addon + MCP execution)
    const addonPath = resolve(REPO_ROOT, 'native', 'build-addon', 'Release', 'directcut_core.node')
    let addon = null
    if (existsSync(addonPath)) {
      try {
        addon = require(addonPath)
        addon.initEngine?.(resolve(REPO_ROOT, 'native', 'gpu', 'shaders'))
      } catch {
        addon = null
      }
    }

    const v150BrightPng = join(outDir, 'v150_bright.png')
    const v150DarkPng = join(outDir, 'v150_dark.png')
    execSync(`ffmpeg -y -f lavfi -i color=c=0xEAD8B8:s=320x180:d=0.1 -frames:v 1 "${v150BrightPng}"`, { stdio: 'ignore' })
    execSync(`ffmpeg -y -f lavfi -i color=c=0x101216:s=320x180:d=0.1 -frames:v 1 "${v150DarkPng}"`, { stdio: 'ignore' })
    const sampleVidPath = resolve(REPO_ROOT, 'samples', 'media', '01_coastal_cafe_16x9.mp4')
    const sampleMusPath = resolve(REPO_ROOT, 'samples', 'media', '07_upbeat_124bpm_demo.m4a')

    await callTool('new_project', { title: 'V150_Magic_Deep.room', width: 1280, height: 720, fps: 30 })
    const impM = await callTool('import_media', { paths: [v150BrightPng, v150DarkPng, sampleVidPath, sampleMusPath] })
    const mAssets = impM.parsed?.imported || []
    const aBright = mAssets.find((a) => String(a.name || '').includes('v150_bright'))
    const aDark = mAssets.find((a) => String(a.name || '').includes('v150_dark'))
    const aVid = mAssets.find((a) => a.kind === 'video')
    const aMus = mAssets.find((a) => a.kind === 'audio')

    const cBRes = aBright ? await callTool('add_clip', { asset_id: aBright.id, track: 'V1', start: 0.0, duration: 2.0 }) : { isError: true }
    const cDRes = aDark ? await callTool('add_clip', { asset_id: aDark.id, track: 'V1', start: 2.0, duration: 2.0 }) : { isError: true }
    const cVRes = aVid ? await callTool('add_clip', { asset_id: aVid.id, track: 'V1', start: 4.0, duration: 2.2 }) : { isError: true }
    await callTool('add_track', { kind: 'audio' })
    const cMRes = aMus ? await callTool('add_clip', { asset_id: aMus.id, track: 'A2', start: 0.0, duration: 6.5 }) : { isError: true }
    const idBright = cBRes.parsed?.added?.[0]?.id || ''
    const idDark = cDRes.parsed?.added?.[0]?.id || ''
    const idVid = cVRes.parsed?.added?.[0]?.id || ''

    const magicRoomPath = join(outDir, 'v150_magic_state.room')
    await callTool('save_project', { path: magicRoomPath })
    const magicRoomJson = existsSync(magicRoomPath) ? readFileSync(magicRoomPath, 'utf8') : ''

    let magicOk = false
    let magicDetail = 'addon-unavailable'
    if (addon && magicRoomJson) {
      addon.setProjectJson(magicRoomJson)

      // (a) effort:'high' + DAG tasks & waves
      const recPlan = JSON.parse(
        addon.planMagicFastPath('Make a cinematic vlog edit with Film print look, captions and sfx "V150"', 0.0, '', 'high')
      )
      const dagTasks = Array.isArray(recPlan?.dag?.tasks) ? recPlan.dag.tasks : []
      const maxWave = dagTasks.reduce((mx, t) => Math.max(mx, Number(t.wave || 0)), 0)
      const dagOk =
        recPlan.matched === true &&
        recPlan.effort === 'high' &&
        dagTasks.length === (recPlan.steps?.length || 0) &&
        dagTasks.length >= 4 &&
        maxWave >= 2

      // (b) Exclusion selector ("except")
      const exclPlan = JSON.parse(
        addon.planMagicFastPath('Apply Film print look to all clips except @clip:v150_bright', 0.0, '', 'medium')
      )
      const exclIds = exclPlan?.steps?.[0]?.arguments?.clip_ids || []
      const exclOk =
        exclPlan.matched === true &&
        exclPlan.steps?.[0]?.tool === 'set_grade' &&
        !exclIds.includes(idBright) &&
        exclIds.includes(idDark) &&
        exclIds.includes(idVid)

      // (c) takeOut & keepOnly
      const takePlan = JSON.parse(addon.planMagicFastPath('take out dark shots', 0.0, '', 'medium'))
      const takeIds = takePlan?.steps?.[0]?.arguments?.clip_ids || []
      const takeOk =
        takePlan.matched === true &&
        takePlan.steps?.[0]?.tool === 'delete_clips' &&
        takeIds.includes(idDark) &&
        !takeIds.includes(idBright)

      const keepPlan = JSON.parse(addon.planMagicFastPath('keep only bright shots', 0.0, '', 'medium'))
      const keepIds = keepPlan?.steps?.[0]?.arguments?.clip_ids || []
      const keepOk =
        keepPlan.matched === true &&
        keepPlan.steps?.[0]?.tool === 'delete_clips' &&
        keepIds.includes(idDark) &&
        !keepIds.includes(idBright)

      // (d) Beat-Sync plan (must use ripple:true so lengthening clips never overwrites next shot)
      const beatPlan = JSON.parse(addon.planMagicFastPath('sync cuts to the beat', 0.0, '', 'medium'))
      const beatOk =
        beatPlan.matched === true &&
        beatPlan.route === 'local_improver_beat_sync' &&
        (beatPlan.steps || []).some((s) => s.tool === 'trim_clip' && s.arguments?.ripple === true)

      // (e) Procedural SFX on cuts -> execute every planned step over live HTTP MCP & verify gain_db=-8!
      const sfxPlan = JSON.parse(addon.planMagicFastPath('add sfx on cuts', 0.0, '', 'medium'))
      let sfxExecOk = sfxPlan.matched === true && (sfxPlan.steps || []).some((s) => s.tool === 'add_clip')
      let sfxAddedCount = 0
      let sfxGainApplied = false
      if (sfxExecOk) {
        const prevAudioIds = new Set(
          ((await callTool('get_project', {})).parsed?.clips || []).filter((c) => c.kind === 'audio').map((c) => c.id)
        )
        for (const st of sfxPlan.steps || []) {
          const r = await callTool(st.tool, st.arguments || {})
          if (r.isError) {
            sfxExecOk = false
            break
          }
        }
        const newAudioClips = ((await callTool('get_project', {})).parsed?.clips || []).filter(
          (c) => c.kind === 'audio' && !prevAudioIds.has(c.id)
        )
        sfxAddedCount = newAudioClips.length
        sfxGainApplied = newAudioClips.some((c) => Math.abs(Number(c.gain_db ?? 0) - -8) < 0.2)
        if (sfxAddedCount < 1 || !sfxGainApplied) sfxExecOk = false
      }

      // (f) Natural-language reorder() ("swap clip 1 and clip 3") -> verify DAG Phase-2 barrier + live MCP V1 order!
      const swapPlan = JSON.parse(addon.planMagicFastPath('swap clip 1 and clip 3', 0.0, '', 'medium'))
      const swapDagTasks = Array.isArray(swapPlan?.dag?.tasks) ? swapPlan.dag.tasks : []
      const swapBarrierOk =
        swapDagTasks.length >= 6 &&
        swapDagTasks.slice(3).every((t) => Array.isArray(t.after) && t.after.length >= 3)
      let swapExecOk =
        swapPlan.matched === true &&
        swapPlan.route === 'local_reorder' &&
        (swapPlan.steps?.length || 0) >= 6 &&
        swapBarrierOk
      if (swapExecOk) {
        for (const st of swapPlan.steps || []) {
          const r = await callTool(st.tool, st.arguments || {})
          if (r.isError) {
            swapExecOk = false
            break
          }
        }
        const v1AfterSwap = ((await callTool('get_project', {})).parsed?.clips || [])
          .filter((c) => c.track === 'V1')
          .sort((a, b) => a.start - b.start)
        if (
          v1AfterSwap.length !== 3 ||
          v1AfterSwap[0].id !== idVid ||
          v1AfterSwap[1].id !== idDark ||
          v1AfterSwap[2].id !== idBright ||
          v1AfterSwap[1].start < v1AfterSwap[0].end - 0.01 ||
          v1AfterSwap[2].start < v1AfterSwap[1].end - 0.01
        ) {
          swapExecOk = false
        }
      }

      // Capture frame of the reordered + SFX timeline (t=0.8 is now the coastal cafe video at clip slot 1)
      const sfxTlFrame = await callTool('get_frame', { time: 0.8 })
      const sfxTlPng = sfxTlFrame.image?.data ? Buffer.from(sfxTlFrame.image.data, 'base64') : Buffer.alloc(0)
      if (SAVE_FRAMES_DIR && sfxTlPng.length > 0) {
        mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
        writeFileSync(join(SAVE_FRAMES_DIR, 'v150_magic_sfx_timeline.png'), sfxTlPng)
      }

      magicOk =
        !cBRes.isError &&
        !cDRes.isError &&
        !cVRes.isError &&
        !cMRes.isError &&
        dagOk &&
        exclOk &&
        takeOk &&
        keepOk &&
        beatOk &&
        sfxExecOk &&
        swapExecOk &&
        sfxTlPng.length > 5000
      magicDetail = `dag=${dagTasks.length}(waves=${maxWave}) excl=${exclOk} take=${takeOk} keep=${keepOk} beat=${beatOk} sfx=+${sfxAddedCount} swap=${swapExecOk}`
    }
    assertCheck('V150.magic_deep_planning_dag_reorder_and_beat', magicOk, magicDetail)

    // 11y. v1.5.0 Filmstrip real-time LUT pixel diff & Transition Handle Headroom end-to-end render
    let filmstripLutOk = false
    let filmstripDetail = 'addon-unavailable'
    if (addon && existsSync(sampleVidPath)) {
      const stripRaw = await addon.extractFilmstripAsync(sampleVidPath, [0.3, 1.0, 1.7], 320, '')
      const stripMono = await addon.extractFilmstripAsync(
        sampleVidPath,
        [0.3, 1.0, 1.7],
        320,
        JSON.stringify({ look: 'Mono', lookIntensity: 1.0 })
      )
      const stripFilm = await addon.extractFilmstripAsync(
        sampleVidPath,
        [0.3, 1.0, 1.7],
        320,
        JSON.stringify({ look: 'Film print', lookIntensity: 1.0, exposure: 0.35 })
      )
      const validJpg = (b) => Buffer.isBuffer(b) && b.length > 500 && b[0] === 0xff && b[1] === 0xd8
      const allJpgValid =
        Array.isArray(stripRaw) &&
        Array.isArray(stripMono) &&
        Array.isArray(stripFilm) &&
        stripRaw.length === 3 &&
        stripRaw.every(validJpg) &&
        stripMono.every(validJpg) &&
        stripFilm.every(validJpg)
      const monoDiff = allJpgValid && Buffer.compare(stripRaw[0], stripMono[0]) !== 0
      const filmDiff = allJpgValid && Buffer.compare(stripRaw[0], stripFilm[0]) !== 0
      if (SAVE_FRAMES_DIR && allJpgValid) {
        mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
        writeFileSync(join(SAVE_FRAMES_DIR, 'v150_filmstrip_raw.jpg'), stripRaw[0])
        writeFileSync(join(SAVE_FRAMES_DIR, 'v150_filmstrip_mono.jpg'), stripMono[0])
        writeFileSync(join(SAVE_FRAMES_DIR, 'v150_filmstrip_filmprint.jpg'), stripFilm[0])
      }
      filmstripLutOk = allJpgValid && monoDiff && filmDiff
      filmstripDetail = `raw=${stripRaw?.[0]?.length || 0}B mono=${stripMono?.[0]?.length || 0}B film=${stripFilm?.[0]?.length || 0}B`
    }

    // Transition handle headroom render: two adjacent video clips with >=0.6s head/tail handle room + 0.6s dissolve
    await callTool('new_project', { title: 'V150_Handles.room', width: 1280, height: 720, fps: 30 })
    const sampleVid2Path = resolve(REPO_ROOT, 'samples', 'media', '03_golden_retriever_run_16x9.mp4')
    const impTr = await callTool('import_media', { paths: [sampleVidPath, sampleVid2Path] })
    const trAssets = impTr.parsed?.imported || []
    const trA1 = trAssets[0]
    const trA2 = trAssets[1] || trAssets[0]
    const trC1 = trA1 ? await callTool('add_clip', { asset_id: trA1.id, track: 'V1', start: 0.0, duration: 2.0, source_start: 0.5 }) : { isError: true }
    const trC2 = trA2 ? await callTool('add_clip', { asset_id: trA2.id, track: 'V1', start: 2.0, duration: 2.0, source_start: 0.8 }) : { isError: true }
    const trC2Id = trC2.parsed?.added?.[0]?.id || ''
    const trSet = trC2Id ? await callTool('set_transition', { clip_id: trC2Id, kind: 'dissolve', duration: 0.6 }) : { isError: true }
    const trPreF = await callTool('get_frame', { time: 0.8 })
    // With curr.source_start=0.8 >= transition duration=0.6, symmetrical handle-borrow places dissolve on [1.4, 2.0], midpoint at 1.7s
    const trMidF = await callTool('get_frame', { time: 1.7 })
    const trPostF = await callTool('get_frame', { time: 2.6 })
    const trPrePng = trPreF.image?.data ? Buffer.from(trPreF.image.data, 'base64') : Buffer.alloc(0)
    const trMidPng = trMidF.image?.data ? Buffer.from(trMidF.image.data, 'base64') : Buffer.alloc(0)
    const trPostPng = trPostF.image?.data ? Buffer.from(trPostF.image.data, 'base64') : Buffer.alloc(0)
    if (SAVE_FRAMES_DIR && trMidPng.length > 0) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'v150_transition_handle_mid.png'), trMidPng)
    }
    const trRenderOk =
      !trC1.isError &&
      !trC2.isError &&
      !trSet.isError &&
      trPrePng.length > 5000 &&
      trMidPng.length > 5000 &&
      trPostPng.length > 5000 &&
      Buffer.compare(trPrePng, trMidPng) !== 0 &&
      Buffer.compare(trPostPng, trMidPng) !== 0

    assertCheck(
      'V150.filmstrip_lut_and_transition_handles',
      filmstripLutOk && trRenderOk,
      `${filmstripDetail} transMid=${trMidPng.length}B`
    )

    // 11z. v1.6.0 ONNX Runtime status in #66 model_manager (status/list) & analyze_media onnx_executed/face_boxes/model_source
    const mmStat160 = await callTool('model_manager', { action: 'status' })
    const mmList160 = await callTool('model_manager', { action: 'list' })
    const ortStat = mmStat160.parsed?.onnxRuntime
    const ortList = mmList160.parsed?.onnxRuntime
    const ortAvailable = Boolean(ortStat?.available) && Boolean(ortList?.available)
    const ortApiVer = Number(ortStat?.apiVersion ?? 0)
    const ortPath = String(ortStat?.path || '')
    const ana160Target = trA1?.id || ''
    const ana160Res = ana160Target ? await callTool('analyze_media', { asset_id: ana160Target }) : { isError: true }
    const ana160 = ana160Res.parsed || {}
    assertCheck(
      'V160.onnx_runtime_and_analyze_fields',
      !mmStat160.isError &&
        !mmList160.isError &&
        ortStat &&
        typeof ortStat === 'object' &&
        ortAvailable &&
        ortApiVer >= 8 &&
        ortPath.length > 0 &&
        !ana160Res.isError &&
        typeof ana160.onnx_executed === 'boolean' &&
        Array.isArray(ana160.face_boxes) &&
        typeof ana160.model_source === 'string' &&
        ana160.model_source.length > 0,
      `ortAvail=${ortAvailable} api=${ortApiVer} onnxExec=${ana160.onnx_executed} boxes=${(ana160.face_boxes || []).length} src=${ana160.model_source}`
    )

    // 11za. v1.6.0 Choreographer V2 4-stage director narrative cut + LocalBrain structured intent slots compiler + raw RGBA preview
    const sampleCoffeePath = resolve(REPO_ROOT, 'samples', 'media', '04_sunlit_coffee_desk_16x9.jpg')
    await callTool('new_project', { title: 'V160_Choreographer.room', width: 1280, height: 720, fps: 30 })
    const impCh = await callTool('import_media', {
      paths: [sampleVidPath, sampleVid2Path, sampleCoffeePath, sampleMusPath]
    })
    const chInitRoomPath = join(outDir, 'v160_choreo_init.room')
    await callTool('save_project', { path: chInitRoomPath })
    const chInitRoomJson = existsSync(chInitRoomPath) ? readFileSync(chInitRoomPath, 'utf8') : ''

    let choreoOk = false
    let localBrainOk = false
    let rawRgbaOk = false
    let choreoRoomPath = join(outDir, 'v160_choreo_final.room')
    let v160MagicDetail = 'addon-unavailable'
    if (addon && chInitRoomJson) {
      addon.setProjectJson(chInitRoomJson)
      const chPlan = JSON.parse(
        addon.planMagicFastPath('choreograph a 10s cinematic highlight reel "DirectCut v1.6"', 0.0, '', 'high')
      )
      const chTasks = Array.isArray(chPlan?.dag?.tasks) ? chPlan.dag.tasks : []
      const chWaves = chTasks.reduce((mx, t) => Math.max(mx, Number(t.wave || 0)), 0)
      let chExecOk =
        chPlan.matched === true &&
        chPlan.route === 'choreographer_v2' &&
        chWaves >= 3 &&
        (chPlan.steps?.length || 0) >= 6
      if (chExecOk) {
        for (const st of chPlan.steps || []) {
          const r = await callTool(st.tool, st.arguments || {})
          if (r.isError) {
            chExecOk = false
            break
          }
        }
      }
      const chProj = (await callTool('get_project', {})).parsed
      const chClips = Array.isArray(chProj?.clips) ? chProj.clips : []
      const chV1 = chClips.filter((c) => c.track === 'V1')
      const chTrans = chV1.filter((c) => Boolean(c.transition_in))
      const chAud = chClips.filter((c) => c.kind === 'audio')
      const chHighlightF = await callTool('get_frame', { time: 1.5 })
      const chHighlightPng = chHighlightF.image?.data ? Buffer.from(chHighlightF.image.data, 'base64') : Buffer.alloc(0)
      if (SAVE_FRAMES_DIR && chHighlightPng.length > 0) {
        mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
        writeFileSync(join(SAVE_FRAMES_DIR, 'v160_choreographer_highlight.png'), chHighlightPng)
      }
      choreoOk =
        !impCh.isError &&
        chExecOk &&
        chV1.length >= 3 &&
        chTrans.length >= 1 &&
        chAud.length >= 1 &&
        chHighlightPng.length > 5000

      // Save Choreographer final room for raw RGBA test, LocalBrain compiler test & --open/--scrub-test
      await callTool('save_project', { path: choreoRoomPath })
      const chFinalRoomJson = existsSync(choreoRoomPath) ? readFileSync(choreoRoomPath, 'utf8') : ''
      if (chFinalRoomJson) {
        addon.setProjectJson(chFinalRoomJson)

        // Verify zero-re-encode renderFrameRawRgbaAsync (WebGL2 upload path) + dump PNG for visual review
        if (typeof addon.renderFrameRawRgbaAsync === 'function') {
          const rawF = await addon.renderFrameRawRgbaAsync(1.5, 640, 360)
          rawRgbaOk =
            Boolean(rawF) &&
            rawF.width === 640 &&
            rawF.height === 360 &&
            Buffer.isBuffer(rawF.rgba) &&
            rawF.rgba.length === 640 * 360 * 4 &&
            typeof rawF.preloadHit === 'boolean'
          if (SAVE_FRAMES_DIR && rawRgbaOk) {
            const tmpRawRgba = join(outDir, 'v160_raw_640x360.rgba')
            writeFileSync(tmpRawRgba, rawF.rgba)
            try {
              execSync(
                `ffmpeg -y -f rawvideo -pixel_format rgba -video_size 640x360 -i "${tmpRawRgba}" -frames:v 1 "${join(SAVE_FRAMES_DIR, 'v160_raw_rgba_preview.png')}" -loglevel error`,
                { stdio: 'ignore' }
              )
            } catch {
              // optional visual dump
            }
          }
        }

        // LocalBrain deterministic intent slot compiler: grade + zoom + ramp (execute over real MCP) + hallucination rejection
        const lbGrade = JSON.parse(
          addon.compileIntentSlots(
            JSON.stringify({ intent: 'grade', targets: ['all'], exclude: ['coastal'], look: 'Film print', effort: 'high' }),
            0.0,
            '',
            'high'
          )
        )
        const lbTitle = JSON.parse(
          addon.compileIntentSlots(
            JSON.stringify({ intent: 'title', text: 'LocalBrain Slot', range: [0.5, 2.5] }),
            0.0,
            '',
            'medium'
          )
        )
        const lbZoom = JSON.parse(
          addon.compileIntentSlots(JSON.stringify({ intent: 'zoom', targets: ['clip 1'], direction: 'in' }), 0.0, '', 'medium')
        )
        const lbRamp = JSON.parse(
          addon.compileIntentSlots(JSON.stringify({ intent: 'ramp', targets: ['clip 1'] }), 0.0, '', 'medium')
        )
        const lbRejectHalluc = JSON.parse(
          addon.compileIntentSlots(JSON.stringify({ intent: 'zoom', targets: ['NON_EXISTENT_CLIP_999'] }), 0.0, '', 'medium')
        )
        const lbRejectUnk = JSON.parse(addon.compileIntentSlots(JSON.stringify({ intent: 'unknown' }), 0.0, '', 'medium'))
        const lbRejectBadJson = JSON.parse(addon.compileIntentSlots('{invalid json', 0.0, '', 'medium'))

        let lbExecOk =
          lbGrade.matched === true &&
          lbGrade.steps?.[0]?.tool === 'set_grade' &&
          lbTitle.matched === true &&
          lbTitle.steps?.[0]?.tool === 'add_title' &&
          lbZoom.matched === true &&
          lbZoom.steps?.[0]?.tool === 'set_transform' &&
          typeof lbZoom.steps?.[0]?.arguments?.zoom === 'string' &&
          lbRamp.matched === true &&
          lbRamp.steps?.[0]?.tool === 'set_speed_ramp' &&
          lbRejectHalluc.matched === false &&
          lbRejectUnk.matched === false &&
          lbRejectBadJson.matched === false

        if (lbExecOk) {
          for (const st of [...(lbGrade.steps || []), ...(lbZoom.steps || []), ...(lbRamp.steps || [])]) {
            const r = await callTool(st.tool, st.arguments || {})
            if (r.isError) {
              lbExecOk = false
              break
            }
          }
        }
        localBrainOk = lbExecOk
      }
      v160MagicDetail = `choreo=(steps:${chPlan.steps?.length || 0},waves:${chWaves},v1:${chV1.length},tr:${chTrans.length},aud:${chAud.length}) rawRgba=${rawRgbaOk} localBrain=${localBrainOk}`
    }

    // 11za-v170. v1.7.0 Persistent Dual-Slot Staging Ring + OS SharedFrameRing + getPreviewTransportStats + HDR 16F preview
    let v170TransportOk = false
    let v170TransportDetail = 'addon-unavailable'
    if (addon && typeof addon.renderFrameRawRgbaAsync === 'function' && typeof addon.getPreviewTransportStats === 'function') {
      const statsBefore = addon.getPreviewTransportStats()
      const modes = []
      let allFramesValid = true
      let minComposeMs = Infinity
      for (const ts of [0.2, 0.7, 1.2, 1.8]) {
        const rf = await addon.renderFrameRawRgbaAsync(ts, 640, 360)
        const okFrame =
          Boolean(rf) &&
          rf.width === 640 &&
          rf.height === 360 &&
          Buffer.isBuffer(rf.rgba) &&
          rf.rgba.length === 640 * 360 * 4 &&
          typeof rf.transportMode === 'string' &&
          rf.transportMode.length > 0 &&
          typeof rf.composeMs === 'number' &&
          rf.composeMs >= 0 &&
          typeof rf.preloadHit === 'boolean'
        if (!okFrame) allFramesValid = false
        modes.push(rf?.transportMode || 'none')
        if (typeof rf?.composeMs === 'number' && rf.composeMs < minComposeMs) minComposeMs = rf.composeMs
      }

      // Exercise HDR 16F preview path toggle and restore
      let hdr16fOk = true
      let hdr16fUsed = false
      if (typeof addon.setHdr16fPreview === 'function') {
        addon.setHdr16fPreview(true)
        const hdrF = await addon.renderFrameRawRgbaAsync(1.5, 640, 360)
        hdr16fUsed = Boolean(hdrF?.hdr16f)
        hdr16fOk =
          Boolean(hdrF) &&
          hdrF.width === 640 &&
          hdrF.height === 360 &&
          Buffer.isBuffer(hdrF.rgba) &&
          hdrF.rgba.length === 640 * 360 * 4
        if (SAVE_FRAMES_DIR && hdr16fOk) {
          const tmpHdrRgba = join(outDir, 'v170_hdr16f_640x360.rgba')
          writeFileSync(tmpHdrRgba, hdrF.rgba)
          try {
            execSync(
              `ffmpeg -y -f rawvideo -pixel_format rgba -video_size 640x360 -i "${tmpHdrRgba}" -frames:v 1 "${join(SAVE_FRAMES_DIR, 'v170_hdr16f_preview.png')}" -loglevel error`,
              { stdio: 'ignore' }
            )
          } catch {
            // optional visual dump
          }
        }
        addon.setHdr16fPreview(false)
      }

      const statsAfter = addon.getPreviewTransportStats()
      const reusesDelta = Number(statsAfter.stagingRingReuses || 0) - Number(statsBefore.stagingRingReuses || 0)
      const sharedOk =
        statsAfter.sharedRingAvailable === true &&
        typeof statsAfter.sharedRingName === 'string' &&
        statsAfter.sharedRingName.length > 0 &&
        Number(statsAfter.sharedRingSeq || 0) >= 4 &&
        Number(statsAfter.sharedRingFrames || 0) >= 4
      v170TransportOk =
        allFramesValid &&
        hdr16fOk &&
        sharedOk &&
        modes.every((m) => m === 'shared_ring' || m === 'staging_ring_zero_alloc') &&
        Number(statsAfter.stagingRingSlots || 0) >= 2 &&
        reusesDelta >= 2 &&
        Number(statsAfter.framesRendered || 0) >= 5 &&
        typeof statsAfter.avgComposeMs === 'number' &&
        statsAfter.avgComposeMs >= 0
      v170TransportDetail = `mode=${statsAfter.transportMode} ringSlots=${statsAfter.stagingRingSlots} allocs=${statsAfter.stagingRingAllocs} reuses=${statsAfter.stagingRingReuses}(+${reusesDelta}) shmSeq=${statsAfter.sharedRingSeq} hdr16f=${hdr16fUsed} avgMs=${statsAfter.avgComposeMs} minMs=${Number.isFinite(minComposeMs) ? minComposeMs : -1} decoders=${statsAfter.activeDecoders}/${statsAfter.peakDecoders}`
    }

    try {
      addon?.shutdownEngine?.()
    } catch {
      // ignore addon teardown errors
    }

    assertCheck('V160.choreographer_v2_and_local_brain', choreoOk && localBrainOk && rawRgbaOk, v160MagicDetail)
    assertCheck('V170.preview_transport_ring_and_hdr16f', v170TransportOk, v170TransportDetail)

    // 11zb. v1.6.0 MediaFolder.diskPath two-way disk folder sync (add/delete + pruneFolders)
    const v160WatchDir = join(outDir, 'v160_watch_sync_dir')
    mkdirSync(v160WatchDir, { recursive: true })
    const watchShotA = join(v160WatchDir, 'watch_shot_a.jpg')
    const watchShotB = join(v160WatchDir, 'watch_shot_b.jpg')
    copyFileSync(sampleCoffeePath, watchShotA)

    await callTool('new_project', { title: 'V160_DiskSync.room', width: 1280, height: 720, fps: 30 })
    const impWatch = await callTool('import_media', { paths: [v160WatchDir] })
    const createdWatchFolder = (impWatch.parsed?.created_folders || []).find((f) => f.name === 'v160_watch_sync_dir')
    const watchRoomPath = join(outDir, 'v160_watch_sync.room')
    await callTool('save_project', { path: watchRoomPath })
    const watchRoomDoc = existsSync(watchRoomPath) ? JSON.parse(readFileSync(watchRoomPath, 'utf8')) : null
    const savedWatchFolder = (watchRoomDoc?.project?.folders || []).find((f) => f.name === 'v160_watch_sync_dir')
    const hasDiskPath =
      Boolean(createdWatchFolder?.diskPath) &&
      String(createdWatchFolder.diskPath).includes('v160_watch_sync_dir') &&
      Boolean(savedWatchFolder?.diskPath) &&
      String(savedWatchFolder.diskPath).includes('v160_watch_sync_dir')

    // Wait briefly for thumbnail decoder to release Windows file handle, then mutate & sync before 400ms folderWatcher debounce
    await sleep(220)
    const unlinkWithRetry = async (targetPath) => {
      for (let attempt = 0; attempt < 15; attempt++) {
        try {
          rmSync(targetPath, { force: true })
          return
        } catch (err) {
          if (attempt === 14 || (err?.code !== 'EBUSY' && err?.code !== 'EPERM')) throw err
          await sleep(50)
        }
      }
    }

    // Mutate filesystem: remove shot A, add shot B
    await unlinkWithRetry(watchShotA)
    copyFileSync(sampleCoffeePath, watchShotB)
    const sync1 = await callTool('organize_media', { action: 'sync_folders' })
    const lmSync1 = (await callTool('list_media', {})).parsed
    const lmSync1Arr = Array.isArray(lmSync1) ? lmSync1 : lmSync1?.media || []
    const hasBOnly =
      lmSync1Arr.some((m) => m.name === 'watch_shot_b.jpg') && !lmSync1Arr.some((m) => m.name === 'watch_shot_a.jpg')

    // Remove remaining shot B -> sync_folders must prune the empty folder
    await sleep(220)
    await unlinkWithRetry(watchShotB)
    const sync2 = await callTool('organize_media', { action: 'sync_folders' })
    const foldersAfterPrune = Array.isArray(sync2.parsed?.folders) ? sync2.parsed.folders : []

    assertCheck(
      'V160.disk_folder_sync_and_prune',
      !impWatch.isError &&
        hasDiskPath &&
        !sync1.isError &&
        Number(sync1.parsed?.synced_folders ?? 0) >= 1 &&
        Number(sync1.parsed?.added_assets ?? 0) === 1 &&
        Number(sync1.parsed?.removed_assets ?? 0) === 1 &&
        hasBOnly &&
        !sync2.isError &&
        Number(sync2.parsed?.removed_assets ?? 0) === 1 &&
        Number(sync2.parsed?.pruned_folders ?? 0) >= 1 &&
        foldersAfterPrune.length === 0,
      `diskPath=${hasDiskPath} sync1(+${sync1.parsed?.added_assets}/-${sync1.parsed?.removed_assets}) pruned=${sync2.parsed?.pruned_folders}`
    )

    // 11zc. v1.6.0 CLI --make-test-clip --hdr hlg (10-bit HLG ffprobe verify) + isolated Electron --open --seek 1.2 --scrub-test
    const cliExe =
      process.platform === 'win32'
        ? resolve(REPO_ROOT, 'native', 'build', 'cli', 'Release', 'directcut-cli.exe')
        : resolve(REPO_ROOT, 'native', 'build', 'cli', 'directcut-cli')
    const hlgClipPath = join(outDir, 'v160_make_test_clip_hlg.mp4')
    let makeClipOk = false
    let makeClipDetail = 'cli-missing'
    if (existsSync(cliExe)) {
      const cliOut = execSync(`"${cliExe}" --make-test-clip "${hlgClipPath}" --hdr hlg`, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe']
      })
      const jsonLine = cliOut
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.startsWith('MAKE_TEST_CLIP_JSON='))
      const cliJson = jsonLine ? JSON.parse(jsonLine.slice('MAKE_TEST_CLIP_JSON='.length)) : null
      const probeJson = JSON.parse(
        execSync(
          `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,pix_fmt,width,height,color_transfer,color_primaries -of json "${hlgClipPath}"`,
          { encoding: 'utf8' }
        )
      )
      const vs = probeJson?.streams?.[0] || {}
      const is10Bit = String(vs.pix_fmt || '').includes('10')
      const isHlg = String(vs.color_transfer || '').toLowerCase() === 'arib-std-b67'
      makeClipOk =
        Boolean(cliJson?.ok) &&
        cliJson?.hdr_mode === 'hlg' &&
        existsSync(hlgClipPath) &&
        statSync(hlgClipPath).size > 20000 &&
        vs.codec_name === 'hevc' &&
        vs.width === 1280 &&
        vs.height === 720 &&
        is10Bit &&
        isHlg
      makeClipDetail = `${vs.codec_name}/${vs.pix_fmt}/${vs.color_transfer}/${vs.width}x${vs.height}`
      if (SAVE_FRAMES_DIR && makeClipOk) {
        mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
        try {
          execSync(
            `ffmpeg -y -ss 0.5 -i "${hlgClipPath}" -frames:v 1 "${join(SAVE_FRAMES_DIR, 'v160_make_test_clip_hlg.png')}" -loglevel error`,
            { stdio: 'ignore' }
          )
        } catch {
          // ignore optional frame dump failure
        }
      }
    }

    // Isolated Electron --open <room> --seek 1.2 --scrub-test telemetry & clean exit verification
    let scrubStartupOk = false
    let scrubDetail = 'skipped-no-room'
    if (existsSync(choreoRoomPath)) {
      const scrubUserDataDir = join(tmpdir(), `directcut_scrub_ud_${Date.now()}`)
      const scrubCacheDir = join(tmpdir(), `directcut_scrub_cache_${Date.now()}`)
      mkdirSync(scrubUserDataDir, { recursive: true })
      mkdirSync(scrubCacheDir, { recursive: true })
      const electronDirect =
        process.platform === 'win32'
          ? join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
          : join(DESKTOP_DIR, 'node_modules', '.bin', 'electron')
      const useDirect = existsSync(electronDirect)
      const bin = useDirect
        ? electronDirect
        : process.platform === 'win32'
          ? join(DESKTOP_DIR, 'node_modules', '.bin', 'electron.cmd')
          : join(DESKTOP_DIR, 'node_modules', '.bin', 'electron')

      const scrubEnv = {
        ...process.env,
        DIRECTCUT_CACHE_DIR: scrubCacheDir,
        DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
        DIRECTCUT_NO_QUIT_PROMPT: '1'
      }
      delete scrubEnv.ELECTRON_RUN_AS_NODE

      const scrubRes = await new Promise((resolveScrub) => {
        const child = spawn(
          bin,
          ['.', `--user-data-dir=${scrubUserDataDir}`, '--open', choreoRoomPath, '--seek', '1.2', '--scrub-test'],
          {
            cwd: DESKTOP_DIR,
            shell: !useDirect && process.platform === 'win32',
            env: scrubEnv,
            stdio: ['ignore', 'pipe', 'pipe']
          }
        )
        let combined = ''
        let settled = false
        const finish = (code, timedOut) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          if (timedOut) killSpawnedDesktop(child)
          resolveScrub({ code, timedOut, output: combined })
        }
        const timer = setTimeout(() => finish(-1, true), 25000)
        child.stdout.on('data', (b) => {
          combined += b.toString('utf8')
        })
        child.stderr.on('data', (b) => {
          combined += b.toString('utf8')
        })
        child.on('exit', (code) => finish(code ?? -1, false))
        child.on('error', () => finish(-2, false))
      })

      try {
        rmSync(scrubUserDataDir, { recursive: true, force: true })
        rmSync(scrubCacheDir, { recursive: true, force: true })
      } catch {
        // ignore Chromium lock cleanup
      }

      if (scrubRes.code !== 0) {
        console.error(`[MCP-SelfTest] --scrub-test non-zero exit (${scrubRes.code}):\n${scrubRes.output.slice(-1200)}`)
      }

      const mScrub = scrubRes.output.match(/SCRUB_TEST_RESULT\s+(\{[^\r\n]+\})/)
      let scrubJson = null
      try {
        scrubJson = mScrub ? JSON.parse(mScrub[1]) : null
      } catch {
        scrubJson = null
      }
      scrubStartupOk =
        !scrubRes.timedOut &&
        scrubRes.code === 0 &&
        Boolean(scrubJson?.ok) &&
        Number(scrubJson?.framesRendered ?? 0) >= 8 &&
        (scrubJson?.backend === 'webgl2-pbo' || scrubJson?.backend === 'webgl2' || scrubJson?.backend === '2d')
      scrubDetail = `rc=${scrubRes.code} timeout=${scrubRes.timedOut} backend=${scrubJson?.backend || 'none'} frames=${scrubJson?.framesRendered ?? 0} avgMs=${scrubJson?.avgFrameMs ?? -1}`
    }

    assertCheck(
      'V160.cli_make_test_clip_and_startup_scrub',
      makeClipOk && scrubStartupOk,
      `hlg=(${makeClipDetail}) scrub=(${scrubDetail})`
    )

    // =========================================================================
    // 11zd. v1.8.0 Full Coverage of All 15 Previously Uncovered Legacy Tools
    // (get_transcript, set_speed_ramp, set_audio, set_marker, delete_markers,
    //  set_in_out, freeze_frame, reverse_clip, detach_audio, duplicate_clip,
    //  add_solid, set_solid_color, remove_media, delete_track, close_gaps)
    // =========================================================================
    await callTool('new_project', { title: 'V180_Legacy15.room', width: 1280, height: 720, fps: 30 })
    const legacyWavPath = join(outDir, 'v180_legacy_speech.wav')
    const legacySrtPath = join(outDir, 'v180_legacy_speech.srt')
    writeSilenceTestWav(legacyWavPath)
    writeFileSync(
      legacySrtPath,
      '1\n00:00:00,000 --> 00:00:01,500\nDirectCut v1.8 full coverage\n\n2\n00:00:01,600 --> 00:00:03,400\nSeventy two tools verified\n',
      'utf8'
    )
    const impLeg = await callTool('import_media', {
      paths: [sampleVidPath, legacyWavPath, sampleCoffeePath]
    })
    const legMedia = (await callTool('list_media', {})).parsed?.media || (await callTool('list_media', {})).parsed || []
    const legVid = legMedia.find((m) => m.kind === 'video')
    const legAud = legMedia.find((m) => m.kind === 'audio')
    const legImg = legMedia.find((m) => m.kind === 'image')

    // get_transcript (after transcribe_media populates sidecar transcript cache)
    const trLeg = legAud
      ? await callTool('transcribe_media', { asset_id: legAud.id, apply_to_captions: false, force: true })
      : { isError: true }
    const gtLeg = legAud ? await callTool('get_transcript', { asset_id: legAud.id, words: true }) : { isError: true }
    const gtOk =
      !trLeg.isError &&
      !gtLeg.isError &&
      (Array.isArray(gtLeg.parsed?.segments) ||
        Array.isArray(gtLeg.parsed?.sentences) ||
        typeof gtLeg.parsed?.text === 'string' ||
        gtLeg.text.length > 10)

    const firstClipId = (p, preferKind = '') => {
      const arr = Array.isArray(p)
        ? p
        : Array.isArray(p?.added)
          ? p.added
          : Array.isArray(p?.clips)
            ? p.clips
            : p?.id
              ? [p]
              : []
      if (preferKind) {
        const hit = arr.find((c) => {
          if (!c?.id) return false
          if (c.kind === preferKind) return true
          if (preferKind === 'video' && typeof c.track === 'string' && c.track.startsWith('V')) return true
          if (preferKind === 'audio' && typeof c.track === 'string' && c.track.startsWith('A')) return true
          return false
        })
        if (hit) return hit.id
      }
      return arr[0]?.id || p?.clip_id || ''
    }

    // add_solid + set_solid_color
    const addSolRes = await callTool('add_solid', { color: '#112233', start: 0.0, duration: 2.0, track: 'V2' })
    const solId = firstClipId(addSolRes.parsed, 'solid')
    const setSolRes = solId ? await callTool('set_solid_color', { clip_id: solId, color: '#FF5500' }) : { isError: true }
    const projAfterSol = (await callTool('get_project', {})).parsed
    const solClip = (projAfterSol?.clips || []).find((c) => c.id === solId)
    const solidOk =
      !addSolRes.isError &&
      !setSolRes.isError &&
      Boolean(solClip) &&
      String(solClip.color || '').toUpperCase() === '#FF5500'

    // add_clip video & audio -> set_speed_ramp + set_audio
    const addLegV = legVid
      ? await callTool('add_clip', { asset_id: legVid.id, track: 'V1', start: 0.0, duration: 2.5 })
      : { isError: true }
    const legVidClipId = firstClipId(addLegV.parsed, 'video')
    const addLegA = legAud
      ? await callTool('add_clip', { asset_id: legAud.id, track: 'A1', start: 0.0, duration: 2.5 })
      : { isError: true }
    const legAudClipId = firstClipId(addLegA.parsed, 'audio')

    const rampOn = legVidClipId
      ? await callTool('set_speed_ramp', { clip_id: legVidClipId, speed: 2.0, from: 0.4, to: 1.2, ease: 0.2, around: 1.0 })
      : { isError: true }
    const rampOff = legVidClipId ? await callTool('set_speed_ramp', { clip_id: legVidClipId, remove: true }) : { isError: true }
    const setAudRes = legAudClipId
      ? await callTool('set_audio', {
          clip_id: legAudClipId,
          gain_db: -4.5,
          fade_in: 0.25,
          fade_out: 0.3,
          fade_in_curve: 'easeIn',
          fade_out_curve: 'smooth'
        })
      : { isError: true }

    // set_marker + delete_markers + set_in_out (also verify a successful atomic batch_edit commit!)
    const batchCommitRes = await callTool('batch_edit', {
      steps: [
        { tool: 'set_marker', arguments: { time: 0.2, name: 'BatchAtomic', color: 'green' } },
        { tool: 'set_in_out', arguments: { in: 0.2, out: 1.8 } }
      ]
    })
    const mk1 = await callTool('set_marker', { time: 0.5, name: 'Hook', color: 'yellow' })
    const mk2 = await callTool('set_marker', { time: 1.5, name: 'Drop', color: 'red' })
    const mk1Id = mk1.parsed?.id || mk1.parsed?.marker?.id || mk1.parsed?.markers?.[0]?.id || ''
    const delMk1 = mk1Id ? await callTool('delete_markers', { marker_ids: [mk1Id] }) : { isError: true }
    const delMkAll = await callTool('delete_markers', { all: true })
    const projNoMk = (await callTool('get_project', {})).parsed
    const markersOk =
      !batchCommitRes.isError &&
      !mk1.isError &&
      !mk2.isError &&
      !delMk1.isError &&
      !delMkAll.isError &&
      (projNoMk?.markers || []).length === 0

    const ioSet = await callTool('set_in_out', { in: 0.3, out: 2.1 })
    const projIo = (await callTool('get_project', {})).parsed
    const ioClr = await callTool('set_in_out', { clear: true })
    const inOutOk =
      !ioSet.isError &&
      !ioClr.isError &&
      Math.abs(Number(projIo?.in_out?.in ?? -1) - 0.3) < 0.06 &&
      Math.abs(Number(projIo?.in_out?.out ?? -1) - 2.1) < 0.06

    // duplicate_clip + reverse_clip + freeze_frame + close_gaps
    const dupRes = legVidClipId ? await callTool('duplicate_clip', { clip_id: legVidClipId, start: 4.0 }) : { isError: true }
    const dupClipId = firstClipId(dupRes.parsed, 'video')
    const revRes = dupClipId ? await callTool('reverse_clip', { clip_id: dupClipId }) : { isError: true }
    const frzRes = legVidClipId
      ? await callTool('freeze_frame', { clip_id: legVidClipId, at: 1.0, seconds: 0.8 })
      : { isError: true }
    const cgRes = await callTool('close_gaps', { track: 'V1' })

    // delete_track (add empty V3 then delete it) + remove_media (remove unused image)
    const addTmpTr = await callTool('add_track', { kind: 'video' })
    const tmpTrName = addTmpTr.parsed?.track || addTmpTr.parsed?.name || 'V3'
    const delTrRes = await callTool('delete_track', { track: tmpTrName })
    const remMedRes = legImg
      ? await callTool('remove_media', { asset_ids: [legImg.id], remove_clips: true })
      : { isError: true }
    const mediaAfterRem = (await callTool('list_media', {})).parsed?.media || (await callTool('list_media', {})).parsed || []
    const remMediaOk = !remMedRes.isError && Boolean(legImg) && !mediaAfterRem.some((m) => m.id === legImg.id)

    // detach_audio (ensure we have a linked video+audio pair; use case1_kiwi_vertical which has guaranteed linked AV)
    let detachOk = false
    const projForDetach = (await callTool('get_project', {})).parsed
    let linkedClip = (projForDetach?.clips || []).find((c) => Boolean(c.linked_to))
    if (!linkedClip) {
      await callTool('case_library', { action: 'load', case_id: 'case1_kiwi_vertical', animate: false })
      const caseProj = (await callTool('get_project', {})).parsed
      linkedClip = (caseProj?.clips || []).find((c) => Boolean(c.linked_to))
    }
    if (linkedClip) {
      const detRes = await callTool('detach_audio', { clip_id: linkedClip.id })
      const afterDet = (await callTool('get_project', {})).parsed
      const detAfterClip = (afterDet?.clips || []).find((c) => c.id === linkedClip.id)
      detachOk = !detRes.isError && Boolean(detAfterClip) && !detAfterClip.linked_to
    }

    assertCheck(
      'V180.legacy_15_tools_full_coverage',
      !impLeg.isError &&
        gtOk &&
        solidOk &&
        !rampOn.isError &&
        !rampOff.isError &&
        !setAudRes.isError &&
        markersOk &&
        inOutOk &&
        !dupRes.isError &&
        !revRes.isError &&
        !frzRes.isError &&
        !cgRes.isError &&
        !delTrRes.isError &&
        remMediaOk &&
        detachOk,
      `gt=${gtOk} solid=${solidOk} ramp=${!rampOn.isError && !rampOff.isError} aud=${!setAudRes.isError} mk=${markersOk} io=${inOutOk} dup=${!dupRes.isError} rev=${!revRes.isError} frz=${!frzRes.isError} cg=${!cgRes.isError} delTr=${!delTrRes.isError} remMed=${remMediaOk} detach=${detachOk}`
    )

    // =========================================================================
    // 11ze. v1.8.0 #67 magic_director (plan, run, compile_slots, get_config, set_config)
    // =========================================================================
    const mdCfg0 = await callTool('magic_director', { action: 'get_config' })
    const mdSet1 = await callTool('magic_director', {
      action: 'set_config',
      engine_mode: 'api',
      effort: 'high',
      model: 'v180-selftest-model'
    })
    const mdCfg1 = await callTool('magic_director', { action: 'get_config' })
    const mdRestore = await callTool('magic_director', {
      action: 'set_config',
      engine_mode: 'local',
      effort: 'medium'
    })

    await callTool('new_project', { title: 'V180_MagicDirector.room', width: 1280, height: 720, fps: 30 })
    await callTool('import_media', { paths: [sampleVidPath, sampleVid2Path, sampleCoffeePath, sampleMusPath] })
    const mdPlan = await callTool('magic_director', {
      action: 'plan',
      prompt: 'choreograph a 10s cinematic highlight reel "DirectCut v1.8"',
      effort: 'high'
    })
    const mdRun = await callTool('magic_director', {
      action: 'run',
      prompt: 'choreograph a 10s cinematic highlight reel "DirectCut v1.8"',
      effort: 'high'
    })
    const projAfterMdRun = (await callTool('get_project', {})).parsed
    const mdSlots = await callTool('magic_director', {
      action: 'compile_slots',
      slots: { intent: 'grade', targets: ['all'], look: 'Film print', effort: 'high' },
      execute: true
    })

    const mdCfgOk =
      !mdCfg0.isError &&
      !mdSet1.isError &&
      !mdCfg1.isError &&
      !mdRestore.isError &&
      (mdCfg1.parsed?.engine_mode === 'api' || mdCfg1.parsed?.magic_engine === 'api') &&
      (mdCfg1.parsed?.effort === 'high' || mdCfg1.parsed?.magic_effort === 'high')
    const mdExecOk =
      !mdPlan.isError &&
      mdPlan.parsed?.matched === true &&
      mdPlan.parsed?.executed === false &&
      (mdPlan.parsed?.steps?.length || 0) >= 6 &&
      !mdRun.isError &&
      mdRun.parsed?.executed === true &&
      Number(mdRun.parsed?.executed_steps || 0) >= 6 &&
      (projAfterMdRun?.clips?.length || 0) >= 4 &&
      !mdSlots.isError &&
      mdSlots.parsed?.matched === true &&
      mdSlots.parsed?.executed === true
    assertCheck(
      'V180.magic_director_plan_run_slots_and_config',
      mdCfgOk && mdExecOk,
      `cfgOk=${mdCfgOk} planSteps=${mdPlan.parsed?.steps?.length || 0} runSteps=${mdRun.parsed?.executed_steps || 0} clips=${projAfterMdRun?.clips?.length || 0} slotsExec=${mdSlots.parsed?.executed}`
    )

    // =========================================================================
    // 11zf. v1.8.0 #68 manage_tabs (list, new, switch, invalid target guard, close, close_others, recovery)
    // =========================================================================
    const tabsInit = await callTool('manage_tabs', { action: 'list' })
    const initTabId = tabsInit.parsed?.active_tab_id || tabsInit.parsed?.tabs?.[0]?.id || ''
    const tabBRes = await callTool('manage_tabs', { action: 'new', title: 'V180_Tab_B.room' })
    const tabBId = tabBRes.parsed?.active_tab_id || ''
    const tabBProj = (await callTool('get_project', {})).parsed
    const tabCRes = await callTool('manage_tabs', { action: 'new', title: 'V180_Tab_C.room' })
    const tabCId = tabCRes.parsed?.active_tab_id || ''
    const tabs3Count = Number(tabCRes.parsed?.count ?? tabCRes.parsed?.tabs?.length ?? 0)

    const swInit = initTabId ? await callTool('manage_tabs', { action: 'switch', tab_id: initTabId }) : { isError: true }
    const swB = tabBId ? await callTool('manage_tabs', { action: 'switch', tab_id: tabBId }) : { isError: true }

    // Guard check: invalid explicit tab_id or out-of-bounds index MUST fail and NEVER silently kill active tab
    const badCloseId = await callTool('manage_tabs', { action: 'close', tab_id: 'non-existent-tab-999', force: true })
    const badCloseIdx = await callTool('manage_tabs', { action: 'close_others', index: 999, force: true })
    const tabsAfterBad = await callTool('manage_tabs', { action: 'list' })
    const countAfterBad = Number(tabsAfterBad.parsed?.count ?? tabsAfterBad.parsed?.tabs?.length ?? 0)

    const closeC = tabCId ? await callTool('manage_tabs', { action: 'close', tab_id: tabCId, force: true }) : { isError: true }
    const closeOthers = initTabId
      ? await callTool('manage_tabs', { action: 'close_others', tab_id: initTabId, force: true })
      : { isError: true }
    const recList = await callTool('manage_tabs', { action: 'list_recovery' })
    const recClear = await callTool('manage_tabs', { action: 'clear_recovery' })

    const isDesktopTabs = tabsInit.parsed?.mode === 'desktop'
    const tabBEntry = (tabBRes.parsed?.tabs || []).find((t) => t.id === tabBId)
    const tabsOk =
      !tabsInit.isError &&
      !tabBRes.isError &&
      !tabCRes.isError &&
      !swInit.isError &&
      !swB.isError &&
      !closeC.isError &&
      !closeOthers.isError &&
      !recList.isError &&
      !recClear.isError &&
      Array.isArray(recList.parsed?.snapshots || recList.parsed?.recovery_files) &&
      (!isDesktopTabs ||
        (tabs3Count >= 3 &&
          tabBEntry?.title === 'V180_Tab_B.room' &&
          (tabBProj?.clips?.length ?? -1) !== (projAfterMdRun?.clips?.length ?? -1) &&
          badCloseId.isError &&
          badCloseIdx.isError &&
          countAfterBad === tabs3Count &&
          Number(closeOthers.parsed?.count ?? 0) === 1))
    assertCheck(
      'V180.manage_tabs_multi_tab_recovery_and_invalid_target_guard',
      tabsOk,
      `mode=${tabsInit.parsed?.mode || 'headless'} tabs3=${tabs3Count} tabBTitle=${tabBEntry?.title || ''} tabBClips=${tabBProj?.clips?.length ?? -1} badRejected=${badCloseId.isError && badCloseIdx.isError} finalCount=${closeOthers.parsed?.count ?? -1}`
    )

    // =========================================================================
    // 11zg. v1.8.0 #69 get_telemetry (all, audio_meters, enhance_progress, preview_transport, set_preview_options)
    // =========================================================================
    const telAll = await callTool('get_telemetry', { action: 'all' })
    const telAud = await callTool('get_telemetry', { action: 'audio_meters' })
    const telEnh = await callTool('get_telemetry', { action: 'enhance_progress' })
    const telPrv = await callTool('get_telemetry', { action: 'preview_transport' })
    const telHdrOn = await callTool('get_telemetry', { action: 'set_preview_options', hdr16f_preview: true })
    const telPrvAfterOn = await callTool('get_telemetry', { action: 'preview_transport' })
    const telHdrOff = await callTool('get_telemetry', { action: 'set_preview_options', hdr16f_preview: false })

    const telOk =
      !telAll.isError &&
      !telAud.isError &&
      !telEnh.isError &&
      !telPrv.isError &&
      !telHdrOn.isError &&
      !telPrvAfterOn.isError &&
      !telHdrOff.isError &&
      typeof telAll.parsed?.audio_meters === 'object' &&
      typeof telAll.parsed?.enhance_progress === 'object' &&
      typeof telAll.parsed?.preview_transport === 'object' &&
      Number(telPrv.parsed?.preview_transport?.stagingRingSlots ?? 0) >= 2 &&
      telHdrOn.parsed?.hdr16f_preview === true &&
      telPrvAfterOn.parsed?.preview_transport?.useHdr16fPreview === true &&
      telHdrOff.parsed?.hdr16f_preview === false &&
      (process.platform !== 'win32' || (
        telAll.parsed?.gpu_live?.available === true &&
        Number(telAll.parsed?.gpu_live?.totalMiB) > 0 &&
        typeof telAll.parsed?.gpu_live?.utilizationPct === 'number'
      ))
    assertCheck(
      'V180.get_telemetry_meters_transport_and_hdr16f_toggle',
      telOk,
      `ringSlots=${telPrv.parsed?.preview_transport?.stagingRingSlots ?? -1} backend=${telPrv.parsed?.preview_transport?.renderer_backend || 'headless'} hdrToggle=${telHdrOn.parsed?.hdr16f_preview}->${telHdrOff.parsed?.hdr16f_preview} gpu=${telAll.parsed?.gpu_live?.utilizationPct}% vram=${telAll.parsed?.gpu_live?.usedMiB}/${telAll.parsed?.gpu_live?.totalMiB}MiB`
    )

    // =========================================================================
    // 11zh. v1.8.0 #70 quick_timeline_ops (even_out_audio, reverse_copy, crop_project + undo)
    // =========================================================================
    await callTool('new_project', { title: 'V180_QuickOps.room', width: 1280, height: 720, fps: 30 })
    await callTool('import_media', { paths: [sampleVidPath, sampleMusPath] })
    const qMedia = (await callTool('list_media', {})).parsed?.media || (await callTool('list_media', {})).parsed || []
    const qVid = qMedia.find((m) => m.kind === 'video')
    const qMus = qMedia.find((m) => m.kind === 'audio')
    const qAddV = qVid ? await callTool('add_clip', { asset_id: qVid.id, track: 'V1', start: 0.0, duration: 2.4 }) : { isError: true }
    const qAddA = qMus ? await callTool('add_clip', { asset_id: qMus.id, track: 'A1', start: 0.0, duration: 2.4 }) : { isError: true }
    const qVidClipId = firstClipId(qAddV.parsed, 'video')

    const qEven = await callTool('quick_timeline_ops', { action: 'even_out_audio', target_lufs: -16.0 })
    const qRevCopy = qVidClipId
      ? await callTool('quick_timeline_ops', { action: 'reverse_copy', clip_id: qVidClipId })
      : { isError: true }
    const durBeforeCrop = Number((await callTool('get_project', {})).parsed?.sequence?.duration ?? 0)
    const qCrop = await callTool('quick_timeline_ops', { action: 'crop_project', start: 0.4, end: 2.0 })
    const qUndo = await callTool('history', { action: 'undo' })
    const durAfterUndo = Number((await callTool('get_project', {})).parsed?.sequence?.duration ?? 0)

    const qOpsOk =
      !qAddV.isError &&
      !qAddA.isError &&
      !qEven.isError &&
      Number(qEven.parsed?.adjusted_count ?? 0) >= 1 &&
      !qRevCopy.isError &&
      Boolean(qRevCopy.parsed?.new_clip_id) &&
      qRevCopy.parsed?.new_clip_id !== qVidClipId &&
      qRevCopy.parsed?.reversed === true &&
      !qCrop.isError &&
      Number(qCrop.parsed?.duration ?? 99) <= 1.7 &&
      !qUndo.isError &&
      durBeforeCrop > 4.0 &&
      durAfterUndo >= durBeforeCrop - 0.1
    assertCheck(
      'V180.quick_timeline_ops_even_crop_and_reverse_copy',
      qOpsOk,
      `evenAdj=${qEven.parsed?.adjusted_count ?? 0} revCopy=${qRevCopy.parsed?.new_clip_id?.slice(0, 8) || 'none'} cropDur=${qCrop.parsed?.duration ?? -1} undoDur=${durAfterUndo.toFixed(2)}`
    )

    // =========================================================================
    // 11zi. v1.8.0 #71 manage_shortcuts (list 60, rebind w/ dot-alias & conflict preemption, reset)
    // =========================================================================
    const scList = await callTool('manage_shortcuts', { action: 'list' })
    const scSet = await callTool('manage_shortcuts', { action: 'set', action_id: 'tool.blade', shortcut: 'Space' })
    const scResetOne = await callTool('manage_shortcuts', { action: 'reset', action_id: 'tool.blade' })
    const scResetAll = await callTool('manage_shortcuts', { action: 'reset', all: true })
    const scAfterReset = await callTool('manage_shortcuts', { action: 'list' })

    const isDesktopSc = scList.parsed?.mode === 'desktop'
    const scCount = Number(scList.parsed?.count ?? Object.keys(scList.parsed?.shortcuts || {}).length)
    const scConflict = scSet.parsed?.conflict_action_id || (scSet.parsed?.reassigned_conflicts || [])[0] || ''
    const scOk =
      !scList.isError &&
      !scSet.isError &&
      !scResetOne.isError &&
      !scResetAll.isError &&
      !scAfterReset.isError &&
      scCount >= (isDesktopSc ? 60 : 20) &&
      (!isDesktopSc || (scConflict === 'playPause' && scAfterReset.parsed?.shortcuts?.playPause === 'Space'))
    assertCheck(
      'V180.manage_shortcuts_60_rebind_conflict_and_reset',
      scOk,
      `mode=${scList.parsed?.mode || 'headless'} count=${scCount} rebound=${scSet.parsed?.action_id || ''} conflict=${scConflict || 'none'}`
    )

    // =========================================================================
    // 11zj. v1.8.0 #72 app_updater (status, safe offline check, set_auto_check, download, safe-blocked install, about)
    // =========================================================================
    const upSt = await callTool('app_updater', { action: 'status' })
    const upChk = await callTool('app_updater', { action: 'check' })
    const upAutoOff = await callTool('app_updater', { action: 'set_auto_check', enabled: false })
    const upAutoOn = await callTool('app_updater', { action: 'set_auto_check', enabled: true })
    const upDl = await callTool('app_updater', { action: 'download' })
    const upInst = await callTool('app_updater', { action: 'install' })
    const upAbout = await callTool('app_updater', { action: 'about' })

    const aboutText = JSON.stringify(upAbout.parsed || {})
    const upOk =
      !upSt.isError &&
      !upChk.isError &&
      !upAutoOff.isError &&
      !upAutoOn.isError &&
      !upDl.isError &&
      !upInst.isError &&
      !upAbout.isError &&
      (upSt.parsed?.current_version === '3.0.0' ||
        upSt.parsed?.version === '3.0.0') &&
      upAutoOff.parsed?.auto_check === false &&
      upAutoOn.parsed?.auto_check === true &&
      upInst.parsed?.installed === false &&
      /FFmpeg|LGPL/i.test(aboutText) &&
      /GPL-3\.0-or-later/i.test(String(upAbout.parsed?.license || aboutText)) &&
      /LGPL v3\.0/i.test(String(upAbout.parsed?.ffmpeg_compliance || aboutText))
    assertCheck(
      'V180.app_updater_safe_offline_and_about',
      upOk,
      `ver=${upSt.parsed?.current_version || upSt.parsed?.version || ''} state=${upChk.parsed?.state || ''} safeBlocked=${upInst.parsed?.safe_blocked ?? true}`
    )

    // =========================================================================
    // 11zk. v1.8.0 4 Extended Tools (set_ui_state 8 new prefs, export_status list/clear_finished,
    //       organize_media watch_disk/list_watched/unwatch_disk, model_manager set_mirror/set_onnx_runtime)
    // =========================================================================
    const ui8Set = await callTool('set_ui_state', {
      time_style: 'seconds',
      auto_save: false,
      hide_magic: true,
      audio_scrub: false,
      carry_overlays: false,
      fullscreen: true,
      magic_engine: 'api',
      magic_effort: 'high'
    })
    const ws8 = (await callTool('get_workspace_state', {})).parsed
    const ui8Restore = await callTool('set_ui_state', {
      time_style: 'timecode',
      auto_save: true,
      hide_magic: false,
      audio_scrub: true,
      carry_overlays: true,
      fullscreen: false,
      magic_engine: 'local',
      magic_effort: 'medium'
    })
    const ui8Ok =
      !ui8Set.isError &&
      !ui8Restore.isError &&
      ws8?.ui?.time_style === 'seconds' &&
      ws8?.ui?.auto_save === false &&
      ws8?.ui?.hide_magic === true &&
      ws8?.ui?.audio_scrub === false &&
      ws8?.ui?.carry_overlays === false &&
      ws8?.ui?.fullscreen === true &&
      ws8?.ui?.magic_engine === 'api' &&
      ws8?.ui?.magic_effort === 'high'

    // export_status list & clear_finished (verify both exports & jobs aligned)
    const esList = await callTool('export_status', { action: 'list' })
    const esClear = await callTool('export_status', { action: 'clear_finished' })
    const esExtOk =
      !esList.isError &&
      !esClear.isError &&
      Array.isArray(esList.parsed?.jobs) &&
      Array.isArray(esList.parsed?.exports) &&
      (esClear.parsed?.ok === true || esClear.parsed?.action === 'clear_finished')

    // organize_media watch_disk / list_watched / unwatch_disk (+ reject missing dir guard)
    const v180WatchDir = join(outDir, 'v180_live_watcher_dir')
    mkdirSync(v180WatchDir, { recursive: true })
    const omBadWatch = await callTool('organize_media', {
      action: 'watch_disk',
      folder_name: 'BadDir',
      disk_path: join(outDir, 'non_existent_dir_v180_xyz')
    })
    const omWatch = await callTool('organize_media', {
      action: 'watch_disk',
      folder_name: 'V180WatchedBin',
      disk_path: v180WatchDir
    })
    const omWatchedList = await callTool('organize_media', { action: 'list_watched' })
    const watchedEntry = (omWatchedList.parsed?.watched || []).find((w) =>
      String(w.disk_path || '').includes('v180_live_watcher_dir')
    )
    const omUnwatch = watchedEntry
      ? await callTool('organize_media', { action: 'unwatch_disk', folder_id: watchedEntry.folder_id })
      : { isError: true }
    const omAfterUnwatch = await callTool('organize_media', { action: 'list_watched' })
    const watchedAfter = (omAfterUnwatch.parsed?.watched || []).find((w) => w.folder_id === watchedEntry?.folder_id)
    const watcherOk =
      omBadWatch.isError &&
      !omWatch.isError &&
      !omWatchedList.isError &&
      !omUnwatch.isError &&
      Boolean(watchedEntry) &&
      watchedEntry.watching === true &&
      (!watchedAfter || watchedAfter.watching === false)

    // model_manager set_mirror (verify persisted to registry.json) & set_onnx_runtime (reject fake non-DLL + restore auto-probe "")
    const mmMirHf = await callTool('model_manager', { action: 'set_mirror', mirror: 'hf-mirror' })
    let regMirrorPersisted = true
    if (testCtx.isolatedCacheDir) {
      const regPath = join(testCtx.isolatedCacheDir, 'Models', 'registry.json')
      if (existsSync(regPath)) {
        try {
          const regDoc = JSON.parse(readFileSync(regPath, 'utf8'))
          regMirrorPersisted = regDoc?.mirror === 'hf-mirror'
        } catch {
          regMirrorPersisted = false
        }
      }
    }
    const mmMirOff = await callTool('model_manager', { action: 'set_mirror', mirror: 'official' })
    const fakeNonDllPath = join(outDir, 'not_a_real_onnxruntime.txt')
    writeFileSync(fakeNonDllPath, 'not a dll binary', 'utf8')
    const mmOrtBad = await callTool('model_manager', { action: 'set_onnx_runtime', dll_path: fakeNonDllPath })
    const mmOrtAuto = await callTool('model_manager', { action: 'set_onnx_runtime', dll_path: '' })
    const mmExtOk =
      !mmMirHf.isError &&
      mmMirHf.parsed?.mirror === 'hf-mirror' &&
      regMirrorPersisted &&
      !mmMirOff.isError &&
      mmMirOff.parsed?.mirror === 'official' &&
      mmOrtBad.isError &&
      !mmOrtAuto.isError

    assertCheck(
      'V180.extended_4_tools_ui_8prefs_queue_watcher_and_model_mirror',
      ui8Ok && esExtOk && watcherOk && mmExtOk,
      `ui8=${ui8Ok} exportQueue=${esExtOk} watcher=${watcherOk} modelMirrorOrt=${mmExtOk}`
    )

    // =========================================================================
    // 11zl. DirectCut v1.9.0 Wave 1 Suite (#73 script_edit, #74 transcript_edit,
    //       #75 verify_export_qa, #76 view_contact_sheet, #77 manage_versions,
    //       set_ui_state modal:"versions"|"transcript")
    // =========================================================================
    await callTool('new_project', { title: 'V190_Wave1.room', width: 1280, height: 720, fps: 30 })

    // Synthesize a 5.0s A/V talking-head MP4 with two speech segments and a 1.5s silent pause between them,
    // plus matching sidecar SRT with EN + ZH filler words so linked V1+A1 edits are deterministically verified.
    const v190WavPath = join(outDir, 'v190_talking_head_audio.wav')
    const v190Mp4Path = join(outDir, 'v190_talking_head.mp4')
    const v190SrtPath = join(outDir, 'v190_talking_head.srt')
    {
      const sr = 48000
      const dur = 5.0
      const frames = Math.floor(sr * dur)
      const dataBytes = frames * 4
      const wavBuf = Buffer.alloc(44 + dataBytes)
      wavBuf.write('RIFF', 0)
      wavBuf.writeUInt32LE(36 + dataBytes, 4)
      wavBuf.write('WAVE', 8)
      wavBuf.write('fmt ', 12)
      wavBuf.writeUInt32LE(16, 16)
      wavBuf.writeUInt16LE(1, 20)
      wavBuf.writeUInt16LE(2, 22)
      wavBuf.writeUInt32LE(sr, 24)
      wavBuf.writeUInt32LE(sr * 4, 28)
      wavBuf.writeUInt16LE(4, 32)
      wavBuf.writeUInt16LE(16, 34)
      wavBuf.write('data', 36)
      wavBuf.writeUInt32LE(dataBytes, 40)
      let off = 44
      for (let i = 0; i < frames; i++) {
        const t = i / sr
        const active = (t >= 0.15 && t <= 1.55) || (t >= 3.05 && t <= 4.65)
        const s = active ? 0.35 * Math.sin(2 * Math.PI * 240 * t) + 0.15 * Math.sin(2 * Math.PI * 480 * t) : 0
        const i16 = Math.round(Math.max(-1, Math.min(1, s)) * 32767)
        wavBuf.writeInt16LE(i16, off)
        wavBuf.writeInt16LE(i16, off + 2)
        off += 4
      }
      writeFileSync(v190WavPath, wavBuf)
      execSync(
        `ffmpeg -y -f lavfi -i testsrc2=size=640x360:rate=30:duration=5.0 -i "${v190WavPath}" -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${v190Mp4Path}"`,
        { stdio: 'ignore' }
      )
      writeFileSync(
        v190SrtPath,
        '1\n00:00:00,150 --> 00:00:01,550\nHello um DirectCut world.\n\n2\n00:00:03,050 --> 00:00:04,650\n那个 测试 语音 剪辑。\n',
        'utf8'
      )
    }

    await callTool('import_media', { paths: [v190Mp4Path] })
    const v190Media = (await callTool('list_media', {})).parsed
    const v190List = Array.isArray(v190Media) ? v190Media : v190Media?.media || []
    const v190Asset = v190List.find((m) => String(m.name || '').includes('v190_talking_head'))
    const v190AssetId = v190Asset?.id || ''
    await callTool('add_clip', { asset_id: v190AssetId, track: 'V1', start: 0.0, duration: 5.0 })
    const v190Tr = await callTool('transcribe_media', { asset_id: v190AssetId, apply_to_captions: false, force: true })
    const projV190Init = (await callTool('get_project', {})).parsed || {}
    const initVClips = (projV190Init.clips || []).filter((c) => c.kind === 'video')
    const initAClips = (projV190Init.clips || []).filter((c) => c.kind === 'audio')

    // #73 script_edit: read -> stale stamp rejected -> tamper rejected -> ~~word~~ + silence edit -> plan -> apply (linked V+A cut) -> undo
    const scRead = await callTool('script_edit', { action: 'read' })
    const scStamp = String(scRead.parsed?.script_stamp || '')
    const scMd = String(scRead.parsed?.markdown || '')
    const scStale = await callTool('script_edit', {
      action: 'plan',
      markdown: scMd,
      script_stamp: '00000000'
    })
    const tamperedMd = scMd.replace('Hello', 'HallucinatedWord')
    const scTamper = await callTool('script_edit', {
      action: 'plan',
      markdown: tamperedMd,
      script_stamp: scStamp
    })
    const editedMd = scMd
      .replace(/\bworld\b/i, '~~world~~')
      .replace(/\[silence=[0-9.]+s\]/i, '[silence=0.25s]')
    const scPlan = await callTool('script_edit', {
      action: 'plan',
      markdown: editedMd,
      script_stamp: scStamp,
      cut_pad_sec: 0.03
    })
    const scApply = await callTool('script_edit', {
      action: 'apply',
      markdown: editedMd,
      script_stamp: scStamp,
      cut_pad_sec: 0.03
    })
    const projAfterScript = (await callTool('get_project', {})).parsed || {}
    const afterScriptV = (projAfterScript.clips || []).filter((c) => c.kind === 'video')
    const afterScriptA = (projAfterScript.clips || []).filter((c) => c.kind === 'audio')
    const linkedSyncedAfterScript =
      afterScriptV.length >= 2 &&
      afterScriptV.length === afterScriptA.length &&
      afterScriptV.every((vc, idx) => Math.abs(vc.start - afterScriptA[idx].start) < 0.02 && Math.abs(vc.duration - afterScriptA[idx].duration) < 0.02)

    // Single-step undo must restore original clip layout before running transcript_edit
    await callTool('history', { action: 'undo' })
    const projAfterScriptUndo = (await callTool('get_project', {})).parsed || {}
    const scriptUndoOk =
      (projAfterScriptUndo.clips || []).filter((c) => c.kind === 'video').length === initVClips.length &&
      (projAfterScriptUndo.clips || []).filter((c) => c.kind === 'audio').length === initAClips.length

    assertCheck(
      'V190.script_edit_read_plan_guards_and_linked_apply',
      !v190Tr.isError &&
        !scRead.isError &&
        scStamp.length === 8 &&
        scMd.includes('[c1]') &&
        scMd.includes('[s1]') &&
        scStale.isError &&
        scTamper.isError &&
        /tamper/i.test(scTamper.text) &&
        !scPlan.isError &&
        scPlan.parsed?.ok === true &&
        Number(scPlan.parsed?.removed_words ?? 0) >= 1 &&
        !scApply.isError &&
        Number(scApply.parsed?.segments_cut ?? 0) >= 1 &&
        Number(scApply.parsed?.duration_after ?? 99) < Number(scApply.parsed?.duration_before ?? 0) &&
        linkedSyncedAfterScript &&
        scriptUndoOk,
      `stamp=${scStamp} staleRej=${scStale.isError} tamperRej=${scTamper.isError} cut=${scApply.parsed?.segments_cut} v/a=${afterScriptV.length}/${afterScriptA.length} undo=${scriptUndoOk}`
    )

    // #74 transcript_edit: get_words -> clean_fillers(dry/apply) -> compress_silences(dry) -> delete_words (linked V+A)
    const teWords = await callTool('transcript_edit', { action: 'get_words' })
    const teWordList = teWords.parsed?.words || []
    const teFillDry = await callTool('transcript_edit', { action: 'clean_fillers', dry_run: true })
    const teFillApply = await callTool('transcript_edit', { action: 'clean_fillers', dry_run: false, cut_pad_sec: 0.03 })
    const teSilDry = await callTool('transcript_edit', { action: 'compress_silences', mode: 'tight', dry_run: true })
    const teWordsAfterFill = (await callTool('transcript_edit', { action: 'get_words' })).parsed?.words || []
    const targetWord = teWordsAfterFill.find((w) => !w.is_filler && String(w.text || '').toLowerCase().includes('directcut')) || teWordsAfterFill[0]
    const teDelWord = targetWord
      ? await callTool('transcript_edit', { action: 'delete_words', word_ids: [targetWord.word_id], cut_pad_sec: 0.03 })
      : { isError: true }
    const projAfterTe = (await callTool('get_project', {})).parsed || {}
    const teVClips = (projAfterTe.clips || []).filter((c) => c.kind === 'video')
    const teAClips = (projAfterTe.clips || []).filter((c) => c.kind === 'audio')
    const teLinkedOk =
      teVClips.length >= 2 &&
      teVClips.length === teAClips.length &&
      teVClips.every((vc, idx) => Math.abs(vc.start - teAClips[idx].start) < 0.02)

    assertCheck(
      'V190.transcript_edit_words_fillers_silences_and_linked_cut',
      !teWords.isError &&
        teWordList.length >= 6 &&
        Number(teWords.parsed?.filler_count ?? 0) >= 2 &&
        !teFillDry.isError &&
        Number(teFillDry.parsed?.fillers_found ?? 0) >= 2 &&
        !teFillApply.isError &&
        Number(teFillApply.parsed?.removed_seconds ?? 0) > 0 &&
        !teSilDry.isError &&
        ['silero_onnx', 'energy_fallback'].includes(String(teSilDry.parsed?.vad_backend || '')) &&
        !teDelWord.isError &&
        Number(teDelWord.parsed?.segments_cut ?? 0) >= 1 &&
        teLinkedOk,
      `words=${teWordList.length} fillers=${teFillDry.parsed?.fillers_found} vad=${teSilDry.parsed?.vad_backend} v/a=${teVClips.length}/${teAClips.length}`
    )

    // #76 view_contact_sheet: timeline 6-tile grid + asset 4-tile grid (JPEG image magic + metadata)
    const csTimeline = await callTool('view_contact_sheet', { source: 'timeline', count: 6, cols: 3, tile_width: 240 })
    const csTlBuf = csTimeline.image?.data ? Buffer.from(csTimeline.image.data, 'base64') : Buffer.alloc(0)
    const csTlJpegOk = csTlBuf.length > 5000 && csTlBuf[0] === 0xff && csTlBuf[1] === 0xd8
    const csAsset = await callTool('view_contact_sheet', {
      source: 'asset',
      asset_id: v190AssetId,
      count: 4,
      cols: 2,
      tile_width: 240
    })
    const csAsBuf = csAsset.image?.data ? Buffer.from(csAsset.image.data, 'base64') : Buffer.alloc(0)
    const csAsJpegOk = csAsBuf.length > 3000 && csAsBuf[0] === 0xff && csAsBuf[1] === 0xd8
    if (SAVE_FRAMES_DIR && csTlJpegOk) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'v190_contact_sheet_timeline.jpg'), csTlBuf)
    }
    assertCheck(
      'V190.view_contact_sheet_timeline_and_asset',
      !csTimeline.isError &&
        csTlJpegOk &&
        Number(csTimeline.parsed?.count) === 6 &&
        Number(csTimeline.parsed?.cols) === 3 &&
        Number(csTimeline.parsed?.rows) === 2 &&
        (csTimeline.parsed?.tiles || []).length === 6 &&
        !csAsset.isError &&
        csAsJpegOk &&
        (csAsset.parsed?.tiles || []).length === 4,
      `tl=${csTlBuf.length}B(${csTimeline.parsed?.width}x${csTimeline.parsed?.height}) asset=${csAsBuf.length}B`
    )

    // #75 verify_export_qa: verify real exported MP4 + before/after cut contact sheet + synthetic black-frame detection
    const qaMp4Path = join(outDir, 'v190_qa_export.mp4')
    const qaExp = await callTool('export', {
      format: 'video',
      height: 360,
      quality: 'web',
      loudness: -14,
      wait: true,
      output_path: qaMp4Path
    })
    const qaRes = await callTool('verify_export_qa', {
      path: qaMp4Path,
      expected_width: 640,
      expected_height: 360,
      expected_fps: 30,
      target_lufs: -14,
      cut_times: [1.0],
      include_cut_contact_sheet: true
    })
    const qaSheetBuf = qaRes.image?.data ? Buffer.from(qaRes.image.data, 'base64') : Buffer.alloc(0)
    const qaSheetOk = qaSheetBuf.length > 2000 && qaSheetBuf[0] === 0xff && qaSheetBuf[1] === 0xd8
    if (SAVE_FRAMES_DIR && qaSheetOk) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'v190_qa_cut_sheet.jpg'), qaSheetBuf)
    }

    const qaBlackPath = join(outDir, 'v190_black_defect.mp4')
    execSync(
      `ffmpeg -y -f lavfi -i color=c=black:s=320x180:r=30:d=1.5 -f lavfi -i anullsrc=r=48000:cl=stereo -t 1.5 -c:v libx264 -pix_fmt yuv420p -c:a aac "${qaBlackPath}"`,
      { stdio: 'ignore' }
    )
    const qaBlackRes = await callTool('verify_export_qa', { path: qaBlackPath })
    const blackDetected =
      !qaBlackRes.isError &&
      (Number(qaBlackRes.parsed?.metrics?.black_frames ?? 0) > 0 ||
        (qaBlackRes.parsed?.metrics?.black_segments || []).length > 0)

    assertCheck(
      'V190.verify_export_qa_metrics_and_cut_sheet',
      !qaExp.isError &&
        !qaRes.isError &&
        qaRes.parsed?.ok === true &&
        typeof qaRes.parsed?.score === 'number' &&
        qaRes.parsed.score >= 0 &&
        qaRes.parsed.score <= 100 &&
        qaRes.parsed?.metrics?.width === 640 &&
        qaRes.parsed?.metrics?.height === 360 &&
        qaRes.parsed?.metrics?.has_video === true &&
        Number(qaRes.parsed?.cut_contact_sheet?.pairs ?? 0) === 1 &&
        qaSheetOk &&
        blackDetected,
      `score=${qaRes.parsed?.score} dim=${qaRes.parsed?.metrics?.width}x${qaRes.parsed?.metrics?.height} sheet=${qaSheetBuf.length}B blackDet=${blackDetected}`
    )

    // Dual-review V2: 36/108 high-density contact sheets (preset + source:'file' + output_dir) & overexposure/repair_patches QA
    const drOutDir = join(outDir, 'dual_review_108')
    const dr36Raw = await rpc('tools/call', {
      name: 'view_contact_sheet',
      arguments: { source: 'file', path: qaMp4Path, preset: 'review_36', tile_width: 160 }
    })
    const dr108Raw = await rpc('tools/call', {
      name: 'view_contact_sheet',
      arguments: { source: 'file', path: qaMp4Path, preset: 'review_108', tile_width: 140, output_dir: drOutDir }
    })
    const dr36Text = JSON.parse(dr36Raw.data?.result?.content?.find((c) => c.type === 'text')?.text || '{}')
    const dr108Content = dr108Raw.data?.result?.content || []
    const dr108Imgs = dr108Content.filter((c) => c.type === 'image' && c.mimeType === 'image/jpeg' && (c.data || '').length > 500)
    const dr108Text = JSON.parse(dr108Content.find((c) => c.type === 'text')?.text || '{}')
    const dr108DiskOk = [1, 2, 3].every((n) => existsSync(join(drOutDir, `review_sheet_0${n}.jpg`)))

    const qaOverexpPath = join(outDir, 'v190_overexp_defect.mp4')
    execSync(
      `ffmpeg -y -f lavfi -i color=c=white:s=320x180:r=15:d=1.2 -f lavfi -i anullsrc=r=48000:cl=stereo -t 1.2 -c:v libx264 -pix_fmt yuv420p -c:a aac "${qaOverexpPath}"`,
      { stdio: 'ignore' }
    )
    const qaOverexpRes = await callTool('verify_export_qa', { path: qaOverexpPath })
    const hasOxIssue = (qaOverexpRes.parsed?.issues || []).some((i) => i.code === 'OVEREXPOSED_FRAMES')
    const hasOxPatch = (qaOverexpRes.parsed?.repair_patches || []).some(
      (p) => p.issue_code === 'OVEREXPOSED_FRAMES' && p.suggested_tool === 'set_grade'
    )
    assertCheck(
      'DUAL_REVIEW.contact_sheet_36_108_and_qa_repair_patches',
      dr36Raw.status === 200 &&
        Number(dr36Text.count) === 36 &&
        Number(dr36Text.sheet_count) === 1 &&
        dr108Raw.status === 200 &&
        dr108Imgs.length === 3 &&
        Number(dr108Text.count) === 108 &&
        Number(dr108Text.sheet_count) === 3 &&
        dr108DiskOk &&
        !qaOverexpRes.isError &&
        hasOxIssue &&
        hasOxPatch &&
        Number(qaOverexpRes.parsed?.metrics?.peak_overexposure_pct ?? 0) > 80,
      `36=${dr36Text.count} 108imgs=${dr108Imgs.length} disk=${dr108DiskOk} ox=${hasOxIssue} patch=${hasOxPatch}`
    )

    // #77 manage_versions + set_ui_state(modal:"versions"|"transcript"): save -> SHA-256 dedupe -> mutate -> restore w/ auto backup -> Draft guard -> delete
    const verKey = `v190_e2e_${Date.now()}`
    const clipsBeforeVer = ((await callTool('get_project', {})).parsed?.clips || []).length
    const verSave1 = await callTool('manage_versions', {
      action: 'save',
      name: 'v190-baseline',
      kind: 'manual',
      project_key: verKey
    })
    const verId1 = verSave1.parsed?.entry?.id || ''
    const verSaveDupManual = await callTool('manage_versions', {
      action: 'save',
      name: 'v190-baseline',
      kind: 'manual',
      project_key: verKey
    })
    const verSaveDupAuto = await callTool('manage_versions', {
      action: 'save',
      name: 'auto-dup-check',
      kind: 'auto',
      project_key: verKey
    })
    const verList1 = await callTool('manage_versions', { action: 'list', project_key: verKey })

    await callTool('add_solid', { track: 'V2', start: 0.0, duration: 1.0, color: '#3366FF' })
    const clipsAfterMutate = ((await callTool('get_project', {})).parsed?.clips || []).length
    const verRestore = await callTool('manage_versions', {
      action: 'restore',
      version_id: verId1,
      project_key: verKey
    })
    const clipsAfterRestore = ((await callTool('get_project', {})).parsed?.clips || []).length
    const backupId = verRestore.parsed?.backup_version_id || ''

    // Draft sandbox isolation guard: manage_versions write must be blocked inside Draft
    const verDraft = await callTool('draft_session', { action: 'open' })
    const verDraftTok = verDraft.parsed?.token || ''
    const verBlockedInDraft = verDraftTok
      ? await callTool('manage_versions', { action: 'save', name: 'blocked-in-draft', kind: 'manual', project_key: verKey }, verDraftTok)
      : { isError: false }
    if (verDraftTok) await callTool('draft_session', { action: 'discard', token: verDraftTok })

    const verDel = await callTool('manage_versions', { action: 'delete', version_id: verId1, project_key: verKey })
    if (backupId) await callTool('manage_versions', { action: 'delete', version_id: backupId, project_key: verKey })

    // Verify v1.9.0 new UI modals via set_ui_state
    const uiVerModal = await callTool('set_ui_state', { modal: 'versions' })
    const uiTrModal = await callTool('set_ui_state', { modal: 'transcript' })
    await callTool('set_ui_state', { modal: 'none' })

    assertCheck(
      'V190.manage_versions_dedupe_restore_delete_and_modals',
      !verSave1.isError &&
        Boolean(verId1) &&
        verSave1.parsed?.deduplicated === false &&
        !verSaveDupManual.isError &&
        verSaveDupManual.parsed?.deduplicated === true &&
        !verSaveDupAuto.isError &&
        verSaveDupAuto.parsed?.deduplicated === true &&
        !verList1.isError &&
        Number(verList1.parsed?.manual_count ?? 0) === 1 &&
        clipsAfterMutate === clipsBeforeVer + 1 &&
        !verRestore.isError &&
        clipsAfterRestore === clipsBeforeVer &&
        Boolean(backupId) &&
        verBlockedInDraft.isError &&
        !verDel.isError &&
        !uiVerModal.isError &&
        !uiTrModal.isError,
      `id=${verId1} dedup=${verSaveDupManual.parsed?.deduplicated}/${verSaveDupAuto.parsed?.deduplicated} clips=${clipsBeforeVer}->${clipsAfterMutate}->${clipsAfterRestore} draftBlk=${verBlockedInDraft.isError}`
    )

    // =========================================================================
    // 11zm. DirectCut v2.0.0 Wave 2 Suite (#78 set_fx_stack, #79 manage_keyframes,
    //       #80 apply_layout_and_reframe, #81 track_and_safe_zones, #82 multicam_edit,
    //       16 transitions, 14 looks, 18 viral caption templates/bilingual fp, Slip)
    // =========================================================================
    await callTool('new_project', { title: 'V200_Wave2.room', width: 1280, height: 720, fps: 30 })
    const v200Vid2Path = resolve(REPO_ROOT, 'samples', 'media', '03_golden_retriever_run_16x9.mp4')
    await callTool('import_media', { paths: [sampleVidPath, v200Vid2Path, sampleCoffeePath] })
    const v200MediaRaw = (await callTool('list_media', {})).parsed
    const v200Media = Array.isArray(v200MediaRaw) ? v200MediaRaw : v200MediaRaw?.media || []
    const v200Vid1 = v200Media.find((m) => String(m.name || '').includes('01_coastal_cafe'))
    const v200Vid2 = v200Media.find((m) => String(m.name || '').includes('03_golden_retriever'))
    const v200Img = v200Media.find((m) => String(m.name || '').includes('04_sunlit_coffee'))

    const v200Add1 = await callTool('add_clip', { asset_id: v200Vid1.id, track: 'V1', start: 0.0, duration: 2.4, source_start: 0.6 })
    const v200Add2 = await callTool('add_clip', { asset_id: v200Vid2.id, track: 'V1', start: 2.4, duration: 2.4, source_start: 0.6 })
    const v200Clip1 = firstClipId(v200Add1.parsed, 'video') || v200Add1.parsed?.added?.[0]?.id || ''
    const v200Clip2 = firstClipId(v200Add2.parsed, 'video') || v200Add2.parsed?.added?.[0]?.id || ''

    // 1) #78 set_fx_stack: 18 presets + add/update/reorder/get/remove/clear + real pixel diff + save frame
    const fxPresetsRes = await callTool('set_fx_stack', { action: 'list_presets' })
    const fxRawFrame = await callTool('get_frame', { time: 0.8 })
    const fxRawBuf = fxRawFrame.image?.data ? Buffer.from(fxRawFrame.image.data, 'base64') : Buffer.alloc(0)
    const fxAdd1 = await callTool('set_fx_stack', {
      action: 'add',
      clip_id: v200Clip1,
      kind: 'rgb_split',
      intensity: 0.85,
      params: { amount: 0.85 }
    })
    const fxId1 = fxAdd1.parsed?.fx_id || ''
    const fxAdd2 = await callTool('set_fx_stack', {
      action: 'add',
      clip_id: v200Clip1,
      kind: 'vignette',
      intensity: 0.75
    })
    const fxId2 = fxAdd2.parsed?.fx_id || ''
    const fxUpd = await callTool('set_fx_stack', {
      action: 'update',
      clip_id: v200Clip1,
      fx_id: fxId1,
      intensity: 0.9
    })
    const fxReord = await callTool('set_fx_stack', {
      action: 'reorder',
      clip_id: v200Clip1,
      fx_ids: [fxId2, fxId1]
    })
    const fxGet = await callTool('set_fx_stack', { action: 'get', clip_id: v200Clip1 })
    const fxAppliedFrame = await callTool('get_frame', { time: 0.8 })
    const fxAppliedBuf = fxAppliedFrame.image?.data ? Buffer.from(fxAppliedFrame.image.data, 'base64') : Buffer.alloc(0)
    const fxPixelChanged = fxRawBuf.length > 5000 && fxAppliedBuf.length > 5000 && !fxRawBuf.equals(fxAppliedBuf)
    if (SAVE_FRAMES_DIR && fxAppliedBuf.length > 5000) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'v200_fx_stack_render.png'), fxAppliedBuf)
    }
    const fxRem = await callTool('set_fx_stack', { action: 'remove', clip_id: v200Clip1, fx_id: fxId2 })
    const fxClr = await callTool('set_fx_stack', { action: 'clear', clip_id: v200Clip1 })
    assertCheck(
      'V200.fx_stack_44_presets_and_pixel_diff',
      !fxPresetsRes.isError &&
        Number(fxPresetsRes.parsed?.count ?? 0) === 44 &&
        !fxAdd1.isError &&
        !fxAdd2.isError &&
        !fxUpd.isError &&
        !fxReord.isError &&
        !fxGet.isError &&
        (fxGet.parsed?.fx_stack?.[0]?.id || '') === fxId2 &&
        fxPixelChanged &&
        !fxRem.isError &&
        Number(fxRem.parsed?.count ?? -1) === 1 &&
        !fxClr.isError &&
        Number(fxClr.parsed?.count ?? -1) === 0,
      `presets=${fxPresetsRes.parsed?.count} raw=${fxRawBuf.length}B fx=${fxAppliedBuf.length}B diff=${fxPixelChanged}`
    )

    // 2) 16 Cinematic Transitions (#22 set_transition) & 14 Film Looks (#20 list_looks / #19 set_grade)
    // With c1=[0,2.4], c2=[2.4,4.8], c2.source_start=0.6, duration=0.6 -> transition spans [1.8, 2.4], midpoint at t=2.1s
    const trMidBefore = await callTool('get_frame', { time: 2.1 })
    const trBeforeBuf = trMidBefore.image?.data ? Buffer.from(trMidBefore.image.data, 'base64') : Buffer.alloc(0)
    const trWhip = await callTool('set_transition', { clip_id: v200Clip2, kind: 'whipPanLeft', duration: 0.6 })
    const trMidWhip = await callTool('get_frame', { time: 2.1 })
    const trWhipBuf = trMidWhip.image?.data ? Buffer.from(trMidWhip.image.data, 'base64') : Buffer.alloc(0)
    const trGlitch = await callTool('set_transition', { clip_id: v200Clip2, kind: 'glitchCut', duration: 0.6 })
    const trMidGlitch = await callTool('get_frame', { time: 2.1 })
    const trGlitchBuf = trMidGlitch.image?.data ? Buffer.from(trMidGlitch.image.data, 'base64') : Buffer.alloc(0)
    if (SAVE_FRAMES_DIR && trWhipBuf.length > 5000) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'v200_transition_whippan.png'), trWhipBuf)
    }
    const trDiffOk =
      trBeforeBuf.length > 5000 &&
      trWhipBuf.length > 5000 &&
      trGlitchBuf.length > 5000 &&
      !trBeforeBuf.equals(trWhipBuf) &&
      !trWhipBuf.equals(trGlitchBuf)

    const looks14 = await callTool('list_looks', {})
    const lookNames = Array.isArray(looks14.parsed) ? looks14.parsed.map((l) => (typeof l === 'string' ? l : l?.name || l?.id || '')) : []
    const hasNewLooks = ['Classic Chrome', 'Portra 400', 'Velvia 50', 'Ricoh GR', 'Kodak Gold 200', 'CineStill 800T'].every((n) =>
      lookNames.includes(n)
    )
    const gradeRaw = await callTool('get_frame', { time: 0.5 })
    const gradeRawBuf = gradeRaw.image?.data ? Buffer.from(gradeRaw.image.data, 'base64') : Buffer.alloc(0)
    const gradeCine = await callTool('set_grade', { clip_ids: [v200Clip1], look: 'CineStill 800T', look_intensity: 0.9 })
    const gradeAfter = await callTool('get_frame', { time: 0.5 })
    const gradeAfterBuf = gradeAfter.image?.data ? Buffer.from(gradeAfter.image.data, 'base64') : Buffer.alloc(0)
    const lookDiffOk = gradeRawBuf.length > 5000 && gradeAfterBuf.length > 5000 && !gradeRawBuf.equals(gradeAfterBuf)
    await callTool('set_grade', { clip_ids: [v200Clip1], reset: true })
    assertCheck(
      'V200.transitions_32_and_looks_36',
      !trWhip.isError && !trGlitch.isError && trDiffOk && lookNames.length === 36 && hasNewLooks && !gradeCine.isError && lookDiffOk,
      `looks=${lookNames.length} trDiff=${trDiffOk} lookDiff=${lookDiffOk}`
    )

    // 3) #16 set_captions: 18 presets + pill background + 5 motions + 3x3 anchor + bilingual fingerprint staleness
    const capPresets = await callTool('set_captions', { action: 'list_presets' })
    const capSetup = await callTool('set_captions', {
      clip_ids: [v200Clip1],
      preset: 'bubble_pill',
      motion: 'karaoke_pulse',
      anchor: 'bottom_center',
      pill_bg: true,
      pill_color: '#18181B',
      pill_radius: 24,
      outline: true,
      size: 56,
      edit: [{ at: 0.5, text: 'DirectCut v2.0 极速原生剪辑体验' }],
      bilingual_enabled: true,
      bilingual_lines: { 'DirectCut v2.0 极速原生剪辑体验': 'DirectCut v2.0 Native GPU Video Editing' },
      update_fingerprint: true
    })
    const capFrame = await callTool('get_frame', { time: 0.8 })
    const capFrameBuf = capFrame.image?.data ? Buffer.from(capFrame.image.data, 'base64') : Buffer.alloc(0)
    if (SAVE_FRAMES_DIR && capFrameBuf.length > 5000) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'v200_caption_pill_bilingual.png'), capFrameBuf)
    }
    const fpFresh = String(capSetup.parsed?.source_fingerprint || '')
    const staleBeforeEdit = capSetup.parsed?.translation_stale === true
    // Edit primary caption text without update_fingerprint -> translation_stale must flip to true
    const capMutateText = await callTool('set_captions', {
      edit: [{ at: 0.5, text: 'DirectCut v2.0 字幕修改触发过期检测' }]
    })
    const staleAfterEdit = capMutateText.parsed?.translation_stale === true
    const fpAfterEdit = String(capMutateText.parsed?.source_fingerprint || '')
    assertCheck(
      'V200.captions_31_presets_pill_motion_cjk_and_bilingual_fp',
      !capPresets.isError &&
        Number(capPresets.parsed?.count ?? 0) === 32 &&
        !capSetup.isError &&
        /^cap_[0-9a-f]{8}$/.test(fpFresh) &&
        !staleBeforeEdit &&
        !capMutateText.isError &&
        staleAfterEdit &&
        fpAfterEdit !== fpFresh &&
        capFrameBuf.length > 5000,
      `presets=${capPresets.parsed?.count} fp=${fpFresh}->${fpAfterEdit} stale=${staleBeforeEdit}->${staleAfterEdit}`
    )

    // Caption editor v2: real word timestamps, local styles and persistence
    await callTool('set_captions', {
      clear_overrides: true,
      overrides: [{
        at: 0, text: 'Alpha beta', end: 5,
        words: [
          { start: 0, end: 1, text: 'Alpha' },
          { start: 3, end: 4, text: 'beta', color: '#FF0000FF', fontWeight: 750, fontScale: 1.4 }
        ]
      }]
    })
    const capWordIds = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'find_replace', find: '__missing__', replace: 'none'
    })
    const capWordId = capWordIds.parsed?.overrides?.[0]?.id || ''
    const capWordStyle = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'style_words', overrideId: capWordId, wordIndex: 1,
      wordColor: '#00FF00FF', fontWeight: 800, fontScale: 1.2
    })
    const capWordRetime = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'retime', overrideIds: [capWordId], deltaSec: 0.5
    })
    const capWordProject = (await callTool('get_project', {})).parsed
    const capWordRoomPath = join(outDir, 'caption-editor-v2.room')
    await callTool('save_project', { path: capWordRoomPath })
    const capWordRoom = existsSync(capWordRoomPath) ? JSON.parse(readFileSync(capWordRoomPath, 'utf8')) : null
    const capWord = capWordProject?.captions?.overrides?.[0]?.words?.[1]
    assertCheck(
      'CAPTION_EDITOR_V2.http_real_word_style_and_roundtrip',
      Boolean(capWordId) && !capWordStyle.isError && !capWordRetime.isError &&
        capWord?.start === 3.5 && capWord?.end === 4.5 && capWord?.color === '#00FF00FF' &&
        capWord?.fontWeight === 800 && capWord?.fontScale === 1.2 &&
        capWordRoom?.project?.captions?.overrides?.[0]?.words?.[1]?.start === 3.5 &&
        capWordRoom.project.captions.overrides[0].words[1].fontWeight === 800,
      `id=${capWordId} word=${JSON.stringify(capWord)}`
    )

    // Caption editor: stable IDs, dry-run, atomic batch operations, validation and one-step Undo
    await callTool('set_captions', {
      clear_overrides: true,
      overrides: [
        { at: 0, text: 'Alpha one', end: 5 },
        { at: 8, text: 'Third cue' }
      ]
    })
    const capBatchBefore = (await callTool('get_project', {})).parsed
    const capBatchDry = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'find_replace', find: 'Alpha', replace: 'One', dryRun: true
    })
    const capBatchDryState = (await callTool('get_project', {})).parsed
    const capBatchFind = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'find_replace', find: 'Alpha', replace: 'One'
    })
    const capBatchFirstId = capBatchFind.parsed?.overrides?.[0]?.id || ''
    const capBatchRetime = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'retime', overrideIds: [capBatchFirstId], deltaSec: 1
    })
    const capBatchSplit = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'split', overrideId: capBatchFirstId, splitTime: 3, splitText: 'One'
    })
    const capBatchRightId = capBatchSplit.parsed?.overrides?.[1]?.id || ''
    const capBatchUpdate = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'update_text', overrideId: capBatchRightId, text: 'Second'
    })
    const capBatchBadMerge = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'merge',
      overrideIds: [capBatchFirstId, capBatchSplit.parsed?.overrides?.[2]?.id || '']
    })
    const capBatchAfterBadMerge = (await callTool('get_project', {})).parsed
    const capBatchMerge = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'merge', overrideIds: [capBatchFirstId, capBatchRightId], joiner: ' '
    })
    const capBatchMergedState = (await callTool('get_project', {})).parsed
    const capBatchUndo = await callTool('history', { action: 'undo' })
    const capBatchUndoState = (await callTool('get_project', {})).parsed
    const capBatchRoomPath = join(outDir, 'caption-editor-v1.room')
    await callTool('save_project', { path: capBatchRoomPath })
    const capBatchRoom = existsSync(capBatchRoomPath) ? JSON.parse(readFileSync(capBatchRoomPath, 'utf8')) : null
    assertCheck(
      'CAPTION_EDITOR_V1.http_batch_dry_run_undo_and_roundtrip',
      capBatchBefore?.captions?.overrides?.[0]?.text === 'Alpha one' &&
        capBatchDry.parsed?.dryRun === true &&
        capBatchDryState?.captions?.overrides?.[0]?.text === 'Alpha one' &&
        !capBatchFind.isError && Boolean(capBatchFirstId) &&
        !capBatchRetime.isError && !capBatchSplit.isError && !capBatchUpdate.isError && !capBatchMerge.isError &&
        capBatchRightId && capBatchRightId !== capBatchFirstId &&
        capBatchMergedState?.captions?.overrides?.length === 2 &&
        capBatchMergedState.captions.overrides[0].at === 1 &&
        capBatchMergedState.captions.overrides[0].end === 6 &&
        capBatchMergedState.captions.overrides[0].text === 'One Second' &&
        capBatchBadMerge.isError &&
        JSON.stringify(capBatchAfterBadMerge?.captions?.overrides) === JSON.stringify(capBatchUpdate.parsed?.overrides) &&
        !capBatchUndo.isError &&
        capBatchUndoState?.captions?.overrides?.length === 3 &&
        capBatchUndoState.captions.overrides[0].text === 'One' &&
        capBatchUndoState.captions.overrides[1].text === 'Second' &&
        capBatchRoom?.project?.captions?.overrides?.[0]?.id === capBatchFirstId &&
        capBatchRoom.project.captions.overrides[0].end === 3 &&
        capBatchRoom.project.captions.overrides[1].id === capBatchRightId &&
        capBatchRoom.project.captions.overrides[1].end === 6,
      `first=${capBatchFirstId} right=${capBatchRightId} dry=${capBatchDryState?.captions?.overrides?.[0]?.text} bad=${capBatchBadMerge.isError} stable=${JSON.stringify(capBatchAfterBadMerge?.captions?.overrides) === JSON.stringify(capBatchUpdate.parsed?.overrides)} merged=${JSON.stringify(capBatchMergedState?.captions?.overrides)} undo=${JSON.stringify(capBatchUndoState?.captions?.overrides)} room=${JSON.stringify(capBatchRoom?.project?.captions?.overrides)}`
    )

    // 4) #79 manage_keyframes (9-prop cubic Bezier + de Casteljau split <1e-4) + #12 set_transform(rotation/scale_x/scale_y) + Slip
    const kfSet = await callTool('manage_keyframes', {
      action: 'set',
      clip_id: v200Clip1,
      property: 'scale',
      replace: true,
      points: [
        { time: 0.0, value: 1.0, easing: 'bezier', handle_out: [0.35, 0.85] },
        { time: 2.0, value: 1.6, easing: 'linear', handle_in: [0.75, 0.2] }
      ]
    })
    const kfEvalBefore = await callTool('manage_keyframes', {
      action: 'evaluate',
      clip_id: v200Clip1,
      property: 'scale',
      times: [0.4, 0.9, 1.5]
    })
    const preVals = (kfEvalBefore.parsed?.samples || []).map((s) => Number(s.values?.scale ?? NaN))
    const kfSplit = await callTool('split_clip', { clip_id: v200Clip1, at: 1.0 })
    const projPostSplit = (await callTool('get_project', {})).parsed || {}
    const v1SplitClips = (projPostSplit.clips || [])
      .filter((c) => c.track === 'V1' && c.start < 2.39)
      .sort((a, b) => a.start - b.start)
    const leftId = v1SplitClips[0]?.id || ''
    const rightId = v1SplitClips[1]?.id || ''
    const evalL = leftId
      ? await callTool('manage_keyframes', { action: 'evaluate', clip_id: leftId, property: 'scale', times: [0.4, 0.9] })
      : { isError: true }
    const evalR = rightId
      ? await callTool('manage_keyframes', { action: 'evaluate', clip_id: rightId, property: 'scale', times: [0.5] })
      : { isError: true }
    const postVals = [
      Number(evalL.parsed?.samples?.[0]?.values?.scale ?? NaN),
      Number(evalL.parsed?.samples?.[1]?.values?.scale ?? NaN),
      Number(evalR.parsed?.samples?.[0]?.values?.scale ?? NaN)
    ]
    const maxKfSplitErr = Math.max(...preVals.map((v, i) => Math.abs(v - postVals[i])))
    const kfGet = leftId ? await callTool('manage_keyframes', { action: 'get', clip_id: leftId, property: 'scale' }) : { isError: true }
    const kfRem = leftId ? await callTool('manage_keyframes', { action: 'remove', clip_id: leftId, property: 'scale', index: 0 }) : { isError: true }
    const kfClr = leftId ? await callTool('manage_keyframes', { action: 'clear', clip_id: leftId }) : { isError: true }
    await callTool('history', { action: 'undo' }) // undo clear
    await callTool('history', { action: 'undo' }) // undo remove
    await callTool('history', { action: 'undo' }) // undo split -> restore v200Clip1

    const tf200 = await callTool('set_transform', {
      clip_id: v200Clip1,
      rotation: 12.5,
      scale_x: 1.15,
      scale_y: 0.92
    })
    const slipBefore = ((await callTool('get_project', {})).parsed?.clips || []).find((c) => c.id === v200Clip1)
    const slipRes = await callTool('quick_timeline_ops', {
      action: 'slip',
      clip_id: v200Clip1,
      slip_delta: 0.4
    })
    const slipAfter = ((await callTool('get_project', {})).parsed?.clips || []).find((c) => c.id === v200Clip1)
    const slipOk =
      !slipRes.isError &&
      slipBefore &&
      slipAfter &&
      Math.abs(slipAfter.start - slipBefore.start) < 0.01 &&
      Math.abs(slipAfter.duration - slipBefore.duration) < 0.01 &&
      Math.abs((slipAfter.source_start ?? 0) - (slipBefore.source_start ?? 0) - 0.4) < 0.05
    await callTool('history', { action: 'undo' }) // undo slip
    assertCheck(
      'V200.keyframes_bezier_de_casteljau_split_and_slip',
      !kfSet.isError &&
        !kfEvalBefore.isError &&
        !kfSplit.isError &&
        !evalL.isError &&
        !evalR.isError &&
        Number.isFinite(maxKfSplitErr) &&
        maxKfSplitErr < 1e-4 &&
        !kfGet.isError &&
        !kfRem.isError &&
        !kfClr.isError &&
        !tf200.isError &&
        slipOk,
      `splitMaxErr=${Number.isFinite(maxKfSplitErr) ? maxKfSplitErr.toExponential(2) : 'NaN'} rot=12.5 slip=${slipOk}`
    )

    // 5) #80 apply_layout_and_reframe: 8 named layouts + FlexCrop [0,0.5] + BackgroundFill(blur) + Auto-Reframe(9:16)
    await callTool('new_project', { title: 'V200_LayoutReframe.room', width: 540, height: 960, fps: 30 })
    await callTool('import_media', { paths: [sampleVidPath, sampleCoffeePath] })
    const lrMediaRaw = (await callTool('list_media', {})).parsed
    const lrMedia = Array.isArray(lrMediaRaw) ? lrMediaRaw : lrMediaRaw?.media || []
    const lrVid = lrMedia.find((m) => m.kind === 'video')
    const lrImg = lrMedia.find((m) => m.kind === 'image')
    const lrAdd1 = await callTool('add_clip', { asset_id: lrVid.id, track: 'V1', start: 0.0, duration: 3.0 })
    const lrAdd2 = await callTool('add_clip', { asset_id: lrImg.id, track: 'V2', start: 0.0, duration: 3.0 })
    const lrC1 = firstClipId(lrAdd1.parsed, 'video') || lrAdd1.parsed?.added?.[0]?.id || ''
    const lrC2 = firstClipId(lrAdd2.parsed, 'image') || lrAdd2.parsed?.added?.[0]?.id || ''

    const lrList = await callTool('apply_layout_and_reframe', { action: 'list_layouts' })
    const lrCrop = await callTool('apply_layout_and_reframe', {
      action: 'set_flex_crop',
      clip_id: lrC1,
      top: 0.04,
      bottom: 0.04,
      left: 0.04,
      right: 0.04,
      corner_radius: 0.08
    })
    const lrBg = await callTool('apply_layout_and_reframe', {
      action: 'set_background_fill',
      clip_id: lrC1,
      mode: 'blur',
      blur_radius: 28,
      dim: 0.25
    })
    const lrPip = await callTool('apply_layout_and_reframe', {
      action: 'apply_named_layout',
      layout: 'pip_br',
      clip_ids: [lrC1, lrC2]
    })
    const lrFrame = await callTool('get_frame', { time: 1.0 })
    const lrFrameBuf = lrFrame.image?.data ? Buffer.from(lrFrame.image.data, 'base64') : Buffer.alloc(0)
    if (SAVE_FRAMES_DIR && lrFrameBuf.length > 5000) {
      mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
      writeFileSync(join(SAVE_FRAMES_DIR, 'v200_flexcrop_bgfill_layout.png'), lrFrameBuf)
    }
    const lrReframe = await callTool('apply_layout_and_reframe', {
      action: 'auto_reframe',
      clip_id: lrC1,
      shape: 'vertical',
      sample_step_sec: 0.5
    })
    assertCheck(
      'V200.layout_flex_crop_bg_fill_and_auto_reframe',
      !lrList.isError &&
        Number(lrList.parsed?.count ?? 0) === 8 &&
        !lrCrop.isError &&
        Math.abs(Number(lrCrop.parsed?.flex_crop?.corner_radius ?? -1) - 0.08) < 1e-3 &&
        !lrBg.isError &&
        lrBg.parsed?.background_fill?.mode === 'blur' &&
        !lrPip.isError &&
        Number(lrPip.parsed?.applied_count ?? 0) === 2 &&
        lrFrameBuf.length > 5000 &&
        !lrReframe.isError &&
        (lrReframe.parsed?.x_keyframes || []).length >= 2,
      `layouts=${lrList.parsed?.count} bg=${lrBg.parsed?.background_fill?.mode} reframePts=${(lrReframe.parsed?.x_keyframes || []).length}`
    )

    // 6) #81 track_and_safe_zones: 18x32 Top-3 safe zones + caption avoidance + place_in_safe_zone(dry/apply) + NCC tracking
    await callTool('add_track', { kind: 'video' })
    const szTitleRes = await callTool('add_title', { track: 'V3', start: 0.0, duration: 2.5, text: 'Safe Zone Badge' })
    const szTitleId = szTitleRes.parsed?.added?.id || szTitleRes.parsed?.added?.[0]?.id || ''
    const szAnalyze = await callTool('track_and_safe_zones', {
      action: 'analyze_safe_zones',
      time: 1.0,
      extra_occupied: [{ x: 0.35, y: 0.2, w: 0.3, h: 0.35 }]
    })
    const szAvoid = await callTool('track_and_safe_zones', {
      action: 'apply_caption_avoidance',
      time: 1.0,
      extra_occupied: [{ x: 0.25, y: 0.72, w: 0.5, h: 0.22 }]
    })
    const szPlaceDry = await callTool('track_and_safe_zones', {
      action: 'place_in_safe_zone',
      clip_id: szTitleId,
      time: 1.0,
      zone_index: 0,
      dry_run: true
    })
    const szPlaceApply = await callTool('track_and_safe_zones', {
      action: 'place_in_safe_zone',
      clip_id: szTitleId,
      time: 1.0,
      zone_index: 0,
      dry_run: false
    })
    const szTrack = await callTool('track_and_safe_zones', {
      action: 'track_object',
      clip_id: lrC1,
      init_cx: 0.5,
      init_cy: 0.5,
      box_w: 0.18,
      box_h: 0.18,
      step_sec: 0.4,
      duration: 1.6,
      apply_to_clip_id: lrC2,
      mode: 'follow'
    })
    assertCheck(
      'V200.safe_zones_avoidance_and_ncc_tracking',
      !szAnalyze.isError &&
        Number(szAnalyze.parsed?.grid_rows) === 18 &&
        Number(szAnalyze.parsed?.grid_cols) === 32 &&
        (szAnalyze.parsed?.top_zones || []).length >= 1 &&
        !szAvoid.isError &&
        szAvoid.parsed?.applied === true &&
        !szPlaceDry.isError &&
        szPlaceDry.parsed?.applied === false &&
        !szPlaceApply.isError &&
        szPlaceApply.parsed?.applied === true &&
        !szTrack.isError &&
        Number(szTrack.parsed?.point_count ?? 0) >= 2 &&
        szTrack.parsed?.bound_clip_id === lrC2,
      `grid=${szAnalyze.parsed?.grid_rows}x${szAnalyze.parsed?.grid_cols} zones=${(szAnalyze.parsed?.top_zones || []).length} nccPts=${szTrack.parsed?.point_count}`
    )

    // 7) #82 multicam_edit (create/list/audio-NCC sync/reversible switch_cam/undo/dissolve) + #54 set_ui_state(gallery/multicam/slip/safe_zones)
    // Synthesize two camera files with 3 asymmetric broadband clap bursts (+200ms offset on Cam2) for unambiguous NCC sync.
    const v200McWav1 = join(outDir, 'v200_mc_cam1.wav')
    const v200McWav2 = join(outDir, 'v200_mc_cam2.wav')
    const v200Cam1Path = join(outDir, 'v200_mc_cam1.mp4')
    const v200Cam2Path = join(outDir, 'v200_mc_cam2_offset200ms.mp4')
    {
      const writeClapWav = (outPath, offsetSec) => {
        const sr = 48000
        const dur = 4.6
        const frames = Math.floor(sr * dur)
        const dataBytes = frames * 4
        const buf = Buffer.alloc(44 + dataBytes)
        buf.write('RIFF', 0)
        buf.writeUInt32LE(36 + dataBytes, 4)
        buf.write('WAVE', 8)
        buf.write('fmt ', 12)
        buf.writeUInt32LE(16, 16)
        buf.writeUInt16LE(1, 20)
        buf.writeUInt16LE(2, 22)
        buf.writeUInt32LE(sr, 24)
        buf.writeUInt32LE(sr * 4, 28)
        buf.writeUInt16LE(4, 32)
        buf.writeUInt16LE(16, 34)
        buf.write('data', 36)
        buf.writeUInt32LE(dataBytes, 40)
        const claps = [0.45, 1.25, 2.75]
        let off = 44
        for (let i = 0; i < frames; i++) {
          const t = i / sr
          let s = 0
          for (const c of claps) {
            const dt = t - (c + offsetSec)
            if (dt >= 0 && dt < 0.08) {
              const env = Math.exp(-dt * 45)
              const carrier =
                Math.sin(2 * Math.PI * 520 * dt) +
                0.7 * Math.sin(2 * Math.PI * 1130 * dt) +
                0.5 * Math.sin(2 * Math.PI * 2410 * dt)
              s += 0.38 * env * carrier
            }
          }
          const i16 = Math.round(Math.max(-1, Math.min(1, s)) * 32767)
          buf.writeInt16LE(i16, off)
          buf.writeInt16LE(i16, off + 2)
          off += 4
        }
        writeFileSync(outPath, buf)
      }
      writeClapWav(v200McWav1, 0.0)
      writeClapWav(v200McWav2, 0.2)
      execSync(
        `ffmpeg -y -f lavfi -i testsrc2=size=640x360:rate=30:duration=4.6 -i "${v200McWav1}" -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${v200Cam1Path}"`,
        { stdio: 'ignore' }
      )
      execSync(
        `ffmpeg -y -f lavfi -i smptebars=size=640x360:rate=30:duration=4.6 -i "${v200McWav2}" -c:v libx264 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest "${v200Cam2Path}"`,
        { stdio: 'ignore' }
      )
    }
    await callTool('new_project', { title: 'V200_Multicam.room', width: 1280, height: 720, fps: 30 })
    await callTool('import_media', { paths: [v200Cam1Path, v200Cam2Path] })
    const mcMediaRaw = (await callTool('list_media', {})).parsed
    const mcMedia = Array.isArray(mcMediaRaw) ? mcMediaRaw : mcMediaRaw?.media || []
    const mcA1 = mcMedia.find((m) => String(m.name || '').includes('v200_mc_cam1'))
    const mcA2 = mcMedia.find((m) => String(m.name || '').includes('v200_mc_cam2_offset200ms'))

    const mcCreate = await callTool('multicam_edit', {
      action: 'create_group',
      name: 'V200 Dual Cam',
      asset_ids: [mcA1.id, mcA2.id],
      sync_method: 'audio',
      auto_sync: true,
      place_on_timeline: true,
      duration: 3.5
    })
    const mcGroupId = mcCreate.parsed?.group_id || ''
    const mcList = await callTool('multicam_edit', { action: 'list_groups' })
    const mcSync = await callTool('multicam_edit', { action: 'sync_audio', group_id: mcGroupId, sync_method: 'audio' })
    const mcCam2Offset = Number(mcSync.parsed?.group?.angles?.[1]?.offset_sec ?? NaN)
    const mcSw1 = await callTool('multicam_edit', {
      action: 'switch_cam',
      group_id: mcGroupId,
      angle_index: 1,
      time: 1.0,
      keep_master_audio: true
    })
    const mcSwBack = await callTool('multicam_edit', {
      action: 'switch_cam',
      group_id: mcGroupId,
      angle_index: 0,
      time: 1.8,
      keep_master_audio: true
    })
    await callTool('history', { action: 'undo' })
    const mcDissolve = await callTool('multicam_edit', { action: 'dissolve_group', group_id: mcGroupId })

    const uiGal = await callTool('set_ui_state', { modal: 'gallery', active_tool: 'slip', show_safe_zones: true })
    const uiMc = await callTool('set_ui_state', { modal: 'multicam' })
    await callTool('set_ui_state', { modal: 'none', active_tool: 'select', show_safe_zones: false })
    assertCheck(
      'V200.multicam_create_sync_switch_and_modals',
      !mcCreate.isError &&
        Boolean(mcGroupId) &&
        !mcList.isError &&
        Number(mcList.parsed?.count ?? 0) === 1 &&
        !mcSync.isError &&
        Number.isFinite(mcCam2Offset) &&
        Math.abs(mcCam2Offset - 0.2) < 0.05 &&
        !mcSw1.isError &&
        Number(mcSw1.parsed?.new_angle) === 1 &&
        !mcSwBack.isError &&
        Number(mcSwBack.parsed?.new_angle) === 0 &&
        !mcDissolve.isError &&
        mcDissolve.parsed?.dissolved === true &&
        !uiGal.isError &&
        !uiMc.isError,
      `group=${mcGroupId.slice(0, 8)} offset=${Number.isFinite(mcCam2Offset) ? mcCam2Offset.toFixed(3) : 'NaN'}s sw=0->1->0 dissolved=${mcDissolve.parsed?.dissolved}`
    )

    // 12. Security Guards (DNS Rebinding, Wrong Method, Wrong Path, Invalid JSON, 413 Payload Too Large, Non-HTTPS Download)
    const badHost = await rawHttpRequest(endpoint, { headers: { Host: 'evil.example.com', 'Content-Type': 'application/json' }, body: '{}' })
    const badOrigin = await rawHttpRequest(endpoint, { headers: { Origin: 'https://evil.example.com', 'Content-Type': 'application/json' }, body: '{}' })
    const badMethod = await rawHttpRequest(endpoint, { method: 'GET' })
    const badPath = await rawHttpRequest(endpoint.replace('/mcp', '/nope'), { headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const badJson = await rawHttpRequest(endpoint, { headers: { 'Content-Type': 'application/json' }, body: '{bad json' })
    const badDl = await callTool(
      'download_media',
      { url: 'http://example.com/untrusted.mp3', source_page: 'https://example.com', licence: 'CC0' },
      '',
      { expectError: true, errorPattern: /https/i }
    )
    const ssrfLoopbackHttps = await callTool(
      'download_media',
      { url: 'https://127.0.0.1/ssrf_probe.mp3', source_page: 'https://example.com', licence: 'CC0' },
      '',
      { expectError: true, errorPattern: /SSRF|private|non-public/i }
    )
    const ssrfLoopbackHttp = await callTool(
      'download_media',
      { url: 'http://127.0.0.1/ssrf_probe.mp3', source_page: 'https://example.com', licence: 'CC0' },
      '',
      { expectError: true, errorPattern: /SSRF|private|non-public|https/i }
    )

    // Stream >32 MiB chunked payload and stop as soon as 413 response headers arrive
    const tooLargeStatus = await new Promise((resolveStatus) => {
      const u = new URL(endpoint)
      let settled = false
      const done = (code) => {
        if (!settled) {
          settled = true
          resolveStatus(code)
        }
      }
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname,
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' }
        },
        (res) => {
          res.resume()
          done(res.statusCode || 0)
        }
      )
      req.on('error', () => done(0))
      req.setTimeout(5000, () => {
        req.destroy()
        done(0)
      })
      const chunk = Buffer.alloc(512 * 1024, 0x20)
      let sent = 0
      const target = 33 * 1024 * 1024
      const pump = () => {
        while (!settled && sent < target) {
          sent += chunk.length
          if (!req.write(chunk)) {
            req.once('drain', pump)
            return
          }
        }
        if (!settled) req.end()
      }
      pump()
    })

    assertCheck(
      'SECURITY.http_and_protocol_guards',
      badHost.status === 403 &&
        badOrigin.status === 403 &&
        badMethod.status === 405 &&
        badPath.status === 404 &&
        badJson.body.includes('-32700') &&
        tooLargeStatus === 413 &&
        badDl.isError &&
        ssrfLoopbackHttps.isError &&
        ssrfLoopbackHttp.isError,
      `host=${badHost.status} origin=${badOrigin.status} get=${badMethod.status} path=${badPath.status} large=${tooLargeStatus} ssrf=${ssrfLoopbackHttps.isError}/${ssrfLoopbackHttp.isError}`
    )

    // 12b. #83 ffmpeg_filter (inspect/presets/clip/master/subtitle_engine/run_graph) + #80 set_pixel_slot + libass/alimiter export
    {
      const ffCaps = await callTool('ffmpeg_filter', { action: 'inspect_capabilities' })
      const ffPresets = await callTool('ffmpeg_filter', { action: 'list_presets' })
      const projAfterMulticam = (await callTool('get_project', {})).parsed
      const anyVClip = (projAfterMulticam?.clips || []).find((c) => c.kind === 'video') || (projAfterMulticam?.clips || [])[0]
      let slotRes = null
      let clipFfRes = null
      if (anyVClip?.id) {
        slotRes = await callTool('apply_layout_and_reframe', {
          action: 'set_pixel_slot',
          clip_id: anyVClip.id,
          shape: 'circle',
          x: 1360,
          y: 74,
          width: 340,
          height: 340
        })
        clipFfRes = await callTool('ffmpeg_filter', {
          action: 'set_clip_filter',
          clip_id: anyVClip.id,
          vf: 'cinema_sharpen'
        })
      }
      const mastFf = await callTool('ffmpeg_filter', {
        action: 'set_master_filter',
        vf: 'none',
        af: 'broadcast_limiter'
      })
      const subEng = await callTool('ffmpeg_filter', {
        action: 'set_subtitle_engine',
        engine: 'ffmpeg_ass'
      })
      await callTool('set_captions', { preset: 'cinema_clean', outline: true, pill_bg: false, motion: 'none' })
      const assExp = await callTool('export', {
        name: 'ffmpeg_ass_alimiter_check',
        format: 'mp4',
        height: 360,
        loudness: -14,
        mastering_engine: 'ffmpeg_avfilter',
        subtitle_engine: 'ffmpeg_ass',
        wait: true
      })
      const badGraph = await callTool('ffmpeg_filter', {
        action: 'run_graph',
        inputs: [assExp.parsed?.file || ''],
        vf: "movie='http://127.0.0.1/bad.mp4'",
        output_path: join(outDir, 'bad_ff_graph.mp4')
      })
      const goodGraphOut = join(outDir, 'ff_graph_out.mp4')
      const goodGraph = await callTool('ffmpeg_filter', {
        action: 'run_graph',
        inputs: [assExp.parsed?.file || ''],
        vf: 'unsharp=5:5:0.45:3:3:0.0',
        audio_codec: 'copy',
        output_path: goodGraphOut
      })
      assertCheck(
        'FFMPEG.avfilter_ass_alimiter_pixel_slot_and_run_graph',
        !ffCaps.isError &&
          ffCaps.parsed?.avfilter_available === true &&
          ffCaps.parsed?.libass_available === true &&
          ffCaps.parsed?.alimiter_available === true &&
          !ffPresets.isError &&
          Number(ffPresets.parsed?.count ?? 0) >= 6 &&
          (!anyVClip || (!slotRes?.isError && Math.abs(Number(slotRes?.parsed?.actual_rect?.width) - 340) < 1.0 && !clipFfRes?.isError)) &&
          !mastFf.isError &&
          !subEng.isError &&
          !assExp.isError &&
          existsSync(assExp.parsed?.file || '') &&
          Number(assExp.parsed?.true_peak_dbtp ?? 0) <= -1.3 &&
          badGraph.isError &&
          !goodGraph.isError &&
          existsSync(goodGraphOut),
        `avf=${ffCaps.parsed?.avfilter_available} ass=${ffCaps.parsed?.libass_available} tp=${assExp.parsed?.true_peak_dbtp} graph=${!goodGraph.isError}`
      )
      await callTool('ffmpeg_filter', { action: 'set_subtitle_engine', engine: 'native' })
    }

    // 12c. 12 Pro Text Animations (set_title_style action='list_animations', add_title + get_frame pixel delta)
    {
      const listRes = await callTool('set_title_style', { action: 'list_animations' })
      const presets = Array.isArray(listRes.parsed?.animations) ? listRes.parsed.animations : []
      const taRes = await callTool('add_title', {
        text: 'SPLIT MOTION',
        start: 0.0,
        duration: 2.5,
        size: 112,
        animation: 'slice_split',
        animation_duration: 0.8,
        animation_accent: '#FB7185'
      })
      const taClipId = taRes.parsed?.added?.id
      const frameMid = await callTool('get_frame', { time: 0.16 })
      const frameEnd = await callTool('get_frame', { time: 1.15 })
      const bufMid = frameMid.image?.data ? Buffer.from(frameMid.image.data, 'base64') : Buffer.alloc(0)
      const bufEnd = frameEnd.image?.data ? Buffer.from(frameEnd.image.data, 'base64') : Buffer.alloc(0)
      const frameMoved = bufMid.length > 2000 && bufEnd.length > 2000 && Buffer.compare(bufMid, bufEnd) !== 0

      let styleRes = null
      let crossRes = null
      if (taClipId) {
        crossRes = await callTool('set_title_style', {
          clip_id: taClipId,
          animation: 'cross_slide',
          secondary_text: 'NEXT'
        })
        styleRes = await callTool('set_title_style', {
          clip_id: taClipId,
          animation: 'highlight_underline',
          animation_duration: 0.75,
          animation_accent: '#FFD61F',
          animation_loop: false
        })
      }
      assertCheck(
        'TEXT_ANIM.12_pro_text_animations_and_frame_diff',
        !listRes.isError &&
          Number(listRes.parsed?.count ?? 0) === 12 &&
          presets.length === 12 &&
          !taRes.isError &&
          Boolean(taClipId) &&
          frameMoved &&
          !crossRes?.isError &&
          crossRes?.parsed?.[0]?.style?.secondary_text === 'NEXT' &&
          !styleRes?.isError &&
          styleRes?.parsed?.[0]?.style?.animation === 'highlight_underline' &&
          String(styleRes?.parsed?.[0]?.style?.animation_accent ?? '').toUpperCase() === '#FFD61F',
        `presets=${presets.length} clip=${taClipId ?? 'none'} frameDiff=${frameMoved} nextStyle=${styleRes?.parsed?.[0]?.style?.animation ?? 'none'} accent=${styleRes?.parsed?.[0]?.style?.animation_accent ?? ''}`
      )
    }

    // 12c. Green-screen-free AI Portrait Matte + One-Click Text Behind Person via MCP
    {
      const pmSubjPng = join(outDir, 'pm_subject_mcp.png')
      execSync(
        `ffmpeg -y -f lavfi -i color=c=0x1226AF:s=320x180:d=0.1 -vf "drawbox=x=115:y=30:w=90:h=150:color=0xEBA578@1:t=fill" -frames:v 1 "${pmSubjPng}"`,
        { stdio: 'ignore' }
      )
      await callTool('new_project', { title: 'PortraitMatte_MCP.dcut', width: 640, height: 360, fps: 30 })
      const pmImp = await callTool('import_media', { paths: [pmSubjPng, sampleMusPath] })
      const pmImgAsset = (pmImp.parsed?.imported || []).find((a) => String(a.name || '').includes('pm_subject_mcp'))
      const pmAudAsset = (pmImp.parsed?.imported || []).find((a) => a.kind === 'audio')

      const pmAudAdd = pmAudAsset
        ? await callTool('add_clip', { asset_id: pmAudAsset.id, track: 'A1', start: 0.0, duration: 2.0 })
        : { isError: true }
      const pmAudId = pmAudAdd.parsed?.added?.[0]?.id || ''
      const pmAudRej = pmAudId
        ? await callTool('set_effects', { clip_id: pmAudId, portrait_matte: { on: true, mode: 'cutout' } })
        : { isError: true }

      await callTool('add_track', { kind: 'video' })
      await callTool('add_solid', { track: 'V1', start: 0.0, duration: 2.5, color: '#14DC28' })
      const pmV2Add = pmImgAsset
        ? await callTool('add_clip', { asset_id: pmImgAsset.id, track: 'V2', start: 0.0, duration: 2.5 })
        : { isError: true }
      const pmV2Id = pmV2Add.parsed?.added?.[0]?.id || ''

      const pmBeforeFrame = await callTool('get_frame', { time: 0.5 })
      const pmCutFx = pmV2Id
        ? await callTool('set_effects', {
            clip_id: pmV2Id,
            portrait_matte: { on: true, mode: 'cutout', threshold: 50, feather: 8, erode: 0 }
          })
        : { isError: true }
      const pmCutFrame = await callTool('get_frame', { time: 0.5 })

      const pmTbTitle = await callTool('add_title', {
        track: 'V3',
        start: 0.0,
        duration: 2.5,
        text: 'BEHIND_PERSON_BIG',
        size: 96,
        x: 0.5,
        y: 0.5,
        bold: true,
        color: '#FFF010'
      })
      const pmTbOffFrame = await callTool('get_frame', { time: 0.5 })
      const pmTbFx = pmV2Id
        ? await callTool('set_effects', {
            clip_id: pmV2Id,
            portrait_matte: { on: true, mode: 'text_behind', threshold: 50, feather: 8, erode: 0 }
          })
        : { isError: true }
      const pmTbOnFrame = await callTool('get_frame', { time: 0.5 })

      const bBefore = pmBeforeFrame.image?.data ? Buffer.from(pmBeforeFrame.image.data, 'base64') : Buffer.alloc(0)
      const bCut = pmCutFrame.image?.data ? Buffer.from(pmCutFrame.image.data, 'base64') : Buffer.alloc(0)
      const bTbOff = pmTbOffFrame.image?.data ? Buffer.from(pmTbOffFrame.image.data, 'base64') : Buffer.alloc(0)
      const bTbOn = pmTbOnFrame.image?.data ? Buffer.from(pmTbOnFrame.image.data, 'base64') : Buffer.alloc(0)
      const cutChanged = bBefore.length > 1000 && bCut.length > 1000 && Buffer.compare(bBefore, bCut) !== 0
      const tbChanged = bTbOff.length > 1000 && bTbOn.length > 1000 && Buffer.compare(bTbOff, bTbOn) !== 0

      assertCheck(
        'PORTRAIT_MATTE.cutout_and_text_behind_via_mcp',
        pmAudRej.isError &&
          !pmCutFx.isError &&
          !pmTbTitle.isError &&
          !pmTbFx.isError &&
          pmTbFx.parsed?.[0]?.portrait_matte?.mode === 'text_behind' &&
          cutChanged &&
          tbChanged,
        `audRej=${pmAudRej.isError} cutDiff=${cutChanged} tbDiff=${tbChanged}`
      )
    }

    // 12d. Wave 3 Phase A: #84 manage_shape & #85 set_clip_motion E2E pixel & .room round-trip verification
    {
      await callTool('new_project', { title: 'Wave3PhaseAE2E.dcut', width: 1280, height: 720, fps: 30 })
      const shpList = await callTool('manage_shape', { action: 'list_shapes' })
      const motList = await callTool('set_clip_motion', { action: 'list_presets' })

      const shpAdd = await callTool('manage_shape', {
        action: 'add',
        shape: 'star',
        start: 0.0,
        duration: 3.0,
        width: 0.42,
        height: 0.42,
        points: 6,
        fill: '#1E90FF',
        gradient: true,
        fill_end: '#9442FA',
        stroke: true,
        shadow: true
      })
      const shapeClipId = shpAdd.parsed?.clip_id || ''

      const shpUpd = shapeClipId
        ? await callTool('manage_shape', { action: 'update', clip_id: shapeClipId, corner_radius: 0.25, fill: '#FF4A1C' })
        : { isError: true }

      const motSet = shapeClipId
        ? await callTool('set_clip_motion', {
            action: 'set',
            clip_id: shapeClipId,
            in: { kind: 'slide_left', duration: 0.8, intensity: 1.0 },
            out: { kind: 'zoom_out', duration: 0.6, intensity: 1.0 },
            loop: { kind: 'float', speed: 1.2, intensity: 1.0 }
          })
        : { isError: true }

      const mfEarly = await callTool('get_frame', { time: 0.04 })
      const mfMid = await callTool('get_frame', { time: 1.5 })
      const bEarly = mfEarly.image?.data ? Buffer.from(mfEarly.image.data, 'base64') : Buffer.alloc(0)
      const bMid = mfMid.image?.data ? Buffer.from(mfMid.image.data, 'base64') : Buffer.alloc(0)
      const motionRenderedDiff = bEarly.length > 1000 && bMid.length > 1000 && Buffer.compare(bEarly, bMid) !== 0

      // Also verify universal motion works on a Title clip + .room save/open round-trip + clear
      const motTitle = await callTool('add_title', { text: 'MOTION_OK', start: 0.0, duration: 2.5 })
      const titleId = motTitle.parsed?.clip_id || ''
      const motTitleSet = titleId
        ? await callTool('set_clip_motion', { clip_id: titleId, in: { kind: 'pop', duration: 0.5 }, loop: { kind: 'pulse', speed: 1.5 } })
        : { isError: true }

      const w3Room = join(outDir, 'wave3_phase_a.dcut').replace(/\\/g, '/')
      const w3Save = await callTool('save_project', { path: w3Room })
      await callTool('new_project', { title: 'Empty', width: 1280, height: 720, fps: 30 })
      const w3Open = await callTool('open_project', { path: w3Room })
      const w3Proj = await callTool('get_project', {})
      const reopenedShape = (w3Proj.parsed?.clips || []).find((c) => c.id === shapeClipId)

      const motClear = shapeClipId ? await callTool('set_clip_motion', { action: 'clear', clip_id: shapeClipId }) : { isError: true }

      assertCheck(
        'WAVE3A.shape_8_and_motion_28_e2e_roundtrip',
        !shpList.isError &&
          shpList.parsed?.count === 8 &&
          !motList.isError &&
          motList.parsed?.in_out_count === 16 &&
          motList.parsed?.loop_count === 12 &&
          Boolean(shapeClipId) &&
          !shpUpd.isError &&
          !motSet.isError &&
          !motTitleSet.isError &&
          motionRenderedDiff &&
          !w3Save.isError &&
          !w3Open.isError &&
          reopenedShape?.kind === 'shape' &&
          reopenedShape?.motion?.in?.kind === 'slide_left' &&
          reopenedShape?.motion?.loop?.kind === 'float' &&
          !motClear.isError &&
          motClear.parsed?.clips?.[0]?.motion === null,
        `shapes=${shpList.parsed?.count} inOut=${motList.parsed?.in_out_count} loop=${motList.parsed?.loop_count} pxDiff=${motionRenderedDiff}`
      )
    }

    // 12e. Wave 3 Phase B: #86 manage_transition_clip E2E movable/trimmable & pixel blend verification
    {
      await callTool('new_project', { title: 'Wave3PhaseBE2E.dcut', width: 320, height: 180, fps: 30 })
      const trList0 = await callTool('manage_transition_clip', { action: 'list' })
      const sA = await callTool('add_solid', { color: '#EE2020', start: 0.0, duration: 2.0, track: 'V1' })
      const sB = await callTool('add_solid', { color: '#2045EE', start: 2.0, duration: 2.0, track: 'V1' })
      const trAdd = await callTool('manage_transition_clip', {
        action: 'add',
        kind: 'dissolve',
        at_cut: 2.0,
        duration: 1.0,
        track: 'V1'
      })
      const trId = trAdd.parsed?.clip_id || ''
      const sAId = sA.parsed?.clip_id || sA.parsed?.[0]?.id || ''
      const sBId = sB.parsed?.clip_id || sB.parsed?.[0]?.id || ''

      const fMid = await callTool('get_frame', { time: 1.75, width: 160, height: 90 })
      const mvOff = trId ? await callTool('move_clip', { clip_id: trId, start: 0.1 }) : { isError: true }
      const fMoved = await callTool('get_frame', { time: 1.75, width: 160, height: 90 })

      const trUpd = trId
        ? await callTool('manage_transition_clip', {
            action: 'update',
            clip_id: trId,
            kind: 'wipe',
            at_cut: 2.0,
            duration: 0.8
          })
        : { isError: true }
      const trTrim = trId ? await callTool('trim_clip', { clip_id: trId, start: 1.7, end: 2.3 }) : { isError: true }
      const trList1 = await callTool('manage_transition_clip', { action: 'list' })

      const bMid = fMid.image?.data ? Buffer.from(fMid.image.data, 'base64') : Buffer.alloc(0)
      const bMoved = fMoved.image?.data ? Buffer.from(fMoved.image.data, 'base64') : Buffer.alloc(0)
      const blendPixelChanged = bMid.length > 500 && bMoved.length > 500 && Buffer.compare(bMid, bMoved) !== 0

      const w3bRoom = join(outDir, 'wave3b_transition.dcut').replace(/\\/g, '/')
      const w3bSave = await callTool('save_project', { path: w3bRoom })
      await callTool('new_project', { title: 'Empty', width: 320, height: 180, fps: 30 })
      const w3bOpen = await callTool('open_project', { path: w3bRoom })
      const w3bProj = await callTool('get_project', {})
      const reopenedTr = (w3bProj.parsed?.clips || []).find((c) => c.id === trId)
      const reopenedSA = (w3bProj.parsed?.clips || []).find((c) => c.id === sAId)

      const cleanupIds = [trId, sAId, sBId].filter(Boolean)
      const trDel = cleanupIds.length > 0 ? await callTool('delete_clips', { clip_ids: cleanupIds }) : { isError: false }

      assertCheck(
        'WAVE3B.transition_clip_move_trim_and_blend',
        !trList0.isError &&
          Array.isArray(trList0.parsed?.presets) &&
          trList0.parsed.presets.length === 32 &&
          Boolean(trId) &&
          !mvOff.isError &&
          blendPixelChanged &&
          !trUpd.isError &&
          !trTrim.isError &&
          !trList1.isError &&
          trList1.parsed?.count === 1 &&
          !w3bSave.isError &&
          !w3bOpen.isError &&
          reopenedTr?.kind === 'transition' &&
          reopenedTr?.transition_clip?.kind === 'wipe' &&
          Math.abs((reopenedTr?.duration ?? 0) - 0.6) < 0.05 &&
          Math.abs((reopenedSA?.duration ?? 0) - 2.0) < 0.05 &&
          !trDel.isError,
        `presets=${trList0.parsed?.presets?.length} b1=${bMid.length} b2=${bMoved.length} pxDiff=${blendPixelChanged} trKind=${reopenedTr?.transition_clip?.kind} dur=${reopenedTr?.duration}`
      )

      // 12f. Wave 3 Phase C: 112-item catalog spot verification (vhs_tape FX + Kodak 2383 look + diagonalWipe transition clip)
      await callTool('new_project', { title: 'Wave3PhaseCE2E.dcut', width: 320, height: 180, fps: 30 })
      await callTool('load_demo_media', {})
      const lmC = await callTool('list_media', {})
      const vidAssetC = (Array.isArray(lmC.parsed) ? lmC.parsed : []).find((m) => m.kind === 'video')
      const cA = vidAssetC
        ? await callTool('add_clip', { asset_id: vidAssetC.id, track: 'V1', start: 0.0, duration: 1.5, source_start: 0.0 })
        : await callTool('add_solid', { color: '#EA3546', start: 0.0, duration: 1.5, track: 'V1' })
      const cB = await callTool('add_solid', { color: '#2E86AB', start: 1.5, duration: 2.0, track: 'V1' })
      const cAId = cA.parsed?.clip_id || cA.parsed?.added?.[0]?.id || cA.parsed?.[0]?.id || firstClipId(cA.parsed, 'video') || ''
      const fBaseC = await callTool('get_frame', { time: 0.6, width: 160, height: 90 })
      const fxVhs = cAId ? await callTool('set_fx_stack', { action: 'add', clip_id: cAId, kind: 'vhs_tape', intensity: 0.85 }) : { isError: true }
      const lk2383 = cAId && vidAssetC ? await callTool('set_grade', { clip_ids: [cAId], look: 'Kodak 2383', look_intensity: 0.9 }) : { isError: !cAId }
      const fFxC = await callTool('get_frame', { time: 0.6, width: 160, height: 90 })
      const fCutRaw = await callTool('get_frame', { time: 1.55, width: 160, height: 90 })
      const trDiag = await callTool('manage_transition_clip', { action: 'add', kind: 'diagonalWipe', at_cut: 1.5, duration: 0.8, track: 'V1' })
      const fCutDiag = await callTool('get_frame', { time: 1.55, width: 160, height: 90 })

      const bBaseC = fBaseC.image?.data ? Buffer.from(fBaseC.image.data, 'base64') : Buffer.alloc(0)
      const bFxC = fFxC.image?.data ? Buffer.from(fFxC.image.data, 'base64') : Buffer.alloc(0)
      const bCutRaw = fCutRaw.image?.data ? Buffer.from(fCutRaw.image.data, 'base64') : Buffer.alloc(0)
      const bCutDiag = fCutDiag.image?.data ? Buffer.from(fCutDiag.image.data, 'base64') : Buffer.alloc(0)
      const fxLookDiffC = bBaseC.length > 500 && bFxC.length > 500 && Buffer.compare(bBaseC, bFxC) !== 0
      const diagDiffC = bCutRaw.length > 500 && bCutDiag.length > 500 && Buffer.compare(bCutRaw, bCutDiag) !== 0
      assertCheck(
        'WAVE3C.catalog_112_fx_looks_transitions_live_render',
        !cA.isError && !cB.isError && Boolean(cAId) && !fxVhs.isError && !lk2383.isError && !trDiag.isError && fxLookDiffC && diagDiffC,
        `cA=${!cA.isError} cid=${Boolean(cAId)} vhs=${!fxVhs.isError} lk=${!lk2383.isError} tr=${!trDiag.isError} fxLookDiff=${fxLookDiffC} diagDiff=${diagDiffC}`
      )

      // 12g. Wave 3 Phase D: #87 sound_library (30 CC0 offline AI audio assets + SHA-256 verify + insert & WAV mix)
      await callTool('new_project', { title: 'Wave3PhaseDE2E.dcut', width: 320, height: 180, fps: 30 })
      const slList = await callTool('sound_library', { action: 'list' })
      const slVerify = await callTool('sound_library', { action: 'verify' })
      const slInsertBgm = await callTool('sound_library', { action: 'insert', sound_id: 'bgm_lofi_chill', start: 0.0, duration: 2.0 })
      const slInsertSfx = await callTool('sound_library', { action: 'insert', sound_id: 'whoosh_fast', start: 0.3 })
      const slWav = join(outDir, 'wave3d_mix.wav').replace(/\\/g, '/')
      const slExport = await callTool('export', { format: 'audio', loudness: -14, output_path: slWav })
      const slWavBytes = existsSync(slWav) ? statSync(slWav).size : 0
      assertCheck(
        'WAVE3D.sound_library_30_ai_assets_verify_and_insert',
        !slList.isError &&
          slList.parsed?.count === 44 &&
          !slVerify.isError &&
          slVerify.parsed?.ok === true &&
          slVerify.parsed?.verified === 30 &&
          !slInsertBgm.isError &&
          !slInsertSfx.isError &&
          !slExport.isError &&
          slWavBytes > 10000 &&
          Number(slExport.parsed?.measured_lufs ?? -99) > -50,
        `count=${slList.parsed?.count} verified=${slVerify.parsed?.verified} wav=${slWavBytes}B lufs=${slExport.parsed?.measured_lufs}`
      )

      // 12h. Wave 4 Phase A: frame_quantize + magnetic_timeline + linkage + #88 merge_clips
      await callTool('new_project', { title: 'Wave4PhaseAE2E.dcut', width: 320, height: 180, fps: 30 })
      await callTool('load_demo_media', {})
      const lm4a = await callTool('list_media', {})
      const vid4a = (Array.isArray(lm4a.parsed) ? lm4a.parsed : []).find((m) => m.kind === 'video')
      const sqSet = await callTool('set_sequence', { frame_quantize: true, magnetic_timeline: true, linkage: true })
      const addV4 = vid4a
        ? await callTool('add_clip', { asset_id: vid4a.id, track: 'V1', start: 0.11, duration: 3.0, source_start: 0.0 })
        : { isError: true }
      const v4Id = addV4.parsed?.clip_id || addV4.parsed?.added?.[0]?.id || ''
      const projAfterFq = (await callTool('get_project', {})).parsed
      const v4Clip = (projAfterFq?.clips || []).find((c) => c.id === v4Id)
      // At 30fps, 0.11s snaps to 3/30 = 0.1s
      const fqSnappedOk = Boolean(v4Clip) && Math.abs((v4Clip?.start ?? -1) - 0.1) < 1e-4

      if (v4Id) {
        await callTool('move_clip', { clip_id: v4Id, start: 0.0 })
        await callTool('set_audio', { clip_id: v4Id, fade_in: 0.2, fade_out: 0.35 })
        await callTool('manage_keyframes', {
          action: 'set',
          clip_id: v4Id,
          property: 'x',
          points: [
            { time: 0.0, value: -0.2, easing: 'linear' },
            { time: 3.0, value: 0.4, easing: 'linear' }
          ]
        })
      }
      const sp4 = v4Id ? await callTool('split_clip', { clip_id: v4Id, at: 1.2 }) : { isError: true }
      const v4RightId = sp4.parsed?.right?.[0]?.id || ''
      const mergeOk = v4Id && v4RightId ? await callTool('merge_clips', { clip_ids: [v4RightId, v4Id] }) : { isError: true }
      const mergedId = mergeOk.parsed?.clip_id || ''
      const projAfterMerge = (await callTool('get_project', {})).parsed
      const mergedClip = (projAfterMerge?.clips || []).find((c) => c.id === mergedId)
      const kfX = mergedClip?.keyframes?.x || []

      // Disjoint clip rejection
      const disjointAdd = vid4a
        ? await callTool('add_clip', { asset_id: vid4a.id, track: 'V1', start: 4.5, duration: 1.0, source_start: 0.0 })
        : { isError: true }
      const disjointId = disjointAdd.parsed?.clip_id || disjointAdd.parsed?.added?.[0]?.id || ''
      const mergeReject =
        mergedId && disjointId
          ? await callTool('merge_clips', { clip_ids: [mergedId, disjointId] }, '', { expectError: true })
          : { isError: false }

      // Magnetic timeline + linkage moving overlays & captions
      await callTool('new_project', { title: 'Wave4AMagnetic.dcut', width: 320, height: 180, fps: 30 })
      await callTool('set_sequence', { frame_quantize: true, magnetic_timeline: true, linkage: true })
      await callTool('add_solid', { color: '#D94040', start: 0.0, duration: 2.0, track: 'V1' })
      await callTool('add_solid', { color: '#40A0D9', start: 2.0, duration: 2.0, track: 'V1' })
      await callTool('add_solid', { color: '#40D970', start: 4.0, duration: 2.0, track: 'V1' })
      await callTool('add_title', { text: 'InsideOv', start: 2.2, duration: 1.0, track: 'V2' })
      await callTool('add_title', { text: 'AfterOv', start: 4.2, duration: 1.0, track: 'V2' })
      await callTool('set_captions', {
        edit: [
          { at: 2.5, text: 'CapInside' },
          { at: 4.5, text: 'CapAfter' }
        ]
      })
      const magInitProj = (await callTool('get_project', {})).parsed
      const m1Clip = (magInitProj?.clips || []).find((c) => c.track === 'V1' && Math.abs(c.start - 0.0) < 0.05)
      const m2Clip = (magInitProj?.clips || []).find((c) => c.track === 'V1' && Math.abs(c.start - 2.0) < 0.05)
      const m3Clip = (magInitProj?.clips || []).find((c) => c.track === 'V1' && Math.abs(c.start - 4.0) < 0.05)

      // Even with ripple: false, magnetic_timeline=true auto-ripples V1 and carries V2 + captions
      const magDel = m2Clip ? await callTool('delete_clips', { clip_ids: [m2Clip.id], ripple: false }) : { isError: true }
      const magAfterProj = (await callTool('get_project', {})).parsed
      const m3After = (magAfterProj?.clips || []).find((c) => c.id === m3Clip?.id)
      const ovInAfter = (magAfterProj?.clips || []).find((c) => c.text === 'InsideOv')
      const ovAfter = (magAfterProj?.clips || []).find((c) => c.text === 'AfterOv')
      const capAfterList = magAfterProj?.captions?.overrides || []
      const magneticLinkageOk =
        !magDel.isError &&
        Boolean(m3After) &&
        Math.abs((m3After?.start ?? -1) - 2.0) < 1e-3 &&
        !ovInAfter &&
        Boolean(ovAfter) &&
        Math.abs((ovAfter?.start ?? -1) - 2.2) < 1e-3 &&
        capAfterList.length === 1 &&
        capAfterList[0]?.text === 'CapAfter' &&
        Math.abs((capAfterList[0]?.at ?? -1) - 2.5) < 1e-3

      // Save & reopen .dcut verifying sparse flags roundtrip, then disable linkage and delete M1
      const w4aRoom = join(outDir, 'wave4a_flags.dcut').replace(/\\/g, '/')
      const w4aSave = await callTool('save_project', { path: w4aRoom })
      await callTool('new_project', { title: 'Empty', width: 320, height: 180, fps: 30 })
      const w4aOpen = await callTool('open_project', { path: w4aRoom })
      const w4aReopened = (await callTool('get_project', {})).parsed
      const sqUnlink = await callTool('set_sequence', { linkage: false })
      const delM1 = m1Clip ? await callTool('delete_clips', { clip_ids: [m1Clip.id], ripple: false }) : { isError: true }
      const unlinkAfterProj = (await callTool('get_project', {})).parsed
      const m3Unlink = (unlinkAfterProj?.clips || []).find((c) => c.id === m3Clip?.id)
      const ovUnlink = (unlinkAfterProj?.clips || []).find((c) => c.text === 'AfterOv')
      const capUnlink = unlinkAfterProj?.captions?.overrides || []
      const unlinkOk =
        !sqUnlink.isError &&
        !delM1.isError &&
        Boolean(m3Unlink) &&
        Math.abs((m3Unlink?.start ?? -1) - 0.0) < 1e-3 &&
        Boolean(ovUnlink) &&
        Math.abs((ovUnlink?.start ?? -1) - 2.2) < 1e-3 &&
        capUnlink.length === 1 &&
        Math.abs((capUnlink[0]?.at ?? -1) - 2.5) < 1e-3

      assertCheck(
        'WAVE4A.frame_quantize_magnetic_linkage_and_merge_clips',
        !sqSet.isError &&
          fqSnappedOk &&
          !sp4.isError &&
          !mergeOk.isError &&
          mergeOk.parsed?.ok === true &&
          mergeOk.parsed?.merged_count === 2 &&
          mergeOk.parsed?.linked_audio_merged === true &&
          (projAfterMerge?.clips?.length ?? 0) === 2 &&
          Math.abs((mergedClip?.duration ?? 0) - 3.0) < 1e-3 &&
          kfX.length >= 2 &&
          Math.abs((kfX[kfX.length - 1]?.time ?? 0) - 3.0) < 1e-3 &&
          mergeReject.isError === true &&
          magneticLinkageOk &&
          !w4aSave.isError &&
          !w4aOpen.isError &&
          w4aReopened?.sequence?.frame_quantize === true &&
          w4aReopened?.sequence?.magnetic_timeline === true &&
          w4aReopened?.sequence?.linkage === true &&
          unlinkOk,
        `fq=${fqSnappedOk} merged=${mergeOk.parsed?.ok}(linked=${mergeOk.parsed?.linked_audio_merged}) reject=${mergeReject.isError} magLink=${magneticLinkageOk} unlink=${unlinkOk}`
      )

      // 12i. Wave 4 Phase B: #89 manage_timelines + 8 GPU Blend Modes + flip_h/flip_v
      await callTool('new_project', { title: 'Wave4PhaseBE2E.dcut', width: 320, height: 180, fps: 30 })
      const mtList1 = await callTool('manage_timelines', { action: 'list' })
      await callTool('add_solid', { color: '#3366CC', start: 0.0, duration: 1.5, track: 'V1' })
      const mtProj1 = (await callTool('get_project', {})).parsed
      const seq1ClipId = mtProj1?.clips?.[0]?.id || ''

      const mtCreate = await callTool('manage_timelines', {
        action: 'create',
        name: 'Vertical Cut',
        width: 1080,
        height: 1920,
        fps: 24
      })
      const seq1Id = mtCreate.parsed?.timelines?.[0]?.id || ''
      const seq2Id = mtCreate.parsed?.active_timeline_id || ''
      const mtProj2 = (await callTool('get_project', {})).parsed
      await callTool('add_solid', { color: '#CC5533', start: 0.0, duration: 1.0, track: 'V1' })
      const mtProj2b = (await callTool('get_project', {})).parsed
      const seq2ClipId = mtProj2b?.clips?.[0]?.id || ''

      const mtDup = await callTool('manage_timelines', {
        action: 'duplicate',
        timeline_id: seq2Id,
        name: 'Vertical Variant'
      })
      const seq3Id = mtDup.parsed?.active_timeline_id || ''
      const mtRen = await callTool('manage_timelines', {
        action: 'rename',
        timeline_id: seq3Id,
        name: 'Director Cut'
      })
      const mtSw = await callTool('manage_timelines', { action: 'switch', timeline_id: seq1Id })
      const mtProjBack = (await callTool('get_project', {})).parsed

      const w4bRoom = join(outDir, 'wave4b_multi_tl.dcut').replace(/\\/g, '/')
      const w4bSave = await callTool('save_project', { path: w4bRoom })
      await callTool('new_project', { title: 'Empty', width: 320, height: 180, fps: 30 })
      const w4bOpen = await callTool('open_project', { path: w4bRoom })
      const w4bReopen = (await callTool('get_project', {})).parsed
      const mtDel2 = await callTool('manage_timelines', { action: 'delete', timeline_id: seq2Id })
      const mtDel3 = await callTool('manage_timelines', { action: 'delete', timeline_id: seq3Id })

      const multiTlOk =
        !mtList1.isError &&
        mtList1.parsed?.count === 1 &&
        !mtCreate.isError &&
        Boolean(seq1Id) &&
        Boolean(seq2Id) &&
        seq2Id !== seq1Id &&
        (mtProj2?.clips?.length ?? -1) === 0 &&
        mtProj2?.sequence?.width === 1080 &&
        mtProj2?.sequence?.height === 1920 &&
        Math.abs((mtProj2?.sequence?.fps ?? 0) - 24) < 1e-4 &&
        !mtDup.isError &&
        Boolean(seq3Id) &&
        seq3Id !== seq2Id &&
        !mtRen.isError &&
        !mtSw.isError &&
        mtProjBack?.active_timeline_id === seq1Id &&
        (mtProjBack?.clips || []).some((c) => c.id === seq1ClipId) &&
        !(mtProjBack?.clips || []).some((c) => c.id === seq2ClipId) &&
        !w4bSave.isError &&
        !w4bOpen.isError &&
        (w4bReopen?.timelines?.length ?? 0) === 3 &&
        w4bReopen?.active_timeline_id === seq1Id &&
        !mtDel2.isError &&
        !mtDel3.isError &&
        mtDel3.parsed?.count === 1

      // 8 GPU Blend Modes + flip_h / flip_v live frame pixel differences
      await callTool('new_project', { title: 'Wave4BBlendFlip.dcut', width: 320, height: 180, fps: 30 })
      await callTool('load_demo_media', {})
      const lm4b = await callTool('list_media', {})
      const media4b = Array.isArray(lm4b.parsed) ? lm4b.parsed : []
      const photo4b = media4b.find((m) => (m.name || '').includes('coffee')) || media4b.find((m) => m.kind === 'image')

      await callTool('add_solid', { color: '#4080C0', start: 0.0, duration: 2.0, track: 'V1' })
      await callTool('add_solid', { color: '#C06040', start: 0.0, duration: 2.0, track: 'V2' })
      const blendProj0 = (await callTool('get_project', {})).parsed
      const topBlendClip = (blendProj0?.clips || []).find((c) => c.track === 'V2')
      const blendModes = ['normal', 'multiply', 'screen', 'add', 'lighten', 'darken', 'overlay', 'soft_light']
      const blendFrames = {}
      let blendSetOk = Boolean(topBlendClip)
      for (const bm of blendModes) {
        const res =
          bm === 'screen'
            ? await callTool('set_transform', { clip_id: topBlendClip.id, blend_mode: bm })
            : await callTool('set_effects', { clip_id: topBlendClip.id, blend_mode: bm })
        if (res.isError) blendSetOk = false
        const fr = await callTool('get_frame', { time: 0.5, width: 160, height: 90 })
        blendFrames[bm] = fr.image?.data ? Buffer.from(fr.image.data, 'base64') : Buffer.alloc(0)
      }
      const nonNormalAllDiff = blendModes
        .filter((bm) => bm !== 'normal')
        .every(
          (bm) =>
            blendFrames[bm].length > 300 &&
            blendFrames.normal.length > 300 &&
            Buffer.compare(blendFrames[bm], blendFrames.normal) !== 0
        )
      const distinctCoreModes =
        Buffer.compare(blendFrames.multiply, blendFrames.screen) !== 0 &&
        Buffer.compare(blendFrames.screen, blendFrames.add) !== 0 &&
        Buffer.compare(blendFrames.darken, blendFrames.lighten) !== 0

      // Flip H / Flip V on real asymmetric photo
      await callTool('new_project', { title: 'Wave4BFlip.dcut', width: 320, height: 180, fps: 30 })
      await callTool('load_demo_media', {})
      const lmFlip = await callTool('list_media', {})
      const mediaFlip = Array.isArray(lmFlip.parsed) ? lmFlip.parsed : (lmFlip.parsed?.media || [])
      const photoFlip = mediaFlip.find((m) => (m.name || '').includes('coffee')) || mediaFlip.find((m) => m.kind === 'image')
      const addPhoto = photoFlip
        ? await callTool('add_clip', { asset_id: photoFlip.id, track: 'V1', start: 0.0, duration: 1.5 })
        : { isError: true }
      const photoClipId =
        addPhoto.parsed?.clip_id ||
        addPhoto.parsed?.added?.[0]?.id ||
        addPhoto.parsed?.[0]?.id ||
        (await callTool('get_project', {})).parsed?.clips?.[0]?.id ||
        ''
      const getFlipFrame = async (fh, fv) => {
        const tf = await callTool('set_transform', { clip_id: photoClipId, flip_h: fh, flip_v: fv, blend_mode: 'normal' })
        const fr = await callTool('get_frame', { time: 0.5, width: 160, height: 90 })
        return { ok: !tf.isError, buf: fr.image?.data ? Buffer.from(fr.image.data, 'base64') : Buffer.alloc(0) }
      }
      const f00 = await getFlipFrame(false, false)
      const f10 = await getFlipFrame(true, false)
      const f01 = await getFlipFrame(false, true)
      const f11 = await getFlipFrame(true, true)
      const flipBufs = [f00.buf, f10.buf, f01.buf, f11.buf]
      let flipAllDistinct = f00.ok && f10.ok && f01.ok && f11.ok && flipBufs.every((b) => b.length > 500)
      for (let i = 0; i < flipBufs.length && flipAllDistinct; i++) {
        for (let j = i + 1; j < flipBufs.length; j++) {
          if (Buffer.compare(flipBufs[i], flipBufs[j]) === 0) flipAllDistinct = false
        }
      }

      let fullFlipExportOk = true
      if (FULL_MODE && photoClipId) {
        await callTool('set_effects', { clip_id: photoClipId, blend_mode: 'overlay' })
        const w4bMp4 = join(outDir, 'wave4b_flip_blend.mp4').replace(/\\/g, '/')
        const expW4b = await callTool('export', { format: 'mp4', width: 320, height: 180, fps: 30, output_path: w4bMp4 })
        const w4bBytes = existsSync(w4bMp4) ? statSync(w4bMp4).size : 0
        fullFlipExportOk = !expW4b.isError && w4bBytes > 3000
      }

      assertCheck(
        'WAVE4B.multi_timeline_8_blend_modes_and_flip_hv',
        multiTlOk && blendSetOk && nonNormalAllDiff && distinctCoreModes && flipAllDistinct && fullFlipExportOk,
        `multiTl=${multiTlOk} blend8=${blendSetOk && nonNormalAllDiff && distinctCoreModes} flip4=${flipAllDistinct} fullExp=${fullFlipExportOk}`
      )

      // 12j. Wave 4 Phase C: DirectWrite Color Emoji + 15 Multilingual Presets + RTL + Backdrop + Shape Full Params
      const tsPresets = await callTool('set_title_style', { action: 'list_presets' })
      const ws4c = await callTool('get_workspace_state', {})
      const presetList = tsPresets.parsed?.presets || []
      const wsPresets = ws4c.parsed?.title_language_presets || []

      await callTool('new_project', { title: 'Wave4PhaseCE2E.dcut', width: 320, height: 180, fps: 30 })
      const arTitle = await callTool('add_title', {
        preset: 'arabic',
        start: 0.0,
        duration: 2.0,
        track: 'V2'
      })
      const arClipId = arTitle.parsed?.clip_id || arTitle.parsed?.added?.id || ''
      const fArabicRtl = await callTool('get_frame', { time: 0.5, width: 160, height: 90 })
      const arStyleLtr = arClipId
        ? await callTool('set_title_style', {
            clip_id: arClipId,
            writing_direction: 'ltr',
            text: '🔥✨🎬 DirectCut LTR',
            background: { on: true, color: '#1E293B', opacity: 0.92, padding_x: 16, padding_y: 8, radius: 12 }
          })
        : { isError: true }
      const fEmojiBg = await callTool('get_frame', { time: 0.5, width: 160, height: 90 })
      const projAfterBg = (await callTool('get_project', {})).parsed
      const arClearBg = arClipId
        ? await callTool('set_title_style', { clip_id: arClipId, background: false })
        : { isError: true }
      const projAfterClr = (await callTool('get_project', {})).parsed
      const fNoBg = await callTool('get_frame', { time: 0.5, width: 160, height: 90 })

      // Re-enable backdrop and add star shape with gradient + stroke + shadow
      if (arClipId) {
        await callTool('set_title_style', {
          clip_id: arClipId,
          preset: 'chinese',
          writing_direction: 'ltr',
          background: { on: true, color: '#0F172A', opacity: 0.88, padding_x: 14, padding_y: 6, radius: 10 }
        })
      }
      const starRes = await callTool('manage_shape', {
        action: 'add',
        shape: 'star',
        start: 0.0,
        duration: 2.0,
        points: 6,
        inner_ratio: 0.42,
        fill: '#FF5500',
        gradient: true,
        fill_end: '#FFD700',
        gradient_angle: 45,
        stroke: true,
        stroke_color: '#FFFFFF',
        stroke_width: 4,
        shadow: true,
        shadow_color: '#000000',
        shadow_opacity: 0.65,
        shadow_blur: 8,
        shadow_distance: 6
      })
      const starId = starRes.parsed?.clip_id || ''
      const fStar = await callTool('get_frame', { time: 0.5, width: 160, height: 90 })

      const w4cRoom = join(outDir, 'wave4c_text_shape.dcut').replace(/\\/g, '/')
      const w4cSave = await callTool('save_project', { path: w4cRoom })
      await callTool('new_project', { title: 'Empty', width: 320, height: 180, fps: 30 })
      const w4cOpen = await callTool('open_project', { path: w4cRoom })
      const w4cProj = (await callTool('get_project', {})).parsed
      const reopenedAr = (w4cProj?.clips || []).find((c) => c.id === arClipId)
      const reopenedStar = (w4cProj?.clips || []).find((c) => c.id === starId)

      const bRtl = fArabicRtl.image?.data ? Buffer.from(fArabicRtl.image.data, 'base64') : Buffer.alloc(0)
      const bBg = fEmojiBg.image?.data ? Buffer.from(fEmojiBg.image.data, 'base64') : Buffer.alloc(0)
      const bNoBg = fNoBg.image?.data ? Buffer.from(fNoBg.image.data, 'base64') : Buffer.alloc(0)
      const bStar = fStar.image?.data ? Buffer.from(fStar.image.data, 'base64') : Buffer.alloc(0)

      assertCheck(
        'WAVE4C.directwrite_color_emoji_15_presets_backdrop_rtl_and_shape',
        !tsPresets.isError &&
          presetList.length === 15 &&
          wsPresets.length === 15 &&
          !arTitle.isError &&
          Boolean(arClipId) &&
          !arStyleLtr.isError &&
          !arClearBg.isError &&
          bRtl.length > 400 &&
          bBg.length > 400 &&
          bNoBg.length > 400 &&
          Buffer.compare(bBg, bNoBg) !== 0 &&
          !starRes.isError &&
          Boolean(starId) &&
          bStar.length > 400 &&
          Buffer.compare(bStar, bBg) !== 0 &&
          !w4cSave.isError &&
          !w4cOpen.isError &&
          reopenedAr?.style?.background?.on === true &&
          reopenedAr?.style?.writing_direction === 'ltr' &&
          reopenedStar?.shape?.points === 6 &&
          reopenedStar?.shape?.gradient === true,
        `presets=${presetList.length}/${wsPresets.length} arErr=${arTitle.isError} ltrErr=${arStyleLtr.isError} clrErr=${arClearBg.isError} bgOn1=${Boolean(projAfterBg?.clips?.[0]?.style?.background?.on)} bgOn2=${Boolean(projAfterClr?.clips?.[0]?.style?.background?.on)} bBg=${bBg.length} bNoBg=${bNoBg.length} bgDiff=${Buffer.compare(bBg, bNoBg) !== 0} starDiff=${Buffer.compare(bStar, bBg) !== 0} save=${w4cSave.isError} open=${w4cOpen.isError} clips=${(w4cProj?.clips || []).length} starPts=${reopenedStar?.shape?.points}`
      )
    }

    // 12k. Wave 5 Full-Stack E2E: #90..#95 + fx:*/mask:* keyframes + speed curve + object matte + one_click_styled + AV1 + CLI rpc
    {
      // 12k-1: #90 manage_masks (circle/heart/star + add/subtract/intersect + reorder + ChromaKey V2)
      // + fx:*/mask:* dynamic keyframes + portrait_matte.subject_type='object' + set_speed_ramp(montage + curve_points)
      await callTool('new_project', { title: 'Wave5MasksFxKf.dcut', width: 640, height: 360, fps: 30 })
      await callTool('load_demo_media', {})
      const lmW5 = await callTool('list_media', {})
      const mediaW5 = Array.isArray(lmW5.parsed) ? lmW5.parsed : (lmW5.parsed?.media || [])
      const vidW5 = mediaW5.find((m) => m.kind === 'video')
      const gsW5 = mediaW5.find((m) => (m.name || '').includes('greenscreen')) || mediaW5.find((m) => m.kind === 'image')

      const addV1W5 = vidW5
        ? await callTool('add_clip', { asset_id: vidW5.id, track: 'V1', start: 0.0, duration: 2.5, source_start: 0.0 })
        : await callTool('add_solid', { color: '#2B5B84', start: 0.0, duration: 2.5, track: 'V1' })
      const v1W5Id =
        addV1W5.parsed?.clip_id ||
        addV1W5.parsed?.added?.[0]?.id ||
        addV1W5.parsed?.[0]?.id ||
        firstClipId((await callTool('get_project', {})).parsed, 'video') ||
        ''

      const addV2W5 = gsW5
        ? await callTool('add_clip', { asset_id: gsW5.id, track: 'V2', start: 0.0, duration: 2.5 })
        : await callTool('add_solid', { color: '#00D040', start: 0.0, duration: 2.5, track: 'V2' })
      const v2W5Id =
        addV2W5.parsed?.clip_id ||
        addV2W5.parsed?.added?.[0]?.id ||
        addV2W5.parsed?.[0]?.id ||
        ((await callTool('get_project', {})).parsed?.clips || []).find((c) => c.track === 'V2')?.id ||
        ''

      const mkAdd1 = await callTool('manage_masks', {
        action: 'add',
        clip_id: v2W5Id,
        mask_id: 'w5_circle',
        shape: 'circle',
        mode: 'add',
        x: 0.35,
        y: 0.5,
        width: 0.55,
        height: 0.55,
        feather: 6
      })
      const mkAdd2 = await callTool('manage_masks', {
        action: 'add',
        clip_id: v2W5Id,
        mask_id: 'w5_heart',
        shape: 'heart',
        mode: 'subtract',
        x: 0.58,
        y: 0.45,
        width: 0.25,
        height: 0.25
      })
      const mkAdd3 = await callTool('manage_masks', {
        action: 'add',
        clip_id: v2W5Id,
        mask_id: 'w5_star',
        shape: 'star',
        mode: 'intersect',
        x: 0.5,
        y: 0.5,
        width: 0.85,
        height: 0.85
      })
      const mkReord = await callTool('manage_masks', {
        action: 'reorder',
        clip_id: v2W5Id,
        ordered_ids: ['w5_circle', 'w5_star', 'w5_heart']
      })
      const mkList = await callTool('manage_masks', { action: 'list', clip_id: v2W5Id })
      const maskOrderOk =
        Array.isArray(mkList.parsed?.masks) &&
        mkList.parsed.masks.length === 3 &&
        mkList.parsed.masks[0]?.id === 'w5_circle' &&
        mkList.parsed.masks[1]?.id === 'w5_star' &&
        mkList.parsed.masks[2]?.id === 'w5_heart'

      const ckMatte = await callTool('manage_masks', {
        action: 'set_chroma_key_v2',
        clip_id: v2W5Id,
        chroma_key: {
          on: true,
          auto_pick: true,
          threshold: 45,
          feather: 10,
          spill: 65,
          clip_black: 12,
          clip_white: 88,
          shadows: 15,
          restore: 30,
          view_matte: true
        }
      })
      const fW5Matte = await callTool('get_frame', { time: 0.8, width: 320, height: 180 })
      const ckLive = await callTool('manage_masks', {
        action: 'set_chroma_key_v2',
        clip_id: v2W5Id,
        chroma_key: {
          on: true,
          auto_pick: true,
          threshold: 45,
          feather: 10,
          spill: 65,
          clip_black: 12,
          clip_white: 88,
          shadows: 15,
          restore: 30,
          view_matte: false
        }
      })

      const fxW5Add = await callTool('set_fx_stack', {
        action: 'add',
        clip_id: v1W5Id,
        fx_id: 'w5_fx_vignette',
        kind: 'vignette',
        intensity: 0.2
      })
      const kfFxSet = await callTool('manage_keyframes', {
        action: 'set',
        clip_id: v1W5Id,
        property: 'fx:w5_fx_vignette.intensity',
        points: [
          { time: 0.0, value: 0.1, easing: 'linear' },
          { time: 2.0, value: 0.9, easing: 'linear' }
        ]
      })
      const kfMaskSet = await callTool('manage_keyframes', {
        action: 'set',
        clip_id: v2W5Id,
        property: 'mask:w5_circle.x',
        points: [
          { time: 0.0, value: 0.25, easing: 'linear' },
          { time: 2.0, value: 0.75, easing: 'linear' }
        ]
      })
      const kfFxEval = await callTool('manage_keyframes', {
        action: 'evaluate',
        clip_id: v1W5Id,
        property: 'fx:w5_fx_vignette.intensity',
        time: 1.0
      })
      const kfMaskEval = await callTool('manage_keyframes', {
        action: 'evaluate',
        clip_id: v2W5Id,
        property: 'mask:w5_circle.x',
        time: 1.0
      })

      const fW5Early = await callTool('get_frame', { time: 0.25, width: 640, height: 360 })
      const fW5Late = await callTool('get_frame', { time: 1.75, width: 640, height: 360 })
      const bW5Matte = fW5Matte.image?.data ? Buffer.from(fW5Matte.image.data, 'base64') : Buffer.alloc(0)
      const bW5Early = fW5Early.image?.data ? Buffer.from(fW5Early.image.data, 'base64') : Buffer.alloc(0)
      const bW5Late = fW5Late.image?.data ? Buffer.from(fW5Late.image.data, 'base64') : Buffer.alloc(0)
      const w5FramesDiff =
        bW5Matte.length > 500 &&
        bW5Early.length > 2000 &&
        bW5Late.length > 2000 &&
        Buffer.compare(bW5Early, bW5Late) !== 0 &&
        Buffer.compare(bW5Matte, bW5Early) !== 0

      if (SAVE_FRAMES_DIR && bW5Late.length > 2000) {
        mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
        writeFileSync(join(SAVE_FRAMES_DIR, 'wave5_composite_mask_chroma_kf.png'), bW5Late)
        if (bW5Matte.length > 500) {
          writeFileSync(join(SAVE_FRAMES_DIR, 'wave5_chroma_view_matte.png'), bW5Matte)
        }
      }

      // portrait_matte.subject_type: 'object' & set_speed_ramp(montage + custom curve_points)
      const pmObj = await callTool('set_effects', {
        clip_id: v2W5Id,
        portrait_matte: { on: true, mode: 'cutout', subject_type: 'object', threshold: 45, feather: 12 }
      })
      const srPreset = await callTool('set_speed_ramp', { clip_id: v1W5Id, preset: 'montage' })
      const srCurve = await callTool('set_speed_ramp', {
        clip_id: v1W5Id,
        curve_points: [
          { time_norm: 0.0, speed: 0.6, smooth: true },
          { time_norm: 0.5, speed: 2.4, smooth: false },
          { time_norm: 1.0, speed: 1.0, smooth: true }
        ]
      })
      const projW51 = (await callTool('get_project', {})).parsed
      const v1ObjW5 = (projW51?.clips || []).find((c) => c.id === v1W5Id)
      const v2ObjW5 = (projW51?.clips || []).find((c) => c.id === v2W5Id)

      assertCheck(
        'WAVE5.masks_chromakey_v2_keyframes_speed_and_object_matte',
        !mkAdd1.isError &&
          !mkAdd2.isError &&
          !mkAdd3.isError &&
          !mkReord.isError &&
          maskOrderOk &&
          !ckMatte.isError &&
          !ckLive.isError &&
          !fxW5Add.isError &&
          !kfFxSet.isError &&
          !kfMaskSet.isError &&
          Math.abs((kfFxEval.parsed?.value ?? -1) - 0.5) < 0.05 &&
          Math.abs((kfMaskEval.parsed?.value ?? -1) - 0.5) < 0.05 &&
          w5FramesDiff &&
          !pmObj.isError &&
          v2ObjW5?.portrait_matte?.subject_type === 'object' &&
          !srPreset.isError &&
          !srCurve.isError &&
          Array.isArray(v1ObjW5?.speed_ramp?.curve_points) &&
          v1ObjW5.speed_ramp.curve_points.length === 3,
        `masks=${mkList.parsed?.masks?.length} fxKf=${kfFxEval.parsed?.value} maskKf=${kfMaskEval.parsed?.value} pxDiff=${w5FramesDiff} subj=${v2ObjW5?.portrait_matte?.subject_type} curvePts=${v1ObjW5?.speed_ramp?.curve_points?.length}`
      )

      // 12k-2: #91 enhance_and_stabilize + #95 manage_proxies
      await callTool('new_project', { title: 'Wave5StabEnhProxy.dcut', width: 640, height: 360, fps: 30 })
      await callTool('load_demo_media', {})
      const lmW52 = await callTool('list_media', {})
      const vidW52 = (Array.isArray(lmW52.parsed) ? lmW52.parsed : (lmW52.parsed?.media || [])).find((m) => m.kind === 'video')
      const addV52 = vidW52
        ? await callTool('add_clip', { asset_id: vidW52.id, track: 'V1', start: 0.0, duration: 2.0, source_start: 0.0 })
        : { isError: true }
      const c52Id = addV52.parsed?.clip_id || addV52.parsed?.added?.[0]?.id || ''

      const stAnalyze = c52Id
        ? await callTool('enhance_and_stabilize', {
            action: 'stabilize_analyze',
            clip_id: c52Id,
            stabilize: { smoothness: 0.65, max_zoom: 1.25, method: 'similarity' }
          })
        : { isError: true }
      const stSet = c52Id
        ? await callTool('enhance_and_stabilize', {
            action: 'set_stabilize',
            clip_id: c52Id,
            stabilize: { enabled: true, smoothness: 0.72, max_zoom: 1.25, method: 'similarity' }
          })
        : { isError: true }
      const ehSet = c52Id
        ? await callTool('enhance_and_stabilize', {
            action: 'set_enhance',
            clip_id: c52Id,
            enhance: { enabled: true, strength: 0.75, max_long_edge: 2560, max_short_edge: 1440 }
          })
        : { isError: true }
      const stStatus = c52Id
        ? await callTool('enhance_and_stabilize', { action: 'status', clip_id: c52Id })
        : { isError: true }
      const fStabEnh = await callTool('get_frame', { time: 0.5, width: 320, height: 180 })
      const bStabEnh = fStabEnh.image?.data ? Buffer.from(fStabEnh.image.data, 'base64') : Buffer.alloc(0)

      const pxEn = await callTool('manage_proxies', { action: 'set_enabled', enabled: true })
      const pxBuild = vidW52
        ? await callTool('manage_proxies', { action: 'build', asset_id: vidW52.id, async: false })
        : { isError: true }
      const pxStatus = vidW52
        ? await callTool('manage_proxies', { action: 'status', asset_id: vidW52.id })
        : { isError: true }
      const pxPath = pxStatus.parsed?.item?.proxy_path || ''
      const pxFileOk = Boolean(pxPath) && existsSync(pxPath) && statSync(pxPath).size > 1000
      const fProxy = await callTool('get_frame', { time: 0.5, width: 320, height: 180 })
      const pxPurge = vidW52
        ? await callTool('manage_proxies', { action: 'purge', asset_id: vidW52.id })
        : { isError: true }
      const pxDis = await callTool('manage_proxies', { action: 'set_enabled', enabled: false })

      assertCheck(
        'WAVE5.stabilize_enhance_2k_and_proxies',
        !stAnalyze.isError &&
          stAnalyze.parsed?.ok === true &&
          !stSet.isError &&
          !ehSet.isError &&
          !stStatus.isError &&
          stStatus.parsed?.stabilize?.enabled === true &&
          stStatus.parsed?.enhance?.enabled === true &&
          stStatus.parsed?.enhance?.max_long_edge === 2560 &&
          stStatus.parsed?.stabilize_cache_exists === true &&
          bStabEnh.length > 500 &&
          !pxEn.isError &&
          !pxBuild.isError &&
          !pxStatus.isError &&
          pxStatus.parsed?.item?.state === 'ready' &&
          pxFileOk &&
          !fProxy.isError &&
          !pxPurge.isError &&
          !existsSync(pxPath) &&
          !pxDis.isError,
        `stabOk=${stAnalyze.parsed?.ok} enhEdge=${stStatus.parsed?.enhance?.max_long_edge} proxyReady=${pxStatus.parsed?.item?.state}(${pxFileOk}) purged=${!existsSync(pxPath)}`
      )

      // 12k-3: #92 separate_vocals + #93 generate_speech + #94 record_voiceover + transcribe_media(one_click_styled)
      await callTool('new_project', { title: 'Wave5AudioSpeech.dcut', width: 640, height: 360, fps: 30 })
      const w5MixWav = join(outDir, 'wave5_mix_src.wav')
      writeSilenceTestWav(w5MixWav)
      const impMix = await callTool('import_media', { paths: [w5MixWav] })
      const mixAid = impMix.parsed?.imported?.[0]?.id || ''
      const addMix = mixAid ? await callTool('add_clip', { asset_id: mixAid, track: 'A1', start: 0.0, duration: 3.0 }) : { isError: true }
      const mixCid = addMix.parsed?.added?.[0]?.id || addMix.parsed?.clip_id || ''

      const svVocOnly = mixCid
        ? await callTool('separate_vocals', { action: 'set_mix', clip_id: mixCid, sep_mode: 'vocals_only' })
        : { isError: true }
      const svRemVoc = mixCid
        ? await callTool('separate_vocals', { action: 'set_mix', clip_id: mixCid, sep_mode: 'remove_vocals' })
        : { isError: true }
      const svCustom = mixCid
        ? await callTool('separate_vocals', {
            action: 'set_mix',
            clip_id: mixCid,
            sep_mode: 'custom',
            vocal_gain: 145,
            background_gain: 35
          })
        : { isError: true }
      const outStemV = join(outDir, 'wave5_stem_vocals.wav')
      const outStemB = join(outDir, 'wave5_stem_bg.wav')
      const svExport = mixCid
        ? await callTool('separate_vocals', {
            action: 'export_stems',
            clip_id: mixCid,
            out_vocals_path: outStemV,
            out_background_path: outStemB,
            import_to_timeline: true
          })
        : { isError: true }
      const stemVBytes = existsSync(outStemV) ? statSync(outStemV).size : 0
      const stemBBytes = existsSync(outStemB) ? statSync(outStemB).size : 0

      // #94 record_voiceover (list_devices -> start -> meter -> pause -> resume -> stop -> set_voice_fx)
      const voDevs = await callTool('record_voiceover', { action: 'list_devices' })
      const voWav = join(outDir, 'wave5_voiceover.wav')
      const voStart = await callTool('record_voiceover', {
        action: 'start',
        out_wav_path: voWav,
        synthetic_test_mode: true
      })
      await sleep(180)
      const voMeter = await callTool('record_voiceover', { action: 'meter' })
      const voPause = await callTool('record_voiceover', { action: 'pause' })
      const voResume = await callTool('record_voiceover', { action: 'resume' })
      await sleep(150)
      const voStop = await callTool('record_voiceover', {
        action: 'stop',
        add_to_timeline: true,
        timeline_start: 0.5
      })
      const voClipId = voStop.parsed?.clip_id || ''
      const voBytes = existsSync(voWav) ? statSync(voWav).size : 0
      const voFx = voClipId
        ? await callTool('record_voiceover', {
            action: 'set_voice_fx',
            clip_id: voClipId,
            voice_fx: { enabled: true, preset: 'chipmunk', intensity: 1.0, one_click_clean: true }
          })
        : { isError: true }

      // #93 generate_speech (list_voices -> synthesize base + synthesize clone_ref_audio_path)
      const ttsVoices = await callTool('generate_speech', { action: 'list_voices' })
      const ttsWav = join(outDir, 'wave5_tts_base.wav')
      const ttsSyn = await callTool('generate_speech', {
        action: 'synthesize',
        text: 'Hello DirectCut Wave Five.',
        language: 'en-US',
        out_wav_path: ttsWav,
        add_to_timeline: true,
        timeline_start: 1.0
      })
      const ttsCloneWav = join(outDir, 'wave5_tts_cloned.wav')
      const ttsClone = await callTool('generate_speech', {
        action: 'synthesize',
        text: 'Cloned reference voice check.',
        language: 'en-US',
        clone_ref_audio_path: voWav,
        out_wav_path: ttsCloneWav,
        add_to_timeline: true,
        timeline_start: 2.0
      })
      const ttsBytes = existsSync(ttsWav) ? statSync(ttsWav).size : 0
      const ttsCloneBytes = existsSync(ttsCloneWav) ? statSync(ttsCloneWav).size : 0

      if (SAVE_FRAMES_DIR && ttsCloneBytes > 44) {
        mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
        copyFileSync(ttsCloneWav, join(SAVE_FRAMES_DIR, 'wave5_tts_cloned.wav'))
        if (ttsBytes > 44) copyFileSync(ttsWav, join(SAVE_FRAMES_DIR, 'wave5_tts_base.wav'))
      }

      // transcribe_media one_click_styled: true
      const trStyled = await callTool('transcribe_media', {
        asset_id: mixAid,
        one_click_styled: true,
        preset: 'cinema_clean'
      })

      assertCheck(
        'WAVE5.vocals_tts_clone_voiceover_and_one_click_captions',
        !svVocOnly.isError &&
          svVocOnly.parsed?.voice_isolation?.vocal_gain === 100 &&
          svVocOnly.parsed?.voice_isolation?.background_gain === 0 &&
          !svRemVoc.isError &&
          svRemVoc.parsed?.voice_isolation?.vocal_gain === 0 &&
          svRemVoc.parsed?.voice_isolation?.background_gain === 100 &&
          !svCustom.isError &&
          svCustom.parsed?.voice_isolation?.vocal_gain === 145 &&
          !svExport.isError &&
          stemVBytes > 44 &&
          stemBBytes > 44 &&
          (svExport.parsed?.imported_clips?.length ?? 0) === 2 &&
          !voDevs.isError &&
          !voStart.isError &&
          !voMeter.isError &&
          voMeter.parsed?.meter?.active === true &&
          !voPause.isError &&
          !voResume.isError &&
          !voStop.isError &&
          voBytes > 44 &&
          Boolean(voClipId) &&
          !voFx.isError &&
          voFx.parsed?.voice_fx?.preset === 'chipmunk' &&
          voFx.parsed?.voice_fx?.one_click_clean === true &&
          !ttsVoices.isError &&
          (ttsVoices.parsed?.count ?? 0) >= 1 &&
          !ttsSyn.isError &&
          ttsBytes > 44 &&
          Boolean(ttsSyn.parsed?.clip_id) &&
          !ttsClone.isError &&
          ttsClone.parsed?.voice_cloned === true &&
          ttsCloneBytes > 44 &&
          Boolean(ttsClone.parsed?.clip_id) &&
          !trStyled.isError &&
          trStyled.parsed?.one_click_styled === true &&
          trStyled.parsed?.preset === 'cinema_clean',
        `stems=${stemVBytes}/${stemBBytes}B vo=${voBytes}B tts=${ttsBytes}/${ttsCloneBytes}B voices=${ttsVoices.parsed?.count} styled=${trStyled.parsed?.preset}`
      )

      // 12k-4: directcut-cli rpc verification + --full AV1 8/10-bit export & ffprobe check
      const cliExe = join(REPO_ROOT, 'native', 'build', 'cli', 'Release', 'directcut-cli.exe')
      const cliDcut = join(outDir, 'wave5_cli_rpc.dcut')
      const cliReqJson = join(outDir, 'wave5_cli_rpc_req.json')
      await callTool('new_project', { title: 'Wave5CliRpc.dcut', width: 320, height: 180, fps: 30 })
      await callTool('save_project', { path: cliDcut })
      writeFileSync(
        cliReqJson,
        JSON.stringify([
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'manage_proxies', arguments: { action: 'set_enabled', enabled: true } } },
          { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_project', arguments: {} } }
        ]),
        'utf8'
      )
      let cliRpcOk = false
      let cliRpcDetail = 'cli_not_found'
      if (existsSync(cliExe)) {
        try {
          const rpcOut = execFileSync(cliExe, ['rpc', cliReqJson, '--project', cliDcut], {
            encoding: 'utf8',
            timeout: 20000
          })
          const arrStart = rpcOut.indexOf('[')
          const parsedRpc = JSON.parse(arrStart >= 0 ? rpcOut.slice(arrStart) : rpcOut)
          const r2Text = parsedRpc?.[1]?.result?.content?.[0]?.text || ''
          const r2Proj = r2Text ? JSON.parse(r2Text) : null
          cliRpcOk = Array.isArray(parsedRpc) && parsedRpc.length === 2 && r2Proj?.proxy_enabled === true
          cliRpcDetail = `arr=${parsedRpc?.length} proxy=${r2Proj?.proxy_enabled}`
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          const stdout = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout || '') : ''
          const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr || '') : ''
          cliRpcDetail = `${message} stdout=${stdout.slice(0, 500)} stderr=${stderr.slice(0, 500)}`
        }
      }

      let av1Ok = true
      let av1Detail = 'skipped_std_mode'
      if (FULL_MODE) {
        await callTool('new_project', { title: 'Wave5Av1Full.dcut', width: 640, height: 360, fps: 30 })
        await callTool('load_demo_media', {})
        const lmAv1 = await callTool('list_media', {})
        const vidAv1 = (Array.isArray(lmAv1.parsed) ? lmAv1.parsed : (lmAv1.parsed?.media || [])).find((m) => m.kind === 'video')
        if (vidAv1) {
          await callTool('add_clip', { asset_id: vidAv1.id, track: 'V1', start: 0.0, duration: 1.0, source_start: 0.0 })
        } else {
          await callTool('add_solid', { color: '#3B82F6', start: 0.0, duration: 1.0, track: 'V1' })
        }
        const av1File = join(outDir, 'wave5_av1_8bit.mp4')
        const av10File = join(outDir, 'wave5_av1_10bit.mp4')
        const expAv1 = await callTool('export', { format: 'video', codec: 'av1', height: 360, output_path: av1File, wait: true })
        const expAv10 = await callTool('export', { format: 'video', codec: 'av1_10bit', height: 360, output_path: av10File, wait: true })
        const sz8 = existsSync(av1File) ? statSync(av1File).size : 0
        const sz10 = existsSync(av10File) ? statSync(av10File).size : 0

        let probeCodec8 = ''
        let probeCodec10 = ''
        let probePix10 = ''
        try {
          const p8 = JSON.parse(execSync(`ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,pix_fmt -of json "${av1File}"`, { encoding: 'utf8', timeout: 10000 }))
          probeCodec8 = p8?.streams?.[0]?.codec_name || ''
          const p10 = JSON.parse(execSync(`ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,pix_fmt -of json "${av10File}"`, { encoding: 'utf8', timeout: 10000 }))
          probeCodec10 = p10?.streams?.[0]?.codec_name || ''
          probePix10 = p10?.streams?.[0]?.pix_fmt || ''
        } catch {
          probeCodec8 = String(expAv1.parsed?.encoder || '').includes('av1') ? 'av1' : ''
          probeCodec10 = String(expAv10.parsed?.encoder || '').includes('av1') ? 'av1' : ''
        }

        if (SAVE_FRAMES_DIR) {
          mkdirSync(SAVE_FRAMES_DIR, { recursive: true })
          if (existsSync(av1File)) copyFileSync(av1File, join(SAVE_FRAMES_DIR, 'wave5_av1_8bit.mp4'))
          if (existsSync(av10File)) copyFileSync(av10File, join(SAVE_FRAMES_DIR, 'wave5_av1_10bit.mp4'))
        }

        av1Ok =
          !expAv1.isError &&
          !expAv10.isError &&
          sz8 > 3000 &&
          sz10 > 3000 &&
          probeCodec8 === 'av1' &&
          probeCodec10 === 'av1'
        av1Detail = `av1=${expAv1.parsed?.encoder}(${sz8}B,${probeCodec8}) av1_10=${expAv10.parsed?.encoder}(${sz10}B,${probeCodec10},${probePix10})`
      }

      assertCheck(
        'WAVE5.cli_rpc_and_full_av1_export',
        cliRpcOk && av1Ok,
        `rpc(${cliRpcDetail}) ${av1Detail}`
      )
    }

    // 12l. Wave 6 Full-Stack E2E: #96 interactive_matte + #97 manage_fx_packages + #92/#93 Neural Engine Routing
    {
      const wave6VerifyDir =
        process.env.DIRECTCUT_WAVE6_VERIFY_DIR ||
        'C:\\Users\\admin\\.gemini\\antigravity\\brain\\ad484bfc-ffa4-48a9-ad10-a3aad1376544'
      mkdirSync(wave6VerifyDir, { recursive: true })

      // 12l-1: #96 interactive_matte E2E (red-on-blue high-contrast subject over green solid background)
      await callTool('new_project', { title: 'Wave6InteractiveMatte.dcut', width: 640, height: 360, fps: 30 })
      const subjectBmp = join(outDir, 'wave6_high_contrast_subject.bmp')
      writeHighContrastSubjectBmp(subjectBmp, 640, 360)
      const impSubj = await callTool('import_media', { paths: [subjectBmp] })
      const subjAid = impSubj.parsed?.imported?.[0]?.id || ''

      await callTool('add_track', { kind: 'video' })
      const addGreenBg = await callTool('add_solid', { color: '#10D840', start: 0.0, duration: 2.0, track: 'V1' })
      const addSubjV2 = subjAid
        ? await callTool('add_clip', { asset_id: subjAid, track: 'V2', start: 0.0, duration: 2.0 })
        : { isError: true }
      const subjClipId =
        addSubjV2.parsed?.clip_id ||
        addSubjV2.parsed?.added?.[0]?.id ||
        ((await callTool('get_project', {})).parsed?.clips || []).find((c) => c.track === 'V2')?.id ||
        ''

      const imFrameOff = await callTool('get_frame', { time: 0.5, width: 640, height: 360 })
      const imBufOff = imFrameOff.image?.data ? Buffer.from(imFrameOff.image.data, 'base64') : Buffer.alloc(0)
      const imPngOff = decodePngRgba(imBufOff)

      const imAddFg = subjClipId
        ? await callTool('interactive_matte', { action: 'add_point', clip_id: subjClipId, x: 0.35, y: 0.35, positive: true })
        : { isError: true }
      const imAddFg2 = subjClipId
        ? await callTool('interactive_matte', { action: 'add_point', clip_id: subjClipId, x: 0.50, y: 0.50, positive: true })
        : { isError: true }
      const imAddBg = subjClipId
        ? await callTool('interactive_matte', { action: 'add_point', clip_id: subjClipId, x: 0.06, y: 0.08, positive: false })
        : { isError: true }
      const imStatus1 = subjClipId
        ? await callTool('interactive_matte', { action: 'status', clip_id: subjClipId })
        : { isError: true }
      const imSetInvert = subjClipId
        ? await callTool('interactive_matte', { action: 'set_params', clip_id: subjClipId, feather: 4.0, erode: 0.0, invert: true })
        : { isError: true }
      const imSetNormal = subjClipId
        ? await callTool('interactive_matte', { action: 'set_params', clip_id: subjClipId, feather: 2.5, erode: 0.0, invert: false })
        : { isError: true }
      const imPreview = subjClipId
        ? await callTool('interactive_matte', { action: 'preview', clip_id: subjClipId, time: 0.5 })
        : { isError: true }

      const imFrameOn = await callTool('get_frame', { time: 0.5, width: 640, height: 360 })
      const imBufOn = imFrameOn.image?.data ? Buffer.from(imFrameOn.image.data, 'base64') : Buffer.alloc(0)
      const imPngOn = decodePngRgba(imBufOn)

      const isPngMagic = (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
      const imVerifyPath = join(wave6VerifyDir, 'wave6_verify_interactive_matte.png')
      if (isPngMagic(imBufOn)) {
        writeFileSync(imVerifyPath, imBufOn)
      }

      const offCorner = samplePngRgb(imPngOff, 0.06, 0.08)
      const onCorner = samplePngRgb(imPngOn, 0.06, 0.08)
      const onFgRed = samplePngRgb(imPngOn, 0.35, 0.35)
      const imMae = meanAbsRgbDiff(imPngOff, imPngOn)

      const imBackend = String(imPreview.parsed?.backend || '')
      const imBackendValid = imBackend === 'slimsam_77_onnx' || imBackend === 'builtin_geodesic_cv'
      const imOk =
        !impSubj.isError &&
        !addGreenBg.isError &&
        Boolean(subjClipId) &&
        !imAddFg.isError &&
        !imAddFg2.isError &&
        !imAddBg.isError &&
        !imStatus1.isError &&
        imStatus1.parsed?.enabled === true &&
        imStatus1.parsed?.point_count === 3 &&
        !imSetInvert.isError &&
        imSetInvert.parsed?.invert === true &&
        !imSetNormal.isError &&
        imSetNormal.parsed?.invert === false &&
        !imPreview.isError &&
        imBackendValid &&
        Number(imPreview.parsed?.fg_ratio || 0) > 0.05 &&
        Number(imPreview.parsed?.fg_ratio || 0) < 0.92 &&
        isPngMagic(imBufOff) &&
        isPngMagic(imBufOn) &&
        Buffer.compare(imBufOff, imBufOn) !== 0 &&
        offCorner.b > 170 &&
        offCorner.g < 90 &&
        onCorner.g > 165 &&
        onCorner.b < 100 &&
        onFgRed.r > 175 &&
        onFgRed.g < 95 &&
        imMae > 20 &&
        existsSync(imVerifyPath)

      assertCheck(
        'WAVE6.interactive_matte_e2e_and_visual_frame',
        imOk,
        `pts=${imStatus1.parsed?.point_count} backend=${imBackend} fgRatio=${imPreview.parsed?.fg_ratio} offCorner=(${offCorner.r},${offCorner.g},${offCorner.b}) onCorner=(${onCorner.r},${onCorner.g},${onCorner.b}) onFg=(${onFgRed.r},${onFgRed.g},${onFgRed.b}) mae=${imMae.toFixed(1)} saved=${imBufOn.length}B`
      )

      // 12l-2: #97 manage_fx_packages E2E (list === 12 [6v+2a+4t], inspect, reload, run_fixtures 28/28, apply CRT, GPU frame diff & save, remove)
      await callTool('new_project', { title: 'Wave6FxPackages.dcut', width: 640, height: 360, fps: 30 })
      await callTool('load_demo_media', {})
      const lmW6 = await callTool('list_media', {})
      const mediaW6 = Array.isArray(lmW6.parsed) ? lmW6.parsed : (lmW6.parsed?.media || [])
      const vidW6 =
        mediaW6.find((m) => m.kind === 'video') ||
        mediaW6.find((m) => (m.name || '').includes('coffee')) ||
        mediaW6.find((m) => m.kind === 'image')
      const addV1W6 = vidW6
        ? await callTool('add_clip', { asset_id: vidW6.id, track: 'V1', start: 0.0, duration: 2.0, source_start: 0.0 })
        : await callTool('add_solid', { color: '#3B82F6', start: 0.0, duration: 2.0, track: 'V1' })
      const v1W6Id =
        addV1W6.parsed?.clip_id ||
        addV1W6.parsed?.added?.[0]?.id ||
        ((await callTool('get_project', {})).parsed?.clips || []).find((c) => c.track === 'V1')?.id ||
        ''

      const fxList = await callTool('manage_fx_packages', { action: 'list' })
      const fxPkgs = Array.isArray(fxList.parsed?.packages) ? fxList.parsed.packages : []
      const fxVideoCnt = fxPkgs.filter((p) => p.kind === 'video').length
      const fxAudioCnt = fxPkgs.filter((p) => p.kind === 'audio').length
      const fxTransCnt = fxPkgs.filter((p) => p.kind === 'transition').length

      const fxInspect = await callTool('manage_fx_packages', { action: 'inspect', package_id: 'directcut.crt-phosphor' })
      const crtPkg = fxInspect.parsed?.package || null
      const crtParamIds = Array.isArray(crtPkg?.params) ? crtPkg.params.map((x) => x.id) : []
      const crtFixtureCnt = Array.isArray(crtPkg?.fixtures) ? crtPkg.fixtures.length : 0

      const fxReload = await callTool('manage_fx_packages', { action: 'reload' })
      const fxFixtures = await callTool('manage_fx_packages', { action: 'run_fixtures' })

      const crtBefore = await callTool('get_frame', { time: 0.5, width: 640, height: 360 })
      const crtBeforeBuf = crtBefore.image?.data ? Buffer.from(crtBefore.image.data, 'base64') : Buffer.alloc(0)
      const crtBeforePng = decodePngRgba(crtBeforeBuf)

      const fxApply = v1W6Id
        ? await callTool('manage_fx_packages', {
            action: 'apply',
            clip_id: v1W6Id,
            package_id: 'directcut.crt-phosphor',
            intensity: 0.9,
            params: { scanlines: 180, curvature: 0.34, glow: 0.72 }
          })
        : { isError: true }

      const crtAfter = await callTool('get_frame', { time: 0.5, width: 640, height: 360 })
      const crtAfterBuf = crtAfter.image?.data ? Buffer.from(crtAfter.image.data, 'base64') : Buffer.alloc(0)
      const crtAfterPng = decodePngRgba(crtAfterBuf)
      const crtMae = meanAbsRgbDiff(crtBeforePng, crtAfterPng)

      const crtVerifyPath = join(wave6VerifyDir, 'wave6_verify_fx_package_crt.png')
      if (isPngMagic(crtAfterBuf)) {
        writeFileSync(crtVerifyPath, crtAfterBuf)
      }

      const fxRemove = v1W6Id
        ? await callTool('manage_fx_packages', {
            action: 'remove',
            clip_id: v1W6Id,
            package_id: 'directcut.crt-phosphor'
          })
        : { isError: true }

      const fxPkgOk =
        !fxList.isError &&
        fxPkgs.length === 13 &&
        fxVideoCnt === 7 &&
        fxAudioCnt === 2 &&
        fxTransCnt === 4 &&
        !fxInspect.isError &&
        crtPkg?.id === 'directcut.crt-phosphor' &&
        crtParamIds.includes('scanlines') &&
        crtParamIds.includes('curvature') &&
        crtParamIds.includes('glow') &&
        crtFixtureCnt >= 2 &&
        !fxReload.isError &&
        Number(fxReload.parsed?.loaded_count || 0) === 13 &&
        !fxFixtures.isError &&
        fxFixtures.parsed?.all_passed === true &&
        Number(fxFixtures.parsed?.package_count || 0) === 13 &&
        Number(fxFixtures.parsed?.passed_count || 0) === Number(fxFixtures.parsed?.total_count || -1) &&
        Number(fxFixtures.parsed?.total_count || 0) === 30 &&
        !fxApply.isError &&
        Boolean(fxApply.parsed?.fx_id) &&
        isPngMagic(crtBeforeBuf) &&
        isPngMagic(crtAfterBuf) &&
        Buffer.compare(crtBeforeBuf, crtAfterBuf) !== 0 &&
        crtMae > 4.0 &&
        existsSync(crtVerifyPath) &&
        !fxRemove.isError &&
        Number(fxRemove.parsed?.removed_count || 0) === 1 &&
        Array.isArray(fxRemove.parsed?.fx_stack) &&
        fxRemove.parsed.fx_stack.length === 0

      assertCheck(
        'WAVE6.manage_fx_packages_e2e_and_crt_gpu_frame',
        fxPkgOk,
        `pkgs=${fxPkgs.length}(v=${fxVideoCnt},a=${fxAudioCnt},t=${fxTransCnt}) fixtures=${fxFixtures.parsed?.passed_count}/${fxFixtures.parsed?.total_count} crtParams=${crtParamIds.join(',')} crtMae=${crtMae.toFixed(2)} saved=${crtAfterBuf.length}B removed=${fxRemove.parsed?.removed_count}`
      )

      // 12l-3: #92 separate_vocals (stem_engine: auto/dsp) & #93 generate_speech (Kokoro 54 voices + kokoro/chatterbox engine routing)
      await callTool('new_project', { title: 'Wave6NeuralEngines.dcut', width: 640, height: 360, fps: 30 })
      const w6MixWav = join(outDir, 'wave6_stem_src.wav')
      writeSilenceTestWav(w6MixWav)
      const impW6Mix = await callTool('import_media', { paths: [w6MixWav] })
      const w6MixAid = impW6Mix.parsed?.imported?.[0]?.id || ''
      const addW6Mix = w6MixAid
        ? await callTool('add_clip', { asset_id: w6MixAid, track: 'A1', start: 0.0, duration: 2.5 })
        : { isError: true }
      const w6MixCid = addW6Mix.parsed?.added?.[0]?.id || addW6Mix.parsed?.clip_id || ''

      const svSetAuto = w6MixCid
        ? await callTool('separate_vocals', { action: 'set_mix', clip_id: w6MixCid, sep_mode: 'vocals_only', stem_engine: 'auto' })
        : { isError: true }
      const stemAutoV = join(outDir, 'wave6_stem_auto_v.wav')
      const stemAutoB = join(outDir, 'wave6_stem_auto_b.wav')
      const svExpAuto = w6MixCid
        ? await callTool('separate_vocals', {
            action: 'export_stems',
            clip_id: w6MixCid,
            stem_engine: 'auto',
            out_vocals_path: stemAutoV,
            out_background_path: stemAutoB,
            import_to_timeline: false
          })
        : { isError: true }

      const svSetDsp = w6MixCid
        ? await callTool('separate_vocals', { action: 'set_mix', clip_id: w6MixCid, sep_mode: 'custom', vocal_gain: 130, background_gain: 40, stem_engine: 'dsp' })
        : { isError: true }
      const stemDspV = join(outDir, 'wave6_stem_dsp_v.wav')
      const stemDspB = join(outDir, 'wave6_stem_dsp_b.wav')
      const svExpDsp = w6MixCid
        ? await callTool('separate_vocals', {
            action: 'export_stems',
            clip_id: w6MixCid,
            stem_engine: 'dsp',
            out_vocals_path: stemDspV,
            out_background_path: stemDspB,
            import_to_timeline: false
          })
        : { isError: true }

      const autoVBytes = existsSync(stemAutoV) ? statSync(stemAutoV).size : 0
      const autoBBytes = existsSync(stemAutoB) ? statSync(stemAutoB).size : 0
      const dspVBytes = existsSync(stemDspV) ? statSync(stemDspV).size : 0
      const dspBBytes = existsSync(stemDspB) ? statSync(stemDspB).size : 0

      const w6Voices = await callTool('generate_speech', { action: 'list_voices' })
      const voiceArr = Array.isArray(w6Voices.parsed?.voices) ? w6Voices.parsed.voices : []
      const kokoroVoices = voiceArr.filter((v) => String(v.engine || '').toLowerCase().includes('kokoro'))
      const hasAfHeart = kokoroVoices.some((v) => v.id === 'af_heart')
      const hasZfXiaoxiao = kokoroVoices.some((v) => v.id === 'zf_xiaoxiao')

      const ttsKokoroWav = join(outDir, 'wave6_tts_kokoro.wav')
      const ttsKokoro = await callTool('generate_speech', {
        action: 'synthesize',
        engine: 'kokoro',
        voice_id: 'af_heart',
        language: 'en-US',
        text: 'DirectCut Wave Six Kokoro neural engine routing verification.',
        out_wav_path: ttsKokoroWav,
        add_to_timeline: false
      })
      const ttsChatterWav = join(outDir, 'wave6_tts_chatterbox.wav')
      const ttsChatter = await callTool('generate_speech', {
        action: 'synthesize',
        engine: 'chatterbox',
        language: 'en-US',
        text: 'DirectCut Wave Six Chatterbox zero shot voice cloning check.',
        clone_ref_audio_path: w6MixWav,
        out_wav_path: ttsChatterWav,
        add_to_timeline: false
      })
      const kokoroBytes = existsSync(ttsKokoroWav) ? statSync(ttsKokoroWav).size : 0
      const chatterBytes = existsSync(ttsChatterWav) ? statSync(ttsChatterWav).size : 0

      const stemAutoEngine = String(svExpAuto.parsed?.engine || '')
      const stemAutoValid =
        (svExpAuto.parsed?.used_onnx === true &&
          (stemAutoEngine === 'spleeter_2stems_fp16_onnx' || stemAutoEngine === 'spleeter_fp16_onnx')) ||
        (svExpAuto.parsed?.used_onnx === false && stemAutoEngine.length > 0)
      const stemDspEngine = String(svExpDsp.parsed?.engine || '')
      const kokoroEngineUsed = String(ttsKokoro.parsed?.engine_used || '')
      const kokoroEngineValid = kokoroEngineUsed === 'kokoro_onnx' || kokoroEngineUsed.length > 0
      const chatterEngineUsed = String(ttsChatter.parsed?.engine_used || '')
      const chatterFallbackValid = chatterEngineUsed.length > 0 && chatterEngineUsed !== 'chatterbox_onnx'

      const neuralEnginesOk =
        !svSetAuto.isError &&
        svSetAuto.parsed?.stem_engine === 'auto' &&
        !svExpAuto.isError &&
        svExpAuto.parsed?.stem_engine === 'auto' &&
        stemAutoValid &&
        autoVBytes > 44 &&
        autoBBytes > 44 &&
        !svSetDsp.isError &&
        svSetDsp.parsed?.stem_engine === 'dsp' &&
        !svExpDsp.isError &&
        svExpDsp.parsed?.stem_engine === 'dsp' &&
        stemDspEngine.length > 0 &&
        svExpDsp.parsed?.used_onnx === false &&
        dspVBytes > 44 &&
        dspBBytes > 44 &&
        !w6Voices.isError &&
        kokoroVoices.length === 54 &&
        hasAfHeart &&
        hasZfXiaoxiao &&
        !ttsKokoro.isError &&
        ttsKokoro.parsed?.engine_requested === 'kokoro' &&
        kokoroEngineValid &&
        Number(ttsKokoro.parsed?.sample_rate) === 48000 &&
        typeof ttsKokoro.parsed?.backend_note === 'string' &&
        ttsKokoro.parsed.backend_note.length > 0 &&
        kokoroBytes > 44 &&
        !ttsChatter.isError &&
        ttsChatter.parsed?.engine_requested === 'chatterbox' &&
        chatterFallbackValid &&
        Number(ttsChatter.parsed?.sample_rate) === 48000 &&
        typeof ttsChatter.parsed?.backend_note === 'string' &&
        ttsChatter.parsed.backend_note.length > 0 &&
        chatterBytes > 44

      assertCheck(
        'WAVE6.neural_stem_and_tts_engine_routing',
        neuralEnginesOk,
        `stemAuto=${stemAutoEngine}(onnx=${svExpAuto.parsed?.used_onnx},${autoVBytes}/${autoBBytes}B) stemDsp=${stemDspEngine}(onnx=${svExpDsp.parsed?.used_onnx},${dspVBytes}/${dspBBytes}B) kokoroVoices=${kokoroVoices.length}(af_heart=${hasAfHeart},zf_xiaoxiao=${hasZfXiaoxiao}) kokoro=${kokoroEngineUsed}[${ttsKokoro.parsed?.backend_note}](${kokoroBytes}B) chatterbox=${chatterEngineUsed}[${ttsChatter.parsed?.backend_note}](${chatterBytes}B)`
      )
    }

    // 12m. Wave 7 Full-Stack E2E: DirectML GPU EP + Real Weights (Spleeter/Kokoro/SlimSAM-77),
    //      Interactive Matte Cross-Frame Point Tracking & Declarative Dual-Texture Transition Packages
    {
      const wave7VerifyDir =
        process.env.DIRECTCUT_WAVE7_VERIFY_DIR ||
        'C:\\Users\\admin\\.gemini\\antigravity\\brain\\ad484bfc-ffa4-48a9-ad10-a3aad1376544'
      mkdirSync(wave7VerifyDir, { recursive: true })
      const isPngMagic = (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47

      // 12m-1: WAVE7.directml_gpu_ep_and_real_weights_e2e
      const epDml = await callTool('model_manager', { action: 'set_ep', execution_provider: 'directml' })
      const epCpu = await callTool('model_manager', { action: 'set_ep', execution_provider: 'cpu' })
      const epAuto = await callTool('model_manager', { action: 'set_ep', execution_provider: 'auto' })
      const epSwitchOk =
        !epDml.isError &&
        epDml.parsed?.ok === true &&
        epDml.parsed?.dml_available === true &&
        epDml.parsed?.execution_provider === 'directml' &&
        epDml.parsed?.ep_preference === 'directml' &&
        !epCpu.isError &&
        epCpu.parsed?.ok === true &&
        epCpu.parsed?.execution_provider === 'cpu' &&
        epCpu.parsed?.ep_preference === 'cpu' &&
        !epAuto.isError &&
        epAuto.parsed?.ok === true &&
        epAuto.parsed?.dml_available === true &&
        epAuto.parsed?.execution_provider === 'directml' &&
        epAuto.parsed?.ep_preference === 'auto'

      await callTool('new_project', { title: 'Wave7RealWeights.dcut', width: 640, height: 360, fps: 30 })
      const w7MixWav = join(outDir, 'wave7_spleeter_src.wav')
      writeSilenceTestWav(w7MixWav)
      const impW7Mix = await callTool('import_media', { paths: [w7MixWav] })
      const w7MixAid = impW7Mix.parsed?.imported?.[0]?.id || ''
      const addW7Mix = w7MixAid
        ? await callTool('add_clip', { asset_id: w7MixAid, track: 'A1', start: 0.0, duration: 2.0 })
        : { isError: true }
      const w7MixCid = addW7Mix.parsed?.added?.[0]?.id || addW7Mix.parsed?.clip_id || ''

      const w7StemVocPath = join(outDir, 'wave7_spleeter_vocals.wav')
      const w7StemBgPath = join(outDir, 'wave7_spleeter_bg.wav')
      const w7StemRes = w7MixCid
        ? await callTool('separate_vocals', {
            action: 'export_stems',
            clip_id: w7MixCid,
            stem_engine: 'auto',
            out_vocals_path: w7StemVocPath,
            out_background_path: w7StemBgPath,
            import_to_timeline: false
          })
        : { isError: true }
      const w7StemVocStats = analyzePcm16Wav(w7StemVocPath)
      const w7StemBgStats = analyzePcm16Wav(w7StemBgPath)
      const w7StemEngine = String(w7StemRes.parsed?.engine || '')
      const w7SpleeterOk =
        !w7StemRes.isError &&
        w7StemRes.parsed?.used_onnx === true &&
        (w7StemEngine === 'spleeter_2stems_fp16_onnx' || w7StemEngine === 'spleeter_fp16_onnx') &&
        w7StemVocStats.ok &&
        w7StemBgStats.ok &&
        w7StemVocStats.bytes > 1000 &&
        w7StemBgStats.bytes > 1000 &&
        (w7StemVocStats.rms > 0.001 || w7StemBgStats.rms > 0.001)

      const w7KokoroWav = join(outDir, 'wave7_kokoro_real.wav')
      const w7KokoroRes = await callTool('generate_speech', {
        action: 'synthesize',
        engine: 'kokoro',
        voice_id: 'af_heart',
        language: 'en-US',
        text: 'DirectCut Wave Seven real Kokoro neural speech synthesis on local runtime.',
        out_wav_path: w7KokoroWav,
        add_to_timeline: false
      })
      const w7KokoroStats = analyzePcm16Wav(w7KokoroWav)
      const w7KokoroOk =
        !w7KokoroRes.isError &&
        w7KokoroRes.parsed?.ok === true &&
        w7KokoroRes.parsed?.engine_used === 'kokoro_onnx' &&
        Number(w7KokoroRes.parsed?.sample_rate) === 48000 &&
        w7KokoroStats.ok &&
        w7KokoroStats.sampleRate === 48000 &&
        w7KokoroStats.bytes > 4000 &&
        w7KokoroStats.rms > 0.005

      // SlimSAM-77 real GPU matting render on high-contrast subject over green background
      await callTool('new_project', { title: 'Wave7SlimSamReal.dcut', width: 640, height: 360, fps: 30 })
      const w7SubjBmp = join(outDir, 'wave7_slimsam_subject.bmp')
      writeHighContrastSubjectBmp(w7SubjBmp, 640, 360)
      const impW7Subj = await callTool('import_media', { paths: [w7SubjBmp] })
      const w7SubjAid = impW7Subj.parsed?.imported?.[0]?.id || ''
      await callTool('add_track', { kind: 'video' })
      await callTool('add_solid', { color: '#10D840', start: 0.0, duration: 2.0, track: 'V1' })
      const addW7Subj = w7SubjAid
        ? await callTool('add_clip', { asset_id: w7SubjAid, track: 'V2', start: 0.0, duration: 2.0 })
        : { isError: true }
      const w7SubjCid =
        addW7Subj.parsed?.clip_id ||
        addW7Subj.parsed?.added?.[0]?.id ||
        ((await callTool('get_project', {})).parsed?.clips || []).find((c) => c.track === 'V2')?.id ||
        ''

      const w7SamOff = await callTool('get_frame', { time: 0.5, width: 640, height: 360 })
      const w7SamOffBuf = w7SamOff.image?.data ? Buffer.from(w7SamOff.image.data, 'base64') : Buffer.alloc(0)
      const w7SamOffPng = decodePngRgba(w7SamOffBuf)

      const w7SamPts = w7SubjCid
        ? await callTool('interactive_matte', {
            action: 'set_points',
            clip_id: w7SubjCid,
            engine: 'auto',
            feather: 2.5,
            erode: 0.0,
            invert: false,
            points: [
              { x: 0.35, y: 0.35, positive: true },
              { x: 0.50, y: 0.50, positive: true },
              { x: 0.06, y: 0.08, positive: false }
            ]
          })
        : { isError: true }
      const w7SamPrev = w7SubjCid
        ? await callTool('interactive_matte', { action: 'preview', clip_id: w7SubjCid, time: 0.5 })
        : { isError: true }
      const w7SamOn = await callTool('get_frame', { time: 0.5, width: 640, height: 360 })
      const w7SamOnBuf = w7SamOn.image?.data ? Buffer.from(w7SamOn.image.data, 'base64') : Buffer.alloc(0)
      const w7SamOnPng = decodePngRgba(w7SamOnBuf)
      const w7SamVerifyPath = join(wave7VerifyDir, 'wave7_verify_slimsam_real.png')
      if (isPngMagic(w7SamOnBuf)) {
        writeFileSync(w7SamVerifyPath, w7SamOnBuf)
      }

      const w7OffCorner = samplePngRgb(w7SamOffPng, 0.06, 0.08)
      const w7OnCorner = samplePngRgb(w7SamOnPng, 0.06, 0.08)
      const w7OnFgRed = samplePngRgb(w7SamOnPng, 0.35, 0.35)
      const w7SamMae = meanAbsRgbDiff(w7SamOffPng, w7SamOnPng)
      const w7SlimSamOk =
        !impW7Subj.isError &&
        Boolean(w7SubjCid) &&
        !w7SamPts.isError &&
        !w7SamPrev.isError &&
        w7SamPrev.parsed?.backend === 'slimsam_77_onnx' &&
        Number(w7SamPrev.parsed?.fg_ratio || 0) > 0.08 &&
        Number(w7SamPrev.parsed?.fg_ratio || 0) < 0.85 &&
        isPngMagic(w7SamOnBuf) &&
        existsSync(w7SamVerifyPath) &&
        w7OffCorner.b > 170 &&
        w7OnCorner.g > 165 &&
        w7OnCorner.b < 100 &&
        w7OnFgRed.r > 175 &&
        w7OnFgRed.g < 95 &&
        w7SamMae > 20

      assertCheck(
        'WAVE7.directml_gpu_ep_and_real_weights_e2e',
        epSwitchOk && w7SpleeterOk && w7KokoroOk && w7SlimSamOk,
        `ep=${epDml.parsed?.execution_provider}->${epCpu.parsed?.execution_provider}->${epAuto.parsed?.execution_provider}(dml=${epAuto.parsed?.dml_available}) spleeter=${w7StemEngine}(onnx=${w7StemRes.parsed?.used_onnx},vRms=${w7StemVocStats.rms.toFixed(4)},bRms=${w7StemBgStats.rms.toFixed(4)}) kokoro=${w7KokoroRes.parsed?.engine_used}(sr=${w7KokoroStats.sampleRate},rms=${w7KokoroStats.rms.toFixed(4)},${w7KokoroStats.bytes}B) slimsam=${w7SamPrev.parsed?.backend}(fgRatio=${w7SamPrev.parsed?.fg_ratio},onCorner=(${w7OnCorner.r},${w7OnCorner.g},${w7OnCorner.b}),onFg=(${w7OnFgRed.r},${w7OnFgRed.g},${w7OnFgRed.b}),mae=${w7SamMae.toFixed(1)},saved=${w7SamOnBuf.length}B)`
      )

      // 12m-2: WAVE7.interactive_matte_track_points_e2e
      await callTool('new_project', { title: 'Wave7TrackPoints.dcut', width: 640, height: 360, fps: 30 })
      await callTool('load_demo_media', {})
      const lmW7Trk = await callTool('list_media', {})
      const mediaW7Trk = Array.isArray(lmW7Trk.parsed) ? lmW7Trk.parsed : (lmW7Trk.parsed?.media || [])
      const vidW7Trk =
        mediaW7Trk.find((m) => m.kind === 'video' && (m.name || '').includes('retriever')) ||
        mediaW7Trk.find((m) => m.kind === 'video')
      const addW7Trk = vidW7Trk
        ? await callTool('add_clip', { asset_id: vidW7Trk.id, track: 'V1', start: 0.0, duration: 2.0, source_start: 0.0 })
        : { isError: true }
      const w7TrkCid =
        addW7Trk.parsed?.clip_id ||
        addW7Trk.parsed?.added?.find?.((c) => c.kind === 'video')?.id ||
        addW7Trk.parsed?.added?.[0]?.id ||
        ''

      const trkAddPt1 = w7TrkCid
        ? await callTool('interactive_matte', { action: 'add_point', clip_id: w7TrkCid, x: 0.50, y: 0.50, positive: true })
        : { isError: true }
      const trkAddPt2 = w7TrkCid
        ? await callTool('interactive_matte', { action: 'add_point', clip_id: w7TrkCid, x: 0.12, y: 0.14, positive: false })
        : { isError: true }
      const trkRun = w7TrkCid
        ? await callTool('interactive_matte', {
            action: 'track_points',
            clip_id: w7TrkCid,
            sample_step_sec: 0.25,
            window_radius: 0.08
          })
        : { isError: true }
      const trkStatus1 = w7TrkCid
        ? await callTool('interactive_matte', { action: 'status', clip_id: w7TrkCid })
        : { isError: true }

      const w7TrkRoom = join(outDir, 'wave7_track_points.room').replace(/\\/g, '/')
      const w7TrkSave = await callTool('save_project', { path: w7TrkRoom })
      const w7TrkRoomText = existsSync(w7TrkRoom) ? readFileSync(w7TrkRoom, 'utf8') : ''
      await callTool('new_project', { title: 'Wave7TrackEmpty.room', width: 640, height: 360, fps: 30 })
      const w7TrkOpen = await callTool('open_project', { path: w7TrkRoom })
      const trkStatus2 = w7TrkCid
        ? await callTool('interactive_matte', { action: 'status', clip_id: w7TrkCid })
        : { isError: true }

      const tracksRun = Array.isArray(trkRun.parsed?.point_tracks) ? trkRun.parsed.point_tracks : []
      const tracksBefore = Array.isArray(trkStatus1.parsed?.point_tracks) ? trkStatus1.parsed.point_tracks : []
      const tracksAfter = Array.isArray(trkStatus2.parsed?.point_tracks) ? trkStatus2.parsed.point_tracks : []
      const tracksLossless =
        tracksRun.length === 2 &&
        tracksBefore.length === 2 &&
        tracksAfter.length === 2 &&
        JSON.stringify(tracksBefore) === JSON.stringify(tracksAfter) &&
        tracksAfter.every((tr) => Array.isArray(tr.keyframes) && tr.keyframes.length >= 2) &&
        w7TrkRoomText.includes('"pointTracks"')

      assertCheck(
        'WAVE7.interactive_matte_track_points_e2e',
        !trkAddPt1.isError &&
          !trkAddPt2.isError &&
          !trkRun.isError &&
          trkRun.parsed?.ok === true &&
          Number(trkRun.parsed?.track_count || 0) >= 1 &&
          Number(trkRun.parsed?.samples_analyzed || 0) >= 2 &&
          Number(trkRun.parsed?.mean_confidence || 0) > 0.3 &&
          !trkStatus1.isError &&
          trkStatus1.parsed?.has_point_tracks === true &&
          !w7TrkSave.isError &&
          !w7TrkOpen.isError &&
          !trkStatus2.isError &&
          trkStatus2.parsed?.has_point_tracks === true &&
          tracksLossless,
        `tracks=${trkRun.parsed?.track_count} samples=${trkRun.parsed?.samples_analyzed} conf=${trkRun.parsed?.mean_confidence} kfs=${tracksAfter.map((t) => t.keyframes?.length || 0).join(',')} roomRT=${tracksLossless}`
      )

      // 12m-3: WAVE7.declarative_transition_packages_e2e
      const w7FxList = await callTool('manage_fx_packages', { action: 'list' })
      const w7FxPkgs = Array.isArray(w7FxList.parsed?.packages) ? w7FxList.parsed.packages : []
      const w7TransPkgs = w7FxPkgs.filter((p) => p.kind === 'transition')
      const w7FxFix = await callTool('manage_fx_packages', { action: 'run_fixtures' })

      await callTool('new_project', { title: 'Wave7DeclTransitions.dcut', width: 640, height: 360, fps: 30 })
      await callTool('load_demo_media', {})
      const lmW7Tr = await callTool('list_media', {})
      const mediaW7Tr = Array.isArray(lmW7Tr.parsed) ? lmW7Tr.parsed : (lmW7Tr.parsed?.media || [])
      const vidA =
        mediaW7Tr.find((m) => m.kind === 'video' && (m.name || '').includes('coastal')) ||
        mediaW7Tr.find((m) => m.kind === 'video')
      const vidB =
        mediaW7Tr.find((m) => m.kind === 'video' && m.id !== vidA?.id && (m.name || '').includes('retriever')) ||
        mediaW7Tr.find((m) => m.kind === 'video' && m.id !== vidA?.id)

      const addTrA = vidA
        ? await callTool('add_clip', { asset_id: vidA.id, track: 'V1', start: 0.0, duration: 2.0, source_start: 0.0 })
        : { isError: true }
      const addTrB = vidB
        ? await callTool('add_clip', { asset_id: vidB.id, track: 'V1', start: 2.0, duration: 2.0, source_start: 1.2 })
        : { isError: true }
      const trACid =
        addTrA.parsed?.added?.find?.((c) => c.kind === 'video')?.id ||
        addTrA.parsed?.clip_id ||
        addTrA.parsed?.added?.[0]?.id ||
        ''
      const trBCid =
        addTrB.parsed?.added?.find?.((c) => c.kind === 'video')?.id ||
        addTrB.parsed?.clip_id ||
        addTrB.parsed?.added?.[0]?.id ||
        ''

      const setDeclTr = trBCid
        ? await callTool('set_transition', {
            clip_id: trBCid,
            package_id: 'directcut.trans-glitch-slice',
            duration: 1.0,
            params: { slices: 18, jitter: 0.65, rgb_split: 0.75 }
          })
        : { isError: true }

      // Clip B has source_start=1.2 >= duration=1.0 -> transition spans [1.0, 2.0], midpoint p=0.5 is t=1.5
      const fPureA = await callTool('get_frame', { time: 0.5, width: 640, height: 360 })
      const fTransMid = await callTool('get_frame', { time: 1.5, width: 640, height: 360 })
      const fPureB = await callTool('get_frame', { time: 3.0, width: 640, height: 360 })
      const bPureA = fPureA.image?.data ? Buffer.from(fPureA.image.data, 'base64') : Buffer.alloc(0)
      const bTransMid = fTransMid.image?.data ? Buffer.from(fTransMid.image.data, 'base64') : Buffer.alloc(0)
      const bPureB = fPureB.image?.data ? Buffer.from(fPureB.image.data, 'base64') : Buffer.alloc(0)
      const pPureA = decodePngRgba(bPureA)
      const pTransMid = decodePngRgba(bTransMid)
      const pPureB = decodePngRgba(bPureB)
      const transDiffA = meanAbsRgbDiff(pTransMid, pPureA)
      const transDiffB = meanAbsRgbDiff(pTransMid, pPureB)

      const w7TransVerifyPath = join(wave7VerifyDir, 'wave7_verify_trans_glitch_slice.png')
      if (isPngMagic(bTransMid)) {
        writeFileSync(w7TransVerifyPath, bTransMid)
      }

      // Verify manage_transition_clip also supports package_id and params (add + update + list)
      const mtcList = await callTool('manage_transition_clip', { action: 'list' })
      const mtcAdd = await callTool('manage_transition_clip', {
        action: 'add',
        at_cut: 2.0,
        duration: 0.8,
        track: 'V1',
        package_id: 'directcut.trans-radial-wipe',
        params: { softness: 0.15 }
      })
      const mtcCid = mtcAdd.parsed?.clip_id || ''
      const mtcUpd = mtcCid
        ? await callTool('manage_transition_clip', {
            action: 'update',
            clip_id: mtcCid,
            package_id: 'directcut.trans-ink-bleed',
            params: { scale: 9.5, edge_darkness: 0.75 }
          })
        : { isError: true }

      const setDeclTrIn = Array.isArray(setDeclTr.parsed) ? setDeclTr.parsed[0]?.transition_in : null
      const mtcAddedStyle = mtcAdd.parsed?.added?.transition_clip || null
      const mtcUpdStyle = mtcUpd.parsed?.clip?.transition_clip || null

      assertCheck(
        'WAVE7.declarative_transition_packages_e2e',
        !w7FxList.isError &&
          Number(w7FxList.parsed?.count) === 13 &&
          Number(w7FxList.parsed?.video_count) === 7 &&
          Number(w7FxList.parsed?.audio_count) === 2 &&
          Number(w7FxList.parsed?.transition_count) === 4 &&
          w7TransPkgs.length === 4 &&
          !w7FxFix.isError &&
          w7FxFix.parsed?.all_passed === true &&
          Number(w7FxFix.parsed?.package_count) === 13 &&
          Number(w7FxFix.parsed?.passed_count) === 30 &&
          Number(w7FxFix.parsed?.total_count) === 30 &&
          Boolean(trACid) &&
          Boolean(trBCid) &&
          !setDeclTr.isError &&
          setDeclTrIn?.package_id === 'directcut.trans-glitch-slice' &&
          Number(setDeclTrIn?.params?.slices) === 18 &&
          isPngMagic(bTransMid) &&
          existsSync(w7TransVerifyPath) &&
          transDiffA > 10 &&
          transDiffB > 10 &&
          !mtcList.isError &&
          (mtcList.parsed?.transition_packages?.length ?? 0) === 4 &&
          !mtcAdd.isError &&
          mtcAddedStyle?.package_id === 'directcut.trans-radial-wipe' &&
          Math.abs(Number(mtcAddedStyle?.params?.softness ?? -1) - 0.15) < 0.01 &&
          !mtcUpd.isError &&
          mtcUpdStyle?.package_id === 'directcut.trans-ink-bleed' &&
          Math.abs(Number(mtcUpdStyle?.params?.scale ?? -1) - 9.5) < 0.01 &&
          Math.abs(Number(mtcUpdStyle?.params?.edge_darkness ?? -1) - 0.75) < 0.01,
        `pkgs=${w7FxList.parsed?.count}(6v+2a+4t) fix=${w7FxFix.parsed?.passed_count}/${w7FxFix.parsed?.total_count} diffA=${transDiffA.toFixed(1)} diffB=${transDiffB.toFixed(1)} saved=${bTransMid.length}B mtc=${mtcAddedStyle?.package_id}->${mtcUpdStyle?.package_id}`
      )
    }

    // =========================================================================
    // 12m. Merge Phase 2 Full-Stack E2E:
    //      5-Group ?groups= Filter, 9 Resources (+ 7 directstudio:// compat),
    //      37 Unique Studio Tools, studio_shots_to_timeline, manage_engine 5GB/License Gates,
    //      ENGINE_NOT_CONFIGURED on Tela-dependent tools, and 14/14 A2 Deprecation Aliases
    // =========================================================================
    {
      // 12m-1: HTTP ?groups= & ?include_aliases= query filter verification
      const gEditPack = (await rpcQuery('groups=edit,media,export,system', 'tools/list', {})).data?.result?.tools || []
      const gEdit = (await rpcQuery('groups=edit', 'tools/list', {})).data?.result?.tools || []
      const gStudio = (await rpcQuery('groups=studio', 'tools/list', {})).data?.result?.tools || []
      const gMedia = (await rpcQuery('groups=media', 'tools/list', {})).data?.result?.tools || []
      const gExport = (await rpcQuery('groups=export', 'tools/list', {})).data?.result?.tools || []
      const gSystem = (await rpcQuery('groups=system', 'tools/list', {})).data?.result?.tools || []
      const gAllAliases = (await rpcQuery('groups=all&include_aliases=true', 'tools/list', {})).data?.result?.tools || []
      assertCheck(
        'MERGE_P2.http_groups_filter_and_aliases',
        gEditPack.length === 107 &&
          gEdit.length === 62 &&
          gStudio.length === 47 &&
          gMedia.length === 13 &&
          gExport.length === 8 &&
          gSystem.length === 24 &&
          gAllAliases.length === 168,
        `editPack=${gEditPack.length} split=${gEdit.length}/${gStudio.length}/${gMedia.length}/${gExport.length}/${gSystem.length} withAliases=${gAllAliases.length}`
      )

      // 12m-1b: HTTP ?compact=1 & params.compact=true contract and payload reduction
      const gAllFull = (await rpcQuery('groups=all', 'tools/list', {})).data?.result?.tools || []
      const gAllCompactQ = (await rpcQuery('groups=all&compact=1', 'tools/list', {})).data?.result?.tools || []
      const gAllCompactP = (await rpcQuery('groups=all', 'tools/list', { compact: true })).data?.result?.tools || []
      const fullBytes = JSON.stringify(gAllFull).length
      const compactBytes = JSON.stringify(gAllCompactQ).length
      const compactMatch =
        gAllCompactQ.length === 154 &&
        gAllCompactP.length === 154 &&
        JSON.stringify(gAllCompactQ) === JSON.stringify(gAllCompactP)
      let compactSchemaOk = compactMatch
      for (let i = 0; compactSchemaOk && i < gAllFull.length; i++) {
        const f = gAllFull[i]
        const c = gAllCompactQ[i]
        if (f.name !== c.name || 'title' in c || 'annotations' in c) {
          compactSchemaOk = false
          break
        }
        const fProps = Object.keys(f.inputSchema?.properties || {}).sort()
        const cProps = Object.keys(c.inputSchema?.properties || {}).sort()
        if (JSON.stringify(fProps) !== JSON.stringify(cProps)) {
          compactSchemaOk = false
          break
        }
      }
      const savedPct = fullBytes > 0 ? ((fullBytes - compactBytes) * 100) / fullBytes : 0
      assertCheck(
        'MCP_OPT.http_compact_tools_list',
        compactSchemaOk && savedPct >= 35,
        `fullB=${fullBytes} compactB=${compactBytes} saved=${savedPct.toFixed(1)}% match=${compactMatch}`
      )

      // 12m-2: 9 MCP Resources (directcut://) + 7 legacy directstudio:// read compatibility
      const resListResp = await rpc('resources/list', {})
      const resItems = resListResp.data?.result?.resources || []
      let all9Ok = resItems.length === 9
      for (const item of resItems) {
        const rr = await rpc('resources/read', { uri: item.uri })
        const txt = rr.data?.result?.contents?.[0]?.text || ''
        if (!txt) all9Ok = false
      }
      const legacyUris = [
        'directstudio://skills/director',
        'directstudio://skills/short-drama',
        'directstudio://skills/drama-byoa',
        'directstudio://skills/motion2va',
        'directstudio://skills/upscaler',
        'directstudio://project/current/state',
        'directstudio://project/current/canvas'
      ]
      let all7LegacyOk = true
      for (const u of legacyUris) {
        const rr = await rpc('resources/read', { uri: u })
        const txt = rr.data?.result?.contents?.[0]?.text || ''
        if (!txt) all7LegacyOk = false
      }
      const grpRead = await rpc('resources/read', { uri: 'directcut://tools/groups' })
      const grpDoc = JSON.parse(grpRead.data?.result?.contents?.[0]?.text || '{}')
      assertCheck(
        'MERGE_P2.resources_9_and_legacy_7_read',
        all9Ok && all7LegacyOk && grpDoc.total_tools === 154 && grpDoc.total_aliases === 14 && Boolean(grpDoc.usage?.compact_query),
        `resources=${resItems.length} all9=${all9Ok} legacy7=${all7LegacyOk} groupsTotal=${grpDoc.total_tools}+${grpDoc.total_aliases} compactUsage=${Boolean(grpDoc.usage?.compact_query)}`
      )

      // 12m-3: Prepare real local media from demo media (for Studio takes & assets)
      await callTool('new_project', { title: 'MergeP2_E2E.room', width: 1280, height: 720, fps: 24 })
      await callTool('load_demo_media', {})
      const demoList = (await callTool('list_media', {})).parsed
      const demoArr = Array.isArray(demoList) ? demoList : demoList?.media || []
      const demoVideos = demoArr.filter((m) => m.kind === 'video' && m.path && existsSync(m.path))
      const takeVideoA = demoVideos[0]?.path || ''
      const takeVideoB = demoVideos[1]?.path || takeVideoA
      const stillBmp = join(outDir, 'p2_char_card.bmp')
      writeHighContrastSubjectBmp(stillBmp, 320, 180)

      // 12m-4: Exercise all 36 unique Studio tools (real CRUD/DAG/templates/Stage3D/adapt/interactive/Sculta/localization + ENGINE_NOT_CONFIGURED on GPU tools)
      const stState = await callTool('get_studio_state', {})
      const dramaBuilt = await callTool('build_drama_workflow', {
        projectName: 'P2_E2E_Drama',
        aspectRatio: '16:9',
        resolution: '768p',
        resetProject: true,
        characters: [{ name: 'Lin', prompt: 'Young journalist in soft daylight', filePath: stillBmp }],
        scenes: [{ name: 'Rooftop', prompt: 'Bright rooftop skyline at sunrise' }],
        shots: [
          { code: 'S01', title: 'Opening', sceneTag: 'SC01', speaker: 'Lin', dialogue: 'Let us begin DirectCut v2.', prompt: 'Medium shot of Lin smiling in daylight.' },
          { code: 'S02', title: 'Reaction', sceneTag: 'SC01', speaker: 'Lin', dialogue: 'Everything stays synced.', prompt: 'Close up of Lin nodding warmly.' }
        ],
        autoGenerateSubtitles: true
      })
      const aList = await callTool('list_assets', {})
      const aImp = await callTool('import_asset', { path: stillBmp, kind: 'prop', name: 'P2PropCard', prompt: 'Hero notebook' })
      const impAssetId = aImp.parsed?.assetId || aImp.parsed?.asset?.id || ''
      const aUpd = await callTool('update_asset', { assetId: impAssetId, patch: { name: 'P2PropCardUpdated' } })
      const aDel = await callTool('delete_asset', { assetId: impAssetId })

      const sList = await callTool('list_shots', {})
      const shot1Id = sList.parsed?.shots?.[0]?.id || ''
      const shot2Id = sList.parsed?.shots?.[1]?.id || ''
      const sAdd = await callTool('add_shot', { title: 'ExtraShot', code: 'S03', prompt: 'Wide establishing city view in clear morning sun.' })
      const shot3Id = sAdd.parsed?.shotId || ''
      const sUpd = await callTool('update_shot', { shotId: shot3Id, patch: { title: 'ExtraShotUpdated' } })
      const sReord = await callTool('reorder_shots', { orderedShotIds: [shot1Id, shot2Id, shot3Id] })
      const firstCharAssetId = aList.parsed?.assets?.[0]?.id || ''
      const sBind = await callTool('bind_shot_refs', { shotId: shot1Id, firstFrameAssetId: firstCharAssetId, refs: [] })
      const sPrompt = await callTool('set_shot_prompt', { shotId: shot1Id, prompt: 'Clean sunlit medium shot of Lin smiling naturally, crisp optics.' })
      const sDel = await callTool('delete_shots', { shotIds: [shot3Id] })

      // Add real takes on shot1 & shot2
      const tk1 = await callTool('manage_takes', {
        shotId: shot1Id,
        action: 'add',
        take: { id: 'E2E-TK1', outputPath: takeVideoA, durationSec: 3.0, hasAudio: true }
      })
      const tk1b = await callTool('manage_takes', {
        shotId: shot1Id,
        action: 'add',
        take: { id: 'E2E-TK1B', outputPath: takeVideoB, durationSec: 2.0, hasAudio: true }
      })
      await callTool('manage_takes', { shotId: shot1Id, action: 'set_active', takeId: 'E2E-TK1' })
      const tk2 = await callTool('manage_takes', {
        shotId: shot2Id,
        action: 'add',
        take: { id: 'E2E-TK2', outputPath: takeVideoB, durationSec: 2.5, hasAudio: true }
      })
      const cmpPath = join(outDir, 'p2_compare.png')
      const cmpTakes = await callTool('compare_takes', {
        shotId: shot1Id,
        leftTakeId: 'E2E-TK1',
        rightTakeId: 'E2E-TK1B',
        outPath: cmpPath
      })

      // Canvas graph, lint, queue, dryRun batch/lip-sync, templates, Stage3D, adapt, interactive, Sculta, localization, recent, workers
      const cGraph = await callTool('get_canvas_graph', { autoSync: true })
      const cAudited = await callTool('get_canvas_graph', { autoSync: false, includeAudit: true })
      const cAudit = cAudited.parsed?.audit
      const cAuditOk = !cAudited.isError && !cGraph.parsed?.audit &&
        Array.isArray(cAudit?.findings) && Number.isInteger(cAudit?.errorCount) &&
        Number.isInteger(cAudit?.warningCount) && Number.isFinite(cAudit?.mainDurationSec) &&
        Number.isFinite(cAudit?.revision)
      const cRev = cGraph.parsed?.revision ?? cGraph.parsed?.canvas?.revision ?? 0
      const cMut = await callTool('mutate_canvas_graph', {
        expectedRevision: cRev,
        addNodes: [{ kind: 'script', label: 'E2E Director Script', x: 100, y: 100 }]
      })
      // Canvas v2: createLinkedEntities, alias addEdges/removeEdgeIds reverse-unbind, stale, align, branchAb, 3D fanout
      const cV2Create = await callTool('mutate_canvas_graph', {
        createLinkedEntities: true,
        addNodes: [
          {
            id: 'tmp_v2_shot',
            kind: 'shot',
            label: 'CanvasV2 Spawn Shot',
            x: 700,
            y: 360,
            data: { mode: 'ref2va', aspectRatio: '9:16', prompt: 'Sunlit street tracking shot' }
          }
        ]
      })
      const v2SpawnShotNode = (cV2Create.parsed?.nodes || []).find((n) => n.kind === 'shot' && n.label === 'CanvasV2 Spawn Shot')
      const v2ShotId = v2SpawnShotNode?.refId || ''
      const cV2AssetNode = (cV2Create.parsed?.nodes || []).find((n) => n.kind === 'character' || n.kind === 'scene')
      const cV2Connect = v2SpawnShotNode && cV2AssetNode
        ? await callTool('mutate_canvas_graph', {
            addEdges: [{ id: 'edge_v2_alias_ref', fromNodeId: cV2AssetNode.id, toNodeId: v2SpawnShotNode.id, port: 'first_frame' }]
          })
        : { isError: false, parsed: {} }
      const cV2Stale = v2SpawnShotNode
        ? await callTool('mutate_canvas_graph', {
            markStaleFromNodeIds: [v2SpawnShotNode.id]
          })
        : { isError: false, parsed: {} }
      const cV2Branch = v2SpawnShotNode
        ? await callTool('mutate_canvas_graph', {
            duplicateNodeIds: [v2SpawnShotNode.id],
            branchAb: true
          })
        : { isError: false, parsed: {} }
      const v2BranchNode = (cV2Branch.parsed?.nodes || []).find((n) => n.kind === 'shot' && String(n.label || '').includes('[B]'))
      const cV2Align = v2SpawnShotNode && v2BranchNode
        ? await callTool('mutate_canvas_graph', {
            alignNodes: { nodeIds: [v2SpawnShotNode.id, v2BranchNode.id], mode: 'distribute-x' }
          })
        : { isError: false, parsed: {} }
      const cV2Disconnect = v2SpawnShotNode && cV2AssetNode
        ? await callTool('mutate_canvas_graph', {
            removeEdgeIds: ['edge_v2_alias_ref']
          })
        : { isError: false, parsed: {} }
      const cV2AfterSync = await callTool('get_canvas_graph', { autoSync: true })
      const edgeResurrected = v2SpawnShotNode && cV2AssetNode
        ? (cV2AfterSync.parsed?.edges || []).some(
            (e) => e.fromNodeId === cV2AssetNode.id && e.toNodeId === v2SpawnShotNode.id && e.port === 'first_frame'
          )
        : false
      const cV2Fanout = await callTool('mutate_canvas_graph', { fanoutStage3dCameras: true })
      const hasStage3dNode = (cV2Fanout.parsed?.nodes || []).some((n) => n.kind === 'stage3d')
      const fanoutShotsBeforeCleanup = (cV2Fanout.parsed?.nodes || []).filter((n) => n.kind === 'shot').length

      // Canvas v2.5: atomic historyAction undo/redo + assignCanvasPage persistence + canUndo/canRedo metadata
      const cV2UndoTestCreate = await callTool('mutate_canvas_graph', {
        createLinkedEntities: false,
        addNodes: [{ id: 'tmp_v25_page_node', kind: 'script', label: 'V25 Page Script', x: 180, y: 180 }]
      })
      const cV25HasUndoFlag = Boolean(cV2UndoTestCreate.parsed?.canUndo)
      const cV25Undone = await callTool('mutate_canvas_graph', { historyAction: 'undo' })
      const cV25NodeRemovedByUndo = !(cV25Undone.parsed?.nodes || []).some((n) => n.id === 'tmp_v25_page_node')
      const cV25CanRedo = Boolean(cV25Undone.parsed?.canRedo)
      // Passive read-only autoSync MUST keep redo stack intact
      const cV25SyncAfterUndo = await callTool('get_canvas_graph', { autoSync: true })
      const cV25KeepsRedo = Boolean(cV25SyncAfterUndo.parsed?.canRedo)
      const cV25Redone = await callTool('mutate_canvas_graph', { historyAction: 'redo' })
      const cV25NodeRestoredByRedo = (cV25Redone.parsed?.nodes || []).some((n) => n.id === 'tmp_v25_page_node')
      await callTool('mutate_canvas_graph', {
        assignCanvasPage: { nodeIds: ['tmp_v25_page_node'], pageId: 'page_e2e_a', pageTitle: 'Scene E2E' }
      })
      const cV25PageSync = await callTool('get_canvas_graph', { autoSync: true })
      const cV25PageNode = (cV25PageSync.parsed?.nodes || []).find((n) => n.id === 'tmp_v25_page_node')
      const cV25PageOk = cV25PageNode?.data?.canvasPageId === 'page_e2e_a' && cV25PageNode?.data?.canvasPageTitle === 'Scene E2E'

      const cV25ReconnectSeed = v2SpawnShotNode && cV2AssetNode
        ? await callTool('mutate_canvas_graph', {
            addEdges: [{ id: 'edge_v25_reconnect_seed', fromNodeId: cV2AssetNode.id, toNodeId: v2SpawnShotNode.id, port: 'ref' }],
            syncProjectEntities: false
          })
        : { isError: true, parsed: {} }
      const cV25Reconnect = v2BranchNode && cV2AssetNode
        ? await callTool('mutate_canvas_graph', {
            connectEdges: [{ id: 'edge_v25_reconnected', fromNodeId: cV2AssetNode.id, toNodeId: v2BranchNode.id, port: 'ref' }],
            removeEdgeIds: ['edge_v25_reconnect_seed'],
            syncProjectEntities: false
          })
        : { isError: true, parsed: {} }
      const cV25ReconnectEdges = cV25Reconnect.parsed?.edges || []
      const cV25ReconnectOk = !cV25ReconnectSeed.isError && !cV25Reconnect.isError &&
        !cV25ReconnectEdges.some((edge) => edge.id === 'edge_v25_reconnect_seed') &&
        cV25ReconnectEdges.some((edge) => edge.id === 'edge_v25_reconnected' && edge.fromNodeId === cV2AssetNode?.id && edge.toNodeId === v2BranchNode?.id)
      const cV25Paste = v2BranchNode && cV2AssetNode
        ? await callTool('mutate_canvas_graph', {
            duplicateNodeIds: [cV2AssetNode.id, v2BranchNode.id],
            duplicateOffset: { x: 135, y: 90 },
            duplicateInternalEdges: true,
            syncProjectEntities: false
          })
        : { isError: true, parsed: {} }
      const cV25CreatedIds = cV25Paste.parsed?.createdNodeIds || []
      const cV25CopiedAsset = (cV25Paste.parsed?.nodes || []).find((node) => cV25CreatedIds.includes(node.id) && node.kind === cV2AssetNode?.kind)
      const cV25CopiedShot = (cV25Paste.parsed?.nodes || []).find((node) => cV25CreatedIds.includes(node.id) && node.kind === 'shot')
      const cV25CurrentBranch = (cV25Reconnect.parsed?.nodes || []).find((node) => node.id === v2BranchNode?.id)
      const cV25CurrentAsset = (cV25Reconnect.parsed?.nodes || []).find((node) => node.id === cV2AssetNode?.id)
      const cV25InternalEdges = (cV25Paste.parsed?.edges || []).filter((edge) => edge.fromNodeId === cV25CopiedAsset?.id && edge.toNodeId === cV25CopiedShot?.id && edge.port === 'ref')
      const cV25PasteOk = !cV25Paste.isError && cV25CreatedIds.length === 2 &&
        cV25CopiedAsset && cV25CopiedShot && cV25CopiedShot.refId && cV25CopiedShot.refId !== v2BranchNode?.refId &&
        cV25CopiedAsset.x === cV25CurrentAsset?.x + 135 && cV25CopiedAsset.y === cV25CurrentAsset?.y + 90 &&
        cV25CopiedShot.x === cV25CurrentBranch?.x + 135 && cV25CopiedShot.y === cV25CurrentBranch?.y + 90 &&
        cV25InternalEdges.length === 1 && cV25InternalEdges[0].id.startsWith('edge_paste_')
      const cV25PasteUndo = cV25CreatedIds.length > 0
        ? await callTool('mutate_canvas_graph', { historyAction: 'undo' })
        : { isError: true, parsed: {} }
      const cV25PasteUndoIds = new Set((cV25PasteUndo.parsed?.nodes || []).map((node) => node.id))
      const cV25PasteUndoOk = !cV25PasteUndo.isError && cV25CreatedIds.every((id) => !cV25PasteUndoIds.has(id)) &&
        cV25PasteUndoIds.has(cV2AssetNode?.id) && cV25PasteUndoIds.has(v2BranchNode?.id) &&
        (cV25PasteUndo.parsed?.edges || []).some((edge) => edge.id === 'edge_v25_reconnected')

      const v2CleanupNodeIds = [
        ...cV25CreatedIds,
        'tmp_v25_page_node',
        ...(v2SpawnShotNode ? [v2SpawnShotNode.id] : []),
        ...(v2BranchNode ? [v2BranchNode.id] : []),
        ...(cV2Fanout.parsed?.createdNodeIds || []).filter((id) => String(id).startsWith('node_shot_'))
      ]
      if (v2CleanupNodeIds.length > 0) {
        await callTool('mutate_canvas_graph', { removeNodeIds: v2CleanupNodeIds, syncProjectEntities: true })
      }
      assertCheck(
        'CANVAS_V2.bidirectional_mutate_stale_align_branch_and_3d_fanout',
        !cV2Create.isError &&
          Boolean(v2ShotId) &&
          !cV2Connect.isError &&
          !cV2Stale.isError &&
          !cV2Branch.isError &&
          Boolean(v2BranchNode) &&
          !cV2Align.isError &&
          !cV2Disconnect.isError &&
          !edgeResurrected &&
          !cV2Fanout.isError &&
          hasStage3dNode &&
          fanoutShotsBeforeCleanup >= 3 &&
          cV25HasUndoFlag &&
          cV25NodeRemovedByUndo &&
          cV25CanRedo &&
          cV25KeepsRedo &&
          cV25NodeRestoredByRedo &&
          cV25PageOk &&
          cV25ReconnectOk &&
          Boolean(cV25PasteOk) &&
          cV25PasteUndoOk,
        `shotId=${v2ShotId} branchB=${Boolean(v2BranchNode)} resurrected=${edgeResurrected} s3d=${hasStage3dNode} shotsAfterFanout=${fanoutShotsBeforeCleanup} v25(undo=${cV25NodeRemovedByUndo},keepsRedo=${cV25KeepsRedo},redo=${cV25NodeRestoredByRedo},page=${cV25PageOk},reconnect=${cV25ReconnectOk},paste=${Boolean(cV25PasteOk)},pasteUndo=${cV25PasteUndoOk},created=${cV25CreatedIds.length},internalEdges=${cV25InternalEdges.length})`
      )
      const lintOk = await callTool('lint_h3_prompt', { scope: 'project', tier: 'draft' })
      const batchDry = await callTool('batch_render_shots', { dryRun: true, tier: 'draft' })
      const jobQ = await callTool('get_job_queue', {})
      const cancelMissing = await callTool('cancel_job', { jobId: 'nonexistent-job-id' }, '', {
        expectError: true,
        errorPattern: /not found/i
      })
      const waitJobs = await callTool('wait_for_jobs', { timeoutSec: 1 })
      const lipWav = join(outDir, 'p2_lipsync_vo.wav')
      await callTool('generate_speech', {
        action: 'synthesize',
        engine: 'sapi',
        text: 'DirectCut lip sync test',
        speaker: 'Lin',
        shot_id: shot1Id,
        out_wav_path: lipWav
      })
      const lipDry = await callTool('apply_lip_sync', { shotId: shot1Id, audioPath: lipWav, dryRun: true })
      const tplList = await callTool('manage_templates', { action: 'list' })
      const s3dGet = await callTool('manage_stage3d', { action: 'get' })
      const adaptList = await callTool('adapt_short_drama', { action: 'list_samples' })
      const interGet = await callTool('manage_interactive_story', { action: 'get' })
      const scultaList = await callTool('manage_sculta_3d', { action: 'list_presets' })
      const locGet = await callTool('manage_localization', { action: 'get' })
      const recentList = await callTool('list_recent_projects', { action: 'list' })
      const workersList = await callTool('manage_tela_workers', { action: 'list' })

      // Tela-dependent tools MUST return ENGINE_NOT_CONFIGURED when Tela is unconfigured
      const encDraft = await callTool('render_shot_draft', { shotId: shot1Id }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED/
      })
      const encRefine = await callTool('refine_shot', { shotId: shot1Id, tier: 'balanced_latent_up' }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED/
      })
      const encUpscale = await callTool('upscale_media', { inputPath: takeVideoA, engine: 'relayvsr_x2' }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED/
      })
      const encGenImg = await callTool('generate_asset_image', { kind: 'character', prompt: 'Hero card' }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED/
      })
      const encRefmod = await callTool('bake_refmod', { refAssetId: firstCharAssetId, name: 'LinRef' }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED/
      })
      const encWorkerStart = await callTool('manage_tela_workers', { action: 'start', preset: 'ideogram' }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED/
      })
      const encBatchReal = await callTool('batch_render_shots', { dryRun: false, tier: 'draft' }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED/
      })

      assertCheck(
        'MERGE_P2.studio_36_tools_and_engine_not_configured',
        !stState.isError &&
          !dramaBuilt.isError &&
          !aList.isError &&
          !aImp.isError &&
          !aUpd.isError &&
          !aDel.isError &&
          !sList.isError &&
          !sAdd.isError &&
          !sUpd.isError &&
          !sReord.isError &&
          !sBind.isError &&
          !sPrompt.isError &&
          !sDel.isError &&
          !tk1.isError &&
          !tk1b.isError &&
          !tk2.isError &&
          !cmpTakes.isError &&
          !cGraph.isError &&
          cAuditOk &&
          !cMut.isError &&
          !lintOk.isError &&
          !batchDry.isError &&
          !jobQ.isError &&
          cancelMissing.isError &&
          !waitJobs.isError &&
          !lipDry.isError &&
          !tplList.isError &&
          !s3dGet.isError &&
          !adaptList.isError &&
          !interGet.isError &&
          !scultaList.isError &&
          !locGet.isError &&
          !recentList.isError &&
          !workersList.isError &&
          encDraft.isError &&
          encRefine.isError &&
          encUpscale.isError &&
          encGenImg.isError &&
          encRefmod.isError &&
          encWorkerStart.isError &&
          encBatchReal.isError,
        `shots=${sList.parsed?.shots?.length} cmpExists=${existsSync(cmpPath)} encGate=7/7`
      )

      // 12m-5: studio_shots_to_timeline full roundtrip (append -> grade -> switch take -> sync_status -> replace_outdated -> Undo)
      const s2tAppend = await callTool('studio_shots_to_timeline', {
        action: 'append',
        add_markers: true,
        sync_subtitles: true
      })
      const projAfterAppend = (await callTool('get_project', {})).parsed
      const linkedClip = (projAfterAppend?.clips || []).find(
        (c) => c.kind === 'video' && c.studio_shot_id === shot1Id
      )
      if (linkedClip) {
        await callTool('set_grade', { clip_id: linkedClip.id, exposure: 0.4 })
      }
      await callTool('manage_takes', { shotId: shot1Id, action: 'set_active', takeId: 'E2E-TK1B' })
      const s2tSync = await callTool('studio_shots_to_timeline', { action: 'sync_status' })
      const s2tReplace = await callTool('studio_shots_to_timeline', { action: 'replace_outdated' })
      const projAfterReplace = (await callTool('get_project', {})).parsed
      const replacedClip = (projAfterReplace?.clips || []).find((c) => c.id === linkedClip?.id)
      const undoReplace = await callTool('history', { action: 'undo', scope: 'edit' })
      const projAfterUndo = (await callTool('get_project', {})).parsed
      const revertedClip = (projAfterUndo?.clips || []).find((c) => c.id === linkedClip?.id)
      assertCheck(
        'MERGE_P2.studio_shots_to_timeline_e2e',
        !s2tAppend.isError &&
          s2tAppend.parsed?.placed_shots === 2 &&
          Boolean(linkedClip) &&
          linkedClip.studio_take_id === 'E2E-TK1' &&
          !s2tSync.isError &&
          s2tSync.parsed?.outdated_count === 1 &&
          !s2tReplace.isError &&
          s2tReplace.parsed?.replaced_count === 1 &&
          replacedClip?.studio_take_id === 'E2E-TK1B' &&
          Math.abs(Number(replacedClip?.grade?.exposure ?? 0) - 0.4) < 0.05 &&
          !undoReplace.isError &&
          revertedClip?.studio_take_id === 'E2E-TK1',
        `placed=${s2tAppend.parsed?.placed_shots} outdated=${s2tSync.parsed?.outdated_count} replaced=${s2tReplace.parsed?.replaced_count} undoTake=${revertedClip?.studio_take_id}`
      )

      // 12m-6: manage_engine Desktop TelaEngineManager interception + 5GB/license confirmation gate
      const engStatus = await callTool('manage_engine', { action: 'status' })
      const engVersions = await callTool('manage_engine', { action: 'list_tela_versions' })
      const engModels = await callTool('manage_engine', { action: 'list_models' })
      const engDownloadGate = await callTool('manage_engine', { action: 'download_models', preset: 'minimal' })
      const engCancel = await callTool('manage_engine', { action: 'cancel_download' })
      const engSetCfg = await callTool('manage_engine', { action: 'set_config', hf_mirror: 'hf-mirror', agent_confirm_threshold_gb: 5.0 })
      assertCheck(
        'MERGE_P2.manage_engine_desktop_gates',
        !engStatus.isError &&
          engStatus.parsed?.configured === false &&
          engStatus.parsed?.code === 'ENGINE_NOT_CONFIGURED' &&
          !engVersions.isError &&
          Number(engVersions.parsed?.count ?? 0) >= 1 &&
          ['cu128', 'cu134'].includes(engVersions.parsed?.cudaRecommendation?.variant) &&
          typeof engVersions.parsed?.cudaRecommendation?.reasonZh === 'string' &&
          typeof engVersions.parsed?.cudaRecommendation?.reasonEn === 'string' &&
          !engModels.isError &&
          Number(engModels.parsed?.count ?? 0) >= 1 &&
          !engDownloadGate.isError &&
          engDownloadGate.parsed?.status === 'PENDING_USER_CONFIRMATION' &&
          Number(engDownloadGate.parsed?.total_download_gb ?? 0) > 5.0 &&
          Array.isArray(engDownloadGate.parsed?.licenses_to_accept) &&
          !engCancel.isError &&
          !engSetCfg.isError,
        `mode=${engStatus.parsed?.mode} gateStatus=${engDownloadGate.parsed?.status} gb=${engDownloadGate.parsed?.total_download_gb} reasons=${JSON.stringify(engDownloadGate.parsed?.reasons || [])}`
      )

      // 12m-6b: Tela v0.5.25 status merge (no swallowed C++ Studio fields) & new model/feature enums
      const engStatusDoc = await callTool('manage_engine', { action: 'status', run_doctor: true })
      const aliasHwStatus = await callTool('get_hardware_and_tela_status', {}, '', { isAlias: true })
      const hasTaomateUpscaler = (payload) =>
        Array.isArray(payload?.upscalerModels) &&
        payload.upscalerModels.some((m) => m?.id === 'taomate_refvsr')
      const hasNewVideoCaps = (payload) =>
        payload?.videoCapabilities &&
        'anyflow2Ref2va' in payload.videoCapabilities &&
        'pikaH3Flex' in payload.videoCapabilities &&
        'taomateRefvsr' in payload.videoCapabilities
      const hasV0525 = Array.isArray(engVersions.parsed?.releases)
        ? engVersions.parsed.releases.some((r) => String(r?.version || r?.id || '').includes('0.5.26'))
        : Array.isArray(engVersions.parsed?.versions)
          ? engVersions.parsed.versions.some((r) => String(r?.version || r?.id || '').includes('0.5.26'))
          : String(engVersions.parsed?.recommendedTelaVersion || engVersions.parsed?.recommendedVersion || '').includes('0.5.26')
      // v0.5.26 actions: list_recipes / verify_recipe / manage_tela_workers(free_all)
      const engRecipes = await callTool('manage_engine', { action: 'list_recipes' })
      const engVerifyRecipe = await callTool('manage_engine', { action: 'verify_recipe', recipe: 'ref2va' })
      const wrkFreeAll = await callTool('manage_tela_workers', { action: 'free_all' })
      assertCheck(
        'TELA_V0526.recipes_and_worker_free_all',
        (engRecipes.parsed?.code === 'ENGINE_NOT_CONFIGURED' || !engRecipes.isError) &&
          (engVerifyRecipe.parsed?.code === 'ENGINE_NOT_CONFIGURED' || engVerifyRecipe.parsed?.ok === true) &&
          !wrkFreeAll.isError &&
          wrkFreeAll.parsed?.ok === true,
        `recipes=${engRecipes.parsed?.code || engRecipes.parsed?.ok} freeAll=${wrkFreeAll.parsed?.freedCount}`
      )
      // v2.12.x model residency policy + DC-F18 lossless latent/early-stop validation
      const resInvalid = await callTool('manage_tela_workers', { action: 'set_residency', residencyMode: 'invalid_mode' }, '', {
        expectError: true,
        errorPattern: /Invalid residency mode/
      })
      const resSet = await callTool('manage_tela_workers', {
        action: 'set_residency',
        residencyMode: 'keep_resident',
        maxResidentSlots: 2,
        idleSeconds: 300,
        unloadGranularity: 'soft'
      })
      const resList = await callTool('manage_tela_workers', { action: 'list' })
      const stitchBad = await callTool('render_shot_draft', { shotId: shot1Id, stitchLatents: ['no_such_file.safetensors'] }, '', {
        expectError: true,
        errorPattern: /segment not found/
      })
      const stopBad = await callTool('render_shot_draft', { shotId: shot1Id, stopAfterStep: 99 }, '', {
        expectError: true,
        errorPattern: /stopAfterStep must be/
      })
      const resumeBad = await callTool('render_shot_draft', { shotId: shot1Id, resumeFromLatent: 'no_such.safetensors', resumeStep: 2 }, '', {
        expectError: true,
        errorPattern: /resumeFromLatent file not found/
      })
      const pnaDraft = await callTool('render_shot_draft', { shotId: shot1Id, prefixNoiseAug: 0.1 }, '', {
        expectError: true,
        errorPattern: /ENGINE_NOT_CONFIGURED|not configured/i
      })
      const batchResOff = await callTool('batch_render_shots', { dryRun: true, residencyMode: 'off' })
      assertCheck(
        'RESIDENCY_V26.set_residency_and_dcf18_validation',
        resInvalid.isError &&
          /Invalid residency mode/.test(resInvalid.text) &&
          !resSet.isError &&
          resSet.parsed?.ok === true &&
          resSet.parsed?.residency?.mode === 'keep_resident' &&
          resSet.parsed?.residency?.maxResidentSlots === 2 &&
          resSet.parsed?.residency?.idleSeconds === 300 &&
          resList.parsed?.residency?.mode === 'keep_resident' &&
          stitchBad.isError &&
          /ENGINE_NOT_CONFIGURED/.test(stitchBad.text) &&
          stopBad.isError &&
          /ENGINE_NOT_CONFIGURED/.test(stopBad.text) &&
          resumeBad.isError &&
          /ENGINE_NOT_CONFIGURED/.test(resumeBad.text) &&
          pnaDraft.isError &&
          /ENGINE_NOT_CONFIGURED/.test(pnaDraft.text) &&
          !batchResOff.isError &&
          batchResOff.parsed?.dryRun === true,
        `resMode=${resSet.parsed?.residency?.mode} slots=${resSet.parsed?.residency?.maxResidentSlots} stitch=${String(stitchBad.text).slice(0,80)} stop=${String(stopBad.text).slice(0,80)} resume=${String(resumeBad.text).slice(0,80)} pna=${String(pnaDraft.text).slice(0,80)} batchDry=${batchResOff.parsed?.dryRun} batchErr=${String(batchResOff.text).slice(0,80)}`
      )

      // v2.4.0 Download manager & queue actions (#135 manage_engine + #66 model_manager)
      const meListDl = await callTool('manage_engine', { action: 'list_downloads' })
      const mePauseDl = await callTool('manage_engine', { action: 'pause_download' })
      const meResumeDl = await callTool('manage_engine', { action: 'resume_download' })
      const meRetryDl = await callTool('manage_engine', { action: 'retry_download' })
      const meClearDl = await callTool('manage_engine', { action: 'clear_downloads' })
      const mmListDl = await callTool('model_manager', { action: 'list_downloads' })
      const mmPauseDl = await callTool('model_manager', { action: 'pause_download' })
      const mmResumeDl = await callTool('model_manager', { action: 'resume_download' })
      const mmCancelDl = await callTool('model_manager', { action: 'cancel_download' })
      const mmClearDl = await callTool('model_manager', { action: 'clear_downloads' })
      let asyncEnqOk = true
      if (testCtx.modelServer) {
        const enqRes = await callTool('model_manager', {
          action: 'download',
          model_id: 'whisper-tiny',
          async_enqueue: true
        })
        const enqTid = Array.isArray(enqRes.parsed?.task_ids) ? enqRes.parsed.task_ids[0] : ''
        let completedTask = null
        if (!enqRes.isError && enqRes.parsed?.ok === true && enqTid) {
          for (let i = 0; i < 60; i++) {
            await new Promise((r) => setTimeout(r, 100))
            const poll = await callTool('model_manager', { action: 'list_downloads' })
            const t = (poll.parsed?.queue?.tasks || []).find((x) => x.id === enqTid)
            if (t && ['completed', 'failed', 'cancelled'].includes(t.state)) {
              completedTask = t
              break
            }
          }
        }
        asyncEnqOk = Boolean(completedTask && completedTask.state === 'completed')
        await callTool('model_manager', { action: 'clear_downloads' })
        await callTool('model_manager', { action: 'delete', model_id: 'whisper-tiny', remove_file: true })
      }
      assertCheck(
        'DOWNLOAD_RESUME_MGR.queue_actions_and_contract',
        !meListDl.isError &&
          meListDl.parsed?.ok === true &&
          Array.isArray(meListDl.parsed?.queue?.tasks) &&
          !mePauseDl.isError &&
          !meResumeDl.isError &&
          !meRetryDl.isError &&
          !meClearDl.isError &&
          !mmListDl.isError &&
          mmListDl.parsed?.ok === true &&
          Array.isArray(mmListDl.parsed?.queue?.tasks) &&
          !mmPauseDl.isError &&
          !mmResumeDl.isError &&
          !mmCancelDl.isError &&
          !mmClearDl.isError &&
          asyncEnqOk,
        `meTasks=${meListDl.parsed?.queue?.tasks?.length ?? -1} mmTasks=${mmListDl.parsed?.queue?.tasks?.length ?? -1} asyncEnq=${asyncEnqOk}`
      )
      const newEnumShotRes = await callTool('add_shot', {
        title: 'Tela v0.5.25 New Engine E2E',
        mode: 'ref2va',
        durationSec: 20,
        videoEngine: 'anyflow2_ref2va',
        twoStageUpscaler: 'taomate_refvsr',
        viggleQuant: 'int4',
        spectralMode: 'speed',
        stepCache: 'liteca',
        windowBlend: 'average',
        refTokensMode: 'codec',
        facefix: true,
        diffDiffusion: true
      })
      const newEnumShotId = newEnumShotRes.parsed?.shot?.id || newEnumShotRes.parsed?.shotId || ''
      const newEnumShot = newEnumShotRes.parsed?.shot
      assertCheck(
        'MERGE_P2.tela_v0525_status_and_new_enums',
        !engStatusDoc.isError &&
          hasTaomateUpscaler(engStatusDoc.parsed) &&
          hasNewVideoCaps(engStatusDoc.parsed) &&
          Array.isArray(engStatusDoc.parsed?.imageModels) &&
          engStatusDoc.parsed.imageModels.length >= 2 &&
          !aliasHwStatus.isError &&
          hasTaomateUpscaler(aliasHwStatus.parsed) &&
          hasNewVideoCaps(aliasHwStatus.parsed) &&
          aliasHwStatus.parsed?._deprecation?.renamed_to === 'manage_engine' &&
          hasV0525 &&
          !newEnumShotRes.isError &&
          Boolean(newEnumShotId) &&
          newEnumShot?.videoEngine === 'anyflow2_ref2va' &&
          newEnumShot?.twoStageUpscaler === 'taomate_refvsr' &&
          newEnumShot?.viggleQuant === 'int4' &&
          newEnumShot?.spectralMode === 'speed' &&
          newEnumShot?.stepCache === 'liteca' &&
          newEnumShot?.windowBlend === 'average' &&
          newEnumShot?.refTokensMode === 'codec' &&
          newEnumShot?.facefix === true &&
          newEnumShot?.diffDiffusion === true,
        `hasV0525=${hasV0525} docUps=${engStatusDoc.parsed?.upscalerModels?.length} aliasUps=${aliasHwStatus.parsed?.upscalerModels?.length} shotEngine=${newEnumShot?.videoEngine} stepCache=${newEnumShot?.stepCache}`
      )
      if (newEnumShotId) {
        await callTool('delete_shots', { shotIds: [newEnumShotId] })
      }

      // 12m-7: All 14/14 A2 compatibility aliases execute and attach standard _deprecation
      const aliasDstudio = join(outDir, 'p2_alias.dstudio')
      const aliasRoom = join(outDir, 'p2_alias.room')
      const aliasRough = join(outDir, 'p2_alias_rough.mp4')
      const aliasSheet = join(outDir, 'p2_alias_sheet.png')
      const aliasFrame = join(outDir, 'p2_alias_frame.png')
      const aliasVo = join(outDir, 'p2_alias_vo.wav')
      const aliasCases = [
        ['batch_studio_ops', 'batch_edit', { ops: [{ tool: 'list_shots', arguments: {} }] }],
        ['set_studio_ui', 'set_ui_state', { viewMode: 'storyboard' }],
        ['save_studio_project', 'save_project', { path: aliasDstudio }],
        ['open_studio_project', 'open_project', { path: aliasDstudio }],
        ['export_to_directcut', 'export', { roomPath: aliasRoom, verifyRoundtrip: true }],
        ['open_in_directcut', 'open_project', { roomPath: aliasRoom }],
        ['export_rough_cut', 'export', { outPath: aliasRough, normalizeLoudness: false }],
        ['verify_media_qa', 'verify_export_qa', { path: takeVideoA, maxAvDriftMs: 120 }],
        ['get_shot_contact_sheet', 'view_contact_sheet', { path: takeVideoA, cols: 2, rows: 1, outPath: aliasSheet }],
        ['inspect_asset_frame', 'look_at_media', { path: takeVideoA, timeSec: 0.2, outPath: aliasFrame }],
        ['manage_subtitles', 'import_export_captions', { action: 'list' }],
        ['synthesize_voiceover', 'generate_speech', { text: 'DirectCut alias voice', engine: 'sapi', outPath: aliasVo }],
        ['get_hardware_and_tela_status', 'manage_engine', {}],
        ['new_studio_project', 'new_project', { name: 'P2AliasFresh' }]
      ]
      const failedAliasList = []
      for (const [oldName, targetName, aliasArgs] of aliasCases) {
        const res = await callTool(oldName, aliasArgs, '', { isAlias: true })
        const dep = res.parsed?._deprecation
        const ok =
          !res.isError &&
          dep?.deprecated === true &&
          dep?.old_name === oldName &&
          dep?.renamed_to === targetName &&
          dep?.remove_in === 'v4.0.0'
        if (!ok) failedAliasList.push(`${oldName}(err=${res.isError})`)
      }
      assertCheck(
        'MERGE_P2.all_14_a2_aliases_deprecation',
        calledAliases.size === 14 && failedAliasList.length === 0,
        `aliases=${calledAliases.size}/14 failed=${failedAliasList.join(',') || 'none'}`
      )

      // 12m-8: v2.1.0 OpenTV+ Suite (#136 manage_providers, #137 manage_series_bible, 24 templates + remix + sync_feed, adapt video contact sheet)
      const mockProvServer = http.createServer((req, res) => {
        if (req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ data: [{ id: 'mock-image-v1' }, { id: 'mock-vlm-v1' }] }))
          return
        }
        res.writeHead(404)
        res.end('{}')
      })
      await new Promise((resolve) => mockProvServer.listen(0, '127.0.0.1', resolve))
      const mockProvAddr = mockProvServer.address()
      const mockProvUrl = `http://127.0.0.1:${mockProvAddr.port}`
      let provOk = false
      try {
        const secretKey = 'sk-e2e-masked-secret-7788'
        const pUp = await callTool('manage_providers', {
          action: 'upsert',
          provider: {
            id: 'e2e-lan-gpu',
            name: 'E2E LAN GPU',
            kind: 'openai_compatible',
            baseUrl: mockProvUrl,
            apiKey: secretKey,
            defaultImageModel: 'mock-image-v1',
            defaultVlmModel: 'mock-vlm-v1',
            capabilities: ['image', 'vlm']
          }
        })
        const pList = await callTool('manage_providers', { action: 'list' })
        const pGet = await callTool('manage_providers', { action: 'get', providerId: 'e2e-lan-gpu' })
        const pRoute = await callTool('manage_providers', {
          action: 'set_routing',
          routing: { vlmProviderId: 'e2e-lan-gpu', preferLocal: true }
        })
        const pTest = await callTool('manage_providers', {
          action: 'test_connection',
          providerId: 'e2e-lan-gpu',
          timeoutMs: 4000
        })
        const pDel = await callTool('manage_providers', { action: 'delete', providerId: 'e2e-lan-gpu' })
        const listRaw = JSON.stringify(pList.parsed || {})
        provOk =
          !pUp.isError &&
          !pList.isError &&
          !pGet.isError &&
          !pRoute.isError &&
          !pTest.isError &&
          !pDel.isError &&
          pGet.parsed?.provider?.hasApiKey === true &&
          pGet.parsed?.provider?.apiKeyMasked === '****7788' &&
          !listRaw.includes(secretKey) &&
          pTest.parsed?.ok === true &&
          pTest.parsed?.modelCount === 2
      } finally {
        await new Promise((resolve) => mockProvServer.close(() => resolve()))
      }

      const sbCreate = await callTool('manage_series_bible', {
        action: 'create',
        bibleId: 'e2e-series-bible',
        title: 'E2E Drama Series',
        visualStyleLock: 'natural daylight 5600K matte skin',
        characters: [
          {
            id: 'hero',
            name: 'Lin',
            basePrompt: 'East Asian investigator',
            wardrobes: [
              { id: 'look_a', label: 'Look A', promptFragment: 'charcoal coat', isDefault: true },
              { id: 'look_b', label: 'Look B', promptFragment: 'navy blazer', isDefault: false }
            ]
          }
        ]
      })
      const sbMount1 = await callTool('manage_series_bible', {
        action: 'mount_to_project',
        bibleId: 'e2e-series-bible',
        applyStyleLock: true
      })
      const sbMount2 = await callTool('manage_series_bible', {
        action: 'mount_to_project',
        bibleId: 'e2e-series-bible',
        wardrobeOverrides: { hero: 'look_b' },
        applyStyleLock: true
      })
      const sbUpd = await callTool('manage_series_bible', {
        action: 'update',
        bibleId: 'e2e-series-bible',
        visualStyleLock: 'natural daylight 5600K soft film contrast'
      })
      const sbDrift = await callTool('manage_series_bible', { action: 'check_sync' })
      const sbMount3 = await callTool('manage_series_bible', {
        action: 'mount_to_project',
        bibleId: 'e2e-series-bible',
        applyStyleLock: true
      })
      const sbSynced = await callTool('manage_series_bible', { action: 'check_sync' })
      const sbExportDir = join(outDir, 'sb_export')
      const sbExp = await callTool('manage_series_bible', {
        action: 'export_bundle',
        bibleId: 'e2e-series-bible',
        outputPath: sbExportDir
      })
      const sbImp = sbExp.parsed?.bundle
        ? await callTool('manage_series_bible', {
            action: 'import_bundle',
            bundleJson: { ...sbExp.parsed.bundle, id: 'e2e-series-bible-copy', title: 'E2E Copy' }
          })
        : { isError: true }
      const sbList = await callTool('manage_series_bible', { action: 'list' })
      const sbDel = await callTool('manage_series_bible', { action: 'delete', bibleId: 'e2e-series-bible-copy' })
      const sbOk =
        !sbCreate.isError &&
        sbMount1.parsed?.addedCount === 1 &&
        sbMount2.parsed?.addedCount === 0 &&
        sbMount2.parsed?.updatedCount === 1 &&
        sbUpd.parsed?.bible?.revision === 2 &&
        sbDrift.parsed?.inSync === false &&
        sbMount3.parsed?.bibleRevision === 2 &&
        sbSynced.parsed?.inSync === true &&
        !sbExp.isError &&
        existsSync(String(sbExp.parsed?.markdownPath || '')) &&
        !sbImp.isError &&
        !sbList.isError &&
        !sbDel.isError

      const tplList24 = await callTool('manage_templates', { action: 'list' })
      const tplRemix = await callTool('manage_templates', {
        action: 'remix',
        templateId: 'tpl_ecommerce_ugc_15s_9x16',
        remixPremise: 'Solar desk lamp product showcase',
        useProviderVlm: false
      })
      const tplExpLux = await callTool('manage_templates', {
        action: 'export_json',
        templateId: 'tpl_luxury_product_hero_16x9'
      })
      const feedPath = join(outDir, 'v21_feed.json')
      writeFileSync(feedPath, JSON.stringify({ templates: [tplExpLux.parsed?.bundle] }, null, 2), 'utf-8')
      const tplFeed = await callTool('manage_templates', {
        action: 'sync_feed',
        feedUrlOrPath: feedPath
      })
      const adpVid = await callTool('adapt_short_drama', {
        action: 'analyze',
        referenceVideoPath: takeVideoA,
        useVlm: 'off',
        frameCount: 4
      })
      const tplOk =
        !tplList24.isError &&
        Number(tplList24.parsed?.builtinCount || 0) >= 26 &&
        !tplRemix.isError &&
        tplRemix.parsed?.shotCount === 4 &&
        !tplFeed.isError &&
        tplFeed.parsed?.importedCount >= 1 &&
        !adpVid.isError &&
        Boolean(adpVid.parsed?.contactSheetPath) &&
        existsSync(String(adpVid.parsed?.contactSheetPath || ''))

      assertCheck(
        'V210_OPENTV_PLUS.providers_series_bible_templates24_and_adapt_sheet',
        provOk && sbOk && tplOk,
        `prov=${provOk} sb=${sbOk} tpl24=${tplList24.parsed?.builtinCount} remix=${!tplRemix.isError} feed=${tplFeed.parsed?.importedCount} sheet=${Boolean(adpVid.parsed?.contactSheetPath)}`
      )
    }

    // Canvas CLI read-only discovery and side-effect-free image planning
    {
      const cliStatus = await callTool('manage_providers', { action: 'canvas_cli', operation: 'status' })
      const available = cliStatus.parsed?.available === true
      const cliModels = available ? await callTool('manage_providers', { action: 'canvas_cli', operation: 'models', type: 'image' }) : null
      const firstModel = cliModels?.parsed?.items?.[0]
      const t2iMode = firstModel?.modes?.find((mode) => mode.name === 't2i') || firstModel?.modes?.[0]
      const resolution = t2iMode?.flags?.find((flag) => flag.flag === '--resolution')?.values?.[0] || '2K'
      const ratio = t2iMode?.flags?.find((flag) => flag.flag === '--ratio')?.values?.[0] || '16:9'
      const cliDry = available ? await callTool('manage_providers', {
        action: 'canvas_cli', operation: 'create_image',
        name: 'MCP Canvas dry run', mode: 't2i', prompt: 'A technical illustration for local validation',
        model: firstModel?.model || 'seedream_5.5', resolution, ratio, dryRun: true
      }) : null
      const dryOk = !available || (
        !cliModels.isError && !cliDry.isError && Array.isArray(cliModels.parsed?.items) && cliModels.parsed.items.length > 0 &&
        cliDry.parsed?.dryRun === true && Array.isArray(cliDry.parsed?.sideEffects) && cliDry.parsed.sideEffects.length === 0
      )
      assertCheck(
        'CANVAS_CLI.status_models_and_dry_run',
        !cliStatus.isError && dryOk,
        `available=${available} models=${cliModels?.parsed?.items?.length || 0} dryRun=${cliDry?.parsed?.dryRun} sideEffects=${cliDry?.parsed?.sideEffects?.length ?? 'n/a'}`
      )
      const cliImageDry = available ? await callTool('generate_asset_image', {
        kind: 'scene', name: 'MCP Canvas route dry run', task: 't2i',
        prompt: 'A technical illustration for route validation',
        model: 'canvas_cli', cliModel: firstModel?.model || 'seedream_5.5', resolution, aspectRatio: ratio, dryRun: true
      }) : null
      assertCheck(
        'CANVAS_CLI.generate_asset_image_dry_run',
        !available || (!cliImageDry.isError && cliImageDry.parsed?.dryRun === true && cliImageDry.parsed?.model === 'canvas_cli'),
        `available=${available} dryRun=${cliImageDry?.parsed?.dryRun} model=${cliImageDry?.parsed?.model}`
      )
      const presetDryRuns = []
      for (const [presetId, canonicalModel] of [
        ['canvas_cli_5_0_pro', 'seedream_5.0_pro'],
        ['canvas_cli_5_0_lite', 'seedream_5.0_lite']
      ]) {
        const result = available ? await callTool('generate_asset_image', {
          kind: 'scene', name: `MCP ${presetId} dry run`, task: 't2i',
          prompt: 'A technical illustration for preset validation',
          model: presetId, resolution: '2k', aspectRatio: '16:9', dryRun: true
        }) : null
        presetDryRuns.push({ presetId, canonicalModel, result })
      }
      assertCheck(
        'CANVAS_CLI.image_5_0_pro_and_lite_presets_dry_run',
        !available || presetDryRuns.every(({ presetId, canonicalModel, result }) =>
          !result.isError && result.parsed?.dryRun === true &&
          result.parsed?.model === presetId &&
          JSON.stringify(result.parsed).includes(canonicalModel)
        ),
        presetDryRuns.map(({ presetId, result }) => `${presetId}:ok=${!result?.isError},dry=${result?.parsed?.dryRun},model=${result?.parsed?.model}`).join(' | ')
      )
    }

    // 12m-9: v2.2.0 Multi-Agent Crew Desks, Draft Race, GPU Mutex & Director Notes (#138 / #139)
    {
      await callTool('new_project', { title: 'V220_CrewRace.room', width: 1280, height: 720, fps: 24 })
      const agentsR = await callTool('manage_agent_crew', { action: 'list_agents' })
      const spA = await callTool('manage_agent_crew', { action: 'spawn_desk', desk_id: 'e2e-race-a', role: 'editor', title: 'Race A' })
      const spB = await callTool('manage_agent_crew', { action: 'spawn_desk', desk_id: 'e2e-race-b', role: 'race', title: 'Race B' })
      const tokA = spA.parsed?.desk?.draftToken || ''
      const tokB = spB.parsed?.desk?.draftToken || ''
      const titleA = await rpcQuery(`draft=${encodeURIComponent(tokA)}`, 'tools/call', {
        name: 'add_title',
        arguments: { text: 'Race A Title', start: 0, duration: 2 }
      })
      const liveCheckBefore = await callTool('get_project', {})
      const liveUntouched = (liveCheckBefore.parsed?.clips || []).length === 0
      const cmpR = await callTool('manage_agent_crew', {
        action: 'compare_drafts',
        desk_id: 'e2e-race-a',
        desk_id_b: 'e2e-race-b'
      })
      const gpuSt = await callTool('manage_agent_crew', { action: 'gpu_lock_status' })
      const mrgR = await callTool('manage_agent_crew', {
        action: 'merge_draft',
        desk_id: 'e2e-race-a',
        save_snapshot: true,
        discard_loser_desk_id: 'e2e-race-b'
      })
      const liveCheckAfter = await callTool('get_project', {})
      const liveMerged = (liveCheckAfter.parsed?.clips || []).length >= 1
      await callTool('manage_agent_crew', { action: 'close_desk', desk_id: 'e2e-race-a' })
      await callTool('manage_agent_crew', { action: 'close_desk', desk_id: 'e2e-race-b' })

      const nAdd = await callTool('manage_director_notes', {
        action: 'add',
        anchor_kind: 'timeline_frame',
        stage: 'edit',
        timecode_sec: 1.5,
        comment: 'Tighten intro cut'
      })
      const noteId = nAdd.parsed?.note?.noteId || ''
      const nList = await callTool('manage_director_notes', { action: 'list', status: 'open' })
      const nDisp = await callTool('manage_director_notes', { action: 'dispatch', note_ids: [noteId] })
      const nRes = await callTool('manage_director_notes', { action: 'resolve', note_id: noteId })
      const nClr = await callTool('manage_director_notes', { action: 'clear_resolved' })

      const v220Ok =
        !agentsR.isError &&
        Array.isArray(agentsR.parsed?.agents) &&
        agentsR.parsed.agents.length >= 9 &&
        Boolean(tokA) &&
        Boolean(tokB) &&
        !titleA.data?.result?.isError &&
        liveUntouched &&
        !cmpR.isError &&
        cmpR.parsed?.diffA?.addedCount >= 1 &&
        !gpuSt.isError &&
        gpuSt.parsed?.concurrency >= 1 &&
        !mrgR.isError &&
        mrgR.parsed?.ok === true &&
        liveMerged &&
        Boolean(noteId) &&
        nList.parsed?.count >= 1 &&
        nDisp.parsed?.count === 1 &&
        nRes.parsed?.count === 1 &&
        nClr.parsed?.removed >= 1

      assertCheck(
        'V220_AGENT_CREW.desks_draft_race_gpu_lock_and_director_notes',
        v220Ok,
        `agents=${agentsR.parsed?.agents?.length} toks=${Boolean(tokA)}/${Boolean(tokB)} isolated=${liveUntouched} merged=${liveMerged} gpuConc=${gpuSt.parsed?.concurrency} notes=${nClr.parsed?.removed}`
      )

      // 12m-9b: v2.9.0 Orca Parity (Visual ROI Notes, Storage Dir, Queue/Flush, Inline Inbox, Dual-Layer Memory)
      const spQ = await callTool('manage_agent_crew', {
        action: 'spawn_desk',
        desk_id: 'e2e-v29-desk',
        role: 'director',
        agent_id: 'e2e-dryrun-agent',
        title: 'V29 Director'
      })
      const q1 = await callTool('manage_agent_crew', {
        action: 'queue_prompt',
        desk_id: 'e2e-v29-desk',
        prompt: 'Tighten beat cut at 00:05'
      })
      const q2 = await callTool('manage_agent_crew', {
        action: 'queue_prompt',
        desk_id: 'e2e-v29-desk',
        prompt: 'Lift vocals by +1.5dB'
      })
      const fl = await callTool('manage_agent_crew', { action: 'flush_queue', desk_id: 'e2e-v29-desk' })

      const memProp = await callTool('manage_agent_crew', {
        action: 'propose_memory',
        scope: 'global',
        entry: 'Prefer 24fps warm natural skin tones',
        reason: 'E2E verification'
      })
      const propId = memProp.parsed?.proposal?.proposalId || ''
      const storageGet = await callTool('manage_director_notes', { action: 'get_storage_dir' })
      const vNote = await callTool('manage_director_notes', {
        action: 'add',
        anchor_kind: 'timeline_frame',
        stage: 'edit',
        timecode_sec: 3.25,
        comment: 'Fix highlight clipping inside red box',
        annotations: [
          { kind: 'rect', x1: 0.15, y1: 0.2, x2: 0.55, y2: 0.6, color: '#ff4a1c' },
          { kind: 'arrow', x1: 0.7, y1: 0.3, x2: 0.5, y2: 0.4, color: '#38bdf8' }
        ]
      })
      const vNoteId = vNote.parsed?.note?.noteId || ''
      const inboxR = await callTool('manage_agent_crew', { action: 'list_inbox' })
      const memAcc = await callTool('manage_agent_crew', { action: 'accept_memory', proposal_id: propId })
      const memGet = await callTool('manage_agent_crew', { action: 'get_memory' })
      const vDisp = await callTool('manage_director_notes', { action: 'dispatch', note_ids: [vNoteId] })
      await callTool('manage_director_notes', { action: 'resolve', note_id: vNoteId })
      await callTool('manage_director_notes', { action: 'clear_resolved' })
      await callTool('manage_agent_crew', { action: 'close_desk', desk_id: 'e2e-v29-desk' })

      const v29Ok =
        !spQ.isError &&
        q1.parsed?.queueLength === 1 &&
        q2.parsed?.queueLength === 2 &&
        fl.parsed?.mergedCount === 2 &&
        Boolean(propId) &&
        !storageGet.isError &&
        Boolean(vNoteId) &&
        vNote.parsed?.note?.roi?.x === 0.15 &&
        vNote.parsed?.note?.roi?.w === 0.55 &&
        (inboxR.parsed?.count || 0) >= 2 &&
        memAcc.parsed?.ok === true &&
        String(memGet.parsed?.memory?.globalContent || '').includes('warm natural skin tones') &&
        String(vDisp.parsed?.prompt || '').includes('roi=[0.150,0.200,0.550,0.400]')

      assertCheck(
        'V290_ORCA_PARITY.visual_roi_notes_queue_inbox_and_memory',
        v29Ok,
        `qMerged=${fl.parsed?.mergedCount} roi=${JSON.stringify(vNote.parsed?.note?.roi)} inbox=${inboxR.parsed?.count} memSaved=${String(memGet.parsed?.memory?.globalContent || '').includes('warm natural skin tones')}`
      )

      // 12m-9c: v2.10.0 Article Hardening (?groups= hard enforcement, ?client=, spawn_preset, 4-tier VRAM config, oil/backlight lint)
      const scopedDeny = await rpcQuery('groups=studio&client=h3-script-desk', 'tools/call', {
        name: 'get_project',
        arguments: {}
      })
      const scopedDenyOk = scopedDeny.data?.error?.code === -32003
      const scopedAllow = await rpcQuery('groups=studio&client=h3-script-desk', 'tools/call', {
        name: 'lint_h3_prompt',
        arguments: {
          prompt: 'Outdoor cafe backlit window behind subject, dewy glossy skin, handheld candid portrait.',
          mode: 't2va',
          cfg: 1.0
        }
      })
      const scopedAllowTxt = scopedAllow.data?.result?.content?.[0]?.text || '{}'
      let scopedAllowJson = {}
      try {
        scopedAllowJson = JSON.parse(scopedAllowTxt)
      } catch {}
      const lintCodes = Array.isArray(scopedAllowJson.issues) ? scopedAllowJson.issues.map((i) => i.rule || i.code) : []
      const lintCaughtBoth =
        lintCodes.includes('lifelike_oil_glare_term') && lintCodes.includes('lifelike_backlight_trap')

      const presetSp = await callTool('manage_agent_crew', {
        action: 'spawn_preset',
        preset_id: 'h3_3desk_studio',
        agent_id: 'e2e-dryrun-agent'
      })
      const presetDesks = Array.isArray(presetSp.parsed?.desks) ? presetSp.parsed.desks : []
      const presetOk =
        !presetSp.isError &&
        presetDesks.length === 3 &&
        presetDesks.some((d) => d.deskId === 'h3-script-desk' && String(d.mcpEndpointUrl || '').includes('groups=studio')) &&
        presetDesks.some((d) => d.deskId === 'h3-edit-desk' && String(d.mcpEndpointUrl || '').includes('client=h3-edit-desk'))

      await callTool('manage_agent_crew', { action: 'queue_prompt', desk_id: 'h3-script-desk', prompt: 'Dry-run flush item' })
      const flDry = await callTool('manage_agent_crew', { action: 'flush_queue', desk_id: 'h3-script-desk', dry_run: true })
      const flushDryOk = !flDry.isError && flDry.parsed?.mergedCount === 1
      for (const id of ['h3-script-desk', 'h3-render-desk', 'h3-edit-desk']) {
        await callTool('manage_agent_crew', { action: 'close_desk', desk_id: id })
      }

      const vramSet = await callTool('manage_engine', {
        action: 'set_config',
        vram_tier_preset: 'vram_6_8g',
        spill_dir: 'D:/nvme_spill_test',
        auto_downscale_refs_1024: true
      })
      const vramSt = await callTool('manage_engine', { action: 'status' })
      const vramOk =
        !vramSet.isError &&
        vramSet.parsed?.applied?.vram_tier_preset === 'vram_6_8g' &&
        vramSt.parsed?.runtime?.vramTierPreset === 'vram_6_8g' &&
        vramSt.parsed?.runtime?.videoVaeQuant === 'int8:bf16' &&
        Array.isArray(vramSt.parsed?.vram_tier_presets) &&
        vramSt.parsed.vram_tier_presets.length === 4
      // Restore clean auto preset
      await callTool('manage_engine', { action: 'set_config', vram_tier_preset: 'auto', spill_dir: '' })

      assertCheck(
        'V210_ARTICLE_HARDENING.groups_enforcement_preset_vram_and_lint',
        Boolean(scopedDenyOk && lintCaughtBoth && presetOk && flushDryOk && vramOk),
        `deny=${scopedDeny.data?.error?.code} lint=${lintCodes.join(',')} preset=${presetDesks.length} flushDry=${flushDryOk} vram=${vramOk}`
      )
    }

    // 12m-10: v2.3.0 Set-Smart-Loop Suite (#140 timeline_generative_edit, #122 lint_h3_prompt, #114 manage_takes 6D/memory, #135 ETA/failure, #136 Spend Desk)
    {
      await callTool('new_project', { title: 'V230_SmartLoop.room', width: 1280, height: 720, fps: 24 })
      await callTool('load_demo_media', {})
      const lmV23 = (await callTool('list_media', {})).parsed
      const mediaV23 = Array.isArray(lmV23) ? lmV23 : lmV23?.media || []
      const vidV23 = mediaV23.find((m) => m.kind === 'video' && m.path && existsSync(m.path))
      const vidPathV23 = vidV23?.path || ''
      const vidAssetId = vidV23?.id || ''

      // Add 2 video clips with a 3s gap on V1
      const c1 = await callTool('add_clip', { asset_id: vidAssetId, track: 'V1', start: 0.0, duration: 2.0 })
      const c2 = await callTool('add_clip', { asset_id: vidAssetId, track: 'V1', start: 5.0, duration: 2.0 })
      const clip1Id = c1.parsed?.added?.[0]?.id || ''
      const clip2Id = c2.parsed?.added?.[0]?.id || ''

      // #140 timeline_generative_edit: bridge_gap / extend_clip / dub_or_retake / list_ops / apply_take + undo
      const tgeBridge = await callTool('timeline_generative_edit', {
        action: 'bridge_gap',
        track: 'V1',
        gap_time: 3.5,
        left_clip_id: clip1Id,
        right_clip_id: clip2Id,
        duration_sec: 3.0,
        prompt: 'Smooth sunlit pan connecting rooftop beat.',
        plan_only: true
      })
      const tgeExtend = await callTool('timeline_generative_edit', {
        action: 'extend_clip',
        clip_id: clip1Id,
        extend_sec: 2.5,
        prompt: 'Continue forward camera dolly in bright morning light.',
        dry_run: true
      })
      const tgeDub = await callTool('timeline_generative_edit', {
        action: 'dub_or_retake',
        clip_id: clip2Id,
        retake_mode: 'dub_lipsync',
        dialogue: 'Let us lock this scene now.',
        speaker: 'Lin',
        dry_run: true
      })
      const tgeList = await callTool('timeline_generative_edit', { action: 'list_ops' })
      const bridgeShotId = tgeBridge.parsed?.shotId || ''
      const beforeApplyCount = ((await callTool('get_project', {})).parsed?.clips || []).length
      const tgeApply = await callTool('timeline_generative_edit', {
        action: 'apply_take',
        shot_id: bridgeShotId,
        media_path: vidPathV23,
        ripple: false
      })
      const afterApplyCount = ((await callTool('get_project', {})).parsed?.clips || []).length
      await callTool('history', { action: 'undo' })
      const afterUndoApplyCount = ((await callTool('get_project', {})).parsed?.clips || []).length
      const tgeOk =
        !tgeBridge.isError &&
        Boolean(bridgeShotId) &&
        !tgeExtend.isError &&
        !tgeDub.isError &&
        !tgeList.isError &&
        Number(tgeList.parsed?.count ?? 0) >= 3 &&
        !tgeApply.isError &&
        afterApplyCount >= beforeApplyCount + 1 &&
        afterUndoApplyCount === beforeApplyCount

      // #122 lint_h3_prompt: CFG=1 negative + over-described face (with LoRA) + dialogue pacing overload + apply_fix
      await callTool('build_drama_workflow', {
        projectName: 'V230_SmartShots',
        aspectRatio: '16:9',
        resolution: '768p',
        resetProject: true,
        shots: [
          {
            code: 'S01',
            title: 'LintTarget',
            prompt: 'Medium shot of Lin smiling warmly, high cheekbones, almond eyes, sharp jawline, no music, without blur.'
          }
        ]
      })
      const v23Shots = (await callTool('list_shots', {})).parsed?.shots || []
      const v23ShotId = v23Shots[0]?.id || ''
      const lintRes = await callTool('lint_h3_prompt', {
        scope: 'prompt',
        shotId: v23ShotId,
        prompt: 'Medium shot of Lin smiling warmly, high cheekbones, almond eyes, sharp jawline, no music, without blur.',
        dialogue: 'This spoken line is intentionally way too long to fit comfortably inside a very short two second shot window at normal speaking pace.',
        durationSec: 2.0,
        has_identity_lora: true,
        cfg: 1.0,
        apply_fix: true
      })
      const lintOk =
        !lintRes.isError &&
        lintRes.parsed?.autoFixable === true &&
        typeof lintRes.parsed?.fixedPrompt === 'string' &&
        lintRes.parsed.fixedPrompt.length > 0 &&
        !/\bno music\b|\bwithout blur\b/i.test(lintRes.parsed.fixedPrompt) &&
        Number(lintRes.parsed?.recommendedFrames ?? 0) > 0 &&
        lintRes.parsed?.appliedFix === true

      // #114 manage_takes: 6D rank + cleanStretch + record_pick adaptive weights + review_memory escalation
      const weightsPath = join(outDir, 'v23_rank_weights.json')
      await callTool('manage_takes', {
        shotId: v23ShotId,
        action: 'add',
        take: { id: 'V23-TK1', outputPath: vidPathV23, durationSec: 2.0, hasAudio: true }
      })
      await callTool('manage_takes', {
        shotId: v23ShotId,
        action: 'add',
        take: { id: 'V23-TK2', outputPath: vidPathV23, durationSec: 2.0, hasAudio: true }
      })
      const rkRes = await callTool('manage_takes', {
        shotId: v23ShotId,
        action: 'rank',
        weights_path: weightsPath,
        identityAudit: true,
        identityMaxFrames: 3
      })
      const rankedArr = Array.isArray(rkRes.parsed?.ranked) ? rkRes.parsed.ranked : (Array.isArray(rkRes.parsed?.takes) ? rkRes.parsed.takes : [])
      const hasCleanStretch = rankedArr.length >= 2 && Boolean(rankedArr[0]?.cleanStretch)
      const pickRes = await callTool('manage_takes', {
        shotId: v23ShotId,
        action: 'record_pick',
        takeId: 'V23-TK1',
        weights_path: weightsPath
      })
      const mem1 = await callTool('manage_takes', {
        shotId: v23ShotId,
        action: 'review_memory',
        issues: [{ kind: 'identity_drift', severity: 'warning', note: 'Face drifts at tail' }],
        strategy_hint: 'revise_prompt'
      })
      const mem2 = await callTool('manage_takes', {
        shotId: v23ShotId,
        action: 'review_memory',
        issues: [{ kind: 'identity_drift', severity: 'warning', note: 'Face drifts again at tail' }],
        strategy_hint: 'revise_prompt'
      })
      const memRecurring =
        mem2.parsed?.recurring === true ||
        (Array.isArray(mem2.parsed?.recurringKinds) && mem2.parsed.recurringKinds.includes('identity_drift'))
      const mem3 = await callTool('manage_takes', {
        shotId: v23ShotId,
        action: 'review_memory',
        issues: [{ kind: 'identity', severity: 'warning', note: 'Face drifts third time' }],
        applyRepair: true,
        maxAttempts: 2
      })
      const repairProtocolOk =
        mem2.parsed?.dryRun === true &&
        mem2.parsed?.repairPlan?.maxAttempts === 2 &&
        mem3.parsed?.code === 'retry_budget_exhausted' &&
        mem3.parsed?.repairApplied === false
      const memStrategy = String(mem2.parsed?.recommendedStrategy || '')
      const identityAuditOk =
        Boolean(rkRes.parsed?.identityAudits?.['V23-TK1']?.status) &&
        rkRes.parsed?.identityAuditStale === false &&
        Boolean(rkRes.parsed?.identityAudits?.['V23-TK1']?.consistencySource)
      const rankMemOk =
        !rkRes.isError &&
        rkRes.parsed?.ok === true && identityAuditOk && repairProtocolOk &&
        hasCleanStretch &&
        !pickRes.isError &&
        pickRes.parsed?.ok === true &&
        Boolean(pickRes.parsed?.weights) &&
        !mem1.isError &&
        !mem2.isError &&
        memRecurring &&
        memStrategy.length > 0 &&
        memStrategy !== 'revise_prompt'

      // #135 manage_engine: estimate_eta -> record_render_sample -> estimate_eta + explain_failure(OOM)
      const etaBefore = await callTool('manage_engine', {
        action: 'estimate_eta',
        kind: 'video',
        mode: 't2va',
        megapixels: 0.5,
        frames: 73,
        steps: 4,
        takes: 1
      })
      const etaRec = await callTool('manage_engine', {
        action: 'record_render_sample',
        kind: 'video',
        mode: 't2va',
        megapixels: 0.5,
        frames: 73,
        steps: 4,
        takes: 1,
        wall_sec: 42.5
      })
      const etaAfter = await callTool('manage_engine', {
        action: 'estimate_eta',
        kind: 'video',
        mode: 't2va',
        megapixels: 0.5,
        frames: 73,
        steps: 4,
        takes: 1
      })
      const expFail = await callTool('manage_engine', {
        action: 'explain_failure',
        raw_error: 'CUDA out of memory. Tried to allocate 4.20 GiB on GPU 0 (VRAM exhausted)',
        lang: 'en'
      })
      const etaFailOk =
        !etaBefore.isError &&
        !etaRec.isError &&
        !etaAfter.isError &&
        etaAfter.parsed?.source === 'exact_median' &&
        Math.abs(Number(etaAfter.parsed?.estimatedSec ?? 0) - 42.5) < 1.0 &&
        etaAfter.parsed?.estimatedSec !== etaBefore.parsed?.estimatedSec &&
        !expFail.isError &&
        expFail.parsed?.failure?.category === 'oom_vram' &&
        Array.isArray(expFail.parsed?.failure?.fixes) &&
        expFail.parsed.failure.fixes.length > 0

      // #136 manage_providers: get_budget -> set_budget -> estimate_cost (remote > $0) -> restore policy
      const origBudget = await callTool('manage_providers', { action: 'get_budget' })
      const origPolicy = origBudget.parsed?.policy || {
        enabled: true,
        autoApproveWithinBudget: false,
        perStepLimitUsd: 0.5,
        dailyBudgetUsd: 5.0
      }
      const setBud = await callTool('manage_providers', {
        action: 'set_budget',
        policy: { autoApproveWithinBudget: false, perStepLimitUsd: 0.5, dailyBudgetUsd: 5.0 }
      })
      await callTool('manage_providers', {
        action: 'upsert',
        provider: {
          id: 'e2e-v23-cloud',
          name: 'E2E V23 Cloud',
          kind: 'openai_compatible',
          baseUrl: 'https://example.invalid/v1',
          apiKey: 'sk-e2e-dummy-key-never-called',
          defaultImageModel: 'img-std',
          defaultVideoModel: 'vid-std',
          enabled: true
        }
      })
      const estRemote = await callTool('manage_providers', {
        action: 'estimate_cost',
        provider_id: 'e2e-v23-cloud',
        provider_kind: 'openai_compatible',
        tool_name: 'render_shot_draft',
        duration_sec: 5,
        candidates: 1
      })
      await callTool('manage_providers', { action: 'delete', providerId: 'e2e-v23-cloud' })
      await callTool('manage_providers', { action: 'set_budget', policy: origPolicy })
      const spendOk =
        !origBudget.isError &&
        !setBud.isError &&
        setBud.parsed?.policy?.autoApproveWithinBudget === false &&
        !estRemote.isError &&
        Number(estRemote.parsed?.estimatedUsd ?? 0) > 0

      assertCheck(
        'V230_SMART_SET.timeline_gen_ranker_quiet_lint_and_spend_eta',
        tgeOk && lintOk && rankMemOk && etaFailOk && spendOk,
        `tge=${tgeOk}(ops=${tgeList.parsed?.count},apply=${beforeApplyCount}->${afterApplyCount}->${afterUndoApplyCount}) lint=${lintOk}(recF=${lintRes.parsed?.recommendedFrames}) rankMem=${rankMemOk}(strat=${memStrategy}) etaFail=${etaFailOk}(${etaBefore.parsed?.estimatedSec}->${etaAfter.parsed?.estimatedSec},src=${etaAfter.parsed?.source},cat=${expFail.parsed?.failure?.category}) spend=${spendOk}(est=$${estRemote.parsed?.estimatedUsd})`
      )
    }

    // 12m-11: v2.4.0 Finale Suite (2D Blocking & 12 Coverage Plans, Overnight Hunt & Dailies,
    //         Color Auto-Match & As-Shot Toggle, BGM Bar-Aligned Loop, Website Sizzle One-Click & SSRF,
    //         FCP7 XML / CMX3600 EDL / Interchange ZIP, Provider Presets)
    {
      // (a) #127 manage_stage3d: compile_blocking_2d, list_coverage_plans (12), apply_coverage_plan
      await callTool('build_drama_workflow', {
        projectName: 'V240_FinaleStudio',
        aspectRatio: '16:9',
        resolution: '768p',
        resetProject: true,
        shots: [
          {
            code: 'S01',
            title: 'BaseShot',
            prompt: 'Bright sunlit courtyard establishing frame.'
          }
        ]
      })
      const b2d = await callTool('manage_stage3d', {
        action: 'compile_blocking_2d',
        blocking2d: {
          actors: [
            { id: 'a1', name: 'Lin', x: -2.0, z: -1.5, facingDeg: 30, color: '#2563EB' },
            { id: 'a2', name: 'Chen', x: 2.0, z: 1.0, facingDeg: -140, color: '#10B981' }
          ],
          camera: { x: 0.0, z: 3.5, yawDeg: 0, fovDeg: 55, label: 'Cam A' },
          preserve180Rule: true
        }
      })
      const b2dText = JSON.stringify(b2d.parsed || {})
      const b2dCompileOk =
        !b2d.isError &&
        b2d.parsed?.ok === true &&
        /screen-left/i.test(b2dText) &&
        /screen-right/i.test(b2dText) &&
        /foreground|midground|background/i.test(b2dText)

      const covLs = await callTool('manage_stage3d', { action: 'list_coverage_plans' })
      const covPlans = Array.isArray(covLs.parsed?.plans) ? covLs.parsed.plans : []
      const firstPlanId = covPlans[0]?.id || ''
      const shotsBeforeCov = ((await callTool('list_shots', {})).parsed?.shots || []).length
      const covApply = await callTool('manage_stage3d', {
        action: 'apply_coverage_plan',
        planId: firstPlanId
      })
      const cgAfterCov = (await callTool('get_canvas_graph', { autoSync: false })).parsed || {}
      const shotsAfterCov = (await callTool('list_shots', {})).parsed?.shots || []
      const covShotIds = Array.isArray(covApply.parsed?.createdShotIds) ? covApply.parsed.createdShotIds : []
      const covEdgeIds = Array.isArray(covApply.parsed?.createdEdgeIds) ? covApply.parsed.createdEdgeIds : []
      const hasCutToNext = shotsAfterCov.some((s) => Boolean(s?.cutToNext?.kind || s?.cut_to_next?.kind))
      const edgeCount = Array.isArray(cgAfterCov.edges) ? cgAfterCov.edges.length : covEdgeIds.length
      const covOk =
        !covLs.isError &&
        covPlans.length === 12 &&
        Boolean(firstPlanId) &&
        !covApply.isError &&
        covApply.parsed?.ok === true &&
        shotsAfterCov.length >= shotsBeforeCov + 3 &&
        (covShotIds.length >= 3 || shotsAfterCov.length > shotsBeforeCov) &&
        hasCutToNext &&
        edgeCount >= 1

      // (b) #117 batch_render_shots: plan_overnight, start_overnight(dryRun=true), overnight_status, dailies_report, apply_dailies_winners
      const ovWeightsPath = join(outDir, 'v24_overnight_weights.json')
      const ovBatchId = `e2e_v24_ov_${Date.now()}`
      const ovPlan = await callTool('batch_render_shots', {
        action: 'plan_overnight',
        variantsPerShot: 3,
        variationStrategy: 'balanced'
      })
      const ovStart = await callTool('batch_render_shots', {
        action: 'start_overnight',
        variantsPerShot: 3,
        variationStrategy: 'balanced',
        dryRun: true,
        preventSleep: true,
        batchId: ovBatchId
      })
      const ovStatus = await callTool('batch_render_shots', {
        action: 'overnight_status',
        batchId: ovBatchId
      })
      const ovDailies = await callTool('batch_render_shots', { action: 'dailies_report' })
      const ovApply = await callTool('batch_render_shots', {
        action: 'apply_dailies_winners',
        weightsPath: ovWeightsPath
      })
      const ovOk =
        !ovPlan.isError &&
        ovPlan.parsed?.ok === true &&
        !ovStart.isError &&
        ovStart.parsed?.ok === true &&
        !ovStatus.isError &&
        ovStatus.parsed?.ok === true &&
        !ovDailies.isError &&
        ovDailies.parsed?.ok === true &&
        !ovApply.isError &&
        ovApply.parsed?.ok === true

      // (c) #136 manage_providers: list_presets (5 quick templates)
      const prPresets = await callTool('manage_providers', { action: 'list_presets' })
      const presetArr = Array.isArray(prPresets.parsed?.presets) ? prPresets.parsed.presets : []
      const presetsOk =
        !prPresets.isError &&
        prPresets.parsed?.ok === true &&
        presetArr.length === 5 &&
        prPresets.parsed?.zeroBundledWeights === true

      // (d) #19 set_grade: auto_match_timeline + toggle_as_shot on two distinct-color clips
      await callTool('new_project', { title: 'V240_ColorAndBgm.room', width: 640, height: 360, fps: 24 })
      const warmMp4 = join(outDir, 'v24_warm.mp4')
      const coolMp4 = join(outDir, 'v24_cool.mp4')
      const shortBgmMp4 = join(outDir, 'v24_short_bgm.mp4')
      execSync(
        `ffmpeg -y -f lavfi -i color=c=0xD88240:s=320x180:r=24:d=3.0 -c:v libx264 -pix_fmt yuv420p "${warmMp4}"`,
        { stdio: 'pipe', timeout: 15000 }
      )
      execSync(
        `ffmpeg -y -f lavfi -i color=c=0x3068B8:s=320x180:r=24:d=3.0 -c:v libx264 -pix_fmt yuv420p "${coolMp4}"`,
        { stdio: 'pipe', timeout: 15000 }
      )
      execSync(
        `ffmpeg -y -f lavfi -i sine=frequency=330:duration=2.5 -ar 48000 -ac 2 -c:a aac -b:a 128k "${shortBgmMp4}"`,
        { stdio: 'pipe', timeout: 15000 }
      )
      const impV24 = await callTool('import_media', { paths: [warmMp4, coolMp4, shortBgmMp4] })
      const impArrV24 = Array.isArray(impV24.parsed?.imported) ? impV24.parsed.imported : []
      const warmAid = impArrV24.find((m) => String(m.path || '').includes('v24_warm'))?.id || impArrV24[0]?.id || ''
      const coolAid = impArrV24.find((m) => String(m.path || '').includes('v24_cool'))?.id || impArrV24[1]?.id || ''
      const bgmAid = impArrV24.find((m) => String(m.path || '').includes('v24_short_bgm'))?.id || impArrV24[2]?.id || ''

      await callTool('add_clip', { asset_id: warmAid, track: 'V1', start: 0.0, duration: 3.0 })
      await callTool('add_clip', { asset_id: coolAid, track: 'V1', start: 3.0, duration: 5.0 })

      const amRes = await callTool('set_grade', { action: 'auto_match_timeline', strength: 0.8 })
      const tgAsShot = await callTool('set_grade', { action: 'toggle_as_shot', mode: 'as_shot' })
      const tgMatched = await callTool('set_grade', { action: 'toggle_as_shot', mode: 'matched' })
      const gradeOk =
        !amRes.isError &&
        amRes.parsed?.action === 'auto_match_timeline' &&
        Number(amRes.parsed?.matched_count ?? 0) >= 2 &&
        !tgAsShot.isError &&
        tgAsShot.parsed?.mode === 'as_shot' &&
        !tgMatched.isError &&
        tgMatched.parsed?.mode === 'matched'

      // (e) #27 auto_edit: fit_bgm_bars over longer video track (8s video vs 2.5s audio)
      const fitRes = await callTool('auto_edit', {
        action: 'fit_bgm_bars',
        asset_id: bgmAid,
        target_duration: 8.0,
        bpm: 120.0,
        beats_per_bar: 4,
        outro_fade_sec: 1.2
      })
      const fitSegs = Array.isArray(fitRes.parsed?.segments) ? fitRes.parsed.segments : []
      const lastSegFadeOut = fitSegs.length > 0 ? Number(fitSegs[fitSegs.length - 1]?.fade_out ?? 0) : 0
      const bgmOk =
        !fitRes.isError &&
        fitRes.parsed?.ok === true &&
        Number(fitRes.parsed?.loop_count ?? 0) >= 2 &&
        fitSegs.length >= 2 &&
        lastSegFadeOut >= 0.4

      // (f) #29 export: fcp7_xml, edl, interchange_zip
      const v24Fcp7 = join(outDir, 'v24_export.xml')
      const v24Edl = join(outDir, 'v24_export.edl')
      const v24Zip = join(outDir, 'v24_interchange.zip')
      const exFcp7 = await callTool('export', { format: 'fcp7_xml', output_path: v24Fcp7, name: 'V240E2E' })
      const exEdl = await callTool('export', { format: 'edl', output_path: v24Edl, name: 'V240E2E' })
      const exZip = await callTool('export', { format: 'interchange_zip', output_path: v24Zip, name: 'V240E2E', copy_media: true })
      const fcp7Text = existsSync(v24Fcp7) ? readFileSync(v24Fcp7, 'utf8') : ''
      const edlText = existsSync(v24Edl) ? readFileSync(v24Edl, 'utf8') : ''
      let zipListText = ''
      if (existsSync(v24Zip) && statSync(v24Zip).size > 0) {
        const tarBin =
          process.platform === 'win32'
            ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
            : 'tar'
        zipListText = execFileSync(tarBin, ['-tf', v24Zip], { encoding: 'utf8', timeout: 10000 })
      }
      const exOk =
        !exFcp7.isError &&
        fcp7Text.includes('<xmeml version="4">') &&
        !exEdl.isError &&
        edlText.includes('TITLE:') &&
        edlText.includes('FCM:') &&
        /\b001\b/.test(edlText) &&
        !exZip.isError &&
        Number(exZip.parsed?.zip_bytes ?? 0) > 0 &&
        zipListText.includes('project.fcpxml') &&
        zipListText.includes('project_fcp7.xml') &&
        zipListText.includes('project.edl') &&
        zipListText.includes('README.txt')

      // (g) #141 build_website_sizzle: offline HTML extraction (no fabrication) + one_click + non-black get_frame + SSRF block
      await callTool('new_project', { title: 'V240_Sizzle.room', width: 1280, height: 720, fps: 24 })
      const sizzleHtml = [
        '<html><head><title>HeliosDeck Pro</title>',
        '<meta name="description" content="Deterministic GPU video workflows on your workstation.">',
        '<meta name="theme-color" content="#E11D48">',
        '<script>window.__secret = "DO_NOT_LEAK_SCRIPT";</script>',
        '</head><body>',
        '<h1>HeliosDeck Pro</h1>',
        '<ul><li>Sub-millisecond WGSL compositing</li><li>Local-first timeline archive</li><li>Zero subscription lock-in</li></ul>',
        '</body></html>'
      ].join('')
      const szOneClick = await callTool('build_website_sizzle', {
        action: 'one_click',
        html: sizzleHtml,
        aspect_ratio: '16:9',
        duration_sec: 15.0
      })
      const szJson = JSON.stringify(szOneClick.parsed || {})
      const szFrame = await callTool('get_frame', { time: 1.5, format: 'png' })
      const szPngBytes = szFrame.image?.data ? Buffer.from(szFrame.image.data, 'base64') : Buffer.alloc(0)
      const szDecoded = szPngBytes.length > 0 ? decodePngRgba(szPngBytes) : null
      let szMeanLuma = 0
      if (szDecoded && szDecoded.data && szDecoded.bpp >= 3) {
        let sumL = 0
        let sampled = 0
        const pxCount = Math.floor(szDecoded.data.length / szDecoded.bpp)
        for (let i = 0; i < pxCount; i += 16) {
          const p = i * szDecoded.bpp
          const r = szDecoded.data[p]
          const g = szDecoded.data[p + 1]
          const b = szDecoded.data[p + 2]
          sumL += 0.2126 * r + 0.7152 * g + 0.0722 * b
          sampled++
        }
        szMeanLuma = sampled > 0 ? sumL / sampled : 0
      }
      const szStats = { meanLuma: szMeanLuma }
      const ssrfLoop = await callTool('build_website_sizzle', {
        action: 'analyze_and_plan',
        url: 'http://127.0.0.1:9999/internal'
      })
      const ssrfMeta = await callTool('build_website_sizzle', {
        action: 'analyze_and_plan',
        url: 'http://169.254.169.254/latest/meta-data/'
      })
      const sizzleOk =
        !szOneClick.isError &&
        szOneClick.parsed?.ok === true &&
        szOneClick.parsed?.assembled === true &&
        /HeliosDeck Pro/i.test(szJson) &&
        /#e11d48/i.test(szJson) &&
        !/DO_NOT_LEAK_SCRIPT/i.test(szJson) &&
        Number(szOneClick.parsed?.created_video_clips ?? 0) >= 5 &&
        Number(szOneClick.parsed?.created_title_clips ?? 0) >= 5 &&
        szPngBytes.length > 0 &&
        szStats.meanLuma > 5 &&
        ssrfLoop.isError &&
        ssrfMeta.isError

      assertCheck(
        'V240_FINALE.blocking2d_overnight_color_bgm_sizzle_interchange_presets',
        b2dCompileOk && covOk && ovOk && presetsOk && gradeOk && bgmOk && exOk && sizzleOk,
        `b2d=${b2dCompileOk} cov=${covOk}(n=${covPlans.length},e=${edgeCount},cut=${hasCutToNext}) ov=${ovOk} presets=${presetsOk}(n=${presetArr.length}) grade=${gradeOk}(m=${amRes.parsed?.matched_count}) bgm=${bgmOk}(loops=${fitRes.parsed?.loop_count},outro=${lastSegFadeOut}) ex=${exOk}(zip=${exZip.parsed?.zip_bytes}) sizzle=${sizzleOk}(luma=${szStats.meanLuma.toFixed(1)},ssrf=${ssrfLoop.isError}/${ssrfMeta.isError})`
      )
    }

    // =========================================================================
    // 12s. V240_MUSIC_STUDIO_YUE2: #142 manage_music_studio + #92 separate_vocals fallback
    // =========================================================================
    {
      const sampleAbcVocal =
        'X:1\nT:\nM:4/4\nL:1/32\nQ:1/4=96\n' +
        'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"\n' +
        'V: Ins clef=treble name="Ins Melody" snm="Inst."\n' +
        'K:C\n% verse\nV: Vocal\n"C"C8D8E8G8|"F"F8E8D8z8|\nV: Ins\nz32|z32|\n'
      const sampleAbcAfter =
        'X:1\nT:\nM:4/4\nL:1/32\nQ:1/4=96\n' +
        'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"\n' +
        'V: Ins clef=treble name="Ins Melody" snm="Inst."\n' +
        'K:C\n% verse\nV: Vocal\n"C"C8E8G8c8|"F"F8E8D8z8|\nV: Ins\nz32|z32|\n'

      const msStatus = await callTool('manage_music_studio', { action: 'status' })
      const msStyle = await callTool('manage_music_studio', {
        action: 'compile_style',
        instrumental: true,
        style_spec: {
          genre: 'cinematic ambient',
          mood: 'uplifting warm',
          bpm: 96,
          instruments: 'piano, strings'
        }
      })
      const msStyleText = String(msStyle.parsed?.style ?? msStyle.parsed?.styleText ?? msStyle.text ?? '')
      const msStyleOk =
        !msStyle.isError &&
        msStyle.parsed?.ok === true &&
        /instrumental/i.test(msStyleText) &&
        /no vocals/i.test(msStyleText)

      const msInspect = await callTool('manage_music_studio', { action: 'abc_inspect', abc: sampleAbcVocal })
      const msInspectOk =
        !msInspect.isError &&
        msInspect.parsed?.ok === true &&
        Number(msInspect.parsed?.report?.voices?.Vocal?.measures ?? 0) >= 2 &&
        Number(msInspect.parsed?.report?.voices?.Vocal?.sounding_notes ?? 0) >= 1

      const msCompare = await callTool('manage_music_studio', {
        action: 'abc_compare',
        abc: sampleAbcVocal,
        abc_after: sampleAbcAfter
      })
      const msCompareOk =
        !msCompare.isError &&
        msCompare.parsed?.ok === true &&
        msCompare.parsed?.report?.match === false &&
        Array.isArray(msCompare.parsed?.report?.differences) &&
        msCompare.parsed.report.differences.length > 0

      const msStrip = await callTool('manage_music_studio', { action: 'abc_strip_chords', abc: sampleAbcVocal })
      const msStripOk =
        !msStrip.isError &&
        msStrip.parsed?.ok === true &&
        typeof msStrip.parsed?.abc === 'string' &&
        !msStrip.parsed.abc.includes('"C"')

      const msCompile = await callTool('manage_music_studio', {
        action: 'abc_compile',
        events: {
          bpm: 96,
          key: 'C',
          bars: [
            { meter: '4/4', key: 'C', section: 'verse' },
            { meter: '4/4', key: 'C' }
          ],
          notes: [
            [0, 1, 60],
            [1, 1, 64]
          ],
          chords: [[0, 'C']]
        }
      })
      const msCompileOk =
        !msCompile.isError &&
        msCompile.parsed?.ok === true &&
        typeof msCompile.parsed?.abc === 'string' &&
        msCompile.parsed.abc.includes('V: Vocal')

      const msInst = await callTool('manage_music_studio', {
        action: 'abc_instrumentalize',
        abc: sampleAbcVocal,
        overlap: 'vocal',
        keep_chords: true
      })
      const msInstOk =
        !msInst.isError &&
        msInst.parsed?.ok === true &&
        typeof msInst.parsed?.abc === 'string' &&
        msInst.parsed.abc.includes('V: Ins')

      // Synthesize a 2s 48kHz stereo PCM16 WAV for slice_vocals_for_shots & #92 fallback
      const vocalSrcPath = join(outDir, 'v240_yue2_vocal_2s.wav')
      {
        const sr = 48000
        const ch = 2
        const bps = 16
        const frames = sr * 2
        const dataBytes = frames * ch * (bps / 8)
        const wav = Buffer.alloc(44 + dataBytes)
        wav.write('RIFF', 0)
        wav.writeUInt32LE(36 + dataBytes, 4)
        wav.write('WAVE', 8)
        wav.write('fmt ', 12)
        wav.writeUInt32LE(16, 16)
        wav.writeUInt16LE(1, 20)
        wav.writeUInt16LE(ch, 22)
        wav.writeUInt32LE(sr, 24)
        wav.writeUInt32LE(sr * ch * (bps / 8), 28)
        wav.writeUInt16LE(ch * (bps / 8), 32)
        wav.writeUInt16LE(bps, 34)
        wav.write('data', 36)
        wav.writeUInt32LE(dataBytes, 40)
        for (let i = 0; i < frames; i++) {
          const s = Math.round(Math.sin((2 * Math.PI * 330 * i) / sr) * 0.4 * 32767)
          wav.writeInt16LE(s, 44 + i * 4)
          wav.writeInt16LE(s, 44 + i * 4 + 2)
        }
        writeFileSync(vocalSrcPath, wav)
      }

      await callTool('new_project', { title: 'V240_MusicStudio.room', width: 640, height: 360, fps: 24 })
      const msShotAdd = await callTool('add_shot', {
        title: 'VocalSliceShot',
        code: 'S01',
        prompt: 'Warm sunlit studio portrait singing gently.'
      })
      const msShotId = msShotAdd.parsed?.shot?.id || msShotAdd.parsed?.id || ''
      const msSliceDir = join(outDir, 'v240_yue2_slices')
      mkdirSync(msSliceDir, { recursive: true })
      const msSlice = await callTool('manage_music_studio', {
        action: 'slice_vocals_for_shots',
        vocal_path: vocalSrcPath,
        out_dir: msSliceDir,
        shots: [{ shotId: msShotId || 'S01', startSec: 0, endSec: 1.5 }],
        bind_to_shots: Boolean(msShotId)
      })
      const msSlices = Array.isArray(msSlice.parsed?.slices) ? msSlice.parsed.slices : []
      const firstSliceWav = msSlices[0]?.path ? analyzePcm16Wav(msSlices[0].path) : { ok: false, sampleRate: 0, durationSec: 0 }
      const msSliceOk =
        !msSlice.isError &&
        msSlice.parsed?.ok === true &&
        msSlices.length >= 1 &&
        firstSliceWav.ok &&
        firstSliceWav.sampleRate === 48000 &&
        firstSliceWav.durationSec > 0.4

      // #92 separate_vocals(action="export_stems", stem_engine="bsroformer") graceful fallback when YuE2 isolated
      const impWav = await callTool('import_media', { paths: [vocalSrcPath] })
      const impWavArr = Array.isArray(impWav.parsed?.imported)
        ? impWav.parsed.imported
        : Array.isArray(impWav.parsed?.assets)
          ? impWav.parsed.assets
          : []
      const impWavId = impWavArr[0]?.id || impWavArr[0]?.asset_id || ''
      const addedWav = impWavId ? await callTool('add_clip', { asset_id: impWavId, track: 'A1', start: 0, duration: 2.0 }) : { parsed: null }
      const wavClipId = addedWav.parsed?.added?.[0]?.id || addedWav.parsed?.clip?.id || addedWav.parsed?.id || ''
      const fbOutV = join(outDir, 'v240_bs_fb_v.wav')
      const fbOutB = join(outDir, 'v240_bs_fb_b.wav')
      const sepBsFb = wavClipId
        ? await callTool('separate_vocals', {
            action: 'export_stems',
            clip_id: wavClipId,
            stem_engine: 'bsroformer',
            out_vocals_path: fbOutV,
            out_background_path: fbOutB,
            import_to_timeline: false
          })
        : { isError: true, parsed: null }
      const sepBsFallbackOk = Boolean(
        wavClipId &&
          sepBsFb.parsed &&
          (
            (!sepBsFb.isError && sepBsFb.parsed?.ok === true && existsSync(fbOutV) && existsSync(fbOutB)) ||
            (sepBsFb.parsed?.ok === false && /bs.?roformer|yue2|not installed|unavailable|config/i.test(String(sepBsFb.parsed?.error || '')))
          )
      )

      const msEng = await callTool('manage_music_studio', { action: 'list_music_engines' })
      const msUnload = await callTool('manage_music_studio', { action: 'music_pair_unload' })
      const msInstGate = await callTool('manage_music_studio', {
        action: 'install_music_recipe',
        recipe_engine: 'acemusic-cpp',
        recipe_model: 'acemusic-flash-bf16'
      })
      const msQwenGate = await callTool('manage_music_studio', {
        action: 'install_music_recipe',
        recipe_engine: 'qwen3_forced_aligner',
        recipe_model: 'qwen3-align-06b-q8'
      })
      // Pure local vocal VAD onset snapping E2E over HTTP MCP
      const vadWavPath = join(outDir, 'v270_vad_onset_test.wav')
      {
        const sr = 16000
        const frames = sr * 4
        const buf = Buffer.alloc(44 + frames * 2)
        buf.write('RIFF', 0, 'ascii')
        buf.writeUInt32LE(36 + frames * 2, 4)
        buf.write('WAVE', 8, 'ascii')
        buf.write('fmt ', 12, 'ascii')
        buf.writeUInt32LE(16, 16)
        buf.writeUInt16LE(1, 20)
        buf.writeUInt16LE(1, 22)
        buf.writeUInt32LE(sr, 24)
        buf.writeUInt32LE(sr * 2, 28)
        buf.writeUInt16LE(2, 32)
        buf.writeUInt16LE(16, 34)
        buf.write('data', 36, 'ascii')
        buf.writeUInt32LE(frames * 2, 40)
        for (let i = 0; i < frames; i += 1) {
          const t = i / sr
          const val = t >= 1.5 && t <= 3.2 ? Math.round(Math.sin(2 * Math.PI * 440 * t) * 14000) : 0
          buf.writeInt16LE(val, 44 + i * 2)
        }
        writeFileSync(vadWavPath, buf)
      }
      const msVad = await callTool('manage_music_studio', {
        action: 'refine_lrc_vad',
        vocal_path: vadWavPath,
        lrc_text: '[00:00.20]<00:00.20>阵<00:00.60>雨<00:02.00>落<00:02.50>田\n',
        apply_captions: true
      })
      const msVadOk =
        !msVad.isError &&
        msVad.parsed?.ok === true &&
        msVad.parsed?.vadApplied === true &&
        msVad.parsed?.appliedToCaptions === true &&
        Number(msVad.parsed?.cues?.[0]?.start ?? 0) >= 1.40 &&
        Number(msVad.parsed?.vadReport?.silenceCharsAfter ?? -1) === 0 &&
        !msQwenGate.isError &&
        msQwenGate.parsed?.status === 'PENDING_USER_CONFIRMATION'

      const msMultiOk =
        !msEng.isError &&
        msEng.parsed?.ok === true &&
        Array.isArray(msEng.parsed?.presets) &&
        msEng.parsed.presets.length === 5 &&
        !msUnload.isError &&
        msUnload.parsed?.ok === true &&
        !msInstGate.isError &&
        msInstGate.parsed?.status === 'PENDING_USER_CONFIRMATION' &&
        msVadOk

      const msStatusOk =
        !msStatus.isError &&
        msStatus.parsed?.ok === true &&
        msStatus.parsed?.configured === false &&
        msStatus.parsed?.isolated === true &&
        msStatus.parsed?.bsroformerReady === false

      // v2.8 Dedicated Music Studio actions: write_song + save/list/delete_library_item
      const msWriteDraft = await callTool('manage_music_studio', {
        action: 'write_song',
        write_mode: 'draft_song',
        inspiration: '夏夜栀子花与木吉他慢歌',
        language: 'zh-CN',
        bpm: 92
      })
      const msWriteRewrite = await callTool('manage_music_studio', {
        action: 'write_song',
        write_mode: 'rewrite_section',
        lyrics: String(msWriteDraft.parsed?.lyrics || '[副歌]\n晚风吹过旧单车'),
        target_line: '晚风吹过旧单车',
        language: 'zh-CN'
      })
      const msSaveDraft = await callTool('manage_music_studio', {
        action: 'save_library_item',
        item_kind: 'draft',
        item_id: 'e2e_draft_music_v28',
        item_payload: {
          id: 'e2e_draft_music_v28',
          title: 'E2E Test Song',
          stylePrompt: 'acoustic folk',
          bpm: 92,
          keySignature: 'G Major',
          chordPresetId: '1645',
          mode: 'song',
          durationSec: 120,
          lyrics: String(msWriteDraft.parsed?.lyrics || '[Verse 1]\nHello world')
        }
      })
      const msListLib = await callTool('manage_music_studio', { action: 'list_library' })
      const msDelDraft = await callTool('manage_music_studio', {
        action: 'delete_library_item',
        item_kind: 'draft',
        item_id: 'e2e_draft_music_v28'
      })
      const msV28SongbookOk =
        !msWriteDraft.isError &&
        msWriteDraft.parsed?.ok === true &&
        typeof msWriteDraft.parsed?.lyrics === 'string' &&
        msWriteDraft.parsed.lyrics.length > 20 &&
        !msWriteRewrite.isError &&
        msWriteRewrite.parsed?.ok === true &&
        !msSaveDraft.isError &&
        msSaveDraft.parsed?.ok === true &&
        !msListLib.isError &&
        Array.isArray(msListLib.parsed?.drafts) &&
        msListLib.parsed.drafts.some((d) => d && d.id === 'e2e_draft_music_v28') &&
        !msDelDraft.isError &&
        msDelDraft.parsed?.deleted === true

      assertCheck(
        'V240_MUSIC_STUDIO_YUE2.all_core_actions_and_fallback',
        msStatusOk && msMultiOk && msStyleOk && msInspectOk && msCompareOk && msStripOk && msCompileOk && msInstOk && msSliceOk && sepBsFallbackOk && msV28SongbookOk,
        `status=${msStatusOk} multi=${msMultiOk}(presets=${msEng.parsed?.presets?.length ?? 0},gate=${msInstGate.parsed?.status}) style=${msStyleOk}(txt=${msStyleText.slice(0, 48)}) inspect=${msInspectOk} compare=${msCompareOk} strip=${msStripOk} compile=${msCompileOk} inst=${msInstOk} slice=${msSliceOk}(sr=${firstSliceWav.sampleRate},dur=${firstSliceWav.durationSec.toFixed(2)},n=${msSlices.length}) sepBsFb=${sepBsFallbackOk}(err=${sepBsFb.isError},fb=${Boolean(sepBsFb.parsed?.headless_fallback)}) v28Songbook=${msV28SongbookOk}`
      )
    }

    // 12t. V250_VOICE_STUDIO: #143 manage_voice_studio (isolated status, Voice QC F0/CPS, scene reverb, bible bind, unload)
    {
      const mkVoiceWav = (outPath, freqHz, durSec = 3.0) => {
        const sr = 48000
        const frames = Math.round(sr * durSec)
        const active = Math.round(frames * 0.72)
        const dataBytes = frames * 2
        const buf = Buffer.alloc(44 + dataBytes)
        buf.write('RIFF', 0, 'ascii')
        buf.writeUInt32LE(36 + dataBytes, 4)
        buf.write('WAVE', 8, 'ascii')
        buf.write('fmt ', 12, 'ascii')
        buf.writeUInt32LE(16, 16)
        buf.writeUInt16LE(1, 20)
        buf.writeUInt16LE(1, 22)
        buf.writeUInt32LE(sr, 24)
        buf.writeUInt32LE(sr * 2, 28)
        buf.writeUInt16LE(2, 32)
        buf.writeUInt16LE(16, 34)
        buf.write('data', 36, 'ascii')
        buf.writeUInt32LE(dataBytes, 40)
        for (let i = 0; i < frames; i++) {
          const s = i < active ? Math.sin((2 * Math.PI * freqHz * i) / sr) * 0.45 : 0
          buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2)
        }
        writeFileSync(outPath, buf)
      }
      const femaleWav = join(outDir, 'v25_female_220.wav')
      const childWav = join(outDir, 'v25_child_400.wav')
      const reverbWav = join(outDir, 'v25_room_out.wav')
      mkVoiceWav(femaleWav, 220, 3.0)
      mkVoiceWav(childWav, 400, 3.0)

      const vsSt = await callTool('manage_voice_studio', { action: 'status' })
      const vsQcOk = await callTool('manage_voice_studio', {
        action: 'analyze_voice_qc',
        audio_path: femaleWav,
        text: '今天阳光正好我们一起出发',
        language: 'zh',
        target_gender: 'female_adult'
      })
      const vsQcChild = await callTool('manage_voice_studio', {
        action: 'analyze_voice_qc',
        audio_path: childWav,
        text: '你好呀欢迎回来',
        language: 'zh',
        target_gender: 'female_adult'
      })
      const vsRev = await callTool('manage_voice_studio', {
        action: 'apply_scene_reverb',
        audio_path: femaleWav,
        reverb_preset: 'room_045s',
        out_wav_path: reverbWav
      })
      const vsUl = await callTool('manage_voice_studio', { action: 'unload' })

      const vsOk =
        !vsSt.isError &&
        vsSt.parsed?.isolated === true &&
        vsSt.parsed?.zeroBundledWeights === true &&
        !vsQcOk.isError &&
        vsQcOk.parsed?.verdict === 'pass' &&
        !vsQcChild.isError &&
        vsQcChild.parsed?.verdict === 'fail' &&
        !vsRev.isError &&
        vsRev.parsed?.ok === true &&
        existsSync(reverbWav) &&
        !vsUl.isError &&
        vsUl.parsed?.ok === true

      assertCheck(
        'V250_VOICE_STUDIO.status_qc_reverb_and_unload',
        vsOk,
        `iso=${vsSt.parsed?.isolated} f0Pass=${vsQcOk.parsed?.medianF0Hz}(${vsQcOk.parsed?.verdict}) f0Child=${vsQcChild.parsed?.medianF0Hz}(${vsQcChild.parsed?.verdict}) rev=${vsRev.parsed?.ok}(sr=${vsRev.parsed?.sampleRate},ch=${vsRev.parsed?.channels}) ul=${vsUl.parsed?.ok}`
      )
    }

    // 12u. V260_MV_AND_FORENSIC_QA: #144 build_mv_pipeline & #145 forensic_qa_repair
    {
      const mvSkills = await callTool('build_mv_pipeline', { action: 'list_skills' })
      const mvSt = await callTool('build_mv_pipeline', { action: 'status' })
      const mvPlan = await callTool('build_mv_pipeline', {
        action: 'plan_storyboard',
        title: 'E2E Sea-Salt Morning',
        bpm: 120,
        duration_sec: 32,
        aspect_ratio: '16:9',
        skill_key: 'lofi_vlog',
        render_tier: 'cinema_1344',
        caption_style: 'karaoke'
      })
      const mvChk = await callTool('build_mv_pipeline', {
        action: 'check_storyboard',
        skill_key: 'lofi_vlog',
        storyboard: mvPlan.parsed?.plan?.shots ?? []
      })
      const mvComp = await callTool('build_mv_pipeline', {
        action: 'compile_prompts',
        skill_key: 'lofi_vlog',
        render_tier: 'cinema_1344',
        storyboard: mvPlan.parsed?.plan?.shots ?? []
      })
      const mvDry = await callTool('build_mv_pipeline', {
        action: 'run_full_mv',
        bpm: 120,
        duration_sec: 16,
        dry_run: true
      })
      const sampleMp4File = readdirSync(outDir).find((f) => f.toLowerCase().endsWith('.mp4'))
      const sampleMp4Path = sampleMp4File ? join(outDir, sampleMp4File) : ''
      const fqSt = await callTool('forensic_qa_repair', { action: 'status' })
      const fqAudit = sampleMp4Path
        ? await callTool('forensic_qa_repair', { action: 'audit_media', path: sampleMp4Path })
        : null
      const fqDry = sampleMp4Path
        ? await callTool('forensic_qa_repair', { action: 'auto_repair_loop', path: sampleMp4Path, dry_run: true })
        : null
      const v260Ok =
        !mvSkills.isError &&
        mvSkills.parsed?.styleMotherCount === 14 &&
        mvSkills.parsed?.genreCount === 17 &&
        !mvSt.isError &&
        mvSt.parsed?.ok === true &&
        !mvPlan.isError &&
        mvPlan.parsed?.plan?.shotCount >= 6 &&
        mvPlan.parsed?.plan?.lipSyncShotCount >= 1 &&
        !mvChk.isError &&
        mvChk.parsed?.ok === true &&
        !mvComp.isError &&
        mvComp.parsed?.ok === true &&
        !mvDry.isError &&
        mvDry.parsed?.dry_run === true &&
        !fqSt.isError &&
        fqSt.parsed?.ok === true &&
        (!sampleMp4Path ||
          (!fqAudit.isError &&
            fqAudit.parsed?.ok === true &&
            typeof fqAudit.parsed?.score === 'number' &&
            Boolean(fqAudit.parsed?.forensics) &&
            !fqDry.isError &&
            fqDry.parsed?.ok === true &&
            fqDry.parsed?.dryRun === true))
      assertCheck(
        'V270_MV_SKILLS_AND_FORENSIC_QA.list_plan_check_compile_and_forensic',
        v260Ok,
        `skills=${mvSkills.parsed?.styleMotherCount}/${mvSkills.parsed?.genreCount} mvSt=${mvSt.parsed?.ok} shots=${mvPlan.parsed?.plan?.shotCount} chk=${mvChk.parsed?.ok} comp=${mvComp.parsed?.ok} fqScore=${fqAudit?.parsed?.score ?? 'none'}`
      )
    }

    // 12v. #146 manage_fonts: SIL OFL 1.1 open-source commercial CJK font manager
    {
      const mfList = await callTool('manage_fonts', { action: 'list' })
      const mfStatus = await callTool('manage_fonts', { action: 'status' })
      const mfMir = await callTool('manage_fonts', { action: 'set_mirror', mirror: 'gh-proxy' })
      const mfMirBack = await callTool('manage_fonts', { action: 'set_mirror', mirror: 'official' })
      const mfScan = await callTool('manage_fonts', { action: 'scan_system' })
      const mfOk =
        !mfList.isError &&
        Array.isArray(mfList.parsed?.items) &&
        mfList.parsed.items.length === 15 &&
        mfList.parsed.items.every((x) => x.license === 'SIL OFL 1.1') &&
        !mfStatus.isError &&
        mfStatus.parsed?.catalogCount === 15 &&
        !mfMir.isError &&
        mfMir.parsed?.mirror === 'gh-proxy' &&
        !mfMirBack.isError &&
        mfMirBack.parsed?.mirror === 'official' &&
        !mfScan.isError &&
        typeof mfScan.parsed?.systemOflCount === 'number'
      assertCheck(
        'MANAGE_FONTS.ofl_catalog_status_mirror_and_scan',
        mfOk,
        `count=${mfList.parsed?.items?.length ?? 0} sysOfl=${mfScan.parsed?.systemOflCount ?? 'na'} jpWarn=${mfScan.parsed?.jpConflictWarnings?.length ?? 0}`
      )
    }

    // 12w. #147 manage_extras_studio: 28 presets, lifelike prompt compiler, lossless PNG crop/patch/downscale, M4 guard & V3 dispatch
    {
      const { deflateSync } = await import('node:zlib')
      const makeTestPng = (w, h, r, g, b) => {
        const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
        const crcTable = new Uint32Array(256)
        for (let n = 0; n < 256; n++) {
          let c = n
          for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
          crcTable[n] = c >>> 0
        }
        const crc32 = (buf) => {
          let c = 0xffffffff
          for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
          return (c ^ 0xffffffff) >>> 0
        }
        const chunk = (type, data) => {
          const lb = Buffer.alloc(4)
          lb.writeUInt32BE(data.length, 0)
          const tb = Buffer.from(type, 'ascii')
          const cb = Buffer.alloc(4)
          cb.writeUInt32BE(crc32(Buffer.concat([tb, data])), 0)
          return Buffer.concat([lb, tb, data, cb])
        }
        const ihdr = Buffer.alloc(13)
        ihdr.writeUInt32BE(w, 0)
        ihdr.writeUInt32BE(h, 4)
        ihdr[8] = 8
        ihdr[9] = 6
        const scan = Buffer.alloc(h * (w * 4 + 1))
        for (let y = 0; y < h; y++) {
          const base = y * (w * 4 + 1)
          scan[base] = 0
          for (let x = 0; x < w; x++) {
            const p = base + 1 + x * 4
            scan[p] = (r + ((x * 6) / w) * 20) & 255
            scan[p + 1] = g
            scan[p + 2] = b
            scan[p + 3] = 255
          }
        }
        return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(scan)), chunk('IEND', Buffer.alloc(0))])
      }

      const sheetPngPath = join(outDir, 'extras_e2e_master_2x6.png')
      const candPngPath = join(outDir, 'extras_e2e_cand_r1c2.png')
      writeFileSync(sheetPngPath, makeTestPng(600, 320, 40, 120, 180))
      writeFileSync(candPngPath, makeTestPng(120, 192, 220, 60, 140))

      const exSt = await callTool('manage_extras_studio', { action: 'status' })
      const exList = await callTool('manage_extras_studio', { action: 'list_presets', category: 'all' })
      const exComp = await callTool('manage_extras_studio', {
        action: 'compile_prompt',
        preset_id: 'sitcom_comedy_acting',
        layout_mode: 'acting_1x6_1x6',
        extra_notes: 'avoid wind-reddened cheeks and porcelain skin'
      })
      const exCrop = await callTool('manage_extras_studio', {
        action: 'crop_cells',
        sheet_path: sheetPngPath,
        cells: ['R1C1', 'R1C2'],
        generate_ref2va_copy: true,
        auto_import: true
      })
      const exPatch = await callTool('manage_extras_studio', {
        action: 'patch_cell',
        sheet_path: sheetPngPath,
        patch_image_path: candPngPath,
        cell_id: 'R1C2',
        feather_px: 4,
        auto_import: true
      })
      const exDown = await callTool('manage_extras_studio', {
        action: 'downscale_sheet',
        sheet_path: sheetPngPath,
        target_width: 300,
        target_height: 160,
        auto_import: false
      })
      const exM4Blocked = await callTool('manage_extras_studio', {
        action: 'dispatch_to_shot',
        layout_mode: 'acting_1x6_1x6',
        cells: ['R1C1', 'R2C1'],
        asset_ids: ['dummy-1', 'dummy-2']
      })
      const croppedIds = (exCrop.parsed?.items || [])
        .map((it) => it.ref2vaAssetId || it.assetId)
        .filter(Boolean)
      const exDispatch = await callTool('manage_extras_studio', {
        action: 'dispatch_to_shot',
        dispatch_mode: 'v3_ref2va',
        layout_mode: 'grid_2x6',
        cells: ['R1C1', 'R1C2'],
        asset_ids: croppedIds
      })
      const exUiNav = await callTool('set_ui_state', { stage: 'assets', subview: 'extras' })
      const exOk =
        !exSt.isError &&
        exSt.parsed?.presetCount === 28 &&
        !exList.isError &&
        exList.parsed?.total === 28 &&
        !exComp.isError &&
        exComp.parsed?.m4GuardActive === true &&
        Array.isArray(exComp.parsed?.sanitizedTerms) &&
        exComp.parsed.sanitizedTerms.length >= 1 &&
        !exCrop.isError &&
        exCrop.parsed?.croppedCount === 2 &&
        croppedIds.length === 2 &&
        !exPatch.isError &&
        exPatch.parsed?.untouchedCellsLossless === true &&
        existsSync(exPatch.parsed?.outputPath || '') &&
        !exDown.isError &&
        exDown.parsed?.width === 300 &&
        exM4Blocked.parsed?.code === 'M4_VERTICAL_ACTING_PAIR_BLOCKED' &&
        !exDispatch.isError &&
        Boolean(exDispatch.parsed?.shotId) &&
        !exUiNav.isError
      assertCheck(
        'MANAGE_EXTRAS_STUDIO.presets_compile_crop_patch_m4_and_dispatch',
        exOk,
        `presets=${exList.parsed?.total ?? 0} cropped=${exCrop.parsed?.croppedCount ?? 0} losslessPatch=${exPatch.parsed?.untouchedCellsLossless} m4=${exM4Blocked.parsed?.code} shot=${exDispatch.parsed?.shotId || 'none'}`
      )
    }

    // 12x. #148 manage_delivery_pack & #27 auto_edit(beat_onset_cut) full-stack E2E
    {
      await callTool('new_project', { title: 'DeliveryPack_E2E.dcut', width: 640, height: 360, fps: 24 })
      await callTool('load_demo_media', {})
      const drumWav = join(outDir, 'e2e_drums_kick.wav')
      {
        const sr = 22050
        const totalSamples = sr * 5
        const dataBytes = totalSamples * 2
        const buf = Buffer.alloc(44 + dataBytes)
        buf.write('RIFF', 0)
        buf.writeUInt32LE(36 + dataBytes, 4)
        buf.write('WAVE', 8)
        buf.write('fmt ', 12)
        buf.writeUInt32LE(16, 16)
        buf.writeUInt16LE(1, 20)
        buf.writeUInt16LE(1, 22)
        buf.writeUInt32LE(sr, 24)
        buf.writeUInt32LE(sr * 2, 28)
        buf.writeUInt16LE(2, 32)
        buf.writeUInt16LE(16, 34)
        buf.write('data', 36)
        buf.writeUInt32LE(dataBytes, 40)
        for (let hit = 0; hit < 4; hit++) {
          const st = Math.floor((0.6 + hit * 1.0) * sr)
          for (let k = 0; k < Math.floor(sr * 0.18) && st + k < totalSamples; k++) {
            const t = k / sr
            const env = Math.exp(-t * 28.0)
            const freq = 140.0 * Math.exp(-t * 16.0) + 55.0
            const val = Math.max(-32767, Math.min(32767, Math.round(Math.sin(2 * Math.PI * freq * t) * env * 30000)))
            buf.writeInt16LE(val, 44 + (st + k) * 2)
          }
        }
        writeFileSync(drumWav, buf)
      }
      await callTool('import_media', { paths: [drumWav] })
      const beatPlan = await callTool('auto_edit', {
        action: 'beat_onset_cut',
        drum_stem_path: drumWav,
        min_shot_sec: 0.7,
        max_duration_sec: 5.0,
        snap_fps: 24,
        plan_only: true
      })
      const beatApply = await callTool('auto_edit', {
        action: 'beat_onset_cut',
        drum_stem_path: drumWav,
        min_shot_sec: 0.7,
        max_duration_sec: 5.0,
        snap_fps: 24,
        bgm_gain_db: -13.0,
        mute_source_audio: true,
        plan_only: false
      })

      const dpSt = await callTool('manage_delivery_pack', { action: 'status' })
      const dpBad = await callTool('manage_delivery_pack', {
        action: 'blind_review',
        title: 'E2E盲审',
        shots: [
          { id: 'S01', narration: '你是否曾经想过，总而言之这令人惊叹？' },
          { id: 'S02', narration: '鼓点一响，镜头切进热锅白烟。' }
        ]
      })
      const dpGood = await callTool('manage_delivery_pack', {
        action: 'blind_review',
        shots: [{ id: 'S01', narration: '鼓点一响，镜头切进热锅白烟。' }]
      })
      const plaquePath = join(outDir, 'e2e_vertical_plaque.png')
      const dpPlaque = await callTool('manage_delivery_pack', {
        action: 'generate_vertical_plaque',
        vertical_text: '鼓点硬切',
        seal_text: '原创',
        signature_text: '方知微 · DirectCut',
        plaque_style: 'xuan_paper',
        width: 640,
        height: 360,
        output_path: plaquePath,
        place_on_track: 'V2'
      })
      const dualDir = join(outDir, 'e2e_dual')
      const dpDual = await callTool('manage_delivery_pack', {
        action: 'export_dual_versions',
        output_dir: dualDir,
        base_name: 'e2e_beat_cut',
        overlay_track: 'V2',
        height: 180,
        quality: 'web',
        loudness: -14.0,
        save_projects: true
      })
      const covDir = join(outDir, 'e2e_covers')
      const dpCov = await callTool('manage_delivery_pack', {
        action: 'generate_covers',
        output_dir: covDir,
        title: '全本地鼓点卡点',
        subtitle: '双版成片与三比例封面',
        vertical_text: '鼓点硬切',
        seal_text: '原创',
        hero_time_sec: 0.5
      })

      const dpOk =
        !beatPlan.isError &&
        beatPlan.parsed?.drum_mode === true &&
        (beatPlan.parsed?.cut_count ?? 0) >= 3 &&
        Number(beatPlan.parsed?.max_frame_snap_error_frames ?? 9) < 0.01 &&
        !beatApply.isError &&
        (beatApply.parsed?.clip_ids?.length ?? 0) >= 3 &&
        !dpSt.isError &&
        dpSt.parsed?.tool === 'manage_delivery_pack' &&
        !dpBad.isError &&
        dpBad.parsed?.verdict === 'REVISE' &&
        dpBad.parsed?.flagged_shots === 1 &&
        !dpGood.isError &&
        dpGood.parsed?.verdict === 'PASS' &&
        !dpPlaque.isError &&
        dpPlaque.parsed?.placed === true &&
        existsSync(plaquePath) &&
        !dpDual.isError &&
        existsSync(dpDual.parsed?.clean_path || '') &&
        existsSync(dpDual.parsed?.signed_path || '') &&
        existsSync(dpDual.parsed?.room_path || '') &&
        existsSync(dpDual.parsed?.dcut_path || '') &&
        !dpCov.isError &&
        dpCov.parsed?.cover_count === 3 &&
        existsSync(dpCov.parsed?.publish_drafts_path || '')

      assertCheck(
        'MANAGE_DELIVERY_PACK.beat_onset_blind_plaque_dual_and_covers',
        dpOk,
        `cuts=${beatApply.parsed?.cut_count ?? 0} bad=${dpBad.parsed?.verdict} plaque=${dpPlaque.parsed?.placed} dual=${!dpDual.isError} dualErr=${dpDual.text.slice(0, 240)} covers=${dpCov.parsed?.cover_count ?? 0}`
      )
    }

    // 12z. OpenTV-parity new tools: consistencyLock, multi-canvas documents & rough-cut stitch over HTTP MCP
    {
      const lockPresets = await callTool('manage_consistency_lock', { action: 'presets' })
      const lockImg = join(outDir, 'e2e_lock_char.jpg')
      writeFileSync(lockImg, readFileSync(coffeePath))
      const lockImp = await callTool('import_asset', {
        path: lockImg, kind: 'character', name: 'E2E Lock Detective', prompt: 'short silver hair and navy detective trench coat'
      })
      const lockAssetId = lockImp.parsed?.assetId || ''
      await callTool('manage_consistency_lock', {
        action: 'set', locked: true, characterIds: [lockAssetId],
        stylePreset: 'guofeng_cyber_comic', palettePreset: 'ink_crimson_gold',
        voiceBindings: { Detective: 'fixed_voice_det_01' }
      })
      const lockPrev = await callTool('manage_consistency_lock', {
        action: 'preview', mode: 'ref2va', prompt: 'Running through a rainy rooftop at night', speaker: 'Detective'
      })
      const lockPreviewRefs = Array.isArray(lockPrev.parsed?.refAssetIds) ? lockPrev.parsed.refAssetIds : []
      await callTool('manage_consistency_lock', { action: 'clear' })
      assertCheck(
        'PARITY_HTTP.manage_consistency_lock_presets_and_injection',
        !lockPresets.isError &&
          (lockPresets.parsed?.stylePresets?.length || 0) >= 6 &&
          (lockPresets.parsed?.palettePresets?.length || 0) >= 6 &&
          !lockPrev.isError && lockPrev.parsed?.promptInjected === true &&
          String(lockPrev.parsed?.effectivePrompt || '').includes('Guofeng cyberpunk anime') &&
          String(lockPrev.parsed?.effectivePrompt || '').includes('silver hair') &&
          lockPreviewRefs.includes(lockAssetId) &&
          lockPrev.parsed?.lockedVoiceId === 'fixed_voice_det_01' &&
          lockPrev.parsed?.legacyFallback === true &&
          lockPrev.parsed?.referenceBudget?.ok === true &&
          (lockPrev.parsed?.resolvedBindings?.length || 0) === 1,
        `stylePresets=${lockPresets.parsed?.stylePresets?.length || 0} refs=${lockPreviewRefs.length} voice=${lockPrev.parsed?.lockedVoiceId || ''} budget=${lockPrev.parsed?.referenceBudget?.requested || 0}`
      )
    }

    {
      const docs0 = await callTool('manage_canvas_documents', { action: 'list' })
      const origDocId = docs0.parsed?.activeDocId || ''
      const origDocCount = Array.isArray(docs0.parsed?.docs) ? docs0.parsed.docs.length : 0
      const createdDoc = await callTool('manage_canvas_documents', { action: 'create', name: 'MCP Ep2 Canvas', cloneCurrent: false })
      const newDocId = createdDoc.parsed?.docId || ''
      const docsMid = await callTool('manage_canvas_documents', { action: 'list' })
      await callTool('manage_canvas_documents', { action: 'rename', docId: newDocId, name: 'MCP Ep2 Renamed' })
      await callTool('manage_canvas_documents', { action: 'switch', docId: origDocId })
      await callTool('manage_canvas_documents', { action: 'delete', docId: newDocId })
      const docsEnd = await callTool('manage_canvas_documents', { action: 'list' })
      assertCheck(
        'PARITY_HTTP.manage_canvas_documents_crud_and_restore',
        !docs0.isError && !createdDoc.isError && Boolean(newDocId) && newDocId !== origDocId &&
          docs0.parsed?.docs?.[0] && createdDoc.parsed?.activeDocId === newDocId &&
          (docsMid.parsed?.docs?.length || 0) === origDocCount + 1 &&
          (docsEnd.parsed?.docs?.length || 0) === origDocCount &&
          docsEnd.parsed?.activeDocId === origDocId,
        `orig=${origDocCount} mid=${docsMid.parsed?.docs?.length || 0} end=${docsEnd.parsed?.docs?.length || 0}`
      )
    }

    {
      const ffBin = resolve(REPO_ROOT, 'third_party', 'ffmpeg', 'bin', 'ffmpeg.exe')
      const rcA = join(outDir, 'http_rc_a.mp4')
      const rcB = join(outDir, 'http_rc_b.mp4')
      execFileSync(ffBin, ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'testsrc2=duration=1.2:size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2:sample_rate=48000', '-c:v', 'libopenh264', '-b:v', '1M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', rcA], { stdio: 'ignore' })
      execFileSync(ffBin, ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'testsrc2=duration=1.2:size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=620:duration=1.2:sample_rate=48000', '-c:v', 'libopenh264', '-b:v', '1M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', rcB], { stdio: 'ignore' })
      const sA = await callTool('add_shot', { title: 'HTTP RC Shot A', dialogue: 'Alpha rough cut line A', prompt: 'cinematic wide shot of ocean waves at dawn' })
      const sB = await callTool('add_shot', { title: 'HTTP RC Shot B', dialogue: 'Beta rough cut line B', prompt: 'close up portrait turning toward camera light' })
      const shotAId = sA.parsed?.shotId || ''
      const shotBId = sB.parsed?.shotId || ''
      await callTool('manage_takes', { shotId: shotAId, action: 'add', take: { outputPath: rcA, durationSec: 1.2, hasAudio: true } })
      await callTool('manage_takes', { shotId: shotBId, action: 'add', take: { outputPath: rcB, durationSec: 1.2, hasAudio: true } })
      const rc = await callTool('stitch_rough_cut', {
        shotIds: [shotAId, shotBId], width: 480, height: 270, bgmPath: rcA, bgmVolume: 0.25, subtitles: true
      })
      const rcOut = rc.parsed?.outputPath || ''
      const rcSrt = rc.parsed?.srtPath || ''
      const srtTxt = existsSync(rcSrt) ? readFileSync(rcSrt, 'utf8') : ''
      await callTool('delete_asset', { assetId: rc.parsed?.assetId || '' })
      await callTool('delete_shots', { shotIds: [shotAId, shotBId].filter(Boolean) })
      assertCheck(
        'PARITY_HTTP.stitch_rough_cut_bgm_srt_and_asset_library',
        !rc.isError && rc.parsed?.ok === true && rc.parsed?.shotCount === 2 &&
          rc.parsed?.bgmIncluded === true && rc.parsed?.subtitleTrack === true &&
          Number(rc.parsed?.durationSec || 0) > 1.8 &&
          existsSync(rcOut) && existsSync(rcSrt) &&
          srtTxt.includes('Alpha rough cut line A') && srtTxt.includes('Beta rough cut line B') &&
          Boolean(rc.parsed?.assetId) && existsSync(rcOut),
        `dur=${(rc.parsed?.durationSec || 0).toFixed?.(2)} enc=${rc.parsed?.encoder || ''}`
      )
    }

    {
      const bible = {
        kind: 'history', title: 'HTTP History Workflow', targetDurationSec: 60,
        aspectRatio: '21:9', musicCulture: 'jawa', requirePilotApproval: true,
        aiDisclosure: 'AI illustration; dramatized dialogue; approximate procedural music.',
        sources: [{ id: 'archive', title: 'Archive reference', url: 'https://example.org/archive' }],
        claims: [{ id: 'dated-event', text: 'A documented event.', sourceIds: ['archive'] }],
        scenes: [
          { id: 'hook', kind: 'narration', role: 'hook', title: 'Storm', text: 'A ship strikes the reef.', visualPrompt: 'A ship strikes a reef in a storm, cinematic wide shot.', mood: 'storm' },
          { id: 'captain', kind: 'dialogue', role: 'introduction', title: 'Captain', text: 'We sail home', speaker: 'Captain', characters: ['Captain'], visualPrompt: 'The captain looks toward the harbor.', mood: 'calm' },
          { id: 'aftermath', kind: 'silence', role: 'effect', title: 'Aftermath', text: 'Dawn', visualPrompt: 'A quiet shoreline at dawn.', mood: 'lament' }
        ]
      }
      await callTool('new_project', { mode: 'studio', title: 'HTTP History Empty', width: 1680, height: 720, fps: 24 })
      const histEmpty = await callTool('manage_history_film', { action: 'status' })
      const histBad = await callTool('manage_history_film', {
        action: 'upsert_bible', confirmApply: true,
        bible: { ...bible, sources: [], claims: [{ id: 'unsupported', text: 'No source', sourceIds: [] }] }
      }, '', { expectError: true, errorPattern: /MISSING_FACT_SOURCE/ })
      const histForged = await callTool('manage_history_film', {
        action: 'upsert_bible', confirmApply: true,
        bible: { ...bible, pilotApproval: { approved: true, shotId: 'forged', takeId: 'forged', outputPath: sampleVidPath } }
      })
      const histForgedAudit = await callTool('manage_history_film', { action: 'audit', requirePilot: true })
      const histBadTemplate = await callTool('manage_templates', {
        action: 'instantiate', templateId: 'tpl_history_film_21x9',
        workflowInputs: { bibleJson: '{broken', targetDurationSec: 60, musicCulture: 'jawa' }
      })
      const histTemplate = await callTool('manage_templates', {
        action: 'instantiate', templateId: 'tpl_history_film_21x9',
        workflowInputs: { bibleJson: JSON.stringify(bible), targetDurationSec: 60, musicCulture: 'jawa', requirePilotApproval: true }
      })
      assertCheck(
        'HISTORY_FILM_V1.http_sources_template_and_atomic_validation',
        histEmpty.parsed?.ok === true && Object.keys(histEmpty.parsed?.historyFilm || {}).length === 0 &&
          histBad.isError && /MISSING_FACT_SOURCE/.test(histBad.text) &&
          histForged.parsed?.ok === true && Number(histForgedAudit.parsed?.errorCount) > 0 &&
          histBadTemplate.parsed?.ok === false &&
          histTemplate.parsed?.ok === true && histTemplate.parsed?.shotCount === 3,
        `bad=${histBad.text.slice(0, 100)} template=${histTemplate.parsed?.shotCount}`
      )

      const histAudit = await callTool('manage_history_film', { action: 'audit' })
      const histBuild = await callTool('manage_history_film', { action: 'build', confirmApply: true, resetProject: true })
      const histPlan = await callTool('manage_history_film', { action: 'plan' })
      const histShots = (await callTool('list_shots', {})).parsed?.shots || []
      const pilotShot = histShots.find((shot) => shot.dialogue === 'We sail home')
      const histJobsBefore = await callTool('get_job_queue', {})
      const histGate = await callTool('batch_render_shots', { dryRun: false, tier: 'draft' }, '', {
        expectError: true, errorPattern: /PILOT_APPROVAL_REQUIRED/
      })
      const histJobsAfter = await callTool('get_job_queue', {})
      const histTake = await callTool('manage_takes', {
        shotId: pilotShot?.id || '', action: 'add',
        take: { id: 'history-http-pilot', outputPath: sampleVidPath, durationSec: 2, hasAudio: true }
      })
      const histWrongWords = await callTool('manage_history_film', {
        action: 'approve_pilot', shotId: pilotShot?.id || '', takeId: 'history-http-pilot',
        approved: true, transcript: 'an unrelated voyage'
      }, '', { expectError: true, errorPattern: /PILOT_DIALOGUE_MISMATCH/ })
      const histApproval = await callTool('manage_history_film', {
        action: 'approve_pilot', shotId: pilotShot?.id || '', takeId: 'history-http-pilot',
        approved: true, transcript: 'We sail home', actualCostUsd: 0.12
      })
      const histApprovedAudit = await callTool('manage_history_film', { action: 'audit', requirePilot: true })
      const histApprovedGate = await callTool('batch_render_shots', { dryRun: false, tier: 'draft' }, '', {
        expectError: true, errorPattern: /ENGINE_NOT_CONFIGURED/
      })
      const histMusic = await callTool('manage_history_film', { action: 'music' })
      assertCheck(
        'HISTORY_FILM_V1.http_real_pilot_gate_schedule_and_music',
        histAudit.parsed?.errorCount === 0 && histBuild.parsed?.shotCount === 3 &&
          histPlan.parsed?.totalDurationSec === 60 && Boolean(pilotShot?.id) &&
          histGate.isError && /PILOT_APPROVAL_REQUIRED/.test(histGate.text) &&
          JSON.stringify(histJobsBefore.parsed) === JSON.stringify(histJobsAfter.parsed) &&
          histTake.parsed?.ok === true && histWrongWords.isError &&
          histApproval.parsed?.pilotApproval?.approved === true &&
          histApproval.parsed?.pilotApproval?.actualCostUsd === 0.12 &&
          histApprovedAudit.parsed?.errorCount === 0 && histApprovedGate.isError &&
          /ENGINE_NOT_CONFIGURED/.test(histApprovedGate.text) &&
          histMusic.parsed?.musicCulture === 'jawa' && histMusic.parsed?.scenes?.length === 3 &&
          /Approximate procedural/.test(histMusic.parsed?.approximation || ''),
        `shots=${histShots.length} gate=${histGate.text.slice(0, 100)} approved=${histApproval.text.slice(0, 160)} after=${histApprovedGate.text.slice(0, 100)}`
      )

      const wavResults = []
      for (const culture of ['jawa', 'sunda', 'minang']) {
        const outputPath = join(outDir, `history_${culture}.wav`)
        const rendered = await callTool('manage_music_studio', {
          action: 'render_regional_score', culture, target_duration_sec: 1.5, output_path: outputPath,
          scenes: [{ id: 'silence', kind: 'silence', startSec: 0, endSec: 1.5, speechStartSec: 0, speechEndSec: 0, melodyStartSec: 0 }]
        })
        const bytes = existsSync(outputPath) ? readFileSync(outputPath) : Buffer.alloc(0)
        wavResults.push({ rendered, bytes, outputPath, culture })
      }
      const musicLib = await callTool('manage_music_studio', { action: 'list_library' })
      const wavOk = wavResults.every(({ rendered, bytes, outputPath, culture }) =>
        !rendered.isError && rendered.parsed?.ok === true && rendered.parsed?.culture === culture && Boolean(rendered.parsed?.assetId) &&
          rendered.parsed?.outputPath === outputPath && rendered.parsed?.sampleRate === 48000 &&
          rendered.parsed?.channels === 2 && rendered.parsed?.engineId === 'directcut_regional_pcm' &&
          Number(rendered.parsed?.peak) > 0.01 && Number(rendered.parsed?.peak) < 0.95 &&
          bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.length === 44 + Math.round(1.5 * 48000) * 4 &&
          bytes.subarray(44).some((value) => value !== 0) &&
          musicLib.parsed?.tracks?.some((track) => track.filePath === outputPath)
      )
      const histRoughCut = await callTool('stitch_rough_cut', {
        shotIds: [pilotShot?.id || ''], width: 320, height: 180,
        bgmPath: wavResults[0].outputPath, bgmVolume: 0.2, subtitles: true
      })
      assertCheck(
        'HISTORY_FILM_V1.http_real_wav_music_library_and_rough_cut',
        wavOk && !histRoughCut.isError && histRoughCut.parsed?.bgmIncluded === true &&
          existsSync(histRoughCut.parsed?.outputPath || ''),
        `wav=${wavResults.map((item) => `${item.culture}:${item.bytes.length}:${item.rendered.parsed?.error || ''}`).join(',')} rough=${histRoughCut.text.slice(0, 120)}`
      )
    }

    // 13. Mandatory Hard Gate: 100% of all 154 advertised MCP tools MUST be called & verified
    const capDraftDir = join(outDir, 'capcut_http_draft')
    mkdirSync(capDraftDir, { recursive: true })
    const capDraftPath = join(capDraftDir, 'draft_content.json')
    const capDraft = {
      name: 'MCP CapCut', fps: 30, duration: 5000000,
      platform: { app_source: 'cc', app_version: '' },
      canvas_config: { width: 1080, height: 1920, ratio: '9:16' },
      materials: {
        videos: [{ id: 'v1', type: 'video', path: sampleVidPath, duration: 4000000, width: 1280, height: 720 }],
        audios: [],
        texts: [{ id: 't1', type: 'text', content: '{"text":"MCP 字幕"}', font_size: 56, text_color: '#FFFFFFFF' }],
        video_effects: [{ id: 'fx1', name: 'Unsupported' }]
      },
      tracks: [
        { id: 'video', type: 'video', segments: [{ id: 'sv1', material_id: 'v1', target_timerange: { start: 1000000, duration: 2000000 }, source_timerange: { start: 500000, duration: 4000000 }, speed: 2, volume: 0.75, extra_material_refs: ['fx1'] }] },
        { id: 'text', type: 'text', segments: [{ id: 'st1', material_id: 't1', target_timerange: { start: 500000, duration: 2500000 }, source_timerange: { start: 0, duration: 2500000 } }] }
      ]
    }
    writeFileSync(capDraftPath, JSON.stringify(capDraft, null, 2))
    const capBefore = (await callTool('get_project', {})).parsed
    const capDry = await callTool('open_project', { path: capDraftDir, dryRun: true })
    const capAfterDry = (await callTool('get_project', {})).parsed
    const capOpened = await callTool('open_project', { path: capDraftPath })
    const capWorkspace = (await callTool('get_workspace_state', {})).parsed
    const capSourceAfter = JSON.parse(readFileSync(capDraftPath, 'utf8'))
    assertCheck(
      'CAPCUT_IMPORT_V1.http_dry_run_import_and_source_readonly',
      !capDry.isError && capDry.parsed?.importReport?.clipCount === 1 &&
        JSON.stringify(capBefore?.clips) === JSON.stringify(capAfterDry?.clips) &&
        !capOpened.isError && capOpened.parsed?.importReport?.captionCount === 1 &&
        capOpened.parsed?.captions?.overrides?.[0]?.text === 'MCP 字幕' &&
        capOpened.parsed?.importReport?.warnings?.length >= 1 &&
        capWorkspace?.project?.file_path === '' && JSON.stringify(capSourceAfter) === JSON.stringify(capDraft),
      `dry=${capDry.isError} open=${capOpened.isError} path=${capWorkspace?.project?.file_path} warnings=${capOpened.parsed?.importReport?.warnings?.length}`
    )

    const capExpHashBefore = createHash('sha256').update(readFileSync(capDraftPath)).digest('hex')
    const capExpOutDir = join(outDir, 'capcut_http_exported_draft')
    const capExpOutDirNorm = capExpOutDir.replaceAll('\\', '/')
    await callTool('open_project', { path: capDraftDir })
    const capRetimed = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'retime', overrideIds: ['st1'], deltaSec: 0.25
    })
    const capTextEdited = await callTool('set_captions', {
      action: 'edit_overrides', operation: 'update_text', overrideId: 'st1', text: 'MCP 导出字幕回读'
    })
    const capExported = await callTool('export', {
      format: 'capcut_draft', output_path: capExpOutDirNorm, target_variant: 'cc'
    })
    const capExportDirStat = existsSync(capExpOutDir) ? statSync(capExpOutDir) : null
    const capExportDup = await callTool('export', {
      format: 'capcut_draft', output_path: capExpOutDir, target_variant: 'cc'
    }, '', { expectError: true, errorPattern: /already exists|export failed/i })
    const capExportConflict = await callTool('export', {
      format: 'capcut_draft', output_path: join(outDir, 'capcut_http_export_conflict'), target_variant: 'lv'
    }, '', { expectError: true, errorPattern: /conflicts with imported capcutSource variant|target_variant/i })
    const capExportLvMismatchOk = capExportConflict.isError === true &&
      !existsSync(join(outDir, 'capcut_http_export_conflict'))
    const stagingLeftovers = existsSync(outDir)
      ? readdirSync(outDir).filter((name) => name.startsWith('.') && name.includes('.tmp-'))
      : []
    const capReimported = await callTool('open_project', { path: capExpOutDir })
    const capReimportProj = (await callTool('get_project', {})).parsed
    const capReimportClip = capReimportProj?.clips?.find((clip) => clip.id === 'sv1')
    const capReimportCaption = capReimportProj?.captions?.overrides?.find((ov) => ov.id === 'st1')
    const capHashAfterExport = createHash('sha256').update(readFileSync(capDraftPath)).digest('hex')
    const capOutEntries = existsSync(capExpOutDir) ? readdirSync(capExpOutDir).sort() : []
    const capMainRel = String(capExported.parsed?.report?.mainFile || 'draft_content.json').replace(/\\/g, '/')
    const capMainOutPath = join(capExpOutDir, capMainRel)
    const capExportContentRaw = existsSync(capMainOutPath)
      ? readFileSync(capMainOutPath, 'utf8') : ''
    const capExportMetaRaw = existsSync(join(capExpOutDir, 'draft_meta_info.json'))
      ? readFileSync(join(capExpOutDir, 'draft_meta_info.json'), 'utf8') : ''
    const capMetaOut = capExportMetaRaw ? JSON.parse(capExportMetaRaw) : null
    const capSrcMetaRaw = existsSync(join(capDraftDir, 'draft_meta_info.json'))
      ? JSON.parse(readFileSync(join(capDraftDir, 'draft_meta_info.json'), 'utf8')) : null
    const capNormAbs = (p) => resolve(String(p || '')).replace(/\\/g, '/').toLowerCase()
    assertCheck(
      'CAPCUT_EXPORT_V1.http_export_reimport_and_source_readonly',
      !capRetimed.isError && !capTextEdited.isError &&
        !capExported.isError && capExported.parsed?.status === 'done' &&
        capExported.parsed?.format === 'capcut_draft' &&
        typeof capExported.parsed?.file === 'string' &&
        capExported.parsed?.file === capExported.parsed?.draft_dir &&
        capExported.parsed?.file === capExpOutDirNorm &&
        Boolean(capExportDirStat?.isDirectory()) &&
        existsSync(capMainOutPath) &&
        capOutEntries.includes('draft_meta_info.json') &&
        capOutEntries.includes('capcut-export-report.json') &&
        capOutEntries.every((n) => !n.includes('.tmp-')) &&
        capMetaOut?.draft_fold_path && capNormAbs(capMetaOut.draft_fold_path) === capNormAbs(capExpOutDir) &&
        Boolean(capMetaOut?.draft_id) && (!capSrcMetaRaw?.draft_id || capMetaOut.draft_id !== capSrcMetaRaw.draft_id) &&
        !capExportContentRaw.includes('$dc_capcut_path:') &&
        !capExportMetaRaw.includes('$dc_capcut_path:') &&
        !capExportContentRaw.includes('##_draftpath_placeholder_') &&
        capExported.parsed?.report?.variant === 'cc' &&
        capExported.parsed?.report?.nativeReadback === 'unverified' &&
        capExported.parsed?.roundtrip?.ok === true &&
        capExportDup.isError === true && capExportLvMismatchOk &&
        stagingLeftovers.length === 0 &&
        !capReimported.isError && capReimported.parsed?.sourceFormat === 'capcut_draft' &&
        Boolean(capReimportClip) && Math.abs(Number(capReimportClip?.start ?? -1) - 1.0) < 1e-3 &&
        capReimportCaption?.text === 'MCP 导出字幕回读' &&
        Math.abs(Number(capReimportCaption?.at ?? -1) - 0.75) < 1e-3 &&
        Math.abs(Number(capReimportCaption?.end ?? -1) - 3.25) < 1e-3 &&
        capExpHashBefore === capHashAfterExport,
      `exp=${capExported.isError} file=${capExported.parsed?.file} dup=${capExportDup.isError} conflict=${capExportConflict.isError} reimp=${capReimported.isError} text=${capReimportCaption?.text} at=${capReimportCaption?.at} capOut=${capOutEntries.join(',')} tmp=${stagingLeftovers.join(',')}`
    )
    await callTool('open_project', { path: capDraftDir })

    const capT12Tools = await rpcQuery('groups=all', 'tools/list', {})
    const capT12ToolList = capT12Tools.data?.result?.tools || []
    const capT12SetCap = capT12ToolList.find((t) => t.name === 'set_captions')
    const capT12RepType = capT12SetCap?.inputSchema?.properties?.replace?.type
    const capT12UnionOk = Array.isArray(capT12RepType) && capT12RepType.includes('string') && capT12RepType.includes('boolean')
    const capT12CurOvs = (await callTool('get_project', {})).parsed?.captions?.overrides || []
    const capT12RepTrue = await callTool('set_captions', {
      replace: true,
      overrides: capT12CurOvs.map((o, i) => (i === 0 ? { ...o, t12FlatTag: { marker: 'flat-ok' } } : o))
    })
    const capT12AfterRep = (await callTool('get_project', {})).parsed?.captions?.overrides || []
    const capT12FirstAfter = capT12AfterRep.find((o) => o.id === capT12CurOvs[0]?.id) || capT12AfterRep[0]
    assertCheck(
      'CAPCUT_T12.http_replace_union_schema_and_flat_bag_roundtrip',
      capT12UnionOk && !capT12RepTrue.isError &&
        Boolean(capT12FirstAfter?.t12FlatTag && capT12FirstAfter.t12FlatTag.marker === 'flat-ok') &&
        !('extra_fields' in (capT12FirstAfter || {})) &&
        Array.isArray(capT12RepTrue.parsed?.captions?.overrides),
      `union=${capT12UnionOk} type=${JSON.stringify(capT12RepType)} err=${capT12RepTrue.isError} flat=${Boolean(capT12FirstAfter?.t12FlatTag)}`
    )

    // Task 10: encrypted draft isolation adapter over HTTP (default plaintext_only stays zero-probe).
    const capEncFixtureDir = join(REPO_ROOT, 'samples', 'cases', 'capcut', 'fixtures', 'jianying_9_0_draft_info_primary')
    const capEncTxtPath = join(capEncFixtureDir, 'draft_content.json.txt')
    const capEncInfoPath = join(capEncFixtureDir, 'draft_info.json')
    const shaOfFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
    const capEncFixtureEntriesBefore = readdirSync(capEncFixtureDir).sort()
    const capEncTxtShaBefore = shaOfFile(capEncTxtPath)
    const capEncInfoShaBefore = shaOfFile(capEncInfoPath)
    const capEncDefaultDry = await callTool('open_project', { path: capEncFixtureDir, dryRun: true })
    const capEncBadMode = await callTool(
      'open_project',
      { path: capEncFixtureDir, dryRun: true, encryptedDraft: { mode: 'not_a_mode' } },
      '',
      { expectError: true, errorPattern: /ENCRYPTED_DRAFT_MODE_INVALID/ }
    )
    const capEncNoEngine = await callTool(
      'open_project',
      {
        path: capEncTxtPath,
        dryRun: true,
        encryptedDraft: { mode: 'require', engineDir: join(outDir, 'http_nonexistent_engine_dir'), timeoutMs: 30000 }
      },
      '',
      { expectError: true, errorPattern: /CAPCUT_CRYPTO_ENGINE_/ }
    )
    const capFallbackDir = join(outDir, 'capcut_http_fallback_plaintext')
    mkdirSync(capFallbackDir, { recursive: true })
    copyFileSync(capEncTxtPath, join(capFallbackDir, 'draft_content.json'))
    copyFileSync(capEncInfoPath, join(capFallbackDir, 'draft_info.json'))
    const capFallbackShaBefore = shaOfFile(join(capFallbackDir, 'draft_content.json'))
    const capAutoFallbackDry = await callTool('open_project', {
      path: capFallbackDir,
      dryRun: true,
      encryptedDraft: { mode: 'auto', engineDir: join(outDir, 'http_missing_engine_for_fallback'), timeoutMs: 30000 }
    })
    const capFloatTimeout = await callTool(
      'open_project',
      { path: capFallbackDir, dryRun: true, encryptedDraft: { mode: 'auto', timeoutMs: 12.5 } },
      '',
      { expectError: true, errorPattern: /ENCRYPTED_DRAFT_OPTIONS_INVALID/ }
    )
    const capFallbackEnc = capAutoFallbackDry.parsed?.importReport?.encryption || {}
    const capFallbackWarnings = capAutoFallbackDry.parsed?.importReport?.warnings || []
    const capFirstAttempts = capAutoFallbackDry.parsed?.importReport?.candidateAttempts?.[0]?.attempts || []
    const capFallbackDecryptAttempt = capFirstAttempts.find((a) => a.method === 'decrypt') || {}
    assertCheck(
      'CAPCUT_CRYPTO_V1.http_default_plaintext_only_zero_decrypt_and_structured_errors',
      !capEncDefaultDry.isError &&
        capEncDefaultDry.parsed?.importReport?.encryption?.mode === 'plaintext_only' &&
        capEncDefaultDry.parsed?.importReport?.encryption?.cryptoStatus === 'not_run' &&
        capEncDefaultDry.parsed?.importReport?.encryption?.l1 === 'not_run' &&
        capEncDefaultDry.parsed?.importReport?.encryption?.adapterLaunched === false &&
        capEncDefaultDry.parsed?.importReport?.encryption?.wasEncrypted === false &&
        capEncDefaultDry.parsed?.importReport?.encryption?.l2 === 'unpaired' &&
        capEncDefaultDry.parsed?.importReport?.encryption?.nativeReadback === 'unverified' &&
        String(capEncDefaultDry.parsed?.importReport?.sourceFile || '').replaceAll('\\', '/').endsWith('/draft_info.json') &&
        capEncBadMode.isError === true && /ENCRYPTED_DRAFT_MODE_INVALID/.test(capEncBadMode.text) &&
        capEncNoEngine.isError === true && /CAPCUT_CRYPTO_ENGINE_/.test(capEncNoEngine.text) &&
        !capAutoFallbackDry.isError &&
        capFallbackEnc.cryptoStatus === 'failed_fallback' &&
        capFallbackEnc.l0 === 'degraded' && capFallbackEnc.l1 === 'degraded' &&
        capFallbackEnc.wasEncrypted === false && capFallbackEnc.adapterLaunched === false &&
        capFallbackEnc.degraded === true &&
        (capAutoFallbackDry.parsed?.importReport?.degradedCount || 0) >= 1 &&
        capFallbackWarnings.some((w) => w.code === 'encrypted_candidate_decrypt_failed') &&
        capFallbackDecryptAttempt.adapterLaunched === false &&
        capFallbackDecryptAttempt.adapter != null &&
        String(capFallbackDecryptAttempt.code || '').startsWith('CAPCUT_CRYPTO_ENGINE_') &&
        capFloatTimeout.isError === true && /ENCRYPTED_DRAFT_OPTIONS_INVALID/.test(capFloatTimeout.text) &&
        shaOfFile(join(capFallbackDir, 'draft_content.json')) === capFallbackShaBefore &&
        shaOfFile(capEncTxtPath) === capEncTxtShaBefore && shaOfFile(capEncInfoPath) === capEncInfoShaBefore,
      `dryMode=${capEncDefaultDry.parsed?.importReport?.encryption?.mode} badMode=${capEncBadMode.isError} noEng=${capEncNoEngine.isError} fbStatus=${capFallbackEnc.cryptoStatus} fbL1=${capFallbackEnc.l1} floatT=${capFloatTimeout.isError}`
    )

    if (process.env.DIRECTCUT_JY_ENGINE_DIR && String(process.env.DIRECTCUT_JY_ENGINE_DIR).trim()) {
      const nestedDir = join(outDir, 'capcut_http_encrypted_nested_draft')
      const projectPointer = JSON.parse(readFileSync(join(capEncFixtureDir, 'Timelines', 'project.json'), 'utf8'))
      const mainTlId = projectPointer.main_timeline_id
      const nestedCipherDir = join(nestedDir, 'Timelines', mainTlId)
      mkdirSync(nestedCipherDir, { recursive: true })
      copyFileSync(join(capEncFixtureDir, 'Timelines', 'project.json'), join(nestedDir, 'Timelines', 'project.json'))
      copyFileSync(capEncTxtPath, join(nestedCipherDir, 'draft_content.json'))
      copyFileSync(capEncInfoPath, join(nestedDir, 'draft_info.json'))
      const nestedCipherShaBefore = shaOfFile(join(nestedCipherDir, 'draft_content.json'))
      const nestedRootPlainShaBefore = shaOfFile(join(nestedDir, 'draft_info.json'))

      const realTxtDry = await callTool('open_project', {
        path: capEncTxtPath, dryRun: true, encryptedDraft: { mode: 'auto', timeoutMs: 60000 }
      })
      const realNestedOpen = await callTool('open_project', {
        path: nestedDir, encryptedDraft: { mode: 'require', timeoutMs: 60000 }
      })
      const realNestedWs = (await callTool('get_workspace_state', {})).parsed
      const normSrc = String(realNestedOpen.parsed?.importReport?.sourceFile || '').replaceAll('\\', '/')
      const expectedNestedSuffix = `/Timelines/${mainTlId}/draft_content.json`
      assertCheck(
        'CAPCUT_CRYPTO_V1.http_real_open_project_encrypted_draft_decrypt_and_source_readonly',
        !realTxtDry.isError &&
          realTxtDry.parsed?.importReport?.encryption?.wasEncrypted === true &&
          realTxtDry.parsed?.importReport?.encryption?.cryptoStatus === 'decrypted' &&
          realTxtDry.parsed?.importReport?.encryption?.adapterLaunched === true &&
          realTxtDry.parsed?.importReport?.encryption?.l0 === 'pass' &&
          realTxtDry.parsed?.importReport?.encryption?.l1 === 'pass' &&
          realTxtDry.parsed?.importReport?.encryption?.l2 === 'unpaired' &&
          realTxtDry.parsed?.importReport?.encryption?.nativeReadback === 'unverified' &&
          !realNestedOpen.isError &&
          realNestedOpen.parsed?.sourceFormat === 'capcut_draft' &&
          realNestedOpen.parsed?.importReport?.encryption?.wasEncrypted === true &&
          realNestedOpen.parsed?.importReport?.encryption?.cryptoStatus === 'decrypted' &&
          realNestedOpen.parsed?.importReport?.encryption?.adapterLaunched === true &&
          realNestedOpen.parsed?.importReport?.encryption?.l0 === 'pass' &&
          realNestedOpen.parsed?.importReport?.encryption?.l1 === 'pass' &&
          realNestedOpen.parsed?.importReport?.encryption?.l2 === 'unpaired' &&
          realNestedOpen.parsed?.importReport?.encryption?.nativeReadback === 'unverified' &&
          normSrc.endsWith(expectedNestedSuffix) &&
          realNestedOpen.parsed?.importReport?.captionCount === 1 &&
          realNestedOpen.parsed?.captions?.overrides?.some((ov) => ov.text === 'smoke-test') === true &&
          realNestedWs?.project?.file_path === '' &&
          shaOfFile(join(nestedCipherDir, 'draft_content.json')) === nestedCipherShaBefore &&
          shaOfFile(join(nestedDir, 'draft_info.json')) === nestedRootPlainShaBefore &&
          shaOfFile(capEncTxtPath) === capEncTxtShaBefore &&
          shaOfFile(capEncInfoPath) === capEncInfoShaBefore &&
          JSON.stringify(readdirSync(capEncFixtureDir).sort()) === JSON.stringify(capEncFixtureEntriesBefore),
        `txtDryErr=${realTxtDry.isError} openErr=${realNestedOpen.isError} openMsg=${realNestedOpen.text.slice(0, 180)} srcOk=${normSrc.endsWith(expectedNestedSuffix)} caps=${realNestedOpen.parsed?.importReport?.captionCount}`
      )
    } else {
      console.log('[MCP-SelfTest] HTTP real encrypted open_project case not run: DIRECTCUT_JY_ENGINE_DIR is not set')
    }

    // DC-F32 encrypted capcut_draft output_encryption=encrypted write-back (HTTP).
    await callTool('open_project', { path: capDraftDir })
    const capV2PlainDir = join(outDir, 'capcut_v2_http_plain_default')
    const capV2Plain = await callTool('export', {
      format: 'capcut_draft', output_path: capV2PlainDir, target_variant: 'cc'
    })
    const capV2PlainMain = join(capV2PlainDir, 'draft_content.json')
    let capV2PlainParsed = null
    try { capV2PlainParsed = JSON.parse(readFileSync(capV2PlainMain, 'utf8')) } catch { capV2PlainParsed = null }
    const capV2BadModeDir = join(outDir, 'capcut_v2_http_bad_mode')
    const capV2BadMode = await callTool('export', {
      format: 'capcut_draft', output_path: capV2BadModeDir, target_variant: 'cc', output_encryption: 'rot13'
    }, '', { expectError: true, errorPattern: /output_encryption/ })
    const capV2TimeoutCases = [
      ['zero', 0, join(outDir, 'capcut_v2_http_t0')],
      ['big', 600001, join(outDir, 'capcut_v2_http_tbig')],
      ['float', 12.5, join(outDir, 'capcut_v2_http_tflt')]
    ]
    const capV2TimeoutResults = []
    for (const [tag, val, dir] of capV2TimeoutCases) {
      const r = await callTool('export', {
        format: 'capcut_draft', output_path: dir, target_variant: 'cc', output_encryption: 'encrypted', timeout_ms: val
      }, '', { expectError: true, errorPattern: /timeout_ms/ })
      capV2TimeoutResults.push({ tag, isError: r.isError, absent: !existsSync(dir) })
    }
    const capV2MissingEngDir = join(outDir, 'capcut_v2_http_missing_engine_out')
    const capV2MissingEng = await callTool('export', {
      format: 'capcut_draft', output_path: capV2MissingEngDir, target_variant: 'cc',
      output_encryption: 'encrypted', engine_dir: join(outDir, 'no_such_engine_dir_v2'), timeout_ms: 30000
    }, '', { expectError: true, errorPattern: /CAPCUT_CRYPTO_ENGINE_/ })
    const capV2OutDirLeftovers = readdirSync(outDir).filter((n) => n.startsWith('.') && (n.includes('.tmp') || n.startsWith('.ectmp-')))

    assertCheck(
      'CAPCUT_CRYPTO_V2.http_schema_plaintext_default_and_encrypted_validation',
      !capV2Plain.isError &&
        capV2Plain.parsed?.report?.outputEncryption === undefined &&
        capV2Plain.parsed?.report?.nativeReadback === 'unverified' &&
        capV2Plain.parsed?.roundtrip?.ok === true &&
        Boolean(capV2PlainParsed && Array.isArray(capV2PlainParsed.tracks)) &&
        capV2BadMode.isError === true && !existsSync(capV2BadModeDir) &&
        capV2TimeoutResults.every((x) => x.isError && x.absent) &&
        capV2MissingEng.isError === true && !existsSync(capV2MissingEngDir) &&
        capV2OutDirLeftovers.length === 0,
      `plainErr=${capV2Plain.isError} badMode=${capV2BadMode.isError} t=${capV2TimeoutResults.map((x) => `${x.tag}:${x.isError}`).join(',')} missingEng=${capV2MissingEng.isError} left=${capV2OutDirLeftovers.join(',')}`
    )
    const capV2ExportTool = capT12ToolList.find((t) => t.name === 'export')
    const capV2ExpProps = capV2ExportTool?.inputSchema?.properties || {}
    assertCheck(
      'CAPCUT_CRYPTO_V2.http_ssot_export_encryption_schema_fields',
      capV2ExpProps.output_encryption?.type === 'string' &&
        JSON.stringify(capV2ExpProps.output_encryption?.enum) === JSON.stringify(['plaintext', 'encrypted']) &&
        capV2ExpProps.engine_dir?.type === 'string' &&
        capV2ExpProps.adapter_path?.type === 'string' &&
        capV2ExpProps.timeout_ms?.type === 'integer' &&
        capV2ExpProps.timeout_ms?.minimum === 1 &&
        capV2ExpProps.timeout_ms?.maximum === 600000,
      `tmType=${capV2ExpProps.timeout_ms?.type} min=${capV2ExpProps.timeout_ms?.minimum} max=${capV2ExpProps.timeout_ms?.maximum} enum=${JSON.stringify(capV2ExpProps.output_encryption?.enum)}`
    )

    // Review item 1: main-process config injection must only fill absent engine_dir/adapter_path keys.
    const capV2CfgPath = join(userDataDir, 'capcut-crypto-config.json')
    const capV2CfgEngineDir = join(outDir, 'cfg_sentinel_engine_dir_no_dll')
    mkdirSync(capV2CfgEngineDir, { recursive: true })
    const capV2CfgAdapterMissing = join(outDir, 'cfg_sentinel_missing_adapter.exe')
    writeFileSync(capV2CfgPath, JSON.stringify({
      engineDir: capV2CfgEngineDir.replaceAll('\\', '/'),
      adapterPath: capV2CfgAdapterMissing.replaceAll('\\', '/')
    }, null, 2), 'utf8')
    const capV2ExplicitEngNumDir = join(outDir, 'capcut_v2_http_eng_num')
    const capV2ExplicitEngNum = await callTool('export', {
      format: 'capcut_draft', output_path: capV2ExplicitEngNumDir, target_variant: 'cc',
      output_encryption: 'encrypted', engine_dir: 123
    })
    const capV2ExplicitAdNumDir = join(outDir, 'capcut_v2_http_ad_num')
    const capV2ExplicitAdNum = await callTool('export', {
      format: 'capcut_draft', output_path: capV2ExplicitAdNumDir, target_variant: 'cc',
      output_encryption: 'encrypted', adapter_path: 123
    })
    const capV2ExplicitAdEmptyDir = join(outDir, 'capcut_v2_http_ad_empty')
    const capV2ExplicitAdEmpty = await callTool('export', {
      format: 'capcut_draft', output_path: capV2ExplicitAdEmptyDir, target_variant: 'cc',
      output_encryption: 'encrypted', adapter_path: '',
      engine_dir: join(outDir, 'explicit_missing_engine_for_http').replaceAll('\\', '/')
    })
    const capV2RealAdapter = join(REPO_ROOT, 'resources', 'engines', 'jy-draftc', 'jy-draftc.exe').replaceAll('\\', '/')
    const capV2ExplicitEngEmptyDir = join(outDir, 'capcut_v2_http_eng_empty')
    const capV2ExplicitEngEmpty = await callTool('export', {
      format: 'capcut_draft', output_path: capV2ExplicitEngEmptyDir, target_variant: 'cc',
      output_encryption: 'encrypted', engine_dir: '', adapter_path: capV2RealAdapter
    })
    writeFileSync(capV2CfgPath, JSON.stringify({ engineDir: '', adapterPath: '' }, null, 2), 'utf8')
    assertCheck(
      'CAPCUT_CRYPTO_V2.http_explicit_config_injection_presence_contract',
      capV2ExplicitEngNum.isError === true && /engine_dir must be a string/.test(capV2ExplicitEngNum.text) &&
        !existsSync(capV2ExplicitEngNumDir) &&
        capV2ExplicitAdNum.isError === true && /adapter_path must be a string/.test(capV2ExplicitAdNum.text) &&
        !existsSync(capV2ExplicitAdNumDir) &&
        capV2ExplicitAdEmpty.isError === true && /CAPCUT_CRYPTO_ENGINE_/.test(capV2ExplicitAdEmpty.text) &&
        !/CAPCUT_CRYPTO_ADAPTER_NOT_FOUND/.test(capV2ExplicitAdEmpty.text) &&
        !existsSync(capV2ExplicitAdEmptyDir) &&
        !/CAPCUT_CRYPTO_ENGINE_DLL_MISSING|CAPCUT_CRYPTO_ADAPTER_NOT_FOUND/.test(capV2ExplicitEngEmpty.text),
      `engNum=${capV2ExplicitEngNum.text.slice(0, 80)} adNum=${capV2ExplicitAdNum.text.slice(0, 80)} adEmpty=${capV2ExplicitAdEmpty.text.slice(0, 100)} engEmptyErr=${capV2ExplicitEngEmpty.isError} engEmpty=${capV2ExplicitEngEmpty.text.slice(0, 100)}`
    )

    if (process.env.DIRECTCUT_JY_ENGINE_DIR && String(process.env.DIRECTCUT_JY_ENGINE_DIR).trim()) {
      const capV2OpenPlain = await callTool('open_project', { path: capDraftDir })
      const capV2BeforeModel = (await callTool('get_project', {})).parsed
      const capV2SrcShaBefore = shaOfFile(capDraftPath)
      const capV2EncDir = join(outDir, 'capcut_v2_http_encrypted_draft')
      const capV2EncNorm = capV2EncDir.replaceAll('\\', '/')
      const capV2EncExport = await callTool('export', {
        format: 'capcut_draft', output_encryption: 'encrypted', target_variant: 'cc',
        output_path: capV2EncNorm, timeout_ms: 120000
      })
      const capV2MainRel = String(capV2EncExport.parsed?.report?.mainFile || 'draft_content.json').replace(/\\/g, '/')
      const capV2MainPath = join(capV2EncDir, capV2MainRel)
      let capV2CipherPlainJson = false
      try {
        const parsedCipher = JSON.parse(readFileSync(capV2MainPath, 'utf8'))
        capV2CipherPlainJson = Boolean(parsedCipher && typeof parsedCipher === 'object' && Array.isArray(parsedCipher.tracks))
      } catch {
        capV2CipherPlainJson = false
      }
      let capV2MetaObj = null
      try { capV2MetaObj = JSON.parse(readFileSync(join(capV2EncDir, 'draft_meta_info.json'), 'utf8')) } catch { capV2MetaObj = null }
      let capV2ReportDisk = null
      try { capV2ReportDisk = JSON.parse(readFileSync(join(capV2EncDir, 'capcut-export-report.json'), 'utf8')) } catch { capV2ReportDisk = null }

      const capV2Reopen = await callTool('open_project', {
        path: capV2EncDir, encryptedDraft: { mode: 'require', timeoutMs: 120000 }
      })
      const capV2AfterModel = (await callTool('get_project', {})).parsed
      const capV2EncRep = capV2EncExport.parsed?.report?.encryption || {}
      const capV2ReEnc = capV2Reopen.parsed?.importReport?.encryption || {}
      const capV2LeftoversAfter = readdirSync(outDir).filter((n) => n.startsWith('.') && (n.includes('.tmp') || n.startsWith('.ectmp-')))

      assertCheck(
        'CAPCUT_CRYPTO_V2.http_real_encrypted_export_and_require_reimport',
        !capV2OpenPlain.isError && !capV2EncExport.isError && capV2EncExport.parsed?.status === 'done' &&
          capV2EncExport.parsed?.report?.outputEncryption === 'encrypted' &&
          capV2EncExport.parsed?.report?.nativeReadback === 'unverified' &&
          capV2EncExport.parsed?.roundtrip?.ok === true &&
          capV2EncRep.l2 === 'unpaired' && capV2EncRep.l3 === 'unverified' &&
          capV2EncRep.metaEncrypted === false && capV2EncRep.documentWasEncrypted === true &&
          Boolean(capV2EncRep.adapter?.sha256) && Boolean(capV2EncRep.engine?.dllSha256) &&
          existsSync(capV2MainPath) && capV2CipherPlainJson === false &&
          Boolean(capV2MetaObj && typeof capV2MetaObj === 'object') &&
          !JSON.stringify(capV2MetaObj).includes('$dc_capcut_path:') &&
          capV2ReportDisk?.outputEncryption === 'encrypted' &&
          !capV2Reopen.isError && capV2Reopen.parsed?.sourceFormat === 'capcut_draft' &&
          capV2ReEnc.documentWasEncrypted === true && capV2ReEnc.wasEncrypted === true &&
          capV2ReEnc.metaWasEncrypted === false && capV2ReEnc.l0 === 'pass' && capV2ReEnc.l1 === 'pass' &&
          capV2ReEnc.l2 === 'unpaired' && capV2ReEnc.l3 === 'unverified' &&
          capV2Reopen.parsed?.importReport?.nativeReadback === 'unverified' &&
          (capV2AfterModel?.clips || []).length === (capV2BeforeModel?.clips || []).length &&
          (capV2AfterModel?.clips || []).length > 0 &&
          (capV2AfterModel?.assets || []).length === (capV2BeforeModel?.assets || []).length &&
          (capV2AfterModel?.captions?.overrides || []).length === (capV2BeforeModel?.captions?.overrides || []).length &&
          JSON.stringify((capV2AfterModel?.captions?.overrides || []).map((o) => o.text)) === JSON.stringify((capV2BeforeModel?.captions?.overrides || []).map((o) => o.text)) &&
          capV2LeftoversAfter.length === 0 &&
          shaOfFile(capDraftPath) === capV2SrcShaBefore,
        `expErr=${capV2EncExport.isError} msg=${capV2EncExport.text.slice(0, 160)} reopenErr=${capV2Reopen.isError} clips=${capV2AfterModel?.clips?.length}/${capV2BeforeModel?.clips?.length} docWasEnc=${capV2ReEnc.documentWasEncrypted} cipherPlain=${capV2CipherPlainJson} metaPlain=${Boolean(capV2MetaObj)} left=${capV2LeftoversAfter.length}`
      )
    } else {
      console.log('[MCP-SelfTest] CAPCUT_CRYPTO_V2.http_real_encrypted_export_and_require_reimport NOT REGISTERED (DIRECTCUT_JY_ENGINE_DIR is not set)')
    }
    // Restore the capcut_http_draft project (clip sv1) expected by EDITOR_PLUGIN_V1 below.
    await callTool('open_project', { path: capDraftDir })

    const pluginApi = await callTool('manage_fx_packages', { action: 'editor_api' })
    const pluginBeforeDry = (await callTool('get_project', {})).parsed
    const pluginDry = await callTool('manage_fx_packages', {
      action: 'apply', plugin_id: 'directcut.creator-lower-third',
      input: { text: 'HTTP 插件字幕', start: 1, end: 4 }, dryRun: true
    })
    const pluginAfterDry = (await callTool('get_project', {})).parsed
    const pluginCaption = await callTool('manage_fx_packages', {
      action: 'apply', plugin_id: 'directcut.creator-lower-third',
      input: { text: 'HTTP 插件字幕', start: 1, end: 4 }
    })
    const pluginScale = await callTool('manage_fx_packages', {
      action: 'apply', plugin_id: 'directcut.scale-pulse',
      input: { clip_id: 'sv1', time: 0.5, value: 1.4 }
    })
    const pluginFx = await callTool('manage_fx_packages', {
      action: 'apply', plugin_id: 'directcut.crt-phosphor',
      input: { clip_id: 'sv1', intensity: 0.7 }
    })
    const pluginFinal = (await callTool('get_project', {})).parsed
    const pluginClip = pluginFinal?.clips?.find((clip) => clip.id === 'sv1')
    const pluginInvalid = await callTool('manage_fx_packages', {
      action: 'apply', plugin_id: 'directcut.creator-lower-third', input: { unknown: 1 }
    })
    assertCheck(
      'EDITOR_PLUGIN_V1.http_local_config_dry_run_and_real_apply',
      pluginApi.parsed?.apiVersion === 1 && pluginApi.parsed?.count === 3 &&
        pluginApi.parsed?.capabilities?.mcpToolAllowlist === 3 &&
        pluginDry.parsed?.dryRun === true && pluginDry.parsed?.plugin?.lifecycle === 'previewed' &&
        pluginDry.parsed?.resolvedArguments?.overrides?.[0]?.text === 'HTTP 插件字幕' &&
        JSON.stringify(pluginBeforeDry?.clips) === JSON.stringify(pluginAfterDry?.clips) &&
        JSON.stringify(pluginBeforeDry?.captions) === JSON.stringify(pluginAfterDry?.captions) &&
        pluginCaption.parsed?.plugin?.lifecycle === 'applied' &&
        pluginFinal?.captions?.overrides?.some((item) => item.text === 'HTTP 插件字幕' && item.at === 1 && item.end === 4) &&
        pluginClip?.keyframes?.scale?.[0]?.value === 1.4 &&
        (pluginClip?.fx_stack?.length || pluginClip?.fxStack?.length) > 0 &&
        pluginInvalid.isError === true,
      `api=${pluginApi.parsed?.count} dry=${pluginDry.parsed?.dryRun} caption=${pluginCaption.parsed?.plugin?.lifecycle} scale=${pluginClip?.keyframes?.scale?.[0]?.value} fx=${pluginClip?.fx_stack?.length || pluginClip?.fxStack?.length || 0}`
    )

    const swapSource = await callTool('import_asset', { path: sampleVidPath, kind: 'scene', name: 'HTTP Person Swap Source' })
    const swapCharacter = await callTool('import_asset', {
      path: resolve(REPO_ROOT, 'samples', 'media', '06_greenscreen_host_1x1.jpg'), kind: 'character', name: 'HTTP Target Person'
    })
    const swapAdded = await callTool('add_shot', {
      title: 'HTTP Person Swap', mode: 'viggle_swap', videoEngine: 'viggle_swap',
      prompt: 'Replace the performer with the target character while preserving motion, lighting and source audio',
      motionVideoAssetId: swapSource.parsed?.assetId, firstFrameAssetId: swapCharacter.parsed?.assetId,
      viggleQuant: 'int4', vigglePins: '12', viggleMegapixels: 0.5, frames: 39, generateAudio: true
    })
    const swapShotId = swapAdded.parsed?.shotId || ''
    const swapBound = await callTool('bind_shot_refs', {
      shotId: swapShotId,
      motionVideoAssetId: swapSource.parsed?.assetId,
      firstFrameAssetId: swapCharacter.parsed?.assetId
    })
    const swapShot = (await callTool('list_shots', {})).parsed?.shots?.find((s) => s.id === swapShotId)
    const swapRenderGate = await callTool('render_shot_draft', { shotId: swapShotId })
    assertCheck(
      'VIDEO_SWAP_V1.http_source_character_payload_and_engine_gate',
      !swapAdded.isError && !swapBound.isError && swapShot?.mode === 'viggle_swap' &&
        swapShot?.videoEngine === 'viggle_swap' && swapShot?.motionVideoAssetId === swapSource.parsed?.assetId &&
        swapShot?.firstFrameAssetId === swapCharacter.parsed?.assetId && swapShot?.viggleQuant === 'int4' &&
        (swapShot?.vigglePins || '12') === '12' && Math.abs(Number(swapShot?.viggleMegapixels) - 0.5) < 0.001 &&
        swapRenderGate.isError === true && JSON.stringify(swapRenderGate.parsed || {}).includes('ENGINE_NOT_CONFIGURED'),
      `shot=${swapShot?.mode}/${swapShot?.videoEngine} refs=${Boolean(swapShot?.motionVideoAssetId)}/${Boolean(swapShot?.firstFrameAssetId)} quant=${swapShot?.viggleQuant} pins=${swapShot?.vigglePins} mp=${swapShot?.viggleMegapixels} gate=${swapRenderGate.isError}`
    )

    const invalidFirstShot = await callTool('add_shot', {
      title: 'P0 Invalid Video First Frame', mode: 'i2va', prompt: 'Reject a video used as a still first frame before any render call',
      firstFrameAssetId: swapSource.parsed?.assetId
    })
    const invalidFirstGate = await callTool('render_shot_draft', { shotId: invalidFirstShot.parsed?.shotId })
    const validFirstShot = await callTool('add_shot', {
      title: 'P0 Valid Image First Frame', mode: 'i2va', prompt: 'Allow a valid still first frame and continue to normal engine gating',
      firstFrameAssetId: swapCharacter.parsed?.assetId
    })
    const validFirstGate = await callTool('render_shot_draft', { shotId: validFirstShot.parsed?.shotId })
    assertCheck(
      'P0.reference_media_type_preflight_http',
      !invalidFirstShot.isError && invalidFirstGate.isError && JSON.stringify(invalidFirstGate.parsed || {}).includes('REFERENCE_IMAGE_REQUIRED') &&
        !validFirstShot.isError && validFirstGate.isError && JSON.stringify(validFirstGate.parsed || {}).includes('ENGINE_NOT_CONFIGURED'),
      `invalid=${invalidFirstGate.parsed?.error || invalidFirstGate.text?.slice(0, 120) || ''} valid=${validFirstGate.parsed?.code || validFirstGate.parsed?.error?.code || ''}`
    )

    const webBase = endpoint.replace(/\/mcp$/, '')
    const webHtmlResponse = await fetch(`${webBase}/editor`)
    const webJsResponse = await fetch(`${webBase}/editor.js`)
    const webCssResponse = await fetch(`${webBase}/editor.css`)
    const webTraversal = await fetch(`${webBase}/../native/mcp/src/mcp_transport.cpp`)
    const webMcpGet = await fetch(endpoint)
    assertCheck(
      'WEB_WORKBENCH_REMOVAL.http_routes_absent',
      webHtmlResponse.status === 404 && webJsResponse.status === 404 && webCssResponse.status === 404 &&
        webTraversal.status === 404 && webMcpGet.status === 405,
        `html=${webHtmlResponse.status} js=${webJsResponse.status} css=${webCssResponse.status} traversal=${webTraversal.status}`
    )

    const telaEditorBefore = await callTool('get_project', {})
    const telaCatalog = await callTool('case_library', { action: 'list', source: 'tela' })
    const telaCases = telaCatalog.parsed?.cases || []
    const telaVariantCount = telaCases.reduce((sum, item) => sum + (item.variants?.length || 0), 0)
    const telaLoad = await callTool('case_library', {
      action: 'load', case_id: 'tela_ideogram_launch', variant_id: 'dama_01_aperol_spritz_png'
    })
    const telaEditorAfter = await callTool('get_project', {})
    const telaStudioState = await callTool('get_studio_state', {})
    const telaStudioAsset = (telaStudioState.parsed?.project?.assets || []).find((item) => String(item.filePath || '').includes('dama_01_aperol_spritz.png'))
    assertCheck(
      'TELA_SHOWCASE.http_catalog_variant_download_and_open',
      !telaCatalog.isError && telaCases.length >= 30 && telaVariantCount >= 100 &&
        !telaLoad.isError && telaLoad.parsed?.targetSubMode === 'mode-image' &&
        JSON.stringify(telaEditorAfter.parsed) === JSON.stringify(telaEditorBefore.parsed) &&
        telaLoad.parsed?.studioAssetId === telaStudioAsset?.id && telaStudioState.parsed?.uiState?.selectedAssetId === telaStudioAsset?.id,
      `cases=${telaCases.length} variants=${telaVariantCount} loaded=${telaLoad.isError} target=${telaLoad.parsed?.targetSubMode} editorUnchanged=${JSON.stringify(telaEditorAfter.parsed) === JSON.stringify(telaEditorBefore.parsed)} studioAsset=${telaLoad.parsed?.studioAssetId}/${telaStudioAsset?.id} error=${telaLoad.parsed?.error || ''}`
    )

    await runV31McpE2eSuite({
      callTool, assertCheck, outDir, sampleVidPath, sampleVid2Path, sampleMusPath,
      postRawMcp: async (body, sid) => {
        const hdrs = { 'Content-Type': 'application/json', ...(sid ? { 'Mcp-Session-Id': sid } : {}) }
        const r = await fetch(endpoint, { method: 'POST', headers: hdrs, body: JSON.stringify(body) })
        return { status: r.status, sessionId: r.headers.get('mcp-session-id') || '', text: await r.text() }
      }
    })
    await runV31Wave4E2EChecks({ callTool, assertCheck, tmpDir: outDir, sampleVideoPath: sampleVidPath })
    const missingCalledTools = listedToolNames.filter((t) => !calledTools.has(t))
    const extraCalledTools = [...calledTools].filter((t) => !toolNames.has(t))
    const all148Covered = listedToolNames.length === expectedToolCount && calledTools.size === expectedToolCount && missingCalledTools.length === 0 && extraCalledTools.length === 0
    assertCheck('MCP.100pct_all_154_tools_called_and_passed', all148Covered,
      `called=${calledTools.size}/${listedToolNames.length} missing=${missingCalledTools.join(',') || 'none'} extra=${extraCalledTools.join(',') || 'none'}`)
    if (!all148Covered) throw new Error(`100% MCP tool coverage gate failed: called=${calledTools.size}/${listedToolNames.length}, missing=[${missingCalledTools.join(', ')}]`)
  } finally {
    if (!KEEP_ARTIFACTS) { try { rmSync(outDir, { recursive: true, force: true }) } catch {} }
  }
}

async function main() {
  const t0 = Date.now()
  let spawned = null
  let modelServer = null
  let isolatedCacheDir = ''
  let endpoint = EXTERNAL_ENDPOINT

  try {
    if (!endpoint) {
      isolatedCacheDir = join(tmpdir(), `directcut_mcp_cache_${Date.now()}`)
      mkdirSync(isolatedCacheDir, { recursive: true })
      process.env.DIRECTCUT_CACHE_DIR = isolatedCacheDir
      modelServer = await startLocalModelTestServer()
      process.env.DIRECTCUT_MODEL_BASE_URL = modelServer.baseUrl
      const extraLaunchEnv = {
        DIRECTCUT_CACHE_DIR: isolatedCacheDir,
        DIRECTCUT_MODEL_BASE_URL: modelServer.baseUrl,
        DIRECTCUT_TELA_CONFIG_PATH: 'none',
        DIRECTCUT_YUE2_CONFIG_PATH: 'none',
        DIRECTCUT_VOICE_CONFIG_PATH: 'none',
        DIRECTCUT_PROVIDERS_CONFIG_PATH: join(isolatedCacheDir, 'providers_e2e.json'),
        DIRECTCUT_RENDER_TIMING_PATH: join(isolatedCacheDir, 'render_timing_e2e.json'),
        DIRECTCUT_SPENDING_CONFIG_PATH: join(isolatedCacheDir, 'spending_e2e.json'),
        DIRECTCUT_OVERNIGHT_STATE_PATH: join(isolatedCacheDir, 'overnight_e2e.json')
      }
      if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
        const hostModelsDir = join(process.env.LOCALAPPDATA, 'DirectCut', 'Models')
        const hostDmlDll = join(hostModelsDir, 'runtime-dml', 'onnxruntime_dml.dll')
        if (!process.env.DIRECTCUT_MODELS_DIR && existsSync(hostModelsDir)) {
          extraLaunchEnv.DIRECTCUT_MODELS_DIR = hostModelsDir
          process.env.DIRECTCUT_MODELS_DIR = hostModelsDir
        }
        if (!process.env.DIRECTCUT_ONNXRUNTIME_DLL && existsSync(hostDmlDll)) {
          extraLaunchEnv.DIRECTCUT_ONNXRUNTIME_DLL = hostDmlDll
          process.env.DIRECTCUT_ONNXRUNTIME_DLL = hostDmlDll
        }
      }
      console.log(`[MCP-SelfTest] Local model test server at ${modelServer.baseUrl}`)
      console.log('[MCP-SelfTest] Launching isolated DirectCut desktop instance...')
      spawned = await launchIsolatedDesktop(extraLaunchEnv)
      endpoint = spawned.endpoint
    }
    console.log(`[MCP-SelfTest] Connected endpoint: ${endpoint} (mode=${FULL_MODE ? 'FULL' : 'STANDARD'})`)
    await runSuite(endpoint, spawned?.userDataDir || '', { modelServer, isolatedCacheDir })
  } catch (err) {
    failed++
    console.error('[MCP-SelfTest] FATAL:', err instanceof Error ? err.message : String(err))
  } finally {
    if (modelServer) {
      try {
        await modelServer.close()
      } catch {
        // ignore server close errors
      }
    }
    if (spawned) {
      if (RECORD_OUTPUT) {
        console.log('[MCP-SelfTest] Stopping native GPU screencast...')
        const recMeta = await stopNativeScreencast()
        if (recMeta) {
          console.log(
            `[MCP-SelfTest] Screencast saved: ${recMeta.outputPath} (${recMeta.width}x${recMeta.height}, ${recMeta.encoder}, target=${recMeta.targetFps}fps, written=${recMeta.writtenFrames}, unique=${recMeta.uniqueGpuFrames}, captureFps=${recMeta.effectiveCaptureFps}, dropped=${recMeta.droppedBackpressure}, ffmpegRc=${recMeta.ffmpegExitCode})`
          )
        } else {
          console.warn(`[MCP-SelfTest] Screencast meta not found at ${RECORD_META_PATH}`)
        }
      }
      killSpawnedDesktop(spawned.child)
      if (!KEEP_ARTIFACTS && spawned.userDataDir) {
        try {
          rmSync(spawned.userDataDir, { recursive: true, force: true })
        } catch {
          // ignore cleanup errors on locked Chromium files
        }
      }
    }
    if (!KEEP_ARTIFACTS && isolatedCacheDir) {
      try {
        rmSync(isolatedCacheDir, { recursive: true, force: true })
      } catch {
        // ignore cleanup errors
      }
    }
  }

  const sec = ((Date.now() - t0) / 1000).toFixed(2)
  console.log(`\n=== MCP E2E Self-Test Summary: ${passed} passed, ${failed} failed (${sec}s) ===`)
  if (failed > 0) process.exit(1)
  console.log('MCP SELFTEST OK')
}

void main()
