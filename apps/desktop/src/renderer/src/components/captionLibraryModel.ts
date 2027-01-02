// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { CaptionStylePresetDef } from '../../../shared/wave2Catalog'
import type { CaptionTrack } from '../types/project'

export type CaptionLibraryCategory = 'classic' | 'social' | 'podcast' | 'cinema' | 'education' | 'commerce' | 'music'

const CATEGORIES: Readonly<Record<string, CaptionLibraryCategory>> = {
  creator_lower_third: 'social',
  podcast_voice: 'podcast',
  lecture_board: 'education',
  product_spotlight: 'commerce',
  lyric_stage: 'music',
  documentary_lower: 'cinema',
  live_commentary: 'social',
  minimal_subtitle: 'cinema',
  us_shorts_static: 'social'
}

export function captionPresetCategory(id: string): CaptionLibraryCategory {
  return CATEGORIES[id] ?? 'classic'
}

export function filterCaptionPresets(
  presets: readonly CaptionStylePresetDef[],
  category: CaptionLibraryCategory | 'all',
  query: string
): readonly CaptionStylePresetDef[] {
  const normalized = query.trim().toLocaleLowerCase()
  return presets.filter((preset) => {
    if (category !== 'all' && captionPresetCategory(preset.id) !== category) return false
    if (!normalized) return true
    return preset.id.toLocaleLowerCase().includes(normalized) ||
      preset.nameEn.toLocaleLowerCase().includes(normalized) ||
      preset.nameZh.toLocaleLowerCase().includes(normalized)
  })
}

export function captionPresetStyle(preset: CaptionStylePresetDef): Partial<CaptionTrack['style']> {
  return {
    preset: preset.id,
    size: preset.size,
    y: preset.y,
    highlight: preset.highlight,
    textColor: { ...preset.textColor },
    highlightColor: { ...preset.highlightColor },
    outline: preset.outline,
    outlineWidth: preset.outlineWidth,
    outlineColor: { ...preset.outlineColor },
    ...(preset.pillBg
      ? { pillBg: true, pillColor: { ...preset.pillColor }, pillRadius: preset.pillRadius }
      : { pillBg: undefined, pillColor: undefined, pillRadius: undefined }),
    motion: preset.motion === 'none' ? undefined : preset.motion,
    anchor: preset.anchor,
    ...(preset.fontName ? { fontName: preset.fontName } : {}),
    ...(preset.fontWeight !== undefined ? { fontWeight: preset.fontWeight } : {}),
    ...(preset.letterSpacing !== undefined ? { letterSpacing: preset.letterSpacing } : {})
  }
}
