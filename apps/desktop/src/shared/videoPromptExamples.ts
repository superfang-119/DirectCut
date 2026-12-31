// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { VideoAspectPreset, VideoTaskMode } from './videoHistoryModel'

export type VideoPromptCategoryId = 'cinematic' | 'product' | 'nature' | 'action' | 'portrait' | 'food'

export interface VideoPromptExample {
  id: string
  category: VideoPromptCategoryId
  titleEn: string
  titleZh: string
  prompt: string
  mode: VideoTaskMode
  aspectRatio: VideoAspectPreset
  durationSec: number
}

export const VIDEO_PROMPT_CATEGORIES: Array<{ id: VideoPromptCategoryId; labelZh: string; labelEn: string }> = [
  { id: 'cinematic', labelZh: '电影感运镜', labelEn: 'Cinematic Camera' },
  { id: 'product', labelZh: '产品广告', labelEn: 'Product Commercial' },
  { id: 'nature', labelZh: '自然风光', labelEn: 'Nature & Landscape' },
  { id: 'action', labelZh: '动作与速度', labelEn: 'Action & Motion' },
  { id: 'portrait', labelZh: '人物情绪', labelEn: 'Portrait & Mood' },
  { id: 'food', labelZh: '美食微距', labelEn: 'Food Macro' }
]

