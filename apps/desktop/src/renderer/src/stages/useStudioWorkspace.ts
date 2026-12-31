// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { useCallback, useEffect, useRef, useState } from 'react'
import type { DownloadQueueState, EngineStatusSnapshot } from '../../../shared/telaEngineTypes'
import type { AppLanguage } from '../i18n'
import type { UpscaleTarget } from '../studio/components/AssetBrowser'
import type { UpscaleRunRequest, UpscaleRunResult } from '../studio/components/UpscaleDrawer'
import type {
  AssetKind,
  ByoaAgentInfo,
  LivePreviewState,
  ProjectAuditReport,
  QualityTier,
  RenderJob,
  StudioAsset,
  StudioCanvasGraph,
  StudioStateSnapshot,
  StudioTemplateInfo,
  TelaHardwareStatus,
  WorkspaceMode
} from '../studio/studioTypes'
import { isVideoPath } from '../studio/studioTypes'
import { rememberVideoAssetImport } from '../studio/generationPersistenceModel'
import type { NotificationLevel } from '../shell/NotificationCenter'
import type { ShellStageId, ShellSubModeId } from '../shell/stages'

export interface UseStudioWorkspaceOptions {
  language: AppLanguage
  activeStage: ShellStageId
  activeSubMode: ShellSubModeId
  editOnlyMode: boolean
  onNotify: (msg: string, level?: NotificationLevel) => void
  onNavigateSubMode: (mode: ShellSubModeId) => void
}

export function mapStudioWorkspaceModeToSubMode(mode: WorkspaceMode): ShellSubModeId {
  switch (mode) {
    case 'home':
      return 'mode-home'
    case 'adapt':
      return 'mode-adapt'
    case 'assets':
      return 'mode-assets'
    case 'image':
      return 'mode-image'
    case 'upscale':
      return 'mode-upscale'
    case 'extras':
      return 'mode-extras'
    case 'canvas':
      return 'mode-canvas'
    case 'director3d':
      return 'mode-director3d'
    case 'interactive':
      return 'mode-interactive'
    case 'video':
      return 'mode-video'
    case 'export':
      return 'mode-export'
    default:
      return 'mode-video'
  }
}

/**
 * Lazy Studio & Tela workspace controller.
 *
 * Cold-start invariant: NEVER probes Tela or invokes `get_studio_state` /
 * `get_hardware_and_tela_status` while the user stays in Start (`mode-home`) or Edit.
 * Initializes lazily on first entry into an AI stage/mode or explicit user action.
 */
