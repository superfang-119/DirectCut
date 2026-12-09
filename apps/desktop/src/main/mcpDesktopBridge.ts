import { randomUUID } from 'crypto'
import type { BrowserWindow } from 'electron'
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from 'fs'
import { join } from 'path'
import {
  buildMcpAboutPayload,
  mapMagicEngineToProvider,
  mapProviderToMagicEngine,
  mergeExportQueueSnapshots,
  normalizeMagicEffort,
  normalizePreviewBackendLabel,
  type PreviewBackendLabel
} from '../shared/mcpBridgeHelpers'
import type { DesktopExportQueue } from './exportQueue'
import type { DesktopFolderWatcher } from './folderWatcher'
import { loadMagicConfig, saveMagicConfig, type MagicProviderKind } from './magicOrchestrator'
import type { DesktopMcpAugmentResult, DesktopMcpToolDelegate, DesktopMcpToolResult } from './mcpServer'
import type { DesktopModelManager, ModelMirrorMode } from './modelManager'
import { getEngineStatus, getNativeAddon } from './nativeBridge'
import type { DesktopUpdater } from './updater'

export interface DesktopMcpRendererRequest {
  requestId: string
  kind: 'manage_tabs' | 'manage_shortcuts'
  payload: Record<string, unknown>
}

export interface DesktopMcpRendererResponse {
  requestId: string
  ok: boolean
  data?: Record<string, unknown>
  error?: string
}

export interface DesktopMcpBridgeDeps {
  getMainWindow: () => BrowserWindow | null
  getRecoveryDir: () => string
  getExportQueue: () => DesktopExportQueue | null
  getModelManager: () => DesktopModelManager | null
  getFolderWatcher: () => DesktopFolderWatcher | null
  getUpdater: () => DesktopUpdater | null
  onUiStatePatched: (patch: Record<string, unknown>) => void
}

interface PendingRendererCall {
  resolve: (res: DesktopMcpRendererResponse | null) => void
  timer: NodeJS.Timeout
}

