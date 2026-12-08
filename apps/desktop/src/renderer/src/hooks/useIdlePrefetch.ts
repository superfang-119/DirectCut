import { useEffect } from 'react'

type PrefetchTask = () => Promise<unknown>

/**
 * Quietly warms `React.lazy` heavy modal/panel chunks during browser idle slices
 * after initial first-paint settles, eliminating first-open jitter without hurting startup speed.
 */
export function useIdlePrefetch(tasks: readonly PrefetchTask[], initialDelayMs = 2200): void {
  useEffect(() => {
    if (tasks.length === 0) return
    let cancelled = false
    let idleHandle: number | null = null
    let nextIdx = 0

    const scheduleNext = (): void => {
      if (cancelled || nextIdx >= tasks.length) return
      const runOne = (): void => {
        if (cancelled || nextIdx >= tasks.length) return
        const task = tasks[nextIdx++]
        void task()
          .catch(() => {
            // ignore prefetch chunk errors
          })
          .finally(() => {
            if (!cancelled && nextIdx < tasks.length) {
              scheduleNext()
            }
          })
      }

      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        idleHandle = window.requestIdleCallback(() => runOne(), { timeout: 4000 })
      } else {
        idleHandle = window.setTimeout(runOne, 350)
      }
    }

    const bootTimer = window.setTimeout(scheduleNext, initialDelayMs)

    return () => {
      cancelled = true
      window.clearTimeout(bootTimer)
      if (idleHandle !== null) {
        if (typeof window !== 'undefined' && typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleHandle)
        } else {
          window.clearTimeout(idleHandle)
        }
      }
    }
    // Intentionally run once after first mount with static lazy import list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}
