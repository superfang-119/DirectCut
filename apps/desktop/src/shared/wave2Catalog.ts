// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut v2.0.0 (Wave 2) Pure Shared Catalog & Math Engine.
 * 100% clean-room implementation, zero Electron/DOM dependencies, zero cross-file runtime imports
 * so Node 22 `--experimental-strip-types`, Vite, and TypeScript all load cleanly.
 */

export type Wave2FxKind =
  | 'mosaic'
  | 'gaussian_blur'
  | 'magnifier'
  | 'luma_key'
  | 'handheld_shake'
  | 'tilt_shift'
  | 'glow'
  | 'glitch'
  | 'rgb_split'
  | 'light_leak'
  | 'film_grain'
  | 'vignette'
  | 'duotone'
  | 'fisheye'
  | 'clarity'
  | 'posterize'
  | 'halation'
  | 'sharpen'
  | 'impact_shake'
  | 'camera_zoom_pulse'
  | 'earthquake'
  | 'speed_lines'
  | 'vhs_tape'
  | 'crt_scanlines'
  | 'old_film'
  | 'sepia_vintage'
  | 'polaroid_fade'
  | 'bad_tv'
  | 'chromatic_pulse'
  | 'radial_blur'
  | 'directional_blur'
  | 'prism_refraction'
  | 'anamorphic_flare'
  | 'dreamy_soft'
  | 'lens_vignette_warm'
  | 'mirror_kaleidoscope'
  | 'pixel_art'
  | 'halftone_dots'
  | 'sketch_edges'
  | 'thermal_vision'
  | 'night_vision'
  | 'neon_edges'
  | 'emboss'
  | 'solarize'

export type Wave2FxCategory = 'blur' | 'stylize' | 'optics' | 'film' | 'keying' | 'kinetic' | 'retro'

export interface FxPresetDef {
  id: Wave2FxKind
  nameEn: string
  nameZh: string
  category: Wave2FxCategory
  defaultIntensity: number
  defaultParams?: Record<string, number>
  cssPreviewFilter: string
}

export const FX_PRESETS: readonly FxPresetDef[] = [
  { id: 'mosaic', nameEn: 'Mosaic', nameZh: '马赛克', category: 'stylize', defaultIntensity: 0.5, defaultParams: { blockSize: 24 }, cssPreviewFilter: 'contrast(1.15) saturate(0.95)' },
  { id: 'gaussian_blur', nameEn: 'Gaussian Blur', nameZh: '高斯模糊', category: 'blur', defaultIntensity: 0.45, defaultParams: { radius: 12 }, cssPreviewFilter: 'blur(3.5px)' },
  { id: 'magnifier', nameEn: 'Magnifier', nameZh: '放大镜', category: 'optics', defaultIntensity: 0.55, defaultParams: { zoom: 1.6, radius: 0.25 }, cssPreviewFilter: 'contrast(1.08) brightness(1.04)' },
  { id: 'luma_key', nameEn: 'Luma Key', nameZh: '亮度抠像', category: 'keying', defaultIntensity: 0.5, defaultParams: { threshold: 0.18, feather: 0.08 }, cssPreviewFilter: 'contrast(1.35) brightness(0.92)' },
  { id: 'handheld_shake', nameEn: 'Handheld Shake', nameZh: '手持抖动', category: 'optics', defaultIntensity: 0.4, defaultParams: { frequency: 2.4, amplitude: 0.015 }, cssPreviewFilter: 'contrast(1.04)' },
  { id: 'tilt_shift', nameEn: 'Tilt-Shift', nameZh: '移轴微缩', category: 'blur', defaultIntensity: 0.6, defaultParams: { focusY: 0.5, bandWidth: 0.26 }, cssPreviewFilter: 'saturate(1.22) contrast(1.08)' },
  { id: 'glow', nameEn: 'Bloom Glow', nameZh: '柔光辉光', category: 'optics', defaultIntensity: 0.5, defaultParams: { threshold: 0.68, radius: 18 }, cssPreviewFilter: 'brightness(1.12) contrast(0.96) saturate(1.1)' },
  { id: 'glitch', nameEn: 'Digital Glitch', nameZh: '数字故障', category: 'stylize', defaultIntensity: 0.5, defaultParams: { slices: 12, jitter: 0.03 }, cssPreviewFilter: 'hue-rotate(-14deg) contrast(1.24) saturate(1.25)' },
  { id: 'rgb_split', nameEn: 'RGB Split', nameZh: 'RGB 色散', category: 'stylize', defaultIntensity: 0.45, defaultParams: { offset: 0.012, angle: 0 }, cssPreviewFilter: 'saturate(1.3) contrast(1.1)' },
  { id: 'light_leak', nameEn: 'Light Leak', nameZh: '胶片漏光', category: 'film', defaultIntensity: 0.5, defaultParams: { warmth: 0.75, spread: 0.45 }, cssPreviewFilter: 'sepia(0.28) brightness(1.14) saturate(1.25)' },
  { id: 'film_grain', nameEn: 'Film Grain', nameZh: '胶片颗粒', category: 'film', defaultIntensity: 0.35, defaultParams: { size: 1.4, roughness: 0.5 }, cssPreviewFilter: 'contrast(1.06) sepia(0.08)' },
  { id: 'vignette', nameEn: 'Vignette', nameZh: '暗角压边', category: 'optics', defaultIntensity: 0.55, defaultParams: { radius: 0.65, softness: 0.4 }, cssPreviewFilter: 'brightness(0.9) contrast(1.14)' },
  { id: 'duotone', nameEn: 'Duotone', nameZh: '双色调', category: 'stylize', defaultIntensity: 0.75, defaultParams: { hueShadow: 215, hueHighlight: 36 }, cssPreviewFilter: 'grayscale(1) sepia(0.55) hue-rotate(175deg) saturate(1.8)' },
  { id: 'fisheye', nameEn: 'Fisheye Lens', nameZh: '鱼眼畸变', category: 'optics', defaultIntensity: 0.5, defaultParams: { curvature: 0.45 }, cssPreviewFilter: 'contrast(1.05)' },
  { id: 'clarity', nameEn: 'Midtone Clarity', nameZh: '局部清晰度', category: 'optics', defaultIntensity: 0.45, defaultParams: { radius: 14 }, cssPreviewFilter: 'contrast(1.22) saturate(1.08)' },
  { id: 'posterize', nameEn: 'Posterize', nameZh: '色调分离', category: 'stylize', defaultIntensity: 0.55, defaultParams: { levels: 6 }, cssPreviewFilter: 'contrast(1.42) saturate(1.28)' },
  { id: 'halation', nameEn: 'Film Halation', nameZh: '红晕光晕', category: 'film', defaultIntensity: 0.5, defaultParams: { threshold: 0.78, spread: 16 }, cssPreviewFilter: 'sepia(0.18) saturate(1.2) brightness(1.06)' },
  { id: 'sharpen', nameEn: 'Unsharp Mask', nameZh: '智能锐化', category: 'optics', defaultIntensity: 0.4, defaultParams: { radius: 1.2 }, cssPreviewFilter: 'contrast(1.16)' },
  // 18..43 Wave 3 Phase C (Kinetic, Retro, Optics, Stylized)
  { id: 'impact_shake', nameEn: 'Impact Shake', nameZh: '强力冲击震动', category: 'kinetic', defaultIntensity: 0.65, defaultParams: { frequency: 2.8, amplitude: 0.025 }, cssPreviewFilter: 'contrast(1.16) saturate(1.12)' },
  { id: 'camera_zoom_pulse', nameEn: 'Zoom Pulse', nameZh: '节拍呼吸缩放', category: 'kinetic', defaultIntensity: 0.55, defaultParams: { speed: 2.2 }, cssPreviewFilter: 'brightness(1.08) contrast(1.08)' },
  { id: 'earthquake', nameEn: 'Earthquake', nameZh: '剧烈地震抖动', category: 'kinetic', defaultIntensity: 0.6, cssPreviewFilter: 'contrast(1.2) brightness(0.96)' },
  { id: 'speed_lines', nameEn: 'Speed Lines', nameZh: '动漫高速线', category: 'kinetic', defaultIntensity: 0.6, cssPreviewFilter: 'contrast(1.26) brightness(1.08)' },
  { id: 'vhs_tape', nameEn: 'VHS Tape', nameZh: 'VHS 录像带', category: 'retro', defaultIntensity: 0.6, cssPreviewFilter: 'sepia(0.18) hue-rotate(-10deg) saturate(1.24) contrast(1.12)' },
  { id: 'crt_scanlines', nameEn: 'CRT Scanlines', nameZh: 'CRT 扫描线', category: 'retro', defaultIntensity: 0.55, defaultParams: { scanlines: 240 }, cssPreviewFilter: 'contrast(1.22) brightness(0.94)' },
  { id: 'old_film', nameEn: '16mm Old Film', nameZh: '16mm 老电影', category: 'retro', defaultIntensity: 0.6, cssPreviewFilter: 'sepia(0.45) contrast(1.18) brightness(0.92)' },
  { id: 'sepia_vintage', nameEn: 'Sepia Vintage', nameZh: '怀旧褐调', category: 'retro', defaultIntensity: 0.65, cssPreviewFilter: 'sepia(0.75) contrast(1.08)' },
  { id: 'polaroid_fade', nameEn: 'Polaroid Fade', nameZh: '宝丽来褪黑', category: 'retro', defaultIntensity: 0.6, cssPreviewFilter: 'sepia(0.22) contrast(0.92) brightness(1.08) saturate(0.88)' },
  { id: 'bad_tv', nameEn: 'Bad TV Signal', nameZh: '恶劣电视雪花', category: 'retro', defaultIntensity: 0.6, cssPreviewFilter: 'contrast(1.32) hue-rotate(8deg) saturate(0.8)' },
  { id: 'chromatic_pulse', nameEn: 'Chromatic Pulse', nameZh: '径向色散脉冲', category: 'kinetic', defaultIntensity: 0.55, cssPreviewFilter: 'saturate(1.36) contrast(1.14)' },
  { id: 'radial_blur', nameEn: 'Radial Blur', nameZh: '径向冲焦模糊', category: 'blur', defaultIntensity: 0.5, cssPreviewFilter: 'blur(2.5px) contrast(1.06)' },
  { id: 'directional_blur', nameEn: 'Directional Blur', nameZh: '方向运动模糊', category: 'blur', defaultIntensity: 0.5, defaultParams: { angle: 25 }, cssPreviewFilter: 'blur(2px) brightness(1.04)' },
  { id: 'prism_refraction', nameEn: 'Prism Split', nameZh: '三棱镜折射', category: 'optics', defaultIntensity: 0.55, cssPreviewFilter: 'saturate(1.42) contrast(1.12)' },
  { id: 'anamorphic_flare', nameEn: 'Anamorphic Flare', nameZh: '宽银幕炫光', category: 'optics', defaultIntensity: 0.6, cssPreviewFilter: 'hue-rotate(12deg) brightness(1.16) contrast(1.12)' },
  { id: 'dreamy_soft', nameEn: 'Dreamy Orton', nameZh: '梦幻柔焦', category: 'optics', defaultIntensity: 0.55, cssPreviewFilter: 'blur(1.2px) brightness(1.18) saturate(1.12)' },
  { id: 'lens_vignette_warm', nameEn: 'Warm Vignette', nameZh: '暖色镜头暗角', category: 'film', defaultIntensity: 0.55, cssPreviewFilter: 'sepia(0.24) brightness(0.94) contrast(1.14)' },
  { id: 'mirror_kaleidoscope', nameEn: 'Kaleidoscope', nameZh: '万花筒镜像', category: 'stylize', defaultIntensity: 0.7, defaultParams: { segments: 6 }, cssPreviewFilter: 'hue-rotate(18deg) saturate(1.28) contrast(1.14)' },
  { id: 'pixel_art', nameEn: 'Pixel Art 16-bit', nameZh: '复古像素风', category: 'stylize', defaultIntensity: 0.65, cssPreviewFilter: 'contrast(1.36) saturate(1.32)' },
  { id: 'halftone_dots', nameEn: 'Halftone Print', nameZh: '印刷网点波普', category: 'stylize', defaultIntensity: 0.65, defaultParams: { dots: 42 }, cssPreviewFilter: 'contrast(1.42) grayscale(0.25)' },
  { id: 'sketch_edges', nameEn: 'Pencil Sketch', nameZh: '铅笔素描线稿', category: 'stylize', defaultIntensity: 0.7, cssPreviewFilter: 'grayscale(1) contrast(1.75) brightness(1.24)' },
  { id: 'thermal_vision', nameEn: 'Thermal IR', nameZh: '红外热成像', category: 'stylize', defaultIntensity: 0.75, cssPreviewFilter: 'hue-rotate(155deg) saturate(2.2) contrast(1.35)' },
  { id: 'night_vision', nameEn: 'Night Vision', nameZh: '战术夜视仪', category: 'stylize', defaultIntensity: 0.75, cssPreviewFilter: 'sepia(1) hue-rotate(68deg) saturate(2.4) contrast(1.22)' },
  { id: 'neon_edges', nameEn: 'Neon Outlines', nameZh: '霓虹边缘发光', category: 'stylize', defaultIntensity: 0.75, cssPreviewFilter: 'invert(0.82) saturate(2.4) contrast(1.45)' },
  { id: 'emboss', nameEn: '3D Relief Emboss', nameZh: '立体浮雕', category: 'stylize', defaultIntensity: 0.65, cssPreviewFilter: 'grayscale(0.85) contrast(1.65)' },
  { id: 'solarize', nameEn: 'Darkroom Solarize', nameZh: '暗房曝光反转', category: 'stylize', defaultIntensity: 0.65, cssPreviewFilter: 'invert(0.75) contrast(1.38) saturate(1.35)' }
] as const

