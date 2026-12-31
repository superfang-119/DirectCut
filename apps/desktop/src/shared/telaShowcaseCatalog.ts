// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export type TelaShowcaseMediaKind = 'video' | 'image'

export interface TelaShowcaseVariant {
  caseId: string
  id: string
  label: string
  url: string
  kind: TelaShowcaseMediaKind
  targetSubMode: string
  targetStage: string
  targetSubview: string
}

export interface TelaShowcaseEntry {
  id: string
  template: string
  thumb: string
  aspect: '9:16' | '16:9'
  width: number
  height: number
  fps: number
  durationSec: number
  author: string
  category: 'shorts' | 'cinema' | 'montage' | 'podcast' | 'hdr'
  title: Record<string, string>
  subtitle: Record<string, string>
  prompt: string
  highlights: string[]
  clipCount: number
  assetCount: number
  recommendedExport: string
  source: 'tela'
  targetSubMode: string
  targetStage: string
  targetSubview: string
  variants: TelaShowcaseVariant[]
}

export interface TelaShowcaseProbe {
  durationSec?: number
  width?: number
  height?: number
  fps?: number
  hasAudio?: boolean
}

export interface TelaShowcaseStudioRequest {
  filePath: string
  name: string
  kind: TelaShowcaseMediaKind
  prompt: string
  tags: string[]
  targetSubMode: string
  width: number
  height: number
  durationSec: number
  hasAudio: boolean
}

type VariantInput = string | { path: string; label?: string; targetSubMode?: string }

const hf = (path: string): string => `https://huggingface.co/datasets/sfumato-ai/tela-showcase/resolve/main/${path}`

export function assertTelaShowcaseUrl(url: string): void {
  try {
    const parsed = new URL(url)
    const path = decodeURIComponent(parsed.pathname)
    const valid =
      parsed.protocol === 'https:' &&
      parsed.hostname === 'huggingface.co' &&
      path.startsWith('/datasets/sfumato-ai/tela-showcase/resolve/main/') &&
      !path.split('/').includes('..')
    if (!valid) throw new Error('Unsupported Tela showcase URL')
  } catch (error) {
    if (error instanceof Error && error.message === 'Unsupported Tela showcase URL') throw error
    throw new Error('Unsupported Tela showcase URL')
  }
}

function targetForMode(mode: string): { targetStage: string; targetSubview: string } {
  if (mode === 'mode-upscale') return { targetStage: 'assets', targetSubview: 'upscale' }
  if (mode === 'mode-image') return { targetStage: 'image', targetSubview: 'create' }
  if (mode === 'mode-video-swap') return { targetStage: 'video', targetSubview: 'swap' }
  if (mode === 'mode-video') return { targetStage: 'produce', targetSubview: 'video' }
  return { targetStage: 'video', targetSubview: 'create' }
}

interface GroupInput {
  id: string
  titleEn: string
  titleZh: string
  descEn: string
  descZh: string
  aspect?: '9:16' | '16:9'
  width?: number
  height?: number
  durationSec?: number
  category?: TelaShowcaseEntry['category']
  thumb: string
  highlights: string[]
  targetSubMode: string
  variants: VariantInput[]
}

function group(input: GroupInput): TelaShowcaseEntry {
  const { targetStage, targetSubview } = targetForMode(input.targetSubMode)
  const usedVariantIds = new Set<string>()
  const variants = input.variants.map((raw) => {
    const item = typeof raw === 'string' ? { path: raw } : raw
    const pathParts = item.path.split('/')
    const fileName = pathParts[pathParts.length - 1] || item.path
    let id = fileName.replace(/[^a-zA-Z0-9_-]+/g, '_')
    if (usedVariantIds.has(id)) id = `${pathParts[pathParts.length - 2] || 'output'}_${id}`
    usedVariantIds.add(id)
    const kind = /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(fileName) ? 'video' as const : 'image' as const
    let targetSubMode = item.targetSubMode || input.targetSubMode
    if (kind === 'video' && targetSubMode === 'mode-video') targetSubMode = 'mode-video-create'
    if (kind === 'image' && targetSubMode.startsWith('mode-video')) targetSubMode = 'mode-image'
    const target = targetForMode(targetSubMode)
    return {
      caseId: input.id,
      id,
      label: item.label || fileName,
      url: hf(item.path),
      kind,
      targetSubMode,
      targetStage: target.targetStage,
      targetSubview: target.targetSubview
    }
  })
  for (const variant of variants) assertTelaShowcaseUrl(variant.url)
  return {
    id: input.id,
    template: '',
    thumb: hf(input.thumb),
    aspect: input.aspect || (input.width && input.height && input.width < input.height ? '9:16' : '16:9'),
    width: input.width || 1280,
    height: input.height || 720,
    fps: 24,
    durationSec: input.durationSec || 3,
    author: 'Tela Showcase',
    category: input.category || 'shorts',
    title: { en: input.titleEn, 'zh-CN': input.titleZh },
    subtitle: { en: input.descEn, 'zh-CN': input.descZh },
    prompt: input.descEn,
    highlights: [...input.highlights, `${variants.length} variants`],
    clipCount: 1,
    assetCount: variants.length,
    recommendedExport: 'Original Tela output · download on demand',
    source: 'tela',
    targetSubMode: input.targetSubMode,
    targetStage,
    targetSubview,
    variants
  }
}