export const VIDEO_PROMPT_EXAMPLES: VideoPromptExample[] = [
  {
    id: 'vp_neon_alley_dolly',
    category: 'cinematic',
    titleZh: '雨夜霓虹推镜',
    titleEn: 'Neon Rain Dolly-In',
    prompt: 'Slow cinematic dolly-in through a rain-soaked neon alley at night, reflections shimmering on wet asphalt, soft volumetric haze around street lamps, natural rain ambience and distant city hum, anamorphic lens flare, shallow depth of field.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_desert_orbit',
    category: 'cinematic',
    titleZh: '沙漠旅人环绕',
    titleEn: 'Desert Traveler Orbit',
    prompt: 'Smooth orbital camera movement around a lone traveler standing on golden sand dunes at sunset, wind gently lifting fabric and sand grains, long warm shadows, realistic film grain, subtle desert wind soundscape.',
    mode: 't2va',
    aspectRatio: '21:9',
    durationSec: 3
  },
  {
    id: 'vp_train_window',
    category: 'cinematic',
    titleZh: '列车窗外光影',
    titleEn: 'Train Window Parallax',
    prompt: 'Interior medium shot from a vintage train window as coastal scenery glides past outside, warm sunlight flickering across wooden panels, smooth lateral parallax, gentle carriage sway, soft ambient rail rhythm.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_perfume_splash',
    category: 'product',
    titleZh: '香水瓶水珠环绕',
    titleEn: 'Perfume Macro Orbit',
    prompt: 'Luxury glass perfume bottle rotating slowly on a black reflective podium, macro water droplets suspended in mid-air catching rim light, smooth 180-degree camera arc, crisp specular highlights, clean studio lighting, subtle glass chime ambience.',
    mode: 't2va',
    aspectRatio: '1:1',
    durationSec: 3
  },
  {
    id: 'vp_sneaker_explode',
    category: 'product',
    titleZh: '跑鞋悬浮特写',
    titleEn: 'Floating Sneaker Hero',
    prompt: 'Sleek running sneaker floating and rotating slowly in a dark studio filled with soft volumetric light beams, fine dust particles drifting around the sole, macro push-in toward textured knit material, dramatic rim lighting.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_watch_gears',
    category: 'product',
    titleZh: '机械腕表齿轮微距',
    titleEn: 'Mechanical Watch Macro',
    prompt: 'Extreme macro shot of a luxury mechanical watch movement with precision gears turning smoothly, slow lateral camera slide, warm gold and cool steel highlights, razor-sharp focus pull across jewel bearings, soft ticking sound.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_waterfall_aerial',
    category: 'nature',
    titleZh: '瀑布航拍前推',
    titleEn: 'Waterfall Aerial Push',
    prompt: 'Aerial drone shot slowly pushing forward over a lush emerald rainforest valley toward a towering waterfall, mist rising in sunbeams, birds gliding in the distance, rich natural greens and roaring water ambience.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 5
  },
  {
    id: 'vp_aurora_lake',
    category: 'nature',
    titleZh: '极光湖面倒影',
    titleEn: 'Aurora Over Mirror Lake',
    prompt: 'Static wide tripod shot of vivid green aurora borealis ribbons rippling across a starry night sky above a glass-calm mountain lake, gentle mirror reflections shimmering with small ripples, serene night atmosphere.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_ocean_wave',
    category: 'nature',
    titleZh: '海浪慢动作卷浪',
    titleEn: 'Golden Hour Barrel Wave',
    prompt: 'Slow-motion wave curling and breaking in golden hour sunlight, translucent turquoise water glowing as light passes through, spray droplets sparkling in the air, smooth tracking camera along the wave crest.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_runner_sprint',
    category: 'action',
    titleZh: '跑道冲刺跟拍',
    titleEn: 'Sprinter Tracking Shot',
    prompt: 'Low-angle tracking shot running alongside an athlete sprinting on a wet track at dusk, muscles driving powerfully, water droplets flying from footsteps, dramatic stadium lights streaking behind, rhythmic footsteps and breath.',
    mode: 't2va',
    aspectRatio: '9:16',
    durationSec: 3
  },
  {
    id: 'vp_motorcycle_chase',
    category: 'action',
    titleZh: '机车弯道疾驰',
    titleEn: 'Motorcycle Canyon Lean',
    prompt: 'Dynamic chase camera following a motorcycle leaning smoothly into a sweeping mountain highway curve, sunlight flashing between trees, slight motion blur on asphalt, wind rush and engine roar building naturally.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_portrait_breath',
    category: 'portrait',
    titleZh: '窗边人像微表情',
    titleEn: 'Window Portrait Subtle Turn',
    prompt: 'Close-up portrait beside a sunlit window, a person slowly turns their head toward soft daylight with a gentle natural smile, curtains swaying lightly in a breeze, shallow depth of field, warm film tones, natural room tone.',
    mode: 'i2va',
    aspectRatio: '3:4',
    durationSec: 3
  },
  {
    id: 'vp_dancer_spin',
    category: 'portrait',
    titleZh: '舞者旋转裙摆',
    titleEn: 'Dancer Flowing Spin',
    prompt: 'Full-body studio shot of a contemporary dancer spinning gracefully as flowing fabric trails in a slow spiral, dramatic single spotlight from above, dark background with floating dust motes, smooth continuous camera pan.',
    mode: 't2va',
    aspectRatio: '9:16',
    durationSec: 3
  },
  {
    id: 'vp_coffee_pour',
    category: 'food',
    titleZh: '手冲咖啡注水特写',
    titleEn: 'Pour-Over Coffee Bloom',
    prompt: 'Extreme close-up of hot water pouring in slow spirals over fresh coffee grounds, coffee blooming and bubbling gently, rich crema swirls, steam rising into soft morning window light, gentle pour sound, macro lens detail.',
    mode: 't2va',
    aspectRatio: '16:9',
    durationSec: 3
  },
  {
    id: 'vp_chocolate_drizzle',
    category: 'food',
    titleZh: '熔岩巧克力淋面',
    titleEn: 'Molten Chocolate Drizzle',
    prompt: 'Slow-motion macro of glossy dark chocolate sauce cascading smoothly over a layered dessert on a ceramic plate, surface catching warm studio highlights, camera slowly tilting down to follow the flow, soft kitchen ambience.',
    mode: 't2va',
    aspectRatio: '1:1',
    durationSec: 3
  }
]

export function filterVideoPromptExamples(category: 'all' | VideoPromptCategoryId, query: string): VideoPromptExample[] {
  const q = query.trim().toLowerCase()
  return VIDEO_PROMPT_EXAMPLES.filter((item) => {
    if (category !== 'all' && item.category !== category) return false
    if (!q) return true
    return item.prompt.toLowerCase().includes(q) || item.titleEn.toLowerCase().includes(q) || item.titleZh.includes(query.trim())
  })
}
