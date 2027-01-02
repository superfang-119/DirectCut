// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra.ts'
import { getWaveBTranslations } from '../i18nWaveB.ts'

export type ShortcutGroupId = 'playback' | 'timeline' | 'workspace'

import { readBrandStorage, removeBrandStorage, writeBrandStorage } from '../../../shared/brand.ts'
import {
  getPresetDefaultCombo,
  loadActiveShortcutPreset,
  saveActiveShortcutPreset,
  type ShortcutPresetId
} from './shortcutPresets.ts'

export type { ShortcutPresetId }

export type ShortcutActionId =
  | 'playPause'
  | 'toggleLoop'
  | 'shuttleRev'
  | 'shuttleFwd'
  | 'prevEdit'
  | 'nextEdit'
  | 'prevFrame'
  | 'nextFrame'
  | 'jumpBackSec'
  | 'jumpFwdSec'
  | 'goHome'
  | 'goEnd'
  | 'toggleFullscreen'
  | 'audioScrubbing'
  | 'toolSelect'
  | 'toolBlade'
  | 'toolSlip'
  | 'split'
  | 'rippleTrimHead'
  | 'rippleTrimTail'
  | 'copyClips'
  | 'cutClips'
  | 'pasteClips'
  | 'duplicateClips'
  | 'copyAttrs'
  | 'pasteAttrs'
  | 'copyGrade'
  | 'pasteGrade'
  | 'addDissolve'
  | 'detachAudio'
  | 'freezeFrame'
  | 'reverse'
  | 'addText'
  | 'toggleMute'
  | 'deleteClips'
  | 'rippleDeleteClips'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomFit'
  | 'toggleSnap'
  | 'toggleMagnetic'
  | 'toggleSticky'
  | 'toggleSkim'
  | 'markIn'
  | 'markOut'
  | 'clearInOut'
  | 'addMarker'
  | 'revealInMedia'
  | 'newTab'
  | 'closeTab'
  | 'nextTab'
  | 'prevTab'
  | 'openProject'
  | 'saveProject'
  | 'saveProjectAs'
  | 'importMedia'
  | 'openExport'
  | 'undo'
  | 'redo'
  | 'toggleMagicBar'
  | 'toggleSettings'
  | 'toggleShortcuts'

export interface ShortcutDef {
  id: ShortcutActionId
  group: ShortcutGroupId
  defaultCombo: string
  allowInInput?: boolean
}

