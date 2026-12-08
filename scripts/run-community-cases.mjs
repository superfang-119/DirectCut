#!/usr/bin/env node
/**
 * DirectCut v1.8.0 — Real-World Community Cases Runner
 *
 * Reproduces 5 real workflows collected from the community
 * directly against DirectCut's live Streamable HTTP MCP endpoints:
 *   Case 1 (@KiwiCoderWu): 5-step anti-blind-cut 9:16 vertical short pipeline
 *   Case 2 (@KobinFlow):   Multi-track cinematic "Time Kintsugi" style edit + 12 beat markers + scopes
 *   Case 3 (@robbietilton / @mikenevermiss): Beat-synced auto montage + Draft sandbox diff/commit + undo
 *   Case 4 (YouTube/Podcaster): Green-screen host + MMSE-LSA voice isolation + silence jump-cut + offline ASR + SRT/VTT
 *   Case 5 (Jarlan Perez @ shattered.io): True zero-window Headless CLI (--mcp-serve) + health/relink + ProRes 422 HQ + HEVC 10-bit HDR + FCPXML
 *
 * Options:
 *   --out <dir>         Output directory for rendered videos, contact sheets, frames & report
 *   --assets-dir <dir>  Optional directory of AI-generated community-matched assets
 *                       (videos/, keyframes/, overlays/, audio/). Falls back to samples/media/.
 */

import { spawn, execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')
const CLI_EXE = join(REPO_ROOT, 'native', 'build', 'cli', 'Release', 'directcut-cli.exe')
const BUILTIN_BGM = join(REPO_ROOT, 'samples', 'media', '07_upbeat_124bpm_demo.m4a')

const outArgIdx = process.argv.indexOf('--out')
const OUT_DIR =
  outArgIdx >= 0 && process.argv[outArgIdx + 1]
    ? resolve(process.argv[outArgIdx + 1])
    : resolve(
        'C:/Users/admin/.gemini/antigravity/brain/ad484bfc-ffa4-48a9-ad10-a3aad1376544/scratch/community_cases_out'
      )

const assetsArgIdx = process.argv.indexOf('--assets-dir')
const ASSETS_DIR =
  assetsArgIdx >= 0 && process.argv[assetsArgIdx + 1] ? resolve(process.argv[assetsArgIdx + 1]) : ''
const USE_AI_ASSETS = Boolean(ASSETS_DIR && existsSync(ASSETS_DIR))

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
  const env = {
    ...process.env,
    DIRECTCUT_MCP_PORT: String(port),
    DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
    DIRECTCUT_NO_QUIT_PROMPT: '1'
  }
  delete env.OPENEDITROOM_MCP_PORT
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
  if (!a) throw new Error(`Asset containing "${substr}" not found in [${list.map((i) => i.name).join(', ')}]`)
  return a
}

function requireAiFile(...segments) {
  const p = join(ASSETS_DIR, ...segments)
  if (!existsSync(p)) throw new Error(`Expected AI asset not found: ${p}`)
  return p
}

