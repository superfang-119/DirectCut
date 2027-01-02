// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export type ThemePreference = 'jianying' | 'dark' | 'grey' | 'amber' | 'light' | 'system'

export interface AspectPresetItem {
  id: string
  ratioLabel: string
  width: number
  height: number
  noteZh: string
  noteEn: string
}

export const VIEWER_ASPECT_PRESETS: ReadonlyArray<AspectPresetItem> = [
  { id: '16:9', ratioLabel: '16:9', width: 1920, height: 1080, noteZh: '横屏 1080p', noteEn: 'Landscape HD' },
  { id: '9:16', ratioLabel: '9:16', width: 1080, height: 1920, noteZh: '竖屏短视频', noteEn: 'Vertical Shorts' },
  { id: '1:1', ratioLabel: '1:1', width: 1080, height: 1080, noteZh: '方形封面', noteEn: 'Square' },
  { id: '4:3', ratioLabel: '4:3', width: 1440, height: 1080, noteZh: '经典 4:3', noteEn: 'Classic 4:3' },
  { id: '4:5', ratioLabel: '4:5', width: 1080, height: 1350, noteZh: '图文 4:5', noteEn: 'Portrait 4:5' },
  { id: '4k-16:9', ratioLabel: '4K 16:9', width: 3840, height: 2160, noteZh: '4K 超清', noteEn: '4K UHD' }
]

export function formatViewerAspectLabel(width: number, height: number): string {
  const exact = VIEWER_ASPECT_PRESETS.find((p) => p.width === width && p.height === height)
  if (exact) return exact.ratioLabel
  if (width > 0 && height > 0) {
    const r = width / height
    if (Math.abs(r - 16 / 9) < 0.03) return '16:9'
    if (Math.abs(r - 9 / 16) < 0.03) return '9:16'
    if (Math.abs(r - 1) < 0.03) return '1:1'
    if (Math.abs(r - 4 / 3) < 0.03) return '4:3'
    if (Math.abs(r - 4 / 5) < 0.03) return '4:5'
  }
  return `${width}×${height}`
}

export interface ThemeSwatch {
  id: ThemePreference
  bg: string
  panel: string
  stage: string
  accent: string
  clipA: string
  clipB: string
  split?: boolean
}

export const THEME_SWATCHES: Record<ThemePreference, ThemeSwatch> = {
  jianying: {
    id: 'jianying',
    bg: '#111214',
    panel: '#181a1f',
    stage: '#07080a',
    accent: '#00cae0',
    clipA: '#1c3d4e',
    clipB: '#143e36'
  },
  dark: {
    id: 'dark',
    bg: '#101012',
    panel: '#18181b',
    stage: '#070709',
    accent: '#ff5b2e',
    clipA: '#3e6288',
    clipB: '#4a7c59'
  },
  grey: {
    id: 'grey',
    bg: '#232428',
    panel: '#2d2f35',
    stage: '#151619',
    accent: '#ff6c3e',
    clipA: '#547aa5',
    clipB: '#5c8d6d'
  },
  amber: {
    id: 'amber',
    bg: '#18130d',
    panel: '#241c13',
    stage: '#0e0b07',
    accent: '#f5a623',
    clipA: '#8b6434',
    clipB: '#6a7d4a'
  },
  light: {
    id: 'light',
    bg: '#ecebe7',
    panel: '#f7f6f3',
    stage: '#d9d7d0',
    accent: '#e04a20',
    clipA: '#5680b0',
    clipB: '#4c8e67'
  },
  system: {
    id: 'system',
    bg: '#121215',
    panel: '#1d1d22',
    stage: '#09090b',
    accent: '#00cae0',
    clipA: '#1c3d4e',
    clipB: '#143e36',
    split: true
  }
}