export const FX_PRESET_MAP: Readonly<Record<string, FxPresetDef>> = Object.fromEntries(
  FX_PRESETS.map((item) => [item.id, item])
)

export type Wave2TransitionKind =
  | 'dissolve'
  | 'dipToBlack'
  | 'wipe'
  | 'whipPanLeft'
  | 'whipPanRight'
  | 'anticipationZoom'
  | 'impactShake'
  | 'rackFocus'
  | 'burnDissolve'
  | 'pageCurl'
  | 'glitchCut'
  | 'flashWhite'
  | 'zoomBlur'
  | 'slideLeft'
  | 'slideUp'
  | 'irisCircle'
  | 'wipeRight'
  | 'wipeUp'
  | 'wipeDown'
  | 'diagonalWipe'
  | 'slideRight'
  | 'slideDown'
  | 'zoomOut'
  | 'spinBlur'
  | 'crossZoom'
  | 'lightLeakCut'
  | 'lumaFade'
  | 'pixelateCut'
  | 'splitHorizontal'
  | 'splitVertical'
  | 'diamondIris'
  | 'rgbGlitchCut'

export interface TransitionPresetDef {
  id: Wave2TransitionKind
  snakeId: string
  nameEn: string
  nameZh: string
  category: 'classic' | 'kinetic' | 'optical' | 'geometric'
  defaultDuration: number
  accent: string
}

export const TRANSITION_PRESETS: readonly TransitionPresetDef[] = [
  { id: 'dissolve', snakeId: 'dissolve', nameEn: 'Cross Dissolve', nameZh: '交叉叠化', category: 'classic', defaultDuration: 0.5, accent: '#6fa8ff' },
  { id: 'dipToBlack', snakeId: 'dip_to_black', nameEn: 'Dip to Black', nameZh: '黑场过渡', category: 'classic', defaultDuration: 0.6, accent: '#64748b' },
  { id: 'wipe', snakeId: 'wipe', nameEn: 'Linear Wipe', nameZh: '线性擦除', category: 'geometric', defaultDuration: 0.45, accent: '#38bdf8' },
  { id: 'whipPanLeft', snakeId: 'whip_pan_left', nameEn: 'Whip Pan Left', nameZh: '向左甩镜', category: 'kinetic', defaultDuration: 0.35, accent: '#f97316' },
  { id: 'whipPanRight', snakeId: 'whip_pan_right', nameEn: 'Whip Pan Right', nameZh: '向右甩镜', category: 'kinetic', defaultDuration: 0.35, accent: '#fb923c' },
  { id: 'anticipationZoom', snakeId: 'anticipation_zoom', nameEn: 'Anticipation Zoom', nameZh: '预备冲焦缩放', category: 'kinetic', defaultDuration: 0.45, accent: '#a855f7' },
  { id: 'impactShake', snakeId: 'impact_shake', nameEn: 'Impact Shake', nameZh: '冲击震颤切', category: 'kinetic', defaultDuration: 0.3, accent: '#ef4444' },
  { id: 'rackFocus', snakeId: 'rack_focus', nameEn: 'Rack Focus', nameZh: '焦点虚实切换', category: 'optical', defaultDuration: 0.55, accent: '#22d3ee' },
  { id: 'burnDissolve', snakeId: 'burn_dissolve', nameEn: 'Film Burn', nameZh: '胶片灼烧叠化', category: 'optical', defaultDuration: 0.6, accent: '#f59e0b' },
  { id: 'pageCurl', snakeId: 'page_curl', nameEn: 'Page Curl', nameZh: '立体翻页', category: 'geometric', defaultDuration: 0.65, accent: '#10b981' },
  { id: 'glitchCut', snakeId: 'glitch_cut', nameEn: 'Glitch Cut', nameZh: '故障闪切', category: 'kinetic', defaultDuration: 0.28, accent: '#ec4899' },
  { id: 'flashWhite', snakeId: 'flash_white', nameEn: 'Flash White', nameZh: '闪白过渡', category: 'optical', defaultDuration: 0.35, accent: '#f8fafc' },
  { id: 'zoomBlur', snakeId: 'zoom_blur', nameEn: 'Zoom Blur', nameZh: '径向冲焦模糊', category: 'optical', defaultDuration: 0.4, accent: '#818cf8' },
  { id: 'slideLeft', snakeId: 'slide_left', nameEn: 'Slide Left', nameZh: '向左推入', category: 'geometric', defaultDuration: 0.4, accent: '#14b8a6' },
  { id: 'slideUp', snakeId: 'slide_up', nameEn: 'Slide Up', nameZh: '向上推入', category: 'geometric', defaultDuration: 0.4, accent: '#2dd4bf' },
  { id: 'irisCircle', snakeId: 'iris_circle', nameEn: 'Iris Circle', nameZh: '圆形光圈开合', category: 'geometric', defaultDuration: 0.55, accent: '#eab308' },
  // Wave 3 Phase C (16 new transitions -> 32 total)
  { id: 'wipeRight', snakeId: 'wipe_right', nameEn: 'Wipe Right', nameZh: '向右擦除', category: 'geometric', defaultDuration: 0.45, accent: '#0ea5e9' },
  { id: 'wipeUp', snakeId: 'wipe_up', nameEn: 'Wipe Up', nameZh: '向上擦除', category: 'geometric', defaultDuration: 0.45, accent: '#38bdf8' },
  { id: 'wipeDown', snakeId: 'wipe_down', nameEn: 'Wipe Down', nameZh: '向下擦除', category: 'geometric', defaultDuration: 0.45, accent: '#0284c7' },
  { id: 'diagonalWipe', snakeId: 'diagonal_wipe', nameEn: 'Diagonal Wipe', nameZh: '斜角对角擦除', category: 'geometric', defaultDuration: 0.5, accent: '#06b6d4' },
  { id: 'slideRight', snakeId: 'slide_right', nameEn: 'Slide Right', nameZh: '向右推入', category: 'kinetic', defaultDuration: 0.4, accent: '#14b8a6' },
  { id: 'slideDown', snakeId: 'slide_down', nameEn: 'Slide Down', nameZh: '向下推入', category: 'kinetic', defaultDuration: 0.4, accent: '#2dd4bf' },
  { id: 'zoomOut', snakeId: 'zoom_out', nameEn: 'Zoom Out Cut', nameZh: '拉远转场', category: 'kinetic', defaultDuration: 0.42, accent: '#8b5cf6' },
  { id: 'spinBlur', snakeId: 'spin_blur', nameEn: 'Spin Swirl Blur', nameZh: '旋转甩镜模糊', category: 'kinetic', defaultDuration: 0.45, accent: '#c084fc' },
  { id: 'crossZoom', snakeId: 'cross_zoom', nameEn: 'Cross Zoom', nameZh: '穿透冲焦', category: 'optical', defaultDuration: 0.45, accent: '#a855f7' },
  { id: 'lightLeakCut', snakeId: 'light_leak_cut', nameEn: 'Light Leak Cut', nameZh: '漏光闪切', category: 'optical', defaultDuration: 0.55, accent: '#fb923c' },
  { id: 'lumaFade', snakeId: 'luma_fade', nameEn: 'Luma Wipe Fade', nameZh: '亮度渐融', category: 'optical', defaultDuration: 0.6, accent: '#fbbf24' },
  { id: 'pixelateCut', snakeId: 'pixelate_cut', nameEn: 'Pixelate Cut', nameZh: '像素马赛克切', category: 'kinetic', defaultDuration: 0.4, accent: '#22d3ee' },
  { id: 'splitHorizontal', snakeId: 'split_horizontal', nameEn: 'Split Horizontal', nameZh: '上下开门', category: 'geometric', defaultDuration: 0.5, accent: '#34d399' },
  { id: 'splitVertical', snakeId: 'split_vertical', nameEn: 'Split Vertical', nameZh: '幕布双开', category: 'geometric', defaultDuration: 0.5, accent: '#4ade80' },
  { id: 'diamondIris', snakeId: 'diamond_iris', nameEn: 'Diamond Iris', nameZh: '菱形几何光圈', category: 'geometric', defaultDuration: 0.55, accent: '#facc15' },
  { id: 'rgbGlitchCut', snakeId: 'rgb_glitch_cut', nameEn: 'RGB Glitch Cut', nameZh: 'RGB 色散闪切', category: 'kinetic', defaultDuration: 0.32, accent: '#f43f5e' }
] as const

const TRANSITION_ALIAS_MAP: Readonly<Record<string, Wave2TransitionKind>> = Object.fromEntries(
  TRANSITION_PRESETS.flatMap((t) => [
    [t.id.toLowerCase(), t.id],
    [t.snakeId.toLowerCase(), t.id]
  ])
)

export function normalizeTransitionKind(raw: unknown): Wave2TransitionKind {
  const key = String(raw || '').trim().toLowerCase()
  return TRANSITION_ALIAS_MAP[key] ?? 'dissolve'
}

