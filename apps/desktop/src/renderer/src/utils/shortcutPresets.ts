// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { readBrandStorage, writeBrandStorage } from '../../../shared/brand.ts'
import type { ShortcutActionId } from './shortcuts.ts'

export type ShortcutPresetId = 'jianying' | 'directcut'

const PRESET_STORAGE_KEY = 'directcut.shortcutPreset.v1'

/**
 * 剪映专业版（JianyingPro / CapCut）高频默认键位映射：
 * A 选择 / B 分割工具 / Ctrl+B 光标处分割 / Q 向左裁 / W 向右裁 / P 主轨磁吸 / N 自动吸附 / Shift+Z 适应时间轴。
 */
export const JIANYING_SHORTCUT_OVERRIDES: Partial<Record<ShortcutActionId, string>> = {
  toolSelect: 'A',
  toolBlade: 'B',
  split: 'Mod+B',
  rippleTrimHead: 'Q',
  rippleTrimTail: 'W',
  toggleMagnetic: 'P',
  toggleSnap: 'N',
  zoomFit: 'Shift+Z',
  zoomIn: '=',
  zoomOut: '-'
}

/**
 * DirectCut 原版（Editroom 风格）经典键位映射：
 * V 选择 / C 刀片 / B 立即分割 / S 吸附 / R 粘连 / P 主轨磁吸 / Z 适应时间轴。
 */
export const DIRECTCUT_CLASSIC_OVERRIDES: Partial<Record<ShortcutActionId, string>> = {
  toolSelect: 'V',
  toolBlade: 'C',
  split: 'B',
  rippleTrimHead: 'Q',
  rippleTrimTail: 'W',
  toggleMagnetic: 'P',
  toggleSnap: 'S',
  zoomFit: 'Z',
  zoomIn: '=',
  zoomOut: '-'
}

export function loadActiveShortcutPreset(): ShortcutPresetId {
  try {
    const raw = readBrandStorage(PRESET_STORAGE_KEY)
    if (raw === 'directcut' || raw === 'jianying') return raw
  } catch {
    // ignore storage failures in headless / SSR test environments
  }
  return 'jianying'
}

export function saveActiveShortcutPreset(preset: ShortcutPresetId): void {
  try {
    writeBrandStorage(PRESET_STORAGE_KEY, preset)
  } catch {
    // ignore
  }
}

export function getPresetDefaultCombo(
  actionId: ShortcutActionId,
  baseDefault: string,
  preset: ShortcutPresetId = loadActiveShortcutPreset()
): string {
  const table = preset === 'directcut' ? DIRECTCUT_CLASSIC_OVERRIDES : JIANYING_SHORTCUT_OVERRIDES
  return table[actionId] ?? baseDefault
}