export function useStudioWorkspace({
  language,
  activeStage,
  activeSubMode,
  editOnlyMode,
  onNotify,
  onNavigateSubMode
}: UseStudioWorkspaceOptions) {
  const zh = language === 'zh-CN'

  const [studioLoaded, setStudioLoaded] = useState(false)
  const [studioState, setStudioState] = useState<StudioStateSnapshot | null>(null)
  const [jobs, setJobs] = useState<RenderJob[]>([])
  const [livePreview, setLivePreview] = useState<LivePreviewState | null>(null)
  const [hwStatus, setHwStatus] = useState<TelaHardwareStatus | null>(null)
  const [canvasGraph, setCanvasGraph] = useState<StudioCanvasGraph | null>(null)
  const [byoaAgents, setByoaAgents] = useState<ByoaAgentInfo[]>([])
  const [busy, setBusy] = useState(false)

  // External Tela engine status (lazy) + live download queue events
  const [telaStatus, setTelaStatus] = useState<EngineStatusSnapshot | null>(null)
  const [telaQueue, setTelaQueue] = useState<DownloadQueueState | null>(null)
  const [wizardDismissed, setWizardDismissed] = useState(false)

  // Auxiliary studio overlays
  const [upscalePreselectAssetId, setUpscalePreselectAssetId] = useState('')
  const [upscaleDrawerTarget, setUpscaleDrawerTarget] = useState<UpscaleTarget | null>(null)
  const [auditReport, setAuditReport] = useState<ProjectAuditReport | null>(null)
  const [showTemplatesModal, setShowTemplatesModal] = useState(false)
  const [templateDetailTarget, setTemplateDetailTarget] = useState<StudioTemplateInfo | null>(null)
  const [showGenModal, setShowGenModal] = useState(false)

  const loadingRef = useRef(false)
  const canvasGraphRequestRef = useRef(0)
  const pollInFlightRef = useRef(false)
  const prevDoneCountRef = useRef(0)
  const lastQueueSigRef = useRef('')
  const lastPreviewSigRef = useRef('')

  // Subscribe to passive Tela download progress events (zero Tela IPC in edit-only mode)
  useEffect(() => {
    if (editOnlyMode) return
    const off = window.directCut?.tela?.onProgress?.((ev) => {
      if (ev?.queue) {
        setTelaQueue(ev.queue)
      }
      if (ev?.task?.state === 'completed') {
        onNotify(
          zh ? `下载完成：${ev.task.label || ev.task.filename}` : `Download completed: ${ev.task.label || ev.task.filename}`,
          'info'
        )
        void window.directCut?.tela?.getStatus?.().then((st) => {
          if (st) {
            setTelaStatus(st)
            setTelaQueue(st.queue)
          }
        })
      } else if (ev?.task?.state === 'failed') {
        onNotify(
          zh
            ? `下载失败：${ev.task.filename}${ev.task.errorMessage ? ` (${ev.task.errorMessage})` : ''}`
            : `Download failed: ${ev.task.filename}${ev.task.errorMessage ? ` (${ev.task.errorMessage})` : ''}`,
          'error'
        )
      }
    })
    return () => off?.()
  }, [editOnlyMode, onNotify, zh])

  const refreshTelaStatus = useCallback(async () => {
    if (editOnlyMode) return null
    try {
      const st = await window.directCut?.tela?.getStatus?.()
      if (st) {
        setTelaStatus(st)
        setTelaQueue(st.queue)
      }
      return st ?? null
    } catch {
      return null
    }
  }, [editOnlyMode])

  const refreshState = useCallback(async () => {
    if (editOnlyMode || !window.directStudio?.callTool) return
    const [stRes, jqRes] = await Promise.all([
      window.directStudio.callTool<StudioStateSnapshot>('get_studio_state').catch(() => null),
      window.directStudio.callTool<{ jobs: RenderJob[]; livePreview?: LivePreviewState }>('get_job_queue').catch(() => null)
    ])
    if (stRes?.ok && stRes.data) setStudioState(stRes.data)
    if (jqRes?.ok && jqRes.data?.jobs) setJobs(jqRes.data.jobs)
    if (jqRes?.ok && jqRes.data?.livePreview) setLivePreview(jqRes.data.livePreview)
  }, [editOnlyMode])

  const lastHwRefreshAtRef = useRef(0)
  const sweepInFlightRef = useRef(false)
  const sweptVideoPathsRef = useRef<Set<string>>(new Set())
  const sweepAttemptsRef = useRef<Map<string, number>>(new Map())
  const sweepRetryTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (sweepRetryTimerRef.current !== null) window.clearTimeout(sweepRetryTimerRef.current)
  }, [])

  const refreshHardware = useCallback(async () => {
    if (editOnlyMode) return
    lastHwRefreshAtRef.current = Date.now()
    const [telaSt, ba] = await Promise.all([
      refreshTelaStatus(),
      window.directStudio?.discoverByoaAgents?.().catch(() => [])
    ])
    if (Array.isArray(ba)) setByoaAgents(ba)
    if (telaSt?.configured && window.directStudio?.callTool) {
      const r = await window.directStudio.callTool<TelaHardwareStatus>('get_hardware_and_tela_status').catch(() => null)
      if (r?.ok && r.data) setHwStatus(r.data)
    }
  }, [editOnlyMode, refreshTelaStatus])

  const refreshCanvasGraph = useCallback(async (autoLayout = false, autoSync = true): Promise<StudioCanvasGraph | null> => {
    if (editOnlyMode || !window.directStudio?.callTool) return null
    const requestId = ++canvasGraphRequestRef.current
    const r = await window.directStudio
      .callTool<StudioCanvasGraph & { ok?: boolean }>('get_canvas_graph', {
        autoSync,
        autoLayout
      })
      .catch(() => null)
    if (!r?.ok || !r.data) return null
    const nextGraph: StudioCanvasGraph = {
      revision: r.data.revision,
      nodes: r.data.nodes || [],
      edges: r.data.edges || [],
      canUndo: r.data.canUndo,
      canRedo: r.data.canRedo,
      undoDepth: r.data.undoDepth,
      redoDepth: r.data.redoDepth
    }
    if (requestId === canvasGraphRequestRef.current) setCanvasGraph(nextGraph)
    return nextGraph
  }, [editOnlyMode])

  const ensureStudioLoaded = useCallback(async () => {
    if (editOnlyMode || studioLoaded || loadingRef.current) return
    loadingRef.current = true
    try {
      const hwPromise = refreshHardware()
      await refreshState()
      setStudioLoaded(true)
      await hwPromise
    } finally {
      loadingRef.current = false
    }
  }, [editOnlyMode, refreshHardware, refreshState, studioLoaded])

  // Lazy trigger ONLY when navigating into an AI-enabled stage or AI sub-mode
  const needsAiRuntime =
    !editOnlyMode &&
    (activeStage === 'assets' ||
      activeStage === 'compose' ||
      activeStage === 'produce' ||
      activeStage === 'image' ||
      activeStage === 'video' ||
      activeSubMode === 'mode-adapt' ||
      activeSubMode === 'mode-localization' ||
      activeSubMode === 'mode-share')

  useEffect(() => {
    if (needsAiRuntime && !studioLoaded) {
      void ensureStudioLoaded()
    }
  }, [ensureStudioLoaded, needsAiRuntime, studioLoaded])

  // Keep studio shots/takes/assets fresh when switching across pages once initialized (zero Tela probing)
  useEffect(() => {
    if (!studioLoaded || editOnlyMode) return
    if (
      activeStage === 'produce' ||
      activeStage === 'compose' ||
      activeStage === 'edit' ||
      activeStage === 'deliver' ||
      activeStage === 'image' ||
      activeStage === 'video' ||
      activeStage === 'assets'
    ) {
      void refreshState()
    }
    if (activeStage === 'image' || activeStage === 'video' || activeStage === 'assets') {
      void refreshTelaStatus()
      if (Date.now() - lastHwRefreshAtRef.current > 15000) {
        void refreshHardware()
      }
    }
  }, [activeStage, activeSubMode, editOnlyMode, refreshHardware, refreshState, refreshTelaStatus, studioLoaded])

  // Global Tela config broadcast: adopt/setConfig from any page immediately refreshes every open AI page
  useEffect(() => {
    if (editOnlyMode) return
    const off = window.directCut?.tela?.onConfigChanged?.((st) => {
      if (!st) return
      setTelaStatus(st)
      if (st.queue) setTelaQueue(st.queue)
      void refreshHardware()
      if (st.configured) void refreshState()
    })
    const onFocus = () => {
      void refreshTelaStatus()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      off?.()
      window.removeEventListener('focus', onFocus)
    }
  }, [editOnlyMode, refreshHardware, refreshState, refreshTelaStatus])

  // Bridge generated video takes into Studio assets. Successful imports are remembered so
  // deleting an asset never re-imports it; failed imports receive a bounded retry instead.
  useEffect(() => {
    if (!studioLoaded || editOnlyMode || sweepInFlightRef.current || !window.directStudio?.callTool) return
    const curShots = studioState?.project?.shots || []
    const curAssets = studioState?.project?.assets || []
    const existingPaths = new Set(curAssets.map((a) => String(a.filePath || '').toLowerCase()))
    const missing = new Map<string, { path: string; name: string; prompt: string; tags: string[] }>()
    for (const shot of curShots) {
      if (shot.mode === 'image' || shot.mode === 'upscale_only') continue
      for (const take of shot.takes || []) {
        const p = String(take.outputPath || '').trim()
        if (!p || !isVideoPath(p)) continue
        const low = p.toLowerCase()
        const attempts = sweepAttemptsRef.current.get(low) || 0
        if (attempts >= 3 || existingPaths.has(low) || sweptVideoPathsRef.current.has(low) || missing.has(low)) continue
        missing.set(low, {
          path: p,
          name: `${shot.code ? `${shot.code}_` : ''}${shot.title || 'Video'}_${take.tier || 'take'}.mp4`,
          prompt: shot.prompt || '',
          tags: ['ai-generated', 'video-generation', `take:${take.id || ''}`, ...(take.wallSec > 0 ? [`wall:${take.wallSec.toFixed(2)}s`] : [])]
        })
      }
    }
    if (missing.size === 0) return
    sweepInFlightRef.current = true
    const list = [...missing.values()]
    void (async () => {
      let shouldRetry = false
      let importedAny = false
      for (const item of list) {
        const key = item.path.toLowerCase()
        try {
          const r = await window.directStudio?.callTool('import_asset', {
            path: item.path,
            kind: 'scene',
            name: item.name,
            prompt: item.prompt,
            tags: item.tags
          })
          if (r?.ok) {
            rememberVideoAssetImport(sweptVideoPathsRef.current, item.path, true)
            sweepAttemptsRef.current.delete(key)
            importedAny = true
          } else {
            throw new Error(r?.error || 'import_asset failed')
          }
        } catch (error) {
          const attempts = (sweepAttemptsRef.current.get(key) || 0) + 1
          sweepAttemptsRef.current.set(key, attempts)
          shouldRetry = shouldRetry || attempts < 3
          if (attempts >= 3) {
            onNotify(
              `${zh ? '生成视频入库失败' : 'Generated video import failed'}: ${item.name} (${error instanceof Error ? error.message : String(error)})`,
              'error'
            )
          }
        }
      }
      if (importedAny) await refreshState()
      if (shouldRetry && sweepRetryTimerRef.current === null) {
        sweepRetryTimerRef.current = window.setTimeout(() => {
          sweepRetryTimerRef.current = null
          void refreshState()
        }, 1500)
      }
      sweepInFlightRef.current = false
    })().catch(() => {
      sweepInFlightRef.current = false
    })
  }, [editOnlyMode, onNotify, refreshState, studioLoaded, studioState, zh])

  // Refresh canvas DAG when entering infinite canvas
  useEffect(() => {
    if (activeSubMode === 'mode-canvas' && studioLoaded) {
      void refreshCanvasGraph(false)
    }
  }, [activeSubMode, refreshCanvasGraph, studioLoaded])

  // Poll studio render job queue ONLY while jobs are actively queued/running (never in edit-only mode)
  const hasActiveJobs = busy || jobs.some((j) => j.status === 'running' || j.status === 'queued')
  useEffect(() => {
    if (editOnlyMode || !studioLoaded || !hasActiveJobs) return
    const id = window.setInterval(() => {
      if (pollInFlightRef.current) return
      pollInFlightRef.current = true
      void window.directStudio
        ?.callTool<{ jobs: RenderJob[]; livePreview?: LivePreviewState }>('get_job_queue')
        .then((r) => {
          if (!r?.ok || !r.data) return
          if (r.data.jobs) {
            const nextJobs = r.data.jobs
            const sig = nextJobs.map((j) => `${j.jobId}:${j.status}:${j.wallSec}:${j.servedVia || ''}`).join('|')
            const doneCount = nextJobs.filter((j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled').length
            const stillActive = nextJobs.some((j) => j.status === 'running' || j.status === 'queued')
            const completedMore = doneCount > prevDoneCountRef.current
            prevDoneCountRef.current = doneCount
            if (sig !== lastQueueSigRef.current) {
              lastQueueSigRef.current = sig
              setJobs(nextJobs)
            }
            if (completedMore || !stillActive) {
              void window.directStudio
                ?.callTool<StudioStateSnapshot>('get_studio_state')
                .then((stRes) => {
                  if (stRes?.ok && stRes.data) setStudioState(stRes.data)
                })
                .catch(() => {
                  // ignore transient state refresh errors
                })
            }
          }
          if (r.data.livePreview) {
            const lp = r.data.livePreview
            const pSig = `${lp.active}:${lp.stage}:${lp.stepText}:${lp.kittyFrameCount}:${lp.frameDataUrl.length}`
            if (pSig !== lastPreviewSigRef.current) {
              lastPreviewSigRef.current = pSig
              setLivePreview(lp)
            }
          }
        })
        .catch(() => {
          // ignore transient polling errors
        })
        .finally(() => {
          pollInFlightRef.current = false
        })
    }, 550)
    return () => window.clearInterval(id)
  }, [editOnlyMode, hasActiveJobs, studioLoaded])

  const runAction = useCallback(
    async <T = Record<string, unknown>>(
      tool: string,
      args: Record<string, unknown> = {},
      successMsg?: string,
      lockUi = true
    ): Promise<T | null> => {
      if (editOnlyMode) return null
      if (!window.directStudio?.callTool) {
        onNotify(zh ? 'Studio 桥接未就绪' : 'Studio bridge unavailable', 'error')
        return null
      }
      if (lockUi) setBusy(true)
      try {
        const r = await window.directStudio.callTool<T>(tool, args)
        if (!r.ok) {
          onNotify(r.error || `${tool} failed`, 'error')
          return null
        }
        if (tool === 'set_ui_state' || tool === 'set_studio_ui') {
          const returnedUi = (r.data as { uiState?: Partial<NonNullable<StudioStateSnapshot['uiState']>> } | undefined)?.uiState
          if (returnedUi && typeof returnedUi === 'object') {
            setStudioState((prev) =>
              prev
                ? {
                    ...prev,
                    uiState: {
                      ...(prev.uiState || { viewMode: 'storyboard', selectedShotId: '', selectedAssetId: '', leftTakeId: '', rightTakeId: '' }),
                      ...returnedUi
                    }
                  }
                : prev
            )
          } else if (tool === 'set_studio_ui' && typeof args.selectedAssetId === 'string') {
            const assetId = args.selectedAssetId
            setStudioState((prev) =>
              prev
                ? {
                    ...prev,
                    uiState: {
                      ...(prev.uiState || { viewMode: 'storyboard', selectedShotId: '', selectedAssetId: '', leftTakeId: '', rightTakeId: '' }),
                      selectedAssetId: assetId
                    }
                  }
                : prev
            )
          }
          if (successMsg) onNotify(successMsg, 'info')
          return r.data || ({} as T)
        }
        const maybeShot =
          tool === 'update_shot' && r.data && typeof r.data === 'object' && 'shot' in r.data
            ? (r.data as { shot?: { id?: string } }).shot
            : undefined
        if (maybeShot && typeof maybeShot === 'object' && typeof maybeShot.id === 'string') {
          setStudioState((prev) => {
            if (!prev?.project?.shots) return prev
            const nextShots = prev.project.shots.map((s) =>
              s.id === maybeShot.id ? { ...s, ...(maybeShot as typeof s) } : s
            )
            return {
              ...prev,
              project: {
                ...prev.project,
                shots: nextShots
              }
            }
          })
          if (successMsg) onNotify(successMsg, 'info')
          return r.data || ({} as T)
        }
        await refreshState()
        if (successMsg) onNotify(successMsg, 'info')
        return r.data || ({} as T)
      } finally {
        if (lockUi) setBusy(false)
      }
    },
    [editOnlyMode, onNotify, refreshState, zh]
  )

  const project = studioState?.project ?? null
  const shots = project?.shots ?? []
  const assets = project?.assets ?? []
  const uiState = studioState?.uiState
  const selectedShot = shots.find((s) => s.id === uiState?.selectedShotId) || shots[0] || null

  const handleImportAsset = useCallback(
    async (kind: AssetKind) => {
      const p = await window.directStudio?.pickFile?.({
        title: zh ? '导入本地参考资产' : 'Import Local Reference Asset'
      })
      if (p) {
        await runAction('import_asset', { path: p, kind }, zh ? '参考资产已导入' : 'Reference asset imported')
      }
    },
    [runAction, zh]
  )

  const handleBindShot = useCallback(
    async (asset: StudioAsset, role: 'first_frame' | 'last_frame' | 'ref' | 'motion') => {
      if (!selectedShot) return
      if (role === 'first_frame') {
        await runAction('bind_shot_refs', { shotId: selectedShot.id, firstFrameAssetId: asset.id }, zh ? `已绑定首帧: ${asset.name}` : `Bound first frame: ${asset.name}`)
      } else if (role === 'last_frame') {
        await runAction('bind_shot_refs', { shotId: selectedShot.id, lastFrameAssetId: asset.id }, zh ? `已绑定尾帧: ${asset.name}` : `Bound last frame: ${asset.name}`)
      } else if (role === 'motion') {
        await runAction('bind_shot_refs', { shotId: selectedShot.id, motionVideoAssetId: asset.id, motionVideoPath: asset.filePath }, undefined, false)
        await runAction('update_shot', { shotId: selectedShot.id, patch: { mode: 'motion2va' } }, zh ? `已绑定参考动作视频: ${asset.name}` : `Bound motion video: ${asset.name}`)
      } else {
        const nextRefs = [
          ...selectedShot.refs,
          { assetId: asset.id, role: asset.kind === 'audio' ? 'audio' : asset.kind === 'refmod' ? 'refmod' : 'ref', sizeMode: 'match', strength: 0.85 }
        ]
        await runAction('bind_shot_refs', { shotId: selectedShot.id, refs: nextRefs }, zh ? `已绑定参考槽: ${asset.name}` : `Bound ref slot: ${asset.name}`)
      }
    },
    [runAction, selectedShot, zh]
  )

  const handleClearRef = useCallback(
    async (shotId: string, role: 'first_frame' | 'last_frame' | 'motion' | 'ref_index', index?: number) => {
      const shot = shots.find((s) => s.id === shotId)
      if (!shot) return
      if (role === 'first_frame') {
        await runAction('bind_shot_refs', { shotId, firstFrameAssetId: '' }, zh ? '已清除首帧' : 'Cleared first frame', false)
      } else if (role === 'last_frame') {
        await runAction('bind_shot_refs', { shotId, lastFrameAssetId: '' }, zh ? '已清除尾帧' : 'Cleared last frame', false)
      } else if (role === 'motion') {
        await runAction('bind_shot_refs', { shotId, motionVideoAssetId: '', motionVideoPath: '' }, zh ? '已清除参考动作视频' : 'Cleared motion video', false)
      } else if (role === 'ref_index' && typeof index === 'number') {
        const nextRefs = shot.refs.filter((_, i) => i !== index)
        await runAction('bind_shot_refs', { shotId, refs: nextRefs }, zh ? '已移除参考槽' : 'Removed ref slot', false)
      }
    },
    [runAction, shots, zh]
  )

  const handlePickAndBindImage = useCallback(
    async (shotId: string, role: 'first_frame' | 'last_frame' | 'ref') => {
      const p = await window.directStudio?.pickFile?.({
        title: zh ? '选择本地参考图片' : 'Select Local Reference Image',
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
      })
      if (!p) return
      const imp = await runAction<{ assetId: string }>('import_asset', { path: p, kind: role === 'first_frame' ? 'character' : 'scene' }, undefined, false)
      if (!imp?.assetId) return
      if (role === 'first_frame') {
        await runAction('bind_shot_refs', { shotId, firstFrameAssetId: imp.assetId }, zh ? '已导入并绑定首帧' : 'Imported & bound first frame')
      } else if (role === 'last_frame') {
        await runAction('bind_shot_refs', { shotId, lastFrameAssetId: imp.assetId }, zh ? '已导入并绑定尾帧' : 'Imported & bound last frame')
      } else {
        const shot = shots.find((s) => s.id === shotId)
        const nextRefs = [...(shot?.refs || []), { assetId: imp.assetId, role: 'ref', sizeMode: 'match', strength: 1.0 }]
        await runAction('bind_shot_refs', { shotId, refs: nextRefs }, zh ? '已导入并绑定参考图' : 'Imported & bound reference')
      }
    },
    [runAction, shots, zh]
  )

  const handlePickMotionVideo = useCallback(
    async (shotId: string) => {
      const p = await window.directStudio?.pickFile?.({
        title: zh ? '选择参考动作视频 (MP4 / MOV / MKV)' : 'Select Reference Motion Video',
        filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'mkv', 'webm'] }]
      })
      if (!p) return
      const imp = await runAction<{ assetId: string }>('import_asset', { path: p, kind: 'scene', name: `Motion_${p.split(/[\\/]/).pop()}` }, undefined, false)
      if (imp?.assetId) {
        await runAction('update_shot', { shotId, patch: { mode: 'motion2va', motionVideoAssetId: imp.assetId, motionVideoPath: p } }, zh ? '已导入并绑定参考动作视频' : 'Bound motion video')
      } else {
        await runAction('update_shot', { shotId, patch: { mode: 'motion2va', motionVideoPath: p } }, zh ? '已绑定本地参考动作视频' : 'Bound local motion video')
      }
    },
    [runAction, zh]
  )

  const handleBindViggle = useCallback(
    async (a: StudioAsset, mode: 'viggle_swap' | 'viggle_edit') => {
      if (!selectedShot) {
        const addRes = await runAction<{ shotId: string }>(
          'add_shot',
          {
            title: `${mode === 'viggle_swap' ? 'Viggle Swap' : 'Viggle Edit'} · ${a.name}`,
            mode,
            motionVideoAssetId: a.id,
            motionVideoPath: a.filePath,
            videoEngine: mode,
            viggleQuant: 'nvfp4',
            vigglePins: '12',
            viggleMegapixels: 0.38
          },
          zh ? `已新建 ${mode} 分镜并绑定源视频` : `Created ${mode} shot`
        )
        if (addRes?.shotId) {
          await runAction('set_studio_ui', { selectedShotId: addRes.shotId }, undefined, false)
          onNavigateSubMode('mode-video')
        }
        return
      }
      await runAction(
        'update_shot',
        {
          shotId: selectedShot.id,
          patch: {
            mode,
            videoEngine: mode,
            motionVideoAssetId: a.id,
            motionVideoPath: a.filePath,
            viggleQuant: selectedShot.viggleQuant || 'nvfp4',
            vigglePins: selectedShot.vigglePins || '12',
            viggleMegapixels: selectedShot.viggleMegapixels || 0.38
          }
        },
        zh ? `已绑定 Viggle 驱动源: ${a.name}` : `Bound Viggle source: ${a.name}`
      )
      onNavigateSubMode('mode-video')
    },
    [onNavigateSubMode, runAction, selectedShot, zh]
  )

  const handleRunUpscale = useCallback(
    async (req: UpscaleRunRequest): Promise<UpscaleRunResult | null> => {
      return runAction<UpscaleRunResult>(
        'upscale_media',
        {
          inputPath: req.inputPath,
          ...(req.assetId ? { assetId: req.assetId } : {}),
          engine: req.engine,
          ...(req.scale ? { scale: req.scale } : {}),
          quant: req.quant,
          ...(req.colorFix ? { colorFix: req.colorFix } : {}),
          ...(req.interval ? { interval: req.interval } : {}),
          ...(req.detail !== undefined ? { detail: req.detail } : {}),
          ...(req.batch ? { batch: req.batch } : {}),
          ...(req.overlap ? { overlap: req.overlap } : {}),
          ...(req.tile ? { tile: req.tile } : {}),
          ...(req.tileOverlap ? { tileOverlap: req.tileOverlap } : {}),
          ...(req.noise !== undefined ? { noise: req.noise } : {}),
          ...(req.seed ? { seed: req.seed } : {}),
          vramBudget: req.vramBudget,
          autoImport: req.autoImport,
          async: false
        },
        zh ? `超分完成 (${req.engine})` : `Upscale finished (${req.engine})`
      )
    },
    [runAction, zh]
  )

  const handleStepShot = useCallback(
    (delta: -1 | 1) => {
      if (shots.length === 0) return
      const curIdx = shots.findIndex((s) => s.id === selectedShot?.id)
      const nextIdx = curIdx < 0 ? 0 : Math.max(0, Math.min(shots.length - 1, curIdx + delta))
      const target = shots[nextIdx]
      if (target && target.id !== selectedShot?.id) {
        void runAction('set_studio_ui', { selectedShotId: target.id }, undefined, false)
      }
    },
    [runAction, selectedShot?.id, shots]
  )

  const handleStepTake = useCallback(
    (delta: -1 | 1) => {
      if (!selectedShot || selectedShot.takes.length === 0) return
      const curIdx = selectedShot.takes.findIndex((t) => t.id === selectedShot.activeTakeId)
      const baseIdx = curIdx < 0 ? selectedShot.takes.length - 1 : curIdx
      const nextIdx = Math.max(0, Math.min(selectedShot.takes.length - 1, baseIdx + delta))
      const take = selectedShot.takes[nextIdx]
      if (take && take.id !== selectedShot.activeTakeId) {
        void runAction('manage_takes', { shotId: selectedShot.id, action: 'set_active', takeId: take.id }, undefined, false)
      }
    },
    [runAction, selectedShot]
  )

  const handleAddShot = useCallback(async () => {
    const r = await runAction<{ shotId: string }>('add_shot', {
      title: zh ? `镜头 ${shots.length + 1}` : `Shot ${shots.length + 1}`,
      mode: 'fl2va',
      frames: 56,
      prompt: 'Warm sunlit cinematic scene with smooth natural movement and clean ambient sound.'
    })
    if (r?.shotId) {
      await runAction('set_studio_ui', { selectedShotId: r.shotId }, undefined, false)
    }
    return r?.shotId ?? null
  }, [runAction, shots.length, zh])

  const handleRenderCurrentShot = useCallback(() => {
    if (!selectedShot) return
    void runAction(
      'render_shot_draft',
      { shotId: selectedShot.id, async: true },
      zh ? `已提交 ${selectedShot.code} Draft 渲染` : `Queued Draft render for ${selectedShot.code}`,
      false
    )
  }, [runAction, selectedShot, zh])

  const handleBatchDraft = useCallback(() => {
    void runAction(
      'batch_render_shots',
      { tier: 'draft', reuseUnchanged: true, wait: false },
      zh ? '已智能入队 Draft 队列（跳过未改动）' : 'Queued smart Draft batch render',
      false
    )
  }, [runAction, zh])

  const handleExportBundle = useCallback(async () => {
    const target = await window.directStudio?.saveFile?.({
      title: zh ? '导出自包含便携工程包 (.dstudio.zip)' : 'Export Portable Bundle (.dstudio.zip)',
      defaultPath: `${(project?.name || 'directcut_project').replace(/[^a-zA-Z0-9_\-\u4e00-\u9fa5]/g, '_')}.dstudio.zip`,
      filters: [{ name: 'Portable Bundle', extensions: ['zip'] }]
    })
    if (target) {
      await runAction(
        'save_studio_project',
        { path: target, bundle: true, includeTakes: true },
        zh ? `已导出便携工程包: ${target}` : `Exported portable bundle: ${target}`
      )
    }
  }, [project?.name, runAction, zh])

  const handleRunAudit = useCallback(
    async (tier: QualityTier = 'draft') => {
      if (editOnlyMode || !window.directStudio?.callTool) return null
      const r = await window.directStudio.callTool<ProjectAuditReport>('lint_h3_prompt', { scope: 'project', tier })
      if (r?.ok && r.data) {
        setAuditReport(r.data)
        return r.data
      }
      return null
    },
    [editOnlyMode]
  )

  const handleSelectShotById = useCallback(
    async (shotId: string) => {
      if (!shotId) return
      setStudioState((prev) =>
        prev
          ? {
              ...prev,
              uiState: {
                ...(prev.uiState || { viewMode: 'storyboard', selectedShotId: '', selectedAssetId: '', leftTakeId: '', rightTakeId: '' }),
                selectedShotId: shotId
              }
            }
          : prev
      )
      await runAction('set_studio_ui', { selectedShotId: shotId }, undefined, false)
    },
    [runAction]
  )

  const handleInspectKitty = useCallback(
    async (args: { assetId?: string; shotId?: string; path?: string; title: string }) => {
      const r = await runAction<{ width?: number; height?: number; kittyOk?: boolean; kittyError?: string }>(
        'inspect_asset_frame',
        {
          ...(args.assetId ? { assetId: args.assetId } : {}),
          ...(args.shotId ? { shotId: args.shotId } : {}),
          ...(args.path ? { path: args.path } : {}),
          kittyPreview: true,
          kittyCols: 60
        },
        undefined,
        false
      )
      if (r?.kittyOk) {
        onNotify(zh ? `Kitty 帧检查就绪: ${args.title} (${r.width}×${r.height})` : `Kitty frame ready: ${args.title}`, 'info')
      } else if (r?.kittyError) {
        onNotify(r.kittyError, 'warn')
      }
    },
    [onNotify, runAction, zh]
  )

  const handleSendShotsToTimeline = useCallback(
    async (opts?: {
      action?: 'append' | 'insert' | 'replace_outdated' | 'sync_status'
      shotIds?: string[]
      insertAt?: number
      videoTrack?: string
      audioTrack?: string
      addMarkers?: boolean
      syncSubtitles?: boolean
      preserveInOut?: boolean
    }) => {
      if (editOnlyMode) return null
      if (!window.directStudio?.callTool) {
        onNotify(zh ? 'Studio 桥接未就绪' : 'Studio bridge unavailable', 'error')
        return null
      }
      const action = opts?.action ?? 'append'
      const args: Record<string, unknown> = {
        action,
        add_markers: opts?.addMarkers ?? true
      }
      if (opts?.shotIds && opts.shotIds.length > 0) args.shot_ids = opts.shotIds
      if (typeof opts?.insertAt === 'number' && Number.isFinite(opts.insertAt)) {
        args.insert_at = Math.max(0, opts.insertAt)
      }
      if (opts?.videoTrack) args.video_track = opts.videoTrack
      if (opts?.audioTrack) args.audio_track = opts.audioTrack
      if (typeof opts?.syncSubtitles === 'boolean') args.sync_subtitles = opts.syncSubtitles
      if (opts?.preserveInOut) args.preserve_in_out = true

      const res = await window.directStudio.callTool<{
        ok?: boolean
        action?: string
        placed_shots?: number
        placed_video_clips?: number
        placed_audio_clips?: number
        markers_added?: number
        replaced_count?: number
        skipped_count?: number
        clips?: Array<Record<string, unknown>>
      }>('studio_shots_to_timeline', args)

      if (!res?.ok) {
        onNotify(res?.error || (zh ? '推送分镜至时间线失败' : 'Failed to send shots to timeline'), 'error')
        return null
      }
      await refreshState()
      return res.data ?? {}
    },
    [editOnlyMode, onNotify, refreshState, zh]
  )

  const showTelaFirstRunWizard =
    needsAiRuntime && studioLoaded && Boolean(telaStatus) && !telaStatus?.configured && !wizardDismissed

  const showTelaUnconfiguredBanner =
    needsAiRuntime && studioLoaded && Boolean(telaStatus) && !telaStatus?.configured && wizardDismissed

  return {
    studioLoaded,
    studioState,
    project,
    shots,
    assets,
    uiState,
    selectedShot,
    jobs,
    livePreview,
    hwStatus,
    canvasGraph,
    setCanvasGraph,
    byoaAgents,
    busy,
    telaStatus,
    setTelaStatus,
    telaQueue,
    wizardDismissed,
    setWizardDismissed,
    showTelaFirstRunWizard,
    showTelaUnconfiguredBanner,
    upscalePreselectAssetId,
    setUpscalePreselectAssetId,
    upscaleDrawerTarget,
    setUpscaleDrawerTarget,
    auditReport,
    setAuditReport,
    showTemplatesModal,
    setShowTemplatesModal,
    templateDetailTarget,
    setTemplateDetailTarget,
    showGenModal,
    setShowGenModal,
    ensureStudioLoaded,
    refreshState,
    refreshHardware,
    refreshTelaStatus,
    refreshCanvasGraph,
    runAction,
    handleImportAsset,
    handleBindShot,
    handleClearRef,
    handlePickAndBindImage,
    handlePickMotionVideo,
    handleBindViggle,
    handleRunUpscale,
    handleStepShot,
    handleStepTake,
    handleAddShot,
    handleRenderCurrentShot,
    handleBatchDraft,
    handleExportBundle,
    handleRunAudit,
    handleSelectShotById,
    handleInspectKitty,
    handleSendShotsToTimeline
  }
}

export type StudioWorkspaceController = ReturnType<typeof useStudioWorkspace>
