// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { useEffect, useRef } from 'react'
import { makeUuid, projectDuration, splitProjectAt, type Project } from '../types/project'
import {
  eventToCombo,
  getResolvedShortcuts,
  SHORTCUT_DEFS,
  subscribeShortcutChanges,
  type ShortcutActionId
} from '../utils/shortcuts'
import { isShortcutAllowedOnSurface, resolveShortcutSurface } from '../../../shared/shortcutSurface'

let shortcutRecordingActive = false

export function setShortcutRecordingActive(active: boolean): void {
  shortcutRecordingActive = active
}

export interface EditorShortcutsHandlers {
  projectRef: React.MutableRefObject<Project>
  playheadRef: React.MutableRefObject<number>
  selectedClipIdRef: React.MutableRefObject<string | null>
  selectedClipIdsRef: React.MutableRefObject<Set<string>>
  fullscreenViewerRef: React.MutableRefObject<boolean>
  togglePlayback: () => Promise<void> | void
  toggleLoop: () => void
  stepShuttle: (dir: 'reverse' | 'stop' | 'forward') => Promise<void> | void
  stopPlayback: () => Promise<void> | void
  seekTo: (t: number, scrubAudio?: boolean) => void
  jumpToAdjacentEdit: (dir: 'prev' | 'next') => void
  doUndo: () => void
  doRedo: () => void
  handleSaveRoom: (forceSaveAs?: boolean) => Promise<void> | void
  handleOpenRoom: () => Promise<void> | void
  importFiles: (paths: string[]) => Promise<unknown> | void
  createNewTab: () => void
  closeActiveTab: () => void
  cycleTab: (delta: 1 | -1) => void
  handleCopyClips: () => void
  handleCutClips: () => void
  handlePasteClips: () => void
  handleDuplicateClips: () => void
  handleCopyAttributes: () => void
  handlePasteAttributes: () => void
  handleCopyGrade?: () => void
  handlePasteGrade?: () => void
  handleAddDissolve?: () => void
  handleDetachAudio?: () => void
  handleFreezeFrame?: () => void
  handleReverse?: () => void
  handleAddText?: () => void
  handleToggleMuteClips: () => void
  handleDeleteClips: (ids: Set<string>, ripple: boolean) => void
  handleRippleTrim: (side: 'head' | 'tail') => void
  onRevealSelectedInMedia: () => void
  mutateProject: (fn: (prev: Project) => Project) => void
  onToggleFullscreen: () => void
  onExitFullscreen: () => void
  onToggleAudioScrubbing?: () => void
  onOpenExport: () => void
  onToggleMagicBar: () => void
  onToggleSettings: () => void
  onToggleShortcuts: () => void
  onZoomIn?: () => void
  onZoomOut?: () => void
  onZoomFit: () => void
  onSetTool: (t: 'select' | 'blade' | 'slip') => void
  onToggleSnap: () => void
  onToggleMagnetic?: () => void
  onToggleSticky: () => void
  onToggleSkim: () => void
  onClearedInOutToast: () => void
}