export interface FilmLookPresetDef {
  id: string
  nameZh: string
  group: 'classic' | 'film_stock' | 'cinema' | 'mono_retro'
  cssPreviewFilter: string
  swatch: [string, string, string]
}

/** 36 official built-in looks (14 baseline + 22 Wave 3 Phase C cinema/film stocks). */
export const FILM_LOOK_PRESETS: readonly FilmLookPresetDef[] = [
  { id: 'Warm film', nameZh: '暖调胶片', group: 'classic', cssPreviewFilter: 'sepia(0.18) saturate(1.12) contrast(1.04)', swatch: ['#38261d', '#b8764a', '#f2d3a8'] },
  { id: 'Golden hour', nameZh: '黄金时刻', group: 'classic', cssPreviewFilter: 'sepia(0.24) saturate(1.24) brightness(1.04)', swatch: ['#402514', '#d68232', '#ffdf9c'] },
  { id: 'Film print', nameZh: '2383 印片', group: 'classic', cssPreviewFilter: 'contrast(1.14) saturate(1.08) sepia(0.08)', swatch: ['#18232c', '#827b69', '#eadfca'] },
  { id: 'Teal and orange', nameZh: '青橙电影', group: 'classic', cssPreviewFilter: 'contrast(1.12) saturate(1.18) hue-rotate(-6deg)', swatch: ['#113644', '#2e7d82', '#e08245'] },
  { id: 'Pastel', nameZh: '粉彩柔调', group: 'classic', cssPreviewFilter: 'brightness(1.06) contrast(0.92) saturate(0.88)', swatch: ['#4b4453', '#b89db8', '#f2e2dc'] },
  { id: 'Bleach bypass', nameZh: '漂白跳过', group: 'classic', cssPreviewFilter: 'saturate(0.45) contrast(1.32) brightness(0.98)', swatch: ['#14171a', '#646b73', '#d6dce2'] },
  { id: 'Mono', nameZh: '黑白单色', group: 'mono_retro', cssPreviewFilter: 'grayscale(1) contrast(1.16)', swatch: ['#111111', '#777777', '#eeeeee'] },
  { id: 'Cool night', nameZh: '冷调夜景', group: 'classic', cssPreviewFilter: 'hue-rotate(12deg) saturate(0.95) brightness(0.94) contrast(1.08)', swatch: ['#101c30', '#315880', '#9ec5e6'] },
  { id: 'Classic Chrome', nameZh: '经典正片 CC', group: 'film_stock', cssPreviewFilter: 'saturate(0.76) contrast(1.12) sepia(0.1)', swatch: ['#1f292e', '#76827c', '#ddd8cc'] },
  { id: 'Portra 400', nameZh: '柯达 Portra 400', group: 'film_stock', cssPreviewFilter: 'sepia(0.12) saturate(1.06) brightness(1.04) contrast(0.98)', swatch: ['#3c2e28', '#c79b83', '#f5e4d2'] },
  { id: 'Velvia 50', nameZh: '富士 Velvia 50', group: 'film_stock', cssPreviewFilter: 'saturate(1.42) contrast(1.16)', swatch: ['#153028', '#2a8f63', '#e06253'] },
  { id: 'Ricoh GR', nameZh: '理光 GR 正片', group: 'film_stock', cssPreviewFilter: 'contrast(1.24) saturate(1.12) brightness(0.96)', swatch: ['#161b20', '#4f5d6b', '#d9cbb8'] },
  { id: 'Kodak Gold 200', nameZh: '柯达金 200', group: 'film_stock', cssPreviewFilter: 'sepia(0.22) saturate(1.22) brightness(1.03)', swatch: ['#3d2914', '#cc9635', '#f7de9c'] },
  { id: 'CineStill 800T', nameZh: 'CineStill 800T 钨丝', group: 'film_stock', cssPreviewFilter: 'hue-rotate(8deg) contrast(1.15) saturate(1.18)', swatch: ['#112536', '#2e7285', '#ef6351'] },
  // 15..36 Wave 3 Phase C
  { id: 'Fuji Eterna', nameZh: '富士 Eterna 电影', group: 'film_stock', cssPreviewFilter: 'saturate(0.84) contrast(0.95) brightness(1.02)', swatch: ['#1d2829', '#6d827e', '#dad6cb'] },
  { id: 'Kodak 2383', nameZh: '柯达 2383 院线', group: 'film_stock', cssPreviewFilter: 'contrast(1.22) saturate(1.14) sepia(0.1)', swatch: ['#11232d', '#49736b', '#eed9b6'] },
  { id: 'Kodak Vision3 500T', nameZh: '柯达 500T 夜戏', group: 'film_stock', cssPreviewFilter: 'hue-rotate(10deg) contrast(1.12) saturate(0.96)', swatch: ['#122238', '#416987', '#ebd3b7'] },
  { id: 'Agfa Vista 400', nameZh: '爱克发 Vista 400', group: 'film_stock', cssPreviewFilter: 'saturate(1.24) contrast(1.12) sepia(0.08)', swatch: ['#2c1c28', '#c45b68', '#f5d8b2'] },
  { id: 'Ilford HP5', nameZh: '伊尔福 HP5 黑白', group: 'mono_retro', cssPreviewFilter: 'grayscale(1) contrast(1.2) brightness(1.02)', swatch: ['#181818', '#787878', '#e8e8e8'] },
  { id: 'Tri-X 400', nameZh: '柯达 Tri-X 硬朗黑白', group: 'mono_retro', cssPreviewFilter: 'grayscale(1) contrast(1.38)', swatch: ['#0a0a0a', '#646464', '#f2f2f2'] },
  { id: 'Fujicolor Pro 400H', nameZh: '富士 400H 日系空气', group: 'film_stock', cssPreviewFilter: 'brightness(1.08) saturate(0.92) hue-rotate(-4deg)', swatch: ['#293836', '#7eb0a5', '#f2ede4'] },
  { id: 'Cyberpunk Neon', nameZh: '赛博霓虹夜景', group: 'cinema', cssPreviewFilter: 'saturate(1.42) contrast(1.24) hue-rotate(-14deg)', swatch: ['#14123a', '#d92882', '#3de8ff'] },
  { id: 'Tokyo Night', nameZh: '东京蓝调夜幕', group: 'cinema', cssPreviewFilter: 'hue-rotate(18deg) saturate(1.16) contrast(1.16) brightness(0.94)', swatch: ['#0b1933', '#2d5ea6', '#d6b4fc'] },
  { id: 'Nordic Frost', nameZh: '北欧冷冽霜雾', group: 'cinema', cssPreviewFilter: 'saturate(0.72) hue-rotate(14deg) brightness(1.04)', swatch: ['#1b2a38', '#68879c', '#ddeaf2'] },
  { id: 'Desert Dune', nameZh: '沙丘金沙电影', group: 'cinema', cssPreviewFilter: 'sepia(0.32) saturate(1.18) contrast(1.12)', swatch: ['#3b2410', '#c77f3c', '#f6dbb0'] },
  { id: 'Emerald Forest', nameZh: '幽暗森林祖母绿', group: 'cinema', cssPreviewFilter: 'hue-rotate(-18deg) saturate(1.1) contrast(1.14) brightness(0.95)', swatch: ['#0d261d', '#2b7355', '#b9dbc5'] },
  { id: 'Sunset Amber', nameZh: '日落琥珀金光', group: 'cinema', cssPreviewFilter: 'sepia(0.35) saturate(1.32) contrast(1.08)', swatch: ['#451f10', '#e3772b', '#ffe0a3'] },
  { id: 'Vintage 70s', nameZh: '70年代暖褪复古', group: 'mono_retro', cssPreviewFilter: 'sepia(0.38) contrast(0.94) saturate(0.86) brightness(1.03)', swatch: ['#3d2e1b', '#a6824e', '#ebd8b5'] },
  { id: 'Moody Matte', nameZh: '暗调哑光灰阶', group: 'mono_retro', cssPreviewFilter: 'saturate(0.74) contrast(1.08) brightness(0.92)', swatch: ['#1a1d21', '#5a6069', '#c7ccd4'] },
  { id: 'Clean Commercial', nameZh: '通透商业广告', group: 'classic', cssPreviewFilter: 'brightness(1.06) contrast(1.08) saturate(1.14)', swatch: ['#242c36', '#5685b8', '#f7fafc'] },
  { id: 'High Key Airy', nameZh: '高调通透奶油白', group: 'classic', cssPreviewFilter: 'brightness(1.16) contrast(0.9) saturate(0.92)', swatch: ['#4a4640', '#c4bcb0', '#faf6f0'] },
  { id: 'Noir Contrast', nameZh: '黑色电影高反差', group: 'mono_retro', cssPreviewFilter: 'grayscale(1) contrast(1.48) brightness(0.92)', swatch: ['#050505', '#4f4f4f', '#ffffff'] },
  { id: 'Hong Kong 90s', nameZh: '90年代港风青绿', group: 'cinema', cssPreviewFilter: 'hue-rotate(-14deg) contrast(1.16) saturate(1.12) sepia(0.1)', swatch: ['#0e2924', '#39806e', '#e8b976'] },
  { id: 'Cyber Mint', nameZh: '薄荷冰青赛博', group: 'cinema', cssPreviewFilter: 'hue-rotate(-10deg) saturate(1.2) contrast(1.18)', swatch: ['#0e2b30', '#299e98', '#a1f2e6'] },
  { id: 'Rose Cinema', nameZh: '玫瑰胶片柔粉', group: 'cinema', cssPreviewFilter: 'sepia(0.14) hue-rotate(-24deg) saturate(1.12) contrast(1.06)', swatch: ['#381c2b', '#b85c80', '#f5d0de'] },
  { id: 'Autumn Copper', nameZh: '深秋铜锈橙红', group: 'cinema', cssPreviewFilter: 'sepia(0.28) saturate(1.22) contrast(1.14)', swatch: ['#361b12', '#bd582b', '#f2cca0'] }
] as const

export const BUILTIN_LOOK_NAMES: readonly string[] = FILM_LOOK_PRESETS.map((l) => l.id)

export type CaptionMotionKind = 'none' | 'color_only' | 'fade_up' | 'pop' | 'word_pop' | 'karaoke_pulse'
export type CaptionAnchorKind =
  | 'top_left'
  | 'top_center'
  | 'top_right'
  | 'middle_left'
  | 'center'
  | 'middle_right'
  | 'bottom_left'
  | 'bottom_center'
  | 'bottom_right'

export interface CaptionPresetRGBA {
  r: number
  g: number
  b: number
  a: number
}

export interface CaptionStylePresetDef {
  id: string
  nameEn: string
  nameZh: string
  size: number
  y: number
  highlight: boolean
  textColor: CaptionPresetRGBA
  highlightColor: CaptionPresetRGBA
  outline: boolean
  outlineWidth: number
  outlineColor: CaptionPresetRGBA
  pillBg: boolean
  pillColor: CaptionPresetRGBA
  pillRadius: number
  motion: CaptionMotionKind
  anchor: CaptionAnchorKind
  fontName?: string
  fontWeight?: number
  letterSpacing?: number
  previewBg: string
  previewText: string
  previewAccent: string
}