export const SHORTCUT_DEFS: ShortcutDef[] = [
  // Playback
  { id: 'playPause', group: 'playback', defaultCombo: 'Space' },
  { id: 'toggleLoop', group: 'playback', defaultCombo: 'L' },
  { id: 'shuttleRev', group: 'playback', defaultCombo: 'J' },
  { id: 'shuttleFwd', group: 'playback', defaultCombo: 'Shift+L' },
  { id: 'prevEdit', group: 'playback', defaultCombo: 'ArrowUp' },
  { id: 'nextEdit', group: 'playback', defaultCombo: 'ArrowDown' },
  { id: 'prevFrame', group: 'playback', defaultCombo: 'ArrowLeft' },
  { id: 'nextFrame', group: 'playback', defaultCombo: 'ArrowRight' },
  { id: 'jumpBackSec', group: 'playback', defaultCombo: 'Shift+ArrowLeft' },
  { id: 'jumpFwdSec', group: 'playback', defaultCombo: 'Shift+ArrowRight' },
  { id: 'goHome', group: 'playback', defaultCombo: 'Home' },
  { id: 'goEnd', group: 'playback', defaultCombo: 'End' },
  { id: 'toggleFullscreen', group: 'playback', defaultCombo: 'F' },
  { id: 'audioScrubbing', group: 'playback', defaultCombo: 'Shift+S' },

  // Timeline
  { id: 'toolSelect', group: 'timeline', defaultCombo: 'A' },
  { id: 'toolBlade', group: 'timeline', defaultCombo: 'B' },
  { id: 'toolSlip', group: 'timeline', defaultCombo: 'Y' },
  { id: 'split', group: 'timeline', defaultCombo: 'Mod+B' },
  { id: 'rippleTrimHead', group: 'timeline', defaultCombo: 'Q' },
  { id: 'rippleTrimTail', group: 'timeline', defaultCombo: 'W' },
  { id: 'copyClips', group: 'timeline', defaultCombo: 'Mod+C' },
  { id: 'cutClips', group: 'timeline', defaultCombo: 'Mod+X' },
  { id: 'pasteClips', group: 'timeline', defaultCombo: 'Mod+V' },
  { id: 'duplicateClips', group: 'timeline', defaultCombo: 'Mod+D' },
  { id: 'copyAttrs', group: 'timeline', defaultCombo: 'Mod+Shift+C' },
  { id: 'pasteAttrs', group: 'timeline', defaultCombo: 'Mod+Shift+V' },
  { id: 'copyGrade', group: 'timeline', defaultCombo: 'Alt+C' },
  { id: 'pasteGrade', group: 'timeline', defaultCombo: 'Alt+V' },
  { id: 'addDissolve', group: 'timeline', defaultCombo: 'Mod+T' },
  { id: 'detachAudio', group: 'timeline', defaultCombo: 'Mod+Alt+L' },
  { id: 'freezeFrame', group: 'timeline', defaultCombo: 'Shift+H' },
  { id: 'reverse', group: 'timeline', defaultCombo: 'Shift+R' },
  { id: 'addText', group: 'timeline', defaultCombo: 'T' },
  { id: 'toggleMute', group: 'timeline', defaultCombo: 'D' },
  { id: 'deleteClips', group: 'timeline', defaultCombo: 'Delete' },
  { id: 'rippleDeleteClips', group: 'timeline', defaultCombo: 'Shift+Delete' },
  { id: 'zoomIn', group: 'timeline', defaultCombo: '=' },
  { id: 'zoomOut', group: 'timeline', defaultCombo: '-' },
  { id: 'zoomFit', group: 'timeline', defaultCombo: 'Shift+Z' },
  { id: 'toggleSnap', group: 'timeline', defaultCombo: 'N' },
  { id: 'toggleMagnetic', group: 'timeline', defaultCombo: 'P' },
  { id: 'toggleSticky', group: 'timeline', defaultCombo: 'R' },
  { id: 'toggleSkim', group: 'timeline', defaultCombo: 'K' },
  { id: 'markIn', group: 'timeline', defaultCombo: 'I' },
  { id: 'markOut', group: 'timeline', defaultCombo: 'O' },
  { id: 'clearInOut', group: 'timeline', defaultCombo: 'X' },
  { id: 'addMarker', group: 'timeline', defaultCombo: 'M' },
  { id: 'revealInMedia', group: 'timeline', defaultCombo: 'Shift+F' },

  // Workspace
  { id: 'newTab', group: 'workspace', defaultCombo: 'Mod+N' },
  { id: 'closeTab', group: 'workspace', defaultCombo: 'Mod+W' },
  { id: 'nextTab', group: 'workspace', defaultCombo: 'Mod+Tab' },
  { id: 'prevTab', group: 'workspace', defaultCombo: 'Mod+Shift+Tab' },
  { id: 'openProject', group: 'workspace', defaultCombo: 'Mod+O' },
  { id: 'saveProject', group: 'workspace', defaultCombo: 'Mod+S' },
  { id: 'saveProjectAs', group: 'workspace', defaultCombo: 'Mod+Shift+S' },
  { id: 'importMedia', group: 'workspace', defaultCombo: 'Mod+I' },
  { id: 'openExport', group: 'workspace', defaultCombo: 'Mod+E' },
  { id: 'undo', group: 'workspace', defaultCombo: 'Mod+Z' },
  { id: 'redo', group: 'workspace', defaultCombo: 'Mod+Shift+Z' },
  { id: 'toggleMagicBar', group: 'workspace', defaultCombo: 'Mod+K', allowInInput: true },
  { id: 'toggleSettings', group: 'workspace', defaultCombo: 'Mod+,', allowInInput: true },
  { id: 'toggleShortcuts', group: 'workspace', defaultCombo: '?' }
]

const STORAGE_KEY = 'directcut.customShortcuts.v1'
const listeners = new Set<() => void>()