export const TELA_SHOWCASE_ENTRIES: TelaShowcaseEntry[] = [
  group({
    id: 'tela_ideogram_launch', titleEn: 'Ideogram · La Dama Editing Suite', titleZh: 'Ideogram 人物编辑全家桶',
    descEn: 'Original portrait, Aperol, baby dragon, candid laugh, outfit swap, NASA suit, capybara, Y2K matcha, cyberpunk relight and a 2K editorial cover.',
    descZh: '原图、开胃酒、幼龙、自然笑容、服装替换、宇航服、水豚、Y2K 抹茶、赛博夜景与 2K 封面，全部支持按变体打开。',
    width: 1024, height: 1408, category: 'hdr', thumb: 'ideogram4-launch/previews/dama_01_aperol_spritz.jpg',
    highlights: ['Ideogram 4.6', 'Snapback', '2K Cover'], targetSubMode: 'mode-image',
    variants: [
      'ideogram4-launch/dama_00_original.png', 'ideogram4-launch/dama_01_aperol_spritz.png',
      'ideogram4-launch/dama_02_baby_dragon.png', 'ideogram4-launch/dama_03_laughing.png',
      'ideogram4-launch/dama_04_outfit_2ref.png', 'ideogram4-launch/dama_05_astronaut.png',
      'ideogram4-launch/dama_06_capybara.png', 'ideogram4-launch/dama_07_y2k_matcha.png',
      'ideogram4-launch/dama_08_cyberpunk_night.png', 'ideogram4-launch/tela_cover_2k.png'
    ]
  }),
  group({
    id: 'tela_ideogram_turnaround', titleEn: 'Ideogram · Turnaround Outfit Transfer', titleZh: 'Ideogram 三视图换装',
    descEn: 'Compare the character turnaround, outfit reference and final front/back identity-preserving result.',
    descZh: '对照角色三视图、服装参考与正背面身份保持的换装成品。', width: 1920, height: 960, category: 'hdr',
    thumb: 'ideogram4-launch/previews/sheet_02_dama_outfit_swap.jpg', highlights: ['2 References', 'Turnaround', 'Identity Lock'], targetSubMode: 'mode-image',
    variants: ['ideogram4-launch/sheet_00_dama_orig.png', 'ideogram4-launch/sheet_01_outfit_ref.jpg', 'ideogram4-launch/sheet_02_dama_outfit_swap.png']
  }),
  group({
    id: 'tela_upscale_crush', titleEn: 'Upscale · Crush Engine Comparison', titleZh: '超分 · Crush 四引擎对比',
    descEn: 'Original 736×1312 source and RelayVSR, SeedVR2 3B, 7B INT8 and 7B BF16 2× outputs.',
    descZh: '原始视频与 RelayVSR、SeedVR2 3B、7B INT8、7B BF16 的 2 倍超分成品对比。',
    width: 736, height: 1312, category: 'hdr', thumb: 'upscalers-x2/previews/dama_relayvsr.gif',
    highlights: ['RelayVSR', 'SeedVR2 3B', 'SeedVR2 7B'], targetSubMode: 'mode-upscale',
    variants: ['upscalers-x2/previews/inputs/dama_crush_1x.mp4', 'relayvsr-native/dama_crush_x2_auto.mp4', 'seedvr2-native/dama_3b_int8_x2.mp4', 'seedvr2-native/dama_7b_int8_x2.mp4', 'seedvr2-native/dama_7b_bf16_x2.mp4']
  }),
  group({
    id: 'tela_upscale_night_car', titleEn: 'Upscale · Night Car', titleZh: '超分 · 夜间行车',
    descEn: 'Night driving source and two accelerated 2× video upscaling results with original audio.',
    descZh: '夜间行车源视频与两种 2 倍加速超分结果，保留原始音轨。', width: 736, height: 1312, category: 'hdr',
    thumb: 'upscalers-x2/previews/night_relayvsr.gif', highlights: ['Audio Preserved', '24fps', '2×'], targetSubMode: 'mode-upscale',
    variants: ['upscalers-x2/previews/inputs/night_car_1x.mp4', 'relayvsr-native/night_car_x2.mp4', 'seedvr2-native/night_car_3b_int8_x2.mp4']
  }),
  group({
    id: 'tela_upscale_crush6', titleEn: 'Upscale · crush_res_2s_6s', titleZh: '超分 · crush_res_2s_6s',
    descEn: 'Six-second source with RelayVSR and SeedVR2 3B comparison outputs.',
    descZh: '6 秒源片与 RelayVSR、SeedVR2 3B 两种超分结果。', width: 736, height: 1312, category: 'hdr',
    thumb: 'upscalers-x2/previews/crush6_relayvsr.gif', highlights: ['6 Seconds', 'RelayVSR', 'SeedVR2'], targetSubMode: 'mode-upscale',
    variants: ['upscalers-x2/previews/inputs/crush_6s_1x.mp4', 'relayvsr-native/crush_6s_x2.mp4', 'seedvr2-native/crush_6s_3b_int8_x2.mp4']
  }),
  group({
    id: 'tela_upscale_cara_still', titleEn: 'Upscale · Cara Portrait Still', titleZh: '超分 · Cara 人像静帧',
    descEn: '1122×1402 source portrait and four 2244×2804 upscaling variants.',
    descZh: '1122×1402 人像原图与四种 2244×2804 超分结果。', width: 1122, height: 1402, category: 'hdr',
    thumb: 'upscalers-x2/previews/cara_relayvsr.jpg', highlights: ['2D Still', '2244×2804', '4 Engines'], targetSubMode: 'mode-upscale',
    variants: ['upscalers-x2/previews/inputs/cara_1x.png', 'relayvsr-native/cara_x2_auto.png', 'seedvr2-native/cara_3b_int8_auto.png', 'seedvr2-native/cara_7b_int8.png', 'seedvr2-native/cara_7b_bf16.png']
  }),
  group({
    id: 'tela_qwen_cara_whisper', titleEn: 'Qwen · Cara Bed Whisper', titleZh: 'Qwen · Cara 床边耳语',
    descEn: 'Compare the INT8, W4A8 and Blackwell NVFP4-AWQ text encoders on the same spoken scene.',
    descZh: '同一段口播对比 INT8、W4A8 与 Blackwell NVFP4-AWQ 文本编码器。', width: 736, height: 1312, category: 'podcast',
    thumb: 'qwen3vl/cara_nvfp4.gif', highlights: ['Speech', 'INT8 / W4A8 / NVFP4'], targetSubMode: 'mode-video-create',
    variants: ['qwen3vl/cara_int8.mp4', 'qwen3vl/cara_w4a8.mp4', 'qwen3vl/cara_nvfp4.mp4']
  }),
  group({
    id: 'tela_qwen_dama_espresso', titleEn: 'Qwen · La Dama Espresso', titleZh: 'Qwen · La Dama 咖啡对白',
    descEn: 'Three text encoder variants of the same 3-second Italian café scene.',
    descZh: '同一段 3 秒意大利语咖啡场景，对比三种文本编码器。', width: 736, height: 1312, category: 'podcast',
    thumb: 'qwen3vl/dama_nvfp4.gif', highlights: ['Italian Speech', '3 Seconds', '3 Encoders'], targetSubMode: 'mode-video-create',
    variants: ['qwen3vl/dama_int8.mp4', 'qwen3vl/dama_w4a8.mp4', 'qwen3vl/dama_nvfp4.mp4']
  }),
  group({
    id: 'tela_plato_crush', titleEn: 'Plato Keys · crush Encoder Ladder', titleZh: 'Plato Keys · crush 编码器阶梯',
    descEn: '32B INT8, 32B INT4, 8B, 4B, 2B and 2B with a strict 3 GB VRAM budget.',
    descZh: '对比 32B INT8、32B INT4、8B、4B、2B 及 3 GB 显存预算版本。', width: 736, height: 1312, category: 'montage',
    thumb: 'plato-keys/previews/2b_pk/crush.gif', highlights: ['Plato Key', '2B–32B', '3 GB'], targetSubMode: 'mode-video-create',
    variants: ['plato-keys/32b_int8/crush.mp4', 'plato-keys/32b_int4/crush.mp4', 'plato-keys/8b_pk/crush.mp4', 'plato-keys/4b_pk/crush.mp4', 'plato-keys/2b_pk/crush.mp4', 'plato-keys/2b_pk_3gb/crush.mp4']
  }),
  group({
    id: 'tela_plato_night_car', titleEn: 'Plato Keys · Night Car', titleZh: 'Plato Keys · 夜间行车',
    descEn: 'Six encoder and memory variants of the same night-driving reference-to-video render.',
    descZh: '同一段夜间行车参考生视频的六种编码器与显存变体。', width: 736, height: 1312, category: 'montage',
    thumb: 'plato-keys/previews/2b_pk/night_car.gif', highlights: ['Ref2VA', 'Encoder Comparison', '3 GB'], targetSubMode: 'mode-video-create',
    variants: ['plato-keys/32b_int8/night_car.mp4', 'plato-keys/32b_int4/night_car.mp4', 'plato-keys/8b_pk/night_car.mp4', 'plato-keys/4b_pk/night_car.mp4', 'plato-keys/2b_pk/night_car.mp4', 'plato-keys/2b_pk_3gb/night_car.mp4']
  }),
  group({
    id: 'tela_plato_cara_whisper', titleEn: 'Plato Keys · Cara UGC Speech', titleZh: 'Plato Keys · Cara 口播',
    descEn: 'Six encoder variants of the 73-frame UGC whisper with synchronized audio.',
    descZh: '73 帧 UGC 耳语的六种编码器变体，保留同步音轨。', width: 736, height: 1312, category: 'podcast',
    thumb: 'plato-keys/previews/2b_pk/cara_whisper.gif', highlights: ['UGC Speech', '73 Frames', '6 Variants'], targetSubMode: 'mode-video-create',
    variants: ['plato-keys/32b_int8/cara_whisper.mp4', 'plato-keys/32b_int4/cara_whisper.mp4', 'plato-keys/8b_pk/cara_whisper.mp4', 'plato-keys/4b_pk/cara_whisper.mp4', 'plato-keys/2b_pk/cara_whisper.mp4', 'plato-keys/2b_pk_3gb/cara_whisper.mp4']
  }),
  group({
    id: 'tela_plato_diner_cara', titleEn: 'Plato Keys · Retro Diner Still', titleZh: 'Plato Keys · 复古餐厅静帧',
    descEn: 'Six encoder variants of a native 16.82 MP diner portrait.',
    descZh: '原生 16.82MP 餐厅人像的六种编码器变体。', width: 3552, height: 4736, category: 'hdr',
    thumb: 'plato-keys/previews/2b_pk/diner_cara.jpg', highlights: ['16.82 MP', 'Still', '6 Variants'], targetSubMode: 'mode-image',
    variants: ['plato-keys/32b_int8/diner_cara.png', 'plato-keys/32b_int4/diner_cara.png', 'plato-keys/8b_pk/diner_cara.png', 'plato-keys/4b_pk/diner_cara.png', 'plato-keys/2b_pk/diner_cara.png', 'plato-keys/2b_pk_3gb/diner_cara.png']
  }),
  group({
    id: 'tela_controlnet', titleEn: 'ControlNet · Depth, Pose & Canny', titleZh: 'ControlNet · 深度、姿态与边缘',
    descEn: 'Four guide-and-output pairs covering full VRAM, a 13.5 GB budget, pose and Canny control.',
    descZh: '四组控制图与成品，覆盖全显存、13.5GB 预算、姿态和 Canny 控制。', width: 736, height: 1312, category: 'montage',
    thumb: 'controlnet/previews/pair_dama_depth_auto.jpg', highlights: ['Depth', 'Pose', 'Canny'], targetSubMode: 'mode-video-create',
    variants: ['controlnet/pair_dama_depth_auto.mp4', 'controlnet/pair_dama_depth_13_5gb.mp4', 'controlnet/pair_dama_pose_auto.mp4', 'controlnet/pair_cara_canny_auto.mp4']
  }),
  group({
    id: 'tela_vram_cara_8s', titleEn: 'VRAM Ladder · Cara 8 Seconds', titleZh: '显存阶梯 · Cara 8 秒',
    descEn: 'The same 8-second Ref2VA clip at 24, 16, 12, 8, 6, 4 and 3 GB VRAM tiers.',
    descZh: '同一段 8 秒 Ref2VA 视频在 24、16、12、8、6、4、3 GB 七档显存下的输出。', width: 736, height: 1312, category: 'montage',
    thumb: 'vram_3gb/cara_8s_3gb.gif', highlights: ['8 Seconds', '7 VRAM Tiers', '3 GB'], targetSubMode: 'mode-video-create',
    variants: ['vram_3gb/cara_8s_24gb.mp4', 'vram_3gb/cara_8s_16gb.mp4', 'vram_3gb/cara_8s_12gb.mp4', 'vram_3gb/cara_8s_8gb.mp4', 'vram_3gb/cara_8s_6gb.mp4', 'vram_3gb/cara_8s_4gb.mp4', 'vram_3gb/cara_8s_3gb.mp4']
  }),
  group({
    id: 'tela_visual_01_character_swap', titleEn: 'Visual 01 · Character Swap Matrix', titleZh: 'Visual 01 · 角色替换矩阵',
    descEn: 'Full-body steps, crush, Night Car and Alpine Ridge across INT8, W4A8, 6 GB stream and NVFP4.',
    descZh: '全身行走、crush、夜间行车与山脊场景，对比 INT8、W4A8、6GB 流式与 NVFP4。', width: 736, height: 1312, category: 'montage',
    thumb: 'gifs/dama_steps5s_nvfp4_sm120.gif', highlights: ['Ref2VA', '4 Scenes', '4 Engines'], targetSubMode: 'mode-video-create',
    variants: [
      'videos/dama_steps5s_int8.mp4', 'videos/dama_steps5s_w4a8.mp4', 'videos/dama_steps5s_6gb.mp4', 'videos/dama_steps5s_nvfp4_sm120.mp4',
      'videos/dama_crush_int8.mp4', 'videos/dama_crush_w4a8.mp4', 'videos/dama_crush_6gb.mp4', 'videos/dama_crush_nvfp4_sm120.mp4',
      'videos/dama_car_int8.mp4', 'videos/dama_car_w4a8.mp4', 'videos/dama_car_6gb.mp4', 'videos/dama_car_nvfp4_sm120.mp4',
      'videos/dama_mountain_int8.mp4', 'videos/dama_mountain_w4a8.mp4', 'videos/dama_mountain_6gb.mp4', 'videos/dama_mountain_nvfp4_sm120.mp4'
    ]
  }),
  group({
    id: 'tela_visual_02_multi_video', titleEn: 'Visual 02 · Multi-Reference Video Fusion', titleZh: 'Visual 02 · 多参考视频融合',
    descEn: 'Merged café and Night Car outputs plus all four source videos for motion, identity, scene and lighting.',
    descZh: '咖啡馆与夜间行车融合成品，以及动作、身份、场景和光影的四个源视频。', width: 1312, height: 736, category: 'cinema',
    thumb: 'multi-video/cara_and_dama_cafe_out.gif', highlights: ['2 Videos', 'Multi Speaker', 'Source Included'], targetSubMode: 'mode-video-create',
    variants: ['multi-video/cara_and_dama_cafe_out.mp4', 'multi-video/dama_crush_nightcar_out.mp4', 'multi-video/cara_input_v1.mp4', 'multi-video/dama_espresso_input_v2.mp4', 'multi-video/crush_input_v1.mp4', 'multi-video/night_car_input_v2.mp4']
  }),
  group({
    id: 'tela_visual_03_long_video', titleEn: 'Visual 03 · Long-Video Windowing', titleZh: 'Visual 03 · 长视频滑窗',
    descEn: 'Average, pin and warmup:4:5 window merging across 15–20 second sequences.',
    descZh: 'average、pin 与 warmup:4:5 三种滑窗合并方式，覆盖 15–20 秒连续镜头。', width: 736, height: 1312, category: 'cinema',
    thumb: 'warmup/dama_join12_warmup4_5.gif', highlights: ['15–20 Seconds', 'average / pin / warmup'], targetSubMode: 'mode-video-create',
    variants: ['warmup/dama_15s_average.mp4', 'videos/dama_arcade_20s_5win_w4a8.mp4', 'warmup/dama_15s_warmup4_5.mp4']
  }),
  group({
    id: 'tela_visual_04_native_stills', titleEn: 'Visual 04 · Native 16.82 MP Stills', titleZh: 'Visual 04 · 原生 16.82MP 静帧',
    descEn: 'Diner, matcha café, hallway and boutique scenes across Ref2VA 4 MP and H3-Image INT8, W4A8 and NVFP4.',
    descZh: '餐厅、抹茶咖啡、走廊与精品店场景，对比 Ref2VA 4MP 与 H3-Image 的 INT8、W4A8、NVFP4。', width: 3552, height: 4736, category: 'hdr',
    thumb: 'previews/ig_01_diner_cara_h3image_nvfp4_16mp_sm120.jpg', highlights: ['16.82 MP', '5 Scenes', '4 Engines'], targetSubMode: 'mode-image',
    variants: [
      'stills/ig_01_diner_cara_ref2va_w4a8_4mp.png', 'stills/ig_01_diner_cara_h3image_int8_16mp.png', 'stills/ig_01_diner_cara_h3image_w4a8_16mp.png', 'stills/ig_01_diner_cara_h3image_nvfp4_16mp_sm120.png',
      'stills/ig_02_matcha_cafe_cara_ref2va_w4a8_4mp.png', 'stills/ig_02_matcha_cafe_cara_h3image_int8_16mp.png', 'stills/ig_02_matcha_cafe_cara_h3image_w4a8_16mp.png', 'stills/ig_02_matcha_cafe_cara_h3image_nvfp4_16mp_sm120.png',
      'stills/ig_03_golden_hallway_cara_ref2va_w4a8_4mp.png', 'stills/ig_03_golden_hallway_cara_h3image_int8_16mp.png', 'stills/ig_03_golden_hallway_cara_h3image_w4a8_16mp.png', 'stills/ig_03_golden_hallway_cara_h3image_nvfp4_16mp_sm120.png',
      'stills/ig_04_boutique_flash_cara_ref2va_w4a8_4mp.png', 'stills/ig_04_boutique_flash_cara_h3image_int8_16mp.png', 'stills/ig_04_boutique_flash_cara_h3image_w4a8_16mp.png', 'stills/ig_04_boutique_flash_cara_h3image_nvfp4_16mp_sm120.png',
      'stills/ig_03_golden_hallway_t2i_ref2va_w4a8_4mp.png', 'stills/ig_03_golden_hallway_t2i_h3image_int8_16mp.png', 'stills/ig_03_golden_hallway_t2i_h3image_w4a8_16mp.png', 'stills/ig_03_golden_hallway_t2i_h3image_nvfp4_16mp_sm120.png'
    ]
  }),
  group({
    id: 'tela_visual_04_i2v_audio', titleEn: 'Visual 04 · I2V with Audio', titleZh: 'Visual 04 · 图生视频与音轨',
    descEn: 'Milan Café, Tokyo Neon and Art Gallery Flash animations in INT8 and W4A8.',
    descZh: '米兰咖啡、东京霓虹与画廊闪光三组图生视频，提供 INT8 与 W4A8 版本。', width: 736, height: 1024, category: 'cinema',
    thumb: 'gifs/dama_i2v_milan_w4a8.gif', highlights: ['I2V', 'BigVGAN Audio', '3 Scenes'], targetSubMode: 'mode-video-create',
    variants: ['videos/dama_i2v_milan_int8.mp4', 'videos/dama_i2v_milan_w4a8.mp4', 'videos/dama_i2v_tokyo_int8.mp4', 'videos/dama_i2v_tokyo_w4a8.mp4', 'videos/dama_i2v_gallery_int8.mp4', 'videos/dama_i2v_gallery_w4a8.mp4']
  }),
  group({
    id: 'tela_visual_05_speech', titleEn: 'Visual 05 · Speech & pi-H3 DWD', titleZh: 'Visual 05 · 口播与 pi-H3 DWD',
    descEn: '15/20/25-second speech, TeaCache and RealismSlider comparisons, plus Tokyo, Espresso and Amalfi in four engine variants.',
    descZh: '15/20/25 秒口播、TeaCache 与 RealismSlider 对比，以及东京、咖啡、Amalfi 的四种引擎版本。', width: 736, height: 1312, category: 'podcast',
    thumb: 'gifs/s15_pih3_4step_dwd.gif', highlights: ['Speech', 'pi-H3 DWD', '20 Variants'], targetSubMode: 'mode-video-create',
    variants: [
      'videos/s15_avbal_w4a8_base.mp4', 'videos/s15_avbal_w4a8_spark_tea.mp4', 'videos/s15_realism08_w4a8_fast.mp4', 'videos/s15_pih3_4step_dwd.mp4',
      'videos/b1a_20s_stock.mp4', 'videos/b1b_20s_riflex.mp4', 'videos/b1c_25s_stock.mp4', 'videos/b1d_25s_riflex.mp4',
      'videos/t2v_tokyo_neon_fl2va.mp4', 'videos/pih3_tokyo_2step.mp4', 'videos/pih3_tokyo_4step.mp4', 'videos/pih3_tokyo_8step.mp4',
      'videos/t2v_espresso_macro_fl2va.mp4', 'videos/pih3_espresso_2step.mp4', 'videos/pih3_espresso_4step.mp4', 'videos/pih3_espresso_8step.mp4',
      'videos/t2v_amalfi_cliffs_fl2va.mp4', 'videos/pih3_amalfi_2step.mp4', 'videos/pih3_amalfi_4step.mp4', 'videos/pih3_amalfi_8step.mp4'
    ]
  }),
  group({
    id: 'tela_visual_06_fl2va', titleEn: 'Visual 06 · First / Last Frame Conditioning', titleZh: 'Visual 06 · 首尾帧条件生成',
    descEn: 'First+last, seamless loop, first-only and last-only conditioning examples.',
    descZh: '首尾帧、无缝循环、仅首帧与仅尾帧四种条件生成示例。', width: 736, height: 1312, category: 'cinema',
    thumb: 'gifs/fl2va_idle_loop.gif', highlights: ['FL2VA', 'Seamless Loop', '4 Modes'], targetSubMode: 'mode-video-create',
    variants: ['videos/fl2va_first_last_ugc.mp4', 'videos/fl2va_idle_loop.mp4', 'videos/fl2va_first_only.mp4', 'videos/fl2va_last_only.mp4']
  }),
  group({
    id: 'tela_visual_07_ref_cache', titleEn: 'Visual 07 · Reference Cache DnA', titleZh: 'Visual 07 · 参考缓存 DnA',
    descEn: 'Crush and Bridge with default Spark versus reference-token KV caching.',
    descZh: 'Crush 与 Bridge 对比默认 Spark 和参考 token KV 缓存。', width: 736, height: 1312, category: 'montage',
    thumb: 'gifs/dna_crush_fullref_refcache.gif', highlights: ['Ref Cache', 'DnA', 'A/B'], targetSubMode: 'mode-video-create',
    variants: ['videos/dna_crush_fullref_spark.mp4', 'videos/dna_crush_fullref_refcache.mp4', 'videos/dna_bridge_fullref_spark.mp4', 'videos/dna_bridge_fullref_refcache.mp4']
  }),
  group({
    id: 'tela_visual_08_viggle', titleEn: 'Visual 08 · Viggle Character Swap & Edit', titleZh: 'Visual 08 · Viggle 换角与视频编辑',
    descEn: 'Musk and La Dama sheet swaps, a pinned pineapple mascot and a turbines-removal edit.',
    descZh: 'Musk 与 La Dama 人物卡替换、菠萝吉祥物钉帧换角与风机移除编辑。', width: 832, height: 480, category: 'cinema',
    thumb: 'viggle/dama_057_g028.gif', highlights: ['Viggle Remake', 'Unpinned / Pins', 'Video Edit'], targetSubMode: 'mode-video-swap',
    variants: ['viggle/musk_057_g028.mp4', 'viggle/dama_057_g028.mp4', 'viggle/pineapple_pinned_226f.mp4', { path: 'viggle/edit_turbines_226f.mp4', targetSubMode: 'mode-video' }]
  }),
  group({
    id: 'tela_visual_09_refmods', titleEn: 'Visual 09 · Native RefMods', titleZh: 'Visual 09 · 原生 RefMod 潜空间资产',
    descEn: 'Pure RefMod, localized edit, stacked character latents and a two-shot storyboard without weight reloads.',
    descZh: '纯 RefMod、局部编辑、角色潜空间叠加与无需重载的双镜头故事板。', width: 1344, height: 768, category: 'cinema',
    thumb: 'refmod/dama_2shot_1mp.gif', highlights: ['RefMod', 'Latent Reuse', '2-shot Storyboard'], targetSubMode: 'mode-video-create',
    variants: ['refmod/dama_refmod_1mp_venice.mp4', 'refmod/dama_cafe_1mp_edit.mp4', 'refmod/dama_vanellope_1mp_stack.mp4', 'refmod/dama_2shot_1mp.mp4']
  }),
  group({
    id: 'tela_visual_10_inpainting', titleEn: 'Visual 10 · Local Inpainting & FaceFix', titleZh: 'Visual 10 · 局部重绘与人脸修复',
    descEn: 'Café original and kitten edit, plus courtyard and Shanghai FaceFix outputs and side-by-side zooms.',
    descZh: '咖啡馆原片与小猫编辑，以及庭院、上海夜景人脸修复和局部放大对比。', width: 864, height: 1184, category: 'montage',
    thumb: 'facefix/face_small_facefix.gif', highlights: ['Inpainting', 'FaceFix', 'Zoom A/B'], targetSubMode: 'mode-video-create',
    variants: ['refmod/dama_cafe_1mp_base.mp4', 'refmod/dama_cafe_1mp_edit.mp4', 'facefix/small_face_2_facefix.mp4', 'facefix/face_small_facefix.mp4', 'facefix/small_face_2_zoom_sbs.mp4', 'facefix/face_small_zoom_sbs.mp4']
  }),
  group({
    id: 'tela_visual_11_samplers', titleEn: 'Visual 11 · Flow-Matching Samplers', titleZh: 'Visual 11 · Flow-Matching 采样器',
    descEn: 'Euler, ER-SDE, Euler Ancestral, DPM++ 2M, 2M SDE and 3M SDE on the same Cara scene.',
    descZh: '同一 Cara 场景对比 Euler、ER-SDE、Euler Ancestral、DPM++ 2M、2M SDE 与 3M SDE。', width: 736, height: 1312, category: 'montage',
    thumb: 'prs/pr141/pr141_cara22f_euler.gif', highlights: ['6 Samplers', 'Same Seed', '22 Frames'], targetSubMode: 'mode-video-create',
    variants: ['prs/pr141/pr141_cara22f_euler.mp4', 'prs/pr141/pr141_cara22f_er_sde.mp4', 'prs/pr141/pr141_cara22f_euler_ancestral.mp4', 'prs/pr141/pr141_cara22f_dpmpp_2m.mp4', 'prs/pr141/pr141_cara22f_dpmpp_2m_sde.mp4', 'prs/pr141/pr141_cara22f_dpmpp_3m_sde.mp4']
  }),
  group({
    id: 'tela_visual_12_anyflow', titleEn: 'Visual 12 · AnyFlow 2.0', titleZh: 'Visual 12 · AnyFlow 2.0 四步生成',
    descEn: 'Steps, crush, Night Car, Alpine Ridge, Cara UGC and La Dama Espresso in four steps.',
    descZh: '行走、crush、夜间行车、山脊、Cara 口播与 La Dama 咖啡的四步生成示例。', width: 736, height: 1312, category: 'montage',
    thumb: 'gifs/dama_crush_anyflow2_4step.gif', highlights: ['AnyFlow 2.0', '4 Steps', '6 Scenes'], targetSubMode: 'mode-video-create',
    variants: ['videos/dama_steps5s_anyflow2_4step.mp4', 'videos/dama_crush_anyflow2_4step.mp4', 'videos/dama_car_anyflow2_4step.mp4', 'videos/dama_mountain_anyflow2_4step.mp4', 'prs/pr154/cara_anyflow2_4step.mp4', 'prs/pr154/dama_espresso_anyflow2_4step.mp4']
  }),
  group({
    id: 'tela_multi_audio', titleEn: 'Multi-Audio & Windowed Speech', titleZh: '多音轨与滑窗口播',
    descEn: 'Two-speaker 107-frame dialogue, warmup:4:5 windowed dialogue and a :w0 speech continuation.',
    descZh: '双人 107 帧对白、warmup:4:5 滑窗对白与 :w0 窗口语音续写。', width: 736, height: 1312, category: 'podcast',
    thumb: 'previews/dama_4mp_milan_cafe.jpg', highlights: ['Multi Audio', 'Warmup', ':w0'], targetSubMode: 'mode-video-create',
    variants: ['prs/pr119/pr119_multi_audio_107f.mp4', 'prs/pr119/pr119_windowed_warmup_124f.mp4', 'prs/pr118/pr118_w0_speech_continuation.mp4']
  }),
  group({
    id: 'tela_special_ref2va', titleEn: 'Special Ref2VA · CodecOPSD, Palazzo & Tokyo', titleZh: '特别 Ref2VA · CodecOPSD、宫殿与东京',
    descEn: 'CodecOPSD token pruning, Candlelit Palazzo with a live ermine and Rainy Shinjuku Walk.',
    descZh: 'CodecOPSD token 裁剪、烛光大宫殿与活貂、雨中新宿漫步。', width: 736, height: 1312, category: 'cinema',
    thumb: 'gifs/dama_crush_nvfp4_sm120.gif', highlights: ['CodecOPSD', 'Palazzo', 'Tokyo Walk'], targetSubMode: 'mode-video-create',
    variants: ['videos/dama_crush_codecopsd.mp4', 'videos/dama_palazzo_ermine_w4a8.mp4', 'videos/dama_tokyo_walk_w4a8.mp4']
  }),
  group({
    id: 'tela_source_characters', titleEn: 'Source Characters & Keyframes', titleZh: '源角色与关键帧资产',
    descEn: 'Public-domain painting, La Dama and Cara sheets, I2V source frames and FL2VA endpoints.',
    descZh: '公共领域油画、La Dama 与 Cara 人物卡、图生视频源帧及首尾帧资产。', width: 1024, height: 1408, category: 'hdr',
    thumb: 'previews/dama_sheet_final.jpg', highlights: ['Source Assets', 'Character Sheets', 'Keyframes'], targetSubMode: 'mode-image',
    variants: ['previews/dama_painting_1489.jpg', 'canonical/refs/dama_sheet_final.png', 'stills/cara-face.png', 'stills/dama_4mp_milan_cafe.png', 'stills/dama_4mp_tokyo_neon.png', 'stills/dama_4mp_gallery_flash.png', 'stills/fl2va_dama_start.png', 'stills/fl2va_dama_end.png']
  }),
  group({
    id: 'tela_viggle_sources', titleEn: 'Viggle Source Sheets & Partial Pins', titleZh: 'Viggle 人物卡与部分钉帧',
    descEn: 'Musk and La Dama sheets, pineapple and turbines keyframes, plus a partial --pins none,0 example.',
    descZh: 'Musk 与 La Dama 人物卡、菠萝与风机关键帧，以及 --pins none,0 部分钉帧示例。', width: 832, height: 480, category: 'cinema',
    thumb: 'viggle/pineapple_ref1.jpg', highlights: ['Source Sheets', 'Pins none,0', 'Keyframes'], targetSubMode: 'mode-video-swap',
    variants: ['viggle/musk_sheet.jpg', 'viggle/dama_sheet.jpg', 'viggle/pineapple_ref1.jpg', 'viggle/edit_turbines_ref1.jpg', 'prs/pr121/pr121_pins_none_0_4090_int8.mp4']
  })
]