export const CAPTION_STYLE_PRESETS: readonly CaptionStylePresetDef[] = [
  { id: 'default', nameEn: 'Clean Studio', nameZh: '默认清透', size: 64, y: 0.78, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.88, b: 0.25, a: 1 }, outline: true, outlineWidth: 5, outlineColor: { r: 0, g: 0, b: 0, a: 1 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.65 }, pillRadius: 12, motion: 'none', anchor: 'bottom_center', previewBg: '#1c2026', previewText: '#ffffff', previewAccent: '#ffe040' },
  { id: 'netflix', nameEn: 'Netflix Cinema', nameZh: '网飞影院', size: 56, y: 0.86, highlight: false, textColor: { r: 0.96, g: 0.96, b: 0.96, a: 1 }, highlightColor: { r: 1, g: 0.9, b: 0.4, a: 1 }, outline: true, outlineWidth: 4, outlineColor: { r: 0, g: 0, b: 0, a: 0.95 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.5 }, pillRadius: 4, motion: 'fade_up', anchor: 'bottom_center', previewBg: '#141414', previewText: '#f5f5f5', previewAccent: '#e50914' },
  { id: 'black_bar', nameEn: 'Black Bar Box', nameZh: '黑条字幕框', size: 58, y: 0.84, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 0.98, g: 0.84, b: 0.24, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 1 }, pillBg: true, pillColor: { r: 0.04, g: 0.04, b: 0.05, a: 0.82 }, pillRadius: 8, motion: 'fade_up', anchor: 'bottom_center', previewBg: '#0a0a0c', previewText: '#ffffff', previewAccent: '#fad63d' },
  { id: 'bili', nameEn: 'Bili Highlight', nameZh: 'B站高能黄边', size: 66, y: 0.82, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.45, b: 0.65, a: 1 }, outline: true, outlineWidth: 7, outlineColor: { r: 0.12, g: 0.1, b: 0.16, a: 1 }, pillBg: false, pillColor: { r: 0.98, g: 0.44, b: 0.6, a: 0.85 }, pillRadius: 14, motion: 'word_pop', anchor: 'bottom_center', previewBg: '#231926', previewText: '#ffffff', previewAccent: '#fb7299' },
  { id: 'tiktok_pop', nameEn: 'TikTok Pop', nameZh: '抖音弹跳爆款', size: 74, y: 0.72, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.92, b: 0.18, a: 1 }, outline: true, outlineWidth: 8, outlineColor: { r: 0, g: 0, b: 0, a: 1 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.7 }, pillRadius: 16, motion: 'karaoke_pulse', anchor: 'bottom_center', previewBg: '#121318', previewText: '#ffffff', previewAccent: '#ffeb2e' },
  { id: 'story_clean', nameEn: 'Story Clean', nameZh: 'INS 干净胶囊', size: 54, y: 0.78, highlight: false, textColor: { r: 0.08, g: 0.09, b: 0.11, a: 1 }, highlightColor: { r: 0.15, g: 0.45, b: 0.95, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.98, g: 0.98, b: 0.99, a: 0.92 }, pillRadius: 14, motion: 'pop', anchor: 'bottom_center', previewBg: '#f6f7f9', previewText: '#14171c', previewAccent: '#2563eb' },
  { id: 'bold_outline', nameEn: 'Bold Impact', nameZh: '粗黑描边冲击', size: 78, y: 0.74, highlight: true, textColor: { r: 1, g: 0.96, b: 0.85, a: 1 }, highlightColor: { r: 1, g: 0.36, b: 0.22, a: 1 }, outline: true, outlineWidth: 10, outlineColor: { r: 0, g: 0, b: 0, a: 1 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.7 }, pillRadius: 10, motion: 'pop', anchor: 'bottom_center', previewBg: '#1d1514', previewText: '#fff5d9', previewAccent: '#ff5c38' },
  { id: 'bubble_pill', nameEn: 'Bubble Pill', nameZh: '高饱和药丸', size: 60, y: 0.76, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.95, b: 0.45, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.18, g: 0.44, b: 0.96, a: 0.92 }, pillRadius: 24, motion: 'word_pop', anchor: 'bottom_center', previewBg: '#2e70f5', previewText: '#ffffff', previewAccent: '#fff273' },
  { id: 'neon_glow', nameEn: 'Neon Glow', nameZh: '霓虹赛博发光', size: 68, y: 0.76, highlight: true, textColor: { r: 0.92, g: 1, b: 1, a: 1 }, highlightColor: { r: 0.98, g: 0.28, b: 0.76, a: 1 }, outline: true, outlineWidth: 6, outlineColor: { r: 0.08, g: 0.55, b: 0.72, a: 0.95 }, pillBg: false, pillColor: { r: 0.05, g: 0.07, b: 0.14, a: 0.7 }, pillRadius: 12, motion: 'karaoke_pulse', anchor: 'bottom_center', previewBg: '#0b1020', previewText: '#eaffff', previewAccent: '#fa47c2' },
  { id: 'cinema_gold', nameEn: 'Cinema Gold', nameZh: '电影鎏金字幕', size: 58, y: 0.85, highlight: false, textColor: { r: 0.96, g: 0.84, b: 0.56, a: 1 }, highlightColor: { r: 1, g: 0.93, b: 0.72, a: 1 }, outline: true, outlineWidth: 4, outlineColor: { r: 0.12, g: 0.08, b: 0.02, a: 0.92 }, pillBg: false, pillColor: { r: 0.1, g: 0.08, b: 0.04, a: 0.6 }, pillRadius: 6, motion: 'fade_up', anchor: 'bottom_center', previewBg: '#1c170d', previewText: '#f5d68f', previewAccent: '#ffedb8' },
  { id: 'vlog_cream', nameEn: 'Vlog Cream', nameZh: '奶油生活 Vlog', size: 56, y: 0.8, highlight: true, textColor: { r: 0.25, g: 0.2, b: 0.16, a: 1 }, highlightColor: { r: 0.82, g: 0.42, b: 0.22, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.97, g: 0.94, b: 0.88, a: 0.92 }, pillRadius: 18, motion: 'fade_up', anchor: 'bottom_center', previewBg: '#f7f0e0', previewText: '#403329', previewAccent: '#d16b38' },
  { id: 'podcast_box', nameEn: 'Podcast Box', nameZh: '播客访谈卡片', size: 58, y: 0.82, highlight: true, textColor: { r: 0.95, g: 0.97, b: 1, a: 1 }, highlightColor: { r: 0.32, g: 0.86, b: 0.65, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.09, g: 0.12, b: 0.18, a: 0.88 }, pillRadius: 12, motion: 'word_pop', anchor: 'bottom_center', previewBg: '#171f2e', previewText: '#f2f7ff', previewAccent: '#52dba6' },
  { id: 'news_ticker', nameEn: 'News Broadcast', nameZh: '新闻播报条', size: 54, y: 0.86, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.82, b: 0.2, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.72, g: 0.09, b: 0.12, a: 0.92 }, pillRadius: 4, motion: 'fade_up', anchor: 'bottom_left', previewBg: '#b8171f', previewText: '#ffffff', previewAccent: '#ffd133' },
  { id: 'minimal_gray', nameEn: 'Minimal Slate', nameZh: '极简灰雾', size: 52, y: 0.84, highlight: false, textColor: { r: 0.9, g: 0.92, b: 0.95, a: 1 }, highlightColor: { r: 1, g: 1, b: 1, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.16, g: 0.18, b: 0.22, a: 0.72 }, pillRadius: 10, motion: 'none', anchor: 'bottom_center', previewBg: '#292e38', previewText: '#e6ebf2', previewAccent: '#ffffff' },
  { id: 'retro_arcade', nameEn: 'Retro Arcade', nameZh: '复古街机黄', size: 68, y: 0.76, highlight: true, textColor: { r: 1, g: 0.86, b: 0.18, a: 1 }, highlightColor: { r: 0.3, g: 0.96, b: 0.45, a: 1 }, outline: true, outlineWidth: 7, outlineColor: { r: 0.16, g: 0.06, b: 0.34, a: 1 }, pillBg: false, pillColor: { r: 0.1, g: 0.04, b: 0.2, a: 0.8 }, pillRadius: 6, motion: 'pop', anchor: 'bottom_center', previewBg: '#290f57', previewText: '#ffdb2e', previewAccent: '#4df573' },
  { id: 'pastel_soft', nameEn: 'Pastel Soft', nameZh: '马卡龙柔粉', size: 58, y: 0.78, highlight: true, textColor: { r: 0.26, g: 0.18, b: 0.28, a: 1 }, highlightColor: { r: 0.88, g: 0.34, b: 0.56, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.99, g: 0.9, b: 0.94, a: 0.92 }, pillRadius: 20, motion: 'word_pop', anchor: 'bottom_center', previewBg: '#fce6f0', previewText: '#422e47', previewAccent: '#e0578f' },
  { id: 'cyber_cyan', nameEn: 'Cyber Cyan', nameZh: '科技青光', size: 64, y: 0.78, highlight: true, textColor: { r: 0.86, g: 0.99, b: 1, a: 1 }, highlightColor: { r: 0.12, g: 0.92, b: 0.96, a: 1 }, outline: true, outlineWidth: 5, outlineColor: { r: 0.04, g: 0.14, b: 0.22, a: 1 }, pillBg: true, pillColor: { r: 0.04, g: 0.11, b: 0.18, a: 0.8 }, pillRadius: 10, motion: 'karaoke_pulse', anchor: 'bottom_center', previewBg: '#0a1c2e', previewText: '#dbfcff', previewAccent: '#1febf5' },
  { id: 'editorial_serif', nameEn: 'Editorial Serif', nameZh: '杂志高级感', size: 56, y: 0.84, highlight: false, textColor: { r: 0.98, g: 0.97, b: 0.94, a: 1 }, highlightColor: { r: 0.92, g: 0.76, b: 0.54, a: 1 }, outline: true, outlineWidth: 3, outlineColor: { r: 0.08, g: 0.07, b: 0.06, a: 0.85 }, pillBg: false, pillColor: { r: 0.08, g: 0.08, b: 0.08, a: 0.55 }, pillRadius: 4, motion: 'fade_up', anchor: 'bottom_center', previewBg: '#1c1a17', previewText: '#faf7f0', previewAccent: '#ebc28a' },
  { id: 'cinema_clean', nameEn: 'Cinema Clean', nameZh: '映画单行无框', size: 48, y: 0.885, highlight: false, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.84, b: 0.24, a: 1 }, outline: true, outlineWidth: 3.5, outlineColor: { r: 0.04, g: 0.05, b: 0.06, a: 0.9 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0 }, pillRadius: 0, motion: 'none', anchor: 'bottom_center', previewBg: '#11161d', previewText: '#ffffff', previewAccent: '#ffd63d' },
  { id: 'source_han_modern', nameEn: 'Source Han Modern', nameZh: '思源现代', size: 48, y: 0.9, highlight: false, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.88, b: 0.36, a: 1 }, outline: true, outlineWidth: 3, outlineColor: { r: 0, g: 0, b: 0, a: 1 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.7 }, pillRadius: 8, motion: 'none', anchor: 'bottom_center', fontName: 'Noto Sans SC', fontWeight: 500, letterSpacing: 0, previewBg: '#171b22', previewText: '#ffffff', previewAccent: '#ffdf5c' },
  { id: 'source_han_guofeng', nameEn: 'Source Han Guofeng', nameZh: '思源国风', size: 48, y: 0.89, highlight: false, textColor: { r: 0.98, g: 0.96, b: 0.91, a: 1 }, highlightColor: { r: 0.97, g: 0.84, b: 0.54, a: 1 }, outline: true, outlineWidth: 1.2, outlineColor: { r: 0.16, g: 0.12, b: 0.09, a: 0.9 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.68 }, pillRadius: 8, motion: 'fade_up', anchor: 'bottom_center', fontName: 'Noto Serif SC', fontWeight: 600, letterSpacing: 2, previewBg: '#211c17', previewText: '#f9efdc', previewAccent: '#eac07a' },
  { id: 'source_han_mv', nameEn: 'Source Han MV', nameZh: '思源歌词', size: 38, y: 0.86, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 0.94 }, highlightColor: { r: 1, g: 0.9, b: 0.56, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0 }, pillRadius: 0, motion: 'karaoke_pulse', anchor: 'bottom_center', fontName: 'Noto Serif SC', fontWeight: 500, letterSpacing: 10, previewBg: '#17191d', previewText: '#ffffff', previewAccent: '#ffe69a' },
  { id: 'source_han_tech', nameEn: 'Source Han Tech', nameZh: '思源科技', size: 46, y: 0.9, highlight: false, textColor: { r: 0.97, g: 0.98, b: 1, a: 1 }, highlightColor: { r: 0.36, g: 0.84, b: 1, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0, g: 0, b: 0, a: 0.7 }, pillRadius: 8, motion: 'none', anchor: 'bottom_center', fontName: 'Noto Sans SC', fontWeight: 500, letterSpacing: 0, previewBg: '#0c1720', previewText: '#f7faff', previewAccent: '#5bd6ff' },
  { id: 'creator_lower_third', nameEn: 'Creator Lower Third', nameZh: '创作者下三分之一', size: 58, y: 0.83, highlight: false, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 0.2, g: 0.82, b: 0.94, a: 1 }, outline: true, outlineWidth: 3, outlineColor: { r: 0.02, g: 0.04, b: 0.07, a: 0.9 }, pillBg: true, pillColor: { r: 0.03, g: 0.05, b: 0.09, a: 0.62 }, pillRadius: 6, motion: 'fade_up', anchor: 'bottom_left', fontWeight: 600, letterSpacing: 0, previewBg: '#111a27', previewText: '#ffffff', previewAccent: '#33d1ef' },
  { id: 'podcast_voice', nameEn: 'Podcast Voice', nameZh: '播客清亮人声', size: 60, y: 0.82, highlight: true, textColor: { r: 0.96, g: 0.98, b: 1, a: 1 }, highlightColor: { r: 0.36, g: 0.9, b: 0.68, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.13, g: 0.08, b: 0.22, a: 0.84 }, pillRadius: 12, motion: 'word_pop', anchor: 'bottom_center', fontWeight: 500, letterSpacing: 0, previewBg: '#20152e', previewText: '#f5f8ff', previewAccent: '#5ce5ad' },
  { id: 'lecture_board', nameEn: 'Lecture Board', nameZh: '课程板书', size: 62, y: 0.82, highlight: true, textColor: { r: 0.12, g: 0.14, b: 0.16, a: 1 }, highlightColor: { r: 0.12, g: 0.45, b: 0.86, a: 1 }, outline: false, outlineWidth: 0, outlineColor: { r: 0, g: 0, b: 0, a: 0 }, pillBg: true, pillColor: { r: 0.98, g: 0.96, b: 0.88, a: 0.94 }, pillRadius: 4, motion: 'fade_up', anchor: 'bottom_left', fontName: 'Noto Sans SC', fontWeight: 600, letterSpacing: 0, previewBg: '#f4efdf', previewText: '#20242a', previewAccent: '#1f73db' },
  { id: 'product_spotlight', nameEn: 'Product Spotlight', nameZh: '产品聚焦', size: 64, y: 0.78, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.58, b: 0.12, a: 1 }, outline: true, outlineWidth: 4, outlineColor: { r: 0.08, g: 0.04, b: 0.02, a: 0.9 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.6 }, pillRadius: 8, motion: 'pop', anchor: 'bottom_center', fontWeight: 700, letterSpacing: 0, previewBg: '#21130b', previewText: '#ffffff', previewAccent: '#ff9429' },
  { id: 'lyric_stage', nameEn: 'Lyric Stage', nameZh: '舞台歌词', size: 72, y: 0.74, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.86, b: 0.28, a: 1 }, outline: true, outlineWidth: 5, outlineColor: { r: 0, g: 0, b: 0, a: 0.95 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.5 }, pillRadius: 12, motion: 'karaoke_pulse', anchor: 'bottom_center', fontName: 'Noto Serif SC', fontWeight: 600, letterSpacing: 6, previewBg: '#161521', previewText: '#ffffff', previewAccent: '#ffdc47' },
  { id: 'documentary_lower', nameEn: 'Documentary Lower', nameZh: '纪录下三分之一', size: 50, y: 0.87, highlight: false, textColor: { r: 0.96, g: 0.91, b: 0.8, a: 1 }, highlightColor: { r: 0.92, g: 0.76, b: 0.48, a: 1 }, outline: true, outlineWidth: 3, outlineColor: { r: 0.12, g: 0.09, b: 0.05, a: 0.88 }, pillBg: false, pillColor: { r: 0.1, g: 0.07, b: 0.03, a: 0.6 }, pillRadius: 4, motion: 'fade_up', anchor: 'bottom_left', fontName: 'Noto Serif SC', fontWeight: 500, letterSpacing: 1, previewBg: '#241c14', previewText: '#f5e8cc', previewAccent: '#eac27a' },
  { id: 'live_commentary', nameEn: 'Live Commentary', nameZh: '实况解说', size: 66, y: 0.76, highlight: true, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 0.16, g: 0.88, b: 0.92, a: 1 }, outline: true, outlineWidth: 6, outlineColor: { r: 0, g: 0, b: 0, a: 0.95 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.65 }, pillRadius: 10, motion: 'word_pop', anchor: 'bottom_center', fontWeight: 800, letterSpacing: 0, previewBg: '#071d23', previewText: '#ffffff', previewAccent: '#29e0eb' },
  { id: 'minimal_subtitle', nameEn: 'Minimal Subtitle', nameZh: '极简字幕', size: 48, y: 0.88, highlight: false, textColor: { r: 0.96, g: 0.97, b: 1, a: 1 }, highlightColor: { r: 0.8, g: 0.84, b: 0.9, a: 1 }, outline: true, outlineWidth: 2, outlineColor: { r: 0, g: 0, b: 0, a: 0.88 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0.4 }, pillRadius: 0, motion: 'none', anchor: 'bottom_center', fontWeight: 400, letterSpacing: 0, previewBg: '#14181d', previewText: '#f5f7ff', previewAccent: '#ccd5e6' },
  { id: 'us_shorts_static', nameEn: 'US Shorts Static', nameZh: '欧美 Shorts 静稳', size: 64, y: 0.76, highlight: false, textColor: { r: 1, g: 1, b: 1, a: 1 }, highlightColor: { r: 1, g: 0.88, b: 0.22, a: 1 }, outline: true, outlineWidth: 7.5, outlineColor: { r: 0, g: 0, b: 0, a: 1 }, pillBg: false, pillColor: { r: 0, g: 0, b: 0, a: 0 }, pillRadius: 0, motion: 'none', anchor: 'bottom_center', fontWeight: 800, letterSpacing: 0, previewBg: '#10141a', previewText: '#ffffff', previewAccent: '#ffe038' }
] as const
export const CAPTION_MOTIONS: ReadonlyArray<{ id: CaptionMotionKind; nameEn: string; nameZh: string }> = [
  { id: 'none', nameEn: 'Static', nameZh: '无动效' }, { id: 'color_only', nameEn: 'Color Only (No Jump)', nameZh: '纯变色零跳动' },
  { id: 'fade_up', nameEn: 'Fade Up', nameZh: '渐显上浮' },
  { id: 'pop', nameEn: 'Pop In', nameZh: '弹性弹出' },
  { id: 'word_pop', nameEn: 'Word Pop', nameZh: '逐词弹跳' },
  { id: 'karaoke_pulse', nameEn: 'Karaoke Pulse', nameZh: '卡拉OK脉动' }
]