async function main() {
  const summary = {
    generatedAt: new Date().toISOString(),
    assetMode: USE_AI_ASSETS ? 'ai_generated_community_matched' : 'builtin_demo_media',
    assetsDir: USE_AI_ASSETS ? ASSETS_DIR : join(REPO_ROOT, 'samples', 'media'),
    outDir: OUT_DIR,
    cases: []
  }
  let desktop = null
  let headless = null

  try {
    console.log(`[Cases] Mode=${summary.assetMode} | Out=${OUT_DIR}`)
    console.log(`[Cases] Launching isolated DirectCut desktop...`)
    desktop = await launchIsolatedDesktop()
    const mcp = createMcpClient(desktop.endpoint)
    const serverInfo = await mcp.init('DirectCutCommunityCaseReplayer')
    console.log(
      `[Cases] Connected Desktop MCP: ${desktop.endpoint} (${serverInfo?.serverInfo?.name || 'DirectCut'} v${serverInfo?.serverInfo?.version})`
    )

    // =========================================================================
    // CASE 1: @KiwiCoderWu — 5-Step Anti-Blind-Cut 9:16 Vertical Promo Pipeline
    // =========================================================================
    {
      console.log('\n--- Running Case 1: @KiwiCoderWu 5-Step Vertical Short Pipeline ---')
      const t0 = Date.now()
      await mcp.callTool('new_project', { title: 'Case1_Kiwi_Vertical_Promo.room', width: 1080, height: 1920, fps: 30 })
      await mcp.callTool('set_ui_state', { show_guides: true, toast: 'Case 1: @KiwiCoderWu 9:16 Pipeline' })

      if (USE_AI_ASSETS) {
        const g1Path = requireAiFile('videos', 'case1_game_slice_01_9x16.mp4')
        const g2Path = requireAiFile('videos', 'case1_game_slice_02_9x16.mp4')
        const voPath = requireAiFile('audio', 'case1_kiwi_vo_zh.wav')
        await mcp.callTool('import_media', { paths: [g1Path, g2Path, voPath, BUILTIN_BGM] })
        const media = (await mcp.callTool('list_media', {})).parsed

        const g1 = findAsset(media, 'case1_game_slice_01')
        const g2 = findAsset(media, 'case1_game_slice_02')
        const vo = findAsset(media, 'case1_kiwi_vo_zh')
        const music = findAsset(media, '07_upbeat_124bpm')

        // Step 1: Anti-blind-cut visual contact sheet inspection on both native 9:16 gameplay clips
        const sheet1 = await mcp.callTool('look_at_media', { asset_id: g1.id })
        const sheet1Bytes = mcp.saveImage(sheet1.image, join(OUT_DIR, 'case1_contact_game1.jpg'))
        const sheet2 = await mcp.callTool('look_at_media', { asset_id: g2.id })
        mcp.saveImage(sheet2.image, join(OUT_DIR, 'case1_contact_game2.jpg'))

        // Step 2: Sequential add -> immediate set_speed (WSOLA!) -> read real end -> next clip + wipe
        const g1Dur = Math.min(4.8, Number(g1.duration || 4.8))
        const g2Dur = Math.min(4.8, Number(g2.duration || 4.8))
        const voDur = Number(vo.duration || 6.0)

        const c1Add = await mcp.callTool('add_clip', { asset_id: g1.id, track: 'V1', start: 0.0, duration: g1Dur })
        const c1Id = c1Add.parsed.added.find((c) => String(c.track || '').startsWith('V'))?.id || c1Add.parsed.added[0].id
        await mcp.callTool('set_speed', { clip_id: c1Id, speed: 1.25, preserve_pitch: true })

        const p1 = (await mcp.callTool('get_project', {})).parsed
        const c1End = p1.clips.find((c) => c.id === c1Id)?.end ?? g1Dur / 1.25
        const c2Start = Math.round(c1End * 30) / 30

        const c2Add = await mcp.callTool('add_clip', { asset_id: g2.id, track: 'V1', start: c2Start, duration: g2Dur })
        const c2Id = c2Add.parsed.added.find((c) => String(c.track || '').startsWith('V'))?.id || c2Add.parsed.added[0].id
        await mcp.callTool('set_speed', { clip_id: c2Id, speed: 1.65, preserve_pitch: true })
        await mcp.callTool('set_transition', { clip_id: c2Id, kind: 'wipe', duration: 0.25 })

        // Ensure timeline covers full Chinese voiceover without cutting off the final word
        let pCur = (await mcp.callTool('get_project', {})).parsed
        let c2End = pCur.clips.find((c) => c.id === c2Id)?.end ?? c2Start + 2.9
        if (c2End < voDur + 0.3) {
          const padStart = Math.round(c2End * 30) / 30
          const needDur = Math.min(g1Dur, Math.max(1.0, voDur + 0.35 - padStart))
          const c3Add = await mcp.callTool('add_clip', { asset_id: g1.id, track: 'V1', start: padStart, duration: needDur })
          const c3Id = c3Add.parsed.added.find((c) => String(c.track || '').startsWith('V'))?.id || c3Add.parsed.added[0].id
          await mcp.callTool('set_transition', { clip_id: c3Id, kind: 'wipe', duration: 0.2 })
          pCur = (await mcp.callTool('get_project', {})).parsed
        }
        const totalSeqDur = Math.max(pCur.duration || 6.8, voDur + 0.2)

        // Step 3: Punchy V2 titles inside 9:16 bottom safe area (y=0.84)
        const titles = [
          { start: 0.15, duration: Math.max(1.5, c2Start - 0.35), text: '顺手切瓜瓜 · 摸鱼超解压' },
          { start: c2Start + 0.15, duration: Math.max(1.6, totalSeqDur - c2Start - 1.7), text: '连切爆汁 · 1.65x 变速不变调' },
          { start: Math.max(c2Start + 1.8, totalSeqDur - 1.55), duration: 1.45, text: 'OpenEditroom 免费开源自动剪' }
        ]
        for (const td of titles) {
          if (td.duration <= 0.3) continue
          const tr = await mcp.callTool('add_title', { track: 'V2', start: td.start, duration: td.duration, text: td.text })
          const tid = tr.parsed?.added?.id
          if (tid) {
            await mcp.callTool('set_title_style', { clip_id: tid, size: 64, x: 0.5, y: 0.84, bold: true })
          }
        }

        // Step 4 & 5: Exact @KiwiCoderWu 3-track audio mix
        // A1 (game SFX): -9dB, A2 (energetic Chinese VO): +2dB, A3 (124 BPM BGM): -8dB ducked under A2
        await mcp.callTool('set_track', { track: 'A1', gain_db: -9.0 })
        await mcp.callTool('add_clip', { asset_id: vo.id, track: 'A2', start: 0.1, duration: voDur })
        await mcp.callTool('set_track', { track: 'A2', gain_db: 2.0 })
        await mcp.callTool('add_track', { kind: 'audio' })
        await mcp.callTool('add_clip', { asset_id: music.id, track: 'A3', start: 0.0, duration: totalSeqDur })
        await mcp.callTool('set_track', { track: 'A3', gain_db: -8.0, duck_under: 'A2', duck_db: -10.0 })

        // Mandatory 3-frame head/mid/tail visual audit
        const fHead = await mcp.callTool('get_frame', { time: 0.9, width: 540 })
        const fMid = await mcp.callTool('get_frame', { time: c2Start + 0.8, width: 540 })
        const fTail = await mcp.callTool('get_frame', { time: Math.max(0.5, totalSeqDur - 0.7), width: 540 })
        mcp.saveImage(fHead.image, join(OUT_DIR, 'case1_frame_head.png'))
        mcp.saveImage(fMid.image, join(OUT_DIR, 'case1_frame_mid.png'))
        mcp.saveImage(fTail.image, join(OUT_DIR, 'case1_frame_tail.png'))

        const roomPath = join(OUT_DIR, 'case1_kiwi_vertical.room')
        await mcp.callTool('save_project', { path: roomPath })
        const mp4Path = join(OUT_DIR, 'case1_kiwi_vertical_9x16.mp4')
        const exp = await mcp.callTool('export', {
          format: 'video',
          shape: 'vertical',
          height: 1080,
          loudness: -14,
          output_path: mp4Path
        })

        summary.cases.push({
          id: 'Case1_KiwiCoderWu',
          title: '@KiwiCoderWu 5步防盲剪 9:16 竖屏小游戏买量（AI 原生竖屏切瓜 + 中文配音）',
          elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
          contactSheetBytes: sheet1Bytes,
          voiceoverDurationSec: Number(voDur.toFixed(2)),
          timelineDurationSec: Number(totalSeqDur.toFixed(2)),
          exportEncoder: exp.parsed.encoder,
          exportSize: exp.parsed.size,
          exportLufs: exp.parsed.loudness_lufs,
          exportBytes: statSync(mp4Path).size,
          outputs: [
            mp4Path,
            roomPath,
            join(OUT_DIR, 'case1_contact_game1.jpg'),
            join(OUT_DIR, 'case1_frame_head.png'),
            join(OUT_DIR, 'case1_frame_mid.png'),
            join(OUT_DIR, 'case1_frame_tail.png')
          ]
        })
        console.log(`[Case 1 OK] ${exp.parsed.size} ${exp.parsed.encoder} (${statSync(mp4Path).size} B, ${exp.parsed.loudness_lufs} LUFS)`)
      } else {
        await mcp.callTool('load_demo_media', {})
        const media = (await mcp.callTool('list_media', {})).parsed

        const street = findAsset(media, '02_sunny_street')
        const dog = findAsset(media, '03_golden_retriever')
        const cafe = findAsset(media, '01_coastal_cafe')
        const music = findAsset(media, '07_upbeat_124bpm')

        const sheet1 = await mcp.callTool('look_at_media', { asset_id: street.id })
        const sheet1Bytes = mcp.saveImage(sheet1.image, join(OUT_DIR, 'case1_contact_street.jpg'))

        const c1Add = await mcp.callTool('add_clip', { asset_id: street.id, track: 'V1', start: 0.0, duration: 2.5 })
        const c1Id = c1Add.parsed.added[0].id
        await mcp.callTool('set_speed', { clip_id: c1Id, speed: 1.5, preserve_pitch: true })

        const p1 = (await mcp.callTool('get_project', {})).parsed
        const c1End = p1.clips.find((c) => c.id === c1Id)?.end ?? 1.667
        const c2Start = Math.round(c1End * 30) / 30
        const c2Add = await mcp.callTool('add_clip', { asset_id: dog.id, track: 'V1', start: c2Start, duration: 3.0 })
        const c2Id = c2Add.parsed.added[0].id
        await mcp.callTool('set_speed', { clip_id: c2Id, speed: 2.0, preserve_pitch: true })
        await mcp.callTool('set_transform', { clip_id: c2Id, scale: 3.16, x: 0.0, y: 0.0 })
        await mcp.callTool('set_transition', { clip_id: c2Id, kind: 'wipe', duration: 0.25 })

        const p2 = (await mcp.callTool('get_project', {})).parsed
        const c2End = p2.clips.find((c) => c.id === c2Id)?.end ?? c2Start + 1.5
        const c3Start = Math.round(c2End * 30) / 30
        const c3Add = await mcp.callTool('add_clip', { asset_id: cafe.id, track: 'V1', start: c3Start, duration: 2.5 })
        const c3Id = c3Add.parsed.added[0].id
        await mcp.callTool('set_transform', { clip_id: c3Id, scale: 3.16, x: 0.0, y: 0.0 })
        await mcp.callTool('set_transition', { clip_id: c3Id, kind: 'wipe', duration: 0.25 })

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
    }

    // =========================================================================
    // CASE 2: @KobinFlow — Cinematic Multi-Track "Time Kintsugi" + Beat Markers
    // =========================================================================
    {
      console.log('\n--- Running Case 2: @KobinFlow Multi-Track Cinematic + Beat Markers ---')
      const t0 = Date.now()
      await mcp.callTool('new_project', { title: 'Case2_KobinFlow_Kintsugi.room', width: 1920, height: 1080, fps: 30 })
      await mcp.callTool('set_ui_state', { show_guides: false, scope_mode: 'parade', toast: 'Case 2: @KobinFlow Time Kintsugi' })

      let shotA, shotB, shotC, overlayAsset, music
      if (USE_AI_ASSETS) {
        const k1 = requireAiFile('videos', 'case2_kintsugi_gold_16x9.mp4')
        const k2 = requireAiFile('videos', 'case2_watch_gears_16x9.mp4')
        const k3 = requireAiFile('videos', 'case2_gold_foil_16x9.mp4')
        const ov = requireAiFile('overlays', 'case2_kintsugi_frame_overlay.png')
        await mcp.callTool('import_media', { paths: [k1, k2, k3, ov, BUILTIN_BGM] })
        const media = (await mcp.callTool('list_media', {})).parsed
        shotA = findAsset(media, 'case2_kintsugi_gold')
        shotB = findAsset(media, 'case2_watch_gears')
        shotC = findAsset(media, 'case2_gold_foil')
        overlayAsset = findAsset(media, 'case2_kintsugi_frame_overlay')
        music = findAsset(media, '07_upbeat_124bpm')
      } else {
        await mcp.callTool('load_demo_media', {})
        const media = (await mcp.callTool('list_media', {})).parsed
        shotA = findAsset(media, '01_coastal_cafe')
        shotB = findAsset(media, '03_golden_retriever')
        shotC = findAsset(media, '04_sunlit_coffee_desk')
        overlayAsset = findAsset(media, '05_botanical_poster')
        music = findAsset(media, '07_upbeat_124bpm')
      }

      const musicMeta = (await mcp.callTool('analyze_media', { asset_id: music.id })).parsed

      const dA = USE_AI_ASSETS ? 3.5 : 3.0
      const dB = USE_AI_ASSETS ? 4.2 : 3.5
      const dC = USE_AI_ASSETS ? 3.3 : 2.5

      const v1a = (await mcp.callTool('add_clip', { asset_id: shotA.id, track: 'V1', start: 0.0, duration: dA })).parsed.added[0].id
      const v1b = (await mcp.callTool('add_clip', { asset_id: shotB.id, track: 'V1', start: dA, duration: dB })).parsed.added[0].id
      const v1c = (await mcp.callTool('add_clip', { asset_id: shotC.id, track: 'V1', start: dA + dB, duration: dC })).parsed.added[0].id
      if (USE_AI_ASSETS) {
        for (const vid of [v1a, v1b, v1c]) {
          await mcp.callTool('set_transform', { clip_id: vid, scale: 1.02, x: 0.0, y: 0.0 })
        }
      }
      await mcp.callTool('set_transition', { clip_id: v1b, kind: 'dissolve', duration: 0.6 })
      await mcp.callTool('set_transition', { clip_id: v1c, kind: 'dipToBlack', duration: 0.5 })
      await mcp.callTool('set_speed_ramp', {
        clip_id: v1b,
        speed: 0.45,
        from: 0.9,
        to: 2.6,
        ease: 0.45,
        around: 1.0
      })

      await mcp.callTool('set_grade', {
        clip_id: v1a,
        look: 'Film print',
        look_intensity: 0.85,
        exposure: 0.06,
        contrast: 14,
        temperature: 12,
        saturation: -4
      })
      const copied = (
        await mcp.callTool('copy_attributes', {
          source_clip_id: v1a,
          target_clip_ids: [v1b, v1c],
          attributes: ['grade']
        })
      ).parsed

      const pProj = (await mcp.callTool('get_project', {})).parsed
      const seqDur = pProj.duration || dA + dB + dC

      if (USE_AI_ASSETS) {
        // V2: Full-frame genuine RGBA transparent 2.39:1 black-gold Kintsugi letterbox & corner frame overlay!
        const v2Ov = (await mcp.callTool('add_clip', { asset_id: overlayAsset.id, track: 'V2', start: 0.0, duration: seqDur })).parsed.added[0].id
        await mcp.callTool('set_transform', { clip_id: v2Ov, scale: 1.0, x: 0.0, y: 0.0 })
      } else {
        const v2Pip = (await mcp.callTool('add_clip', { asset_id: overlayAsset.id, track: 'V2', start: 1.2, duration: 3.6 })).parsed.added[0].id
        await mcp.callTool('set_transform', { clip_id: v2Pip, scale: 0.34, x: 0.31, y: -0.22 })
        await mcp.callTool('set_effects', {
          clip_id: v2Pip,
          mask: { on: true, x: 0.5, y: 0.5, width: 0.88, height: 0.88, corners: 28, feather: 10, shadow: 36 }
        })
      }

      // V3: Chapter titles
      await mcp.callTool('add_track', { kind: 'video' })
      const v3Tit1 = (await mcp.callTool('add_title', { track: 'V3', start: 0.35, duration: 2.9, text: 'CHAPTER 01 · TIME KINTSUGI' })).parsed.added.id
      await mcp.callTool('set_title_style', { clip_id: v3Tit1, size: 70, x: 0.5, y: 0.84, bold: true })
      if (USE_AI_ASSETS) {
        const v3Tit2 = (await mcp.callTool('add_title', { track: 'V3', start: Math.max(4.0, seqDur - 3.0), duration: 2.6, text: 'REPAIRED IN 24K LIQUID GOLD' })).parsed.added.id
        await mcp.callTool('set_title_style', { clip_id: v3Tit2, size: 62, x: 0.5, y: 0.84, bold: true })
      }

      // A1 ambient subtle bed (-6dB), A2 music with intentional 0.8s dramatic silence drop before final shot
      await mcp.callTool('set_track', { track: 'A1', gain_db: -6.0 })
      const dropStart = Math.max(4.5, seqDur - dC - 0.5)
      const dropEnd = Math.min(seqDur - 0.5, dropStart + 0.8)
      const m1 = (await mcp.callTool('add_clip', { asset_id: music.id, track: 'A2', start: 0.0, duration: dropStart })).parsed.added[0].id
      const m2 = (await mcp.callTool('add_clip', { asset_id: music.id, track: 'A2', start: dropEnd, source_start: dropEnd, duration: Math.max(1.0, seqDur - dropEnd) })).parsed.added[0].id
      await mcp.callTool('set_audio', { clip_id: m1, fade_in: 0.4, fade_out: 0.35 })
      await mcp.callTool('set_audio', { clip_id: m2, fade_in: 0.25, fade_out: 0.5 })
      await mcp.callTool('set_track', { track: 'A2', gain_db: -2.0 })

      const colors = ['yellow', 'green', 'blue', 'purple', 'red']
      const bpm = Number(musicMeta.bpm || 124)
      const beatPeriod = 60 / bpm
      let markersPlaced = 0
      for (let i = 0; i < 12; i++) {
        const mt = Number((i * beatPeriod).toFixed(3))
        if (mt >= seqDur - 0.2) break
        await mcp.callTool('set_marker', { time: mt, name: `Beat ${i + 1}`, color: colors[i % colors.length] })
        markersPlaced++
      }

      const scopes = (await mcp.callTool('get_scopes', { time: 1.6, mode: 'parade', include_grids: false })).parsed
      const previewBowl = await mcp.callTool('get_frame', { time: 1.6, width: 960 })
      mcp.saveImage(previewBowl.image, join(OUT_DIR, 'case2_kobin_preview.png'))
      if (USE_AI_ASSETS) {
        const previewGears = await mcp.callTool('get_frame', { time: dA + 1.8, width: 960 })
        mcp.saveImage(previewGears.image, join(OUT_DIR, 'case2_kobin_gears.png'))
      }

      const roomPath = join(OUT_DIR, 'case2_kobin_kintsugi.room')
      await mcp.callTool('save_project', { path: roomPath })
      const mp4Path = join(OUT_DIR, 'case2_kobin_film.mp4')
      const exp = await mcp.callTool('export', { format: 'video', height: 1080, loudness: -14, output_path: mp4Path })

      summary.cases.push({
        id: 'Case2_KobinFlow',
        title: USE_AI_ASSETS
          ? '@KobinFlow 黑金《Time Kintsugi》多轨精剪（AI 金缮+怀表+金箔 + 2.39:1 透明 PNG 遮幅）'
          : '@KobinFlow 黑金电影感多轨精剪 + 节拍标记 + 示波器验色',
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        detectedBpm: Number(bpm.toFixed(2)),
        gradeCopiedClips: copied.updated_count,
        markersPlaced,
        scopeColorCast: scopes.stats.color_cast,
        scopeMeanLuma: Number(scopes.stats.mean_luma.toFixed(3)),
        exportEncoder: exp.parsed.encoder,
        exportBytes: statSync(mp4Path).size,
        outputs: [
          mp4Path,
          roomPath,
          join(OUT_DIR, 'case2_kobin_preview.png'),
          ...(USE_AI_ASSETS ? [join(OUT_DIR, 'case2_kobin_gears.png')] : [])
        ]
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

      let heroAsset, searchQuery, draftTitleText
      if (USE_AI_ASSETS) {
        const b1 = requireAiFile('videos', 'case3_birthday-party_cake_throw_16x9.mp4')
        const b2 = requireAiFile('videos', 'case3_birthday-party_candles_16x9.mp4')
        const b3 = requireAiFile('videos', 'case3_party_toast_16x9.mp4')
        await mcp.callTool('import_media', { paths: [b1, b2, b3, BUILTIN_BGM] })
        const media = (await mcp.callTool('list_media', {})).parsed
        heroAsset = findAsset(media, 'cake_throw')
        searchQuery = 'cake'
        draftTitleText = 'BIRTHDAY PARTY · SLOW-MO CAKE THROW'
        await mcp.callTool('note_media', {
          asset_id: heroAsset.id,
          notes: 'birthday-party when cake is thrown mid-air confetti laughter slow-mo highlight'
        })
      } else {
        await mcp.callTool('load_demo_media', {})
        const media = (await mcp.callTool('list_media', {})).parsed
        heroAsset = findAsset(media, '03_golden_retriever')
        searchQuery = 'retriever'
        draftTitleText = 'BEAT-SYNCED MONTAGE'
        await mcp.callTool('note_media', {
          asset_id: heroAsset.id,
          notes: 'golden retriever running sunny park action peak'
        })
      }

      const searchRes = (await mcp.callTool('search_media', { shows: searchQuery })).parsed
      const autoRes = (await mcp.callTool('auto_edit', {})).parsed
      const liveBeforeDraft = (await mcp.callTool('get_project', {})).parsed.clips.length

      // Open isolated Draft Sandbox -> target @birthday-party cake_throw clip for 0.55x WSOLA slow-mo + ZoomMove + Title
      const draftOpen = (await mcp.callTool('draft_session', { action: 'open' })).parsed
      const tok = draftOpen.token
      const draftProj = (await mcp.callTool('get_project', {}, tok)).parsed
      let targetClip =
        draftProj.clips.find((c) => c.kind === 'video' && c.asset_id === heroAsset.id) ||
        draftProj.clips.find((c) => c.kind === 'video')

      let slowMoTime = 1.0
      if (targetClip) {
        await mcp.callTool('set_speed', { clip_id: targetClip.id, speed: 0.55, preserve_pitch: true }, tok)
        await mcp.callTool('set_transform', { clip_id: targetClip.id, scale: 1.22, zoom: 'in' }, tok)
        slowMoTime = Number((targetClip.start + 0.8).toFixed(2))
      }
      const t3Res = await mcp.callTool(
        'add_title',
        { track: 'V2', start: Math.max(0.15, slowMoTime - 0.5), duration: 2.6, text: draftTitleText },
        tok
      )
      const t3Id = t3Res.parsed?.added?.id
      if (t3Id) {
        await mcp.callTool('set_title_style', { clip_id: t3Id, size: 62, x: 0.5, y: 0.85, bold: true }, tok)
      }

      const diff = (await mcp.callTool('draft_session', { action: 'diff', token: tok })).parsed
      const liveDuringDraft = (await mcp.callTool('get_project', {})).parsed.clips.length
      await mcp.callTool('draft_session', { action: 'commit', token: tok })
      const liveAfterCommit = (await mcp.callTool('get_project', {})).parsed.clips.length

      await mcp.callTool('history', { action: 'undo' })
      const liveAfterUndo = (await mcp.callTool('get_project', {})).parsed.clips.length
      await mcp.callTool('history', { action: 'redo' })
      const liveAfterRedo = (await mcp.callTool('get_project', {})).parsed.clips.length

      const frame = await mcp.callTool('get_frame', { time: slowMoTime, width: 960 })
      mcp.saveImage(frame.image, join(OUT_DIR, 'case3_montage_preview.png'))
      const roomPath = join(OUT_DIR, 'case3_auto_montage.room')
      await mcp.callTool('save_project', { path: roomPath })

      const outputs = [roomPath, join(OUT_DIR, 'case3_montage_preview.png')]
      let mp4Bytes = 0
      if (USE_AI_ASSETS) {
        const mp4Path = join(OUT_DIR, 'case3_birthday_montage.mp4')
        await mcp.callTool('export', { format: 'video', height: 720, loudness: -14, output_path: mp4Path })
        mp4Bytes = statSync(mp4Path).size
        outputs.unshift(mp4Path)
      }

      summary.cases.push({
        id: 'Case3_OfficialAutoMontage',
        title: USE_AI_ASSETS
          ? '@robbietilton/@mikenevermiss 官方 Prompt（AI @birthday-party 抛蛋糕慢动作 + 节拍混剪 + Draft 沙箱）'
          : '@robbietilton/@mikenevermiss 最佳画面卡点混剪 + Draft 沙箱审阅 + 无损撤回',
        elapsedSec: Number(((Date.now() - t0) / 1000).toFixed(2)),
        searchHits: searchRes.found?.length ?? 0,
        autoEditClips: autoRes.clips?.length ?? liveBeforeDraft,
        targetedCakeThrowClip: Boolean(targetClip && targetClip.asset_id === heroAsset.id),
        draftIsolated: liveDuringDraft === liveBeforeDraft,
        diffAdded: diff.added?.length ?? 0,
        diffModified: diff.modified?.length ?? 0,
        undoRedoCycle: `${liveAfterCommit}->${liveAfterUndo}->${liveAfterRedo}`,
        exportBytes: mp4Bytes,
        outputs
      })
      console.log(
        `[Case 3 OK] searchHits=${searchRes.found?.length} targetedHero=${Boolean(targetClip && targetClip.asset_id === heroAsset.id)} draftIsolated=${liveDuringDraft === liveBeforeDraft} undo/redo=${liveAfterCommit}->${liveAfterUndo}->${liveAfterRedo}`
      )
    }

    // =========================================================================
    // CASE 4: Podcaster / YouTube Talking-Head (Green Screen + Silence Cut + ASR + SRT/VTT)
    // =========================================================================
    {
      console.log('\n--- Running Case 4: Talking-Head Green Screen + Silence Cut + ASR + SRT/VTT ---')
      const t0 = Date.now()
      await mcp.callTool('new_project', { title: 'Case4_Podcast_TalkingHead.room', width: 1920, height: 1080, fps: 30 })

      let bgAsset, greenHost, voiceAssetId, voiceDur, bgm, hostHasLinkedVoice
      if (USE_AI_ASSETS) {
        const bgPath = requireAiFile('keyframes', 'C4_02_podcast_studio_bg.png')
        const hostPath = requireAiFile('videos', 'case4_greenscreen_host_voiced_16x9.mp4')
        await mcp.callTool('import_media', { paths: [bgPath, hostPath, BUILTIN_BGM] })
        const media = (await mcp.callTool('list_media', {})).parsed
        bgAsset = findAsset(media, 'C4_02_podcast_studio_bg')
        greenHost = findAsset(media, 'case4_greenscreen_host_voiced')
        bgm = findAsset(media, '07_upbeat_124bpm')
        voiceAssetId = greenHost.id
        voiceDur = Number(greenHost.duration || 10.0)
        hostHasLinkedVoice = true
      } else {
        await mcp.callTool('load_demo_media', {})
        const media = (await mcp.callTool('list_media', {})).parsed
        bgAsset = findAsset(media, '01_coastal_cafe')
        greenHost = findAsset(media, '06_greenscreen_host')
        bgm = findAsset(media, '07_upbeat_124bpm')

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
        voiceAssetId = impSpeech.imported[0].id
        voiceDur = 5.4
        hostHasLinkedVoice = false
      }

      // V1: Sunlit podcast studio background (1.02x overscan eliminates tiny 1.75:1 vs 16:9 side pillars)
      const bgClipId = (await mcp.callTool('add_clip', { asset_id: bgAsset.id, track: 'V1', start: 0.0, duration: voiceDur })).parsed.added[0].id
      if (USE_AI_ASSETS) {
        await mcp.callTool('set_transform', { clip_id: bgClipId, scale: 1.02, x: 0.0, y: 0.0 })
      }

      // V2: Green-screen host keyed cleanly via 48^3 GPU LUT
      const hostAdded = (await mcp.callTool('add_clip', { asset_id: greenHost.id, track: 'V2', start: 0.0, duration: voiceDur })).parsed.added
      const hostClipId = hostAdded.find((c) => String(c.track || '').startsWith('V'))?.id || hostAdded[0].id
      await mcp.callTool('set_effects', {
        clip_id: hostClipId,
        green_screen: { on: true, screen: 'green', threshold: 44, feather: 14 }
      })
      if (USE_AI_ASSETS) {
        await mcp.callTool('set_transform', { clip_id: hostClipId, scale: 0.94, x: 0.06, y: 0.05 })
      } else {
        await mcp.callTool('set_transform', { clip_id: hostClipId, scale: 0.85, x: 0.16, y: 0.08 })
      }

      // A1: Host voice clip (either linked from voiced MP4 or imported WAV)
      let voiceClipId
      if (hostHasLinkedVoice) {
        const linkedAudio = hostAdded.find((c) => String(c.track || '').startsWith('A'))
        if (!linkedAudio) throw new Error('Expected linked audio clip on voiced green-screen MP4')
        voiceClipId = linkedAudio.id
      } else {
        voiceClipId = (await mcp.callTool('add_clip', { asset_id: voiceAssetId, track: 'A1', start: 0.0, duration: voiceDur })).parsed.added[0].id
      }

      await mcp.callTool('set_effects', { clip_id: voiceClipId, voice_isolation: { on: true, amount: 85 } })
      const asrRes = (await mcp.callTool('transcribe_media', { asset_id: voiceAssetId, apply_to_captions: true, force: true })).parsed
      await mcp.callTool('set_captions', { fixes: { OpenEditRoom: 'OpenEditroom' }, size: 58, position: 0.86, highlight: true })

      // Export corrected SRT & WebVTT
      const outSrt = join(OUT_DIR, 'case4_subtitles_fixed.srt')
      const outVtt = join(OUT_DIR, 'case4_subtitles_fixed.vtt')
      await mcp.callTool('import_export_captions', { action: 'export', path: outSrt, apply_fixes: true })
      await mcp.callTool('import_export_captions', { action: 'export', path: outVtt, apply_fixes: true })
      const srtText = readFileSync(outSrt, 'utf8')

      // Jump-cut breath pauses via #58 remove_silences
      const silRes = (
        await mcp.callTool('remove_silences', {
          clip_id: voiceClipId,
          threshold_db: -34,
          min_silence_sec: 0.45,
          padding_sec: 0.08
        })
      ).parsed

      // Trim V1 background to match compacted voice track duration if needed
      const pAfterCut = (await mcp.callTool('get_project', {})).parsed
      const compactedDur = Math.max(3.0, pAfterCut.duration || voiceDur)

      // A2: Background music auto-ducked under A1
      await mcp.callTool('add_clip', { asset_id: bgm.id, track: 'A2', start: 0.0, duration: compactedDur })
      await mcp.callTool('set_track', { track: 'A2', gain_db: -10.0, duck_under: 'A1', duck_db: -12.0 })

      const frame = await mcp.callTool('get_frame', { time: 1.0, width: 960 })
      mcp.saveImage(frame.image, join(OUT_DIR, 'case4_podcast_greenscreen.png'))

      const mp4Path = join(OUT_DIR, 'case4_podcast_master.mp4')
      const wavPath = join(OUT_DIR, 'case4_podcast_audio.wav')
      const expVid = await mcp.callTool('export', { format: 'video', height: 1080, loudness: -14, output_path: mp4Path })
      await mcp.callTool('export', { format: 'audio', loudness: -16, output_path: wavPath })

      summary.cases.push({
        id: 'Case4_PodcasterTalkingHead',
        title: USE_AI_ASSETS
          ? '口播/播客全流程（AI 真人绿幕抠像 + 阳光演播室 + VoxCPM2 真声降噪去气口 + ASR 字幕纠偏）'
          : '口播/播客全流程（绿幕抠像 + MMSE-LSA 降噪 + 自动去静音 + 离线 ASR + 纠偏字幕导出）',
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
      console.log(
        `[Case 4 OK] ASR=${asrRes.backend}(${asrRes.cues_written} cues) silences=${silRes.segments_removed}(-${(silRes.removed_seconds || 0).toFixed(2)}s) lufs=${expVid.parsed.loudness_lufs}`
      )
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

      const targetFileName = USE_AI_ASSETS ? 'case5_hdr_alpine_sunset_16x9.mp4' : '01_coastal_cafe_16x9.mp4'
      const searchDir = USE_AI_ASSETS ? join(ASSETS_DIR, 'videos') : join(REPO_ROOT, 'samples', 'media')
      const clipDuration = USE_AI_ASSETS ? 4.5 : 1.5
      const projW = USE_AI_ASSETS ? 1920 : 1280
      const projH = USE_AI_ASSETS ? 1080 : 720

      const migratedRoomPath = join(OUT_DIR, 'case5_migrated_from_mac.room')
      const migratedDoc = {
        version: 1,
        project: {
          width: projW,
          height: projH,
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
              path: `/Users/robbie/Desktop/MissingDrive/${targetFileName}`,
              name: targetFileName,
              kind: 'video',
              duration: 5.0,
              width: 1344,
              height: 768,
              fps: 25,
              hasAudio: true
            }
          ],
          clips: [
            {
              id: 'C1-H',
              trackID: 'V1-H',
              kind: 'video',
              assetID: 'MAC-OFFLINE-CLIP',
              start: 1.5, // intentional timeline gap for health auto_fix!
              duration: clipDuration,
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
              duration: Math.min(3.0, clipDuration),
              sourceStart: 0.0,
              speed: 1.0,
              fadeIn: 0.0,
              fadeOut: 0.0,
              gainDB: 0.0,
              color: { r: 0, g: 0, b: 0, a: 1 },
              text: {
                string: 'ALPINE HDR · HEADLESS PRORES MASTER',
                fontName: 'Helvetica',
                bold: true,
                size: 60,
                color: { r: 1, g: 1, b: 1, a: 1 },
                x: 0.98, // intentional out-of-safe-area title for health auto_fix!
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
      const relinked = (await hmcp.callTool('relink_media', { search_dir: searchDir })).parsed
      const healthFixed = (await hmcp.callTool('project_health_check', { auto_fix: true })).parsed
      if (USE_AI_ASSETS) {
        // 1.02x overscan seamlessly fills 1920x1080 canvas from 1344x768 (1.75:1) source without thin side pillars
        await hmcp.callTool('set_transform', { clip_id: 'C1-H', scale: 1.02, x: 0.0, y: 0.0 })
      }

      const frame = await hmcp.callTool('get_frame', { time: 1.2, width: 960 })
      hmcp.saveImage(frame.image, join(OUT_DIR, 'case5_headless_master.png'))

      const proresPath = join(OUT_DIR, 'case5_headless_prores422hq.mov')
      const hdrPath = join(OUT_DIR, 'case5_headless_hevc10_hlg.mp4')
      const fcpPath = join(OUT_DIR, 'case5_headless_resolve.fcpxml')

      const expProRes = (
        await hmcp.callTool('export', { format: 'mov', codec: 'prores422hq', height: USE_AI_ASSETS ? 1080 : 720, output_path: proresPath })
      ).parsed
      const expHdr = (
        await hmcp.callTool('export', {
          format: 'video',
          codec: 'hevc10',
          color_space: 'hlg',
          height: USE_AI_ASSETS ? 1080 : 720,
          output_path: hdrPath
        })
      ).parsed
      await hmcp.callTool('export', { format: 'fcpxml', output_path: fcpPath })

      summary.cases.push({
        id: 'Case5_HeadlessCliMaster',
        title: USE_AI_ASSETS
          ? 'Jarlan Perez 无头 CLI（AI 阿尔卑斯日落 HDR + 失联重连 + ProRes 422 HQ / HEVC 10-bit HLG / FCPXML）'
          : 'Jarlan Perez 无头 CLI 零窗口全自动重连 + 体检 + ProRes 422 HQ / HEVC 10-bit HDR / FCPXML 交付',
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
      console.log(
        `[Case 5 OK] health=${healthBefore.score}->${healthFixed.score} relinked=${relinked.relinked_count} ProRes=${expProRes.encoder}(${statSync(proresPath).size}B) HDR=${expHdr.encoder}(${statSync(hdrPath).size}B)`
      )
    }

    const reportPath = join(OUT_DIR, 'community_cases_report.json')
    writeFileSync(reportPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')
    console.log(`\n=== ALL 5 COMMUNITY CASES PASSED (${summary.assetMode}) ===\nReport: ${reportPath}`)
  } finally {
    killProc(desktop?.child)
    killProc(headless?.child)
  }
}

main().catch((err) => {
  console.error('[Cases] FAILED:', err)
  process.exit(1)
})
