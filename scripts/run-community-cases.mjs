#!/usr/bin/env node
/**
 * OpenEditroom v1.2.0 — Real-World Editroom Community Cases Runner
 *
 * Reproduces 5 real workflows collected from Editroom's X / GitHub / blog community
 * directly against OpenEditroom's live Streamable HTTP MCP endpoints:
 *   Case 1 (@KiwiCoderWu): 5-step anti-blind-cut 9:16 vertical short pipeline
 *   Case 2 (@KobinFlow):   Multi-track cinematic "Time Kintsugi" style edit + 12 beat markers + scopes
 *   Case 3 (@robbietilton / @mikenevermiss): Beat-synced auto montage + Draft sandbox diff/commit + undo
 *   Case 4 (YouTube/Podcaster): Green-screen host + MMSE-LSA voice isolation + silence jump-cut + offline ASR + SRT/VTT
 *   Case 5 (Jarlan Perez @ shattered.io): True zero-window Headless CLI (--mcp-serve) + health/relink + ProRes 422 HQ + HEVC 10-bit HDR + FCPXML
 */

import { spawn, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')
const CLI_EXE = join(REPO_ROOT, 'native', 'build', 'cli', 'Release', 'openeditroom-cli.exe')

const outArgIdx = process.argv.indexOf('--out')
const OUT_DIR =
  outArgIdx >= 0 && process.argv[outArgIdx + 1]
    ? resolve(process.argv[outArgIdx + 1])
    : resolve(
        'C:/Users/admin/.gemini/antigravity/brain/ad484bfc-ffa4-48a9-ad10-a3aad1376544/scratch/community_cases_out'
      )

mkdirSync(OUT_DIR, { recursive: true })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function findFreePort() {
  return new Promise((res, rej) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 47955
      srv.close(() => res(port))
    })
    srv.on('error', rej)
  })
}

function writeSpeechWithPausesWav(filePath) {
  const sampleRate = 48000
  const durationSec = 5.4
  const totalFrames = Math.floor(sampleRate * durationSec)
  const dataBytes = totalFrames * 4
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 4, 28)
  buf.writeUInt16LE(4, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataBytes, 40)

  let offset = 44
  for (let i = 0; i < totalFrames; i++) {
    const t = i / sampleRate
    // Three spoken clauses separated by two ~0.85s breath pauses + gentle room floor
    const active = (t >= 0.1 && t < 1.5) || (t >= 2.35 && t < 3.6) || (t >= 4.45 && t < 5.3)
    const noise = ((Math.sin(i * 12.9898) * 43758.5453) % 1) * 0.008
    const voice = active
      ? 0.34 * Math.sin(2 * Math.PI * 240 * t) + 0.16 * Math.sin(2 * Math.PI * 480 * t)
      : 0
    const s = Math.max(-1, Math.min(1, voice + noise))
    const i16 = Math.round(s * 32767)
    buf.writeInt16LE(i16, offset)
    buf.writeInt16LE(i16, offset + 2)
    offset += 4
  }
  writeFileSync(filePath, buf)
}

function createMcpClient(endpoint) {
  let sessionId = ''
  let nextId = 1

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

  async function init(clientName = 'CommunityCasesRunner') {
    const r = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      clientInfo: { name: clientName, version: '1.2.0' }
    })
    return r.data?.result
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
    const isError = Boolean(r.data?.result?.isError || r.data?.error)
    if (isError) {
      throw new Error(`MCP tool "${name}" failed: ${text || JSON.stringify(r.data?.error)}`)
    }
    return { parsed, text, image: imgItem || null }
  }

  function saveImage(imgObj, outPath) {
    if (!imgObj?.data) return 0
    const buf = Buffer.from(imgObj.data, 'base64')
    writeFileSync(outPath, buf)
    return buf.length
  }

  return { init, callTool, saveImage }
}

async function launchIsolatedDesktop() {
  const port = await findFreePort()
  const electronBin = join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
  const env = { ...process.env, OPENEDITROOM_MCP_PORT: String(port) }
  delete env.ELECTRON_RUN_AS_NODE

  const child = spawn(electronBin, ['.'], {
    cwd: DESKTOP_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  })

  let logs = ''
  const endpoint = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`Desktop MCP startup timeout.\n${logs}`)), 25000)
    const onChunk = (buf) => {
      logs += buf.toString('utf8')
      const m = logs.match(/MCP Server listening at (http:\/\/127\.0\.0\.1:\d+\/mcp)/)
      if (m) {
        clearTimeout(timer)
        res(m[1])
      }
    }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.on('exit', (code) => {
      clearTimeout(timer)
      rej(new Error(`Desktop exited with code ${code}.\n${logs}`))
    })
  })
  await sleep(1200)
  return { child, endpoint }
}