export const CAPTION_ANCHORS: ReadonlyArray<{
  id: CaptionAnchorKind
  labelEn: string
  labelZh: string
  defaultY: number
}> = [
  { id: 'top_left', labelEn: 'Top Left', labelZh: '左上', defaultY: 0.14 },
  { id: 'top_center', labelEn: 'Top Center', labelZh: '上中', defaultY: 0.14 },
  { id: 'top_right', labelEn: 'Top Right', labelZh: '右上', defaultY: 0.14 },
  { id: 'middle_left', labelEn: 'Middle Left', labelZh: '左中', defaultY: 0.5 },
  { id: 'center', labelEn: 'Center', labelZh: '居中', defaultY: 0.5 },
  { id: 'middle_right', labelEn: 'Middle Right', labelZh: '右中', defaultY: 0.5 },
  { id: 'bottom_left', labelEn: 'Bottom Left', labelZh: '左下', defaultY: 0.82 },
  { id: 'bottom_center', labelEn: 'Bottom Center', labelZh: '下中', defaultY: 0.82 },
  { id: 'bottom_right', labelEn: 'Bottom Right', labelZh: '右下', defaultY: 0.82 }
]

export type NamedLayoutId =
  | 'split_2h'
  | 'split_2v'
  | 'pip_br'
  | 'pip_bl'
  | 'pip_tr'
  | 'pip_tl'
  | 'grid_2x2'
  | 'side_by_side_3'

export interface NamedLayoutDef {
  id: NamedLayoutId
  nameEn: string
  nameZh: string
  slots: ReadonlyArray<{ x: number; y: number; w: number; h: number }>
}

export const NAMED_LAYOUT_PRESETS: readonly NamedLayoutDef[] = [
  { id: 'split_2h', nameEn: '2-Up Horizontal', nameZh: '左右二分屏', slots: [{ x: 0, y: 0, w: 0.5, h: 1 }, { x: 0.5, y: 0, w: 0.5, h: 1 }] },
  { id: 'split_2v', nameEn: '2-Up Vertical', nameZh: '上下二分屏', slots: [{ x: 0, y: 0, w: 1, h: 0.5 }, { x: 0, y: 0.5, w: 1, h: 0.5 }] },
  { id: 'pip_br', nameEn: 'PiP Bottom-Right', nameZh: '画中画·右下', slots: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.65, y: 0.62, w: 0.31, h: 0.32 }] },
  { id: 'pip_bl', nameEn: 'PiP Bottom-Left', nameZh: '画中画·左下', slots: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.04, y: 0.62, w: 0.31, h: 0.32 }] },
  { id: 'pip_tr', nameEn: 'PiP Top-Right', nameZh: '画中画·右上', slots: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.65, y: 0.06, w: 0.31, h: 0.32 }] },
  { id: 'pip_tl', nameEn: 'PiP Top-Left', nameZh: '画中画·左上', slots: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.04, y: 0.06, w: 0.31, h: 0.32 }] },
  { id: 'grid_2x2', nameEn: '2×2 Quad Grid', nameZh: '四宫格 2×2', slots: [{ x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 }, { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }] },
  { id: 'side_by_side_3', nameEn: '3-Up Side by Side', nameZh: '三联横排屏', slots: [{ x: 0, y: 0, w: 0.333, h: 1 }, { x: 0.333, y: 0, w: 0.334, h: 1 }, { x: 0.667, y: 0, w: 0.333, h: 1 }] }
] as const

