// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { useEffect, useRef } from 'react'
import { SHELL_STAGES, type ShellStageId } from './stages'

export interface GlobalShortcutHandlers {
  activeStage: ShellStageId
  editOnlyMode: boolean
  hasModalOpen: boolean
  onSelectStage: (stage: ShellStageId) => void
  onToggleCommandPalette: () => void
  onOpenCrewSwitcher?: () => void
  onOpenSettings: () => void
  onSave: (forceSaveAs: boolean) => void
  onOpenProject: () => void
  onUndo: () => void
  onRedo: () => void
  onCycleTab: (delta: 1 | -1) => void
  onEscape: () => boolean
  // Produce stage scoped shortcuts
  onProduceRenderDraft: () => void
  onProduceBatchDraft: () => void
  onProducePrevShot: () => void
  onProduceNextShot: () => void
  onProducePrevTake: () => void
  onProduceNextTake: () => void
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable)
}

/**
 * DirectCut v2.0.0 Scoped Global Shortcuts (Decision D6).
 *
 * Runs in capture phase so global stage switching (`Ctrl+1–9`, `Alt+0` Video), unified `Ctrl+K`,
 * and Produce-stage bindings (`R`, `Shift+R`, `←/→`, `[ ]`) take deterministic
 * precedence without colliding with DirectCut's Edit-stage `useEditorShortcuts`.
 *
 * When a text input is focused, ONLY `Ctrl+S` and `Esc` are handled.
 */
export function useGlobalShortcuts(handlers: GlobalShortcutHandlers): void {
  const ref = useRef(handlers)
  ref.current = handlers

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return
      const h = ref.current
      const mod = e.ctrlKey || e.metaKey
      const key = e.key
      const lower = key.toLowerCase()
      const inInput = isEditableElement(e.target)

      // Escape: always allowed (even inside inputs / modals)
      if (key === 'Escape') {
        if (h.onEscape()) {
          e.preventDefault()
          e.stopPropagation()
        }
        return
      }

      // Ctrl+S / Ctrl+Shift+S: allowed even while focused inside an input (D6)
      if (mod && !e.altKey && lower === 's') {
        e.preventDefault()
        e.stopPropagation()
        h.onSave(e.shiftKey)
        return
      }

      // Strict input focus guard (D6): no other shortcuts fire while typing
      if (inInput) return

      // Ctrl+1..9: switch stages globally (Ctrl+7 Music, Ctrl+8 Voice, Ctrl+9 Image).
      // Ctrl+0 is intentionally left free for Infinite Canvas fit-view / zoom reset.
      if (mod && !e.altKey && !e.shiftKey && key >= '1' && key <= '9') {
        const num = Number(key)
        const targetStage = SHELL_STAGES.find((s) => s.shortcutNum === num)
        if (targetStage) {
          if (h.editOnlyMode && targetStage.aiStage) {
            e.preventDefault()
            e.stopPropagation()
            return
          }
          e.preventDefault()
          e.stopPropagation()
          h.onSelectStage(targetStage.id)
        }
        return
      }

      // Alt+0: open dedicated Video stage globally (no collision with NLE or Canvas bindings)
      if (e.altKey && !mod && !e.shiftKey && key === '0') {
        const videoStage = SHELL_STAGES.find((s) => s.id === 'video')
        e.preventDefault()
        e.stopPropagation()
        if (videoStage && !(h.editOnlyMode && videoStage.aiStage)) {
          h.onSelectStage(videoStage.id)
        }
        return
      }

      // Ctrl+K: unified Command Palette + Magic AI (D5)
      if (mod && !e.altKey && !e.shiftKey && lower === 'k') {
        e.preventDefault()
        e.stopPropagation()
        h.onToggleCommandPalette()
        return
      }

      // Ctrl+Shift+J: 0.5s fuzzy jump across Agent Crew desks
      if (mod && !e.altKey && e.shiftKey && lower === 'j' && !h.editOnlyMode && h.onOpenCrewSwitcher) {
        e.preventDefault()
        e.stopPropagation()
        h.onOpenCrewSwitcher()
        return
      }

      // Ctrl+, : open Settings
      if (mod && !e.altKey && !e.shiftKey && key === ',') {
        e.preventDefault()
        e.stopPropagation()
        h.onOpenSettings()
        return
      }

      // Ctrl+Tab / Ctrl+Shift+Tab: switch project tabs globally
      if (e.ctrlKey && !e.altKey && key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        h.onCycleTab(e.shiftKey ? -1 : 1)
        return
      }

      // Ctrl+O: open project globally
      if (mod && !e.altKey && !e.shiftKey && lower === 'o') {
        e.preventDefault()
        e.stopPropagation()
        h.onOpenProject()
        return
      }

      // Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z: routed by active stage (Edit vs Studio)
      if (mod && !e.altKey && lower === 'z') {
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) h.onRedo()
        else h.onUndo()
        return
      }
      if (mod && !e.altKey && !e.shiftKey && lower === 'y') {
        e.preventDefault()
        e.stopPropagation()
        h.onRedo()
        return
      }

      // Do not fire stage-local shortcuts while a modal/command palette is open
      if (h.hasModalOpen) return

      // Produce-stage scoped single-key shortcuts (D6)
      if (h.activeStage === 'produce' && !mod && !e.altKey) {
        if (lower === 'r') {
          e.preventDefault()
          e.stopPropagation()
          if (e.shiftKey) h.onProduceBatchDraft()
          else h.onProduceRenderDraft()
          return
        }
        if (key === 'ArrowLeft') {
          e.preventDefault()
          e.stopPropagation()
          h.onProducePrevShot()
          return
        }
        if (key === 'ArrowRight') {
          e.preventDefault()
          e.stopPropagation()
          h.onProduceNextShot()
          return
        }
        if (key === '[') {
          e.preventDefault()
          e.stopPropagation()
          h.onProducePrevTake()
          return
        }
        if (key === ']') {
          e.preventDefault()
          e.stopPropagation()
          h.onProduceNextTake()
          return
        }
      }
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
}
