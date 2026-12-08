/**
 * `data-shortcut-surface` focus-scoping rules preventing cross-panel accidental edits/deletes.
 * Zero DOM runtime requirement (operates on lightweight element-like objects for direct Node unit testing).
 */

export type ShortcutSurface = 'global' | 'timeline' | 'media' | 'inspector' | 'viewer' | 'modal' | 'transcript'

const VALID_SURFACES = new Set<ShortcutSurface>([
  'global',
  'timeline',
  'media',
  'inspector',
  'viewer',
  'modal',
  'transcript'
])

export interface SurfaceElementLike {
  getAttribute?: (name: string) => string | null
  closest?: (selector: string) => SurfaceElementLike | null
  parentElement?: SurfaceElementLike | null
}

/**
 * Walks up from the focused/target element to discover the nearest `data-shortcut-surface` zone.
 */
export function resolveShortcutSurface(target: SurfaceElementLike | null | undefined): ShortcutSurface {
  if (!target) return 'global'
  if (typeof target.closest === 'function') {
    const host = target.closest('[data-shortcut-surface]')
    const val = host?.getAttribute?.('data-shortcut-surface')?.trim().toLowerCase() as ShortcutSurface | undefined
    if (val && VALID_SURFACES.has(val)) return val
  }
  let cur: SurfaceElementLike | null | undefined = target
  for (let depth = 0; cur && depth < 32; depth++) {
    const val = cur.getAttribute?.('data-shortcut-surface')?.trim().toLowerCase() as ShortcutSurface | undefined
    if (val && VALID_SURFACES.has(val)) return val
    cur = cur.parentElement
  }
  return 'global'
}

/** Destructive / clip-level timeline actions that must NOT fire when focus is inside Media Library, Inspector, Modal or Transcript */
const TIMELINE_CLIP_DESTRUCTIVE_ACTIONS = new Set<string>([
  'deleteClips',
  'rippleDeleteClips',
  'rippleTrimHead',
  'rippleTrimTail',
  'cutClips',
  'pasteClips',
  'duplicateClips',
  'detachAudio',
  'reverseClip',
  'freezeFrame',
  'toggleMuteClips',
  'split'
])

/** Actions allowed even while a modal dialog or transcript editor holds focus */
const MODAL_SAFE_ACTIONS = new Set<string>([
  'toggleMagicBar',
  'toggleSettings',
  'saveProject',
  'saveProjectAs',
  'undo',
  'redo'
])

/**
 * Evaluates whether a resolved keyboard shortcut action is permitted on the current focus surface.
 */
export function isShortcutAllowedOnSurface(action: string, surface: ShortcutSurface): boolean {
  if (surface === 'modal') {
    return MODAL_SAFE_ACTIONS.has(action)
  }
  if (surface === 'transcript') {
    // Allow transport & undo/save inside transcript editor, but block destructive timeline clip deletions
    return !TIMELINE_CLIP_DESTRUCTIVE_ACTIONS.has(action)
  }
  if (surface === 'media' || surface === 'inspector') {
    // Never let Delete/Backspace/Q/W/S/Ctrl+X accidentally nuke timeline clips while working in Media Bin or Inspector
    return !TIMELINE_CLIP_DESTRUCTIVE_ACTIONS.has(action)
  }
  return true
}
