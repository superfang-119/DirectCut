// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial
// v3.1.0 Wave 4 (DC-F39..DC-F44) HTTP MCP E2E verification module.

import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function runV31Wave4E2EChecks({ callTool, assertCheck, tmpDir, sampleVideoPath }) {
  const dir = join(tmpDir, 'v31_wave4_e2e')
  mkdirSync(dir, { recursive: true })

  // 1. DC-F44: get_workspace_state includes gpu_live & vram_slots; manage_engine(release_vram) succeeds
  const ws = await callTool('get_workspace_state', {})
  const rv = await callTool('manage_engine', { action: 'release_vram' })
  assertCheck(
    'V31_WAVE4_E2E.dc_f44_workspace_gpu_live_and_release_vram',
    !ws.isError &&
      Boolean(ws.parsed?.gpu_live && typeof ws.parsed.gpu_live === 'object') &&
      Boolean(ws.parsed?.vram_slots && typeof ws.parsed.vram_slots === 'object') &&
      !rv.isError &&
      rv.parsed?.ok === true &&
      rv.parsed?.action === 'release_vram' &&
      Array.isArray(rv.parsed?.released_slots),
    `gpu_live=${Boolean(ws.parsed?.gpu_live)} rv_ok=${rv.parsed?.ok} slots=${JSON.stringify(rv.parsed?.released_slots ?? [])}`
  )

  // 2. DC-F42 + DC-F40: add_clip(path=...) one-step import & unified clip_id/clip_ids + fill_clip + safe_zone_overlay
  await callTool('new_project', { width: 540, height: 960, fps: 30, title: 'Wave4 E2E' })
  const ac = await callTool('add_clip', { path: sampleVideoPath, start: 0, duration: 3.0, track: 'V1' })
  const cid = String(ac.parsed?.clip_id || '')
  const tf = await callTool('set_transform', {
    clip_id: cid,
    zoom: 'out',
    scale: 1.3,
    focus_x: 0.9,
    focus_y: 0.15,
    fill_clip: true
  })
  const sp = await callTool('split_clip', { clip_id: cid, at: 1.5 })
  const sol = await callTool('add_solid', { color: '#F0F4F8', start: 3.0, duration: 2.0, track: 'V1', envelope: true })
  const gf = await callTool('get_frame', { time: 0.8, safe_zone_overlay: 'youtube_shorts' })
  const cs = await callTool('view_contact_sheet', { source: 'timeline', count: 2, cols: 2, safe_zone_overlay: 'douyin' })
  assertCheck(
    'V31_WAVE4_E2E.dc_f40_dc_f42_path_add_clip_fill_clip_and_overlay',
    !ac.isError &&
      cid.length > 0 &&
      Array.isArray(ac.parsed?.clip_ids) &&
      !tf.isError &&
      !sp.isError &&
      Boolean(sp.parsed?.clip_id) &&
      !sol.isError &&
      Boolean(sol.parsed?.clip_id) &&
      !gf.isError &&
      !cs.isError &&
      cs.parsed?.safe_zone_overlay === 'douyin',
    `cid=${cid.slice(0, 8)} split=${String(sp.parsed?.clip_id || '').slice(0, 8)} overlay=${cs.parsed?.safe_zone_overlay}`
  )

  // 3. DC-F41: us_shorts_static + color_only + max_chars_per_line preserved
  const cap = await callTool('set_captions', {
    preset: 'us_shorts_static',
    motion: 'color_only',
    pill_bg: false,
    max_chars_per_line: 42,
    highlight: true,
    edit: [{ at: 0.2, end: 2.6, text: 'If you plug in a space heater' }]
  })
  const cap2 = await callTool('set_captions', { preset: 'us_shorts_static', size: 64 })
  const c2s = cap2.parsed?.captions ?? {}
  assertCheck(
    'V31_WAVE4_E2E.dc_f41_us_shorts_static_color_only_preserved',
    !cap.isError &&
      !cap2.isError &&
      c2s.pill_bg === false &&
      c2s.max_chars_per_line === 42 &&
      c2s.motion === 'color_only',
    `pill=${c2s.pill_bg} max_chars=${c2s.max_chars_per_line} motion=${c2s.motion}`
  )

  // 4. DC-F39: export + verify_export_qa(profile="3d_explainer", safe_zone_overlay="youtube_shorts", srt_path, reference_script)
  const outMp4 = join(dir, 'wave4_3d_qa.mp4')
  const outSrt = join(dir, 'wave4_3d_qa.srt')
  const outSheet = join(dir, 'wave4_qa_shorts_sheet.png')
  writeFileSync(outSrt, '1\n00:00:00,200 --> 00:00:02,600\nIf you plug in a space heater\n', 'utf8')
  const exp = await callTool('export', { output_path: outMp4, format: 'mp4' })
  const qa = await callTool('verify_export_qa', {
    path: outMp4,
    profile: '3d_explainer',
    cut_times: [3.0],
    include_caption_midpoint_sheet: true,
    caption_midpoint_sheet_path: outSheet,
    safe_zone_overlay: 'youtube_shorts',
    srt_path: outSrt,
    reference_script: 'If you plug in a space heater.'
  })
  assertCheck(
    'V31_WAVE4_E2E.dc_f39_3d_profile_overlay_and_srt_match',
    !exp.isError &&
      !qa.isError &&
      qa.parsed?.profile === '3d_explainer' &&
      qa.parsed?.safe_zone_overlay === 'youtube_shorts' &&
      qa.parsed?.srt_script_audit?.passed === true &&
      existsSync(outSheet) &&
      statSync(outSheet).size > 5000,
    `profile=${qa.parsed?.profile} score=${qa.parsed?.score} srt_passed=${qa.parsed?.srt_script_audit?.passed}`
  )

  // 5. DC-F43: lint_h3_prompt("piano music") no false positive
  const lintPiano = await callTool('lint_h3_prompt', {
    prompt: 'Medium close-up of a pianist playing warm piano music in soft window light, calm ambient room tone.',
    mode: 'i2va'
  })
  assertCheck(
    'V31_WAVE4_E2E.dc_f43_lint_piano_music_no_false_positive',
    !lintPiano.isError && lintPiano.parsed?.ok === true,
    `ok=${lintPiano.parsed?.ok} issues=${JSON.stringify(lintPiano.parsed?.issues ?? [])}`
  )
}