export function subscribeShortcutChanges(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function notifyShortcutChanges(): void {
  for (const fn of listeners) fn()
}

export function loadShortcutOverrides(): Partial<Record<ShortcutActionId, string>> {
  try {
    const raw = readBrandStorage(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') return parsed as Partial<Record<ShortcutActionId, string>>
  } catch {
    // ignore
  }
  return {}
}

export function getActiveShortcutPreset(): ShortcutPresetId {
  return loadActiveShortcutPreset()
}

export function getEffectiveDefaultCombo(
  actionId: ShortcutActionId,
  preset: ShortcutPresetId = loadActiveShortcutPreset()
): string {
  const def = SHORTCUT_DEFS.find((d) => d.id === actionId)
  return getPresetDefaultCombo(actionId, def?.defaultCombo ?? '', preset)
}

export function applyShortcutPreset(preset: ShortcutPresetId): void {
  saveActiveShortcutPreset(preset)
  removeBrandStorage(STORAGE_KEY)
  notifyShortcutChanges()
}

export function getResolvedShortcuts(): Record<ShortcutActionId, string> {
  const preset = loadActiveShortcutPreset()
  const overrides = loadShortcutOverrides()
  const out = {} as Record<ShortcutActionId, string>
  for (const d of SHORTCUT_DEFS) {
    out[d.id] = overrides[d.id] ?? getPresetDefaultCombo(d.id, d.defaultCombo, preset)
  }
  return out
}

export function saveShortcutOverrides(overrides: Partial<Record<ShortcutActionId, string>>): void {
  if (Object.keys(overrides).length === 0) {
    removeBrandStorage(STORAGE_KEY)
  } else {
    writeBrandStorage(STORAGE_KEY, JSON.stringify(overrides))
  }
  notifyShortcutChanges()
}

export function rebindShortcut(
  actionId: ShortcutActionId,
  newCombo: string
): { conflictActionId: ShortcutActionId | null } {
  const resolved = getResolvedShortcuts()
  const overrides = loadShortcutOverrides()
  let conflictActionId: ShortcutActionId | null = null

  // Automatic conflict preemption: clear previous owner of newCombo
  for (const def of SHORTCUT_DEFS) {
    if (def.id !== actionId && resolved[def.id] === newCombo) {
      conflictActionId = def.id
      overrides[def.id] = ''
    }
  }
  const preset = loadActiveShortcutPreset()
  const targetDef = SHORTCUT_DEFS.find((d) => d.id === actionId)
  const effectiveDefault = targetDef ? getPresetDefaultCombo(actionId, targetDef.defaultCombo, preset) : ''
  if (targetDef && effectiveDefault === newCombo) {
    delete overrides[actionId]
  } else {
    overrides[actionId] = newCombo
  }
  saveShortcutOverrides(overrides)
  return { conflictActionId }
}

export function resetOneShortcut(actionId: ShortcutActionId): void {
  const overrides = loadShortcutOverrides()
  delete overrides[actionId]
  saveShortcutOverrides(overrides)
}

export function resetAllShortcuts(): void {
  saveShortcutOverrides({})
}

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Shift', 'Alt', 'AltGraph'])

export function eventToCombo(e: KeyboardEvent): string | null {
  if (e.isComposing || e.keyCode === 229) return null
  if (MODIFIER_KEYS.has(e.key)) return null

  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('Mod')
  if (e.altKey) parts.push('Alt')

  let mainKey = ''
  if (e.code === 'Space' || e.key === ' ') {
    mainKey = 'Space'
  } else if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    return '?'
  } else if ((e.key === '=' || e.key === '+' || e.code === 'Equal' || e.code === 'NumpadAdd') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    return '='
  } else if ((e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    return '-'
  } else if (e.key === ',' || e.code === 'Comma') {
    mainKey = ','
  } else if (e.key === 'Backspace') {
    mainKey = 'Delete'
  } else if (e.key.length === 1) {
    mainKey = e.key.toUpperCase()
  } else {
    mainKey = e.key
  }

  if (e.shiftKey) parts.push('Shift')
  parts.push(mainKey)
  return parts.join('+')
}

const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent)

export function formatComboDisplay(combo: string): string {
  if (!combo) return '—'
  return combo
    .split('+')
    .map((part) => {
      if (part === 'Mod') return isMac ? '⌘' : 'Ctrl'
      if (part === 'ArrowLeft') return '←'
      if (part === 'ArrowRight') return '→'
      if (part === 'ArrowUp') return '↑'
      if (part === 'ArrowDown') return '↓'
      if (part === 'Delete') return 'Del'
      return part
    })
    .join(' + ')
}

export function getShortcutLabel(id: ShortcutActionId, language: AppLanguage): string {
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'
  switch (id) {
    case 'playPause': return ex.scPlayPause
    case 'toggleLoop': return wb.scLoop
    case 'shuttleRev': return ex.scShuttleRev
    case 'shuttleFwd': return ex.scShuttleFwd
    case 'prevEdit': return wb.viewerPrevEdit
    case 'nextEdit': return wb.viewerNextEdit
    case 'prevFrame': return wb.viewerPrevFrame
    case 'nextFrame': return wb.viewerNextFrame
    case 'jumpBackSec': return zh ? '后退 1 秒' : 'Jump Back 1s'
    case 'jumpFwdSec': return zh ? '前进 1 秒' : 'Jump Forward 1s'
    case 'goHome': return zh ? '跳至开头' : 'Go to Start'
    case 'goEnd': return zh ? '跳至结尾' : 'Go to End'
    case 'toggleFullscreen': return wb.scFullscreen
    case 'audioScrubbing': return zh ? '开关音频擦洗' : 'Toggle Audio Scrubbing'
    case 'toolSelect': return zh ? '选择工具' : 'Select Tool'
    case 'toolBlade': return zh ? '剃刀切分工具' : 'Blade Tool'
    case 'toolSlip': return zh ? '滑移编辑工具 (Slip)' : 'Slip Tool'
    case 'split': return ex.scSplit
    case 'rippleTrimHead': return zh ? '波纹裁剪前端至播放头' : 'Ripple Trim Head'
    case 'rippleTrimTail': return zh ? '波纹裁剪后端至播放头' : 'Ripple Trim Tail'
    case 'copyClips': return wb.ctxCopyClips
    case 'cutClips': return wb.ctxCutClips
    case 'pasteClips': return wb.ctxPasteClips
    case 'duplicateClips': return ex.scDuplicate
    case 'copyAttrs': return zh ? '复制片段属性' : 'Copy Clip Attributes'
    case 'pasteAttrs': return zh ? '粘贴片段属性' : 'Paste Clip Attributes'
    case 'copyGrade': return zh ? '复制调色参数' : 'Copy Color Grade'
    case 'pasteGrade': return zh ? '粘贴调色参数' : 'Paste Color Grade'
    case 'addDissolve': return zh ? '添加叠化转场' : 'Add Dissolve Transition'
    case 'detachAudio': return zh ? '分离伴音' : 'Detach Audio'
    case 'freezeFrame': return zh ? '定格帧' : 'Freeze Frame'
    case 'reverse': return zh ? '切换倒放' : 'Reverse Clip'
    case 'addText': return zh ? '添加标题文字' : 'Add Title Text'
    case 'toggleMute': return ex.scMute
    case 'deleteClips': return zh ? '删除选中片段' : 'Delete Selected Clips'
    case 'rippleDeleteClips': return zh ? '波纹删除选中片段' : 'Ripple Delete Clips'
    case 'zoomIn': return zh ? '放大时间轴' : 'Zoom In Timeline'
    case 'zoomOut': return zh ? '缩小时间轴' : 'Zoom Out Timeline'
    case 'zoomFit': return ex.scZoomFit
    case 'toggleSnap': return zh ? '开关自动吸附' : 'Toggle Auto Snapping'
    case 'toggleMagnetic': return zh ? '开关主轨磁吸' : 'Toggle Main Track Magnet'
    case 'toggleSticky': return zh ? '开关波纹粘连' : 'Toggle Sticky / Ripple'
    case 'toggleSkim': return wb.scSkim
    case 'markIn': return zh ? '标记入点' : 'Mark In Point'
    case 'markOut': return zh ? '标记出点' : 'Mark Out Point'
    case 'clearInOut': return zh ? '清除入出点' : 'Clear In / Out'
    case 'addMarker': return ex.scAddMarker
    case 'revealInMedia': return wb.scRevealMedia
    case 'newTab': return ex.scNewTab
    case 'closeTab': return wb.scCloseTab
    case 'nextTab': return zh ? '下一个标签页' : 'Next Tab'
    case 'prevTab': return zh ? '上一个标签页' : 'Previous Tab'
    case 'openProject': return ex.scOpenProj
    case 'saveProject': return ex.scSaveProj
    case 'saveProjectAs': return zh ? '项目另存为' : 'Save Project As'
    case 'importMedia': return ex.scImportMedia
    case 'openExport': return wb.scExport
    case 'undo': return zh ? '撤销' : 'Undo'
    case 'redo': return zh ? '重做' : 'Redo'
    case 'toggleMagicBar': return ex.scMagicBar
    case 'toggleSettings': return ex.scSettings
    case 'toggleShortcuts': return ex.scToggleShortcuts
  }
}
