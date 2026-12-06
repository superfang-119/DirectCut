import { useEffect, useRef } from 'react'
import { makeUuid, projectDuration, splitProjectAt, type Project } from '../types/project'

export interface EditorShortcutsHandlers {
  projectRef: React.MutableRefObject<Project>
  playheadRef: React.MutableRefObject<number>
  selectedClipIdRef: React.MutableRefObject<string | null>
  selectedClipIdsRef: React.MutableRefObject<Set<string>>
  togglePlayback: () => Promise<void> | void
  stepShuttle: (dir: 'reverse' | 'stop' | 'forward') => Promise<void> | void
  stopPlayback: () => Promise<void> | void
  seekTo: (t: number, scrubAudio?: boolean) => void
  doUndo: () => void
  doRedo: () => void
  handleSaveRoom: (forceSaveAs?: boolean) => Promise<void> | void
  handleOpenRoom: () => Promise<void> | void
  importFiles: (paths: string[]) => Promise<void> | void
  createNewTab: () => void
  handleDuplicateClips: () => void
  handleCopyAttributes: () => void
  handlePasteAttributes: () => void
  handleToggleMuteClips: () => void
  handleDeleteClips: (ids: Set<string>, ripple: boolean) => void
  handleRippleTrim: (side: 'head' | 'tail') => void
  mutateProject: (fn: (prev: Project) => Project) => void
  onToggleMagicBar: () => void
  onToggleSettings: () => void
  onToggleShortcuts: () => void
  onZoomFit: () => void
  onSetTool: (t: 'select' | 'blade') => void
  onToggleSnap: () => void
  onToggleSticky: () => void
  onClearedInOutToast: () => void
}

// Global Editroom keyboard shortcuts (strictly isolated from text inputs & CJK IME composition).
export function useEditorShortcuts(handlers: EditorShortcutsHandlers): void {
  const ref = useRef(handlers)
  ref.current = handlers

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return
      const h = ref.current

      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        h.onToggleMagicBar()
        return
      }
      if (mod && (e.key === ',' || e.code === 'Comma')) {
        e.preventDefault()
        h.onToggleSettings()
        return
      }

      const targetEl = e.target as HTMLElement | null
      const tag = targetEl?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) return

      const keyLower = e.key.toLowerCase()

      if (mod && keyLower === 'z') {
        e.preventDefault()
        if (e.shiftKey) h.doRedo()
        else h.doUndo()
        return
      }
      if (mod && keyLower === 's') {
        e.preventDefault()
        void h.handleSaveRoom(e.shiftKey)
        return
      }
      if (mod && keyLower === 'o') {
        e.preventDefault()
        void h.handleOpenRoom()
        return
      }
      if (mod && keyLower === 'i') {
        e.preventDefault()
        void window.openEditroom?.openImportDialog().then((p) => h.importFiles(p))
        return
      }
      if (mod && keyLower === 'n') {
        e.preventDefault()
        h.createNewTab()
        return
      }
      if (mod && keyLower === 'd') {
        e.preventDefault()
        h.handleDuplicateClips()
        return
      }
      if (mod && e.shiftKey && keyLower === 'c') {
        e.preventDefault()
        h.handleCopyAttributes()
        return
      }
      if (mod && e.shiftKey && keyLower === 'v') {
        e.preventDefault()
        h.handlePasteAttributes()
        return
      }

      if (mod || e.altKey) return

      if (e.key === '?') {
        e.preventDefault()
        h.onToggleShortcuts()
      } else if (e.code === 'Space') {
        e.preventDefault()
        void h.togglePlayback()
      } else if (keyLower === 'z') {
        e.preventDefault()
        h.onZoomFit()
      } else if (keyLower === 'j') {
        e.preventDefault()
        void h.stepShuttle('reverse')
      } else if (keyLower === 'k') {
        e.preventDefault()
        void h.stepShuttle('stop')
      } else if (keyLower === 'l') {
        e.preventDefault()
        void h.stepShuttle('forward')
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        void h.stopPlayback()
        const delta = e.shiftKey ? 1.0 : 1 / Math.max(1, h.projectRef.current.fps || 30)
        h.seekTo(h.playheadRef.current - delta)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        void h.stopPlayback()
        const delta = e.shiftKey ? 1.0 : 1 / Math.max(1, h.projectRef.current.fps || 30)
        h.seekTo(h.playheadRef.current + delta)
      } else if (e.key === 'Home') {
        e.preventDefault()
        void h.stopPlayback()
        h.seekTo(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        void h.stopPlayback()
        h.seekTo(projectDuration(h.projectRef.current))
      } else if (keyLower === 'q') {
        e.preventDefault()
        h.handleRippleTrim('head')
      } else if (keyLower === 'w') {
        e.preventDefault()
        h.handleRippleTrim('tail')
      } else if (keyLower === 'd') {
        if (h.selectedClipIdsRef.current.size > 0 || h.selectedClipIdRef.current) {
          e.preventDefault()
          h.handleToggleMuteClips()
        }
      } else if (keyLower === 'x') {
        e.preventDefault()
        h.mutateProject((prev) => ({ ...prev, inPoint: undefined, outPoint: undefined }))
        h.onClearedInOutToast()
      } else if (keyLower === 'v') {
        h.onSetTool('select')
      } else if (keyLower === 'c') {
        h.onSetTool('blade')
      } else if (keyLower === 's') {
        h.onToggleSnap()
      } else if (keyLower === 'r') {
        h.onToggleSticky()
      } else if (keyLower === 'b') {
        const targets = h.selectedClipIdsRef.current.size > 0
          ? h.selectedClipIdsRef.current
          : h.selectedClipIdRef.current
            ? new Set([h.selectedClipIdRef.current])
            : undefined
        h.mutateProject((prev) => splitProjectAt(prev, h.playheadRef.current, targets))
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const targets = h.selectedClipIdsRef.current.size > 0
          ? h.selectedClipIdsRef.current
          : h.selectedClipIdRef.current
            ? new Set([h.selectedClipIdRef.current])
            : new Set<string>()
        if (targets.size > 0) {
          e.preventDefault()
          h.handleDeleteClips(targets, e.shiftKey)
        }
      } else if (keyLower === 'm') {
        h.mutateProject((prev) => ({
          ...prev,
          markers: [
            ...(prev.markers ?? []),
            { id: makeUuid(), time: h.playheadRef.current, name: `Marker ${(prev.markers?.length ?? 0) + 1}`, tint: 'yellow' }
          ]
        }))
      } else if (keyLower === 'i') {
        h.mutateProject((prev) => ({ ...prev, inPoint: h.playheadRef.current }))
      } else if (keyLower === 'o') {
        h.mutateProject((prev) => ({ ...prev, outPoint: h.playheadRef.current }))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