export function validateTelaShowcaseCatalog(entries: readonly TelaShowcaseEntry[]): TelaShowcaseEntry[] {
  const caseIds = new Set<string>()
  const variantIds = new Set<string>()
  for (const entry of entries) {
    if (caseIds.has(entry.id)) throw new Error(`Duplicate Tela showcase case: ${entry.id}`)
    caseIds.add(entry.id)
    if (entry.variants.length === 0) throw new Error(`Tela showcase case has no outputs: ${entry.id}`)
    for (const variant of entry.variants) {
      const key = `${variant.caseId}:${variant.id}`
      if (variantIds.has(key)) throw new Error(`Duplicate Tela showcase variant: ${key}`)
      variantIds.add(key)
      assertTelaShowcaseUrl(variant.url)
    }
  }
  return [...entries]
}

export function buildTelaShowcaseForStudio(
  entry: TelaShowcaseEntry,
  variant: TelaShowcaseVariant,
  filePath: string,
  probe: TelaShowcaseProbe = {}
): TelaShowcaseStudioRequest {
  const isVideo = variant.kind === 'video'
  return {
    filePath,
    name: variant.label,
    kind: variant.kind,
    prompt: entry.prompt,
    tags: ['tela-showcase', `case:${entry.id}`, `variant:${variant.id}`],
    targetSubMode: variant.targetSubMode,
    width: Math.max(32, Math.round(probe.width || entry.width)),
    height: Math.max(32, Math.round(probe.height || entry.height)),
    durationSec: isVideo ? Math.max(0.2, Number(probe.durationSec || entry.durationSec || 3)) : 4,
    hasAudio: isVideo && Boolean(probe.hasAudio)
  }
}
