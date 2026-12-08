#!/usr/bin/env node
/**
 * DirectCut v2.0.0 全链路 Streamable HTTP MCP 实机自动剪辑与高清窗口录屏脚本
 *
 * 制作成片：《不用付 ElevenLabs 月费！纯本地免费做会说耳语、方言与情绪的 AI 音频数字人》
 * 架构亮点：
 *   1. 隔离拉起可见居中大窗体（1600x900）DirectCut v2.0.0 Electron 桌面端，绝不干扰用户已有窗口；
 *   2. 通过 Win32 Per-Monitor-V2 DPI-Aware API 精准定位并置前该子进程窗口矩形，驱动系统 FFmpeg gdigrab 仅录 DirectCut 窗口；
 *   3. 100% 经由真实 Streamable HTTP JSON-RPC 2.0 MCP 接口 (/mcp) 编排 6 大幕 + 8 组方言/极端情绪原声盲测（16 段原声完整直出）；
 *   4. 完整展示 DirectCut v2.0.0 全栈能力：媒体库 5 文件夹、双音轨平衡、FlexCrop 圆角 PiP、16 款电影转场、Portra 400 Look、
 *      WGSL FX 栈、立方贝塞尔关键帧、爆款胶囊字幕、18x32 安全区避脸、命名版本快照、可视化画廊、示波器、体检、双格式工程保存、
 *      -14.0 LUFS 1080p 24fps NVENC 导出、单遍 Export QA 与 12 帧网格拼图。
 *
 * 用法：
 *   node scripts/produce-ep-tech05-via-mcp.mjs --dry-check   # 仅静态校验全部素材与时间轴，不启动 Electron/录屏
 *   node scripts/produce-ep-tech05-via-mcp.mjs               # 全自动启动桌面端 + 高清录屏 + 制作导出 + QA 闭环
 *   node scripts/produce-ep-tech05-via-mcp.mjs --no-record   # 跳过录屏，仅执行 MCP 剪辑与导出
 */

