// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * DirectCut v3.1.0 Production-Line 6-Feature HTTP MCP E2E Suite (DC-F33..DC-F38):
 * - #153 apply_timeline_blueprint + bilingual_style + single-source export + .dcut/.room
 * - #154 align_script_to_audio + auto_trim_edges
 * - sound_library 14 cartoon comedy SFX + place_batch
 * - manage_delivery_pack viral_gradient face-avoidance covers + 1440x1440 1x4 flashcard
 * - MCP stale/stateless session auto-renewal + unified assets key on import_media/list_media
 * - verify_export_qa opening_silence_ms + tail_clip_check + caption_bounds_audit + 8-frame 4x2 contact sheet
 */
export async function runV31McpE2eSuite({
  callTool,
  postRawMcp,
  assertCheck,
  outDir,
  sampleVidPath,
  sampleVid2Path,
  sampleMusPath
}) {
  const v31Dir = join(outDir, 'v31_中文验收目录')
  mkdirSync(v31Dir, { recursive: true })

  // 1. DC-F35: sound_library 14 cartoon comedy SFX & total 44 items
  const slAll = await callTool('sound_library', { action: 'list', category: 'all' })
  const slComedy = await callTool('sound_library', { action: 'list', category: 'comedy_sfx' })
  assertCheck(
    'V31_E2E.dc_f35_sound_library_44_and_14_comedy_sfx',
    !slAll.isError &&
      !slComedy.isError &&
      Number(slAll.parsed?.count || 0) >= 44 &&
      Number(slComedy.parsed?.count || 0) === 14,
    `total=${slAll.parsed?.count} comedy=${slComedy.parsed?.count}`
  )

  // 2. DC-F33 + DC-F35: #153 apply_timeline_blueprint single-source MP4 + .dcut/.room + A3 comedy SFX + bgm_duck_db
  const bpMp4 = join(v31Dir, '长安小掌柜_v31.mp4')
  const bpDcut = join(v31Dir, '长安小掌柜_v31.dcut')
  const bpRoom = join(v31Dir, '长安小掌柜_v31.room')
  const bp = await callTool('apply_timeline_blueprint', {
    reset_project: true,
    project: { title: 'V31_Blueprint_Demo', width: 640, height: 360, fps: 24, subtitle_engine: 'ffmpeg_ass' },
    media: [
      { alias: 'shot1', path: sampleVidPath },
      { alias: 'shot2', path: sampleVid2Path || sampleVidPath },
      { alias: 'bgm', path: sampleMusPath }
    ],
    clips: [
      { media: 'shot1', track: 'V1', duration: 1.8 },
      { media: 'shot2', track: 'V1', duration: 1.8, transition_in: 'cross_dissolve', transition_dur: 0.25 },
      { media: 'bgm', track: 'A2', start: 0.0, duration: 3.6, gain_db: -12.0 }
    ],
    bgm_duck_db: -12.0,
    sfx: [
      { time: 0.2, sound_id: 'boing', gain_db: -4.0 },
      { time: 1.8, sound_id: 'pop_chime', gain_db: -3.0 },
      { time: 2.6, sound_id: 'gong', gain_db: -6.0 }
    ],
    captions: {
      size: 68,
      margin_v: 72,
      outline_width: 4.5,
      fade_in_ms: 60,
      fade_out_ms: 60,
      bilingual_enabled: true,
      bilingual_style: {
        font_name: 'Microsoft YaHei',
        size: 46,
        outline_width: 3.5,
        margin_v: 18,
        text_color: '#FFE875'
      },
      cues: [
        { start: 0.1, end: 1.6, en: 'Welcome to Chang An!', zh: '欢迎来到长安小铺！' },
        { start: 1.9, end: 3.4, en: 'Fresh buns are ready!', zh: '热包子出锅啦！' }
      ]
    },
    save_projects: { dcut_path: bpDcut, room_path: bpRoom },
    export: {
      output_path: bpMp4,
      format: 'mp4',
      codec: 'h264',
      height: 360,
      loudness: -14.0,
      bgm_duck_db: -12.0
    }
  })
  assertCheck(
    'V31_E2E.dc_f33_apply_timeline_blueprint_single_source_cjk_path',
    !bp.isError &&
      bp.parsed?.ok === true &&
      bp.parsed?.bgm_ducking_applied === true &&
      Number(bp.parsed?.sfx?.placed_count || 0) === 3 &&
      existsSync(bpMp4) &&
      existsSync(bpDcut) &&
      existsSync(bpRoom),
    `err=${bp.isError ? bp.text.slice(0, 120) : 'none'} sfx=${bp.parsed?.sfx?.placed_count} mp4=${existsSync(bpMp4)}`
  )

  // 3. DC-F34: #154 align_script_to_audio (locks exact bilingual script + writes editable captions)
  const alignRes = await callTool('align_script_to_audio', {
    script: [
      { en: 'Exact script line one!', zh: '锁定精准第一句！' },
      { en: 'Exact script line two!', zh: '锁定精准第二句！' }
    ],
    auto_trim_edges: false,
    write_captions: true
  })
  assertCheck(
    'V31_E2E.dc_f34_align_script_to_audio',
    !alignRes.isError &&
      alignRes.parsed?.ok === true &&
      Number(alignRes.parsed?.aligned_count || 0) === 2 &&
      alignRes.parsed?.cues?.[0]?.text === 'Exact script line one!',
    `aligned=${alignRes.parsed?.aligned_count} first=${alignRes.parsed?.cues?.[0]?.text}`
  )

  // 4. DC-F36: viral_gradient face-avoidance covers + 1440x1440 1x4 comment flashcard
  const covRes = await callTool('manage_delivery_pack', {
    action: 'generate_covers',
    output_dir: join(v31Dir, 'covers'),
    title: '长安小掌柜爆笑英语',
    cover_style: 'viral_gradient',
    cover_subtitle_en: 'EP24 · Fresh Buns Ready!',
    face_avoidance: true
  })
  const fcRes = await callTool('manage_delivery_pack', {
    action: 'generate_flashcard',
    output_dir: join(v31Dir, 'covers'),
    title: '第24集 · 高频口语跟读卡',
    flashcard_layout: '1x4'
  })
  assertCheck(
    'V31_E2E.dc_f36_viral_covers_and_1440_flashcard',
    !covRes.isError &&
      covRes.parsed?.cover_style === 'viral_gradient' &&
      Number(covRes.parsed?.cover_count || 0) === 3 &&
      !fcRes.isError &&
      Number(fcRes.parsed?.width || 0) === 1440 &&
      Number(fcRes.parsed?.height || 0) === 1440 &&
      existsSync(fcRes.parsed?.path || ''),
    `covers=${covRes.parsed?.cover_count} fc=${fcRes.parsed?.width}x${fcRes.parsed?.height}`
  )

  // 5. DC-F37: Stale/stateless MCP session auto-renewal + unified assets key
  const impRes = await callTool('import_media', { paths: [sampleVidPath] })
  const lmEnv = await callTool('list_media', { envelope: true })
  let sessionAutoOk = false
  if (typeof postRawMcp === 'function') {
    const staleResp = await postRawMcp(
      { jsonrpc: '2.0', id: 31001, method: 'tools/call', params: { name: 'list_media', arguments: { envelope: true } } },
      'STALE-EXPIRED-V31-SESSION'
    )
    const noSidResp = await postRawMcp(
      { jsonrpc: '2.0', id: 31002, method: 'tools/call', params: { name: 'list_media', arguments: { envelope: true } } },
      ''
    )
    sessionAutoOk =
      staleResp.status === 200 &&
      staleResp.sessionId === 'STALE-EXPIRED-V31-SESSION' &&
      noSidResp.status === 200 &&
      Boolean(noSidResp.sessionId)
  }
  assertCheck(
    'V31_E2E.dc_f37_session_renewal_and_unified_assets_schema',
    !impRes.isError &&
      Array.isArray(impRes.parsed?.assets) &&
      Array.isArray(impRes.parsed?.imported) &&
      !lmEnv.isError &&
      Array.isArray(lmEnv.parsed?.assets) &&
      Array.isArray(lmEnv.parsed?.media) &&
      sessionAutoOk,
    `impAssets=${impRes.parsed?.assets?.length} lmAssets=${lmEnv.parsed?.assets?.length} sessionAuto=${sessionAutoOk}`
  )

  // 6. DC-F38: verify_export_qa opening_silence_ms + tail_clip_check + caption_bounds_audit + 8-frame 4x2 contact sheet
  const sheetPath = join(v31Dir, 'qa_8grid.png')
  const qaRes = await callTool('verify_export_qa', {
    path: bpMp4,
    max_opening_silence_ms: 250.0,
    check_tail_clip: true,
    check_caption_bounds: true,
    include_caption_midpoint_sheet: true,
    caption_midpoint_sheet_path: sheetPath
  })
  assertCheck(
    'V31_E2E.dc_f38_export_qa_head_tail_bounds_and_8grid_sheet',
    !qaRes.isError &&
      typeof qaRes.parsed?.opening_silence_ms === 'number' &&
      qaRes.parsed?.tail_clip_check?.checked === true &&
      qaRes.parsed?.caption_bounds_audit?.checked === true &&
      Number(qaRes.parsed?.caption_midpoint_sheet?.frames || 0) === 8 &&
      existsSync(sheetPath),
    `openMs=${qaRes.parsed?.opening_silence_ms} tailChk=${qaRes.parsed?.tail_clip_check?.checked} sheet8=${existsSync(sheetPath)}`
  )
}