export type KeyframePropertyKey =
  | 'x'
  | 'y'
  | 'scale'
  | 'scale_x'
  | 'scale_y'
  | 'rotation'
  | 'opacity'
  | 'volume'
  | 'blur'

export type KeyframeEasingKind = 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out' | 'bezier'

export interface SharedKeyframePoint {
  time: number
  value: number
  easing?: KeyframeEasingKind
  handleOut?: [number, number]
  handleIn?: [number, number]
}

export interface KeyframePropertyDef {
  id: KeyframePropertyKey
  nameEn: string
  nameZh: string
  min: number
  max: number
  step: number
  defaultValue: number
  unit: string
}

export const KEYFRAME_PROPERTIES: readonly KeyframePropertyDef[] = [
  { id: 'x', nameEn: 'Position X', nameZh: '位置 X', min: -1, max: 1, step: 0.01, defaultValue: 0, unit: '' },
  { id: 'y', nameEn: 'Position Y', nameZh: '位置 Y', min: -1, max: 1, step: 0.01, defaultValue: 0, unit: '' },
  { id: 'scale', nameEn: 'Scale', nameZh: '缩放', min: 0.1, max: 5, step: 0.02, defaultValue: 1, unit: '×' },
  { id: 'scale_x', nameEn: 'Scale X', nameZh: '水平缩放', min: 0.1, max: 5, step: 0.02, defaultValue: 1, unit: '×' },
  { id: 'scale_y', nameEn: 'Scale Y', nameZh: '垂直缩放', min: 0.1, max: 5, step: 0.02, defaultValue: 1, unit: '×' },
  { id: 'rotation', nameEn: 'Rotation', nameZh: '旋转角度', min: -360, max: 360, step: 1, defaultValue: 0, unit: '°' },
  { id: 'opacity', nameEn: 'Opacity', nameZh: '不透明度', min: 0, max: 1, step: 0.01, defaultValue: 1, unit: '' },
  { id: 'volume', nameEn: 'Volume', nameZh: '音量增益', min: -60, max: 12, step: 0.5, defaultValue: 0, unit: 'dB' },
  { id: 'blur', nameEn: 'Blur', nameZh: '模糊半径', min: 0, max: 64, step: 0.5, defaultValue: 0, unit: 'px' }
] as const

// ---------- Exact 1D/2D Parametric Cubic Bezier Keyframe Engine + de Casteljau Splitting ----------

function cubicAt(p0: number, p1: number, p2: number, p3: number, s: number): number {
  const mt = 1 - s
  return mt * mt * mt * p0 + 3 * mt * mt * s * p1 + 3 * mt * s * s * p2 + s * s * s * p3
}

function cubicDerivAt(p0: number, p1: number, p2: number, p3: number, s: number): number {
  const mt = 1 - s
  return 3 * mt * mt * (p1 - p0) + 6 * mt * s * (p2 - p1) + 3 * s * s * (p3 - p2)
}

export function getSegmentBezierHandles(
  a: SharedKeyframePoint,
  b: SharedKeyframePoint
): { p1: [number, number]; p2: [number, number] } {
  const easing = a.easing ?? 'linear'
  let p1: [number, number]
  let p2: [number, number]
  switch (easing) {
    case 'ease_in':
      p1 = [0.42, 0]
      p2 = [1, 1]
      break
    case 'ease_out':
      p1 = [0, 0]
      p2 = [0.58, 1]
      break
    case 'ease_in_out':
      p1 = [0.42, 0]
      p2 = [0.58, 1]
      break
    case 'bezier':
      p1 = a.handleOut ? [Math.max(-0.5, Math.min(1.5, a.handleOut[0])), a.handleOut[1]] : [0.33, 0.33]
      p2 = b.handleIn ? [Math.max(-0.5, Math.min(1.5, b.handleIn[0])), b.handleIn[1]] : [0.67, 0.67]
      break
    case 'linear':
    default:
      p1 = [1 / 3, 1 / 3]
      p2 = [2 / 3, 2 / 3]
      break
  }
  return { p1, p2 }
}

/**
 * Solves cubic Bezier X(s) = targetX for s in [0, 1] via Newton-Raphson with bisection fallback.
 */
export function solveCubicBezierParamForX(x1: number, x2: number, targetX: number): number {
  if (targetX <= 0) return 0
  if (targetX >= 1) return 1
  let s = targetX
  for (let i = 0; i < 8; i++) {
    const x = cubicAt(0, x1, x2, 1, s) - targetX
    if (Math.abs(x) < 1e-11) return s
    const dx = cubicDerivAt(0, x1, x2, 1, s)
    if (Math.abs(dx) < 1e-11) break
    const next = s - x / dx
    if (next < 0 || next > 1) break
    s = next
  }
  let lo = 0
  let hi = 1
  for (let i = 0; i < 52; i++) {
    const mid = (lo + hi) * 0.5
    const x = cubicAt(0, x1, x2, 1, mid)
    if (Math.abs(x - targetX) < 1e-12) return mid
    if (x < targetX) lo = mid
    else hi = mid
  }
  return (lo + hi) * 0.5
}

export function evaluateKeyframes(
  points: readonly SharedKeyframePoint[] | undefined,
  timeSec: number,
  fallback: number
): number {
  if (!points || points.length === 0) return fallback
  const sorted = [...points].sort((a, b) => a.time - b.time)
  if (timeSec <= sorted[0].time) return sorted[0].value
  if (timeSec >= sorted[sorted.length - 1].time) return sorted[sorted.length - 1].value

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (timeSec >= a.time && timeSec <= b.time) {
      const dt = b.time - a.time
      if (dt <= 1e-12) return b.value
      const u = (timeSec - a.time) / dt
      if ((a.easing ?? 'linear') === 'linear' && !a.handleOut && !b.handleIn) {
        return a.value + (b.value - a.value) * u
      }
      const { p1, p2 } = getSegmentBezierHandles(a, b)
      const s = solveCubicBezierParamForX(p1[0], p2[0], u)
      const y = cubicAt(0, p1[1], p2[1], 1, s)
      return a.value + (b.value - a.value) * y
    }
  }
  return sorted[sorted.length - 1].value
}

function splitBezierSegmentDeCasteljau(
  a: SharedKeyframePoint,
  b: SharedKeyframePoint,
  splitTime: number
): {
  leftEnd: SharedKeyframePoint
  leftStart: SharedKeyframePoint
  rightStart: SharedKeyframePoint
  rightEnd: SharedKeyframePoint
} {
  const dt = b.time - a.time
  const dv = b.value - a.value
  const u = dt > 1e-12 ? Math.max(0, Math.min(1, (splitTime - a.time) / dt)) : 0.5
  const { p1, p2 } = getSegmentBezierHandles(a, b)
  const s = solveCubicBezierParamForX(p1[0], p2[0], u)

  const lerp2 = (p: [number, number], q: [number, number], t: number): [number, number] => [
    p[0] + (q[0] - p[0]) * t,
    p[1] + (q[1] - p[1]) * t
  ]
  const P0: [number, number] = [0, 0]
  const P3: [number, number] = [1, 1]
  const Q0 = lerp2(P0, p1, s)
  const Q1 = lerp2(p1, p2, s)
  const Q2 = lerp2(p2, P3, s)
  const R0 = lerp2(Q0, Q1, s)
  const R1 = lerp2(Q1, Q2, s)
  const S0 = lerp2(R0, R1, s)

  const splitVal = a.value + S0[1] * dv
  const rx = Math.max(1e-12, 1 - S0[0])
  const lx = Math.max(1e-12, S0[0])
  const ly = S0[1]
  const ry = 1 - S0[1]

  const isLinear = (a.easing ?? 'linear') === 'linear' && !a.handleOut && !b.handleIn
  if (isLinear || Math.abs(dv) < 1e-12) {
    return {
      leftStart: { ...a, easing: 'linear', handleOut: undefined },
      leftEnd: { time: splitTime, value: splitVal, easing: 'linear' },
      rightStart: { time: 0, value: splitVal, easing: 'linear' },
      rightEnd: { ...b, time: b.time - splitTime, handleIn: undefined }
    }
  }

  // Handle overshoot curves crossing S0[1] ≈ 0 or S0[1] ≈ 1 cleanly without division-by-zero or linear flattening
  const leftOvershoot = Math.abs(ly) <= 1e-8 && (Math.abs(Q0[1]) > 1e-8 || Math.abs(R0[1]) > 1e-8)
  const rightOvershoot = Math.abs(ry) <= 1e-8 && (Math.abs(R1[1] - S0[1]) > 1e-8 || Math.abs(Q2[1] - S0[1]) > 1e-8)
  const clampH = (v: number): number => Math.max(-10000, Math.min(10000, v))
  const safeLy = Math.abs(ly) > 1e-8 ? ly : leftOvershoot ? (Q0[1] >= 0 ? 1e-5 : -1e-5) : 0
  const safeRy = Math.abs(ry) > 1e-8 ? ry : rightOvershoot ? (Q2[1] - S0[1] >= 0 ? 1e-5 : -1e-5) : 0
  const adjLeftSplitVal = leftOvershoot ? a.value + safeLy * dv : splitVal
  const adjRightSplitVal = rightOvershoot ? b.value - safeRy * dv : splitVal

  const leftOut: [number, number] =
    safeLy !== 0 ? [Q0[0] / lx, clampH(Q0[1] / safeLy)] : [1 / 3, 1 / 3]
  const leftIn: [number, number] =
    safeLy !== 0 ? [R0[0] / lx, clampH(R0[1] / safeLy)] : [2 / 3, 2 / 3]
  const rightOut: [number, number] =
    safeRy !== 0 ? [(R1[0] - S0[0]) / rx, clampH((R1[1] - (rightOvershoot ? 1 - safeRy : S0[1])) / safeRy)] : [1 / 3, 1 / 3]
  const rightIn: [number, number] =
    safeRy !== 0 ? [(Q2[0] - S0[0]) / rx, clampH((Q2[1] - (rightOvershoot ? 1 - safeRy : S0[1])) / safeRy)] : [2 / 3, 2 / 3]

  return {
    leftStart: { ...a, easing: 'bezier', handleOut: leftOut },
    leftEnd: { time: splitTime, value: adjLeftSplitVal, easing: 'linear', handleIn: leftIn, handleOut: undefined },
    rightStart: { time: 0, value: adjRightSplitVal, easing: 'bezier', handleIn: undefined, handleOut: rightOut },
    rightEnd: { ...b, time: b.time - splitTime, handleIn: rightIn }
  }
}