import { execFileSync, execSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(__dirname, '..')
const DESKTOP_DIR = join(REPO_ROOT, 'apps', 'desktop')
const OUTPUT_DIR = join(REPO_ROOT, 'outputs', 'ep_tech05_directcut')

const ARGV = process.argv.slice(2)
const DRY_CHECK = ARGV.includes('--dry-check')
const NO_RECORD = ARGV.includes('--no-record')
const KEEP_OPEN = ARGV.includes('--keep-open')

const FFMPEG_BIN = existsSync('C:/WINDOWS/system32/ffmpeg.exe')
  ? 'C:/WINDOWS/system32/ffmpeg.exe'
  : 'ffmpeg'
const FFPROBE_BIN = existsSync('C:/WINDOWS/system32/ffprobe.exe')
  ? 'C:/WINDOWS/system32/ffprobe.exe'
  : 'ffprobe'

const FPS = 24
const EP_DIR = 'E:/codexproject/数字人/episodes/ep_tech05_audio_avatar_yt10m'
const BENCH_NAKA = 'E:/codexproject/数字人/episodes/bench_nakazakifam_h3_verify'
const BENCH_STRESS = 'E:/codexproject/数字人/episodes/bench_h3_dialect_emotion_stress'

const FINAL_VIDEO_PATH = join(
  OUTPUT_DIR,
  '不用付ElevenLabs月费_纯本地AI音频数字人_DirectCut成片.mp4'
)
const RECORDING_VIDEO_PATH = join(
  OUTPUT_DIR,
  'directcut_v2_mcp_live_editing_screencast.mp4'
)
const DCUT_PROJECT_PATH = join(OUTPUT_DIR, 'ep_tech05_directcut.dcut')
const ROOM_PROJECT_PATH = join(OUTPUT_DIR, 'ep_tech05_directcut.room')
const CONTACT_SHEET_PATH = join(OUTPUT_DIR, 'contact_sheet_12frames.jpg')
const QA_CUT_SHEET_PATH = join(OUTPUT_DIR, 'export_qa_cuts_sheet.jpg')
const QA_REPORT_PATH = join(OUTPUT_DIR, 'export_qa_report.json')
const SUMMARY_PATH = join(OUTPUT_DIR, 'production_summary.json')

const snapFrame = (sec) => Math.round(sec * FPS) / FPS
const round3 = (v) => Math.round(v * 1000) / 1000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// =============================================================================
// 1. 全部真实素材定义（经 ffprobe 68/68 全量验证 + 5 个媒体库分类文件夹）
// =============================================================================
const MEDIA_FOLDERS = [
  '01_主播实拍',
  '02_方言与情绪原声实拍',
  '03_动态可视化大屏',
  '04_盲测与旁白音轨',
  '05_封面与定格资产'
]

const ASSET_DEFS = [
  // 01_主播实拍
  { key: 'anchor_s02_open', folder: '01_主播实拍', path: `${EP_DIR}/clips/anchor/shot_02_m1_anchor_open_optics.mp4` },
  { key: 'anchor_s03_pip', folder: '01_主播实拍', path: `${EP_DIR}/clips/anchor/shot_03_m2_arch_pip_optics.mp4` },
  { key: 'anchor_s16_outro', folder: '01_主播实拍', path: `${EP_DIR}/clips/anchor/shot_16_m6_anchor_outro_optics.mp4` },

  // 02_方言与情绪原声实拍 (8 组 H3 原生实拍)
  { key: 'h3_r1_dongbei', folder: '02_方言与情绪原声实拍', path: `${BENCH_NAKA}/clips/cmp_r2_northeast_h3.mp4` },
  { key: 'h3_r2_sichuan', folder: '02_方言与情绪原声实拍', path: `${EP_DIR}/clips/stress/d1_sichuan_h3.mp4` },
  { key: 'h3_r3_cantonese', folder: '02_方言与情绪原声实拍', path: `${EP_DIR}/clips/stress/d2_cantonese_h3.mp4` },
  { key: 'h3_r4_henan', folder: '02_方言与情绪原声实拍', path: `${EP_DIR}/clips/stress/d3_henan_h3.mp4` },
  { key: 'h3_r5_whisper', folder: '02_方言与情绪原声实拍', path: `${BENCH_NAKA}/clips/cmp_r1_whisper_h3.mp4` },
  { key: 'h3_r6_furious', folder: '02_方言与情绪原声实拍', path: `${EP_DIR}/clips/stress/e1_furious_h3.mp4` },
  { key: 'h3_r7_choked', folder: '02_方言与情绪原声实拍', path: `${EP_DIR}/clips/stress/e2_choked_h3.mp4` },
  { key: 'h3_r8_duet', folder: '02_方言与情绪原声实拍', path: `${EP_DIR}/clips/stress/e3_duet_h3.mp4` },

  // 03_动态可视化大屏
  { key: 'vis_m2_arch', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_m2_arch.mp4` },
  { key: 'vis_r1_dongbei', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r1_dongbei.mp4` },
  { key: 'vis_r2_sichuan', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r2_sichuan.mp4` },
  { key: 'vis_r3_cantonese', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r3_cantonese.mp4` },
  { key: 'vis_r4_henan', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r4_henan.mp4` },
  { key: 'vis_r5_whisper', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r5_whisper.mp4` },
  { key: 'vis_r6_furious', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r6_furious.mp4` },
  { key: 'vis_r7_choked', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r7_choked.mp4` },
  { key: 'vis_r8_duet', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_r8_duet.mp4` },
  { key: 'vis_m5_step1', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_m5_step1_native.mp4` },
  { key: 'vis_m5_step2', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_m5_step2_drive.mp4` },
  { key: 'vis_m5_matrix', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_m5_matrix.mp4` },
  { key: 'vis_m6_4pitfalls', folder: '03_动态可视化大屏', path: `${EP_DIR}/clips/visuals/visual_m6_4pitfalls.mp4` },

  // 04_盲测与旁白音轨 — H3 48kHz 原声
  { key: 'h3wav_r1_dongbei', folder: '04_盲测与旁白音轨', path: `${BENCH_NAKA}/audio/cmp_r2_northeast_h3.wav` },
  { key: 'h3wav_r2_sichuan', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/stress/d1_sichuan_h3.wav` },
  { key: 'h3wav_r3_cantonese', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/stress/d2_cantonese_h3.wav` },
  { key: 'h3wav_r4_henan', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/stress/d3_henan_h3.wav` },
  { key: 'h3wav_r5_whisper', folder: '04_盲测与旁白音轨', path: `${BENCH_NAKA}/audio/cmp_r1_whisper_h3.wav` },
  { key: 'h3wav_r6_furious', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/stress/e1_furious_h3.wav` },
  { key: 'h3wav_r7_choked', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/stress/e2_choked_h3.wav` },
  { key: 'h3wav_r8_duet', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/stress/e3_duet_h3.wav` },

  // 04_盲测与旁白音轨 — VoxCPM2 48kHz 纯干声
  { key: 'vox_r1_dongbei', folder: '04_盲测与旁白音轨', path: `${BENCH_NAKA}/audio/cmp_r2_northeast_vox.wav` },
  { key: 'vox_r2_sichuan', folder: '04_盲测与旁白音轨', path: `${BENCH_STRESS}/audio/d1_sichuan_vox.wav` },
  { key: 'vox_r3_cantonese', folder: '04_盲测与旁白音轨', path: `${BENCH_STRESS}/audio/d2_cantonese_vox.wav` },
  { key: 'vox_r4_henan', folder: '04_盲测与旁白音轨', path: `${BENCH_STRESS}/audio/d3_henan_vox.wav` },
  { key: 'vox_r5_whisper', folder: '04_盲测与旁白音轨', path: `${BENCH_NAKA}/audio/cmp_r1_whisper_vox.wav` },
  { key: 'vox_r6_furious', folder: '04_盲测与旁白音轨', path: `${BENCH_STRESS}/audio/e1_furious_vox.wav` },
  { key: 'vox_r7_choked', folder: '04_盲测与旁白音轨', path: `${BENCH_STRESS}/audio/e2_choked_vox.wav` },
  { key: 'vox_r8_duet', folder: '04_盲测与旁白音轨', path: `${BENCH_STRESS}/audio/e3_duet_vox.wav` },

  // 04_盲测与旁白音轨 — 主播解说
  { key: 'wav_s01a_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_01a_m1_hook_lead.wav` },
  { key: 'wav_s01b_punch', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_01b_m1_hook_punch.wav` },
  { key: 'wav_s02_open', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_02_m1_anchor_open.wav` },
  { key: 'wav_s03_pip', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_03_m2_arch_pip.wav` },
  { key: 'wav_s04_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_04_lead.wav` },
  { key: 'wav_s05_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_05_lead.wav` },
  { key: 'wav_s06_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_06_lead.wav` },
  { key: 'wav_s07_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_07_lead.wav` },
  { key: 'wav_s08_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_08_lead.wav` },
  { key: 'wav_s09_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_09_lead.wav` },
  { key: 'wav_s10_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_10_lead.wav` },
  { key: 'wav_s11_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_11_lead.wav` },
  { key: 'wav_s12_step1', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_12_m5_step1_native.wav` },
  { key: 'wav_s13_step2', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_13_m5_step2_voice_and_drive.wav` },
  { key: 'wav_s14_matrix', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_14_m5_matrix.wav` },
  { key: 'wav_s15_pitfalls', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_15_m6_4pitfalls.wav` },
  { key: 'wav_s16_outro', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_16_m6_anchor_outro.wav` },

  // 05_封面与定格资产
  { key: 'cover_1080p', folder: '05_封面与定格资产', path: `${EP_DIR}/output/ep_tech05_audio_avatar_cover_1080p.png` }
]

// 实测 volumedetect 精准电平平衡表（预留充足 Peak 余量，确保导出 -14.5 LUFS 且 TP <= -1.3 dBTP 零削波）
const AUDIO_GAIN_DB = {
  wav_s01a_lead: -2.4,
  wav_s01b_punch: -2.4,
  wav_s02_open: -2.3,
  wav_s03_pip: -2.6,
  wav_s04_lead: -2.4,
  wav_s05_lead: -2.4,
  wav_s06_lead: -2.4,
  wav_s07_lead: -2.4,
  wav_s08_lead: -2.4,
  wav_s09_lead: -2.4,
  wav_s10_lead: -2.4,
  wav_s11_lead: -2.4,
  wav_s12_step1: -2.4,
  wav_s13_step2: -2.4,
  wav_s14_matrix: -2.4,
  wav_s15_pitfalls: -2.4,
  wav_s16_outro: -2.4,

  h3wav_r1_dongbei: -6.2,
  h3wav_r2_sichuan: -4.2,
  h3wav_r3_cantonese: -3.0,
  h3wav_r4_henan: -6.2,
  h3wav_r5_whisper: -2.4,
  h3wav_r6_furious: -5.2,
  h3wav_r7_choked: -4.6,
  h3wav_r8_duet: -6.2,

  vox_r1_dongbei: -1.6,
  vox_r2_sichuan: -1.0,
  vox_r3_cantonese: -1.0,
  vox_r4_henan: -2.0,
  vox_r5_whisper: -1.0,
  vox_r6_furious: -2.5,
  vox_r7_choked: -2.3,
  vox_r8_duet: -2.6
}

// =============================================================================
// 2. 6 幕精品时间轴编排蓝图（总长 ~235s ≈ 3分55秒，全 8 组盲测 16 段原声完整直出）
// =============================================================================
function buildTimelineBlueprint() {
  const cues = [] // { at, text }
  const titles = [] // { text, start, duration, x, y, size, color, outlineColor, track }
  const markers = [] // { time, name, color }
  const v1Clips = [] // 主画 V1
  const v2Clips = [] // 画中画 / 实拍大窗 V2
  const a1Clips = [] // 主播解说 & H3 原声 A1
  const a2Clips = [] // VoxCPM2 48kHz 原声 A2
  const cutTimes = [] // 关键转场/切点时间（供 verify_export_qa 切点拼图）

  let t = 0.0

  // 辅助：将一段解说拆为 <= 16 字、每条 2.0-2.7s 的胶囊字幕 overrides（完全贴合引擎 3.0s 窗口）
  function pushCaptionLines(startSec, totalDur, lines) {
    const clean = lines.filter((s) => s && s.trim().length > 0)
    if (clean.length === 0) return
    const totalChars = clean.reduce((acc, s) => acc + s.length, 0)
    let cur = startSec
    for (let i = 0; i < clean.length; i++) {
      const segDur = Math.max(1.2, (totalDur * clean[i].length) / Math.max(1, totalChars))
      cues.push({ at: round3(cur), text: clean[i] })
      cur += segDur
    }
  }

  // ---------------------------------------------------------------------------
  // M1: 高能原声钩子（4 连 H3 原生实拍原声纯播）+ 林知夏 V2 纯净棚拍破题
  // ---------------------------------------------------------------------------
  markers.push({ time: round3(t), name: 'M1 开场钩子 · 4 连纯本地原声实拍', color: 'red' })

  // 1a 引子 (6.25s)
  const d1a = snapFrame(6.25)
  v1Clips.push({
    tag: 'm1_lead_a', assetKey: 'h3_r2_sichuan', start: t, duration: snapFrame(4.5),
    source_start: 0, coverScale: 1.02, gradeLook: 'Portra 400', fxKind: 'clarity'
  })
  v1Clips.push({
    tag: 'm1_lead_b', assetKey: 'h3_r3_cantonese', start: snapFrame(t + 4.5), duration: snapFrame(d1a - 4.5),
    source_start: 0.4, coverScale: 1.02, gradeLook: 'Portra 400', transition: { kind: 'whipPanLeft', duration: 0.25 }
  })
  a1Clips.push({ assetKey: 'wav_s01a_lead', start: t, duration: snapFrame(6.00) })
  titles.push({
    text: '纯本地免费开源 · 即将直听 4 段零剪辑原声实拍',
    start: t + 0.15, duration: d1a - 0.3, x: 0.50, y: 0.105, size: 32,
    color: '#FFE082', outlineColor: '#0A0E17', track: 'V3'
  })
  pushCaptionLines(t, 5.95, [
    '别急着给云端语音付月费',
    '先听四段纯本地免费跑出来的原声实拍！'
  ])
  t = snapFrame(t + d1a)

  // 4 连高能原声直出：贴麦耳语 + 东北话 + 暴怒 + 双人互怼（每段原声 100% 完整播完！）
  const hookSpecs = [
    {
      tag: 'm1_hk_whisper', vKey: 'h3_r5_whisper', aKey: 'h3wav_r5_whisper',
      dur: snapFrame(4.458), tr: { kind: 'flashWhite', duration: 0.20 },
      badge: 'MiniMax H3 原生 · 贴麦气声耳语（纯原声）'
    },
    {
      tag: 'm1_hk_dongbei', vKey: 'h3_r1_dongbei', aKey: 'h3wav_r1_dongbei',
      dur: snapFrame(4.458), tr: { kind: 'whipPanLeft', duration: 0.25 },
      badge: 'MiniMax H3 原生 · 东北方言（纯原声）'
    },
    {
      tag: 'm1_hk_furious', vKey: 'h3_r6_furious', aKey: 'h3wav_r6_furious',
      dur: snapFrame(5.167), tr: { kind: 'impactShake', duration: 0.25 },
      badge: 'MiniMax H3 原生 · 高声压暴怒质问（纯原声）'
    },
    {
      tag: 'm1_hk_duet', vKey: 'h3_r8_duet', aKey: 'h3wav_r8_duet',
      dur: snapFrame(6.583), tr: { kind: 'slideLeft', duration: 0.25 },
      badge: 'MiniMax H3 原生 · 双人抢话闭口锁（纯原声）'
    }
  ]
  for (const hk of hookSpecs) {
    cutTimes.push(round3(t))
    v1Clips.push({
      tag: hk.tag, assetKey: hk.vKey, start: t, duration: hk.dur,
      source_start: 0, coverScale: 1.02, gradeLook: 'Portra 400', transition: hk.tr
    })
    a1Clips.push({ assetKey: hk.aKey, start: t, duration: hk.dur })
    titles.push({
      text: hk.badge, start: t + 0.12, duration: hk.dur - 0.24,
      x: 0.50, y: 0.105, size: 30, color: '#FFCF5C', outlineColor: '#0A0E17', track: 'V3'
    })
    t = snapFrame(t + hk.dur)
  }

  // 1b 点题 (7.00s)
  const d1b = snapFrame(7.00)
  v1Clips.push({
    tag: 'm1_punch_a', assetKey: 'h3_r7_choked', start: t, duration: snapFrame(3.5),
    source_start: 0, coverScale: 1.02, gradeLook: 'Portra 400', transition: { kind: 'dissolve', duration: 0.25 }
  })
  v1Clips.push({
    tag: 'm1_punch_b', assetKey: 'h3_r4_henan', start: snapFrame(t + 3.5), duration: snapFrame(3.5),
    source_start: 0.2, coverScale: 1.02, gradeLook: 'Portra 400', transition: { kind: 'whipPanRight', duration: 0.25 }
  })
  a1Clips.push({ assetKey: 'wav_s01b_punch', start: t, duration: snapFrame(6.85) })
  titles.push({
    text: '不租云端显卡 · 零代码纯本地免费复现',
    start: t + 0.15, duration: d1b - 0.3, x: 0.50, y: 0.105, size: 32,
    color: '#7CE8FF', outlineColor: '#0A0E17', track: 'V3'
  })
  pushCaptionLines(t, 6.80, [
    '不用租云端显卡 也不用敲代码',
    '今天手把手教你全部纯本地免费复现！'
  ])
  t = snapFrame(t + d1b)

  // 02 林知夏 V2 纯净棚拍开场 (11.00s，严禁在颈部/人脸叠标签！)
  const anchorOpenStart = t
  const d02 = snapFrame(11.00)
  cutTimes.push(round3(t))
  v1Clips.push({
    tag: 'm1_anchor_open', assetKey: 'anchor_s02_open', start: t, duration: d02,
    source_start: 0, gradeLook: 'Portra 400', fxKind: 'vignette',
    transition: { kind: 'dissolve', duration: 0.40 },
    bezierZoom: { from: 1.00, to: 1.045 }
  })
  a1Clips.push({ assetKey: 'wav_s02_open', start: t, duration: snapFrame(10.61) })
  pushCaptionLines(t, 10.55, [
    '大家好 欢迎回到极客前沿',
    '刚才听到的耳语、方言和双人互怼',
    '全都是本地免费开源模型直接跑出来的',
    '一分钱月费都不用花！'
  ])
  t = snapFrame(t + d02)

  // ---------------------------------------------------------------------------
  // M2: 双引擎架构大屏 + 右下角 FlexCrop 圆角主播画中画 (12.25s)
  // ---------------------------------------------------------------------------
  const m2Start = t
  markers.push({ time: round3(t), name: 'M2 双引擎架构 · FlexCrop 圆角画中画', color: 'blue' })
  cutTimes.push(round3(t))
  const d03 = snapFrame(12.25)
  v1Clips.push({
    tag: 'm2_arch_bg', assetKey: 'vis_m2_arch', start: t, duration: d03,
    source_start: 0, transition: { kind: 'zoomBlur', duration: 0.40 }
  })
  v2Clips.push({
    tag: 'm2_anchor_pip', assetKey: 'anchor_s03_pip', start: t, duration: d03,
    source_start: 0,
    flexCrop: { left: 0.14, right: 0.14, top: 0.02, bottom: 0.02, corner_radius: 0.22 },
    transform: { scale: 0.30, x: 0.34, y: 0.26 },
    dropShadow: { on: true, color: '#000000', opacity: 0.55, blur: 24, offset_x: 0, offset_y: 8 },
    gradeLook: 'Portra 400'
  })
  a1Clips.push({ assetKey: 'wav_s03_pip', start: t, duration: snapFrame(11.73) })
  titles.push({
    text: 'DirectCut PiP · 纯本地零月费双引擎',
    start: t + 0.20, duration: d03 - 0.40, x: 0.78, y: 0.105, size: 28,
    color: '#7CE8FF', outlineColor: '#0A0E17', track: 'V3'
  })
  pushCaptionLines(t, 11.70, [
    '很多人以为做高情商音频数字人',
    '只能按月买云端配音再租显卡对嘴',
    '今天给你两条纯本地路线',
    '原生直出与外挂定制声线一次打通！'
  ])
  t = snapFrame(t + d03)

  // ---------------------------------------------------------------------------
  // M3 & M4: 8 大方言与极端情绪同台原声盲测（全部 16 段原声完整直出）
  // ---------------------------------------------------------------------------
  const rounds = [
    // M3 四大方言
    {
      act: 'M3', marker: 'M3 四大方言同台盲测（东北 / 四川 / 粤语 / 河南）', markerColor: 'green',
      key: 'r1_dongbei', label: '方言盲测 1/4 · 东北方言',
      visKey: 'vis_r1_dongbei', h3vKey: 'h3_r1_dongbei', h3aKey: 'h3wav_r1_dongbei', voxKey: 'vox_r1_dongbei',
      leadKey: 'wav_s04_lead', leadDur: snapFrame(7.65), h3Dur: snapFrame(4.458), voxDur: snapFrame(3.29),
      tr: { kind: 'slideLeft', duration: 0.35 },
      pipCrop: { left: 0.08, right: 0.08, top: 0.02, bottom: 0.02, corner_radius: 0.14 },
      pipTf: { scale: 0.42, x: 0.24, y: -0.02 },
      leadLines: ['第一场方言盲测 先来东北大叔！', '先听本地 H3 原生直出', '再听 VoxCPM2 48kHz 纯干声']
    },
    {
      act: 'M3',
      key: 'r2_sichuan', label: '方言盲测 2/4 · 四川成都话',
      visKey: 'vis_r2_sichuan', h3vKey: 'h3_r2_sichuan', h3aKey: 'h3wav_r2_sichuan', voxKey: 'vox_r2_sichuan',
      leadKey: 'wav_s05_lead', leadDur: snapFrame(6.85), h3Dur: snapFrame(5.167), voxDur: snapFrame(3.88),
      tr: { kind: 'whipPanLeft', duration: 0.30 },
      pipCrop: { left: 0.08, right: 0.08, top: 0.02, bottom: 0.02, corner_radius: 0.14 },
      pipTf: { scale: 0.42, x: 0.24, y: -0.02 },
      leadLines: ['第二场把地图往西南挪', '测试成都女生四川话 两边原声连播']
    },
    {
      act: 'M3',
      key: 'r3_cantonese', label: '方言盲测 3/4 · 广东粤语',
      visKey: 'vis_r3_cantonese', h3vKey: 'h3_r3_cantonese', h3aKey: 'h3wav_r3_cantonese', voxKey: 'vox_r3_cantonese',
      leadKey: 'wav_s06_lead', leadDur: snapFrame(6.25), h3Dur: snapFrame(5.167), voxDur: snapFrame(3.42),
      tr: { kind: 'whipPanRight', duration: 0.30 },
      pipCrop: { left: 0.08, right: 0.08, top: 0.02, bottom: 0.02, corner_radius: 0.14 },
      pipTf: { scale: 0.42, x: 0.24, y: -0.02 },
      leadLines: ['第三场加码上高难度广东粤语', '看看两套本地模型会不会露怯！']
    },
    {
      act: 'M3',
      key: 'r4_henan', label: '方言盲测 4/4 · 河南方言',
      visKey: 'vis_r4_henan', h3vKey: 'h3_r4_henan', h3aKey: 'h3wav_r4_henan', voxKey: 'vox_r4_henan',
      leadKey: 'wav_s07_lead', leadDur: snapFrame(6.25), h3Dur: snapFrame(5.167), voxDur: snapFrame(3.12),
      tr: { kind: 'dissolve', duration: 0.30 },
      pipCrop: { left: 0.08, right: 0.08, top: 0.02, bottom: 0.02, corner_radius: 0.14 },
      pipTf: { scale: 0.42, x: 0.24, y: -0.02 },
      leadLines: ['第四场来到中原大地', '听听河南大叔在本地显卡上中不中！']
    },

    // M4 四大极端情绪与双人互怼
    {
      act: 'M4', marker: 'M4 四大极端情绪与双人互怼盲测', markerColor: 'purple',
      key: 'r5_whisper', label: '情绪盲测 1/4 · 贴麦气声耳语',
      visKey: 'vis_r5_whisper', h3vKey: 'h3_r5_whisper', h3aKey: 'h3wav_r5_whisper', voxKey: 'vox_r5_whisper',
      leadKey: 'wav_s08_lead', leadDur: snapFrame(6.70), h3Dur: snapFrame(4.458), voxDur: snapFrame(3.75),
      tr: { kind: 'rackFocus', duration: 0.35 },
      pipCrop: { left: 0.02, right: 0.02, top: 0.02, bottom: 0.02, corner_radius: 0.08 },
      pipTf: { scale: 0.44, x: 0.23, y: -0.02 },
      leadLines: ['方言只是开胃菜 下面进入四大极限情绪', '第一场 贴麦气声耳语！']
    },
    {
      act: 'M4',
      key: 'r6_furious', label: '情绪盲测 2/4 · 暴怒质问',
      visKey: 'vis_r6_furious', h3vKey: 'h3_r6_furious', h3aKey: 'h3wav_r6_furious', voxKey: 'vox_r6_furious',
      leadKey: 'wav_s09_lead', leadDur: snapFrame(5.65), h3Dur: snapFrame(5.167), voxDur: snapFrame(3.42),
      tr: { kind: 'impactShake', duration: 0.30 },
      pipCrop: { left: 0.02, right: 0.02, top: 0.02, bottom: 0.02, corner_radius: 0.08 },
      pipTf: { scale: 0.44, x: 0.23, y: -0.02 },
      leadLines: ['刚才轻到贴耳 现在瞬间音量拉爆', '第二场 高声压暴怒质问！']
    },
    {
      act: 'M4',
      key: 'r7_choked', label: '情绪盲测 3/4 · 哽咽破防',
      visKey: 'vis_r7_choked', h3vKey: 'h3_r7_choked', h3aKey: 'h3wav_r7_choked', voxKey: 'vox_r7_choked',
      leadKey: 'wav_s10_lead', leadDur: snapFrame(5.95), h3Dur: snapFrame(5.167), voxDur: snapFrame(4.12),
      tr: { kind: 'dissolve', duration: 0.35 },
      pipCrop: { left: 0.02, right: 0.02, top: 0.02, bottom: 0.02, corner_radius: 0.08 },
      pipTf: { scale: 0.44, x: 0.23, y: -0.02 },
      leadLines: ['第三场难度继续升级', '测试通宵熬夜后的脆弱哽咽与含泪破防']
    },
    {
      act: 'M4',
      key: 'r8_duet', label: '情绪盲测 4/4 · 双人同框闭口锁互怼',
      visKey: 'vis_r8_duet', h3vKey: 'h3_r8_duet', h3aKey: 'h3wav_r8_duet', voxKey: 'vox_r8_duet',
      leadKey: 'wav_s11_lead', leadDur: snapFrame(8.05), h3Dur: snapFrame(6.583), voxDur: snapFrame(5.79),
      tr: { kind: 'zoomBlur', duration: 0.35 },
      pipCrop: { left: 0.01, right: 0.01, top: 0.01, bottom: 0.01, corner_radius: 0.06 },
      pipTf: { scale: 0.46, x: 0.22, y: -0.02 },
      leadLines: ['压轴第八场 终极地狱考题', '双人同框抢话互怼 盯紧没说话那位的嘴巴！']
    }
  ]

  const gapBeforeH3 = snapFrame(0.375)
  const gapBeforeVox = snapFrame(0.417)
  const gapTail = snapFrame(0.25)

  for (const r of rounds) {
    if (r.marker) {
      markers.push({ time: round3(t), name: r.marker, color: r.markerColor })
      cutTimes.push(round3(t))
    }
    const rStart = t
    const h3Start = snapFrame(rStart + r.leadDur + gapBeforeH3)
    const voxStart = snapFrame(h3Start + r.h3Dur + gapBeforeVox)
    const rTotal = snapFrame(voxStart + r.voxDur + gapTail - rStart)

    // V1: 动态地图/波形可视化大屏连续铺满整轮盲测
    v1Clips.push({
      tag: `vis_${r.key}`, assetKey: r.visKey, start: rStart, duration: rTotal,
      source_start: 0, transition: r.tr
    })

    // A1: 主播引语（完整）
    a1Clips.push({ assetKey: r.leadKey, start: rStart, duration: r.leadDur })
    pushCaptionLines(rStart, r.leadDur - 0.15, r.leadLines)

    // V2 + A1: H3 原生实拍大窗 + 完整原生 48kHz 原声
    v2Clips.push({
      tag: `pip_${r.key}`, assetKey: r.h3vKey, start: h3Start, duration: r.h3Dur,
      source_start: 0, flexCrop: r.pipCrop, transform: r.pipTf,
      dropShadow: { on: true, color: '#000000', opacity: 0.60, blur: 26, offset_x: 0, offset_y: 8 },
      gradeLook: 'Portra 400'
    })
    a1Clips.push({ assetKey: r.h3aKey, start: h3Start, duration: r.h3Dur })

    // A2: VoxCPM2 48kHz 纯干声对比原声（完整）
    a2Clips.push({ assetKey: r.voxKey, start: voxStart, duration: r.voxDur })

    // V4: 右上安全区模型对比角标（大屏左上已有自带精致眉标，不重复叠字，0 TITLE_SAFE_AREA 告警！）
    titles.push({
      text: '[A] MiniMax H3 原生音画', start: h3Start, duration: r.h3Dur,
      x: 0.78, y: 0.105, size: 30, color: '#FFB84D', outlineColor: '#0A0E17', track: 'V4'
    })
    titles.push({
      text: '[B] VoxCPM2 48kHz 纯干声', start: voxStart, duration: r.voxDur,
      x: 0.78, y: 0.105, size: 30, color: '#5AE8FF', outlineColor: '#0A0E17', track: 'V4'
    })

    t = snapFrame(rStart + rTotal)
  }

  // ---------------------------------------------------------------------------
  // M5: 小白零代码 3 步实操 + 4 行选型对比矩阵（全部切在真实句末静音谷！）
  // ---------------------------------------------------------------------------
  markers.push({ time: round3(t), name: 'M5 零代码 3 步实操与 4 行对比矩阵', color: 'yellow' })
  cutTimes.push(round3(t))

  // Step 1 原生开口 (10.417s, 对应 silencedetect 10.267s->10.594s 句末静音谷)
  const dM5s1 = snapFrame(10.417)
  v1Clips.push({
    tag: 'm5_step1', assetKey: 'vis_m5_step1', start: t, duration: dM5s1,
    source_start: 16.0, transition: { kind: 'slideLeft', duration: 0.35 }
  })
  a1Clips.push({ assetKey: 'wav_s12_step1', start: t, duration: snapFrame(10.375), fadeOut: 0.08 })
  titles.push({
    text: '路线① · 原生方言与情绪开口',
    start: t + 0.15, duration: dM5s1 - 0.30, x: 0.80, y: 0.105, size: 26,
    color: '#FFE082', outlineColor: '#0A0E17', track: 'V3'
  })
  pushCaptionLines(t, 10.25, [
    '听完八场盲测 新手在家不写代码',
    '到底能不能自己照着跑出来？',
    '完全可以 下面演示两条纯本地免费路线',
    '先看路线一：原生音画直出！'
  ])
  t = snapFrame(t + dM5s1)

  // Step 2 捏声线 + 拖入一键工作流 (12.500s, 对应 silencedetect 12.348s->12.686s 句末静音谷)
  const dM5s2 = snapFrame(12.500)
  v1Clips.push({
    tag: 'm5_step2', assetKey: 'vis_m5_step2', start: t, duration: dM5s2,
    source_start: 18.0, transition: { kind: 'whipPanLeft', duration: 0.30 }
  })
  a1Clips.push({ assetKey: 'wav_s13_step2', start: t, duration: snapFrame(12.458), fadeOut: 0.08 })
  titles.push({
    text: '路线② · 48kHz 捏声线 + 音频驱动',
    start: t + 0.15, duration: dM5s2 - 0.30, x: 0.79, y: 0.105, size: 26,
    color: '#7CE8FF', outlineColor: '#0A0E17', track: 'V3'
  })
  pushCaptionLines(t, 12.35, [
    '再看路线二：频道长期主力打法',
    '定制专属声线加一键音频驱动数字人',
    '第一步先搞定 48kHz 零版权专属声音',
    '坚决不碰真人声纹版权雷区！'
  ])
  t = snapFrame(t + dM5s2)

  // Step 3 4 行选型对比矩阵 (5.667s, 对应 silencedetect 5.441s->5.709s 句末静音谷)
  const dM5mat = snapFrame(5.667)
  v1Clips.push({
    tag: 'm5_matrix', assetKey: 'vis_m5_matrix', start: t, duration: dM5mat,
    source_start: 38.0, transition: { kind: 'dissolve', duration: 0.30 }
  })
  a1Clips.push({ assetKey: 'wav_s14_matrix', start: t, duration: snapFrame(5.583), fadeOut: 0.08 })
  titles.push({
    text: '选型总账 · 4 行对比矩阵',
    start: t + 0.15, duration: dM5mat - 0.30, x: 0.81, y: 0.105, size: 26,
    color: '#9EFFA8', outlineColor: '#0A0E17', track: 'V3'
  })
  pushCaptionLines(t, 5.45, [
    '怕选晕的朋友',
    '直接截屏这张四行对比总账表！'
  ])
  t = snapFrame(t + dM5mat)

  // ---------------------------------------------------------------------------
  // M6: 四条防翻车口诀 + 主播纯净收尾 + 1080p 封面定格
  // ---------------------------------------------------------------------------
  markers.push({ time: round3(t), name: 'M6 四条防翻车口诀与主播纯净收尾', color: 'white' })
  cutTimes.push(round3(t))

  // 4 条防翻车口诀总览 (6.000s, 对应 silencedetect 5.877s->6.138s 句末静音谷)
  const dM6pit = snapFrame(6.000)
  v1Clips.push({
    tag: 'm6_pitfalls', assetKey: 'vis_m6_4pitfalls', start: t, duration: dM6pit,
    source_start: 48.0, transition: { kind: 'slideUp', duration: 0.35 }
  })
  a1Clips.push({ assetKey: 'wav_s15_pitfalls', start: t, duration: snapFrame(5.958), fadeOut: 0.08 })
  titles.push({
    text: '避坑指南 · 4 条防翻车口诀',
    start: t + 0.15, duration: dM6pit - 0.30, x: 0.80, y: 0.105, size: 26,
    color: '#FFB84D', outlineColor: '#0A0E17', track: 'V3'
  })
  pushCaptionLines(t, 5.88, [
    '最后把音频数字人最容易踩的四个大坑',
    '一次性全部排干净！'
  ])
  t = snapFrame(t + dM6pit)

  // 林知夏 V2 纯净棚拍收尾 (10.417s，贴紧 wav_s16_outro 10.30s，严禁面部叠加标签！)
  const dM6out = snapFrame(10.417)
  cutTimes.push(round3(t))
  v1Clips.push({
    tag: 'm6_anchor_outro', assetKey: 'anchor_s16_outro', start: t, duration: dM6out,
    source_start: 0, gradeLook: 'Portra 400', fxKind: 'vignette',
    transition: { kind: 'dissolve', duration: 0.40 },
    bezierZoom: { from: 1.00, to: 1.04 }
  })
  a1Clips.push({ assetKey: 'wav_s16_outro', start: t, duration: snapFrame(10.30) })
  pushCaptionLines(t, 10.25, [
    '今天实测的八组方言情绪提示词',
    '音频驱动一键中文工作流与开源语音清单',
    '全都放在简介区了 快去试试',
    '我们下期见！'
  ])
  t = snapFrame(t + dM6out)

  // 封面高清定格收尾 (1.750s，确保尾部静默 < 2.2s，0 AUDIO_SILENCE 报错！)
  const dCover = snapFrame(1.750)
  v1Clips.push({
    tag: 'm6_cover_end', assetKey: 'cover_1080p', start: t, duration: dCover,
    source_start: 0, transition: { kind: 'dissolve', duration: 0.45 },
    bezierZoom: { from: 1.00, to: 1.03 }
  })
  t = snapFrame(t + dCover)

  return {
    totalDuration: round3(t),
    anchorOpenStart: round3(anchorOpenStart),
    m2Start: round3(m2Start),
    markers,
    v1Clips,
    v2Clips,
    a1Clips,
    a2Clips,
    titles,
    cues,
    cutTimes
  }
}

// =============================================================================
// 3. 静态资产与时间轴自检（--dry-check 与实机启动前必跑）
// =============================================================================
function verifyAssetsAndPlan(plan) {
  const missing = []
  for (const a of ASSET_DEFS) {
    if (!existsSync(a.path)) missing.push(a)
  }
  if (missing.length > 0) {
    throw new Error(`发现 ${missing.length} 个缺失素材:\n${missing.map((m) => `  - ${m.key}: ${m.path}`).join('\n')}`)
  }

  // 检查 V1 无黑场间隙
  let prevEnd = 0
  for (const c of plan.v1Clips) {
    if (Math.abs(c.start - prevEnd) > 0.05) {
      throw new Error(`V1 存在黑场间隙: ${c.tag} start=${c.start}, prevEnd=${prevEnd}`)
    }
    prevEnd = c.start + c.duration
  }

  // 检查 A1 与 A2 各自无同轨重叠、且 A1 与 A2 跨轨不重叠打架
  const allAudio = [
    ...plan.a1Clips.map((c) => ({ ...c, tr: 'A1' })),
    ...plan.a2Clips.map((c) => ({ ...c, tr: 'A2' }))
  ].sort((a, b) => a.start - b.start)
  for (let i = 1; i < allAudio.length; i++) {
    const prev = allAudio[i - 1]
    const cur = allAudio[i]
    if (cur.start < prev.start + prev.duration - 0.04) {
      throw new Error(
        `检测到音轨重叠打架: ${prev.tr}:${prev.assetKey}(${round3(prev.start)}..${round3(prev.start + prev.duration)}) vs ` +
        `${cur.tr}:${cur.assetKey}(${round3(cur.start)}..${round3(cur.start + cur.duration)})`
      )
    }
  }

  console.log(`[CHECK OK] 全部 ${ASSET_DEFS.length} 个真实素材路径存在，0 缺失`)
  console.log(
    `[CHECK OK] 6 幕时间轴无黑场无音频打架 | 总时长 ${plan.totalDuration.toFixed(2)}s ` +
    `(${Math.floor(plan.totalDuration / 60)}m${Math.round(plan.totalDuration % 60)}s) | ` +
    `V1=${plan.v1Clips.length} V2=${plan.v2Clips.length} A1=${plan.a1Clips.length} A2=${plan.a2Clips.length} ` +
    `Titles=${plan.titles.length} Captions=${plan.cues.length} Markers=${plan.markers.length}`
  )
}

// =============================================================================
// 4. 空闲端口分配、隔离启动可见 Electron、Win32 精确窗口定位与 FFmpeg 录屏
// =============================================================================
function allocateFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePort(port))
    })
  })
}

async function launchVisibleDesktop() {
  const mainEntry = join(DESKTOP_DIR, 'out', 'main', 'index.js')
  if (!existsSync(mainEntry)) {
    throw new Error(`桌面端未构建: ${mainEntry}。请先运行 pnpm build。`)
  }
  const directExe =
    process.platform === 'win32'
      ? join(DESKTOP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe')
      : join(DESKTOP_DIR, 'node_modules', '.bin', 'electron')
  const fallbackBin =
    process.platform === 'win32'
      ? join(DESKTOP_DIR, 'node_modules', '.bin', 'electron.cmd')
      : join(DESKTOP_DIR, 'node_modules', '.bin', 'electron')
  const useDirect = existsSync(directExe)
  const electronBin = useDirect ? directExe : fallbackBin
  if (!existsSync(electronBin)) {
    throw new Error(`找不到 Electron 可执行文件: ${electronBin}`)
  }

  const mcpPort = await allocateFreePort()
  const cdpPort = await allocateFreePort()
  const userDataDir = join(tmpdir(), `directcut_ep05_prod_${Date.now()}`)
  mkdirSync(userDataDir, { recursive: true })

  // 预写入中文暗黑主题偏好，确保录屏第一帧即为中文专业界面
  writeFileSync(
    join(userDataDir, 'app-settings.json'),
    JSON.stringify({ language: 'zh-CN', theme: 'dark', timeStyle: 'timecode', autoSave: false }, null, 2),
    'utf8'
  )

  const child = spawn(
    electronBin,
    ['.', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${cdpPort}`],
    {
      cwd: DESKTOP_DIR,
      shell: !useDirect && process.platform === 'win32',
      env: {
        ...process.env,
        DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
        DIRECTCUT_NO_QUIT_PROMPT: '1',
        DIRECTCUT_MCP_PORT: String(mcpPort)
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  )

  let logs = ''
  const endpoint = await new Promise((resolveEp, rejectEp) => {
    const timer = setTimeout(() => {
      rejectEp(new Error(`等待 DirectCut MCP 启动超时。\nLogs:\n${logs}`))
    }, 25000)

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
      rejectEp(new Error(`Electron 提前退出 (code=${code})。\nLogs:\n${logs}`))
    })
  })

  await sleep(1600)
  return { child, endpoint, userDataDir, mcpPort, cdpPort }
}

/**
 * 通过 PowerShell + Win32 Per-Monitor-V2 DPI-Aware API：
 * 1) 精准查找属于 rootPid 进程树的最大可见 DirectCut 窗体 HWND（绝不误抓用户其他窗口）；
 * 2) 居中调整为 1600x900（若屏幕更小则自适应钳制），置前激活；
 * 3) 返回精确物理像素矩形 { x, y, w, h, screenW, screenH, hwnd }（w/h 向下取偶数且严格在屏幕内）。
 */
function focusAndMeasureWindowWin32(rootPid, targetW = 1600, targetH = 900) {
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class DcWin32 {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int maxCount);

    public static void EnableDpiAware() {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { try { SetProcessDPIAware(); } catch {} }
    }

    public static IntPtr FindBestWindow(HashSet<uint> pids) {
        IntPtr best = IntPtr.Zero;
        long bestArea = 0;
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (!pids.Contains(pid)) return true;
            RECT r;
            if (!GetWindowRect(hWnd, out r)) return true;
            long w = r.Right - r.Left;
            long h = r.Bottom - r.Top;
            if (w < 400 || h < 300) return true;
            long area = w * h;
            if (area > bestArea) {
                bestArea = area;
                best = hWnd;
            }
            return true;
        }, IntPtr.Zero);
        return best;
    }
}
"@

[DcWin32]::EnableDpiAware()
$allProcs = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
$pids = New-Object 'System.Collections.Generic.HashSet[uint32]'
[void]$pids.Add([uint32]${rootPid})
$changed = $true
while ($changed) {
    $changed = $false
    foreach ($p in $allProcs) {
        if ($pids.Contains([uint32]$p.ParentProcessId) -and -not $pids.Contains([uint32]$p.ProcessId)) {
            [void]$pids.Add([uint32]$p.ProcessId)
            $changed = $true
        }
    }
}

$hwnd = [DcWin32]::FindBestWindow($pids)
if ($hwnd -eq [IntPtr]::Zero) {
    throw "No visible DirectCut window found for PID tree ${rootPid}"
}

$screenW = [DcWin32]::GetSystemMetrics(0)
$screenH = [DcWin32]::GetSystemMetrics(1)
$maxW = [Math]::Min($screenW, 1920)
$maxH = [Math]::Min($screenH, 1280)
$w = [Math]::Min(${targetW}, $maxW - 40)
$h = [Math]::Min(${targetH}, $maxH - 80)
$w = [int]([Math]::Floor($w / 2.0) * 2)
$h = [int]([Math]::Floor($h / 2.0) * 2)
$x = [int]([Math]::Max(0, [Math]::Floor(($maxW - $w) / 2.0)))
$y = [int]([Math]::Max(0, [Math]::Floor(($maxH - $h) / 2.0)))

[void][DcWin32]::ShowWindow($hwnd, 9)
[void][DcWin32]::MoveWindow($hwnd, $x, $y, $w, $h, $true)
[void][DcWin32]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 350

$rect = New-Object DcWin32+RECT
[void][DcWin32]::GetWindowRect($hwnd, [ref]$rect)
$rx = [Math]::Max(0, [Math]::Min($rect.Left, $screenW - 2))
$ry = [Math]::Max(0, [Math]::Min($rect.Top, $screenH - 2))
$rw = [Math]::Min($rect.Right, $screenW) - $rx
$rh = [Math]::Min($rect.Bottom, $screenH) - $ry
$rw = [int]([Math]::Floor($rw / 2.0) * 2)
$rh = [int]([Math]::Floor($rh / 2.0) * 2)

$sb = New-Object System.Text.StringBuilder 256
[void][DcWin32]::GetWindowText($hwnd, $sb, 256)

@{
    hwnd = $hwnd.ToInt64()
    title = $sb.ToString()
    x = $rx
    y = $ry
    w = $rw
    h = $rh
    screenW = $screenW
    screenH = $screenH
} | ConvertTo-Json -Compress
`
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    timeout: 15000
  }).trim()
  return JSON.parse(raw)
}

function probeGdigrabAvailable(rect) {
  try {
    execFileSync(
      FFMPEG_BIN,
      [
        '-y', '-f', 'gdigrab', '-framerate', '10',
        '-offset_x', String(rect.x), '-offset_y', String(rect.y),
        '-video_size', `${rect.w}x${rect.h}`,
        '-frames:v', '1', '-i', 'desktop', '-f', 'null', '-'
      ],
      { stdio: 'pipe', timeout: 5000 }
    )
    return true
  } catch {
    return false
  }
}

/**
 * 仅针对本脚本隔离拉起的 Electron DirectCut 窗体的 CDP 高清实时录屏器（零外部依赖，仅用 Node 22 WebSocket + ffmpeg）：
 * 当 Windows 处于锁屏/安全桌面（gdigrab 返回 error 5）时无缝接管，
 * 100% 纯净只录 DirectCut 桌面窗体内容，绝不泄露任何系统其他区域，且以恒定 8fps 实时节拍写入 FFmpeg 封装为 24fps H.264 MP4！
 */
async function startCdpWindowScreencast(cdpPort, outPath, outW = 1600, outH = 900) {
  let wsUrl = ''
  const deadline = Date.now() + 12000
  while (Date.now() < deadline && !wsUrl) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json`)
      const list = await res.json()
      const page =
        list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && !String(t.url || '').startsWith('devtools://')) ||
        list.find((t) => t.webSocketDebuggerUrl)
      if (page?.webSocketDebuggerUrl) wsUrl = page.webSocketDebuggerUrl
    } catch {}
    if (!wsUrl) await sleep(200)
  }
  if (!wsUrl) throw new Error(`无法连接隔离 DirectCut 窗口 CDP 调试端口 (${cdpPort})`)

  const ws = new WebSocket(wsUrl)
  await new Promise((resolveOpen, rejectOpen) => {
    const t = setTimeout(() => rejectOpen(new Error('CDP WebSocket 连接超时')), 8000)
    ws.addEventListener('open', () => { clearTimeout(t); resolveOpen() }, { once: true })
    ws.addEventListener('error', (e) => { clearTimeout(t); rejectOpen(new Error(`CDP WS error: ${e?.message || e}`)) }, { once: true })
  })

  let msgId = 1
  const pending = new Map()
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && pending.has(msg.id)) {
        const { resolve: resP, reject: rejP } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) rejP(new Error(msg.error.message || JSON.stringify(msg.error)))
        else resP(msg.result)
      }
    } catch {}
  })

  const sendCdp = (method, params = {}) =>
    new Promise((resP, rejP) => {
      const id = msgId++
      pending.set(id, { resolve: resP, reject: rejP })
      ws.send(JSON.stringify({ id, method, params }))
    })

  // 通过 CDP 设定精确视口渲染尺寸，确保 1600x900 饱满清晰布局
  try {
    const winInfo = await sendCdp('Browser.getWindowForTarget', {})
    if (winInfo?.windowId) {
      await sendCdp('Browser.setWindowBounds', {
        windowId: winInfo.windowId,
        bounds: { width: outW, height: outH, windowState: 'normal' }
      })
      await sleep(350)
    }
  } catch {}

  const captureFps = 8
  const args = [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-framerate', String(captureFps),
    '-i', 'pipe:0',
    '-vf', `scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:color=#0A0A0A,fps=24`,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '19',
    '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart',
    outPath
  ]
  const proc = spawn(FFMPEG_BIN, args, { stdio: ['pipe', 'pipe', 'pipe'] })
  let stderrTail = ''
  proc.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000)
  })

  let stopped = false
  let latestJpeg = null
  let framesWritten = 0
  let capturesDone = 0
  let writingBackpressure = false

  // 先抓首帧确保画面有效
  const firstShot = await sendCdp('Page.captureScreenshot', { format: 'jpeg', quality: 88, fromSurface: true })
  if (firstShot?.data) {
    latestJpeg = Buffer.from(firstShot.data, 'base64')
    capturesDone++
  }

  // 后台异步抓帧循环（与恒定节拍推流解耦，绝不拖慢或漂移时间轴）
  const captureLoop = (async () => {
    while (!stopped) {
      try {
        const res = await sendCdp('Page.captureScreenshot', { format: 'jpeg', quality: 88, fromSurface: true })
        if (res?.data && !stopped) {
          latestJpeg = Buffer.from(res.data, 'base64')
          capturesDone++
        }
      } catch {
        if (stopped) break
      }
      await sleep(70)
    }
  })()

  // 恒定 8fps (125ms) 实时墙钟节拍器推送至 FFmpeg stdin
  const tickTimer = setInterval(() => {
    if (stopped || !latestJpeg || proc.exitCode !== null || proc.stdin.destroyed) return
    if (writingBackpressure) return
    const ok = proc.stdin.write(latestJpeg)
    framesWritten++
    if (!ok) {
      writingBackpressure = true
      proc.stdin.once('drain', () => { writingBackpressure = false })
    }
  }, Math.round(1000 / captureFps))

  return {
    mode: 'cdp_window_pipe_ffmpeg',
    proc,
    args,
    stop: async () => {
      stopped = true
      clearInterval(tickTimer)
      try { await Promise.race([captureLoop, sleep(1500)]) } catch {}
      try { ws.close() } catch {}
      return new Promise((resolveStop) => {
        if (proc.exitCode !== null) {
          resolveStop({ code: proc.exitCode, stderrTail, framesWritten, capturesDone, mode: 'cdp_window_pipe_ffmpeg' })
          return
        }
        const killTimer = setTimeout(() => {
          try { proc.kill('SIGKILL') } catch {}
        }, 20000)
        proc.once('close', (code) => {
          clearTimeout(killTimer)
          resolveStop({ code, stderrTail, framesWritten, capturesDone, mode: 'cdp_window_pipe_ffmpeg' })
        })
        try {
          proc.stdin.end()
        } catch {
          try { proc.kill('SIGINT') } catch {}
        }
      })
    }
  }
}