export function createDesktopMcpBridge(deps: DesktopMcpBridgeDeps): {
  delegate: DesktopMcpToolDelegate
  handleRendererResponse: (resp: DesktopMcpRendererResponse) => void
  setRendererPreviewBackend: (backend: PreviewBackendLabel) => void
  getRendererPreviewBackend: () => PreviewBackendLabel
  cancelAllPending: () => void
} {
  const pending = new Map<string, PendingRendererCall>()
  let rendererPreviewBackend: PreviewBackendLabel = '2d'

  const cancelAllPending = (): void => {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer)
      entry.resolve(null)
      pending.delete(id)
    }
  }

  const handleRendererResponse = (resp: DesktopMcpRendererResponse): void => {
    if (!resp || typeof resp.requestId !== 'string') return
    const slot = pending.get(resp.requestId)
    if (!slot) return
    clearTimeout(slot.timer)
    pending.delete(resp.requestId)
    slot.resolve(resp)
  }

  const requestRenderer = (
    kind: DesktopMcpRendererRequest['kind'],
    payload: Record<string, unknown>,
    timeoutMs = 4000
  ): Promise<DesktopMcpRendererResponse | null> => {
    const win = deps.getMainWindow()
    if (!win || win.isDestroyed() || win.webContents.isLoading()) {
      return Promise.resolve(null)
    }
    const requestId = randomUUID()
    return new Promise<DesktopMcpRendererResponse | null>((resolvePromise) => {
      const timer = setTimeout(() => {
        if (pending.has(requestId)) {
          pending.delete(requestId)
          resolvePromise(null)
        }
      }, timeoutMs)
      pending.set(requestId, { resolve: resolvePromise, timer })
      try {
        win.webContents.send('mcp:desktop-request', { requestId, kind, payload } satisfies DesktopMcpRendererRequest)
      } catch {
        clearTimeout(timer)
        pending.delete(requestId)
        resolvePromise(null)
      }
    })
  }

  const listRecoverySnapshots = (): Array<Record<string, unknown>> => {
    const dir = deps.getRecoveryDir()
    if (!existsSync(dir)) return []
    const items: Array<Record<string, unknown>> = []
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.room')) continue
      const tabId = f.slice(0, -5)
      const roomPath = join(dir, f)
      const metaPath = join(dir, `${tabId}.meta.json`)
      let title = 'Untitled.room'
      let savedAt = 0
      try {
        if (existsSync(metaPath)) {
          const meta = JSON.parse(readFileSync(metaPath, 'utf-8')) as { title?: string; savedAt?: number }
          if (meta.title) title = meta.title
          if (typeof meta.savedAt === 'number') savedAt = meta.savedAt
        }
        if (!savedAt) savedAt = statSync(roomPath).mtimeMs
        items.push({ tab_id: tabId, title, saved_at: savedAt, bytes: statSync(roomPath).size })
      } catch {
        // skip unreadable recovery entry
      }
    }
    items.sort((a, b) => Number(b.saved_at || 0) - Number(a.saved_at || 0))
    return items
  }

  const clearRecoverySnapshots = (): number => {
    const dir = deps.getRecoveryDir()
    if (!existsSync(dir)) return 0
    let cleared = 0
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.room') && !f.endsWith('.meta.json')) continue
      try {
        unlinkSync(join(dir, f))
        if (f.endsWith('.room')) cleared += 1
      } catch {
        // ignore
      }
    }
    return cleared
  }

  const delegate: DesktopMcpToolDelegate = {
    async interceptToolCall(toolName, args): Promise<DesktopMcpToolResult | null> {
      // #68 manage_tabs
      if (toolName === 'manage_tabs') {
        const action = typeof args.action === 'string' ? args.action : 'list'
        if (action === 'list_recovery') {
          const snapshots = listRecoverySnapshots()
          return {
            ok: true,
            data: {
              ok: true,
              action: 'list_recovery',
              mode: 'desktop',
              recovery_dir: deps.getRecoveryDir(),
              count: snapshots.length,
              snapshots,
              recovery_files: snapshots
            }
          }
        }
        if (action === 'clear_recovery') {
          const cleared = clearRecoverySnapshots()
          return {
            ok: true,
            data: {
              ok: true,
              action: 'clear_recovery',
              mode: 'desktop',
              recovery_dir: deps.getRecoveryDir(),
              cleared,
              recovery_files: []
            }
          }
        }
        const resp = await requestRenderer('manage_tabs', args)
        if (!resp) return null // Graceful fallback to C++ single-tab handler when renderer is unavailable
        return {
          ok: resp.ok,
          data: resp.data ?? { ok: resp.ok, error: resp.error || 'Tab operation failed' }
        }
      }

      // #71 manage_shortcuts
      if (toolName === 'manage_shortcuts') {
        const resp = await requestRenderer('manage_shortcuts', args)
        if (!resp) return null // Graceful fallback to C++ shortcut store when renderer is unavailable
        return {
          ok: resp.ok,
          data: resp.data ?? { ok: resp.ok, error: resp.error || 'Shortcut operation failed' }
        }
      }

      // #72 app_updater
      if (toolName === 'app_updater') {
        const action = typeof args.action === 'string' ? args.action : 'status'
        const updater = deps.getUpdater()
        if (action === 'about') {
          const eng = getEngineStatus() as unknown as Record<string, unknown>
          return {
            ok: true,
            data: buildMcpAboutPayload(String(eng.version || '1.0.0'), eng)
          }
        }
        if (!updater) {
          return { ok: false, data: { ok: false, action, error: 'Desktop updater not initialized' } }
        }
        const formatUpdater = (actionName: string, st: ReturnType<DesktopUpdater['getStatus']>): Record<string, unknown> => ({
          ok: true,
          action: actionName,
          mode: 'desktop',
          ...st,
          version: st.currentVersion,
          current_version: st.currentVersion,
          auto_check: st.autoCheck,
          update_available: st.state === 'available' || st.state === 'downloading' || st.state === 'downloaded',
          packaged: !st.testOrDevMode
        })
        if (action === 'status') {
          return { ok: true, data: formatUpdater('status', updater.getStatus()) }
        }
        if (action === 'check') {
          const st = await updater.checkForUpdates()
          return { ok: true, data: { ...formatUpdater('check', st), checked: true } }
        }
        if (action === 'set_auto_check') {
          const enabled = args.enabled !== false
          const st = updater.setAutoCheck(enabled)
          return { ok: true, data: formatUpdater('set_auto_check', st) }
        }
        if (action === 'download') {
          const st = await updater.downloadUpdate()
          return { ok: true, data: formatUpdater('download', st) }
        }
        if (action === 'install') {
          const st = updater.getStatus()
          if (st.testOrDevMode || st.state !== 'downloaded') {
            return {
              ok: true,
              data: {
                ...formatUpdater('install', st),
                installed: false,
                safe_blocked: true,
                reason: st.testOrDevMode
                  ? 'Install skipped in test/dev mode to keep Electron session alive'
                  : 'No downloaded update installer ready',
                status: st
              }
            }
          }
          const res = updater.installUpdate()
          return { ok: res.ok, data: { action: 'install', mode: 'desktop', ...res } }
        }
        return { ok: false, data: { ok: false, action, error: `Unsupported app_updater action: ${action}` } }
      }

      // #67 magic_director (desktop config sync; plan/run/compile_slots pass through directly to C++ DAG engine)
      if (toolName === 'magic_director') {
        const action = typeof args.action === 'string' ? args.action : 'plan'
        if (action === 'get_config') {
          const cfg = loadMagicConfig()
          const engineMode = mapProviderToMagicEngine(cfg.provider)
          return {
            ok: true,
            data: {
              ok: true,
              action: 'get_config',
              engine_mode: engineMode,
              magic_engine: engineMode,
              provider: cfg.provider,
              effort: cfg.effort,
              magic_effort: cfg.effort,
              model: cfg.model,
              base_url: cfg.baseUrl,
              preview_in_draft: cfg.previewInDraft,
              swarm_enabled: cfg.swarmEnabled,
              config: {
                engine_mode: engineMode,
                effort: cfg.effort,
                model: cfg.model,
                base_url: cfg.baseUrl
              }
            }
          }
        }
        if (action === 'set_config') {
          const cur = loadMagicConfig()
          const patch: Partial<ReturnType<typeof loadMagicConfig>> = {}
          const applied: Record<string, unknown> = {}
          const uiPatch: Record<string, unknown> = {}
          if (args.engine_mode === 'local' || args.engine_mode === 'cli' || args.engine_mode === 'api') {
            patch.provider = mapMagicEngineToProvider(args.engine_mode, cur.provider) as MagicProviderKind
            uiPatch.magic_engine = args.engine_mode
            applied.engine_mode = args.engine_mode
          }
          if (args.effort === 'low' || args.effort === 'medium' || args.effort === 'high') {
            patch.effort = normalizeMagicEffort(args.effort)
            uiPatch.magic_effort = patch.effort
            applied.effort = patch.effort
          }
          if (typeof args.model === 'string') {
            patch.model = args.model.trim()
            applied.model = patch.model
          }
          if (typeof args.base_url === 'string') {
            patch.baseUrl = args.base_url.trim()
            applied.base_url = patch.baseUrl
          }
          if (typeof args.preview_in_draft === 'boolean') {
            patch.previewInDraft = args.preview_in_draft
            applied.preview_in_draft = patch.previewInDraft
          }
          if (typeof args.swarm_enabled === 'boolean') {
            patch.swarmEnabled = args.swarm_enabled
            applied.swarm_enabled = patch.swarmEnabled
          }
          if (Object.keys(applied).length === 0) {
            return {
              ok: false,
              data: { ok: false, action: 'set_config', error: 'Provide engine_mode, effort, model or base_url for set_config.' }
            }
          }

          const saved = saveMagicConfig(patch)
          const resolvedMode = mapProviderToMagicEngine(saved.provider)
          uiPatch.magic_engine = resolvedMode
          uiPatch.magic_effort = saved.effort
          deps.onUiStatePatched(uiPatch)
          try {
            getNativeAddon()?.syncUiState?.(JSON.stringify(uiPatch))
          } catch {
            // ignore optional native sync error
          }
          return {
            ok: true,
            data: {
              ok: true,
              action: 'set_config',
              applied,
              engine_mode: resolvedMode,
              magic_engine: resolvedMode,
              provider: saved.provider,
              effort: saved.effort,
              magic_effort: saved.effort,
              model: saved.model,
              base_url: saved.baseUrl,
              preview_in_draft: saved.previewInDraft,
              swarm_enabled: saved.swarmEnabled,
              config: {
                engine_mode: resolvedMode,
                effort: saved.effort,
                model: saved.model,
                base_url: saved.baseUrl
              }
            }
          }
        }
        return null
      }

      return null
    },

    async augmentToolResult(
      toolName,
      args,
      nativeData,
      nativeIsError,
      ctx
    ): Promise<DesktopMcpAugmentResult | null> {
      const base = nativeData ? { ...nativeData } : {}
      const addon = getNativeAddon()
      const isDraft = Boolean(ctx?.draftToken)
      const blockSideEffects = nativeIsError || isDraft

      // #69 get_telemetry: merge desktop WebGL2-PBO backend, live audio meters, enhance progress & transport stats
      if (toolName === 'get_telemetry') {
        if (nativeIsError) return null
        const action = typeof args.action === 'string' ? args.action : 'all'
        if (action === 'set_preview_options') {
          if (!isDraft && typeof args.hdr16f_preview === 'boolean') {
            try {
              addon?.setHdr16fPreview?.(args.hdr16f_preview)
            } catch {
              // ignore
            }
          }
        }
        if (action === 'all' || action === 'audio_meters') {
          try {
            const meters = addon?.getAudioMeters?.()
            if (meters) {
              const prevAudio =
                base.audio_meters && typeof base.audio_meters === 'object'
                  ? (base.audio_meters as Record<string, unknown>)
                  : {}
              base.audio_meters = { ...prevAudio, ...meters }
            }
          } catch {
            // ignore
          }
        }
        if (action === 'all' || action === 'enhance_progress') {
          try {
            const assetId = typeof args.asset_id === 'string' ? args.asset_id : undefined
            const prog = addon?.getEnhanceProgress?.(assetId)
            if (prog) {
              const prevEnh =
                base.enhance_progress && typeof base.enhance_progress === 'object'
                  ? (base.enhance_progress as Record<string, unknown>)
                  : {}
              base.enhance_progress = { ...prevEnh, ...prog }
            }
          } catch {
            // ignore
          }
        }
        if (action === 'all' || action === 'preview_transport' || action === 'set_preview_options') {
          const prevTransport =
            base.preview_transport && typeof base.preview_transport === 'object'
              ? (base.preview_transport as Record<string, unknown>)
              : {}
          let addonStats: Record<string, unknown> = {}
          try {
            const st = addon?.getPreviewTransportStats?.()
            if (st && typeof st === 'object') addonStats = st
          } catch {
            // ignore
          }
          base.preview_transport = {
            ...prevTransport,
            ...addonStats,
            renderer_backend: rendererPreviewBackend,
            webgl2_pbo: rendererPreviewBackend === 'webgl2-pbo'
          }
        }
        base.renderer_preview_backend = rendererPreviewBackend
        return { data: base }
      }

      // #30 export_status: fuse DesktopExportQueue with headless native export jobs
      if (toolName === 'export_status') {
        const queue = deps.getExportQueue()
        if (!queue) return null
        const action = typeof args.action === 'string' ? args.action : args.job_id ? 'status' : 'list'
        const jobId = typeof args.job_id === 'string' ? args.job_id.trim() : ''

        if (action === 'clear_finished') {
          if (blockSideEffects) return null
          const remaining = queue.clearFinished()
          const nativeJobs = Array.isArray(base.jobs) ? (base.jobs as Array<Record<string, unknown>>) : []
          base.ok = true
          base.action = 'clear_finished'
          base.jobs = mergeExportQueueSnapshots(nativeJobs, remaining as unknown as Array<Record<string, unknown>>)
          base.desktop_queue_count = remaining.length
          return { data: base }
        }

        if ((action === 'cancel' || args.cancel === true) && jobId) {
          if (isDraft) return null
          const canceledDesktop = queue.cancel(jobId)
          if (canceledDesktop) {
            base.ok = true
            base.action = 'cancel'
            base.cancelled = true
            base.job_id = jobId
            return { data: base, clearError: true }
          }
          if (nativeIsError) return null
        }

        const desktopJobs = queue.getSnapshot() as unknown as Array<Record<string, unknown>>
        if (action === 'list' || (!jobId && action !== 'cancel' && args.cancel !== true)) {
          if (nativeIsError) return null
          const nativeJobs = Array.isArray(base.jobs) ? (base.jobs as Array<Record<string, unknown>>) : []
          base.ok = true
          base.action = 'list'
          base.jobs = mergeExportQueueSnapshots(nativeJobs, desktopJobs)
          base.count = (base.jobs as unknown[]).length
          return { data: base }
        }

        const matchedDesktop = desktopJobs.find((j) => j.jobId === jobId)
        if (matchedDesktop) {
          return {
            data: { ...base, ...matchedDesktop, ok: true, job_id: jobId },
            clearError: true
          }
        }
        return null
      }

      // #57 organize_media: drive OS FSWatcher for watch_disk / unwatch_disk / list_watched
      if (toolName === 'organize_media') {
        const watcher = deps.getFolderWatcher()
        const action = typeof args.action === 'string' ? args.action : ''
        if (!watcher) return null
        if (action === 'watch_disk') {
          if (blockSideEffects) return null
          const folderId = String(args.folder_id ?? base.folder_id ?? '').trim()
          const diskPath = String(args.disk_path ?? base.disk_path ?? '').trim()
          const name = String(args.folder_name ?? args.name ?? base.folder_name ?? base.name ?? folderId ?? diskPath).trim()
          if (folderId && diskPath) {
            watcher.addWatchedFolder({ id: folderId, name, diskPath })
          }
          const watched = watcher.getWatchedFolders()
          base.desktop_watched = watched
          base.active_watcher_count = watched.filter((w) => w.active).length
          return { data: base }
        }
        if (action === 'unwatch_disk') {
          if (blockSideEffects) return null
          const folderId = String(args.folder_id ?? base.folder_id ?? '').trim()
          if (folderId) {
            watcher.unwatchFolder(folderId)
          } else if (args.all === true) {
            watcher.unwatchAll()
          }
          const watched = watcher.getWatchedFolders()
          base.desktop_watched = watched
          base.active_watcher_count = watched.filter((w) => w.active).length
          return { data: base }
        }
        if (action === 'list_watched') {
          if (nativeIsError) return null
          const watched = watcher.getWatchedFolders()
          base.desktop_watched = watched
          base.active_watcher_count = watched.filter((w) => w.active).length
          return { data: base }
        }
        return null
      }

      // #66 model_manager: keep DesktopModelManager prefs & shared registry mirror/ORT DLL 100% in sync
      if (toolName === 'model_manager') {
        if (blockSideEffects) return null
        const mgr = deps.getModelManager()
        const action = typeof args.action === 'string' ? args.action : ''
        if (!mgr) return null
        if (action === 'set_mirror') {
          const rawMirror = String(args.mirror ?? base.mirror ?? 'official')
          const mirror: ModelMirrorMode = rawMirror === 'hf-mirror' ? 'hf-mirror' : 'official'
          const snap = mgr.setMirror(mirror)
          base.mirror = snap.mirror
          return { data: base }
        }
        if (action === 'set_onnx_runtime') {
          const dllPath = typeof args.dll_path === 'string' ? args.dll_path : ''
          const res = mgr.setOnnxRuntimePath(dllPath)
          base.onnxRuntime = res.snapshot.onnxRuntime
          return { data: base }
        }
        return null
      }

      // #54 set_ui_state: persist magic_engine / magic_effort changes to MagicConfig when mutated via MCP
      if (toolName === 'set_ui_state') {
        if (blockSideEffects) return null
        const cur = loadMagicConfig()
        const patch: Partial<ReturnType<typeof loadMagicConfig>> = {}
        let shouldSave = false
        if (args.magic_engine === 'local' || args.magic_engine === 'cli' || args.magic_engine === 'api') {
          patch.provider = mapMagicEngineToProvider(args.magic_engine, cur.provider) as MagicProviderKind
          shouldSave = true
        }
        if (args.magic_effort === 'low' || args.magic_effort === 'medium' || args.magic_effort === 'high') {
          patch.effort = args.magic_effort
          shouldSave = true
        }
        if (shouldSave) saveMagicConfig(patch)
        return null
      }

      return null
    }
  }

  return {
    delegate,
    handleRendererResponse,
    setRendererPreviewBackend: (b: PreviewBackendLabel) => {
      rendererPreviewBackend = normalizePreviewBackendLabel(b)
    },
    getRendererPreviewBackend: () => rendererPreviewBackend,
    cancelAllPending
  }
}
