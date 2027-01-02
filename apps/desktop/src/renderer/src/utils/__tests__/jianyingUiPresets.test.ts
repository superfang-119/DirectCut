// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  applyShortcutPreset,
  getActiveShortcutPreset,
  getResolvedShortcuts,
  rebindShortcut,
  resetAllShortcuts,
  resetOneShortcut,
  SHORTCUT_DEFS
} from '../shortcuts.ts'
import { formatViewerAspectLabel, THEME_SWATCHES, VIEWER_ASPECT_PRESETS } from '../jianyingUiModel.ts'
import { getClipBaseFillStyled, isJianyingDomTheme } from '../timelineJianyingPaint.ts'

function installMemoryStorage(): void {
  const store = new Map<string, string>()
  const memStorage = {
    get length() {
      return store.size
    },
    clear: () => store.clear(),
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    removeItem: (k: string) => {
      store.delete(k)
    },
    setItem: (k: string, v: string) => {
      store.set(k, String(v))
    }
  }
  if (typeof (globalThis as Record<string, unknown>).window === 'undefined') {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: memStorage,
        dispatchEvent: () => true
      }
    })
  }
  if (typeof globalThis.localStorage === 'undefined') {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: memStorage
    })
  }
}

installMemoryStorage()

describe('JianYing UI & Shortcut Preset Alignment (Plan B)', () => {
  it('defaults to JianYing Pro keymap (A/B/Mod+B/Q/W/P/N/Shift+Z) and switches cleanly to DirectCut Classic', () => {
    resetAllShortcuts()
    applyShortcutPreset('jianying')
    assert.equal(getActiveShortcutPreset(), 'jianying')
    assert.ok(SHORTCUT_DEFS.length >= 61)

    const jy = getResolvedShortcuts()
    assert.equal(jy.toolSelect, 'A')
    assert.equal(jy.toolBlade, 'B')
    assert.equal(jy.split, 'Mod+B')
    assert.equal(jy.rippleTrimHead, 'Q')
    assert.equal(jy.rippleTrimTail, 'W')
    assert.equal(jy.toggleMagnetic, 'P')
    assert.equal(jy.toggleSnap, 'N')
    assert.equal(jy.zoomFit, 'Shift+Z')
    assert.equal(jy.playPause, 'Space')

    applyShortcutPreset('directcut')
    assert.equal(getActiveShortcutPreset(), 'directcut')
    const classic = getResolvedShortcuts()
    assert.equal(classic.toolSelect, 'V')
    assert.equal(classic.toolBlade, 'C')
    assert.equal(classic.split, 'B')
    assert.equal(classic.toggleSnap, 'S')
    assert.equal(classic.zoomFit, 'Z')

    // Restore JianYing default & verify conflict preemption + single reset
    applyShortcutPreset('jianying')
    const res = rebindShortcut('toolBlade', 'Space')
    assert.equal(res.conflictActionId, 'playPause')
    assert.equal(getResolvedShortcuts().toolBlade, 'Space')
    resetOneShortcut('toolBlade')
    resetOneShortcut('playPause')
    assert.equal(getResolvedShortcuts().toolBlade, 'B')
    assert.equal(getResolvedShortcuts().playPause, 'Space')
  })

  it('formats common viewer aspect ratios and exposes JianYing Cyan theme swatch', () => {
    assert.equal(formatViewerAspectLabel(1920, 1080), '16:9')
    assert.equal(formatViewerAspectLabel(1080, 1920), '9:16')
    assert.equal(formatViewerAspectLabel(1080, 1080), '1:1')
    assert.equal(formatViewerAspectLabel(1440, 1080), '4:3')
    assert.equal(formatViewerAspectLabel(3840, 2160), '4K 16:9')
    assert.ok(VIEWER_ASPECT_PRESETS.some((p) => p.id === '9:16'))
    assert.equal(THEME_SWATCHES.jianying.accent, '#00cae0')
    assert.equal(isJianyingDomTheme('jianying'), true)
    assert.equal(isJianyingDomTheme('dark'), false)
    assert.equal(getClipBaseFillStyled('jianying', true, 'video', '#1', '#2', '#3'), '#1b4757')
    assert.equal(getClipBaseFillStyled('jianying', true, 'audio', '#1', '#2', '#3'), '#124c43')
    assert.equal(getClipBaseFillStyled('jianying', true, 'text', '#1', '#2', '#3'), '#6a3e25')
  })
})