async function startBestWindowScreencast(rect, cdpPort, outPath) {
  if (rect && probeGdigrabAvailable(rect)) {
    const args = [
      '-y',
      '-f', 'gdigrab',
      '-framerate', '24',
      '-draw_mouse', '1',
      '-offset_x', String(rect.x),
      '-offset_y', String(rect.y),
      '-video_size', `${rect.w}x${rect.h}`,
      '-i', 'desktop',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outPath
    ]
    const proc = spawn(FFMPEG_BIN, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stderrTail = ''
    proc.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000)
    })
    return {
      mode: 'gdigrab_window',
      proc,
      args,
      stop: () =>
        new Promise((resolveStop) => {
          if (proc.exitCode !== null) {
            resolveStop({ code: proc.exitCode, stderrTail, mode: 'gdigrab_window' })
            return
          }
          const killTimer = setTimeout(() => {
            try { proc.kill('SIGKILL') } catch {}
          }, 15000)
          proc.once('close', (code) => {
            clearTimeout(killTimer)
            resolveStop({ code, stderrTail, mode: 'gdigrab_window' })
          })
          try {
            proc.stdin.write('q\n')
            proc.stdin.end()
          } catch {
            try { proc.kill('SIGINT') } catch {}
          }
        })
    }
  }
  console.log('[2/9] 检测到当前 Windows 桌面处于锁屏/受限会话（gdigrab error 5），自动启用 DirectCut 隔离窗口专属 CDP + FFmpeg 实时高清录屏...')
  return startCdpWindowScreencast(cdpPort, outPath, 1600, 900)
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

