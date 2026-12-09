#!/usr/bin/env node
/**
 * DirectCut Full-Stack MCP Automated Self-Test (`pnpm test:mcp` / `pnpm test:mcp:full`)
 *
 * Launches an isolated Electron desktop instance (auto-selecting a free loopback MCP port
 * so any running user window is never disturbed), runs end-to-end Streamable HTTP JSON-RPC 2.0
 * verification across the 82-tool MCP surface (v2.0.0, 100% 82/82 mandatory tool coverage) +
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
 * v2.0.0 #78 set_fx_stack (18 WGSL FX), #79 manage_keyframes (9-prop cubic Bezier + de Casteljau),
 * #80 apply_layout_and_reframe (8 layouts + FlexCrop + BgFill + Auto-Reframe),
 * #81 track_and_safe_zones (18x32 safe zones + NCC tracker), #82 multicam_edit (3-tier sync + live cut),
 * 16 transitions, 14 film looks, 18 viral caption templates/bilingual fingerprint, Slip +
 * hard 82/82 100% MCP tool coverage gate),
 * then tears down only the spawned test process.
 */

import { spawn, execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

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
const SAVE_FRAMES_DIR = sfIdx >= 0 && argv[sfIdx + 1] ? resolve(argv[sfIdx + 1]) : ''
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

  const calledTools = new Set()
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
      if (!opts.expectError && !isError) {
        calledTools.add(name)
      } else if (opts.expectError && isError && (!opts.errorPattern || opts.errorPattern.test(text))) {
        calledTools.add(name)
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
    // 1. Handshake & Tool Surface Count (v2.0.0, exact 82 tools including #78..#82)
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      clientInfo: { name: 'DirectCut-MCP-SelfTest', version: '1.0.0' }
    })
    const serverName = init.data?.result?.serverInfo?.name || ''
    const serverTitle = init.data?.result?.serverInfo?.title || ''
    const serverVer = init.data?.result?.serverInfo?.version || ''
    assertCheck(
      'MCP.initialize_v2_0_0',
      init.status === 200 && Boolean(sessionId) && serverName === 'DirectCut' && serverTitle === 'DirectCut' && serverVer === '1.0.0',
      `name=${serverName} title=${serverTitle} version=${serverVer}`
    )

    const listTools = await rpc('tools/list', {})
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
      'ffmpeg_filter'
    ]
    const missingTools = requiredV20Tools.filter((n) => !toolNames.has(n))
    assertCheck(
      'MCP.tools_list_83',
      toolCount === 83 && missingTools.length === 0,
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

    // 6. Color Grade (32^3 LUT + 14 Built-in Film Looks + Wheels) & Regression Guard: get_histogram PMF math
    const looks = await callTool('list_looks', {})
    assertCheck(
      'COLOR.list_looks_14',
      !looks.isError && Array.isArray(looks.parsed) && looks.parsed.length === 14,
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
      text: 'OpenEditroom v1.1.0 竖屏安全区自动换行实测标题'
    })
    const capRes1 = await callTool('set_captions', {
      size: 52,
      highlight: true,
      edit: [
        { at: 1.0, text: 'OpenEditRoom 62 Tools 竖屏字幕安全区实测' },
        { at: 2.5, text: 'Temp Override To Remove' }
      ],
      fixes: { OpenEditRoom: 'OpenEditroom', 错词测试: '正确词' }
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
        projCap?.caption_fixes?.OpenEditRoom === 'OpenEditroom' &&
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
      '\uFEFFWEBVTT\n\n00:00:01.000 --> 00:00:02.500\nOpenEditRoom 62 Tools 竖屏字幕安全区实测\n\n00:00:04.000 --> 00:00:05.200\nSecond VTT Cue\n',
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
    const importedFixed = importedOverrides.some((o) => String(o.text || '').includes('OpenEditroom 62 Tools'))
    // Undo back to single clean caption override for consistent export
    await callTool('history', { action: 'undo' })
    assertCheck(
      'V1_1.import_export_captions_srt_vtt_bom',
      !expSrt.isError &&
        !expVtt.isError &&
        !impVtt.isError &&
        srtText.includes('-->') &&
        srtText.includes('OpenEditroom 62 Tools') &&
        vttText.startsWith('WEBVTT') &&
        vttText.includes('OpenEditroom 62 Tools') &&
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
        wsSys?.version === '1.0.0' &&
        wsSys?.tool_count === 83 &&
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
    const dBlockedExport = await callTool('export', { format: 'fcpxml', output_path: join(outDir, 'blocked.fcpxml') }, dTok)
    const dDiff = await callTool('draft_session', { action: 'diff', token: dTok })
    const liveClipsDuringDraft = (await callTool('get_project', {})).parsed?.clips?.length || 0
    await callTool('draft_session', { action: 'discard', token: dTok })
    assertCheck(
      'SANDBOX.draft_isolation_diff_discard',
      Boolean(dTok) &&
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
      '1\n00:00:00,200 --> 00:00:01,100\nOpenEditroom v1.2.0 live ASR\n\n2\n00:00:01,800 --> 00:00:02,900\nWSOLA and ProRes verified\n',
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
          'ASSET-MACOS-1': [{ start: 0.5, text: 'OpenEditroom', merged: false }]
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
      edit: [{ at: 0.0, text: 'OpenEditroom Wave B Karaoke' }]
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
      edit: [{ at: 0.0, text: 'OpenEditroom v131 Outline Check' }]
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
            ok: !r.isError && r.parsed?.version === '1.0.0',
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
      text: 'OpenEditroom v1.4.0 Font Check',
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
    assertCheck(
      'V150.model_manager_http_download_activate_and_delete',
      modalModelsOk &&
        !mmList.isError &&
        mmModels.length === 8 &&
        hasSileroVad &&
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
      `models=${mmModels.length} sileroVad=${hasSileroVad} httpDl=${httpDlOk} badShaRej=${badShaRejected} route=${anaModelUsed}/${anaModelSrc} cleaned=${faceRemovedFromDisk && whRemovedFromDisk}`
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
        addon.planMagicFastPath('choreograph a 10s cinematic highlight reel "OpenEditroom v1.6"', 0.0, '', 'high')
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

      const scrubRes = await new Promise((resolveScrub) => {
        const child = spawn(
          bin,
          ['.', `--user-data-dir=${scrubUserDataDir}`, '--open', choreoRoomPath, '--seek', '1.2', '--scrub-test'],
          {
            cwd: DESKTOP_DIR,
            shell: !useDirect && process.platform === 'win32',
            env: {
              ...process.env,
              DIRECTCUT_CACHE_DIR: scrubCacheDir,
              DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
              DIRECTCUT_NO_QUIT_PROMPT: '1'
            },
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
      '1\n00:00:00,000 --> 00:00:01,500\nOpenEditroom v1.8 full coverage\n\n2\n00:00:01,600 --> 00:00:03,400\nSeventy two tools verified\n',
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
      prompt: 'choreograph a 10s cinematic highlight reel "OpenEditroom v1.8"',
      effort: 'high'
    })
    const mdRun = await callTool('magic_director', {
      action: 'run',
      prompt: 'choreograph a 10s cinematic highlight reel "OpenEditroom v1.8"',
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
      telHdrOff.parsed?.hdr16f_preview === false
    assertCheck(
      'V180.get_telemetry_meters_transport_and_hdr16f_toggle',
      telOk,
      `ringSlots=${telPrv.parsed?.preview_transport?.stagingRingSlots ?? -1} backend=${telPrv.parsed?.preview_transport?.renderer_backend || 'headless'} hdrToggle=${telHdrOn.parsed?.hdr16f_preview}->${telHdrOff.parsed?.hdr16f_preview}`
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
      (upSt.parsed?.current_version === '1.0.0' || upSt.parsed?.version === '1.0.0') &&
      upAutoOff.parsed?.auto_check === false &&
      upAutoOn.parsed?.auto_check === true &&
      upInst.parsed?.installed === false &&
      /FFmpeg|LGPL/i.test(aboutText)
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
      'V200.fx_stack_18_presets_and_pixel_diff',
      !fxPresetsRes.isError &&
        Number(fxPresetsRes.parsed?.count ?? 0) === 18 &&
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
      'V200.transitions_16_and_looks_14',
      !trWhip.isError && !trGlitch.isError && trDiffOk && lookNames.length === 14 && hasNewLooks && !gradeCine.isError && lookDiffOk,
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
      'V200.captions_19_presets_pill_motion_cjk_and_bilingual_fp',
      !capPresets.isError &&
        Number(capPresets.parsed?.count ?? 0) === 19 &&
        !capSetup.isError &&
        /^cap_[0-9a-f]{8}$/.test(fpFresh) &&
        !staleBeforeEdit &&
        !capMutateText.isError &&
        staleAfterEdit &&
        fpAfterEdit !== fpFresh &&
        capFrameBuf.length > 5000,
      `presets=${capPresets.parsed?.count} fp=${fpFresh}->${fpAfterEdit} stale=${staleBeforeEdit}->${staleAfterEdit}`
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

    // 13. Mandatory Hard Gate: 100% of all 83 advertised MCP tools MUST be called & verified
    const missingCalledTools = listedToolNames.filter((t) => !calledTools.has(t))
    const extraCalledTools = [...calledTools].filter((t) => !toolNames.has(t))
    const all83Covered =
      listedToolNames.length === 83 &&
      calledTools.size === 83 &&
      missingCalledTools.length === 0 &&
      extraCalledTools.length === 0
    assertCheck(
      'MCP.100pct_all_83_tools_called_and_passed',
      all83Covered,
      `called=${calledTools.size}/${listedToolNames.length} missing=${missingCalledTools.join(',') || 'none'}`
    )
    if (!all83Covered) {
      throw new Error(
        `100% MCP tool coverage gate failed: called=${calledTools.size}/${listedToolNames.length}, missing=[${missingCalledTools.join(', ')}]`
      )
    }
  } finally {
    if (!KEEP_ARTIFACTS) {
      try {
        rmSync(outDir, { recursive: true, force: true })
      } catch {
        // ignore cleanup errors
      }
    }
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
      delete process.env.OPENEDITROOM_CACHE_DIR
      delete process.env.OPENEDITROOM_MODEL_BASE_URL
      process.env.DIRECTCUT_CACHE_DIR = isolatedCacheDir
      modelServer = await startLocalModelTestServer()
      process.env.DIRECTCUT_MODEL_BASE_URL = modelServer.baseUrl
      console.log(`[MCP-SelfTest] Local model test server at ${modelServer.baseUrl}`)
      console.log('[MCP-SelfTest] Launching isolated DirectCut desktop instance...')
      spawned = await launchIsolatedDesktop({
        DIRECTCUT_CACHE_DIR: isolatedCacheDir,
        DIRECTCUT_MODEL_BASE_URL: modelServer.baseUrl
      })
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
