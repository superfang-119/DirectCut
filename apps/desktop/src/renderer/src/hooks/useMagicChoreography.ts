// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import type { ShellSubModeId } from '../shell/stages'
import type { TelaShowcaseStudioRequest } from '../../../shared/telaShowcaseCatalog'
import { getCaseLibraryBridge, pickLocalizedCaseText, type CaseLibraryItem } from '../types/caseLibrary'
import {
  agentColor,
  parseProjectSafe,
  prefersReducedMotion,
  synthesizeShowPlanFromProjects,
  type MagicGhostClip,
  type MagicMarks,
  type MagicNotePayload,
  type MagicShowPlan,
  type MagicStageEvent,
  type MagicStageState,
  type TimelineCanvasHandle
} from '../types/magicAnim'
import type { MagicHistoryEntry, MediaAsset, Project } from '../types/project'
import { stripMagicHistoryForRollback } from '../../../shared/magicLoopHelpers'

interface UseMagicChoreographyOptions {
  language: AppLanguage
  swarmEnabled: boolean
  projectRef: React.MutableRefObject<Project>
  projectTitleRef: React.MutableRefObject<string>
  projectPathRef: React.MutableRefObject<string>
  playheadRef: React.MutableRefObject<number>
  localSyncSeqRef: React.MutableRefObject<number>
  syncedSeqRef: React.MutableRefObject<number>
  undoStackRef: React.MutableRefObject<Project[]>
  redoStackRef: React.MutableRefObject<Project[]>
  timelineRef: React.RefObject<TimelineCanvasHandle | null>
  setProject: React.Dispatch<React.SetStateAction<Project>>
  setProjectTitle: (t: string) => void
  setProjectPath: (p: string) => void
  setShowCases: (v: boolean) => void
  setFitSignal: React.Dispatch<React.SetStateAction<number>>
  setStatusToast: (msg: string) => void
  selectSingleClip: (id: string | null) => void
  loadThumbnailsForAssets: (assets: MediaAsset[]) => Promise<void>
  markDirty: () => void
  paintPreviewAt: (t: number) => Promise<void>
  showToast: (msg: string, ms?: number) => void
  onNavigateSubMode?: (mode: ShellSubModeId) => void
  onImportShowcase?: (showcase: TelaShowcaseStudioRequest) => Promise<string | null>
  onRecordHistory?: (entry: MagicHistoryEntry) => void
}

interface PreShowSnapshot {
  project: Project
  title: string
  path: string
}