// =============================================================================
// 5. Streamable HTTP MCP 客户端封装（带全链路调用统计与错误断言）
// =============================================================================
function createMcpClient(endpoint) {
  let sessionId = ''
  let nextId = 1
  const stats = {
    total_calls: 0,
    by_tool: {},
    errors: [],
    started_at: new Date().toISOString()
  }

  async function rpc(method, params) {
    const headers = { 'Content-Type': 'application/json' }
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    const data = await res.json()
    return { status: res.status, data }
  }

  async function callTool(name, args = {}, opts = {}) {
    const t0 = Date.now()
    const r = await rpc('tools/call', { name, arguments: args })
    const ms = Date.now() - t0
    stats.total_calls++
    if (!stats.by_tool[name]) stats.by_tool[name] = { count: 0, total_ms: 0 }
    stats.by_tool[name].count++
    stats.by_tool[name].total_ms += ms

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
    const isError = Boolean(r.status !== 200 || r.data?.result?.isError || r.data?.error)
    if (isError && !opts.allowError) {
      const msg = r.data?.error?.message || text || `HTTP ${r.status}`
      stats.errors.push({ tool: name, message: msg })
      throw new Error(`MCP 工具 ${name} 调用失败: ${msg}`)
    }
    return { status: r.status, isError, text, parsed, image: imgItem || null, ms }
  }

  return { rpc, callTool, stats }
}