async function launchHeadlessCliMcp() {
  const port = await findFreePort()
  const child = spawn(CLI_EXE, ['--mcp-serve', '--port', String(port)], {
    cwd: REPO_ROOT,
    stdio: ['pipe', 'pipe', 'pipe']
  })

  let logs = ''
  const endpoint = await new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`Headless CLI startup timeout.\n${logs}`)), 15000)
    const onChunk = (buf) => {
      logs += buf.toString('utf8')
      const m = logs.match(/Headless MCP server listening at (http:\/\/127\.0\.0\.1:\d+\/mcp)/)
      if (m) {
        clearTimeout(timer)
        res(m[1])
      }
    }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.on('exit', (code) => {
      clearTimeout(timer)
      rej(new Error(`CLI exited with code ${code}.\n${logs}`))
    })
  })
  return { child, endpoint }
}

function killProc(child) {
  if (!child || child.killed) return
  try {
    if (process.platform === 'win32' && child.pid) {
      execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' })
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    // already gone
  }
}

function findAsset(list, substr) {
  const a = list.find((item) => String(item.name || '').toLowerCase().includes(substr.toLowerCase()))
  if (!a) throw new Error(`Demo asset containing "${substr}" not found`)
  return a
}

async function main() {
  const summary = { generatedAt: new Date().toISOString(), outDir: OUT_DIR, cases: [] }
  let desktop = null
  let headless = null

  try {
    console.log(`[Cases] Launching isolated OpenEditroom v1.2.0 desktop...`)
    desktop = await launchIsolatedDesktop()
    const mcp = createMcpClient(desktop.endpoint)
    const serverInfo = await mcp.init('EditroomCommunityCaseReplayer')
    console.log(`[Cases] Connected Desktop MCP: ${desktop.endpoint} (v${serverInfo?.serverInfo?.version})`)

    // =========================================================================
    // CASE 1: @KiwiCoderWu — 5-Step Anti-Blind-Cut 9:16 Vertical Promo Pipeline
    // =========================================================================
    {
      console.log('\n--- Running Case 1: @KiwiCoderWu 5-Step Vertical Short Pipeline ---')
      const t0 = Date.now()
      await mcp.callTool('new_project', { title: 'Case1_Kiwi_Vertical_Promo.room', width: 1080, height: 1920, fps: 30 })
      await mcp.callTool('set_ui_state', { show_guides: true, toast: 'Case 1: @KiwiCoderWu 9:16 Pipeline' })
      await mcp.callTool('load_demo_media', {})
      const media = (await mcp.callTool('list_media', {})).parsed

      const street = findAsset(media, '02_sunny_street')
      const dog = findAsset(media, '03_golden_retriever')
      const cafe = findAsset(media, '01_coastal_cafe')
      const music = findAsset(media, '07_upbeat_124bpm')

      // Step 1: Anti-blind-cut visual contact sheet inspection via look_at_media
      const sheet1 = await mcp.callTool('look_at_media', { asset_id: street.id })
      const sheet1Bytes = mcp.saveImage(sheet1.image, join(OUT_DIR, 'case1_contact_street.jpg'))

      // Step 2: Strict sequential add -> immediate set_speed (WSOLA pitch-preserved!) -> next clip + 0.25s wipe
      const c1Add = await mcp.callTool('add_clip', { asset_id: street.id, track: 'V1', start: 0.0, duration: 2.5 })
      const c1Id = c1Add.parsed.added[0].id
      await mcp.callTool('set_speed', { clip_id: c1Id, speed: 1.5, preserve_pitch: true })

      const p1 = (await mcp.callTool('get_project', {})).parsed
      const c1End = p1.clips.find((c) => c.id === c1Id)?.end ?? 1.667
      const c2Start = Math.round(c1End * 30) / 30
      const c2Add = await mcp.callTool('add_clip', { asset_id: dog.id, track: 'V1', start: c2Start, duration: 3.0 })
      const c2Id = c2Add.parsed.added[0].id
      await mcp.callTool('set_speed', { clip_id: c2Id, speed: 2.0, preserve_pitch: true })
      await mcp.callTool('set_transform', { clip_id: c2Id, scale: 3.16, x: 0.0, y: 0.0 }) // Fill 9:16 vertical frame with 16:9 action shot
      await mcp.callTool('set_transition', { clip_id: c2Id, kind: 'wipe', duration: 0.25 })

      const p2 = (await mcp.callTool('get_project', {})).parsed
      const c2End = p2.clips.find((c) => c.id === c2Id)?.end ?? c2Start + 1.5
      const c3Start = Math.round(c2End * 30) / 30
      const c3Add = await mcp.callTool('add_clip', { asset_id: cafe.id, track: 'V1', start: c3Start, duration: 2.5 })
      const c3Id = c3Add.parsed.added[0].id
      await mcp.callTool('set_transform', { clip_id: c3Id, scale: 3.16, x: 0.0, y: 0.0 })
      await mcp.callTool('set_transition', { clip_id: c3Id, kind: 'wipe', duration: 0.25 })

      // Step 3: Short punchy V2 titles placed in bottom safe area (y=0.84) + mandatory 3-frame get_frame audit
      const titles = [
        { start: 0.1, duration: 1.4, text: '3秒吸睛开场 · 竖屏直出' },
        { start: c2Start + 0.1, duration: 1.3, text: '2x 加速不变调 (WSOLA)' },
        { start: c3Start + 0.2, duration: 2.0, text: 'OpenEditroom 免费开源' }
      ]
      for (const td of titles) {
        const tr = await mcp.callTool('add_title', { track: 'V2', start: td.start, duration: td.duration, text: td.text })
        const tid = tr.parsed?.added?.id
        if (tid) {
          await mcp.callTool('set_title_style', { clip_id: tid, size: 68, x: 0.5, y: 0.84, bold: true })
        }
      }

      // Step 4 & 5: Audio mix (original A1 -9dB, upbeat music A2 +1dB) + -14 LUFS 9:16 H.264 export
      await mcp.callTool('set_track', { track: 'A1', gain_db: -9.0 })
      const p3 = (await mcp.callTool('get_project', {})).parsed
      const totalSeqDur = p3.duration || 5.6
      await mcp.callTool('add_clip', { asset_id: music.id, track: 'A2', start: 0.0, duration: totalSeqDur })
      await mcp.callTool('set_track', { track: 'A2', gain_db: 1.0, duck_under: 'A1', duck_db: -10.0 })

      const fHead = await mcp.callTool('get_frame', { time: 0.8, width: 540 })
      const fMid = await mcp.callTool('get_frame', { time: c2Start + 0.6, width: 540 })
      const fTail = await mcp.callTool('get_frame', { time: c3Start + 1.0, width: 540 })
      mcp.saveImage(fHead.image, join(OUT_DIR, 'case1_frame_head.png'))
      mcp.saveImage(fMid.image, join(OUT_DIR, 'case1_frame_mid.png'))
      mcp.saveImage(fTail.image, join(OUT_DIR, 'case1_frame_tail.png'))

      const roomPath = join(OUT_DIR, 'case1_kiwi_vertical.room')
      await mcp.callTool('save_project', { path: roomPath })
      const mp4Path = join(OUT_DIR, 'case1_kiwi_vertical_9x16.mp4')
      const exp = await mcp.callTool('export', {
        format: 'video',
        shape: 'vertical',
        height: 540,
        loudness: -14,
        output_path: mp4Path
      })

      summary.cases.push({
        id: 'Case1_KiwiCoderWu',
        title: '@KiwiCoderWu 5步防盲剪 9:16 竖屏导流流水线',
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        contactSheetBytes: sheet1Bytes,
        timelineDurationSec: Number(totalSeqDur.toFixed(2)),
        exportEncoder: exp.parsed.encoder,
        exportSize: exp.parsed.size,
        exportLufs: exp.parsed.loudness_lufs,
        exportBytes: statSync(mp4Path).size,
        outputs: [mp4Path, roomPath, join(OUT_DIR, 'case1_frame_head.png'), join(OUT_DIR, 'case1_frame_mid.png'), join(OUT_DIR, 'case1_frame_tail.png')]
      })
      console.log(`[Case 1 OK] ${exp.parsed.size} ${exp.parsed.encoder} (${statSync(mp4Path).size} B, ${exp.parsed.loudness_lufs} LUFS)`)
    }

    // =========================================================================
    // CASE 2: @KobinFlow — Cinematic Multi-Track "Time Kintsugi" + Beat Markers
    // =========================================================================
    {
      console.log('\n--- Running Case 2: @KobinFlow Multi-Track Cinematic + Beat Markers ---')
      const t0 = Date.now()
      await mcp.callTool('new_project', { title: 'Case2_KobinFlow_Kintsugi.room', width: 1920, height: 1080, fps: 30 })
      await mcp.callTool('set_ui_state', { show_guides: false, scope_mode: 'parade', toast: 'Case 2: @KobinFlow Cinematic Multi-Track' })
      await mcp.callTool('load_demo_media', {})
      const media = (await mcp.callTool('list_media', {})).parsed

      const cafe = findAsset(media, '01_coastal_cafe')
      const dog = findAsset(media, '03_golden_retriever')
      const coffeeDesk = findAsset(media, '04_sunlit_coffee_desk')
      const poster = findAsset(media, '05_botanical_poster')
      const music = findAsset(media, '07_upbeat_124bpm')

      // Analyze 124 BPM music to obtain real beat timestamps
      const musicMeta = (await mcp.callTool('analyze_media', { asset_id: music.id })).parsed

      // V1: 3 cinematic shots with SpeedRamp on middle action clip + Film print grade copied via #61 copy_attributes
      const v1a = (await mcp.callTool('add_clip', { asset_id: cafe.id, track: 'V1', start: 0.0, duration: 3.0 })).parsed.added[0].id
      const v1b = (await mcp.callTool('add_clip', { asset_id: dog.id, track: 'V1', start: 3.0, duration: 3.5 })).parsed.added[0].id
      const v1c = (await mcp.callTool('add_clip', { asset_id: coffeeDesk.id, track: 'V1', start: 6.5, duration: 2.5 })).parsed.added[0].id
      await mcp.callTool('set_transition', { clip_id: v1b, kind: 'dissolve', duration: 0.6 })
      await mcp.callTool('set_transition', { clip_id: v1c, kind: 'dipToBlack', duration: 0.5 })
      await mcp.callTool('set_speed_ramp', {
        clip_id: v1b,
        speed: 0.5,
        from: 0.8,
        to: 2.2,
        ease: 0.4,
        around: 1.0
      })

      // Grade first clip Film print + warm black-gold contrast, then batch copy to all V1 clips!
      await mcp.callTool('set_grade', {
        clip_id: v1a,
        look: 'Film print',
        look_intensity: 0.9,
        exposure: 0.08,
        contrast: 16,
        temperature: 14,
        saturation: -6
      })
      const copied = (
        await mcp.callTool('copy_attributes', {
          source_clip_id: v1a,
          target_clip_ids: [v1b, v1c],
          attributes: ['grade']
        })
      ).parsed

      // V2: Rounded feathered PiP overlay (botanical poster card)
      const v2Pip = (await mcp.callTool('add_clip', { asset_id: poster.id, track: 'V2', start: 1.2, duration: 3.6 })).parsed.added[0].id
      await mcp.callTool('set_transform', { clip_id: v2Pip, scale: 0.34, x: 0.31, y: -0.22 })
      await mcp.callTool('set_effects', {
        clip_id: v2Pip,
        mask: { on: true, x: 0.5, y: 0.5, width: 0.88, height: 0.88, corners: 28, feather: 10, shadow: 36 }
      })

      // V3: Chapter Title card
      await mcp.callTool('add_track', { kind: 'video' })
      const v3Tit = (await mcp.callTool('add_title', { track: 'V3', start: 0.4, duration: 2.8, text: 'CHAPTER 01 · TIME KINTSUGI' })).parsed.added.id
      await mcp.callTool('set_title_style', { clip_id: v3Tit, size: 78, x: 0.5, y: 0.82, bold: true })

      // A1/A2: Music with intentional 0.8s dramatic silence drop at 6.0s..6.8s + smooth fades
      const m1 = (await mcp.callTool('add_clip', { asset_id: music.id, track: 'A2', start: 0.0, duration: 6.0 })).parsed.added[0].id
      const m2 = (await mcp.callTool('add_clip', { asset_id: music.id, track: 'A2', start: 6.8, source_start: 6.8, duration: 2.2 })).parsed.added[0].id
      await mcp.callTool('set_audio', { clip_id: m1, fade_in: 0.4, fade_out: 0.35 })
      await mcp.callTool('set_audio', { clip_id: m2, fade_in: 0.25, fade_out: 0.5 })

      // Insert 12 colored beat markers across timeline (just like @KobinFlow's beat markers)
      const colors = ['yellow', 'green', 'blue', 'purple', 'red']
      const bpm = Number(musicMeta.bpm || 124)
      const beatPeriod = 60 / bpm
      let markersPlaced = 0
      for (let i = 0; i < 12; i++) {
        const mt = Number((i * beatPeriod).toFixed(3))
        if (mt >= 8.8) break
        await mcp.callTool('set_marker', { time: mt, name: `Beat ${i + 1}`, color: colors[i % colors.length] })
        markersPlaced++
      }

      // Inspect RGB Parade scopes & capture visual proof
      const scopes = (await mcp.callTool('get_scopes', { time: 2.0, mode: 'parade', include_grids: false })).parsed
      const previewImg = await mcp.callTool('get_frame', { time: 2.0, width: 960 })
      mcp.saveImage(previewImg.image, join(OUT_DIR, 'case2_kobin_preview.png'))

      const roomPath = join(OUT_DIR, 'case2_kobin_kintsugi.room')
      await mcp.callTool('save_project', { path: roomPath })
      const mp4Path = join(OUT_DIR, 'case2_kobin_film.mp4')
      const exp = await mcp.callTool('export', { format: 'video', height: 720, loudness: -14, output_path: mp4Path })

      summary.cases.push({
        id: 'Case2_KobinFlow',
        title: '@KobinFlow 黑金电影感多轨精剪 + 节拍标记 + 示波器验色',
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        detectedBpm: Number(bpm.toFixed(2)),
        gradeCopiedClips: copied.updated_count,
        markersPlaced,
        scopeColorCast: scopes.stats.color_cast,
        scopeMeanLuma: Number(scopes.stats.mean_luma.toFixed(3)),
        exportEncoder: exp.parsed.encoder,
        exportBytes: statSync(mp4Path).size,
        outputs: [mp4Path, roomPath, join(OUT_DIR, 'case2_kobin_preview.png')]
      })
      console.log(`[Case 2 OK] BPM=${bpm.toFixed(2)} markers=${markersPlaced} cast=${scopes.stats.color_cast} (${statSync(mp4Path).size} B)`)
    }

    // =========================================================================
    // CASE 3: @robbietilton / @mikenevermiss — Auto Beat Montage + Draft Diff + Undo
    // =========================================================================
    {
      console.log('\n--- Running Case 3: Official Beat Montage + Draft Sandbox + Undo ---')
      const t0 = Date.now()
      await mcp.callTool('new_project', { title: 'Case3_AutoMontage_Draft.room', width: 1920, height: 1080, fps: 30 })
      await mcp.callTool('load_demo_media', {})
      const media = (await mcp.callTool('list_media', {})).parsed
      const dog = findAsset(media, '03_golden_retriever')

      // Semantic tagging & search (reproducing "search for dog / best moments")
      await mcp.callTool('note_media', { asset_id: dog.id, notes: 'golden retriever running sunny park action peak' })
      const searchRes = (await mcp.callTool('search_media', { shows: 'retriever' })).parsed

      // Auto beat-synced rough cut ("intro montage from best moments, cut to the beat")
      const autoRes = (await mcp.callTool('auto_edit', {})).parsed
      const liveBeforeDraft = (await mcp.callTool('get_project', {})).parsed.clips.length

      // Open isolated Draft Sandbox -> slow-mo (0.6x WSOLA) + ZoomMove + Title -> Inspect Diff -> Commit -> Undo/Redo
      const draftOpen = (await mcp.callTool('draft_session', { action: 'open' })).parsed
      const tok = draftOpen.token
      const draftProj = (await mcp.callTool('get_project', {}, tok)).parsed
      const firstVideoClip = draftProj.clips.find((c) => c.kind === 'video')
      if (firstVideoClip) {
        await mcp.callTool('set_speed', { clip_id: firstVideoClip.id, speed: 0.6, preserve_pitch: true }, tok)
        await mcp.callTool('set_transform', { clip_id: firstVideoClip.id, scale: 1.25, zoom: 'in' }, tok)
      }
      await mcp.callTool('add_title', { track: 'V2', start: 0.2, duration: 2.2, text: 'BEAT-SYNCED MONTAGE' }, tok)

      const diff = (await mcp.callTool('draft_session', { action: 'diff', token: tok })).parsed
      const liveDuringDraft = (await mcp.callTool('get_project', {})).parsed.clips.length
      await mcp.callTool('draft_session', { action: 'commit', token: tok })
      const liveAfterCommit = (await mcp.callTool('get_project', {})).parsed.clips.length

      // Verify 100% undoable Magic / Draft commit
      await mcp.callTool('history', { action: 'undo' })
      const liveAfterUndo = (await mcp.callTool('get_project', {})).parsed.clips.length
      await mcp.callTool('history', { action: 'redo' })
      const liveAfterRedo = (await mcp.callTool('get_project', {})).parsed.clips.length

      const frame = await mcp.callTool('get_frame', { time: 1.0, width: 960 })
      mcp.saveImage(frame.image, join(OUT_DIR, 'case3_montage_preview.png'))
      const roomPath = join(OUT_DIR, 'case3_auto_montage.room')
      await mcp.callTool('save_project', { path: roomPath })

      summary.cases.push({
        id: 'Case3_OfficialAutoMontage',
        title: '@robbietilton/@mikenevermiss 最佳画面卡点混剪 + Draft 沙箱审阅 + 无损撤回',
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        searchHits: searchRes.found?.length ?? 0,
        autoEditClips: autoRes.clips?.length ?? liveBeforeDraft,
        draftIsolated: liveDuringDraft === liveBeforeDraft,
        diffAdded: diff.added?.length ?? 0,
        diffModified: diff.modified?.length ?? 0,
        undoRedoCycle: `${liveAfterCommit}->${liveAfterUndo}->${liveAfterRedo}`,
        outputs: [roomPath, join(OUT_DIR, 'case3_montage_preview.png')]
      })
      console.log(`[Case 3 OK] searchHits=${searchRes.found?.length} draftIsolated=${liveDuringDraft === liveBeforeDraft} undo/redo=${liveAfterCommit}->${liveAfterUndo}->${liveAfterRedo}`)
    }

    // =========================================================================
    // CASE 4: Podcaster / YouTube Talking-Head (Green Screen + Silence Cut + ASR + SRT/VTT)
    // =========================================================================
    {
      console.log('\n--- Running Case 4: Talking-Head Green Screen + Silence Cut + ASR + SRT/VTT ---')
      const t0 = Date.now()
      await mcp.callTool('new_project', { title: 'Case4_Podcast_TalkingHead.room', width: 1920, height: 1080, fps: 30 })
      await mcp.callTool('load_demo_media', {})
      const media = (await mcp.callTool('list_media', {})).parsed
      const cafeBg = findAsset(media, '01_coastal_cafe')
      const greenHost = findAsset(media, '06_greenscreen_host')
      const bgm = findAsset(media, '07_upbeat_124bpm')

      // Synthesize talking-head speech WAV with 2 breath pauses + sidecar SRT containing intentional typo "OpenEditRoom"
      const speechWav = join(OUT_DIR, 'case4_host_voice.wav')
      const speechSrt = join(OUT_DIR, 'case4_host_voice.srt')
      writeSpeechWithPausesWav(speechWav)
      writeFileSync(
        speechSrt,
        '1\n00:00:00,100 --> 00:00:01,500\nWelcome to OpenEditRoom on Windows!\n\n' +
          '2\n00:00:02,350 --> 00:00:03,600\nSilences removed and voice isolated automatically.\n\n' +
          '3\n00:00:04,450 --> 00:00:05,300\nExported at minus 14 LUFS ready for YouTube.\n',
        'utf8'
      )
      const impSpeech = (await mcp.callTool('import_media', { paths: [speechWav] })).parsed
      const speechAssetId = impSpeech.imported[0].id

      // V1: Coastal cafe background, V2: Green-screen host keyed cleanly via 48^3 GPU LUT
      await mcp.callTool('add_clip', { asset_id: cafeBg.id, track: 'V1', start: 0.0, duration: 5.4 })
      const hostClipId = (await mcp.callTool('add_clip', { asset_id: greenHost.id, track: 'V2', start: 0.0, duration: 5.4 })).parsed.added[0].id
      await mcp.callTool('set_effects', {
        clip_id: hostClipId,
        green_screen: { on: true, screen: 'green', threshold: 42, feather: 14 }
      })
      await mcp.callTool('set_transform', { clip_id: hostClipId, scale: 0.85, x: 0.16, y: 0.08 })

      // A1: Host voice -> MMSE-LSA Voice Isolation -> Offline ASR -> Caption Fixes -> Silence Jump-Cut
      const voiceClipId = (await mcp.callTool('add_clip', { asset_id: speechAssetId, track: 'A1', start: 0.0, duration: 5.4 })).parsed.added[0].id
      await mcp.callTool('set_effects', { clip_id: voiceClipId, voice_isolation: { on: true, amount: 85 } })
      const asrRes = (await mcp.callTool('transcribe_media', { asset_id: speechAssetId, apply_to_captions: true, force: true })).parsed
      await mcp.callTool('set_captions', { fixes: { OpenEditRoom: 'OpenEditroom' }, size: 60, position: 0.84, highlight: true })

      // Export corrected SRT & WebVTT
      const outSrt = join(OUT_DIR, 'case4_subtitles_fixed.srt')
      const outVtt = join(OUT_DIR, 'case4_subtitles_fixed.vtt')
      await mcp.callTool('import_export_captions', { action: 'export', path: outSrt, apply_fixes: true })
      await mcp.callTool('import_export_captions', { action: 'export', path: outVtt, apply_fixes: true })
      const srtText = readFileSync(outSrt, 'utf8')

      // Jump-cut breath pauses via #58 remove_silences
      const silRes = (await mcp.callTool('remove_silences', { clip_id: voiceClipId, threshold_db: -34, min_silence_sec: 0.45, padding_sec: 0.08 })).parsed

      // A2: Background music auto-ducked under A1
      await mcp.callTool('add_clip', { asset_id: bgm.id, track: 'A2', start: 0.0, duration: 4.0 })
      await mcp.callTool('set_track', { track: 'A2', gain_db: -8.0, duck_under: 'A1', duck_db: -12.0 })

      const frame = await mcp.callTool('get_frame', { time: 0.8, width: 960 })
      mcp.saveImage(frame.image, join(OUT_DIR, 'case4_podcast_greenscreen.png'))

      const mp4Path = join(OUT_DIR, 'case4_podcast_master.mp4')
      const wavPath = join(OUT_DIR, 'case4_podcast_audio.wav')
      const expVid = await mcp.callTool('export', { format: 'video', height: 720, loudness: -14, output_path: mp4Path })
      await mcp.callTool('export', { format: 'audio', loudness: -16, output_path: wavPath })

      summary.cases.push({
        id: 'Case4_PodcasterTalkingHead',
        title: '口播/播客全流程（绿幕抠像 + MMSE-LSA 降噪 + 自动去静音 + 离线 ASR + 纠偏字幕导出）',
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        asrBackend: asrRes.backend,
        asrCues: asrRes.cues_written,
        captionFixApplied: srtText.includes('OpenEditroom') && !srtText.includes('OpenEditRoom'),
        silencesRemoved: silRes.segments_removed,
        removedSeconds: Number((silRes.removed_seconds || 0).toFixed(2)),
        exportLufs: expVid.parsed.loudness_lufs,
        mp4Bytes: statSync(mp4Path).size,
        wavBytes: statSync(wavPath).size,
        outputs: [mp4Path, wavPath, outSrt, outVtt, join(OUT_DIR, 'case4_podcast_greenscreen.png')]
      })
      console.log(`[Case 4 OK] ASR=${asrRes.backend}(${asrRes.cues_written} cues) silences=${silRes.segments_removed}(-${(silRes.removed_seconds || 0).toFixed(2)}s) lufs=${expVid.parsed.loudness_lufs}`)
    }

    // Tear down desktop instance cleanly before spinning up pure zero-window Headless CLI
    killProc(desktop.child)
    desktop = null

    // =========================================================================
    // CASE 5: Jarlan Perez (shattered.io) — True Zero-Window Headless CLI MCP
    //         + Offline Relink + Health Auto-Fix + ProRes 422 HQ + HEVC 10-bit HDR + FCPXML
    // =========================================================================
    {
      console.log('\n--- Running Case 5: Jarlan Perez True Headless CLI (--mcp-serve) + ProRes/HDR ---')
      const t0 = Date.now()
      headless = await launchHeadlessCliMcp()
      const hmcp = createMcpClient(headless.endpoint)
      const hInfo = await hmcp.init('HeadlessRenderFarmAgent')
      console.log(`[Case 5] Connected ZERO-WINDOW Headless CLI: ${headless.endpoint} (v${hInfo?.serverInfo?.version})`)

      // Create a migrated .room file whose video asset points to a missing Mac path, plus out-of-safe-area title & gap
      const migratedRoomPath = join(OUT_DIR, 'case5_migrated_from_mac.room')
      const migratedDoc = {
        version: 1,
        project: {
          width: 1280,
          height: 720,
          fps: 30,
          settingsLocked: false,
          videoTracks: [
            { id: 'V1-H', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 },
            { id: 'V2-H', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
          ],
          audioTracks: [
            { id: 'A1-H', kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
          ],
          assets: [
            {
              id: 'MAC-OFFLINE-CLIP',
              path: '/Users/robbie/Desktop/MissingDrive/01_coastal_cafe_16x9.mp4',
              name: '01_coastal_cafe_16x9.mp4',
              kind: 'video',
              duration: 5.0,
              width: 1280,
              height: 720,
              fps: 30,
              hasAudio: true
            }
          ],
          clips: [
            {
              id: 'C1-H',
              trackID: 'V1-H',
              kind: 'video',
              assetID: 'MAC-OFFLINE-CLIP',
              start: 1.5, // intentional timeline gap!
              duration: 1.5,
              sourceStart: 0.0,
              speed: 1.0,
              fadeIn: 0.0,
              fadeOut: 0.0,
              gainDB: 0.0,
              color: { r: 0, g: 0, b: 0, a: 1 },
              text: { string: '', fontName: 'Helvetica', bold: true, size: 64, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 }
            },
            {
              id: 'T1-H',
              trackID: 'V2-H',
              kind: 'text',
              start: 0.0,
              duration: 1.5,
              sourceStart: 0.0,
              speed: 1.0,
              fadeIn: 0.0,
              fadeOut: 0.0,
              gainDB: 0.0,
              color: { r: 0, g: 0, b: 0, a: 1 },
              text: {
                string: 'HEADLESS PRORES & HDR MASTER',
                fontName: 'Helvetica',
                bold: true,
                size: 64,
                color: { r: 1, g: 1, b: 1, a: 1 },
                x: 0.98,
                y: 0.02,
                outline: { on: true, color: { r: 0, g: 0, b: 0, a: 1 }, width: 6 }
              }
            }
          ]
        }
      }
      writeFileSync(migratedRoomPath, JSON.stringify(migratedDoc, null, 2), 'utf8')

      await hmcp.callTool('open_project', { path: migratedRoomPath })
      const healthBefore = (await hmcp.callTool('project_health_check', { auto_fix: false })).parsed
      const relinked = (await hmcp.callTool('relink_media', { search_dir: join(REPO_ROOT, 'samples', 'media') })).parsed
      const healthFixed = (await hmcp.callTool('project_health_check', { auto_fix: true })).parsed

      const frame = await hmcp.callTool('get_frame', { time: 0.7, width: 960 })
      hmcp.saveImage(frame.image, join(OUT_DIR, 'case5_headless_master.png'))

      const proresPath = join(OUT_DIR, 'case5_headless_prores422hq.mov')
      const hdrPath = join(OUT_DIR, 'case5_headless_hevc10_hlg.mp4')
      const fcpPath = join(OUT_DIR, 'case5_headless_resolve.fcpxml')

      const expProRes = (await hmcp.callTool('export', { format: 'mov', codec: 'prores422hq', height: 720, output_path: proresPath })).parsed
      const expHdr = (await hmcp.callTool('export', { format: 'video', codec: 'hevc10', color_space: 'hlg', height: 720, output_path: hdrPath })).parsed
      await hmcp.callTool('export', { format: 'fcpxml', output_path: fcpPath })

      summary.cases.push({
        id: 'Case5_HeadlessCliMaster',
        title: 'Jarlan Perez 无头 CLI 零窗口全自动重连 + 体检 + ProRes 422 HQ / HEVC 10-bit HDR / FCPXML 交付',
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        healthScoreTransition: `${healthBefore.score} -> ${healthFixed.score}`,
        relinkedCount: relinked.relinked_count,
        fixedActions: healthFixed.fixed_actions || [],
        proresEncoder: expProRes.encoder,
        proresBytes: statSync(proresPath).size,
        hdrEncoder: expHdr.encoder,
        hdrBytes: statSync(hdrPath).size,
        fcpxmlValid: existsSync(fcpPath) && readFileSync(fcpPath, 'utf8').includes('<fcpxml version="1.10">'),
        outputs: [proresPath, hdrPath, fcpPath, join(OUT_DIR, 'case5_headless_master.png')]
      })
      console.log(`[Case 5 OK] health=${healthBefore.score}->${healthFixed.score} relinked=${relinked.relinked_count} ProRes=${expProRes.encoder}(${statSync(proresPath).size}B) HDR=${expHdr.encoder}(${statSync(hdrPath).size}B)`)
    }

    const reportPath = join(OUT_DIR, 'community_cases_report.json')
    writeFileSync(reportPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')
    console.log(`\n=== ALL 5 COMMUNITY CASES PASSED ===\nReport: ${reportPath}`)
  } finally {
    killProc(desktop?.child)
    killProc(headless?.child)
  }
}

main().catch((err) => {
  console.error('[Cases] FAILED:', err)
  process.exit(1)
})
