// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { useEffect, useRef } from 'react'

export function useDialogA11y(
  open: boolean,
  onClose: () => void,
  opts?: { busy?: boolean; focusContainer?: boolean }
): React.RefObject<HTMLDivElement | null> {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const busyRef = useRef(Boolean(opts?.busy))
  busyRef.current = Boolean(opts?.busy)

  useEffect(() => {
    if (!open) return
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null

    if (opts?.focusContainer !== false) {
      const focusNow = (): void => {
        const el = containerRef.current
        if (!el) return
        if (!el.contains(document.activeElement)) {
          el.focus({ preventScroll: true })
        }
      }
      focusNow()
      window.setTimeout(focusNow, 0)
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (busyRef.current) return
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)

    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      if (prevFocused && document.contains(prevFocused)) {
        try {
          prevFocused.focus({ preventScroll: true })
        } catch {
          // ignore unfocusable element
        }
      }
    }
  }, [open, opts?.focusContainer])

  return containerRef
}