export function useMagicChoreography({
  language,
  swarmEnabled,
  projectRef,
  projectTitleRef,
  projectPathRef,
  playheadRef,
  localSyncSeqRef,
  syncedSeqRef,
  undoStackRef,
  redoStackRef,
  timelineRef,
  setProject,
  setProjectTitle,
  setProjectPath,
  setShowCases,
  setFitSignal,
  setStatusToast,
  selectSingleClip,
  loadThumbnailsForAssets,
  markDirty,
  paintPreviewAt,
  showToast,
  onNavigateSubMode,
  onImportShowcase,
  onRecordHistory
}: UseMagicChoreographyOptions) {
  const ex = getExtraTranslations(language)

  const magicMarksRef = useRef<MagicMarks | null>(null)
  const landedClipIdsRef = useRef<Set<string>>(new Set())
  const pendingNoteTimerRef = useRef<number | null>(null)
  const caseAnimTimerRef = useRef<number | null>(null)
  const lastShowPlanIdRef = useRef<string>('')
  const pendingFinalProjectRef = useRef<Project | null>(null)
  const preShowSnapshotRef = useRef<PreShowSnapshot | null>(null)
  const activeShowDraftTokenRef = useRef<string>('')

  const [magicStage, setMagicStage] = useState<MagicStageState>('idle')
  const [magicWorker, setMagicWorker] = useState<string>('Magic AI')
  const [magicColor, setMagicColor] = useState<string>('#FF5B2E')
  const [magicActivity, setMagicActivity] = useState<string>('')
  const [magicFocusAssetId, setMagicFocusAssetId] = useState<string | undefined>(undefined)
  const [magicGhostClips, setMagicGhostClips] = useState<MagicGhostClip[]>([])
  const [activeShowPlan, setActiveShowPlan] = useState<MagicShowPlan | null>(null)
  const [showTriggerSeq, setShowTriggerSeq] = useState(0)
  const [abortSeq, setAbortSeq] = useState(0)
  const [magicNote, setMagicNote] = useState<MagicNotePayload | null>(null)
  const [magicBtnHover, setMagicBtnHover] = useState(false)
  const [autoEditBusy, setAutoEditBusy] = useState(false)
  const [caseLoadingId, setCaseLoadingId] = useState<string | null>(null)
  const [caseLoadingMode, setCaseLoadingMode] = useState<'direct' | 'animated' | null>(null)

  const swarmEnabledRef = useRef(swarmEnabled)
  swarmEnabledRef.current = swarmEnabled
  const activeShowPlanRef = useRef<MagicShowPlan | null>(activeShowPlan)
  activeShowPlanRef.current = activeShowPlan
  const handleMagicStageEventRef = useRef<(ev: MagicStageEvent) => void>(() => {})

  const clearPendingNoteTimer = useCallback(() => {
    if (pendingNoteTimerRef.current !== null) {
      window.clearTimeout(pendingNoteTimerRef.current)
      pendingNoteTimerRef.current = null
    }
  }, [])

  const clearCaseAnimTimer = useCallback(() => {
    if (caseAnimTimerRef.current !== null) {
      window.clearTimeout(caseAnimTimerRef.current)
      caseAnimTimerRef.current = null
    }
  }, [])

  const scheduleMagicNote = useCallback(
    (note: MagicNotePayload, delayMs = 350) => {
      clearPendingNoteTimer()
      pendingNoteTimerRef.current = window.setTimeout(() => {
        pendingNoteTimerRef.current = null
        setMagicNote(note)
      }, delayMs)
    },
    [clearPendingNoteTimer]
  )

  const applyShowFinalProject = useCallback(
    (nextProj: Project, resetPlayhead = false, syncToNative = false, nextTitle?: string, nextPath?: string) => {
      if (syncToNative) {
        // Case Library animated replay defers writing to C++ until show completes; commit atomically now.
        localSyncSeqRef.current += 1
        syncedSeqRef.current = localSyncSeqRef.current
        const json = JSON.stringify({ version: 1, project: nextProj })
        void window.directCut?.syncProject?.(
          json,
          nextTitle ?? projectTitleRef.current,
          nextPath ?? projectPathRef.current
        )
      } else {
        // CRITICAL: C++ engine already holds this committed state; keep syncedSeqRef aligned without incrementing localSyncSeqRef.
        syncedSeqRef.current = localSyncSeqRef.current
      }
      setProject((prev) => {
        undoStackRef.current.push(prev)
        if (undoStackRef.current.length > 200) undoStackRef.current.shift()
        redoStackRef.current = []
        return nextProj
      })
      markDirty()
      if (resetPlayhead) {
        playheadRef.current = 0
        timelineRef.current?.invalidateDynamic()
      }
      void paintPreviewAt(playheadRef.current)
    },
    [
      localSyncSeqRef,
      markDirty,
      paintPreviewAt,
      playheadRef,
      projectPathRef,
      projectTitleRef,
      redoStackRef,
      setProject,
      syncedSeqRef,
      timelineRef,
      undoStackRef
    ]
  )

  const triggerShowPlan = useCallback(
    (plan: MagicShowPlan, pendingFinalProj?: Project | null) => {
      if (plan.id && lastShowPlanIdRef.current === plan.id) {
        if (pendingFinalProj) pendingFinalProjectRef.current = pendingFinalProj
        if (plan.draftToken) activeShowDraftTokenRef.current = plan.draftToken
        return
      }
      if (plan.id) lastShowPlanIdRef.current = plan.id
      clearPendingNoteTimer()
      setMagicNote(null)

      // Snapshot pre-show project state so Esc / Stop cleanly rolls back both React & C++ without ever committing.
      if (!preShowSnapshotRef.current) {
        const baseFromPlan = parseProjectSafe(plan.baseRoomJson)
        preShowSnapshotRef.current = {
          project: baseFromPlan ?? projectRef.current,
          title: projectTitleRef.current,
          path: projectPathRef.current
        }
      }
      if (plan.draftToken) {
        activeShowDraftTokenRef.current = plan.draftToken
      }

      const worker = plan.agent || plan.worker || 'Magic AI'
      const color = plan.color || agentColor(worker)
      setMagicWorker(worker)
      setMagicColor(color)
      setMagicActivity(plan.summary || ex.magicStatusEditing)
      setMagicStage('editing')
      if (plan.ghostClips && plan.ghostClips.length > 0) {
        setMagicGhostClips(plan.ghostClips)
      }
      landedClipIdsRef.current.clear()
      pendingFinalProjectRef.current = pendingFinalProj ?? null
      setActiveShowPlan(plan)
      setShowTriggerSeq((n) => n + 1)
    },
    [clearPendingNoteTimer, ex.magicStatusEditing, projectPathRef, projectRef, projectTitleRef]
  )

  const handleShowComplete = useCallback(
    (plan: MagicShowPlan) => {
      magicMarksRef.current = null
      timelineRef.current?.invalidateDynamic()
      setActiveShowPlan(null)
      setMagicStage('idle')
      setMagicActivity('')
      setMagicGhostClips([])
      setMagicFocusAssetId(undefined)
      setMagicBtnHover(false)

      const draftTok = plan.draftToken || activeShowDraftTokenRef.current
      activeShowDraftTokenRef.current = ''
      preShowSnapshotRef.current = null

      const pendingFinal = pendingFinalProjectRef.current
      pendingFinalProjectRef.current = null
      const fallbackFinalProj = pendingFinal ?? parseProjectSafe(plan.finalRoomJson)
      const isCasePlan = plan.agent === 'Case Library' || Boolean(plan.id?.startsWith('case-'))
      const isResetPlan = plan.source === 'auto_edit' || isCasePlan

      const finishNote = (): void => {
        const summary = (plan.summary || '').trim()
        if (summary || plan.detail) {
          const worker = plan.agent || plan.worker || 'Magic AI'
          scheduleMagicNote(
            {
              agent: worker,
              text: summary || ex.magicStatusEditing,
              detail: plan.detail,
              changed: plan.changed ?? true,
              color: plan.color || agentColor(worker)
            },
            350
          )
        }
      }

      const commitPlanHistory = (): void => {
        if (plan.historyEntry && onRecordHistory) {
          let beforeSnap = plan.historyEntry.beforeRoomJson
          if (!beforeSnap && plan.baseRoomJson) {
            try {
              beforeSnap = stripMagicHistoryForRollback(JSON.parse(plan.baseRoomJson))
            } catch {
              beforeSnap = undefined
            }
          }
          const changedCount =
            typeof plan.historyEntry.changedCount === 'number'
              ? plan.historyEntry.changedCount
              : Array.isArray(plan.ops) && plan.ops.length > 0
                ? plan.ops.length
                : undefined
          onRecordHistory({
            id: crypto.randomUUID(),
            time: Date.now(),
            prompt: plan.historyEntry.prompt,
            mode: plan.historyEntry.mode,
            summary: plan.historyEntry.summary,
            ...(beforeSnap ? { beforeRoomJson: beforeSnap } : {}),
            ...(typeof changedCount === 'number' ? { changedCount } : {})
          })
        }
      }

      if (draftTok && window.directCut?.commitMagicDraft) {
        // Deferred draft commit: only commit to C++ live project once the show finishes cleanly!
        void window.directCut.commitMagicDraft(draftTok, true).then((res) => {
          const committedProj = parseProjectSafe(res?.roomJson) ?? fallbackFinalProj
          if (res?.ok && committedProj) {
            applyShowFinalProject(committedProj, isResetPlan, false)
            commitPlanHistory()
            if (isResetPlan) setFitSignal((n) => n + 1)
            finishNote()
          } else {
            void paintPreviewAt(playheadRef.current)
          }
        })
        return
      }

      if (fallbackFinalProj) {
        // Animated Case Library did not pre-write C++, so sync atomically on clean completion.
        applyShowFinalProject(fallbackFinalProj, isResetPlan, isCasePlan)
        if (isResetPlan) setFitSignal((n) => n + 1)
      } else {
        void paintPreviewAt(playheadRef.current)
      }

      commitPlanHistory()
      finishNote()
    },
    [applyShowFinalProject, ex.magicStatusEditing, onRecordHistory, paintPreviewAt, playheadRef, scheduleMagicNote, setFitSignal, timelineRef]
  )

  const handleMagicStageEvent = useCallback(
    (ev: MagicStageEvent) => {
      const worker = ev.worker || 'Magic AI'
      const color = ev.color || agentColor(worker)
      setMagicWorker(worker)
      setMagicColor(color)
      if (ev.activity !== undefined) setMagicActivity(ev.activity)
      if (ev.focusAssetId !== undefined) setMagicFocusAssetId(ev.focusAssetId)
      if (ev.ghostClips !== undefined) setMagicGhostClips(ev.ghostClips)

      if (ev.state === 'editing' && ev.showPlan) {
        const stageBase = parseProjectSafe(ev.showPlan.baseRoomJson)
        if (stageBase && stageBase.assets.length > 0) {
          const curAssetIds = new Set(projectRef.current.assets.map((a) => a.id))
          if (stageBase.assets.some((a) => !curAssetIds.has(a.id))) {
            syncedSeqRef.current = localSyncSeqRef.current
            setProject(stageBase)
            selectSingleClip(null)
            void loadThumbnailsForAssets(stageBase.assets)
          }
        }
        triggerShowPlan(ev.showPlan)
        return
      }

      if (ev.state === 'looking' || ev.state === 'analyzing' || ev.state === 'thinking') {
        clearPendingNoteTimer()
        setMagicNote(null)
        setMagicStage(ev.state)
        return
      }

      if (ev.state === 'done') {
        if (!activeShowPlanRef.current) {
          setMagicStage('idle')
          setMagicActivity('')
          setMagicFocusAssetId(undefined)
          if (ev.note) scheduleMagicNote({ ...ev.note, color: ev.note.color || color }, 350)
        }
        return
      }

      if (ev.state === 'aborted' || ev.state === 'idle') {
        magicMarksRef.current = null
        timelineRef.current?.invalidateDynamic()
        pendingFinalProjectRef.current = null
        preShowSnapshotRef.current = null
        activeShowDraftTokenRef.current = ''
        setActiveShowPlan(null)
        setMagicStage(ev.state === 'aborted' ? 'aborted' : 'idle')
        setMagicActivity('')
        setMagicGhostClips([])
        setMagicFocusAssetId(undefined)
        setMagicBtnHover(false)
        if (ev.state === 'aborted') {
          window.setTimeout(() => setMagicStage((cur) => (cur === 'aborted' ? 'idle' : cur)), 240)
        }
        return
      }

      setMagicStage(ev.state)
    },
    [
      clearPendingNoteTimer,
      loadThumbnailsForAssets,
      localSyncSeqRef,
      projectRef,
      scheduleMagicNote,
      selectSingleClip,
      setProject,
      syncedSeqRef,
      timelineRef,
      triggerShowPlan
    ]
  )
  handleMagicStageEventRef.current = handleMagicStageEvent

  const handleAbortMagic = useCallback(() => {
    void window.directCut?.abortMagic?.()
    clearPendingNoteTimer()
    clearCaseAnimTimer()
    magicMarksRef.current = null
    timelineRef.current?.invalidateDynamic()
    landedClipIdsRef.current.clear()

    const inFlightPlan = activeShowPlanRef.current
    const draftTok = inFlightPlan?.draftToken || activeShowDraftTokenRef.current
    activeShowDraftTokenRef.current = ''
    if (draftTok) {
      void window.directCut?.discardMagicDraft?.(draftTok)
    }

    // Roll back to pre-show snapshot (both React state and C++ McpEngine immediately) — NEVER commit aborted edits!
    const snap = preShowSnapshotRef.current
    const rollbackProj = snap?.project ?? parseProjectSafe(inFlightPlan?.baseRoomJson)
    const rollbackTitle = snap?.title ?? projectTitleRef.current
    const rollbackPath = snap?.path ?? projectPathRef.current
    preShowSnapshotRef.current = null
    pendingFinalProjectRef.current = null
    if (rollbackProj) {
      localSyncSeqRef.current += 1
      syncedSeqRef.current = localSyncSeqRef.current
      const json = JSON.stringify({ version: 1, project: rollbackProj })
      void window.directCut?.syncProject?.(json, rollbackTitle, rollbackPath)
      setProject(rollbackProj)
      setProjectTitle(rollbackTitle)
      setProjectPath(rollbackPath)
      void paintPreviewAt(playheadRef.current)
    }

    setAbortSeq((n) => n + 1)
    setActiveShowPlan(null)
    setMagicStage('aborted')
    setMagicActivity('')
    setMagicGhostClips([])
    setMagicFocusAssetId(undefined)
    setMagicBtnHover(false)
    showToast(`${ex.magicStop} Magic AI`, 2000)
    window.setTimeout(() => setMagicStage((cur) => (cur === 'aborted' ? 'idle' : cur)), 240)
  }, [
    clearCaseAnimTimer,
    clearPendingNoteTimer,
    ex.magicStop,
    localSyncSeqRef,
    paintPreviewAt,
    playheadRef,
    projectPathRef,
    projectTitleRef,
    setProject,
    setProjectPath,
    setProjectTitle,
    showToast,
    syncedSeqRef,
    timelineRef
  ])

  // Global capture Escape guard across ALL active Magic phases (thinking AND editing/MagicShowOverlay!)
  useEffect(() => {
    const isActive =
      magicStage === 'looking' ||
      magicStage === 'analyzing' ||
      magicStage === 'thinking' ||
      magicStage === 'editing' ||
      activeShowPlan !== null
    if (!isActive) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        handleAbortMagic()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [activeShowPlan, handleAbortMagic, magicStage])

  useEffect(() => {
    return () => {
      clearPendingNoteTimer()
      clearCaseAnimTimer()
    }
  }, [clearCaseAnimTimer, clearPendingNoteTimer])

  const handleLoadCase = useCallback(
    async (item: CaseLibraryItem, requestedMode: 'direct' | 'animated') => {
      if (caseLoadingId) return
      const bridge = getCaseLibraryBridge()
      if (!bridge?.loadCaseTemplate) {
        showToast(ex.casesLoadFailed, 3200)
        return
      }
      const effectiveMode: 'direct' | 'animated' =
        requestedMode === 'animated' && swarmEnabledRef.current && !prefersReducedMotion()
          ? 'animated'
          : 'direct'
      const localizedTitle = pickLocalizedCaseText(item.title, language, item.id)

      setCaseLoadingId(item.id)
      setCaseLoadingMode(effectiveMode)
      clearPendingNoteTimer()
      clearCaseAnimTimer()
      setMagicNote(null)
      const preCaseSnapshot: PreShowSnapshot = {
        project: projectRef.current,
        title: projectTitleRef.current,
        path: projectPathRef.current
      }

      try {
        const res = await bridge.loadCaseTemplate(item.id, effectiveMode, item.selectedVariantId)
        if (!res?.ok) {
          showToast(res?.error || ex.casesLoadFailed, 3400)
          return
        }

        if (item.source === 'tela') {
          if (res.showcase && onImportShowcase) {
            const importError = await onImportShowcase(res.showcase)
            if (importError) {
              showToast(importError, 4200)
              return
            }
          }
          setShowCases(false)
          if (res.targetSubMode) onNavigateSubMode?.(res.targetSubMode as ShellSubModeId)
          showToast(`${ex.casesLoadedToast}: ${localizedTitle}`, 3200)
          return
        }

        setShowCases(false)
        if (res.targetSubMode) onNavigateSubMode?.(res.targetSubMode as ShellSubModeId)
        setProjectTitle(localizedTitle)
        setProjectPath('')
        selectSingleClip(null)

        const finalProj = parseProjectSafe(res.roomJson) ?? parseProjectSafe(res.showPlan?.finalRoomJson)
        const summary = res.summary || `${ex.casesLoadedToast}: ${localizedTitle}`

        if (effectiveMode === 'direct') {
          if (finalProj) {
            applyShowFinalProject(finalProj, true, false)
            setFitSignal((n) => n + 1)
          }
          showToast(`${ex.casesLoadedToast}: ${localizedTitle}`, 3200)
          return
        }

        preShowSnapshotRef.current = preCaseSnapshot

        const baseProj = parseProjectSafe(res.baseRoomJson) ?? parseProjectSafe(res.showPlan?.baseRoomJson)
        if (baseProj) {
          syncedSeqRef.current = localSyncSeqRef.current
          setProject(baseProj)
          void loadThumbnailsForAssets(baseProj.assets)
        }

        let plan: MagicShowPlan | null = res.showPlan ?? null
        if ((!plan || !plan.ops || plan.ops.length === 0) && baseProj && finalProj) {
          plan = synthesizeShowPlanFromProjects(baseProj, finalProj, {
            worker: 'Magic AI',
            color: agentColor('Magic AI'),
            summary,
            detail: item.highlights?.length ? `${item.author} · ${item.highlights.join(' · ')}` : item.prompt
          })
          plan.id = `case-${item.id}-${Date.now()}`
          plan.source = 'magic'
        }

        if (!plan || !plan.ops || plan.ops.length === 0) {
          preShowSnapshotRef.current = null
          if (finalProj) {
            applyShowFinalProject(finalProj, true, true, localizedTitle, '')
            setFitSignal((n) => n + 1)
          }
          showToast(summary, 3200)
          return
        }

        const enrichedPlan: MagicShowPlan = {
          ...plan,
          summary: plan.summary || summary,
          detail:
            plan.detail ||
            (item.highlights?.length ? `${item.author} · ${item.highlights.join(' · ')}` : item.prompt)
        }

        if (enrichedPlan.id && lastShowPlanIdRef.current === enrichedPlan.id) {
          if (finalProj) pendingFinalProjectRef.current = finalProj
          return
        }

        const worker = enrichedPlan.agent || enrichedPlan.worker || 'Magic AI'
        const color = enrichedPlan.color || agentColor(worker)
        setMagicWorker(worker)
        setMagicColor(color)
        setMagicActivity(ex.magicStatusLooking)
        setMagicGhostClips(enrichedPlan.ghostClips ?? [])
        setMagicStage('thinking')
        if (finalProj) pendingFinalProjectRef.current = finalProj

        caseAnimTimerRef.current = window.setTimeout(() => {
          caseAnimTimerRef.current = null
          triggerShowPlan(enrichedPlan, finalProj)
        }, 650)
      } catch (err) {
        setMagicStage('idle')
        setMagicActivity('')
        setMagicGhostClips([])
        showToast(err instanceof Error ? err.message : ex.casesLoadFailed, 3400)
      } finally {
        setCaseLoadingId(null)
        setCaseLoadingMode(null)
      }
    },
    [
      applyShowFinalProject,
      caseLoadingId,
      clearCaseAnimTimer,
      clearPendingNoteTimer,
      ex.casesLoadedToast,
      ex.casesLoadFailed,
      ex.magicStatusLooking,
      language,
      loadThumbnailsForAssets,
      localSyncSeqRef,
      onImportShowcase,
      projectPathRef,
      projectRef,
      projectTitleRef,
      selectSingleClip,
      setFitSignal,
      setProject,
      setProjectPath,
      setProjectTitle,
      setShowCases,
      showToast,
      syncedSeqRef,
      triggerShowPlan
    ]
  )

  const handleAutoEdit = useCallback(async () => {
    if (!window.directCut || autoEditBusy) return
    const baseProjSnapshot = projectRef.current
    preShowSnapshotRef.current = {
      project: baseProjSnapshot,
      title: projectTitleRef.current,
      path: projectPathRef.current
    }
    setAutoEditBusy(true)
    setStatusToast('')
    clearPendingNoteTimer()
    setMagicNote(null)
    setMagicWorker('Magic AI')
    setMagicColor(agentColor('Magic AI'))
    setMagicActivity(ex.magicStatusAnalyzing)
    setMagicStage('analyzing')
    try {
      const res = await window.directCut.autoEdit()
      if (res.ok && res.roomJson) {
        const parsed = JSON.parse(res.roomJson)
        const nextProj = (parsed.project ?? parsed) as Project
        const summary = res.summary || ex.toastAutoEditDone
        const useShow = swarmEnabledRef.current && !prefersReducedMotion()
        if (useShow) {
          let plan: MagicShowPlan | null = res.showPlan ?? null
          if (!plan || !plan.ops || plan.ops.length === 0) {
            const baseParsed = parseProjectSafe(res.baseRoomJson) ?? baseProjSnapshot
            plan = synthesizeShowPlanFromProjects(baseParsed, nextProj, {
              worker: 'Magic AI',
              color: agentColor('Magic AI'),
              summary
            })
            if (res.showOps && res.showOps.length > 0) plan.ops = res.showOps
            if (res.ghostClips && res.ghostClips.length > 0) plan.ghostClips = res.ghostClips
          }
          triggerShowPlan(plan, nextProj)
        } else {
          setMagicStage('idle')
          setMagicActivity('')
          setMagicGhostClips([])
          applyShowFinalProject(nextProj, true)
          scheduleMagicNote({ agent: 'Magic AI', text: summary, changed: true, color: agentColor('Magic AI') }, 200)
        }
        showToast(summary, 3600)
      } else {
        setMagicStage('idle')
        setMagicActivity('')
        setMagicGhostClips([])
        showToast(res.error || ex.toastAutoEditEmpty, 3200)
      }
    } catch {
      setMagicStage('idle')
      setMagicActivity('')
      setMagicGhostClips([])
    } finally {
      setAutoEditBusy(false)
    }
  }, [
    applyShowFinalProject,
    autoEditBusy,
    clearPendingNoteTimer,
    ex.magicStatusAnalyzing,
    ex.toastAutoEditDone,
    ex.toastAutoEditEmpty,
    projectPathRef,
    projectRef,
    projectTitleRef,
    scheduleMagicNote,
    setStatusToast,
    showToast,
    triggerShowPlan
  ])

  return {
    magicMarksRef,
    landedClipIdsRef,
    magicStage,
    magicWorker,
    magicColor,
    magicActivity,
    magicFocusAssetId,
    magicGhostClips,
    activeShowPlan,
    showTriggerSeq,
    abortSeq,
    magicNote,
    setMagicNote,
    magicBtnHover,
    setMagicBtnHover,
    autoEditBusy,
    caseLoadingId,
    caseLoadingMode,
    handleMagicStageEventRef,
    handleMagicStageEvent,
    triggerShowPlan,
    scheduleMagicNote,
    handleShowComplete,
    handleAbortMagic,
    handleLoadCase,
    handleAutoEdit
  }
}