// Dynamic customizable Editroom keyboard shortcuts (strictly isolated from text inputs, CJK IME, & shortcut recorder).
export function useEditorShortcuts(handlers: EditorShortcutsHandlers): void {
  const ref = useRef(handlers)
  ref.current = handlers

  useEffect(() => {
    let comboToAction = new Map<string, ShortcutActionId>()
    const allowInInputSet = new Set<ShortcutActionId>(
      SHORTCUT_DEFS.filter((d) => d.allowInInput).map((d) => d.id)
    )

    const rebuildMap = (): void => {
      const resolved = getResolvedShortcuts()
      const m = new Map<string, ShortcutActionId>()
      for (const def of SHORTCUT_DEFS) {
        const c = resolved[def.id]
        if (c) m.set(c, def.id)
      }
      comboToAction = m
    }

    rebuildMap()
    const unsub = subscribeShortcutChanges(rebuildMap)

    const onKey = (e: KeyboardEvent): void => {
      if (shortcutRecordingActive) return
      if (e.isComposing || e.keyCode === 229) return
      const h = ref.current

      // Escape exits fullscreen viewer cleanly
      if (e.key === 'Escape' && h.fullscreenViewerRef.current) {
        e.preventDefault()
        h.onExitFullscreen()
        return
      }

      const combo = eventToCombo(e)
      if (!combo) return
      const action = comboToAction.get(combo)
      if (!action) return

      const targetEl = e.target as HTMLElement | null
      const tag = targetEl?.tagName
      const inInput =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(targetEl?.isContentEditable)
      // Never steal printable text-entry keys (e.g. rebound single letters/symbols without Ctrl/Cmd/Alt) from text fields
      const typesText = !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1
      if (inInput && (!allowInInputSet.has(action) || typesText)) return

      // Enforce `data-shortcut-surface` focus-scoping to prevent cross-panel accidental edits/deletes
      const activeEl = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null
      const surface = resolveShortcutSurface(targetEl && targetEl !== document.body ? targetEl : activeEl)
      if (!isShortcutAllowedOnSurface(action, surface)) return

      const dispatch = (act: ShortcutActionId): void => {
        switch (act) {
          case 'playPause':
            e.preventDefault()
            void h.togglePlayback()
            break
          case 'toggleLoop':
            e.preventDefault()
            h.toggleLoop()
            break
          case 'shuttleRev':
            e.preventDefault()
            void h.stepShuttle('reverse')
            break
          case 'shuttleFwd':
            e.preventDefault()
            void h.stepShuttle('forward')
            break
          case 'prevEdit':
            e.preventDefault()
            h.jumpToAdjacentEdit('prev')
            break
          case 'nextEdit':
            e.preventDefault()
            h.jumpToAdjacentEdit('next')
            break
          case 'prevFrame':
            e.preventDefault()
            void h.stopPlayback()
            h.seekTo(h.playheadRef.current - 1 / Math.max(1, h.projectRef.current.fps || 30))
            break
          case 'nextFrame':
            e.preventDefault()
            void h.stopPlayback()
            h.seekTo(h.playheadRef.current + 1 / Math.max(1, h.projectRef.current.fps || 30))
            break
          case 'jumpBackSec':
            e.preventDefault()
            void h.stopPlayback()
            h.seekTo(h.playheadRef.current - 1.0)
            break
          case 'jumpFwdSec':
            e.preventDefault()
            void h.stopPlayback()
            h.seekTo(h.playheadRef.current + 1.0)
            break
          case 'goHome':
            e.preventDefault()
            void h.stopPlayback()
            h.seekTo(0)
            break
          case 'goEnd':
            e.preventDefault()
            void h.stopPlayback()
            h.seekTo(projectDuration(h.projectRef.current))
            break
          case 'toggleFullscreen':
            e.preventDefault()
            h.onToggleFullscreen()
            break
          case 'audioScrubbing':
            e.preventDefault()
            h.onToggleAudioScrubbing?.()
            break
          case 'toolSelect':
            h.onSetTool('select')
            break
          case 'toolBlade':
            h.onSetTool('blade')
            break
          case 'toolSlip':
            h.onSetTool('slip')
            break
          case 'split': {
            const targets =
              h.selectedClipIdsRef.current.size > 0
                ? h.selectedClipIdsRef.current
                : h.selectedClipIdRef.current
                  ? new Set([h.selectedClipIdRef.current])
                  : undefined
            h.mutateProject((prev) => splitProjectAt(prev, h.playheadRef.current, targets))
            break
          }
          case 'rippleTrimHead':
            e.preventDefault()
            h.handleRippleTrim('head')
            break
          case 'rippleTrimTail':
            e.preventDefault()
            h.handleRippleTrim('tail')
            break
          case 'copyClips':
            e.preventDefault()
            h.handleCopyClips()
            break
          case 'cutClips':
            e.preventDefault()
            h.handleCutClips()
            break
          case 'pasteClips':
            e.preventDefault()
            h.handlePasteClips()
            break
          case 'duplicateClips':
            e.preventDefault()
            h.handleDuplicateClips()
            break
          case 'copyAttrs':
            e.preventDefault()
            h.handleCopyAttributes()
            break
          case 'pasteAttrs':
            e.preventDefault()
            h.handlePasteAttributes()
            break
          case 'copyGrade':
            e.preventDefault()
            h.handleCopyGrade?.()
            break
          case 'pasteGrade':
            e.preventDefault()
            h.handlePasteGrade?.()
            break
          case 'addDissolve':
            e.preventDefault()
            h.handleAddDissolve?.()
            break
          case 'detachAudio':
            e.preventDefault()
            h.handleDetachAudio?.()
            break
          case 'freezeFrame':
            e.preventDefault()
            h.handleFreezeFrame?.()
            break
          case 'reverse':
            e.preventDefault()
            h.handleReverse?.()
            break
          case 'addText':
            e.preventDefault()
            h.handleAddText?.()
            break
          case 'toggleMute':
            if (h.selectedClipIdsRef.current.size > 0 || h.selectedClipIdRef.current) {
              e.preventDefault()
              h.handleToggleMuteClips()
            }
            break
          case 'deleteClips':
          case 'rippleDeleteClips': {
            const targets =
              h.selectedClipIdsRef.current.size > 0
                ? h.selectedClipIdsRef.current
                : h.selectedClipIdRef.current
                  ? new Set([h.selectedClipIdRef.current])
                  : new Set<string>()
            if (targets.size > 0) {
              e.preventDefault()
              h.handleDeleteClips(targets, act === 'rippleDeleteClips')
            }
            break
          }
          case 'zoomIn':
            e.preventDefault()
            h.onZoomIn?.()
            break
          case 'zoomOut':
            e.preventDefault()
            h.onZoomOut?.()
            break
          case 'zoomFit':
            e.preventDefault()
            h.onZoomFit()
            break
          case 'toggleSnap':
            h.onToggleSnap()
            break
          case 'toggleMagnetic':
            h.onToggleMagnetic?.()
            break
          case 'toggleSticky':
            h.onToggleSticky()
            break
          case 'toggleSkim':
            e.preventDefault()
            h.onToggleSkim()
            break
          case 'markIn':
            h.mutateProject((prev) => ({ ...prev, inPoint: h.playheadRef.current }))
            break
          case 'markOut':
            h.mutateProject((prev) => ({ ...prev, outPoint: h.playheadRef.current }))
            break
          case 'clearInOut':
            e.preventDefault()
            h.mutateProject((prev) => ({ ...prev, inPoint: undefined, outPoint: undefined }))
            h.onClearedInOutToast()
            break
          case 'addMarker':
            h.mutateProject((prev) => ({
              ...prev,
              markers: [
                ...(prev.markers ?? []),
                { id: makeUuid(), time: h.playheadRef.current, name: `Marker ${(prev.markers?.length ?? 0) + 1}`, tint: 'yellow' }
              ]
            }))
            break
          case 'revealInMedia':
            e.preventDefault()
            h.onRevealSelectedInMedia()
            break
          case 'newTab':
            e.preventDefault()
            h.createNewTab()
            break
          case 'closeTab':
            e.preventDefault()
            h.closeActiveTab()
            break
          case 'nextTab':
            e.preventDefault()
            h.cycleTab(1)
            break
          case 'prevTab':
            e.preventDefault()
            h.cycleTab(-1)
            break
          case 'openProject':
            e.preventDefault()
            void h.handleOpenRoom()
            break
          case 'saveProject':
            e.preventDefault()
            void h.handleSaveRoom(false)
            break
          case 'saveProjectAs':
            e.preventDefault()
            void h.handleSaveRoom(true)
            break
          case 'importMedia':
            e.preventDefault()
            void window.directCut?.openImportDialog().then((p) => h.importFiles(p))
            break
          case 'openExport':
            e.preventDefault()
            h.onOpenExport()
            break
          case 'undo':
            e.preventDefault()
            h.doUndo()
            break
          case 'redo':
            e.preventDefault()
            h.doRedo()
            break
          case 'toggleMagicBar':
            e.preventDefault()
            h.onToggleMagicBar()
            break
          case 'toggleSettings':
            e.preventDefault()
            h.onToggleSettings()
            break
          case 'toggleShortcuts':
            e.preventDefault()
            h.onToggleShortcuts()
            break
        }
      }

      dispatch(action)
    }

    window.addEventListener('keydown', onKey)
    return () => {
      unsub()
      window.removeEventListener('keydown', onKey)
    }
  }, [])
}
