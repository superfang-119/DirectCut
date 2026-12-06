#!/usr/bin/env node
/**
 * OpenEditroom Full-Stack MCP Automated Self-Test (`pnpm test:mcp` / `pnpm test:mcp:full`)
 *
 * Launches an isolated Electron desktop instance (auto-selecting a free loopback MCP port
 * so any running user window is never disturbed), runs end-to-end Streamable HTTP JSON-RPC 2.0
 * verification across the 56-tool MCP surface + regression guards (0ms sync race, still-image
 * overlay rendering, histogram PMF math, Draft sandbox, batch_edit rollback, export, security),
 * then tears down only the spawned test process.
 */

import { spawn, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')

const argv = process.argv.slice(2)
const FULL_MODE = argv.includes('--full')
const KEEP_ARTIFACTS = argv.includes('--keep')
const epIdx = argv.indexOf('--endpoint')
const EXTERNAL_ENDPOINT = epIdx >= 0 && argv[epIdx + 1] ? argv[epIdx + 1] : ''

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

async function launchIsolatedDesktop() {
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

  const child = spawn(electronBin, ['.'], {
    cwd: DESKTOP_DIR,
    shell: process.platform === 'win32',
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
  return { child, endpoint }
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

async function runSuite(endpoint) {
  let sessionId = ''
  let nextId = 1
  const outDir = join(tmpdir(), `openeditroom_mcp_selftest_${Date.now()}`)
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

  async function callTool(name, args = {}, draftToken = '') {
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
    return {
      status: r.status,
      isError: Boolean(r.data?.result?.isError || r.data?.error),
      text,
      parsed,
      image: imgItem || null
    }
  }

  try {
    // 1. Handshake & Tool Surface Count
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      clientInfo: { name: 'OpenEditroom-MCP-SelfTest', version: '1.0.0' }
    })
    const serverVer = init.data?.result?.serverInfo?.version || ''
    assertCheck('MCP.initialize', init.status === 200 && Boolean(sessionId) && serverVer.length > 0, `version=${serverVer}`)

    const listTools = await rpc('tools/list', {})
    const toolCount = listTools.data?.result?.tools?.length || 0
    assertCheck('MCP.tools_list_56', toolCount >= 56, `count=${toolCount}`)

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

    // 6. Color Grade (32^3 LUT + Wheels) & Regression Guard: get_histogram PMF math
    const looks = await callTool('list_looks', {})
    assertCheck('COLOR.list_looks_8', !looks.isError && Array.isArray(looks.parsed) && looks.parsed.length === 8)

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

    // 7. Chroma Key, Transform, Title, Captions, Audio Ducking & Loudness
    const fxGs = await callTool('set_effects', {
      clip_id: gsClipId,
      green_screen: { on: true, screen: 'green', threshold: 45, feather: 14 }
    })
    const tfGs = await callTool('set_transform', { clip_id: gsClipId, scale: 0.72, x: 0.22, y: 0.08, zoom: 'in' })
    await callTool('add_track', { kind: 'video' })
    const titleRes = await callTool('add_title', { track: 'V3', start: 0.5, duration: 2.5, text: 'MCP 自动化自测' })
    const capRes = await callTool('set_captions', { size: 52, highlight: true, overrides: [{ at: 1.0, text: '56 Tools Ready' }] })
    assertCheck('FX.chroma_transform_title_captions', !fxGs.isError && !tfGs.isError && !titleRes.isError && !capRes.isError)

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

    // 8. UI Bidirectional Control (including Phase 4 modal:"magic") & Playback
    const uiMagic = await callTool('set_ui_state', { theme: 'amber', modal: 'magic', toast: 'MCP SelfTest Running' })
    const wsState = (await callTool('get_workspace_state', {})).parsed
    await callTool('set_ui_state', { theme: 'dark', modal: 'none' })
    const pbSeek = await callTool('playback', { action: 'seek', time: 1.2 })
    assertCheck(
      'UI.bidirectional_and_modal_magic',
      !uiMagic.isError && wsState?.ui?.modal === 'magic' && wsState?.tool_count >= 56 && !pbSeek.isError
    )

    // 9. Draft Sandbox Lifecycle & Export Guard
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

    // 11. Project Save / Reload & Export Verification
    const roomFile = join(outDir, 'selftest.room')
    const fcpFile = join(outDir, 'selftest.fcpxml')
    const wavFile = join(outDir, 'selftest.wav')

    const saveRes = await callTool('save_project', { path: roomFile })
    const fcpRes = await callTool('export', { format: 'fcpxml', output_path: fcpFile })
    const wavRes = await callTool('export', { format: 'audio', loudness: -14, output_path: wavFile })
    const fcpOk = !fcpRes.isError && existsSync(fcpFile) && readFileSync(fcpFile, 'utf8').includes('<fcpxml version="1.10">')
    const wavOk = !wavRes.isError && existsSync(wavFile) && statSync(wavFile).size > 44000
    assertCheck('EXPORT.save_fcpxml_wav', !saveRes.isError && fcpOk && wavOk, `wav=${existsSync(wavFile) ? statSync(wavFile).size : 0}B`)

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
      assertCheck('EXPORT.full_nvenc_mp4_720p', !mp4Res.isError && mp4Size > 100000, `bytes=${mp4Size}`)

      const vertFile = join(outDir, 'selftest_9x16.mp4')
      const vertRes = await callTool('export', {
        format: 'video',
        shape: 'vertical',
        height: 540,
        loudness: -14,
        output_path: vertFile
      })
      const vertSize = existsSync(vertFile) ? statSync(vertFile).size : 0
      assertCheck('EXPORT.full_vertical_9x16', !vertRes.isError && vertSize > 100000, `bytes=${vertSize}`)
    }

    // 12. Security Guards (DNS Rebinding, Wrong Method, Wrong Path, Invalid JSON, Non-HTTPS Download)
    const badHost = await rawHttpRequest(endpoint, { headers: { Host: 'evil.example.com', 'Content-Type': 'application/json' }, body: '{}' })
    const badOrigin = await rawHttpRequest(endpoint, { headers: { Origin: 'https://evil.example.com', 'Content-Type': 'application/json' }, body: '{}' })
    const badMethod = await rawHttpRequest(endpoint, { method: 'GET' })
    const badPath = await rawHttpRequest(endpoint.replace('/mcp', '/nope'), { headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const badJson = await rawHttpRequest(endpoint, { headers: { 'Content-Type': 'application/json' }, body: '{bad json' })
    const badDl = await callTool('download_media', { url: 'http://example.com/untrusted.mp3' })

    assertCheck(
      'SECURITY.http_and_protocol_guards',
      badHost.status === 403 &&
        badOrigin.status === 403 &&
        badMethod.status === 405 &&
        badPath.status === 404 &&
        badJson.body.includes('-32700') &&
        badDl.isError,
      `host=${badHost.status} origin=${badOrigin.status} get=${badMethod.status} path=${badPath.status}`
    )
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
  let endpoint = EXTERNAL_ENDPOINT

  try {
    if (!endpoint) {
      console.log('[MCP-SelfTest] Launching isolated OpenEditroom desktop instance...')
      spawned = await launchIsolatedDesktop()
      endpoint = spawned.endpoint
    }
    console.log(`[MCP-SelfTest] Connected endpoint: ${endpoint} (mode=${FULL_MODE ? 'FULL' : 'STANDARD'})`)
    await runSuite(endpoint)
  } catch (err) {
    failed++
    console.error('[MCP-SelfTest] FATAL:', err instanceof Error ? err.message : String(err))
  } finally {
    if (spawned) killSpawnedDesktop(spawned.child)
  }

  const sec = ((Date.now() - t0) / 1000).toFixed(2)
  console.log(`\n=== MCP E2E Self-Test Summary: ${passed} passed, ${failed} failed (${sec}s) ===`)
  if (failed > 0) process.exit(1)
  console.log('MCP SELFTEST OK')
}

void main()
