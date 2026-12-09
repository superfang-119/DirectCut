#!/usr/bin/env node
/**
 * DirectCut v2.0.0 全链路 Streamable HTTP MCP 实机自动剪辑与高清窗口录屏脚本
 *
 * 制作成片：《不用付 ElevenLabs 月费！纯本地免费做会说耳语、方言与情绪的 AI 音频数字人》
 * 架构亮点：
 *   1. 隔离拉起可见居中大窗体（1600x900）DirectCut v2.0.0 Electron 桌面端，绝不干扰用户已有窗口；
 *   2. 直接激活 DirectCut 内置 30fps 原生 GPU 帧订阅录屏通道（h264_nvenc 硬件直出，锁定 1600x900 @ 30fps，0 外部屏幕泄露）；
 *   3. 100% 经由真实 Streamable HTTP JSON-RPC 2.0 MCP 接口 (/mcp) 编排 6 大幕 + 8 组方言/极端情绪原声盲测（16 段原声完整直出）；
 *   4. 全程通过三波 `draft_session(open -> looking/thinking 扫卡幽灵片段 -> commit)` 完整呈现原版 Editroom 满血动画大秀：
 *      14-64 只黄金角群飞光标 + 拖曳真实缩略图卡片 + 检查器 4 槽 GRADE 调色卡 + 16 款电影转场右键菜单 + 300ms 预览闪回 + 结尾丝滑 Fit 缩放！
 *   5. 完整展示 Wave 2 全栈能力：媒体库 5 文件夹、双音轨平衡、FlexCrop 圆角 PiP、Portra 400 Look、WGSL FX 栈、
 *      立方贝塞尔关键帧、爆款胶囊字幕、18x32 安全区避脸、可视化画廊、示波器、命名版本快照、体检、双格式工程保存、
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
const GEN_ASSETS_DIR = join(OUTPUT_DIR, 'assets_gen')

const ARGV = process.argv.slice(2)
const DRY_CHECK = ARGV.includes('--dry-check')
const NO_RECORD = ARGV.includes('--no-record')
const KEEP_OPEN = ARGV.includes('--keep-open')

const BUNDLED_FFMPEG = join(REPO_ROOT, 'third_party', 'ffmpeg', 'bin', 'ffmpeg.exe')
const FFMPEG_BIN = existsSync(BUNDLED_FFMPEG)
  ? BUNDLED_FFMPEG
  : existsSync('C:/WINDOWS/system32/ffmpeg.exe')
    ? 'C:/WINDOWS/system32/ffmpeg.exe'
    : 'ffmpeg'
const FFPROBE_BIN = existsSync('C:/WINDOWS/system32/ffprobe.exe')
  ? 'C:/WINDOWS/system32/ffprobe.exe'
  : 'ffprobe'

const FPS = 24
const EP_DIR = 'E:/codexproject/数字人/episodes/ep_tech05_audio_avatar_yt10m'
const BENCH_NAKA = 'E:/codexproject/数字人/episodes/bench_nakazakifam_h3_verify'
const BENCH_STRESS = 'E:/codexproject/数字人/episodes/bench_h3_dialect_emotion_stress'
const ROUNDS_PLAN_PATH = `${EP_DIR}/clips/visuals/rounds_timing_plan.json`
const TTS_MANIFEST_PATH = `${EP_DIR}/audio/tts_manifest.json`
const SCRIPT_JSON_PATH = `${EP_DIR}/script_ep05_yt10m.json`

const FINAL_VIDEO_PATH = join(REPO_ROOT, 'outputs', 'ep_tech05_ffmpeg_master_1080p.mp4')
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
const uiPause = (ms) => (NO_RECORD ? Promise.resolve() : sleep(ms))

// =============================================================================
// 1. 全部真实素材定义 + 动态生成透明红印 / Step Badge PNG / 双色 Chime WAV
// =============================================================================
const MEDIA_FOLDERS = [
  '01_主播实拍',
  '02_方言与情绪原声实拍',
  '03_动态可视化大屏',
  '04_盲测与旁白音轨',
  '05_封面与定格资产'
]

const BASE_ASSET_DEFS = [
  // 01_主播实拍
  { key: 'anchor_s02_open', folder: '01_主播实拍', path: `${EP_DIR}/clips/anchor/shot_02_m1_anchor_open_optics.mp4` },
  { key: 'anchor_s03_pip', folder: '01_主播实拍', path: `${EP_DIR}/clips/anchor/shot_03_m2_arch_pip_optics.mp4` },
  { key: 'anchor_s16_outro', folder: '01_主播实拍', path: `${EP_DIR}/clips/anchor/shot_16_m6_anchor_outro_fx.mp4` },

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

  // 04_盲测与旁白音轨 — 主播全量解说与 8 组点评
  { key: 'wav_s01a_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_01a_m1_hook_lead.wav`, voiceFx: true },
  { key: 'wav_s01b_punch', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_01b_m1_hook_punch.wav`, voiceFx: true },
  { key: 'wav_s02_open', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_02_m1_anchor_open.wav`, voiceFx: true },
  { key: 'wav_s03_pip', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_03_m2_arch_pip.wav`, voiceFx: true },
  { key: 'wav_s03b_deep', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_03b_m2_arch_deep.wav`, voiceFx: true },
  { key: 'wav_s04_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_04_lead.wav` },
  { key: 'wav_s04_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_04_review.wav` },
  { key: 'wav_s05_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_05_lead.wav` },
  { key: 'wav_s05_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_05_review.wav` },
  { key: 'wav_s06_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_06_lead.wav` },
  { key: 'wav_s06_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_06_review.wav` },
  { key: 'wav_s07_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_07_lead.wav` },
  { key: 'wav_s07_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_07_review.wav` },
  { key: 'wav_s08_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_08_lead.wav` },
  { key: 'wav_s08_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_08_review.wav` },
  { key: 'wav_s09_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_09_lead.wav` },
  { key: 'wav_s09_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_09_review.wav` },
  { key: 'wav_s10_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_10_lead.wav` },
  { key: 'wav_s10_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_10_review.wav` },
  { key: 'wav_s11_lead', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_11_lead.wav` },
  { key: 'wav_s11_review', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_11_review.wav` },
  { key: 'wav_s12_step1', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_12_m5_step1_native.wav`, voiceFx: true },
  { key: 'wav_s13_step2', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_13_m5_step2_voice_and_drive.wav`, voiceFx: true },
  { key: 'wav_s14_matrix', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_14_m5_matrix.wav`, voiceFx: true },
  { key: 'wav_s15_pitfalls', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_15_m6_4pitfalls.wav`, voiceFx: true },
  { key: 'wav_s16_outro', folder: '04_盲测与旁白音轨', path: `${EP_DIR}/audio/shot_16_m6_anchor_outro.wav`, voiceFx: true },

  // 05_封面与定格资产
  { key: 'cover_1080p', folder: '05_封面与定格资产', path: `${EP_DIR}/output/ep_tech05_audio_avatar_cover_1080p.png` }
]

const ASSET_DEFS = [...BASE_ASSET_DEFS]

const BADGE_OVERLAY_SPECS = [
  { key: 'ovr_seal', kind: 'seal' },
  { key: 'ovr_corner_s01a', kind: 'corner', text: '纯本地免费开源 · 即将播放 4 段零剪辑原声实拍' },
  { key: 'ovr_corner_hk1', kind: 'corner', text: '本地 MiniMax H3 原生音画 · 贴麦气声耳语（纯原声）' },
  { key: 'ovr_corner_hk2', kind: 'corner', text: '本地 MiniMax H3 原生音画 · 东北方言（纯原声）' },
  { key: 'ovr_corner_hk3', kind: 'corner', text: '本地 MiniMax H3 原生音画 · 暴怒质问（纯原声）' },
  { key: 'ovr_corner_hk4', kind: 'corner', text: '本地 MiniMax H3 原生音画 · 双人抢话闭口锁（纯原声）' },
  { key: 'ovr_corner_s01b1', kind: 'corner', text: '纯本地免费开源 · 含泪哽咽与广东粤语全实测' },
  { key: 'ovr_corner_s01b2', kind: 'corner', text: '不租云端显卡 · 不敲代码 10 分钟完整复现' },
  { key: 'ovr_badge_s03', kind: 'badge', shotId: 'shot_03_m2_arch_pip' },
  { key: 'ovr_badge_r1', kind: 'badge', shotId: 'shot_04_lead' },
  { key: 'ovr_badge_r2', kind: 'badge', shotId: 'shot_05_lead' },
  { key: 'ovr_badge_r3', kind: 'badge', shotId: 'shot_06_lead' },
  { key: 'ovr_badge_r4', kind: 'badge', shotId: 'shot_07_lead' },
  { key: 'ovr_badge_r5', kind: 'badge', shotId: 'shot_08_lead' },
  { key: 'ovr_badge_r6', kind: 'badge', shotId: 'shot_09_lead' },
  { key: 'ovr_badge_r7', kind: 'badge', shotId: 'shot_10_lead' },
  { key: 'ovr_badge_r8', kind: 'badge', shotId: 'shot_11_lead' },
  { key: 'ovr_badge_s12', kind: 'badge', shotId: 'shot_12_m5_step1_native' },
  { key: 'ovr_badge_s13', kind: 'badge', shotId: 'shot_13_m5_step2_voice_and_drive' },
  { key: 'ovr_badge_s14', kind: 'badge', shotId: 'shot_14_m5_matrix' },
  { key: 'ovr_badge_s15', kind: 'badge', shotId: 'shot_15_m6_4pitfalls' }
]

const CHIME_DEFS = [
  { key: 'chime_amber', freq: 587.33, dur: 0.28 },
  { key: 'chime_cyan', freq: 739.99, dur: 0.28 }
]

function prepareGeneratedAssetsAndProbeDurations() {
  mkdirSync(GEN_ASSETS_DIR, { recursive: true })
  const scriptJson = JSON.parse(readFileSync(SCRIPT_JSON_PATH, 'utf8'))
  const shotsMap = {}
  for (const s of scriptJson.shots || []) shotsMap[s.id] = s

  const specsWithText = BADGE_OVERLAY_SPECS.map((sp) => ({
    ...sp,
    outPath: join(GEN_ASSETS_DIR, `${sp.key}.png`).replace(/\\/g, '/'),
    badgeText: sp.kind === 'badge' ? (shotsMap[sp.shotId]?.step_badge || '') : sp.text || ''
  }))

  const chimeSpecs = CHIME_DEFS.map((c) => ({
    ...c,
    outPath: join(GEN_ASSETS_DIR, `${c.key}.wav`).replace(/\\/g, '/')
  }))

  const pyHelper = join(GEN_ASSETS_DIR, 'gen_overlays_and_probe.py')
  const manifestInput = {
    overlays: specsWithText,
    chimes: chimeSpecs,
    videos: BASE_ASSET_DEFS.filter((a) => a.path.endsWith('.mp4')).map((a) => ({ key: a.key, path: a.path })),
    ffmpeg: FFMPEG_BIN
  }
  const manifestPath = join(GEN_ASSETS_DIR, 'gen_manifest.json')
  writeFileSync(manifestPath, JSON.stringify(manifestInput, null, 2), 'utf8')

  writeFileSync(
    pyHelper,
    `import json, math, re, subprocess, wave
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFont

m = json.loads(Path(r'''${manifestPath}''').read_text(encoding='utf-8'))
font_bold = ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc', 22)
font_corner = ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc', 22)
font_seal = ImageFont.truetype('C:/Windows/Fonts/msyhbd.ttc', 30)
acc = (88, 214, 248)

for ov in m['overlays']:
    im = Image.new('RGBA', (1920, 1080), (0, 0, 0, 0))
    draw = ImageDraw.Draw(im, 'RGBA')
    kind = ov['kind']
    if kind == 'seal':
        chars = list('极客前沿')
        sx1, sy1, sx2, sy2 = 1806, 958, 1892, 1044
        seal_red = (212, 32, 32, 224)
        draw.rounded_rectangle((sx1, sy1, sx2, sy2), radius=8, fill=(255, 255, 255, 34), outline=seal_red, width=3)
        draw.rounded_rectangle((sx1 + 5, sy1 + 5, sx2 - 5, sy2 - 5), radius=5, fill=None, outline=(212, 32, 32, 165), width=1)
        cells = [
            (sx1 + 6, sy1 + 6, sx1 + 43, sy1 + 43, chars[0]),
            (sx1 + 43, sy1 + 6, sx2 - 6, sy1 + 43, chars[1]),
            (sx1 + 6, sy1 + 43, sx1 + 43, sy2 - 6, chars[2]),
            (sx1 + 43, sy1 + 43, sx2 - 6, sy2 - 6, chars[3]),
        ]
        for cx1, cy1, cx2, cy2, ch in cells:
            bb = draw.textbbox((0, 0), ch, font=font_seal)
            cw, chh = bb[2] - bb[0], bb[3] - bb[1]
            gx = cx1 + ((cx2 - cx1) - cw) // 2 - bb[0]
            gy = cy1 + ((cy2 - cy1) - chh) // 2 - bb[1]
            draw.text((gx, gy), ch, fill=seal_red, font=font_seal)
    elif kind == 'badge' and ov['badgeText']:
        txt = ov['badgeText']
        bb = draw.textbbox((0, 0), txt, font=font_bold)
        sbw, sbh = bb[2] - bb[0], bb[3] - bb[1]
        px1, py1 = 36, 28
        px2, py2 = px1 + sbw + 46, py1 + 44
        draw.rounded_rectangle((px1, py1, px2, py2), radius=10, fill=(14, 18, 28, 212), outline=(*acc, 195), width=2)
        draw.rectangle((px1 + 12, py1 + 12, px1 + 18, py2 - 12), fill=(*acc, 255))
        draw.text((px1 + 28, py1 + (44 - sbh) // 2 - 2), txt, fill=(248, 250, 255, 255), font=font_bold)
    elif kind == 'corner' and ov['badgeText']:
        txt = ov['badgeText']
        bb = draw.textbbox((0, 0), txt, font=font_corner)
        sbw, sbh = bb[2] - bb[0], bb[3] - bb[1]
        px1, py1 = 36, 28
        px2, py2 = px1 + sbw + 42, py1 + 44
        draw.rounded_rectangle((px1, py1, px2, py2), radius=10, fill=(12, 16, 26, 216), outline=(255, 207, 92, 200), width=2)
        draw.rectangle((px1 + 12, py1 + 12, px1 + 17, py2 - 12), fill=(255, 207, 92, 255))
        draw.text((px1 + 26, py1 + (44 - sbh) // 2 - 2), txt, fill=(255, 248, 232, 255), font=font_corner)
    im.save(ov['outPath'])

sr = 48000
for ch in m['chimes']:
    n = int(round(ch['dur'] * sr))
    t = np.arange(n, dtype=np.float32) / sr
    env = np.exp(-t * 11.0) * np.minimum(1.0, t / 0.008)
    s = (0.55 * np.sin(2 * math.pi * ch['freq'] * t) + 0.25 * np.sin(2 * math.pi * ch['freq'] * 2.0 * t)) * env * 0.14
    st = np.clip(np.stack([s, s], axis=1), -0.98, 0.98)
    pcm = (st * 32767.0).astype(np.int16)
    with wave.open(ch['outPath'], 'wb') as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())

durs = {}
for v in m['videos']:
    res = subprocess.run([m['ffmpeg'], '-i', v['path']], capture_output=True, text=True, encoding='utf-8', errors='replace')
    mt = re.search(r'Duration:\\s*(\\d+):(\\d+):(\\d+\\.\\d+)', res.stderr)
    if mt:
        durs[v['key']] = int(mt.group(1))*3600 + int(mt.group(2))*60 + float(mt.group(3))
Path(r'''${join(GEN_ASSETS_DIR, 'video_durations.json').replace(/\\/g, '/')}''').write_text(json.dumps(durs, indent=2), encoding='utf-8')
`,
    'utf8'
  )

  execFileSync('python', [pyHelper], { stdio: 'inherit' })
  ASSET_DEFS.length = 0
  ASSET_DEFS.push(...BASE_ASSET_DEFS)
  for (const sp of specsWithText) {
    ASSET_DEFS.push({ key: sp.key, folder: '05_封面与定格资产', path: sp.outPath })
  }
  for (const ch of chimeSpecs) {
    ASSET_DEFS.push({ key: ch.key, folder: '04_盲测与旁白音轨', path: ch.outPath })
  }
  return JSON.parse(readFileSync(join(GEN_ASSETS_DIR, 'video_durations.json'), 'utf8'))
}

// 精准电平平衡表（-18.5/-18.0 RMS 对齐 + broadcast_voice 压缩 + -14.0 LUFS / alimiter=0.82 硬门禁）
const AUDIO_GAIN_DB = {
  wav_s01a_lead: -1.5,
  wav_s01b_punch: -1.5,
  wav_s02_open: -1.5,
  wav_s03_pip: -1.5,
  wav_s03b_deep: -1.5,
  wav_s04_lead: -1.5,
  wav_s04_review: -1.5,
  wav_s05_lead: -1.5,
  wav_s05_review: -1.5,
  wav_s06_lead: -1.5,
  wav_s06_review: -1.5,
  wav_s07_lead: -1.5,
  wav_s07_review: -1.5,
  wav_s08_lead: -1.5,
  wav_s08_review: -1.5,
  wav_s09_lead: -1.5,
  wav_s09_review: -1.5,
  wav_s10_lead: -1.5,
  wav_s10_review: -1.5,
  wav_s11_lead: -1.5,
  wav_s11_review: -1.5,
  wav_s12_step1: -1.5,
  wav_s13_step2: -1.5,
  wav_s14_matrix: -1.5,
  wav_s15_pitfalls: -1.5,
  wav_s16_outro: -1.5,

  h3wav_r1_dongbei: -5.0,
  h3wav_r2_sichuan: -3.2,
  h3wav_r3_cantonese: -2.0,
  h3wav_r4_henan: -5.0,
  h3wav_r5_whisper: -1.5,
  h3wav_r6_furious: -5.0,
  h3wav_r7_choked: -3.5,
  h3wav_r8_duet: -5.0,

  vox_r1_dongbei: -1.0,
  vox_r2_sichuan: -0.5,
  vox_r3_cantonese: -0.5,
  vox_r4_henan: -1.5,
  vox_r5_whisper: -0.5,
  vox_r6_furious: -1.8,
  vox_r7_choked: -1.6,
  vox_r8_duet: -1.8,

  chime_amber: -1.0,
  chime_cyan: -1.0
}

// =============================================================================
// 2. 1:1 复刻 EP-Tech05 全量 12m27s (~747.5s) 6 幕旗舰时间轴编排蓝图
// =============================================================================
function splitSubLinesOriginal(text, maxChars = 16) {
  const tokens = String(text || '').match(/[^，。；、：！？\n]+[！？]?/g) || []
  const lines = []
  for (let tk of tokens) {
    tk = tk.replace(/[「」“”]/g, '').trim()
    if (!tk) continue
    while (tk.length > maxChars + 2) {
      lines.push(tk.slice(0, maxChars).trim())
      tk = tk.slice(maxChars).trim()
    }
    if (tk) {
      if (lines.length > 0 && lines[lines.length - 1].length <= 5 && lines[lines.length - 1].length + tk.length <= maxChars + 1) {
        lines[lines.length - 1] = `${lines[lines.length - 1]} ${tk}`
      } else {
        lines.push(tk)
      }
    }
  }
  return lines.filter((l) => l.trim().length > 0)
}

function probeWavDurationSec(filePath) {
  const buf = readFileSync(filePath)
  if (buf.length < 44) return 0
  let offset = 12
  let sampleRate = 48000
  let byteRate = 192000
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    if (id === 'fmt ') {
      sampleRate = buf.readUInt32LE(offset + 12)
      byteRate = buf.readUInt32LE(offset + 16)
    } else if (id === 'data') {
      return byteRate > 0 ? size / byteRate : 0
    }
    offset += 8 + size + (size % 2)
  }
  return (buf.length - 44) / (sampleRate * 4)
}

function buildTimelineBlueprint(videoDurs = {}) {
  const ttsManifest = JSON.parse(readFileSync(TTS_MANIFEST_PATH, 'utf8')).shots
  const scriptShots = {}
  for (const s of JSON.parse(readFileSync(SCRIPT_JSON_PATH, 'utf8')).shots || []) {
    scriptShots[s.id] = s
  }
  const roundsPlan = JSON.parse(readFileSync(ROUNDS_PLAN_PATH, 'utf8'))

  const cues = [] // { at, text }
  const markers = [] // { time, name, color, wave }
  const v1Clips = [] // 主画 V1
  const v2Clips = [] // 像素槽画中画 V2 (set_pixel_slot + 可选 freeze_frame 定格)
  const v3Clips = [] // 透明 PNG 步骤徽章 & 钩子角标 V3
  const v4Clips = [] // 常驻右下朱文红印章 V4
  const a1Clips = [] // 主播解说 & H3 原声 A1
  const a2Clips = [] // Chime 提示音 & VoxCPM2 48kHz 原声 A2
  const cutTimes = []

  let t = 0.0
  const framesToSec = (nf) => Math.round(nf) / FPS
  const assetSrcDur = (key, fallbackSec) => {
    const d = Number(videoDurs[key])
    return Number.isFinite(d) && d > 0.2 ? d : fallbackSec
  }

  // 与原版 compose_yt10m_full.compute_subtitle_timings 按字数占比分布时间区间，并在段落结尾放 ' ' 清除前句残留
  function pushCaptionWindow(winStart, winDur, text, addClearSentinel = true) {
    const lines = splitSubLinesOriginal(text, 16)
    if (lines.length === 0) return
    const weights = lines.map((ln) => Math.max(1, ln.replace(/\s+/g, '').length))
    const totalW = weights.reduce((a, b) => a + b, 0)
    let cur = winStart
    for (let i = 0; i < lines.length; i++) {
      const segDur = (winDur * weights[i]) / totalW
      cues.push({ at: round3(cur), text: lines[i] })
      cur += segDur
    }
    if (addClearSentinel) {
      cues.push({ at: round3(winStart + winDur + 0.04), text: ' ' })
    }
  }

  function pushLoopedV2Clip(tagPrefix, assetKey, startSec, totalDurSec, pixelSlot, wave) {
    const srcDur = assetSrcDur(assetKey, 12.0)
    const maxChunk = snapFrame(Math.max(1.0, srcDur - 2 / FPS))
    let cur = startSec
    let rem = totalDurSec
    let idx = 0
    while (rem > 1 / FPS - 1e-4) {
      const chunkDur = snapFrame(Math.min(maxChunk, rem))
      if (chunkDur <= 0) break
      v2Clips.push({
        tag: `${tagPrefix}_${idx++}`,
        assetKey,
        start: round3(cur),
        duration: chunkDur,
        source_start: 0,
        pixelSlot,
        wave
      })
      cur = snapFrame(cur + chunkDur)
      rem = snapFrame(startSec + totalDurSec - cur)
    }
  }

  // ---------------------------------------------------------------------------
  // M1: shot_01 高能原声钩子（引子 + 4 连 H3 原生原声纯播 + 点题 + 主播开场）
  // ---------------------------------------------------------------------------
  markers.push({ time: round3(t), name: '00:00 高能原声钩子 · 4 连纯本地原声实拍', color: 'red', wave: 1 })

  // 1a 引子
  const d1aTts = Number(ttsManifest.shot_01a_m1_hook_lead.duration_sec)
  const nf1a = Math.ceil((d1aTts + 0.25) * FPS)
  const dur1a = framesToSec(nf1a)
  v1Clips.push({ tag: 's01a', assetKey: 'h3_r2_sichuan', start: t, duration: dur1a, source_start: 0, wave: 1 })
  v3Clips.push({ tag: 's01a_corner', assetKey: 'ovr_corner_s01a', start: t, duration: dur1a, wave: 1 })
  a1Clips.push({ assetKey: 'wav_s01a_lead', start: t, duration: snapFrame(d1aTts), voiceFx: true, wave: 1 })
  pushCaptionWindow(t, d1aTts, scriptShots.shot_01a_m1_hook_lead.text, true)
  t = snapFrame(t + dur1a)

  // 4 连满屏 H3 原生原声纯播（贴麦耳语 + 东北方言 + 暴怒 + 双人互怼）
  const hookList = [
    { id: 'hk1', vKey: 'h3_r5_whisper', aKey: 'h3wav_r5_whisper', wavPath: `${BENCH_NAKA}/audio/cmp_r1_whisper_h3.wav`, badgeKey: 'ovr_corner_hk1', tr: { kind: 'flashWhite', duration: 0.18 } },
    { id: 'hk2', vKey: 'h3_r1_dongbei', aKey: 'h3wav_r1_dongbei', wavPath: `${BENCH_NAKA}/audio/cmp_r2_northeast_h3.wav`, badgeKey: 'ovr_corner_hk2', tr: { kind: 'whipPanLeft', duration: 0.22 } },
    { id: 'hk3', vKey: 'h3_r6_furious', aKey: 'h3wav_r6_furious', wavPath: `${EP_DIR}/audio/stress/e1_furious_h3.wav`, badgeKey: 'ovr_corner_hk3', tr: { kind: 'impactShake', duration: 0.22 } },
    { id: 'hk4', vKey: 'h3_r8_duet', aKey: 'h3wav_r8_duet', wavPath: `${EP_DIR}/audio/stress/e3_duet_h3.wav`, badgeKey: 'ovr_corner_hk4', tr: { kind: 'slideLeft', duration: 0.22 } }
  ]
  for (const hk of hookList) {
    cutTimes.push(round3(t))
    const hd = probeWavDurationSec(hk.wavPath)
    const hnf = Math.ceil(hd * FPS)
    const hDur = framesToSec(hnf)
    v1Clips.push({ tag: hk.id, assetKey: hk.vKey, start: t, duration: hDur, source_start: 0, transition: hk.tr, wave: 1 })
    v3Clips.push({ tag: `${hk.id}_badge`, assetKey: hk.badgeKey, start: t, duration: hDur, wave: 1 })
    a1Clips.push({ assetKey: hk.aKey, start: t, duration: hDur, wave: 1 })
    t = snapFrame(t + hDur)
  }

  // 1b 点题
  const d1bTts = Number(ttsManifest.shot_01b_m1_hook_punch.duration_sec)
  const nf1b = Math.ceil((d1bTts + 0.30) * FPS)
  const fA = Math.floor(nf1b / 2)
  const fB = nf1b - fA
  const dur1bA = framesToSec(fA)
  const dur1bB = framesToSec(fB)
  const dur1b = framesToSec(nf1b)
  v1Clips.push({ tag: 's01b_1', assetKey: 'h3_r7_choked', start: t, duration: dur1bA, source_start: 0, transition: { kind: 'dissolve', duration: 0.20 }, wave: 1 })
  v1Clips.push({ tag: 's01b_2', assetKey: 'h3_r3_cantonese', start: snapFrame(t + dur1bA), duration: dur1bB, source_start: 0, transition: { kind: 'whipPanRight', duration: 0.20 }, wave: 1 })
  v3Clips.push({ tag: 's01b_c1', assetKey: 'ovr_corner_s01b1', start: t, duration: dur1bA, wave: 1 })
  v3Clips.push({ tag: 's01b_c2', assetKey: 'ovr_corner_s01b2', start: snapFrame(t + dur1bA), duration: dur1bB, wave: 1 })
  a1Clips.push({ assetKey: 'wav_s01b_punch', start: t, duration: snapFrame(d1bTts), voiceFx: true, wave: 1 })
  pushCaptionWindow(t, d1bTts, scriptShots.shot_01b_m1_hook_punch.text, true)
  t = snapFrame(t + dur1b)

  // shot_02 林知夏 V2 纯净棚拍开场（10.96s / 11.54s 源片）
  const anchorOpenStart = t
  markers.push({ time: round3(t), name: '频道开场 · 零月费本地音频数字人承诺', color: 'white', wave: 1 })
  cutTimes.push(round3(t))
  const d02Tts = Number(ttsManifest.shot_02_m1_anchor_open.duration_sec)
  const nf02 = Math.ceil((d02Tts + 0.35) * FPS)
  const dur02 = framesToSec(nf02)
  v1Clips.push({ tag: 's02', assetKey: 'anchor_s02_open', start: t, duration: dur02, source_start: 0, transition: { kind: 'dissolve', duration: 0.35 }, wave: 1 })
  a1Clips.push({ assetKey: 'wav_s02_open', start: t, duration: snapFrame(d02Tts), voiceFx: true, wave: 1 })
  pushCaptionWindow(t, d02Tts, scriptShots.shot_02_m1_anchor_open.text, true)
  t = snapFrame(t + dur02)

  // ---------------------------------------------------------------------------
  // M2: shot_03 + shot_03b 双引擎架构大屏 (67.96s) + 右下精准像素圆窗 (1520,608,320x320)
  // ---------------------------------------------------------------------------
  const m2Start = t
  markers.push({ time: round3(t), name: 'M2 痛点拆解 · 云端租卡 vs 本地双引擎架构', color: 'blue', wave: 1 })
  cutTimes.push(round3(t))
  const d03aTts = Number(ttsManifest.shot_03_m2_arch_pip.duration_sec)
  const d03bTts = Number(ttsManifest.shot_03b_m2_arch_deep.duration_sec)
  const nf03a = Math.ceil((d03aTts + 0.35) * FPS)
  const nf03b = Math.ceil((d03bTts + 0.40) * FPS)
  const dur03a = framesToSec(nf03a)
  const dur03 = framesToSec(nf03a + nf03b)
  v1Clips.push({ tag: 's03', assetKey: 'vis_m2_arch', start: t, duration: dur03, source_start: 0, transition: { kind: 'zoomBlur', duration: 0.35 }, wave: 1 })
  pushLoopedV2Clip('s03_pip', 'anchor_s03_pip', t, dur03, { shape: 'circle', x: 1520, y: 608, width: 320, height: 320, focus_y: 0.18 }, 1)
  v3Clips.push({ tag: 's03_badge', assetKey: 'ovr_badge_s03', start: t, duration: dur03, wave: 1 })
  a1Clips.push({ assetKey: 'wav_s03_pip', start: t, duration: snapFrame(d03aTts), voiceFx: true, wave: 1 })
  a1Clips.push({ assetKey: 'wav_s03b_deep', start: snapFrame(t + dur03a), duration: snapFrame(d03bTts), voiceFx: true, wave: 1 })
  pushCaptionWindow(t, d03aTts, scriptShots.shot_03_m2_arch_pip.text, true)
  pushCaptionWindow(snapFrame(t + dur03a), d03bTts, scriptShots.shot_03b_m2_arch_deep.text, true)
  t = snapFrame(t + dur03)

  // ---------------------------------------------------------------------------
  // M3 & M4: 8 大方言与极端情绪完整盲测 (每轮: lead + chime_amber + H3 + chime_cyan + Vox + review)
  // ---------------------------------------------------------------------------
  const roundConfigs = [
    { key: 'r1_dongbei', kind: 'dialect', act: 'M3', marker: '四大方言同台盲测：东北 / 四川 / 粤语 / 河南', markerColor: 'green', leadId: 'shot_04_lead', revId: 'shot_04_review', leadKey: 'wav_s04_lead', revKey: 'wav_s04_review', visKey: 'vis_r1_dongbei', h3vKey: 'h3_r1_dongbei', h3aKey: 'h3wav_r1_dongbei', voxKey: 'vox_r1_dongbei', badgeKey: 'ovr_badge_r1', tr: { kind: 'slideLeft', duration: 0.30 } },
    { key: 'r2_sichuan', kind: 'dialect', act: 'M3', leadId: 'shot_05_lead', revId: 'shot_05_review', leadKey: 'wav_s05_lead', revKey: 'wav_s05_review', visKey: 'vis_r2_sichuan', h3vKey: 'h3_r2_sichuan', h3aKey: 'h3wav_r2_sichuan', voxKey: 'vox_r2_sichuan', badgeKey: 'ovr_badge_r2', tr: { kind: 'whipPanLeft', duration: 0.25 } },
    { key: 'r3_cantonese', kind: 'dialect', act: 'M3', leadId: 'shot_06_lead', revId: 'shot_06_review', leadKey: 'wav_s06_lead', revKey: 'wav_s06_review', visKey: 'vis_r3_cantonese', h3vKey: 'h3_r3_cantonese', h3aKey: 'h3wav_r3_cantonese', voxKey: 'vox_r3_cantonese', badgeKey: 'ovr_badge_r3', tr: { kind: 'whipPanRight', duration: 0.25 } },
    { key: 'r4_henan', kind: 'dialect', act: 'M3', leadId: 'shot_07_lead', revId: 'shot_07_review', leadKey: 'wav_s07_lead', revKey: 'wav_s07_review', visKey: 'vis_r4_henan', h3vKey: 'h3_r4_henan', h3aKey: 'h3wav_r4_henan', voxKey: 'vox_r4_henan', badgeKey: 'ovr_badge_r4', tr: { kind: 'dissolve', duration: 0.25 } },
    { key: 'r5_whisper', kind: 'emotion', act: 'M4', marker: '四大极端情绪与双人互怼盲测：耳语 / 暴怒 / 哽咽 / 闭口锁', markerColor: 'purple', leadId: 'shot_08_lead', revId: 'shot_08_review', leadKey: 'wav_s08_lead', revKey: 'wav_s08_review', visKey: 'vis_r5_whisper', h3vKey: 'h3_r5_whisper', h3aKey: 'h3wav_r5_whisper', voxKey: 'vox_r5_whisper', badgeKey: 'ovr_badge_r5', tr: { kind: 'rackFocus', duration: 0.30 } },
    { key: 'r6_furious', kind: 'emotion', act: 'M4', leadId: 'shot_09_lead', revId: 'shot_09_review', leadKey: 'wav_s09_lead', revKey: 'wav_s09_review', visKey: 'vis_r6_furious', h3vKey: 'h3_r6_furious', h3aKey: 'h3wav_r6_furious', voxKey: 'vox_r6_furious', badgeKey: 'ovr_badge_r6', tr: { kind: 'impactShake', duration: 0.25 } },
    { key: 'r7_choked', kind: 'emotion', act: 'M4', leadId: 'shot_10_lead', revId: 'shot_10_review', leadKey: 'wav_s10_lead', revKey: 'wav_s10_review', visKey: 'vis_r7_choked', h3vKey: 'h3_r7_choked', h3aKey: 'h3wav_r7_choked', voxKey: 'vox_r7_choked', badgeKey: 'ovr_badge_r7', tr: { kind: 'dissolve', duration: 0.25 } },
    { key: 'r8_duet', kind: 'duet', act: 'M4', leadId: 'shot_11_lead', revId: 'shot_11_review', leadKey: 'wav_s11_lead', revKey: 'wav_s11_review', visKey: 'vis_r8_duet', h3vKey: 'h3_r8_duet', h3aKey: 'h3wav_r8_duet', voxKey: 'vox_r8_duet', badgeKey: 'ovr_badge_r8', tr: { kind: 'zoomBlur', duration: 0.30 } }
  ]

  for (const rc of roundConfigs) {
    const tm = roundsPlan[rc.key]
    if (!tm) throw new Error(`rounds_timing_plan.json 缺少轮次 ${rc.key}`)
    if (rc.marker) {
      markers.push({ time: round3(t), name: rc.marker, color: rc.markerColor, wave: 2 })
      cutTimes.push(round3(t))
    }
    const rStart = t
    const rDur = framesToSec(tm.total_f)
    const rEnd = snapFrame(rStart + rDur)
    const leadDur = Number(ttsManifest[rc.leadId].duration_sec)
    const revDur = Number(ttsManifest[rc.revId].duration_sec)
    const h3Start = snapFrame(rStart + framesToSec(tm.h3_start_f))
    const h3Dur = framesToSec(tm.h3_f)
    const voxStart = snapFrame(rStart + framesToSec(tm.vox_start_f))
    const voxDur = framesToSec(tm.vox_f)
    const revStart = snapFrame(rStart + framesToSec(tm.rev_start_f))

    // V1: 24fps 动态地图/波形可视化底屏完整铺满
    v1Clips.push({ tag: `vis_${rc.key}`, assetKey: rc.visKey, start: rStart, duration: rDur, source_start: 0, transition: rc.tr, wave: 2 })

    // V2: H3 原生实拍精准像素槽位 + freeze_frame 定格接续至轮末
    const h3SrcDur = assetSrcDur(rc.h3vKey, h3Dur)
    const h3PlayDur = snapFrame(Math.min(h3Dur, Math.max(0.5, h3SrcDur - 1 / FPS)))
    const pixelSlot =
      rc.kind === 'dialect'
        ? { shape: 'circle', x: 1529, y: 239, width: 312, height: 312, focus_y: 0.18 }
        : rc.kind === 'duet'
          ? { shape: 'rect', x: 1080, y: 176, width: 756, height: 425, focus_y: 0.35 }
          : { shape: 'rect', x: 1190, y: 214, width: 640, height: 360, focus_y: 0.35 }

    v2Clips.push({
      tag: `pip_${rc.key}`,
      assetKey: rc.h3vKey,
      start: h3Start,
      duration: h3PlayDur,
      source_start: 0,
      pixelSlot,
      holdUntil: rEnd,
      wave: 2
    })

    // V3: 左上轻胶囊 step_badge
    v3Clips.push({ tag: `badge_${rc.key}`, assetKey: rc.badgeKey, start: rStart, duration: rDur, wave: 2 })

    // A1 / A2: A1 放 lead -> h3 原声 -> vox 48kHz 原声 -> 完整 review 点评；A2 放过渡提示音 chime（盲测段零压缩直出）
    a1Clips.push({ assetKey: rc.leadKey, start: rStart, duration: snapFrame(leadDur), wave: 2 })
    a2Clips.push({ assetKey: 'chime_amber', start: snapFrame(Math.max(rStart, h3Start - 5 / FPS)), duration: 0.28, wave: 2 })
    a1Clips.push({ assetKey: rc.h3aKey, start: h3Start, duration: h3Dur, wave: 2 })
    a2Clips.push({ assetKey: 'chime_cyan', start: snapFrame(Math.max(rStart, voxStart - 5 / FPS)), duration: 0.28, wave: 2 })
    a1Clips.push({ assetKey: rc.voxKey, start: voxStart, duration: voxDur, wave: 2 })
    a1Clips.push({ assetKey: rc.revKey, start: revStart, duration: snapFrame(revDur), wave: 2 })

    // 仅在主播介绍和实听点评区间显示单行字幕（盲测纯原声段零字幕遮挡！）
    pushCaptionWindow(rStart, leadDur, scriptShots[rc.leadId].text, true)
    pushCaptionWindow(revStart, revDur, scriptShots[rc.revId].text, true)

    t = rEnd
  }

  // ---------------------------------------------------------------------------
  // M5: shot_12 / shot_13 / shot_14 小白零代码 3 步实操 + 4 行对比矩阵 (全长!)
  // ---------------------------------------------------------------------------
  markers.push({ time: round3(t), name: 'M5 小白零代码 3 步实操与 4 行对比矩阵', color: 'yellow', wave: 3 })
  cutTimes.push(round3(t))

  // shot_12: 路线① 原生开口 (0.85 起右下预览窗嵌播四川话)
  const d12Tts = Number(ttsManifest.shot_12_m5_step1_native.duration_sec)
  const nf12 = Math.ceil((d12Tts + 0.40) * FPS)
  const dur12 = framesToSec(nf12)
  const s12PipStart = snapFrame(t + framesToSec(Math.floor(nf12 * 0.85)))
  const s12PipRem = snapFrame(t + dur12 - s12PipStart)
  v1Clips.push({ tag: 's12', assetKey: 'vis_m5_step1', start: t, duration: dur12, source_start: 0, transition: { kind: 'slideLeft', duration: 0.30 }, wave: 3 })
  pushLoopedV2Clip('s12_pip', 'h3_r2_sichuan', s12PipStart, s12PipRem, { shape: 'rect', x: 1156, y: 282, width: 656, height: 369, focus_y: 0.35 }, 3)
  v3Clips.push({ tag: 's12_badge', assetKey: 'ovr_badge_s12', start: t, duration: dur12, wave: 3 })
  a1Clips.push({ assetKey: 'wav_s12_step1', start: t, duration: snapFrame(d12Tts), voiceFx: true, wave: 3 })
  pushCaptionWindow(t, d12Tts, scriptShots.shot_12_m5_step1_native.text, true)
  t = snapFrame(t + dur12)

  // shot_13: 路线② 捏声线 + 拖工作流 (0.86 起右下预览窗嵌播林知夏实拍)
  cutTimes.push(round3(t))
  const d13Tts = Number(ttsManifest.shot_13_m5_step2_voice_and_drive.duration_sec)
  const nf13 = Math.ceil((d13Tts + 0.40) * FPS)
  const dur13 = framesToSec(nf13)
  const s13PipStart = snapFrame(t + framesToSec(Math.floor(nf13 * 0.86)))
  const s13PipRem = snapFrame(t + dur13 - s13PipStart)
  v1Clips.push({ tag: 's13', assetKey: 'vis_m5_step2', start: t, duration: dur13, source_start: 0, transition: { kind: 'whipPanLeft', duration: 0.25 }, wave: 3 })
  pushLoopedV2Clip('s13_pip', 'anchor_s02_open', s13PipStart, s13PipRem, { shape: 'rect', x: 1042, y: 260, width: 768, height: 432, focus_y: 0.35 }, 3)
  v3Clips.push({ tag: 's13_badge', assetKey: 'ovr_badge_s13', start: t, duration: dur13, wave: 3 })
  a1Clips.push({ assetKey: 'wav_s13_step2', start: t, duration: snapFrame(d13Tts), voiceFx: true, wave: 3 })
  pushCaptionWindow(t, d13Tts, scriptShots.shot_13_m5_step2_voice_and_drive.text, true)
  t = snapFrame(t + dur13)

  // shot_14: 4 行对比矩阵 + 右下林知夏圆形画中画 (1528, 610, 320x320)
  cutTimes.push(round3(t))
  const d14Tts = Number(ttsManifest.shot_14_m5_matrix.duration_sec)
  const nf14 = Math.ceil((d14Tts + 0.40) * FPS)
  const dur14 = framesToSec(nf14)
  v1Clips.push({ tag: 's14', assetKey: 'vis_m5_matrix', start: t, duration: dur14, source_start: 0, transition: { kind: 'dissolve', duration: 0.25 }, wave: 3 })
  pushLoopedV2Clip('s14_pip', 'anchor_s03_pip', t, dur14, { shape: 'circle', x: 1528, y: 610, width: 320, height: 320, focus_y: 0.18 }, 3)
  v3Clips.push({ tag: 's14_badge', assetKey: 'ovr_badge_s14', start: t, duration: dur14, wave: 3 })
  a1Clips.push({ assetKey: 'wav_s14_matrix', start: t, duration: snapFrame(d14Tts), voiceFx: true, wave: 3 })
  pushCaptionWindow(t, d14Tts, scriptShots.shot_14_m5_matrix.text, true)
  t = snapFrame(t + dur14)

  // ---------------------------------------------------------------------------
  // M6: shot_15 4 条防翻车口诀 + shot_16 林知夏纯净收尾 (自带 checklist)
  // ---------------------------------------------------------------------------
  markers.push({ time: round3(t), name: 'M6 避坑指南：4 条防翻车口诀与资料清单收尾', color: 'white', wave: 3 })
  cutTimes.push(round3(t))
  const d15Tts = Number(ttsManifest.shot_15_m6_4pitfalls.duration_sec)
  const nf15 = Math.ceil((d15Tts + 0.40) * FPS)
  const dur15 = framesToSec(nf15)
  v1Clips.push({ tag: 's15', assetKey: 'vis_m6_4pitfalls', start: t, duration: dur15, source_start: 0, transition: { kind: 'slideUp', duration: 0.30 }, wave: 3 })
  v3Clips.push({ tag: 's15_badge', assetKey: 'ovr_badge_s15', start: t, duration: dur15, wave: 3 })
  a1Clips.push({ assetKey: 'wav_s15_pitfalls', start: t, duration: snapFrame(d15Tts), voiceFx: true, wave: 3 })
  pushCaptionWindow(t, d15Tts, scriptShots.shot_15_m6_4pitfalls.text, true)
  t = snapFrame(t + dur15)

  cutTimes.push(round3(t))
  const d16Tts = Number(ttsManifest.shot_16_m6_anchor_outro.duration_sec)
  const nf16 = Math.ceil((d16Tts + 0.35) * FPS)
  const dur16 = framesToSec(nf16)
  v1Clips.push({ tag: 's16', assetKey: 'anchor_s16_outro', start: t, duration: dur16, source_start: 0, transition: { kind: 'dissolve', duration: 0.35 }, wave: 3 })
  a1Clips.push({ assetKey: 'wav_s16_outro', start: t, duration: snapFrame(d16Tts), voiceFx: true, wave: 3 })
  pushCaptionWindow(t, d16Tts, scriptShots.shot_16_m6_anchor_outro.text, false)
  t = snapFrame(t + dur16)

  // V4: 全程常驻右下 2x2 双线朱文红印章
  v4Clips.push({ tag: 'seal_master', assetKey: 'ovr_seal', start: 0, duration: round3(t), wave: 3 })

  return {
    totalDuration: round3(t),
    anchorOpenStart: round3(anchorOpenStart),
    m2Start: round3(m2Start),
    markers,
    v1Clips,
    v2Clips,
    v3Clips,
    v4Clips,
    a1Clips,
    a2Clips,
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

  let prevEnd = 0
  for (const c of plan.v1Clips) {
    if (Math.abs(c.start - prevEnd) > 0.05) {
      throw new Error(`V1 存在黑场间隙: ${c.tag} start=${c.start}, prevEnd=${prevEnd}`)
    }
    prevEnd = c.start + c.duration
  }

  for (const [tname, list] of [['A1', plan.a1Clips], ['A2', plan.a2Clips]]) {
    const sorted = [...list].sort((a, b) => a.start - b.start)
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].start < sorted[i - 1].start + sorted[i - 1].duration - 0.04) {
        throw new Error(`${tname} 同轨重叠: ${sorted[i - 1].assetKey} vs ${sorted[i].assetKey}`)
      }
    }
  }

  const v2Sorted = [...plan.v2Clips].sort((a, b) => a.start - b.start)
  for (let i = 1; i < v2Sorted.length; i++) {
    const prevEndEff = v2Sorted[i - 1].holdUntil ?? (v2Sorted[i - 1].start + v2Sorted[i - 1].duration)
    if (v2Sorted[i].start < prevEndEff - 0.04) {
      throw new Error(`V2 重叠: ${v2Sorted[i - 1].tag} end=${prevEndEff} vs ${v2Sorted[i].tag} start=${v2Sorted[i].start}`)
    }
  }

  console.log(`[CHECK OK] 全部 ${ASSET_DEFS.length} 个真实+生成素材就绪，0 缺失`)
  console.log(
    `[CHECK OK] 6 幕 1:1 旗舰时间轴无黑场零冲突 | 总时长 ${plan.totalDuration.toFixed(2)}s ` +
    `(${Math.floor(plan.totalDuration / 60)}m${Math.round(plan.totalDuration % 60)}s) | ` +
    `V1=${plan.v1Clips.length} V2=${plan.v2Clips.length} V3=${plan.v3Clips.length} V4=${plan.v4Clips.length} ` +
    `A1=${plan.a1Clips.length} A2=${plan.a2Clips.length} Captions=${plan.cues.length} Markers=${plan.markers.length}`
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

const RECORD_META_PATH = `${RECORDING_VIDEO_PATH}.meta.json`
const RECORD_DONE_PATH = `${RECORDING_VIDEO_PATH}.done`
const RECORD_STOP_PATH = `${RECORDING_VIDEO_PATH}.stop`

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

  // 预写入中文暗黑主题偏好，确保录屏第一帧即为中文专业界面（且确保开启动画模式！）
  writeFileSync(
    join(userDataDir, 'app-settings.json'),
    JSON.stringify({ language: 'zh-CN', theme: 'dark', timeStyle: 'timecode', autoSave: false, hideMagic: false }, null, 2),
    'utf8'
  )

  if (!NO_RECORD) {
    for (const f of [RECORDING_VIDEO_PATH, RECORD_META_PATH, RECORD_DONE_PATH, RECORD_STOP_PATH]) {
      try { rmSync(f, { force: true }) } catch {}
    }
  }

  const childEnv = {
    ...process.env,
    DIRECTCUT_ALLOW_MULTI_INSTANCE: '1',
    DIRECTCUT_NO_QUIT_PROMPT: '1',
    DIRECTCUT_MCP_PORT: String(mcpPort),
    ...(!NO_RECORD
      ? {
          DIRECTCUT_RECORD_OUTPUT: RECORDING_VIDEO_PATH,
          DIRECTCUT_RECORD_FPS: '30',
          DIRECTCUT_RECORD_WIDTH: '1600',
          DIRECTCUT_RECORD_HEIGHT: '900',
          DIRECTCUT_RECORD_STOP_FILE: RECORD_STOP_PATH
        }
      : {})
  }
  delete childEnv.ELECTRON_RUN_AS_NODE

  const child = spawn(
    electronBin,
    ['.', `--user-data-dir=${userDataDir}`, `--remote-debugging-port=${cdpPort}`],
    {
      cwd: DESKTOP_DIR,
      shell: !useDirect && process.platform === 'win32',
      env: childEnv,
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

async function stopNativeScreencast() {
  if (NO_RECORD) return null
  if (existsSync(RECORD_DONE_PATH)) {
    try { return JSON.parse(readFileSync(RECORD_META_PATH, 'utf8')) } catch { return null }
  }
  writeFileSync(RECORD_STOP_PATH, 'stop\n', 'utf8')
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    if (existsSync(RECORD_DONE_PATH)) break
    await sleep(120)
  }
  let meta = null
  if (existsSync(RECORD_META_PATH)) {
    try { meta = JSON.parse(readFileSync(RECORD_META_PATH, 'utf8')) } catch {}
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

  async function rpc(method, params, draftToken = '') {
    const headers = { 'Content-Type': 'application/json' }
    if (sessionId) headers['Mcp-Session-Id'] = sessionId
    const url = draftToken ? `${endpoint}?draft=${encodeURIComponent(draftToken)}` : endpoint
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

  async function callTool(name, args = {}, opts = {}) {
    const t0 = Date.now()
    const draftToken = opts?.draftToken || ''
    const r = await rpc('tools/call', { name, arguments: args }, draftToken)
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
  const videoDurs = prepareGeneratedAssetsAndProbeDurations()
  const plan = buildTimelineBlueprint(videoDurs)
  verifyAssetsAndPlan(plan)

  if (DRY_CHECK) {
    console.log('[DRY-CHECK] 语法、资产路径与 1:1 全长时间轴静态核验 100% 通过！')
    return
  }

  console.log('[1/9] 正在拉起隔离的 DirectCut v2.0.0 可见桌面端（内置 30fps 原生 GPU 帧订阅录屏已挂接）...')
  const desktop = await launchVisibleDesktop()
  console.log(`[1/9] DirectCut MCP 已就绪: ${desktop.endpoint} (PID=${desktop.child.pid})`)

  let recMeta = null
  let windowRect = null
  const mcp = createMcpClient(desktop.endpoint)

  try {
    if (process.platform === 'win32') {
      try {
        windowRect = focusAndMeasureWindowWin32(desktop.child.pid, 1600, 900)
        console.log(
          `[2/9] DirectCut 窗口已置前居中: ${windowRect.w}x${windowRect.h} @ (${windowRect.x}, ${windowRect.y}) ` +
          `[屏幕 ${windowRect.screenW}x${windowRect.screenH}, 标题="${windowRect.title}"]`
        )
      } catch (e) {
        console.log(`[2/9] Win32 置前提示（非致命）: ${e?.message || e}`)
      }
      if (!NO_RECORD) {
        await sleep(800)
        console.log(`[2/9] 30fps 原生 GPU 帧订阅录屏进行中 -> ${RECORDING_VIDEO_PATH}`)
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
      hide_magic: false,
      toast: 'DirectCut v2.0.0 魔法制片引擎启动：三幕 Editroom 群飞动画 + 30fps 实录即将开始'
    })
    await uiPause(900)

    // Step 2: 创建 1080p 24fps 工程并提前建齐多轨道（确保后续 3 幕 Draft Show 轨道索引完全对齐）
    await mcp.callTool('new_project', {
      title: '不用付ElevenLabs月费_纯本地AI音频数字人.dcut',
      width: 1920,
      height: 1080,
      fps: FPS,
      hdr: false
    })
    const projInfoRes = await mcp.callTool('get_project', {})
    const curVideoTracks = (projInfoRes.parsed?.videoTracks || projInfoRes.parsed?.project?.videoTracks || []).length
    const curAudioTracks = (projInfoRes.parsed?.audioTracks || projInfoRes.parsed?.project?.audioTracks || []).length
    for (let i = curVideoTracks; i < 4; i++) {
      await mcp.callTool('add_track', { kind: 'video' })
    }
    for (let i = curAudioTracks; i < 2; i++) {
      await mcp.callTool('add_track', { kind: 'audio' })
    }
    await uiPause(500)

    // Step 3: 导入全部真实+生成素材、按 5 大分类归档
    console.log(`[4/9] 导入 ${ASSET_DEFS.length} 个音视频/透明覆层素材并整理 5 大分类文件夹...`)
    await mcp.callTool('set_ui_state', {
      toast: `正在导入 ${ASSET_DEFS.length} 个实拍视频、动态大屏、透明红印徽章与 48kHz 音频...`
    })
    await mcp.callTool('import_media', { paths: ASSET_DEFS.map((a) => a.path) })
    const listRes = await mcp.callTool('list_media', {})
    const mediaList = Array.isArray(listRes.parsed) ? listRes.parsed : (listRes.parsed?.media || listRes.parsed?.assets || [])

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

    for (const folderName of MEDIA_FOLDERS) {
      const folderAssetIds = ASSET_DEFS.filter((a) => a.folder === folderName).map((a) => keyToAssetId[a.key])
      await mcp.callTool('organize_media', {
        action: 'create_folder',
        folder_name: folderName,
        asset_ids: folderAssetIds
      })
      await uiPause(200)
    }
    await mcp.callTool('set_ui_state', {
      toast: '5 大媒体分类文件夹与缩略图就绪 — 即将触发三波 Editroom 魔法沙箱编排！'
    })
    await uiPause(1600)

    const placedV1ByTag = {}
    const placedV2ByTag = {}

    async function runEditroomDraftWave(waveNum, waveTitle, showWaitMs, previewSeekSec, buildFn) {
      console.log(`[Wave ${waveNum}/3] 启动 Editroom 沙箱编排: ${waveTitle}`)
      const openRes = await mcp.callTool('draft_session', { action: 'open' })
      const tok = openRes.parsed?.token
      if (!tok) throw new Error(`Wave ${waveNum} draft_session(open) 未返回 token`)

      await mcp.callTool('list_media', {}, { draftToken: tok })
      await uiPause(900)
      const probeKey = waveNum === 1 ? 'anchor_s02_open' : waveNum === 2 ? 'h3_r1_dongbei' : 'anchor_s16_outro'
      await mcp.callTool('analyze_media', { asset_id: keyToAssetId[probeKey] }, { draftToken: tok })
      await uiPause(700)

      await buildFn(tok)
      await uiPause(1100)

      console.log(`[Wave ${waveNum}/3] 提交沙箱并合流时间轴...`)
      await mcp.callTool('draft_session', { action: 'commit', token: tok })
      await uiPause(showWaitMs)

      if (!NO_RECORD && typeof previewSeekSec === 'number') {
        await mcp.callTool('playback', { action: 'seek', time: round3(previewSeekSec) })
        await uiPause(750)
      }
    }

    async function addSingleSilentVideo(assetKey, trackName, startSec, sourceStartSec, durSec, tok) {
      const res = await mcp.callTool(
        'add_clip',
        {
          asset_id: keyToAssetId[assetKey],
          track: trackName,
          start: startSec,
          source_start: sourceStartSec,
          duration: durSec
        },
        { draftToken: tok }
      )
      const added = res.parsed?.added || []
      const vClip = added.find((c) => String(c.track || '').startsWith('V')) || added[0]
      const aClip = added.find((c) => String(c.track || '').startsWith('A'))
      if (aClip) {
        await mcp.callTool('detach_audio', { clip_id: vClip.id }, { draftToken: tok })
        await mcp.callTool('delete_clips', { clip_ids: [aClip.id], ripple: false }, { draftToken: tok })
      }
      const actualStart = Number(vClip.start ?? startSec)
      const actualDur = Number(vClip.duration ?? durSec)
      return {
        id: vClip.id,
        start: actualStart,
        duration: actualDur,
        end: Number(vClip.end ?? actualStart + actualDur)
      }
    }

    async function applyWaveClips(waveId, tok) {
      const v1Sub = plan.v1Clips.filter((c) => c.wave === waveId)
      const v2Sub = plan.v2Clips.filter((c) => c.wave === waveId)
      const v3Sub = plan.v3Clips.filter((c) => c.wave === waveId)
      const v4Sub = plan.v4Clips.filter((c) => c.wave === waveId)
      const a1Sub = plan.a1Clips.filter((a) => a.wave === waveId)
      const a2Sub = plan.a2Clips.filter((a) => a.wave === waveId)
      const mSub = plan.markers.filter((mk) => mk.wave === waveId)

      for (const c of v1Sub) {
        const targetEnd = snapFrame(c.start + c.duration)
        let firstClip = await addSingleSilentVideo(c.assetKey, 'V1', c.start, c.source_start || 0, c.duration, tok)
        placedV1ByTag[c.tag] = { id: firstClip.id, spec: c }
        if (c.transition) {
          await mcp.callTool(
            'set_transition',
            { clip_id: firstClip.id, kind: c.transition.kind, duration: c.transition.duration },
            { draftToken: tok }
          )
        }
        let lastClip = firstClip
        let curEnd = snapFrame(lastClip.end)
        let safety = 0
        while (curEnd < targetEnd - 1 / (2 * FPS) && safety < 24) {
          safety++
          const rem = snapFrame(targetEnd - curEnd)
          if (rem < 1 / FPS - 1e-4) break
          if (rem <= 2.0 && lastClip.duration >= 3 / FPS && safety >= 2) {
            const atSec = snapFrame(lastClip.start + Math.max(1 / FPS, lastClip.duration - 2 / FPS))
            await mcp.callTool('freeze_frame', { clip_id: lastClip.id, at: atSec, seconds: rem }, { draftToken: tok })
            break
          }
          const nextClip = await addSingleSilentVideo(c.assetKey, 'V1', curEnd, 0, rem, tok)
          if (nextClip.end <= curEnd + 1 / (2 * FPS)) {
            if (lastClip.duration >= 3 / FPS) {
              const atSec = snapFrame(lastClip.start + Math.max(1 / FPS, lastClip.duration - 2 / FPS))
              await mcp.callTool('freeze_frame', { clip_id: lastClip.id, at: atSec, seconds: rem }, { draftToken: tok })
            }
            break
          }
          lastClip = nextClip
          curEnd = snapFrame(nextClip.end)
        }
      }

      for (const c of v2Sub) {
        const vClip = await addSingleSilentVideo(c.assetKey, 'V2', c.start, c.source_start || 0, c.duration, tok)
        placedV2ByTag[c.tag] = { id: vClip.id, spec: c }
        if (c.pixelSlot) {
          await mcp.callTool(
            'apply_layout_and_reframe',
            { action: 'set_pixel_slot', clip_id: vClip.id, ...c.pixelSlot },
            { draftToken: tok }
          )
        }
        if (typeof c.holdUntil === 'number' && c.holdUntil > vClip.end + 1 / FPS) {
          const holdSec = snapFrame(c.holdUntil - vClip.end)
          const atSec = snapFrame(vClip.start + Math.max(1 / FPS, vClip.duration - 2 / FPS))
          const fRes = await mcp.callTool(
            'freeze_frame',
            { clip_id: vClip.id, at: atSec, seconds: holdSec },
            { draftToken: tok }
          )
          const fList = Array.isArray(fRes.parsed) ? fRes.parsed : (fRes.parsed?.clips || [])
          const freezeId = fList[0]?.id || fRes.parsed?.id
          if (freezeId && c.pixelSlot) {
            await mcp.callTool(
              'apply_layout_and_reframe',
              { action: 'set_pixel_slot', clip_id: freezeId, ...c.pixelSlot },
              { draftToken: tok }
            )
          }
        }
      }

      for (const c of v3Sub) {
        await addSingleSilentVideo(c.assetKey, 'V3', c.start, c.source_start || 0, c.duration, tok)
      }
      for (const c of v4Sub) {
        await addSingleSilentVideo(c.assetKey, 'V4', c.start, c.source_start || 0, c.duration, tok)
      }

      for (const a of a1Sub) {
        const res = await mcp.callTool(
          'add_clip',
          {
            asset_id: keyToAssetId[a.assetKey],
            track: 'A1',
            start: a.start,
            duration: a.duration,
            gain_db: AUDIO_GAIN_DB[a.assetKey] ?? -1.5
          },
          { draftToken: tok }
        )
        const cid = res.parsed?.added?.[0]?.id
        if (cid) {
          await mcp.callTool(
            'set_audio',
            {
              clip_id: cid,
              gain_db: AUDIO_GAIN_DB[a.assetKey] ?? -1.5,
              fade_in: 0.015,
              fade_out: a.fadeOut ?? 0.015,
              fade_in_curve: 'smooth',
              fade_out_curve: 'smooth'
            },
            { draftToken: tok }
          )
          if (a.voiceFx) {
            await mcp.callTool(
              'ffmpeg_filter',
              { action: 'set_clip_filter', clip_id: cid, af: 'broadcast_voice' },
              { draftToken: tok }
            )
          }
        }
      }

      for (const a of a2Sub) {
        const res = await mcp.callTool(
          'add_clip',
          {
            asset_id: keyToAssetId[a.assetKey],
            track: 'A2',
            start: a.start,
            duration: a.duration,
            gain_db: AUDIO_GAIN_DB[a.assetKey] ?? -1.0
          },
          { draftToken: tok }
        )
        const cid = res.parsed?.added?.[0]?.id
        if (cid) {
          await mcp.callTool(
            'set_audio',
            {
              clip_id: cid,
              gain_db: AUDIO_GAIN_DB[a.assetKey] ?? -1.0,
              fade_in: 0.015,
              fade_out: 0.015,
              fade_in_curve: 'smooth',
              fade_out_curve: 'smooth'
            },
            { draftToken: tok }
          )
        }
      }

      for (const mk of mSub) {
        await mcp.callTool('set_marker', { time: mk.time, name: mk.name, color: mk.color }, { draftToken: tok })
      }
    }

    await runEditroomDraftWave(1, 'M1 高能钩子 + 主播破题 + M2 双引擎精确圆窗 (1520,608)', 8100, plan.m2Start + 2.5, (tok) => applyWaveClips(1, tok))
    await runEditroomDraftWave(2, 'M3 四大方言 + M4 四大极端情绪（8 组完整点评与定格对比）', 8300, plan.markers[2].time + 9.5, (tok) => applyWaveClips(2, tok))
    await runEditroomDraftWave(
      3,
      'M5 零代码实操 + M6 收尾 + cinema_clean libass 单行字幕 + 常驻朱文红印',
      8100,
      plan.totalDuration - 5.0,
      async (tok) => {
        await applyWaveClips(3, tok)
        await mcp.callTool(
          'set_captions',
          {
            preset: 'cinema_clean',
            motion: 'none',
            anchor: 'bottom_center',
            size: 56,
            position: 0.945,
            highlight: false,
            text_color: '#FFFFFF',
            outline: true,
            outline_width: 3.8,
            outline_color: '#0A0D14',
            pill_bg: false,
            fixes: { '沃克斯二代': 'VoxCPM2', 'H 三代': 'MiniMax H3' },
            edit: plan.cues
          },
          { draftToken: tok }
        )
        await mcp.callTool(
          'ffmpeg_filter',
          { action: 'set_subtitle_engine', engine: 'ffmpeg_ass' },
          { draftToken: tok }
        )
      }
    )

    const ver1 = await mcp.callTool('manage_versions', {
      action: 'save',
      name: 'V1 FFmpeg 1:1 旗舰粗剪（全长 747.5s）',
      kind: 'manual'
    })
    console.log(`[6/9] 三波 Editroom 沙箱编排完成并保存快照 V1: ${ver1.parsed?.version?.id || 'ok'}`)

    await mcp.callTool('list_looks', {})
    if (!NO_RECORD) {
      await mcp.callTool('set_ui_state', { modal: 'gallery', toast: '可视化画廊已就绪' })
      await uiPause(1400)
      await mcp.callTool('set_ui_state', { modal: 'none' })
      await uiPause(600)
    }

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
    if (!NO_RECORD) {
      await mcp.callTool('set_ui_state', { show_safe_zones: true })
      await uiPause(1300)
      await mcp.callTool('set_ui_state', { show_safe_zones: false })
    }

    const scopesRes = await mcp.callTool('get_scopes', { time: round3(plan.m2Start + 4.0), mode: 'all' })
    const loudRes = await mcp.callTool('measure_loudness', {})
    const teleRes = await mcp.callTool('get_telemetry', { action: 'all' })

    if (!NO_RECORD) {
      for (const pt of [
        round3(plan.anchorOpenStart + 2.0),
        round3(plan.m2Start + 3.0),
        round3(plan.markers[3].time + 9.5),
        round3(plan.totalDuration - 2.0)
      ]) {
        await mcp.callTool('playback', { action: 'seek', time: pt })
        await mcp.callTool('get_frame', { time: pt })
        await uiPause(700)
      }
    }

    const ver2 = await mcp.callTool('manage_versions', {
      action: 'save',
      name: 'V2 FFmpeg 1:1 旗舰定稿（libass + alimiter）',
      kind: 'manual'
    })

    console.log('[8/9] 执行工程健康体检与双格式保存 (.dcut + .room)...')
    const healthRes = await mcp.callTool('project_health_check', {
      auto_fix: false,
      check_loudness: true
    })
    await mcp.callTool('save_project', { path: DCUT_PROJECT_PATH })
    await mcp.callTool('save_project', { path: ROOM_PROJECT_PATH })
    console.log(`[8/9] 工程双格式已保存:\n  - ${DCUT_PROJECT_PATH}\n  - ${ROOM_PROJECT_PATH}`)

    console.log(`[9/9] 正在经由 DirectCut + FFmpeg 管线导出 1080p 24fps -14.0 LUFS 成片 -> ${FINAL_VIDEO_PATH}`)
    await mcp.callTool('set_ui_state', {
      toast: '正在导出 1080p 24fps H.264 母带（libass 映画单行字幕 + FFmpeg alimiter 限幅）...'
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
      loudness: -14.0,
      mastering_engine: 'ffmpeg_avfilter',
      subtitle_engine: 'ffmpeg_ass',
      wait: false
    })
    const jobId = exportStartRes.parsed?.job_id || ''
    let finalExportJob = exportStartRes.parsed || {}
    if (jobId && finalExportJob.status !== 'done') {
      let lastPct = -1
      const deadline = Date.now() + 20 * 60 * 1000
      while (Date.now() < deadline) {
        await sleep(2000)
        const stRes = await mcp.callTool('export_status', { action: 'status', job_id: jobId })
        const jobs = stRes.parsed?.exports || stRes.parsed?.jobs || (Array.isArray(stRes.parsed) ? stRes.parsed : [])
        const job = jobs.find((j) => j.job_id === jobId) || jobs[0] || stRes.parsed
        if (job) {
          finalExportJob = job
          const pct = Math.min(100, Math.max(0, Math.round((Number(job.progress) || 0) * 100)))
          if (pct !== lastPct && (pct % 10 === 0 || pct >= 95)) {
            lastPct = pct
            console.log(`  [EXPORT] ${pct}% (${job.stage || job.raw_status || job.status})`)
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
    await sleep(1400)

    // 优雅停止内置 30fps 原生 GPU 帧订阅录屏并读取遥测
    recMeta = await stopNativeScreencast()
    if (recMeta) {
      console.log(
        `[REC] 原生 GPU 录屏已封装退出 (encoder=${recMeta.encoder}, ` +
        `effectiveCaptureFps=${recMeta.effectiveCaptureFps} fps, uniqueGpuFrames=${recMeta.uniqueGpuFrames}, ` +
        `writtenFrames=${recMeta.writtenFrames}, exit=${recMeta.ffmpegExitCode}) -> ${RECORDING_VIDEO_PATH}`
      )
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
        v3_clips: plan.v3Clips.length,
        v4_clips: plan.v4Clips.length,
        a1_clips: plan.a1Clips.length,
        a2_clips: plan.a2Clips.length,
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
        mode: recMeta?.mode ?? null,
        encoder: recMeta?.encoder ?? null,
        target_fps: recMeta?.targetFps ?? 30,
        effective_capture_fps: recMeta?.effectiveCaptureFps ?? null,
        unique_gpu_frames: recMeta?.uniqueGpuFrames ?? null,
        frames_written: recMeta?.writtenFrames ?? null,
        dropped_backpressure: recMeta?.droppedBackpressure ?? null,
        window_rect: windowRect,
        output_path: RECORDING_VIDEO_PATH,
        exit_code: recMeta?.ffmpegExitCode ?? null,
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
    await stopNativeScreencast()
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
