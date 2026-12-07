import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'

export type ShortcutGroupId = 'playback' | 'timeline' | 'workspace'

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
  | 'toolSelect'
  | 'toolBlade'
  | 'split'
  | 'rippleTrimHead'
  | 'rippleTrimTail'
  | 'copyClips'
  | 'cutClips'
  | 'pasteClips'
  | 'duplicateClips'
  | 'copyAttrs'
  | 'pasteAttrs'
  | 'toggleMute'
  | 'deleteClips'
  | 'rippleDeleteClips'
  | 'zoomFit'
  | 'toggleSnap'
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

  // Timeline
  { id: 'toolSelect', group: 'timeline', defaultCombo: 'V' },
  { id: 'toolBlade', group: 'timeline', defaultCombo: 'C' },
  { id: 'split', group: 'timeline', defaultCombo: 'B' },
  { id: 'rippleTrimHead', group: 'timeline', defaultCombo: 'Q' },
  { id: 'rippleTrimTail', group: 'timeline', defaultCombo: 'W' },
  { id: 'copyClips', group: 'timeline', defaultCombo: 'Mod+C' },
  { id: 'cutClips', group: 'timeline', defaultCombo: 'Mod+X' },
  { id: 'pasteClips', group: 'timeline', defaultCombo: 'Mod+V' },
  { id: 'duplicateClips', group: 'timeline', defaultCombo: 'Mod+D' },
  { id: 'copyAttrs', group: 'timeline', defaultCombo: 'Mod+Shift+C' },
  { id: 'pasteAttrs', group: 'timeline', defaultCombo: 'Mod+Shift+V' },
  { id: 'toggleMute', group: 'timeline', defaultCombo: 'D' },
  { id: 'deleteClips', group: 'timeline', defaultCombo: 'Delete' },
  { id: 'rippleDeleteClips', group: 'timeline', defaultCombo: 'Shift+Delete' },
  { id: 'zoomFit', group: 'timeline', defaultCombo: 'Z' },
  { id: 'toggleSnap', group: 'timeline', defaultCombo: 'S' },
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

const STORAGE_KEY = 'openeditroom.customShortcuts.v1'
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
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') return parsed as Partial<Record<ShortcutActionId, string>>
  } catch {
    // ignore
  }
  return {}
}

export function getResolvedShortcuts(): Record<ShortcutActionId, string> {
  const overrides = loadShortcutOverrides()
  const out = {} as Record<ShortcutActionId, string>
  for (const d of SHORTCUT_DEFS) {
    out[d.id] = overrides[d.id] ?? d.defaultCombo
  }
  return out
}

export function saveShortcutOverrides(overrides: Partial<Record<ShortcutActionId, string>>): void {
  try {
    if (Object.keys(overrides).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY)
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides))
    }
  } catch {
    // ignore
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
  const targetDef = SHORTCUT_DEFS.find((d) => d.id === actionId)
  if (targetDef && targetDef.defaultCombo === newCombo) {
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
  switch (id) {
    case 'playPause': return ex.scPlayPause
    case 'toggleLoop': return wb.scLoop
    case 'shuttleRev': return ex.scShuttleRev
    case 'shuttleFwd': return ex.scShuttleFwd
    case 'prevEdit': return wb.viewerPrevEdit
    case 'nextEdit': return wb.viewerNextEdit
    case 'prevFrame': return wb.viewerPrevFrame
    case 'nextFrame': return wb.viewerNextFrame
    case 'jumpBackSec': return `${ex.scJumpSec} (−1s)`
    case 'jumpFwdSec': return `${ex.scJumpSec} (+1s)`
    case 'goHome': return `${ex.scHomeEnd} (Start)`
    case 'goEnd': return `${ex.scHomeEnd} (End)`
    case 'toggleFullscreen': return wb.scFullscreen
    case 'toolSelect': return `${ex.scSelectBlade} (Select)`
    case 'toolBlade': return `${ex.scSelectBlade} (Blade)`
    case 'split': return ex.scSplit
    case 'rippleTrimHead': return `${ex.scRippleTrim} (Head)`
    case 'rippleTrimTail': return `${ex.scRippleTrim} (Tail)`
    case 'copyClips': return wb.ctxCopyClips
    case 'cutClips': return wb.ctxCutClips
    case 'pasteClips': return wb.ctxPasteClips
    case 'duplicateClips': return ex.scDuplicate
    case 'copyAttrs': return ex.scCopyPasteAttr + ' (Copy)'
    case 'pasteAttrs': return ex.scCopyPasteAttr + ' (Paste)'
    case 'toggleMute': return ex.scMute
    case 'deleteClips': return ex.scDeleteRipple
    case 'rippleDeleteClips': return `${ex.scDeleteRipple} (Ripple)`
    case 'zoomFit': return ex.scZoomFit
    case 'toggleSnap': return `${ex.scSnapSticky} (Snap)`
    case 'toggleSticky': return `${ex.scSnapSticky} (Sticky)`
    case 'toggleSkim': return wb.scSkim
    case 'markIn': return `${ex.scInOutClear} (In)`
    case 'markOut': return `${ex.scInOutClear} (Out)`
    case 'clearInOut': return `${ex.scInOutClear} (Clear)`
    case 'addMarker': return ex.scAddMarker
    case 'revealInMedia': return wb.scRevealMedia
    case 'newTab': return ex.scNewTab
    case 'closeTab': return wb.scCloseTab
    case 'nextTab': return `${wb.scNextTab} (+)`
    case 'prevTab': return `${wb.scNextTab} (−)`
    case 'openProject': return ex.scOpenProj
    case 'saveProject': return ex.scSaveProj
    case 'saveProjectAs': return `${ex.scSaveProj} (As)`
    case 'importMedia': return ex.scImportMedia
    case 'openExport': return wb.scExport
    case 'undo': return `${ex.scUndoRedo} (Undo)`
    case 'redo': return `${ex.scUndoRedo} (Redo)`
    case 'toggleMagicBar': return ex.scMagicBar
    case 'toggleSettings': return ex.scSettings
    case 'toggleShortcuts': return ex.scToggleShortcuts
  }
}
