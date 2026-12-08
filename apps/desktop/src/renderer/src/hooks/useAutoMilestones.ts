import { useEffect, useRef } from 'react'
import type { Project } from '../types/project'

interface UseAutoMilestonesOptions {
  projectRef: React.MutableRefObject<Project>
  projectPath: string
  projectTitle: string
  /** Incrementing edit counter / revision token whenever the project mutates */
  editRevision: number
  enabled?: boolean
  idleDelayMs?: number
  maxIntervalMs?: number
}

/**
 * Automatic rolling version milestones (30s idle debounce + 5-minute ceiling):
 * Persists deduplicated auto snapshots into `<ai_cache_root>/Versions/<projectKey>/`
 * via `window.directCut.versionsAction`, sharing storage with C++ MCP `#77 manage_versions`.
 * Strictly clears all timers and resets revision tracking on tab/project switches to prevent cross-tab contamination.
 */
export function useAutoMilestones({
  projectRef,
  projectPath,
  projectTitle,
  editRevision,
  enabled = true,
  idleDelayMs = 30_000,
  maxIntervalMs = 5 * 60_000
}: UseAutoMilestonesOptions): void {
  const projectIdentity = `${projectPath || ''}|${projectTitle || 'Untitled.room'}`
  const projectIdentityRef = useRef<string>(projectIdentity)
  const lastSavedRevisionRef = useRef<number>(editRevision)
  const lastMilestoneAtRef = useRef<number>(Date.now())
  const idleTimerRef = useRef<number | null>(null)
  const ceilingTimerRef = useRef<number | null>(null)
  const inFlightRef = useRef(false)

  const clearAllTimers = (): void => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    if (ceilingTimerRef.current !== null) {
      window.clearTimeout(ceilingTimerRef.current)
      ceilingTimerRef.current = null
    }
  }

  // On tab or project switch, cancel all pending timers and baseline the revision so an unmodified tab never cross-saves
  useEffect(() => {
    projectIdentityRef.current = projectIdentity
    clearAllTimers()
    lastSavedRevisionRef.current = editRevision
    lastMilestoneAtRef.current = Date.now()
    // Intentionally reset only when projectIdentity changes (not on every editRevision bump)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdentity])

  useEffect(() => {
    if (!enabled || editRevision <= 0 || editRevision === lastSavedRevisionRef.current) return
    if (!window.directCut?.versionsAction) return

    const scheduledIdentity = projectIdentity
    const scheduledPath = projectPath
    const scheduledTitle = projectTitle

    const triggerAutoSave = (): void => {
      if (inFlightRef.current) return
      if (projectIdentityRef.current !== scheduledIdentity) return
      if (lastSavedRevisionRef.current === editRevision) return
      const proj = projectRef.current
      if (!proj || (proj.clips.length === 0 && proj.assets.length === 0)) return
      inFlightRef.current = true
      const revAtStart = editRevision
      const roomJson = JSON.stringify({ version: 1, project: proj }, null, 2) + '\n'
      void window.directCut
        ?.versionsAction?.({
          action: 'save',
          projectPath: scheduledPath || undefined,
          projectTitle: scheduledTitle || 'Untitled.room',
          roomJson,
          kind: 'auto'
        })
        .then((res) => {
          if (res?.ok && projectIdentityRef.current === scheduledIdentity) {
            lastSavedRevisionRef.current = revAtStart
            lastMilestoneAtRef.current = Date.now()
          }
        })
        .catch(() => {
          // ignore background milestone errors
        })
        .finally(() => {
          inFlightRef.current = false
        })
    }

    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null
      triggerAutoSave()
    }, idleDelayMs)

    const elapsed = Date.now() - lastMilestoneAtRef.current
    if (elapsed >= maxIntervalMs) {
      triggerAutoSave()
    } else if (ceilingTimerRef.current === null) {
      ceilingTimerRef.current = window.setTimeout(() => {
        ceilingTimerRef.current = null
        triggerAutoSave()
      }, Math.max(1000, maxIntervalMs - elapsed))
    }

    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
    }
  }, [editRevision, enabled, idleDelayMs, maxIntervalMs, projectIdentity, projectPath, projectRef, projectTitle])

  useEffect(() => {
    return () => clearAllTimers()
  }, [])
}