export function splitKeyframesTrackAt(
  points: readonly SharedKeyframePoint[],
  splitLocalTime: number
): { left: SharedKeyframePoint[]; right: SharedKeyframePoint[] } {
  if (!points || points.length === 0) return { left: [], right: [] }
  const sorted = [...points].sort((a, b) => a.time - b.time)
  const eps = 1e-7

  if (splitLocalTime <= sorted[0].time + eps) {
    return {
      left: [{ ...sorted[0], time: Math.min(splitLocalTime, sorted[0].time), handleIn: undefined, handleOut: undefined }],
      right: sorted.map((p) => ({ ...p, time: Math.max(0, p.time - splitLocalTime) }))
    }
  }
  if (splitLocalTime >= sorted[sorted.length - 1].time - eps) {
    const last = sorted[sorted.length - 1]
    return {
      left: sorted.map((p) => ({ ...p })),
      right: [{ ...last, time: 0, handleIn: undefined, handleOut: undefined }]
    }
  }

  const left: SharedKeyframePoint[] = []
  const right: SharedKeyframePoint[] = []
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]
    if (Math.abs(cur.time - splitLocalTime) <= eps) {
      left.push({ ...cur, time: splitLocalTime, handleOut: undefined })
      right.push({ ...cur, time: 0, handleIn: undefined })
      for (let j = i + 1; j < sorted.length; j++) {
        right.push({ ...sorted[j], time: Math.max(0, sorted[j].time - splitLocalTime) })
      }
      return { left, right }
    }
    if (cur.time < splitLocalTime) {
      const next = sorted[i + 1]
      if (next && next.time > splitLocalTime + eps) {
        const split = splitBezierSegmentDeCasteljau(cur, next, splitLocalTime)
        left.push(split.leftStart, split.leftEnd)
        right.push(split.rightStart, split.rightEnd)
        for (let j = i + 2; j < sorted.length; j++) {
          right.push({ ...sorted[j], time: Math.max(0, sorted[j].time - splitLocalTime) })
        }
        return { left, right }
      }
      left.push({ ...cur })
    }
  }
  return { left, right }
}

export function splitKeyframesMapAt(
  keyframes: Record<string, SharedKeyframePoint[]> | undefined,
  splitLocalTime: number
): {
  left: Record<string, SharedKeyframePoint[]> | undefined
  right: Record<string, SharedKeyframePoint[]> | undefined
} {
  if (!keyframes) return { left: undefined, right: undefined }
  const keys = Object.keys(keyframes)
  if (keys.length === 0) return { left: undefined, right: undefined }
  const left: Record<string, SharedKeyframePoint[]> = {}
  const right: Record<string, SharedKeyframePoint[]> = {}
  for (const k of keys) {
    const pts = keyframes[k]
    if (!Array.isArray(pts) || pts.length === 0) continue
    const res = splitKeyframesTrackAt(pts, splitLocalTime)
    if (res.left.length > 0) left[k] = res.left
    if (res.right.length > 0) right[k] = res.right
  }
  return {
    left: Object.keys(left).length > 0 ? left : undefined,
    right: Object.keys(right).length > 0 ? right : undefined
  }
}

export function trimKeyframesHead(
  keyframes: Record<string, SharedKeyframePoint[]> | undefined,
  trimDeltaSec: number
): Record<string, SharedKeyframePoint[]> | undefined {
  if (!keyframes || trimDeltaSec <= 1e-7) return keyframes
  return splitKeyframesMapAt(keyframes, trimDeltaSec).right
}

export function trimKeyframesTail(
  keyframes: Record<string, SharedKeyframePoint[]> | undefined,
  newDurationSec: number
): Record<string, SharedKeyframePoint[]> | undefined {
  if (!keyframes) return undefined
  if (newDurationSec <= 1e-7) return undefined
  return splitKeyframesMapAt(keyframes, newDurationSec).left
}

// ---------- Caption Bilingual Fingerprint & Staleness Check ----------

/**
 * Deterministic UTF-16 djb2 caption source fingerprint (`cap_<8hex>`), byte-identical with C++ `text_renderer.cpp`:
 * 1. Body lines: sorted non-empty `overrides` (`time.toFixed(3) + ":" + text.trim()`),
 *    or when `overrides` is empty, sorted `asrLines` (`start.toFixed(3) + ":" + text.trim()`), joined by `\n`.
 * 2. If `captionFixes` has entries, append `"|fx:"` + key-sorted `"k=v"` joined by `";"`.
 * 3. Hash via unsigned 32-bit UTF-16 djb2: `h = (((h << 5) + h) + codeUnit) >>> 0` starting from `5381`.
 */
export function computeCaptionTranslationFingerprint(
  overrides: ReadonlyArray<{ time: number; text: string }> | undefined,
  asrLines?: ReadonlyArray<{ start: number; text: string }> | string,
  captionFixes?: Record<string, unknown>
): string {
  const lines: string[] = []
  if (Array.isArray(overrides) && overrides.length > 0) {
    const sorted = [...overrides].sort((a, b) => a.time - b.time)
    for (const ov of sorted) {
      lines.push(`${ov.time.toFixed(3)}:${ov.text.trim()}`)
    }
  } else if (Array.isArray(asrLines) && asrLines.length > 0) {
    const sorted = [...asrLines].sort((a, b) => a.start - b.start)
    for (const ln of sorted) {
      lines.push(`${ln.start.toFixed(3)}:${ln.text.trim()}`)
    }
  } else if (typeof asrLines === 'string' && asrLines.length > 0) {
    lines.push(asrLines)
  }

  let payload = lines.join('\n')
  if (captionFixes && typeof captionFixes === 'object') {
    const fixParts: string[] = []
    for (const k of Object.keys(captionFixes).sort()) {
      const v = captionFixes[k]
      if (v === undefined || v === null) continue
      const vs = typeof v === 'string' ? v : JSON.stringify(v)
      fixParts.push(`${k}=${vs}`)
    }
    if (fixParts.length > 0) {
      payload += `|fx:${fixParts.join(';')}`
    }
  }

  let h = 5381
  for (let i = 0; i < payload.length; i++) {
    h = (((h << 5) + h) + payload.charCodeAt(i)) >>> 0
  }
  return `cap_${h.toString(16).padStart(8, '0')}`
}

export function isCaptionTranslationStale(
  bilingualEnabled: boolean | undefined,
  savedFingerprint: string | undefined,
  currentFingerprint: string
): boolean {
  if (!bilingualEnabled) return false
  if (!savedFingerprint) return true
  return savedFingerprint !== currentFingerprint
}

// ---------- Slip Edit Pure Math ----------

export function computeSlipSourceStart(opts: {
  currentSourceStart: number
  sourceSpanSec: number
  requestedDeltaSec: number
  assetDurationSec?: number
}): { nextSourceStart: number; appliedDeltaSec: number } {
  const cur = Math.max(0, Number.isFinite(opts.currentSourceStart) ? opts.currentSourceStart : 0)
  const req = Number.isFinite(opts.requestedDeltaSec) ? opts.requestedDeltaSec : 0
  const span = Math.max(0, Number.isFinite(opts.sourceSpanSec) ? opts.sourceSpanSec : 0)
  let maxStart = Number.POSITIVE_INFINITY
  if (typeof opts.assetDurationSec === 'number' && Number.isFinite(opts.assetDurationSec) && opts.assetDurationSec > 0) {
    maxStart = Math.max(0, opts.assetDurationSec - span)
  }
  const nextSourceStart = Math.max(0, Math.min(maxStart, cur + req))
  return {
    nextSourceStart,
    appliedDeltaSec: nextSourceStart - cur
  }
}

// ---------- Pro Text Animations (12 Presets across 4 Categories) ----------

export type TextAnimationCategory = 'entrance' | 'impact' | 'stylish' | 'transition'

export type TextAnimationId =
  | 'none'
  | 'mask_reveal'
  | 'blur_reveal'
  | 'tracking_expand'
  | 'bounce_drop'
  | 'rapid_zoom'
  | 'highlight_underline'
  | 'char_stagger'
  | 'wave_motion'
  | 'outline_fill'
  | 'cross_slide'
  | 'slice_split'
  | 'width_morph'

export interface TextAnimationDef {
  id: Exclude<TextAnimationId, 'none'>
  category: TextAnimationCategory
  nameEn: string
  nameZh: string
  sampleText: string
  secondarySample?: string
  defaultDuration: number
  accentHex?: string
  accentRgba?: { r: number; g: number; b: number; a: number }
}

export const TEXT_ANIMATION_CATEGORIES: ReadonlyArray<{
  id: TextAnimationCategory
  nameEn: string
  nameZh: string
}> = [
  { id: 'entrance', nameEn: 'Entrance', nameZh: '高级感入场' },
  { id: 'impact', nameEn: 'Impact', nameZh: '制造冲击力' },
  { id: 'stylish', nameEn: 'Stylish', nameZh: '时尚律动' },
  { id: 'transition', nameEn: 'Transition', nameZh: '专业切换' }
]

export const TEXT_ANIMATION_PRESETS: readonly TextAnimationDef[] = [
  { id: 'mask_reveal', category: 'entrance', nameEn: 'Mask Reveal', nameZh: '遮罩浮现', sampleText: 'FOCUS', defaultDuration: 0.75 },
  { id: 'blur_reveal', category: 'entrance', nameEn: 'Blur Reveal', nameZh: '虚焦清晰', sampleText: 'CLEAR', defaultDuration: 0.8 },
  { id: 'tracking_expand', category: 'entrance', nameEn: 'Tracking Expand', nameZh: '字距呼吸', sampleText: 'SPACING', defaultDuration: 0.85 },
  { id: 'bounce_drop', category: 'impact', nameEn: 'Bounce Drop', nameZh: '弹性坠落', sampleText: 'IMPACT', defaultDuration: 0.7 },
  { id: 'rapid_zoom', category: 'impact', nameEn: 'Rapid Zoom', nameZh: '急速缩放', sampleText: 'ZOOM', defaultDuration: 0.65 },
  {
    id: 'highlight_underline',
    category: 'impact',
    nameEn: 'Highlight Underline',
    nameZh: '重点划线',
    sampleText: 'HIGHLIGHT',
    defaultDuration: 0.75,
    accentHex: '#ffd61f',
    accentRgba: { r: 1, g: 0.84, b: 0.12, a: 0.96 }
  },
  { id: 'char_stagger', category: 'stylish', nameEn: 'Char Stagger', nameZh: '逐字渐显', sampleText: 'DESIGN', defaultDuration: 0.9 },
  { id: 'wave_motion', category: 'stylish', nameEn: 'Wave Motion', nameZh: '波浪律动', sampleText: 'MOTION', defaultDuration: 0.95 },
  {
    id: 'outline_fill',
    category: 'stylish',
    nameEn: 'Outline Fill',
    nameZh: '描边转实心',
    sampleText: 'OUTLINE',
    defaultDuration: 0.85,
    accentHex: '#38bdf8',
    accentRgba: { r: 0.22, g: 0.74, b: 0.97, a: 1 }
  },
  { id: 'cross_slide', category: 'transition', nameEn: 'Cross Slide', nameZh: '交错滑切', sampleText: 'START', secondarySample: 'NEXT', defaultDuration: 0.8 },
  {
    id: 'slice_split',
    category: 'transition',
    nameEn: 'Slice Split',
    nameZh: '水平分割',
    sampleText: 'SPLIT',
    defaultDuration: 0.75,
    accentHex: '#fb7185',
    accentRgba: { r: 0.98, g: 0.44, b: 0.52, a: 0.96 }
  },
  { id: 'width_morph', category: 'transition', nameEn: 'Width Morph', nameZh: '宽窄形变', sampleText: 'MORPH', defaultDuration: 0.85 }
] as const