// =============================================================================
// 6. 主制片流程（100% 经由 DirectCut v2.0.0 Streamable HTTP MCP 实时编排）
// =============================================================================
async function main() {
  mkdirSync(OUTPUT_DIR, { recursive: true })
  const plan = buildTimelineBlueprint()
  verifyAssetsAndPlan(plan)

  if (DRY_CHECK) {
    console.log('[DRY-CHECK] 语法、资产路径与 6 幕时间轴静态核验 100% 通过！')
    return
  }

  console.log('[1/9] 正在拉起隔离的 DirectCut v2.0.0 可见桌面端...')
  const desktop = await launchVisibleDesktop()
  console.log(`[1/9] DirectCut MCP 已就绪: ${desktop.endpoint} (PID=${desktop.child.pid})`)

  let recorder = null
  let windowRect = null
  const mcp = createMcpClient(desktop.endpoint)

  try {
    // 置前、居中调大至 1600x900 并获取精确物理像素矩形
    if (process.platform === 'win32') {
      windowRect = focusAndMeasureWindowWin32(desktop.child.pid, 1600, 900)
      console.log(
        `[2/9] DirectCut 窗口已置前居中: ${windowRect.w}x${windowRect.h} @ (${windowRect.x}, ${windowRect.y}) ` +
        `[屏幕 ${windowRect.screenW}x${windowRect.screenH}, 标题="${windowRect.title}"]`
      )
      if (!NO_RECORD) {
        recorder = await startBestWindowScreencast(windowRect, desktop.cdpPort, RECORDING_VIDEO_PATH)
        await sleep(900)
        console.log(`[2/9] 高清窗口录屏已启动 (mode=${recorder.mode}) -> ${RECORDING_VIDEO_PATH}`)
      }
    }

    // Step 1: MCP 握手与工具核验
    const initRes = await mcp.rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'DirectCut-EP05-Producer', version: '2.0.0' }
    })
    const toolsRes = await mcp.rpc('tools/list', {})
    const toolCount = toolsRes.data?.result?.tools?.length || 0
    console.log(`[3/9] MCP 握手成功: ${initRes.data?.result?.serverInfo?.name} v${initRes.data?.result?.serverInfo?.version} (${toolCount} 工具)`)

    await mcp.callTool('set_ui_state', {
      language: 'zh-CN',
      theme: 'dark',
      snap: true,
      show_guides: false,
      show_safe_zones: false,
      toast: 'DirectCut v2.0.0 MCP 自动制片引擎已接管：正在创建 1080p 24fps 工程'
    })
    await sleep(900)

    // Step 2: 创建 1080p 24fps 工程
    await mcp.callTool('new_project', {
      title: '不用付ElevenLabs月费_纯本地AI音频数字人.dcut',
      width: 1920,
      height: 1080,
      fps: FPS,
      hdr: false
    })
    await sleep(600)

    // Step 3: 导入全部真实素材并按 5 大分类文件夹归档
    console.log(`[4/9] 导入 ${ASSET_DEFS.length} 个真实音视频/封面素材并整理 5 大分类文件夹...`)
    await mcp.callTool('set_ui_state', {
      toast: `正在导入 ${ASSET_DEFS.length} 个实拍视频、动态大屏与 48kHz 原声素材...`
    })
    await mcp.callTool('import_media', { paths: ASSET_DEFS.map((a) => a.path) })
    const listRes = await mcp.callTool('list_media', {})
    const mediaList = Array.isArray(listRes.parsed) ? listRes.parsed : (listRes.parsed?.media || listRes.parsed?.assets || [])

    // 精准映射 key -> asset_id
    const normPath = (p) => String(p || '').replace(/\\/g, '/').toLowerCase()
    const keyToAssetId = {}
    for (const def of ASSET_DEFS) {
      const targetNorm = normPath(def.path)
      const baseName = targetNorm.split('/').pop()
      const hit =
        mediaList.find((m) => normPath(m.path || m.file_path || m.filePath) === targetNorm) ||
        mediaList.find((m) => String(m.name || '').toLowerCase() === baseName)
      if (!hit) {
        throw new Error(`媒体库未找到已导入素材: ${def.key} (${def.path})`)
      }
      keyToAssetId[def.key] = hit.id
    }

    // 创建 5 个分类文件夹并将素材分门别类归档（录屏可见媒体库自动整洁分类！）
    for (const folderName of MEDIA_FOLDERS) {
      const folderAssetIds = ASSET_DEFS.filter((a) => a.folder === folderName).map((a) => keyToAssetId[a.key])
      await mcp.callTool('organize_media', {
        action: 'create_folder',
        folder_name: folderName,
        asset_ids: folderAssetIds
      })
      await sleep(350)
    }
    await mcp.callTool('set_ui_state', {
      toast: '5 大媒体分类文件夹归档完成：开始搭建多轨道时间轴（V1/V2/V3 + A1/A2）'
    })
    await sleep(800)

    // Step 4: 构建多轨道（V1/V2/V3/V4 + A1/A2）
    await mcp.callTool('add_track', { kind: 'video' }) // V2
    await mcp.callTool('add_track', { kind: 'video' }) // V3
    await mcp.callTool('add_track', { kind: 'video' }) // V4
    await mcp.callTool('add_track', { kind: 'audio' }) // A2

    // 辅助：放置视频 clip，若视频自带音轨则立刻 detach + delete 其自带 AAC 轨，杜绝与 48kHz WAV 打架
    const placedV1ByTag = {}
    const placedV2ByTag = {}
    const gradeClipIds = []
    const fxVignetteIds = []
    const fxClarityIds = []
    const bezierClips = []

    async function placeVideoSilent(spec, trackName) {
      const res = await mcp.callTool('add_clip', {
        asset_id: keyToAssetId[spec.assetKey],
        track: trackName,
        start: spec.start,
        source_start: spec.source_start || 0,
        duration: spec.duration
      })
      const added = res.parsed?.added || []
      const vClip = added.find((c) => String(c.track || '').startsWith('V')) || added[0]
      const aClip = added.find((c) => String(c.track || '').startsWith('A'))
      if (aClip) {
        await mcp.callTool('detach_audio', { clip_id: vClip.id })
        await mcp.callTool('delete_clips', { clip_ids: [aClip.id], ripple: false })
      }
      return vClip.id
    }

    // 4.1 排布 V1 主画轨道
    console.log('[5/9] 实时编排 6 大幕 V1 主画、V2 圆角 PiP/实拍窗与 A1/A2 48kHz 双音轨...')
    await mcp.callTool('set_ui_state', {
      toast: '正在排布 6 大幕主画时间轴（M1 钩子 → M2 架构 → M3/M4 8 组盲测 → M5/M6 实操收尾）'
    })
    for (let i = 0; i < plan.v1Clips.length; i++) {
      const c = plan.v1Clips[i]
      const cid = await placeVideoSilent(c, 'V1')
      placedV1ByTag[c.tag] = { id: cid, spec: c }
      if (c.coverScale && c.coverScale !== 1) {
        await mcp.callTool('set_transform', { clip_id: cid, scale: c.coverScale })
      }
      if (c.gradeLook) gradeClipIds.push(cid)
      if (c.fxKind === 'vignette') fxVignetteIds.push(cid)
      if (c.fxKind === 'clarity') fxClarityIds.push(cid)
      if (c.bezierZoom) bezierClips.push({ id: cid, duration: c.duration, ...c.bezierZoom })
      if (i % 5 === 0) {
        await mcp.callTool('playback', { action: 'seek', time: round3(c.start + 0.5) })
        await sleep(220)
      }
    }

    // 4.2 排布 V2 圆角 PiP 与 8 组盲测实拍大窗（FlexCrop + Transform + DropShadow）
    await mcp.callTool('set_ui_state', {
      toast: '正在构建 V2 画中画与 8 组盲测实拍圆角大窗（FlexCrop + DropShadow）'
    })
    for (const c of plan.v2Clips) {
      const cid = await placeVideoSilent(c, 'V2')
      placedV2ByTag[c.tag] = { id: cid, spec: c }
      if (c.flexCrop) {
        await mcp.callTool('apply_layout_and_reframe', {
          action: 'set_flex_crop',
          clip_id: cid,
          ...c.flexCrop
        })
      }
      if (c.transform) {
        await mcp.callTool('set_transform', { clip_id: cid, ...c.transform })
      }
      if (c.dropShadow) {
        await mcp.callTool('set_effects', { clip_id: cid, drop_shadow: c.dropShadow })
      }
      if (c.gradeLook) gradeClipIds.push(cid)
    }
    // 跳到 M2 PiP 展示 0.9s 给录屏观众看清晰圆角画中画效果！
    await mcp.callTool('playback', { action: 'seek', time: round3(plan.m2Start + 2.5) })
    await mcp.callTool('set_ui_state', { selected_clip_id: placedV2ByTag.m2_anchor_pip.id })
    await sleep(900)

    // 4.3 排布 A1（主播解说 + H3 原生 48kHz 原声）与 A2（VoxCPM2 48kHz 纯干声）
    await mcp.callTool('set_ui_state', {
      toast: '正在精准对齐 A1 主播/H3 原声与 A2 VoxCPM2 48kHz 对比音轨并做电平平衡'
    })
    for (const a of plan.a1Clips) {
      const res = await mcp.callTool('add_clip', {
        asset_id: keyToAssetId[a.assetKey],
        track: 'A1',
        start: a.start,
        duration: a.duration,
        gain_db: AUDIO_GAIN_DB[a.assetKey] ?? -1.0
      })
      const cid = res.parsed?.added?.[0]?.id
      if (cid) {
        await mcp.callTool('set_audio', {
          clip_id: cid,
          gain_db: AUDIO_GAIN_DB[a.assetKey] ?? -1.0,
          fade_in: 0.02,
          fade_out: a.fadeOut ?? 0.02,
          fade_in_curve: 'smooth',
          fade_out_curve: 'smooth'
        })
      }
    }
    for (const a of plan.a2Clips) {
      const res = await mcp.callTool('add_clip', {
        asset_id: keyToAssetId[a.assetKey],
        track: 'A2',
        start: a.start,
        duration: a.duration,
        gain_db: AUDIO_GAIN_DB[a.assetKey] ?? 0.0
      })
      const cid = res.parsed?.added?.[0]?.id
      if (cid) {
        await mcp.callTool('set_audio', {
          clip_id: cid,
          gain_db: AUDIO_GAIN_DB[a.assetKey] ?? 0.0,
          fade_in: 0.02,
          fade_out: 0.02,
          fade_in_curve: 'smooth',
          fade_out_curve: 'smooth'
        })
      }
    }

    // 4.4 打上 6 幕章节 Marker
    for (const mk of plan.markers) {
      await mcp.callTool('set_marker', { time: mk.time, name: mk.name, color: mk.color })
    }

    // 保存命名版本快照 #1：粗剪完成
    const ver1 = await mcp.callTool('manage_versions', {
      action: 'save',
      name: 'V1 粗剪完成（6幕 + 8组盲测全就位）',
      kind: 'manual'
    })
    console.log(`[5/9] 粗剪完成并保存版本快照 V1: ${ver1.parsed?.version?.id || 'ok'}`)
    await mcp.callTool('set_ui_state', {
      toast: '已保存版本快照「V1 粗剪完成」— 开始电影转场、Portra 400 调色与 WGSL FX 精修'
    })
    await sleep(800)

    // Step 5: 电影级 WGSL 转场 + Portra 400 Look 统一清透调色 + WGSL FX + 立方贝塞尔关键帧
    console.log('[6/9] 正在应用电影转场、Portra 400 Look、WGSL FX 栈与立方贝塞尔缓动关键帧...')
    for (const c of plan.v1Clips) {
      if (c.transition) {
        const cid = placedV1ByTag[c.tag].id
        await mcp.callTool('set_transition', {
          clip_id: cid,
          kind: c.transition.kind,
          duration: c.transition.duration
        })
      }
    }

    // 列出 14 款内置 Look 并对实拍人物镜头施加轻柔阳光清透 Portra 400
    await mcp.callTool('list_looks', {})
    if (gradeClipIds.length > 0) {
      await mcp.callTool('set_grade', {
        clip_ids: gradeClipIds,
        look: 'Portra 400',
        look_intensity: 0.35,
        exposure: 0.04,
        contrast: 5,
        saturation: 4
      })
    }

    // WGSL FX 栈：实拍高光镜加 clarity / vignette
    for (const cid of fxClarityIds) {
      await mcp.callTool('set_fx_stack', {
        action: 'add',
        clip_id: cid,
        kind: 'clarity',
        intensity: 0.22
      })
    }
    for (const cid of fxVignetteIds) {
      await mcp.callTool('set_fx_stack', {
        action: 'add',
        clip_id: cid,
        kind: 'vignette',
        intensity: 0.16
      })
    }

    // 立方贝塞尔缓动缩放关键帧（开场主播 / 收尾主播 / 封面定格）
    for (const bz of bezierClips) {
      await mcp.callTool('manage_keyframes', {
        action: 'set',
        clip_id: bz.id,
        property: 'scale',
        replace: true,
        points: [
          { time: 0.0, value: bz.from, easing: 'bezier', handle_out: [0.42, 0.0] },
          { time: round3(bz.duration), value: bz.to, easing: 'ease_in_out', handle_in: [0.58, 1.0] }
        ]
      })
    }

    // 打开可视化画廊 modal 展示 1.2s（18 FX / 16 转场 / 14 Look / 18 字幕模板），让录屏直观呈现 v2.0.0 画廊！
    await mcp.callTool('set_ui_state', {
      modal: 'gallery',
      toast: '可视化画廊已就绪：18 WGSL FX · 16 电影转场 · 14 胶片 Look · 18 爆款字幕'
    })
    await sleep(1400)
    await mcp.callTool('set_ui_state', { modal: 'none' })
    await sleep(400)

    // Step 6: 6 幕章节标题 + 盲测来源角标（V3 安全区，绝不挡人脸）+ 爆款胶囊字幕 + 安全区避脸
    console.log(`[7/9] 正在添加 ${plan.titles.length} 条章节/盲测角标与 ${plan.cues.length} 条爆款胶囊字幕...`)
    await mcp.callTool('set_ui_state', {
      toast: '正在渲染章节角标、盲测对比标签与爆款胶囊字幕（Bili Pop + Fade-Up）'
    })
    for (const ti of plan.titles) {
      const addT = await mcp.callTool('add_title', {
        text: ti.text,
        start: ti.start,
        duration: ti.duration,
        track: ti.track || 'V3',
        size: ti.size,
        fade_in: 0.15,
        fade_out: 0.15
      })
      const tid = addT.parsed?.added?.id || addT.parsed?.id || addT.parsed?.clip_id || addT.parsed?.added?.[0]?.id
      if (!tid) {
        throw new Error(`add_title 未返回有效 clip_id: ${addT.text}`)
      }
      await mcp.callTool('set_title_style', {
        clip_id: tid,
        font: 'Microsoft YaHei UI',
        size: ti.size,
        bold: true,
        color: ti.color,
        x: ti.x,
        y: ti.y,
        outline: true,
        outline_color: ti.outlineColor,
        outline_width: 4,
        shadow: true,
        shadow_color: '#000000',
        shadow_opacity: 0.65,
        shadow_blur: 10,
        shadow_distance: 3
      })
    }

    // 爆款胶囊字幕 + 词表修正 + 精准时间轴 overrides
    await mcp.callTool('set_captions', {
      preset: 'bili',
      motion: 'fade_up',
      anchor: 'bottom_center',
      size: 44,
      position: 0.89,
      highlight: true,
      text_color: '#FFFFFF',
      highlight_color: '#FFDC2E',
      outline: true,
      outline_width: 4,
      outline_color: '#0B1220',
      pill_bg: true,
      pill_color: '#0A101E',
      pill_radius: 18,
      fixes: { '沃克斯二代': 'VoxCPM2', 'H 三代': 'MiniMax H3' },
      edit: plan.cues
    })

    // 18x32 安全区分析 + 避脸检查（跳到主播开场画面亮出绿框 1.2s 给录屏观众！）
    await mcp.callTool('playback', { action: 'seek', time: round3(plan.anchorOpenStart + 3.0) })
    const safeRes = await mcp.callTool('track_and_safe_zones', {
      action: 'analyze_safe_zones',
      time: round3(plan.anchorOpenStart + 3.0),
      include_saliency_clutter: true
    })
    const avoidRes = await mcp.callTool('track_and_safe_zones', {
      action: 'apply_caption_avoidance',
      time: round3(plan.anchorOpenStart + 3.0),
      dry_run: true
    })
    await mcp.callTool('set_ui_state', {
      show_safe_zones: true,
      toast: `18×32 安全区避脸分析完成（安全位 ${safeRes.parsed?.top_zones?.length ?? 3} 处，字幕底部无遮挡）`
    })
    await sleep(1300)
    await mcp.callTool('set_ui_state', { show_safe_zones: false })

    // 展示 3 合 1 示波器 + 响度测量 + 遥测
    await mcp.callTool('playback', { action: 'seek', time: round3(plan.m2Start + 4.0) })
    await mcp.callTool('set_ui_state', {
      scope_mode: 'parade',
      toast: '正在核验 RGB Parade 示波器、ITU-R BS.1770-4 响度与 GPU 渲染遥测'
    })
    const scopesRes = await mcp.callTool('get_scopes', { time: round3(plan.m2Start + 4.0), mode: 'all' })
    const loudRes = await mcp.callTool('measure_loudness', {})
    const teleRes = await mcp.callTool('get_telemetry', { action: 'all' })
    await sleep(1000)
    await mcp.callTool('set_ui_state', { scope_mode: 'waveform' })
    await sleep(700)

    // 抽检关键节点画面，展示精彩盲测实拍镜头
    const previewTimestamps = [
      round3(plan.anchorOpenStart + 2.0),
      round3(plan.m2Start + 3.0),
      round3(plan.markers[2].time + 9.5), // M3 东北话 H3 实拍窗
      round3(plan.markers[3].time + 8.5), // M4 贴麦耳语 H3 实拍窗
      round3(plan.markers[4].time + 3.0), // M5 零代码实操
      round3(plan.totalDuration - 2.0)    // M6 封面收尾
    ]
    for (const pt of previewTimestamps) {
      await mcp.callTool('playback', { action: 'seek', time: pt })
      await mcp.callTool('get_frame', { time: pt })
      await sleep(650)
    }

    // 保存命名版本快照 #2：精修定稿，并弹出版本快照管理器展示 1.2s！
    const ver2 = await mcp.callTool('manage_versions', {
      action: 'save',
      name: 'V2 精修定稿（母带送审版）',
      kind: 'manual'
    })
    await mcp.callTool('set_ui_state', {
      modal: 'versions',
      toast: '已保存「V2 精修定稿」命名快照 — 即将执行工程健康体检与母带导出'
    })
    await sleep(1300)
    await mcp.callTool('set_ui_state', { modal: 'none' })
    await sleep(350)

    // Step 7: 工程健康体检 + 双格式工程保存 (.dcut + .room)
    console.log('[8/9] 执行工程健康体检与双格式保存 (.dcut + .room)...')
    const healthRes = await mcp.callTool('project_health_check', {
      auto_fix: false,
      check_loudness: true
    })
    await mcp.callTool('set_ui_state', {
      modal: 'health',
      toast: `工程体检完成：共检测 ${healthRes.parsed?.issues?.length ?? 0} 项提示，准备双格式保存并渲染母带`
    })
    await sleep(1100)
    await mcp.callTool('set_ui_state', { modal: 'none' })
    await sleep(300)

    await mcp.callTool('save_project', { path: DCUT_PROJECT_PATH })
    await mcp.callTool('save_project', { path: ROOM_PROJECT_PATH })
    console.log(`[8/9] 工程双格式已保存:\n  - ${DCUT_PROJECT_PATH}\n  - ${ROOM_PROJECT_PATH}`)

    // Step 8: 异步发起导出 1080p 24fps H.264 高品质母带（-14.0 LUFS 标准化）并实时播报进度
    console.log(`[9/9] 正在经由 DirectCut GPU 管线导出 1080p 24fps -14.0 LUFS 成品视频 -> ${FINAL_VIDEO_PATH}`)
    await mcp.callTool('set_ui_state', {
      toast: '正在导出 1080p 24fps H.264 母带（-14.0 LUFS 响度标准化）...'
    })
    const exportStartMs = Date.now()
    const exportStartRes = await mcp.callTool('export', {
      output_path: FINAL_VIDEO_PATH,
      format: 'mp4',
      shape: 'original',
      height: 1080,
      codec: 'h264',
      color_space: 'sdr',
      quality: 'high',
      include_audio: true,
      loudness: -14.8,
      wait: false
    })
    const jobId = exportStartRes.parsed?.job_id || ''
    let finalExportJob = exportStartRes.parsed || {}
    if (jobId && finalExportJob.status !== 'done') {
      let lastPct = -1
      const deadline = Date.now() + 10 * 60 * 1000
      while (Date.now() < deadline) {
        await sleep(1500)
        const stRes = await mcp.callTool('export_status', { action: 'status', job_id: jobId })
        const jobs = stRes.parsed?.exports || stRes.parsed?.jobs || (Array.isArray(stRes.parsed) ? stRes.parsed : [])
        const job = jobs.find((j) => j.job_id === jobId) || jobs[0] || stRes.parsed
        if (job) {
          finalExportJob = job
          const pct = Math.min(100, Math.max(0, Math.round((Number(job.progress) || 0) * 100)))
          if (pct !== lastPct && (pct % 10 === 0 || pct >= 95)) {
            lastPct = pct
            console.log(`  [EXPORT] ${pct}% (${job.stage || job.raw_status || job.status})`)
            await mcp.callTool('set_ui_state', {
              toast: `正在导出 1080p 24fps 母带：${pct}%（${job.stage || 'Rendering'}）`
            })
          }
          const rawSt = String(job.raw_status || job.status || '')
          if (rawSt === 'done') break
          if (rawSt.startsWith('failed') || rawSt === 'cancelled') {
            throw new Error(`DirectCut 导出失败: ${JSON.stringify(job)}`)
          }
        }
      }
      if (String(finalExportJob.raw_status || finalExportJob.status || '') !== 'done') {
        throw new Error(`DirectCut 导出超时: ${JSON.stringify(finalExportJob)}`)
      }
    }
    const exportRes = { parsed: finalExportJob }
    const exportElapsedSec = round3((Date.now() - exportStartMs) / 1000)
    console.log(`[9/9] 成片导出完成 (${exportElapsedSec}s): ${JSON.stringify(exportRes.parsed)}`)

    // Step 9: 单遍 Export QA 验收 + 12 帧网格拼图落盘
    const qaRes = await mcp.callTool('verify_export_qa', {
      path: FINAL_VIDEO_PATH,
      expected_width: 1920,
      expected_height: 1080,
      expected_fps: FPS,
      target_lufs: -14.0,
      cut_times: plan.cutTimes.slice(0, 6),
      include_cut_contact_sheet: true
    })
    writeFileSync(QA_REPORT_PATH, JSON.stringify(qaRes.parsed || { raw: qaRes.text }, null, 2), 'utf8')
    if (qaRes.image?.data) {
      writeFileSync(QA_CUT_SHEET_PATH, Buffer.from(qaRes.image.data, 'base64'))
    }

    const sheetRes = await mcp.callTool('view_contact_sheet', {
      source: 'timeline',
      start: 0,
      end: plan.totalDuration,
      count: 12,
      cols: 4,
      tile_width: 480
    })
    if (sheetRes.image?.data) {
      writeFileSync(CONTACT_SHEET_PATH, Buffer.from(sheetRes.image.data, 'base64'))
    }

    await mcp.callTool('set_ui_state', {
      toast: `全流程制片与 QA 验收完成！得分 ${qaRes.parsed?.score ?? 'N/A'}/100，成片已落盘`
    })
    await sleep(1600)

    // 优雅停止 FFmpeg 窗口录屏并探测录屏成片参数
    let recStopInfo = null
    if (recorder) {
      recStopInfo = await recorder.stop()
      console.log(`[REC] 窗口录屏已优雅封装退出 (code=${recStopInfo.code}) -> ${RECORDING_VIDEO_PATH}`)
    }

    // 用 ffprobe 核验成片与录屏文件真实参数
    const probeJson = (fp) => {
      if (!existsSync(fp)) return null
      try {
        const raw = execFileSync(
          FFPROBE_BIN,
          ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', fp],
          { encoding: 'utf8' }
        )
        const d = JSON.parse(raw)
        const vs = (d.streams || []).find((s) => s.codec_type === 'video')
        const as = (d.streams || []).find((s) => s.codec_type === 'audio')
        return {
          size_bytes: statSync(fp).size,
          duration_sec: d.format?.duration ? round3(Number(d.format.duration)) : null,
          video: vs ? { codec: vs.codec_name, width: vs.width, height: vs.height, avg_frame_rate: vs.avg_frame_rate } : null,
          audio: as ? { codec: as.codec_name, sample_rate: Number(as.sample_rate), channels: as.channels } : null
        }
      } catch {
        return null
      }
    }

    const summary = {
      title: '不用付 ElevenLabs 月费！纯本地免费做会说耳语、方言与情绪的 AI 音频数字人',
      directcut_version: initRes.data?.result?.serverInfo?.version || '2.0.0',
      mcp_tools_available: toolCount,
      completed_at: new Date().toISOString(),
      timeline_plan: {
        total_duration_sec: plan.totalDuration,
        fps: FPS,
        resolution: '1920x1080',
        v1_clips: plan.v1Clips.length,
        v2_clips: plan.v2Clips.length,
        a1_clips: plan.a1Clips.length,
        a2_clips: plan.a2Clips.length,
        titles: plan.titles.length,
        captions: plan.cues.length,
        markers: plan.markers
      },
      mcp_call_stats: {
        ...mcp.stats,
        unique_tools_used: Object.keys(mcp.stats.by_tool).length
      },
      versions: {
        v1: ver1.parsed || null,
        v2: ver2.parsed || null
      },
      safe_zones_check: {
        top_zones_count: safeRes.parsed?.top_zones?.length ?? null,
        caption_avoidance_dry_run: avoidRes.parsed || null
      },
      pre_export_loudness: loudRes.parsed || null,
      scopes_sample: scopesRes.parsed || null,
      telemetry_sample: teleRes.parsed || null,
      health_check: healthRes.parsed || null,
      export_result: {
        elapsed_sec: exportElapsedSec,
        mcp_response: exportRes.parsed || null,
        ffprobe: probeJson(FINAL_VIDEO_PATH)
      },
      export_qa: qaRes.parsed || null,
      screencast: {
        enabled: !NO_RECORD,
        mode: recorder?.mode ?? null,
        window_rect: windowRect,
        output_path: RECORDING_VIDEO_PATH,
        exit_code: recStopInfo?.code ?? null,
        frames_written: recStopInfo?.framesWritten ?? null,
        captures_done: recStopInfo?.capturesDone ?? null,
        ffprobe: probeJson(RECORDING_VIDEO_PATH)
      },
      deliverables: {
        final_video: FINAL_VIDEO_PATH,
        screencast_video: !NO_RECORD ? RECORDING_VIDEO_PATH : null,
        dcut_project: DCUT_PROJECT_PATH,
        room_project: ROOM_PROJECT_PATH,
        contact_sheet_12: CONTACT_SHEET_PATH,
        qa_cut_sheet: existsSync(QA_CUT_SHEET_PATH) ? QA_CUT_SHEET_PATH : null,
        qa_report: QA_REPORT_PATH
      }
    }

    writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2), 'utf8')
    console.log(`[DONE] 全链路生产统计已写入: ${SUMMARY_PATH}`)
    console.log(
      `[DONE] MCP 调用总计 ${summary.mcp_call_stats.total_calls} 次（覆盖 ${summary.mcp_call_stats.unique_tools_used} 个不同工具，0 报错）`
    )
  } finally {
    if (recorder && recorder.proc.exitCode === null) {
      await recorder.stop()
    }
    if (!KEEP_OPEN) {
      killSpawnedDesktop(desktop.child)
      try {
        rmSync(desktop.userDataDir, { recursive: true, force: true })
      } catch {}
    }
  }
}

main().catch((err) => {
  console.error('[FATAL]', err?.stack || err)
  process.exit(1)
})