export const TEXT_ANIMATION_PRESET_MAP: Record<string, TextAnimationDef> = Object.fromEntries(
  TEXT_ANIMATION_PRESETS.map((p) => [p.id, p])
)

// ---------- Wave 5: Multi-Mask, Dynamic Keyframes, SpeedRamp Presets & Voice FX Catalog ----------

export type Wave5MaskShape = 'rectangle' | 'circle' | 'linear' | 'mirror' | 'heart' | 'star'
export type Wave5MaskBlendMode = 'add' | 'subtract' | 'intersect'
export type Wave5MaskField = 'x' | 'y' | 'width' | 'height' | 'rotation' | 'feather' | 'corners' | 'erode'

export const MASK_SHAPE_DEFS: ReadonlyArray<{ id: Wave5MaskShape; nameEn: string; nameZh: string }> = [
  { id: 'rectangle', nameEn: 'Rectangle', nameZh: '矩形' },
  { id: 'circle', nameEn: 'Circle', nameZh: '圆形' },
  { id: 'linear', nameEn: 'Linear', nameZh: '线性' },
  { id: 'mirror', nameEn: 'Mirror', nameZh: '镜面' },
  { id: 'heart', nameEn: 'Heart', nameZh: '心形' },
  { id: 'star', nameEn: 'Star', nameZh: '星形' }
]

export const MASK_BLEND_MODE_DEFS: ReadonlyArray<{ id: Wave5MaskBlendMode; nameEn: string; nameZh: string }> = [
  { id: 'add', nameEn: 'Add', nameZh: '叠加' },
  { id: 'subtract', nameEn: 'Subtract', nameZh: '减去' },
  { id: 'intersect', nameEn: 'Intersect', nameZh: '相交' }
]

export interface DynamicKeyframePropertyDef {
  id: string
  nameEn: string
  nameZh: string
  min: number
  max: number
  step: number
  defaultValue: number
  unit: string
}

export const MASK_KEYFRAME_FIELDS: ReadonlyArray<
  Omit<DynamicKeyframePropertyDef, 'id'> & { field: Wave5MaskField }
> = [
  { field: 'x', nameEn: 'Mask X', nameZh: '蒙版 X', min: 0, max: 1, step: 0.01, defaultValue: 0.5, unit: '' },
  { field: 'y', nameEn: 'Mask Y', nameZh: '蒙版 Y', min: 0, max: 1, step: 0.01, defaultValue: 0.5, unit: '' },
  { field: 'width', nameEn: 'Mask Width', nameZh: '蒙版宽', min: 0.02, max: 1.5, step: 0.01, defaultValue: 0.65, unit: '' },
  { field: 'height', nameEn: 'Mask Height', nameZh: '蒙版高', min: 0.02, max: 1.5, step: 0.01, defaultValue: 0.65, unit: '' },
  { field: 'rotation', nameEn: 'Mask Rotation', nameZh: '蒙版旋转', min: -180, max: 180, step: 1, defaultValue: 0, unit: '°' },
  { field: 'feather', nameEn: 'Mask Feather', nameZh: '蒙版羽化', min: 0, max: 150, step: 1, defaultValue: 12, unit: '' },
  { field: 'corners', nameEn: 'Mask Corners', nameZh: '蒙版圆角', min: 0, max: 100, step: 1, defaultValue: 16, unit: '%' },
  { field: 'erode', nameEn: 'Mask Erode', nameZh: '蒙版腐蚀', min: -50, max: 50, step: 1, defaultValue: 0, unit: '' }
]

export function listDynamicKeyframeProperties(opts: {
  fxStack?: ReadonlyArray<{ id: string; kind: string; intensity?: number; params?: Record<string, number> }>
  masks?: ReadonlyArray<{ id: string; shape?: string }>
  existingKeys?: ReadonlyArray<string>
}): DynamicKeyframePropertyDef[] {
  const out: DynamicKeyframePropertyDef[] = KEYFRAME_PROPERTIES.map((p) => ({ ...p }))
  const seen = new Set(out.map((p) => p.id))

  for (const fx of opts.fxStack ?? []) {
    if (!fx.id) continue
    const meta = FX_PRESET_MAP[fx.kind]
    const labelEn = meta?.nameEn ?? fx.kind
    const labelZh = meta?.nameZh ?? fx.kind
    const intKey = `fx:${fx.id}.intensity`
    if (!seen.has(intKey)) {
      seen.add(intKey)
      out.push({
        id: intKey,
        nameEn: `FX ${labelEn} Intensity`,
        nameZh: `特效 ${labelZh} 强度`,
        min: 0,
        max: 1,
        step: 0.02,
        defaultValue: fx.intensity ?? meta?.defaultIntensity ?? 0.5,
        unit: ''
      })
    }
    if (fx.params) {
      for (const [paramKey, paramVal] of Object.entries(fx.params)) {
        const pKey = `fx:${fx.id}.${paramKey}`
        if (seen.has(pKey)) continue
        seen.add(pKey)
        const absMax = Math.max(1, Math.abs(paramVal) * 3, paramKey.toLowerCase().includes('radius') ? 64 : 100)
        out.push({
          id: pKey,
          nameEn: `FX ${labelEn}.${paramKey}`,
          nameZh: `特效 ${labelZh}.${paramKey}`,
          min: paramVal < 0 ? -absMax : 0,
          max: absMax,
          step: absMax <= 2 ? 0.01 : 0.5,
          defaultValue: Number.isFinite(paramVal) ? paramVal : 0,
          unit: ''
        })
      }
    }
  }

  ;(opts.masks ?? []).forEach((m, idx) => {
    if (!m.id) return
    const shapeDef = MASK_SHAPE_DEFS.find((s) => s.id === m.shape)
    const mLabelEn = `Mask#${idx + 1}(${shapeDef?.nameEn ?? m.shape ?? 'Mask'})`
    const mLabelZh = `蒙版#${idx + 1}(${shapeDef?.nameZh ?? m.shape ?? '蒙版'})`
    for (const f of MASK_KEYFRAME_FIELDS) {
      const k = `mask:${m.id}.${f.field}`
      if (seen.has(k)) continue
      seen.add(k)
      out.push({
        id: k,
        nameEn: `${mLabelEn} ${f.nameEn.replace(/^Mask /, '')}`,
        nameZh: `${mLabelZh} ${f.nameZh.replace(/^蒙版/, '')}`,
        min: f.min,
        max: f.max,
        step: f.step,
        defaultValue: f.defaultValue,
        unit: f.unit
      })
    }
  })

  for (const k of opts.existingKeys ?? []) {
    if (seen.has(k)) continue
    seen.add(k)
    if (k.startsWith('mask:')) {
      const field = k.split('.').pop()
      const fMeta = MASK_KEYFRAME_FIELDS.find((f) => f.field === field)
      out.push({
        id: k,
        nameEn: k,
        nameZh: k,
        min: fMeta?.min ?? 0,
        max: fMeta?.max ?? 1,
        step: fMeta?.step ?? 0.01,
        defaultValue: fMeta?.defaultValue ?? 0,
        unit: fMeta?.unit ?? ''
      })
    } else {
      out.push({
        id: k,
        nameEn: k,
        nameZh: k,
        min: 0,
        max: 1,
        step: 0.02,
        defaultValue: 0.5,
        unit: ''
      })
    }
  }
  return out
}

export type SpeedRampPresetId = 'montage' | 'hero' | 'bullet' | 'jump_cut' | 'flash_in' | 'flash_out'

export interface SpeedCurvePointDef {
  timeNorm: number
  speed: number
  smooth: boolean
}

export interface SpeedRampPresetDef {
  id: SpeedRampPresetId
  nameEn: string
  nameZh: string
  points: ReadonlyArray<SpeedCurvePointDef>
}

export const SPEED_RAMP_PRESETS: readonly SpeedRampPresetDef[] = [
  {
    id: 'montage',
    nameEn: 'Montage',
    nameZh: '蒙太奇',
    points: [
      { timeNorm: 0.0, speed: 0.6, smooth: true },
      { timeNorm: 0.28, speed: 2.8, smooth: true },
      { timeNorm: 0.72, speed: 2.8, smooth: true },
      { timeNorm: 1.0, speed: 0.6, smooth: true }
    ]
  },
  {
    id: 'hero',
    nameEn: 'Hero Moment',
    nameZh: '英雄时刻',
    points: [
      { timeNorm: 0.0, speed: 2.5, smooth: true },
      { timeNorm: 0.35, speed: 0.4, smooth: true },
      { timeNorm: 0.65, speed: 0.4, smooth: true },
      { timeNorm: 1.0, speed: 2.5, smooth: true }
    ]
  },
  {
    id: 'bullet',
    nameEn: 'Bullet Time',
    nameZh: '子弹时间',
    points: [
      { timeNorm: 0.0, speed: 3.5, smooth: true },
      { timeNorm: 0.25, speed: 0.25, smooth: true },
      { timeNorm: 0.75, speed: 0.25, smooth: true },
      { timeNorm: 1.0, speed: 3.5, smooth: true }
    ]
  },
  {
    id: 'jump_cut',
    nameEn: 'Jump Cut',
    nameZh: '跳跃变速',
    points: [
      { timeNorm: 0.0, speed: 1.0, smooth: false },
      { timeNorm: 0.33, speed: 3.0, smooth: false },
      { timeNorm: 0.66, speed: 0.5, smooth: false },
      { timeNorm: 1.0, speed: 2.0, smooth: false }
    ]
  },
  {
    id: 'flash_in',
    nameEn: 'Flash In',
    nameZh: '闪入',
    points: [
      { timeNorm: 0.0, speed: 4.0, smooth: true },
      { timeNorm: 0.35, speed: 1.0, smooth: true },
      { timeNorm: 1.0, speed: 1.0, smooth: true }
    ]
  },
  {
    id: 'flash_out',
    nameEn: 'Flash Out',
    nameZh: '闪出',
    points: [
      { timeNorm: 0.0, speed: 1.0, smooth: true },
      { timeNorm: 0.65, speed: 1.0, smooth: true },
      { timeNorm: 1.0, speed: 4.0, smooth: true }
    ]
  }
] as const

export type VoiceFxPresetId =
  | 'none'
  | 'chipmunk'
  | 'robot'
  | 'telephone'
  | 'radio'
  | 'megaphone'
  | 'deep'
  | 'echo'
  | 'cathedral'

export const VOICE_FX_PRESETS: ReadonlyArray<{ id: VoiceFxPresetId; nameEn: string; nameZh: string }> = [
  { id: 'none', nameEn: 'Original', nameZh: '原声' },
  { id: 'chipmunk', nameEn: 'Chipmunk', nameZh: '花栗鼠' },
  { id: 'robot', nameEn: 'Robot', nameZh: '机器人' },
  { id: 'telephone', nameEn: 'Telephone', nameZh: '电话' },
  { id: 'radio', nameEn: 'Walkie-Talkie', nameZh: '对讲机' },
  { id: 'megaphone', nameEn: 'Megaphone', nameZh: '大喇叭' },
  { id: 'deep', nameEn: 'Deep Voice', nameZh: '低沉' },
  { id: 'echo', nameEn: 'Echo', nameZh: '回声' },
  { id: 'cathedral', nameEn: 'Cathedral', nameZh: '教堂' }
] as const
