// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { randomUUID } from 'crypto'
import {
  app,
  clipboard,
  dialog,
  nativeImage,
  shell,
  type BrowserWindow,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { MCP_SSOT_TOOL_COUNT, MCP_SSOT_VERSION, resolveMcpToolAlias } from '../shared/mcpGeneratedCatalog'
import {
  buildMcpAboutPayload,
  mapMagicEngineToProvider,
  mapProviderToMagicEngine,
  mergeExportQueueSnapshots,
  normalizeMagicEffort,
  normalizePreviewBackendLabel,
  type PreviewBackendLabel
} from '../shared/mcpBridgeHelpers'
import { CANVAS_CLI_IMAGE_MODEL_PRESETS, isCanvasCliImageModel } from '../shared/imageLibraryModel.ts'
import type { DesktopExportQueue } from './exportQueue'
import type { DesktopFolderWatcher } from './folderWatcher'
import { getSharedDirectorNoteStore } from './directorNoteStore'
import { getSharedGpuSerialMutex } from './gpuSerialMutex'
import { queryGpuLiveMetrics } from './gpuLiveTelemetry'
import { getSharedOvernightHuntManager } from './overnightHuntManager'
import { getSharedRenderEtaPredictor } from './renderEtaPredictor'
import { getSharedSpendDeskManager } from './spendDeskManager'
import { fetchSafeWebsiteSnapshot } from './websiteSizzleFetcher'
import { explainRenderFailure, type FailureExplainLang } from '../shared/renderFailureExplainer'
import type { RenderEtaRequest, SpendPolicy } from '../shared/spendDeskTypes'
import { buildCrewInboxItems, getSharedAgentCrewManager } from './studio/agentCrewManager'
import { getSharedCrewMemoryStore } from './studio/crewMemoryStore'
import type {
  CrewMemoryScope,
  CrewPresetId,
  CrewRole,
  DirectorAnnotationShape,
  DirectorNoteAnchorKind,
  DirectorNoteStatus,
  NormalizedRoiBox
} from '../shared/agentCrewTypes'
import { VRAM_TIER_PRESETS, type VramTierPresetId } from '../shared/telaEngineTypes'
import { loadMagicConfig, saveMagicConfig, type MagicProviderKind } from './magicOrchestrator'
import type { DesktopMcpAugmentResult, DesktopMcpToolDelegate, DesktopMcpToolResult } from './mcpServer'
import type { DesktopModelManager, ModelMirrorMode } from './modelManager'
import type { FontManager } from './fontManager'
import type { FontMirrorMode, FontPackId } from '../shared/fontCatalogTypes'
import { resolveModelsDir } from './modelManager'
import { getEngineStatus, getNativeAddon, markNativeProjectTouched } from './nativeBridge'
import { projectSyncGate } from './projectSyncGate'
import { injectCapcutCryptoExportConfig } from './capcutCryptoConfig'
import type { MusicStudioManager } from './musicStudioManager'
import { getMusicLibraryStore } from './musicLibraryStore'
import { writeSongWithAiOrOffline } from './musicSongwriter'
import type { SongWriteMode } from '../shared/songwritingEngine'
import { renderRegionalScoreWithDirectCut, resolveRegionalHistoryContext } from './regionalScoreRenderer'
import type { RegionalCulture, RegionalSceneInput } from '../shared/regionalMusicEngine'
import type { MusicEnginePresetId } from '../shared/musicStudioTypes'
import type { VoiceStudioManager } from './voiceStudioManager'
import type { MvPipelineManager } from './mvPipelineManager'
import type { ForensicRepairManager } from './forensicRepairManager'
import { clampKokoroSpeed } from '../shared/voiceQcEngine'
import type {
  VoiceBatchShotInput,
  VoiceEmotionMode,
  VoiceEngineMode,
  VoiceReverbPreset,
  VoiceTargetGender
} from '../shared/voiceStudioTypes'
import {
  compareAbc,
  compileEventsToAbc,
  compileMusicStyle,
  inspectAbc,
  instrumentalizeAbc,
  stripAbcChords
} from '../shared/yue2AbcEngine'
import type {
  AbcCompileEventInput,
  AbcVoiceName,
  MusicHarmonyOptions,
  MusicShotSliceInput,
  MusicStemEngine,
  MusicStyleSpec
} from '../shared/musicStudioTypes'
import type { TelaEngineManager } from './telaEngineManager'
import type { ModelPresetId } from '../shared/telaEngineTypes'
import type { DesktopUpdater } from './updater'
import { EXTRAS_GENRE_PRESETS, getExtrasPresetById } from '../shared/extrasPresets'
import {
  compileExtrasPrompt,
  listExtrasPresetsSummary,
  parseCellId,
  sanitizeLifelikeText,
  validateCellSelectionForVideo
} from '../shared/extrasStudioEngine'
import type {
  ExtrasBuiltInSample,
  ExtrasCellId,
  ExtrasDispatchMode,
  ExtrasImageModel,
  ExtrasLayoutMode,
  ExtrasResolutionPreset
} from '../shared/extrasStudioTypes'
import { listCaseLibrary, loadCaseTemplate, locateCasesDir } from './caseLibrary'
import { handleCanvasCliAction } from './canvasCliActions'
import {
  cropExtrasSheetCells,
  downscaleExtrasSheet,
  patchExtrasSheetCell
} from './extrasImageOps'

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
  getFontManager?: () => FontManager | null
  getFolderWatcher: () => DesktopFolderWatcher | null
  getUpdater: () => DesktopUpdater | null
  getTelaEngineManager?: () => TelaEngineManager | null
  getMusicStudioManager?: () => MusicStudioManager | null
  getVoiceStudioManager?: () => VoiceStudioManager | null
  getMvPipelineManager?: () => MvPipelineManager | null
  getForensicRepairManager?: () => ForensicRepairManager | null
  getCapcutCryptoConfig?: () => { engineDir: string; adapterPath: string; defaultAdapterPath?: string }
  onProjectMutated?: (updatedRoomJson: string) => void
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

  const augmentedTools = new Set([
    'get_telemetry',
    'export_status',
    'organize_media',
    'model_manager',
    'set_ui_state',
    'get_hardware_and_tela_status',
    'manage_engine',
    'render_shot_draft',
    'refine_shot',
    'upscale_media',
    'generate_asset_image'
  ])

  const mergeTelaStatusSnapshot = (
    toolName: string,
    base: Record<string, unknown>,
    telaMgr: TelaEngineManager
  ): Record<string, unknown> => {
    const envCfg = String(process.env.DIRECTCUT_TELA_CONFIG_PATH || '').trim().toLowerCase()
    const isolatedDisabled = envCfg === 'none' || envCfg === 'disabled' || envCfg === 'off'
    const snap = telaMgr.getStatusSnapshot()
    const configured = isolatedDisabled ? false : snap.configured
    const activeVersion = snap.activeVersion?.version || (typeof base.activeVersion === 'string' ? base.activeVersion : '')
    const telaExe = configured ? snap.telaExeResolved || '' : (typeof base.telaExe === 'string' ? base.telaExe : '')

    // Preserve all C++ StudioMcpEngine discovery fields (gpu, imageModels, upscalerModels, videoCapabilities, discoveredCheckpoints, discoveredLoras, workers, _deprecation)
    const merged: Record<string, unknown> = {
      ...base,
      ok: base.ok !== false,
      action: typeof base.action === 'string' && base.action ? base.action : 'status',
      mode: 'desktop',
      configured,
      source: configured ? snap.telaExeSource : (typeof base.source === 'string' ? base.source : 'none'),
      telaExe,
      tela_exe: telaExe,
      activeVersion,
      active_version: activeVersion,
      model_dirs: [snap.modelsDir, ...snap.extraModelDirs].filter(Boolean),
      hf_mirror:
        snap.network.hfSourceMode === 'official'
          ? 'official'
          : snap.network.hfSourceMode === 'custom'
            ? 'custom'
            : snap.network.hfMirrorId || 'hf-mirror',
      hf_mirror_custom_url: snap.network.hfCustomUrlTemplate || '',
      proxy_url: snap.network.proxyUrl || '',
      agent_confirm_threshold_gb: snap.agentConfirmThresholdGb,
      accepted_licenses: Object.keys(snap.acceptedLicenses || {}),
      capabilities: snap.capabilities,
      queue: snap.queue,
      catalog_version: snap.catalogVersion,
      recommended_tela_version: snap.recommendedTelaVersion,
      config_path: snap.configPath,
      runtime: snap.runtime,
      spill_dir: snap.runtime?.spillDir ?? '',
      vram_tier_preset: snap.runtime?.vramTierPreset ?? 'auto',
      vram_tier_presets: VRAM_TIER_PRESETS
    }
    if (!configured && !merged.code) {
      merged.code = 'ENGINE_NOT_CONFIGURED'
      merged.hint =
        'Tela AI engine is not configured. Open Settings -> AI Engine to install or adopt a local tela.exe.'
    }
    if (toolName === 'get_hardware_and_tela_status' && !merged._deprecation) {
      const aliasMeta = resolveMcpToolAlias(toolName)
      if (aliasMeta) {
        merged._deprecation = {
          deprecated: true,
          old_name: aliasMeta.oldName,
          renamed_to: aliasMeta.targetName,
          remove_in: aliasMeta.removeIn,
          hint: aliasMeta.hint
        }
      }
    }
    return merged
  }

  const delegate: DesktopMcpToolDelegate = {
    shouldAugmentToolResult: (toolName: string) => augmentedTools.has(toolName),
    async interceptToolCall(toolName, args, ctx): Promise<DesktopMcpToolResult | null> {
      if (toolName === 'export' && deps.getCapcutCryptoConfig) {
        try {
          const cfg = deps.getCapcutCryptoConfig()
          const injected = injectCapcutCryptoExportConfig(
            toolName,
            args || {},
            { engineDir: cfg?.engineDir || '', adapterPath: cfg?.adapterPath || '' },
            cfg?.defaultAdapterPath || ''
          )
          if (injected !== args && injected) Object.assign(args, injected)
        } catch {
          // keep original args if optional local config cannot be read
        }
      }
      const dispatchNativeTool = async (
        targetTool: string,
        targetArgs: Record<string, unknown>
      ): Promise<{ ok: boolean; data: Record<string, unknown>; mutated: boolean; updatedRoomJson?: string }> => {
        const addon = getNativeAddon()
        if (!addon?.mcpDispatch) {
          return { ok: false, data: { error: 'Native MCP engine not loaded' }, mutated: false }
        }
        await projectSyncGate.waitForIdle()
        try {
          const reqStr = JSON.stringify({
            jsonrpc: '2.0',
            id: Date.now(),
            method: 'tools/call',
            params: { name: targetTool, arguments: targetArgs }
          })
          const res = addon.mcpDispatchAsync
            ? await addon.mcpDispatchAsync(reqStr, ctx?.clientName || 'DirectCutMusic', ctx?.draftToken || '')
            : addon.mcpDispatch(reqStr, ctx?.clientName || 'DirectCutMusic', ctx?.draftToken || '')
          if (res.liveProjectMutated) {
            markNativeProjectTouched()
            if (res.updatedRoomJson && ctx?.clientName !== 'DirectCutUI') {
              deps.onProjectMutated?.(res.updatedRoomJson)
            }
          }
          const rpc = JSON.parse(res.responseJson) as {
            result?: { isError?: boolean; content?: Array<{ type?: string; text?: string }> }
            error?: unknown
          }
          if (rpc.error) {
            return { ok: false, data: { error: JSON.stringify(rpc.error) }, mutated: false }
          }
          const text = rpc.result?.content?.[0]?.text || '{}'
          let parsed: Record<string, unknown> = {}
          try {
            const p = JSON.parse(text) as unknown
            if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p as Record<string, unknown>
          } catch {
            parsed = { text }
          }
          return {
            ok: !rpc.result?.isError,
            data: parsed,
            mutated: Boolean(res.liveProjectMutated),
            updatedRoomJson: res.liveProjectMutated ? res.updatedRoomJson : undefined
          }
        } catch (err) {
          return {
            ok: false,
            data: { error: err instanceof Error ? err.message : String(err) },
            mutated: false
          }
        }
      }

      const fmtSrtTime = (sec: number): string => {
        const clamped = Math.max(0, sec)
        const hh = Math.floor(clamped / 3600)
        const mm = Math.floor((clamped % 3600) / 60)
        const ss = Math.floor(clamped % 60)
        const ms = Math.round((clamped - Math.floor(clamped)) * 1000)
        return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`
      }

      if (toolName === 'generate_asset_image' && typeof args.model === 'string' && isCanvasCliImageModel(args.model)) {
        const startedAt = Date.now()
        const rawResolution = String(args.resolution || '2K')
        const outputPath = typeof args.outputPath === 'string' && args.outputPath.trim()
          ? args.outputPath.trim()
          : join(app.getPath('userData'), 'CanvasGeneration', `${randomUUID()}.png`)
        mkdirSync(dirname(outputPath), { recursive: true })
        const result = await handleCanvasCliAction({
          ...args,
          action: 'canvas_cli',
          operation: 'create_image',
          name: args.name || 'Canvas image',
          model: args.cliModel || CANVAS_CLI_IMAGE_MODEL_PRESETS[args.model],
          presetModel: args.model,
          mode: args.task === 'edit' || args.task === 'inpaint' ? 'i2i' : 't2i',
          resolution: rawResolution === 'custom' ? '2K' : rawResolution.toUpperCase(),
          ratio: args.aspectRatio || '1:1',
          dryRun: args.dryRun === true,
          wait: args.wait !== false,
          outputPath
        }, {
          importAsset: async (assetArgs) => dispatchNativeTool('import_asset', assetArgs)
        })
        return {
          ok: result.ok,
          data: {
            ...result.data,
            model: args.model,
            wallSec: (Date.now() - startedAt) / 1000
          }
        }
      }

      if (toolName === 'case_library') {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list'
        const source = typeof args.source === 'string' ? args.source.trim().toLowerCase() : ''
        if (action === 'list' && source === 'tela') {
          const cases = listCaseLibrary().filter((item) => item.source === 'tela')
          return { ok: true, data: { cases, count: cases.length, source: 'tela' } }
        }
        const caseId = typeof args.case_id === 'string' ? args.case_id.trim() : ''
        if (action === 'load' && caseId.startsWith('tela_')) {
          const result = await loadCaseTemplate(
            caseId,
            args.animate === true ? 'animated' : 'direct',
            typeof args.variant_id === 'string' ? args.variant_id : ''
          )
          let studioAssetId = ''
          if (result.ok) {
            const showcase = result.showcase
            if (!showcase) return { ok: false, data: { ok: false, error: 'Invalid Tela showcase Studio handoff' } }
            const imported = await dispatchNativeTool('import_asset', {
              path: showcase.filePath,
              kind: 'scene',
              name: showcase.name,
              prompt: showcase.prompt,
              tags: showcase.tags
            })
            studioAssetId = imported.ok && typeof imported.data?.assetId === 'string' ? imported.data.assetId : ''
            if (!studioAssetId) return { ok: false, data: { ok: false, error: imported.data?.error || 'Tela showcase Studio import failed' } }
            const selected = await dispatchNativeTool('set_studio_ui', { selectedAssetId: studioAssetId })
            if (!selected.ok) return { ok: false, data: { ok: false, error: selected.data?.error || 'Tela showcase selection failed' } }
            deps.onUiStatePatched({
              ...(result.targetStage ? { stage: result.targetStage } : {}),
              ...(result.targetSubview ? { subview: result.targetSubview } : {}),
              ...(showcase.kind === 'video' ? {
                showcase_preview: {
                  shotId: '', takeId: '', outputPath: showcase.filePath, name: showcase.name,
                  prompt: showcase.prompt, wallSec: 0, width: showcase.width, height: showcase.height,
                  durationSec: showcase.durationSec, hasAudio: showcase.hasAudio
                }
              } : {})
            })
          }
          return {
            ok: result.ok,
            data: {
              ...result,
              studioAssetId,
              cached: true
            }
          }
        }
      }

      // #142 manage_music_studio -> DirectCut engines, ABC tools, library and regional score bridge
      if (toolName === 'manage_music_studio') {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'status'
        const musicMgr = deps.getMusicStudioManager?.() ?? null

        if (action === 'render_regional_score') {
          try {
            let scenes = Array.isArray(args.scenes) ? args.scenes as RegionalSceneInput[] : []
            const historyContext = await resolveRegionalHistoryContext(scenes, args.culture, (historyAction) =>
              dispatchNativeTool('manage_history_film', { action: historyAction })
            )
            scenes = historyContext.scenes
            const historyBible = historyContext.historyBible
            const culture = String(args.culture || historyContext.plannedCulture || 'jawa') as RegionalCulture
            const durationSec = [args.target_duration_sec, args.targetDurationSec, args.duration_sec, historyContext.plannedDuration]
              .find((value): value is number => typeof value === 'number' && Number.isFinite(value)) ?? 12
            const store = getMusicLibraryStore()
            const requestedPath = String(args.output_path || args.outputPath || '').trim()
            if (requestedPath && (!resolve(requestedPath).toLowerCase().endsWith('.wav') || requestedPath.includes('://'))) {
              return { ok: false, data: { ok: false, action, error: 'output_path must be a local .wav file.' } }
            }
            const outputDir = requestedPath ? dirname(resolve(requestedPath)) : join(dirname(store.getPath()), 'regional')
            const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : `Regional score · ${culture}`
            const rendered = await renderRegionalScoreWithDirectCut({
              culture, scenes, targetDurationSec: durationSec, title,
              outputPath: requestedPath ? resolve(requestedPath) : undefined,
              enginePreset: typeof args.engine_preset === 'string' ? args.engine_preset as MusicEnginePresetId : undefined,
              seed: typeof args.seed === 'number' ? args.seed : undefined
            }, { outputDir, musicStudio: musicMgr ?? undefined })
            const outputPath = rendered.outputPath
            const track = store.upsertTrack({
              title,
              filePath: outputPath,
              engineLabel: rendered.engineLabel,
              styleSummary: rendered.styleSummary,
              bpm: rendered.bpm,
              keySignature: rendered.keySignature,
              durationSec: rendered.durationSec,
              sampleRate: rendered.sampleRate
            })
            const imported = await dispatchNativeTool('import_asset', {
              path: outputPath, kind: 'audio', name: track.title,
              prompt: rendered.approximation, tags: ['regional', culture, rendered.engineId]
            })
            if (!imported.ok) return { ok: false, data: { ok: false, action, outputPath, error: String(imported.data.error || 'Could not import regional WAV into Studio assets.') } }
            if (historyBible && Object.keys(historyBible).length > 0) {
              const recorded = await dispatchNativeTool('manage_history_film', {
                action: 'music', confirmApply: true,
                record: {
                  outputPath, culture, durationSec: rendered.durationSec, eventCount: rendered.eventCount,
                  plannedEventCount: rendered.plannedEventCount, peak: rendered.peak,
                  sampleRate: rendered.sampleRate, channels: rendered.channels,
                  approximation: rendered.approximation, assetId: imported.data.assetId || '', createdAt: track.createdAt,
                  engineId: rendered.engineId, engineLabel: rendered.engineLabel, fallbackReason: rendered.fallbackReason || ''
                }
              })
              if (!recorded.ok) return { ok: false, data: { ok: false, action, outputPath, error: String(recorded.data.error || 'Could not save regional WAV in the history project.') } }
            }
            return { ok: true, data: {
              ...rendered,
              ok: true, action, culture, bytes: readFileSync(outputPath).length,
              track, assetId: imported.data.assetId || ''
            } }
          } catch (error) {
            return { ok: false, data: { ok: false, action, error: error instanceof Error ? error.message : String(error) } }
          }
        }

        // Pure CPU actions work even without external YuE2 Studio installed
        if (action === 'compile_style') {
          const rawSpec =
            args.style_spec && typeof args.style_spec === 'object' && !Array.isArray(args.style_spec)
              ? (args.style_spec as MusicStyleSpec)
              : {}
          const spec: MusicStyleSpec = {
            ...rawSpec,
            ...(typeof args.instrumental === 'boolean' ? { instrumental: args.instrumental } : {}),
            ...(typeof args.abc === 'string' ? { abc: args.abc } : {})
          }
          const compiled = compileMusicStyle(spec)
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...compiled } }
        }
        if (action === 'abc_inspect') {
          const abc = typeof args.abc === 'string' ? args.abc : ''
          if (!abc.trim()) {
            return { ok: false, data: { ok: false, action, error: 'abc_inspect requires non-empty abc string.' } }
          }
          try {
            const report = inspectAbc(abc)
            return { ok: true, data: { ok: true, action, mode: 'desktop', report } }
          } catch (err) {
            return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
          }
        }
        if (action === 'abc_compare') {
          const before = typeof args.abc === 'string' ? args.abc : ''
          const after = typeof args.abc_after === 'string' ? args.abc_after : ''
          if (!before.trim() || !after.trim()) {
            return { ok: false, data: { ok: false, action, error: 'abc_compare requires both abc and abc_after.' } }
          }
          try {
            const voicesRaw = typeof args.voices === 'string' ? args.voices : 'both'
            const voices: 'both' | AbcVoiceName =
              voicesRaw === 'Vocal' || voicesRaw === 'Ins' ? voicesRaw : 'both'
            const report = compareAbc(before, after, {
              voices,
              allowTempoChange: args.allow_tempo_change === true
            })
            return { ok: true, data: { ok: true, action, mode: 'desktop', report } }
          } catch (err) {
            return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
          }
        }
        if (action === 'abc_strip_chords') {
          const abc = typeof args.abc === 'string' ? args.abc : ''
          if (!abc.trim()) {
            return { ok: false, data: { ok: false, action, error: 'abc_strip_chords requires non-empty abc string.' } }
          }
          try {
            const keepRaw = typeof args.keep_voice === 'string' ? args.keep_voice : 'both'
            const keepVoice: 'both' | AbcVoiceName =
              keepRaw === 'Vocal' || keepRaw === 'Ins' ? keepRaw : 'both'
            const stripped = stripAbcChords(abc, keepVoice)
            return { ok: true, data: { ok: true, action, mode: 'desktop', abc: stripped, keep_voice: keepVoice } }
          } catch (err) {
            return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
          }
        }
        if (action === 'abc_compile') {
          const events = args.events
          if (!events || typeof events !== 'object' || Array.isArray(events)) {
            return { ok: false, data: { ok: false, action, error: 'abc_compile requires events object.' } }
          }
          try {
            const compiled = compileEventsToAbc(events as AbcCompileEventInput)
            return { ok: true, data: { ok: true, action, mode: 'desktop', ...compiled } }
          } catch (err) {
            return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
          }
        }
        if (action === 'abc_instrumentalize') {
          const abc = typeof args.abc === 'string' ? args.abc : ''
          if (!abc.trim()) {
            return { ok: false, data: { ok: false, action, error: 'abc_instrumentalize requires non-empty abc string.' } }
          }
          try {
            const overlap = args.overlap === 'error' ? 'error' : 'vocal'
            const keepChords = args.keep_chords !== false
            const result = instrumentalizeAbc(abc, { overlap, keepChords })
            return { ok: true, data: { ok: true, action, mode: 'desktop', ...result } }
          } catch (err) {
            return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
          }
        }

        if (!musicMgr) {
          return { ok: false, data: { ok: false, action, error: 'MusicStudioManager is unavailable.' } }
        }

        if (action === 'status') {
          const snap = await musicMgr.getStatus()
          return { ok: true, data: { action, mode: 'desktop', ...snap } }
        }
        if (action === 'configure') {
          musicMgr.configure({
            ...(typeof args.install_dir === 'string' ? { installDir: args.install_dir } : {}),
            ...(typeof args.mcp_url === 'string' ? { mcpUrl: args.mcp_url } : {}),
            ...(typeof args.auto_pause_vram === 'boolean' ? { autoPauseVram: args.auto_pause_vram } : {})
          })
          const snap = await musicMgr.getStatus()
          return { ok: true, data: { action, mode: 'desktop', ...snap } }
        }
        if (action === 'engine_pause') {
          const paused = await musicMgr.enginePause()
          return { ok: true, data: { ok: true, action, mode: 'desktop', result: paused } }
        }
        if (action === 'engine_resume') {
          const resumed = await musicMgr.engineResume()
          return { ok: true, data: { ok: true, action, mode: 'desktop', result: resumed } }
        }
        if (action === 'list_loras') {
          const loras = musicMgr.listLocalLoras()
          return { ok: true, data: { ok: true, action, mode: 'desktop', count: loras.length, loras } }
        }
        if (action === 'compose_score') {
          const res = await musicMgr.composeScore(args)
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...res } }
        }
        if (action === 'transcribe_score') {
          const payload: Record<string, unknown> = {}
          if (typeof args.input_path === 'string') payload.path = args.input_path
          if (typeof args.song_id === 'string') payload.song_id = args.song_id
          if (typeof args.melody_only === 'boolean') payload.melody_only = args.melody_only
          const res = await musicMgr.transcribeScore(payload)
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...res } }
        }
        if (action === 'restore_audio') {
          const payload: Record<string, unknown> = {}
          if (typeof args.input_path === 'string') payload.path = args.input_path
          if (typeof args.song_id === 'string') payload.song_id = args.song_id
          const res = await musicMgr.restoreAudio(payload)
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...res } }
        }
        if (action === 'list_music_engines') {
          const snap = await musicMgr.listMusicEngines()
          return { ok: true, data: { action, mode: 'desktop', ...snap } }
        }
        if (action === 'music_pair_unload') {
          const res = await musicMgr.unloadMusicPair()
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...res } }
        }
        if (action === 'install_music_recipe') {
          const res = await musicMgr.installMusicRecipe({
            recipeEngine:
              typeof args.recipe_engine === 'string'
                ? args.recipe_engine
                : typeof args.recipeEngine === 'string'
                  ? args.recipeEngine
                  : undefined,
            recipeModel:
              typeof args.recipe_model === 'string'
                ? args.recipe_model
                : typeof args.recipeModel === 'string'
                  ? args.recipeModel
                  : undefined,
            confirmInstall: args.confirm_install === true || args.confirmInstall === true
          })
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
        if (action === 'raw_mcp') {
          const mcpTool = typeof args.mcp_tool === 'string' ? args.mcp_tool.trim() : ''
          if (!mcpTool) {
            return { ok: false, data: { ok: false, action, error: 'raw_mcp requires mcp_tool name.' } }
          }
          const mcpArgs =
            args.mcp_args && typeof args.mcp_args === 'object' && !Array.isArray(args.mcp_args)
              ? (args.mcp_args as Record<string, unknown>)
              : {}
          const result = await musicMgr.rawMcp(mcpTool, mcpArgs)
          return { ok: true, data: { ok: true, action, mode: 'desktop', mcp_tool: mcpTool, result } }
        }
        if (action === 'create_song') {
          const rawHarmony = args.harmony
          const harmony: MusicHarmonyOptions | false | undefined =
            rawHarmony === false
              ? false
              : rawHarmony && typeof rawHarmony === 'object' && !Array.isArray(rawHarmony)
                ? (rawHarmony as MusicHarmonyOptions)
                : undefined
          const rawSpec =
            args.style_spec && typeof args.style_spec === 'object' && !Array.isArray(args.style_spec)
              ? (args.style_spec as MusicStyleSpec)
              : undefined
          const rawPreset = typeof args.engine_preset === 'string' ? args.engine_preset.trim() : typeof args.enginePreset === 'string' ? args.enginePreset.trim() : ''
          const enginePreset =
            rawPreset === 'ace_compose_yue2_render' ||
            rawPreset === 'ace_flash' ||
            rawPreset === 'yue2' ||
            rawPreset === 'minimax_music3' ||
            rawPreset === 'acestep_1_5'
              ? rawPreset
              : 'yue2'
          const rawBackend = typeof args.ace_backend === 'string' ? args.ace_backend.trim() : typeof args.aceBackend === 'string' ? args.aceBackend.trim() : ''
          const aceBackend =
            rawBackend === 'acemusic-cpp' || rawBackend === 'hotstep' || rawBackend === 'audio.cpp'
              ? rawBackend
              : undefined
          const rawVariant = typeof args.ace_variant === 'string' ? args.ace_variant.trim().toLowerCase() : typeof args.aceVariant === 'string' ? args.aceVariant.trim().toLowerCase() : ''
          const aceVariant =
            rawVariant === 'bf16' ||
            rawVariant === 'q8_0' ||
            rawVariant === 'q6_k' ||
            rawVariant === 'q4_k_m' ||
            rawVariant === 'q4_0' ||
            rawVariant === 'f16'
              ? rawVariant
              : undefined
          const rawSampler = typeof args.sampler_mode === 'string' ? args.sampler_mode.trim().toLowerCase() : ''
          const samplerMode =
            rawSampler === 'ab3' || rawSampler === 'euler' || rawSampler === 'midpoint'
              ? rawSampler
              : undefined
          const rawRedo = typeof args.redo === 'string' ? args.redo.trim() : ''
          const redo = rawRedo === '12' || rawRedo === '16' || rawRedo === '32' ? rawRedo : undefined
          const rawAsMode = typeof args.acestep_mode === 'string' ? args.acestep_mode.trim().toLowerCase() : ''
          const acestepMode =
            rawAsMode === 'create' || rawAsMode === 'plan' || rawAsMode === 'understand' || rawAsMode === 'repaint'
              ? rawAsMode
              : undefined
          const res = await musicMgr.createSong({
            title: typeof args.title === 'string' ? args.title : undefined,
            style: typeof args.style === 'string' ? args.style : undefined,
            styleSpec: rawSpec,
            lyrics: typeof args.lyrics === 'string' ? args.lyrics : undefined,
            instrumental: args.instrumental === true,
            abc: typeof args.abc === 'string' ? args.abc : undefined,
            lora: typeof args.lora === 'string' ? args.lora : undefined,
            harmony,
            outputDir: typeof args.out_dir === 'string' ? args.out_dir : undefined,
            sampleRate: typeof args.sample_rate === 'number' ? args.sample_rate : undefined,
            bitDepth: args.bit_depth === 24 ? 24 : 16,
            targetLufs: typeof args.target_lufs === 'number' ? args.target_lufs : undefined,
            ceilingDbtp: typeof args.ceiling_dbtp === 'number' ? args.ceiling_dbtp : undefined,
            seed: typeof args.seed === 'number' ? args.seed : undefined,
            autoPauseVram: typeof args.auto_pause_vram === 'boolean' ? args.auto_pause_vram : undefined,
            enginePreset,
            musicSource:
              args.music_source && typeof args.music_source === 'object' && !Array.isArray(args.music_source)
                ? (args.music_source as Record<string, unknown>)
                : undefined,
            aceBackend,
            aceVariant,
            loopDepth: typeof args.loop_depth === 'number' ? args.loop_depth : undefined,
            samplerMode,
            steps: typeof args.steps === 'number' ? args.steps : undefined,
            redo,
            keyscale: typeof args.keyscale === 'string' ? args.keyscale : undefined,
            timesignature: typeof args.timesignature === 'string' ? args.timesignature : undefined,
            synthBatchSize: typeof args.synth_batch_size === 'number' ? args.synth_batch_size : undefined,
            acestepMode,
            durationSec: typeof args.duration_sec === 'number' ? args.duration_sec : undefined,
            songId: typeof args.song_id === 'string' ? args.song_id : undefined
          })
          if (res.ok && res.wavPath) {
            try {
              getMusicLibraryStore().upsertTrack({
                title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : '原创歌曲',
                filePath: res.wavPath,
                engineLabel: enginePreset === 'ace_compose_yue2_render' ? 'ACE + YuE2' : enginePreset || 'YuE2',
                styleSummary: typeof args.style === 'string' ? args.style : '',
                bpm: typeof rawSpec?.bpm === 'number' ? rawSpec.bpm : 96,
                keySignature: typeof args.keyscale === 'string' && args.keyscale.trim() ? args.keyscale.trim() : 'G Major',
                durationSec: typeof args.duration_sec === 'number' ? args.duration_sec : 120,
                sampleRate: typeof args.sample_rate === 'number' ? args.sample_rate : 48000
              })
            } catch {
              // non-fatal song library sync
            }
          }
          let updatedRoomJson: string | undefined
          if (res.ok && res.wavPath && (args.import_to_timeline !== false || args.add_to_timeline === true)) {
            const imp = await dispatchNativeTool('import_media', { paths: [res.wavPath] })
            if (imp.updatedRoomJson) updatedRoomJson = imp.updatedRoomJson
            const assetIds = Array.isArray(imp.data.imported)
              ? (imp.data.imported as Array<{ id?: string; asset_id?: string }>)
              : Array.isArray(imp.data.assets)
                ? (imp.data.assets as Array<{ id?: string; asset_id?: string }>)
                : []
            const assetId = assetIds[0]?.id || assetIds[0]?.asset_id || (typeof imp.data.asset_id === 'string' ? imp.data.asset_id : undefined)
            if (assetId) {
              res.importedAssetId = assetId
              if (args.add_to_timeline === true) {
                const addRes = await dispatchNativeTool('add_clip', {
                  asset_id: assetId,
                  track: 'A2',
                  start: 0
                })
                if (addRes.updatedRoomJson) updatedRoomJson = addRes.updatedRoomJson
              }
            }
          }
          return {
            ok: res.ok,
            data: { action, mode: 'desktop', ...res, ...(updatedRoomJson ? { updatedRoomJson } : {}) }
          }
        }
        if (action === 'split_stems') {
          const inputPath = typeof args.input_path === 'string' ? args.input_path.trim() : ''
          if (!inputPath) {
            return { ok: false, data: { ok: false, action, error: 'split_stems requires input_path.' } }
          }
          const rawEngine = typeof args.stem_engine === 'string' ? args.stem_engine.trim().toLowerCase() : ''
          const engine: MusicStemEngine | 'auto' =
            rawEngine === 'bsroformer'
              ? 'bsroformer'
              : rawEngine === 'htdemucs_6stems' || args.export_6stems === true
                ? 'htdemucs_6stems'
                : 'auto'
          const res = await musicMgr.separateStemsLocal(inputPath, {
            engine,
            outputDir: typeof args.out_dir === 'string' ? args.out_dir : undefined,
            autoPauseVram: typeof args.auto_pause_vram === 'boolean' ? args.auto_pause_vram : undefined
          })
          let updatedRoomJson: string | undefined
          if (res.ok && args.import_to_timeline === true && res.stems.length > 0) {
            const paths = res.stems.map((s) => s.path).filter((p) => existsSync(p))
            if (paths.length > 0) {
              const imp = await dispatchNativeTool('import_media', { paths })
              if (imp.updatedRoomJson) updatedRoomJson = imp.updatedRoomJson
              const importedList = (imp.data.imported ?? imp.data.assets ?? []) as Array<{ id?: string; asset_id?: string; path?: string }>
              const assetIds: string[] = []
              for (let i = 0; i < importedList.length; i += 1) {
                const aid = importedList[i]?.id || importedList[i]?.asset_id
                if (!aid) continue
                assetIds.push(aid)
                const addRes = await dispatchNativeTool('add_clip', {
                  asset_id: aid,
                  track: `A${Math.min(8, i + 1)}`,
                  start: 0
                })
                if (addRes.updatedRoomJson) updatedRoomJson = addRes.updatedRoomJson
              }
              res.importedAssetIds = assetIds
            }
          }
          return {
            ok: res.ok,
            data: { action, mode: 'desktop', ...res, ...(updatedRoomJson ? { updatedRoomJson } : {}) }
          }
        }
        if (action === 'slice_vocals_for_shots') {
          const vocalPath =
            (typeof args.vocal_path === 'string' && args.vocal_path.trim()) ||
            (typeof args.input_path === 'string' && args.input_path.trim()) ||
            ''
          if (!vocalPath) {
            return { ok: false, data: { ok: false, action, error: 'slice_vocals_for_shots requires vocal_path.' } }
          }
          let shotsInput: MusicShotSliceInput[] = []
          if (Array.isArray(args.shots) && args.shots.length > 0) {
            shotsInput = (args.shots as Array<Record<string, unknown>>).map((s, idx) => ({
              shotId: String(s.shotId || s.shot_id || `S${String(idx + 1).padStart(2, '0')}`),
              startSec: Number(s.startSec ?? s.start_sec ?? 0),
              endSec: Number(s.endSec ?? s.end_sec ?? 4)
            }))
          } else {
            const listed = await dispatchNativeTool('list_shots', {})
            const rawShots = (listed.data.shots ?? []) as Array<Record<string, unknown>>
            const filterIds = Array.isArray(args.shot_ids)
              ? new Set(args.shot_ids.filter((x): x is string => typeof x === 'string'))
              : null
            let cursor = 0
            for (const s of rawShots) {
              const sid = String(s.id || s.shotId || '')
              const dur = Math.max(0.5, Number(s.durationSec ?? s.duration ?? 4))
              const startSec = cursor
              const endSec = cursor + dur
              cursor = endSec
              if (filterIds && !filterIds.has(sid)) continue
              if (sid) shotsInput.push({ shotId: sid, startSec, endSec })
            }
          }
          if (shotsInput.length === 0) {
            return {
              ok: false,
              data: { ok: false, action, error: 'No shots found to slice vocals for.' }
            }
          }
          const slices = await musicMgr.sliceVocalsForShots(
            vocalPath,
            shotsInput,
            typeof args.out_dir === 'string' ? args.out_dir : undefined
          )
          let updatedRoomJson: string | undefined
          if (args.bind_to_shots !== false) {
            for (const sl of slices) {
              const upd = await dispatchNativeTool('update_shot', {
                shotId: sl.shotId,
                patch: { audioRef: sl.path, audioPath: sl.path, audio: sl.path }
              })
              sl.boundToStudioSlot = upd.ok
              if (upd.updatedRoomJson) updatedRoomJson = upd.updatedRoomJson
            }
          }
          return {
            ok: true,
            data: {
              ok: true,
              action,
              mode: 'desktop',
              count: slices.length,
              slices,
              ...(updatedRoomJson ? { updatedRoomJson } : {})
            }
          }
        }
        const applyKaraokeCuesToTimeline = async (
          cues: Array<{ start: number; end: number; text: string; taggedText?: string }>
        ): Promise<{ applied: boolean; updatedRoomJson?: string }> => {
          if (cues.length === 0) return { applied: false }
          const hasInlineTags = cues.some((c) => typeof c.taggedText === 'string' && c.taggedText.includes('<'))
          if (hasInlineTags) {
            // 直接写入保留 <mm:ss.xx> 逐字标签的 overrides，激活 C++20 karaoke_pulse 字内平滑扫光与自然间奏退场
            const overrides: Array<{ at: number; text: string }> = []
            for (let i = 0; i < cues.length; i += 1) {
              const c = cues[i]
              overrides.push({ at: c.start, text: c.taggedText || c.text })
              const nextStart = i + 1 < cues.length ? cues[i + 1].start : undefined
              if (nextStart === undefined || nextStart - c.end > 0.25) {
                overrides.push({ at: c.end, text: ' ' })
              }
            }
            const capRes = await dispatchNativeTool('set_captions', {
              overrides,
              replace: true,
              hidden: false,
              motion: 'karaoke_pulse',
              highlight: true
            })
            if (capRes.ok) {
              return { applied: true, updatedRoomJson: capRes.updatedRoomJson }
            }
          }
          // 无逐字标签时优先走 SRT 精确起止导入，失败降级 set_captions
          const srtPath = join(tmpdir(), `directcut-karaoke-${Date.now()}.srt`)
          const srtBody = cues
            .map((cue, idx) => `${idx + 1}\n${fmtSrtTime(cue.start)} --> ${fmtSrtTime(cue.end)}\n${cue.text}\n`)
            .join('\n')
          try {
            writeFileSync(srtPath, srtBody, 'utf-8')
            const impRes = await dispatchNativeTool('import_export_captions', {
              action: 'import',
              format: 'srt',
              path: srtPath,
              replace: true
            })
            if (impRes.ok) {
              return { applied: true, updatedRoomJson: impRes.updatedRoomJson }
            }
          } catch {
            // fallback below
          }
          const capRes = await dispatchNativeTool('set_captions', {
            overrides: cues.map((c) => ({ at: c.start, text: c.text }))
          })
          return { applied: capRes.ok, updatedRoomJson: capRes.updatedRoomJson }
        }

        if (action === 'align_karaoke_to_captions') {
          const target =
            (typeof args.song_id === 'string' && args.song_id.trim()) ||
            (typeof args.input_path === 'string' && args.input_path.trim()) ||
            (typeof args.vocal_path === 'string' && args.vocal_path.trim()) ||
            ''
          if (!target) {
            return { ok: false, data: { ok: false, action, error: 'align_karaoke_to_captions requires song_id, input_path, or vocal_path.' } }
          }
          const lyrics = typeof args.lyrics === 'string' ? args.lyrics : ''
          const rawEngine = typeof args.align_engine === 'string' ? args.align_engine.trim().toLowerCase() : 'auto'
          const alignEngine =
            rawEngine === 'qwen3_forced_aligner' || rawEngine === 'crisperwhisper' ? rawEngine : 'auto'
          const res = await musicMgr.alignKaraoke(target, lyrics, {
            alignEngine,
            language: typeof args.language === 'string' ? args.language : undefined,
            vocalPath: typeof args.vocal_path === 'string' ? args.vocal_path.trim() : undefined,
            vadSnap: typeof args.vad_snap === 'boolean' ? args.vad_snap : true,
            vadThresholdDb: typeof args.vad_threshold_db === 'number' ? args.vad_threshold_db : undefined
          })
          let updatedRoomJson: string | undefined
          if (res.ok && args.apply_captions !== false && res.cues.length > 0) {
            const applied = await applyKaraokeCuesToTimeline(res.cues)
            res.appliedToCaptions = applied.applied
            updatedRoomJson = applied.updatedRoomJson
          }
          return {
            ok: res.ok,
            data: { action, mode: 'desktop', ...res, ...(updatedRoomJson ? { updatedRoomJson } : {}) }
          }
        }
        if (action === 'refine_lrc_vad') {
          const audioTarget =
            (typeof args.vocal_path === 'string' && args.vocal_path.trim()) ||
            (typeof args.input_path === 'string' && args.input_path.trim()) ||
            ''
          let lrcText = typeof args.lrc_text === 'string' ? args.lrc_text : ''
          if (!lrcText.trim() && typeof args.lrc_path === 'string' && args.lrc_path.trim() && existsSync(args.lrc_path.trim())) {
            lrcText = readFileSync(args.lrc_path.trim(), 'utf-8')
          }
          if (!audioTarget || !lrcText.trim()) {
            return {
              ok: false,
              data: { ok: false, action, error: 'refine_lrc_vad requires vocal_path/input_path and lrc_text.' }
            }
          }
          const res = await musicMgr.refineLrcWithVocalVad(lrcText, audioTarget, {
            vadThresholdDb: typeof args.vad_threshold_db === 'number' ? args.vad_threshold_db : undefined
          })
          let updatedRoomJson: string | undefined
          if (res.ok && args.apply_captions === true && res.cues.length > 0) {
            const applied = await applyKaraokeCuesToTimeline(res.cues)
            res.appliedToCaptions = applied.applied
            updatedRoomJson = applied.updatedRoomJson
          }
          return {
            ok: res.ok,
            data: { action, mode: 'desktop', ...res, ...(updatedRoomJson ? { updatedRoomJson } : {}) }
          }
        }
        if (action === 'write_song') {
          const rawMode = typeof args.write_mode === 'string' ? args.write_mode.trim().toLowerCase() : 'draft_song'
          const writeMode: SongWriteMode =
            rawMode === 'rewrite_section' ||
            rawMode === 'continue_section' ||
            rawMode === 'polish_rhyme' ||
            rawMode === 'analyze_lyrics'
              ? rawMode
              : rawMode === 'expand_chorus'
                ? 'continue_section'
                : 'draft_song'
          const res = await writeSongWithAiOrOffline(
            {
              mode: writeMode,
              inspiration:
                typeof args.inspiration === 'string'
                  ? args.inspiration
                  : typeof args.prompt === 'string'
                    ? args.prompt
                    : undefined,
              title: typeof args.title === 'string' ? args.title : undefined,
              stylePrompt:
                typeof args.style === 'string'
                  ? args.style
                  : typeof args.style_hint === 'string'
                    ? args.style_hint
                    : undefined,
              language: typeof args.language === 'string' ? args.language : 'zh-CN',
              bpm:
                typeof args.bpm === 'number'
                  ? args.bpm
                  : typeof (args.style_spec as Record<string, unknown> | undefined)?.bpm === 'number'
                    ? Number((args.style_spec as Record<string, unknown>).bpm)
                    : undefined,
              keySignature:
                typeof args.keyscale === 'string'
                  ? args.keyscale
                  : typeof args.key_signature === 'string'
                    ? args.key_signature
                    : undefined,
              chordPresetId: typeof args.chord_preset_id === 'string' ? args.chord_preset_id : undefined,
              lyrics:
                typeof args.lyrics === 'string'
                  ? args.lyrics
                  : typeof args.existing_lyrics === 'string'
                    ? args.existing_lyrics
                    : undefined,
              targetLine: typeof args.target_line === 'string' ? args.target_line : undefined,
              instrumental: args.instrumental === true
            },
            { loadConfig: loadMagicConfig }
          )
          return { ok: res.ok, data: { ...res, action, bridgeMode: 'desktop' } }
        }
        if (action === 'list_library') {
          const store = getMusicLibraryStore()
          const snapshot = store.load()
          return {
            ok: true,
            data: {
              ok: true,
              action,
              mode: 'desktop',
              libraryPath: store.getPath(),
              drafts: snapshot.drafts,
              tracks: snapshot.tracks
            }
          }
        }
        if (action === 'save_library_item') {
          const store = getMusicLibraryStore()
          const rawKind =
            typeof args.item_kind === 'string'
              ? args.item_kind
              : typeof args.kind === 'string'
                ? args.kind
                : 'draft'
          const itemKind = rawKind.trim().toLowerCase()
          const rawPayload = args.item_payload ?? args.item
          const payload =
            rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
              ? (rawPayload as Record<string, unknown>)
              : {}
          const itemId =
            (typeof args.item_id === 'string' && args.item_id.trim()) ||
            (typeof payload.id === 'string' && payload.id.trim()) ||
            undefined
          if (itemKind === 'track') {
            const saved = store.upsertTrack({ ...payload, ...(itemId ? { id: itemId } : {}) })
            return { ok: true, data: { ok: true, action, mode: 'desktop', itemKind: 'track', item: saved } }
          }
          const saved = store.upsertDraft({ ...payload, ...(itemId ? { id: itemId } : {}) })
          return { ok: true, data: { ok: true, action, mode: 'desktop', itemKind: 'draft', item: saved } }
        }
        if (action === 'delete_library_item') {
          const store = getMusicLibraryStore()
          const rawKind =
            typeof args.item_kind === 'string'
              ? args.item_kind
              : typeof args.kind === 'string'
                ? args.kind
                : 'draft'
          const itemKind = rawKind.trim().toLowerCase()
          const itemId = typeof args.item_id === 'string' ? args.item_id.trim() : ''
          if (!itemId) {
            return { ok: false, data: { ok: false, action, error: 'delete_library_item requires item_id.' } }
          }
          const deleted =
            itemKind === 'track'
              ? store.deleteTrack(itemId, args.delete_file === true)
              : store.deleteDraft(itemId)
          return { ok: true, data: { ok: true, action, mode: 'desktop', itemKind, itemId, deleted } }
        }
        return { ok: false, data: { ok: false, action, error: `Unsupported manage_music_studio action: ${action}` } }
      }

      // #143 manage_voice_studio -> Zero-bundle VoxCPM2 48kHz + IndexTTS 2.5 persistent worker bridge (10 actions)
      if (toolName === 'manage_voice_studio') {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'status'
        const voiceMgr = deps.getVoiceStudioManager?.() ?? null
        if (!voiceMgr) {
          return {
            ok: false,
            data: {
              ok: false,
              action,
              error: 'Voice Studio is disabled in edit-only mode (DIRECTCUT_EDIT_ONLY=1).'
            }
          }
        }
        const pickStr = (k1: string, k2?: string): string => {
          const v1 = args[k1]
          if (typeof v1 === 'string' && v1.trim()) return v1.trim()
          if (k2) {
            const v2 = args[k2]
            if (typeof v2 === 'string' && v2.trim()) return v2.trim()
          }
          return ''
        }

        if (action === 'status') {
          return { ok: true, data: { action, mode: 'desktop', ...voiceMgr.getStatus() } }
        }
        if (action === 'configure') {
          const snap = voiceMgr.configure({
            indexttsDir: args.indextts_dir !== undefined ? String(args.indextts_dir || '') : (args.indexttsDir !== undefined ? String(args.indexttsDir || '') : undefined),
            voxcpm2Dir: args.voxcpm2_dir !== undefined ? String(args.voxcpm2_dir || '') : (args.voxcpm2Dir !== undefined ? String(args.voxcpm2Dir || '') : undefined),
            autoUnloadVram: typeof args.auto_unload_vram === 'boolean' ? args.auto_unload_vram : (typeof args.autoUnloadVram === 'boolean' ? args.autoUnloadVram : undefined),
            workerIdleTimeoutSec: typeof args.worker_idle_timeout_sec === 'number' ? args.worker_idle_timeout_sec : (typeof args.workerIdleTimeoutSec === 'number' ? args.workerIdleTimeoutSec : undefined),
            defaultEngine: (pickStr('default_engine', 'defaultEngine') || undefined) as VoiceEngineMode | undefined
          })
          return { ok: true, data: { action, mode: 'desktop', ...snap } }
        }
        if (action === 'unload') {
          const rawTarget = pickStr('engine')
          const target: 'all' | 'voxcpm2' | 'indextts' =
            rawTarget === 'voxcpm2' || rawTarget === 'indextts' ? rawTarget : 'all'
          const res = await voiceMgr.unload(target)
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
        if (action === 'analyze_voice_qc') {
          const audioPath = pickStr('audio_path', 'audioPath') || pickStr('speaker_audio_path', 'speakerAudioPath')
          const text = pickStr('text')
          const lang = pickStr('language') || 'zh'
          const targetGender = (pickStr('target_gender', 'targetGender') || 'female_adult') as VoiceTargetGender
          const durOverride = typeof args.duration_sec === 'number' ? args.duration_sec : (typeof args.durationSec === 'number' ? args.durationSec : undefined)
          const qc = voiceMgr.analyzeVoiceQc({ audioPath: audioPath || undefined, text, language: lang, targetGender, durationSecOverride: durOverride })
          return { ok: qc.ok, data: { action, mode: 'desktop', ...qc } }
        }
        if (action === 'apply_scene_reverb') {
          const audioPath = pickStr('audio_path', 'audioPath')
          const preset = (pickStr('reverb_preset', 'reverbPreset') || 'room_045s') as VoiceReverbPreset
          const outPath = pickStr('out_wav_path', 'outWavPath') || undefined
          const res = await voiceMgr.applySceneReverb(audioPath, preset, outPath)
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
        if (action === 'design_voice') {
          const voiceDescription = pickStr('voice_description', 'voiceDescription')
          const sampleText = pickStr('tts_text', 'text') || '你好，今天阳光很温和，我们一起准备出发吧。'
          if (!voiceDescription) {
            return { ok: false, data: { ok: false, action, error: 'voice_description is required for design_voice.' } }
          }
          const res = await voiceMgr.designVoice({
            speaker: pickStr('speaker') || 'character',
            voiceDescription,
            sampleText,
            language: pickStr('language') || 'zh',
            targetGender: (pickStr('target_gender', 'targetGender') || 'female_adult') as VoiceTargetGender,
            cfgValue: typeof args.cfg_value === 'number' ? args.cfg_value : undefined,
            inferenceTimesteps: typeof args.inference_timesteps === 'number' ? args.inference_timesteps : undefined,
            masterPostprocess: args.master_postprocess !== false,
            outWavPath: pickStr('out_wav_path', 'outWavPath') || undefined,
            outputDir: pickStr('output_dir', 'outputDir') || undefined
          })
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
        if (action === 'clone_voice') {
          const promptWavPath = pickStr('prompt_wav_path', 'promptWavPath') || pickStr('speaker_audio_path', 'speakerAudioPath')
          const text = pickStr('text')
          if (!promptWavPath || !text) {
            return { ok: false, data: { ok: false, action, error: 'prompt_wav_path and text are required for clone_voice.' } }
          }
          const res = await voiceMgr.cloneVoice({
            speaker: pickStr('speaker') || undefined,
            text,
            ttsText: pickStr('tts_text', 'ttsText') || undefined,
            promptWavPath,
            promptText: pickStr('prompt_text', 'promptText') || undefined,
            voiceDescription: pickStr('voice_description', 'voiceDescription') || undefined,
            language: pickStr('language') || 'zh',
            targetGender: (pickStr('target_gender', 'targetGender') || 'female_adult') as VoiceTargetGender,
            cfgValue: typeof args.cfg_value === 'number' ? args.cfg_value : undefined,
            inferenceTimesteps: typeof args.inference_timesteps === 'number' ? args.inference_timesteps : undefined,
            reverbPreset: (pickStr('reverb_preset', 'reverbPreset') || 'none') as VoiceReverbPreset,
            outWavPath: pickStr('out_wav_path', 'outWavPath') || undefined,
            outputDir: pickStr('output_dir', 'outputDir') || undefined
          })
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
        if (action === 'synthesize_line') {
          const text = pickStr('text')
          if (!text) {
            return { ok: false, data: { ok: false, action, error: 'text is required for synthesize_line.' } }
          }
          const res = await voiceMgr.synthesizeLine({
            engine: (pickStr('engine') || undefined) as VoiceEngineMode | undefined,
            speaker: pickStr('speaker') || undefined,
            text,
            ttsText: pickStr('tts_text', 'ttsText') || undefined,
            language: pickStr('language') || 'zh',
            voiceDescription: pickStr('voice_description', 'voiceDescription') || undefined,
            speakerAudioPath: pickStr('speaker_audio_path', 'speakerAudioPath') || undefined,
            promptWavPath: pickStr('prompt_wav_path', 'promptWavPath') || undefined,
            promptText: pickStr('prompt_text', 'promptText') || undefined,
            emoMode: (pickStr('emo_mode', 'emoMode') || 'inherit') as VoiceEmotionMode,
            emoAudioPrompt: pickStr('emo_audio_prompt', 'emoAudioPrompt') || undefined,
            emoAlpha: typeof args.emo_alpha === 'number' ? args.emo_alpha : undefined,
            emoVector: Array.isArray(args.emo_vector) ? (args.emo_vector as number[]) : undefined,
            emoText: pickStr('emo_text', 'emoText') || undefined,
            durationFactor: typeof args.duration_factor === 'number' ? args.duration_factor : undefined,
            cfgValue: typeof args.cfg_value === 'number' ? args.cfg_value : undefined,
            inferenceTimesteps: typeof args.inference_timesteps === 'number' ? args.inference_timesteps : undefined,
            targetGender: (pickStr('target_gender', 'targetGender') || 'female_adult') as VoiceTargetGender,
            masterPostprocess: args.master_postprocess !== false,
            reverbPreset: (pickStr('reverb_preset', 'reverbPreset') || 'none') as VoiceReverbPreset,
            outWavPath: pickStr('out_wav_path', 'outWavPath') || undefined,
            outputDir: pickStr('output_dir', 'outputDir') || undefined
          })
          let lipSyncTriggered = false
          let boundToStudioSlot = false
          let audioAssetId = ''
          let updatedRoomJson: string | undefined
          const shotId = pickStr('shot_id', 'shotId')
          if (res.ok && res.wavPath && shotId && args.bind_to_shot !== false) {
            await dispatchNativeTool('update_shot', {
              shotId,
              patch: {
                dialogue: text,
                ...((res.speaker || args.speaker) ? { speaker: String(res.speaker || args.speaker) } : {})
              }
            }).catch(() => null)
            const assetImp = await dispatchNativeTool('import_asset', {
              path: res.wavPath,
              kind: 'audio',
              name: `${String(res.speaker || pickStr('speaker') || 'voice')}_voice.wav`,
              prompt: text,
              tags: ['voiceover']
            }).catch(() => null)
            audioAssetId = typeof assetImp?.data?.assetId === 'string' ? assetImp.data.assetId : ''
            if (audioAssetId) {
              const stRes = await dispatchNativeTool('get_studio_state', {}).catch(() => null)
              const projectData = (stRes?.data?.project || {}) as Record<string, unknown>
              const shotsList = Array.isArray(projectData.shots) ? (projectData.shots as Array<Record<string, unknown>>) : []
              const targetShot = shotsList.find((item) => String(item.id || '') === shotId)
              const prevRefs = Array.isArray(targetShot?.refs) ? (targetShot.refs as Array<Record<string, unknown>>) : []
              const refs = prevRefs
                .filter((ref) => String(ref.role || '') !== 'audio')
                .map((ref) => ({
                  assetId: String(ref.assetId || ''),
                  role: String(ref.role || 'ref'),
                  sizeMode: String(ref.sizeMode || 'match'),
                  strength: typeof ref.strength === 'number' ? ref.strength : 1
                }))
              refs.push({ assetId: audioAssetId, role: 'audio', sizeMode: 'match', strength: 1 })
              const bindRes = await dispatchNativeTool('bind_shot_refs', { shotId, refs }).catch(() => null)
              boundToStudioSlot = Boolean(bindRes?.ok)
            }
            if (args.trigger_lip_sync === true) {
              await dispatchNativeTool('apply_lip_sync', { shotId, audioPath: res.wavPath }).catch(() => null)
              lipSyncTriggered = true
            }
          }
          if (res.ok && res.wavPath && args.add_to_timeline === true) {
            const imp = await dispatchNativeTool('import_media', { paths: [res.wavPath] }).catch(() => null)
            if (imp?.updatedRoomJson) updatedRoomJson = imp.updatedRoomJson
            const imported = Array.isArray(imp?.data?.imported)
              ? (imp.data.imported as Array<{ id?: string; asset_id?: string }>)
              : Array.isArray(imp?.data?.assets)
                ? (imp.data.assets as Array<{ id?: string; asset_id?: string }>)
                : []
            const importedAssetId = imported[0]?.id || imported[0]?.asset_id
            if (importedAssetId) {
              const addRes = await dispatchNativeTool('add_clip', { asset_id: importedAssetId, track: 'A1' }).catch(() => null)
              if (addRes?.updatedRoomJson) updatedRoomJson = addRes.updatedRoomJson
            }
          }
          return {
            ok: res.ok,
            data: {
              action,
              mode: 'desktop',
              ...res,
              ...(shotId ? { shotId, lipSyncTriggered, boundToStudioSlot, audioAssetId } : {}),
              ...(updatedRoomJson ? { updatedRoomJson } : {})
            }
          }
        }
        if (action === 'batch_synthesize_shots') {
          const stRes = await dispatchNativeTool('get_studio_state', {}).catch(() => null)
          const stProject = (stRes?.data?.project || {}) as Record<string, unknown>
          const rawShots = Array.isArray(stProject.shots)
            ? (stProject.shots as Array<Record<string, unknown>>)
            : Array.isArray(stRes?.data?.shots)
              ? (stRes.data.shots as Array<Record<string, unknown>>)
              : []
          const filterIds = Array.isArray(args.shot_ids) ? new Set(args.shot_ids.map(String)) : null
          const batchInputs: VoiceBatchShotInput[] = []
          for (const sh of rawShots) {
            const sid = String(sh.id || sh.shotId || '')
            if (!sid) continue
            if (filterIds && !filterIds.has(sid)) continue
            const txt = String(sh.dialogue || sh.subtitle || '').trim()
            if (!txt) continue
            batchInputs.push({
              shotId: sid,
              speaker: typeof sh.speaker === 'string' ? sh.speaker : pickStr('speaker') || undefined,
              text: txt,
              speakerAudioPath: pickStr('speaker_audio_path', 'speakerAudioPath') || undefined,
              voiceDescription: pickStr('voice_description', 'voiceDescription') || undefined,
              reverbPreset: (pickStr('reverb_preset', 'reverbPreset') || 'none') as VoiceReverbPreset
            })
          }
          const res = await voiceMgr.batchSynthesizeShots(batchInputs, {
            engine: (pickStr('engine') || 'indextts') as VoiceEngineMode,
            language: pickStr('language') || 'zh',
            outputDir: pickStr('output_dir', 'outputDir') || undefined,
            reverbPreset: (pickStr('reverb_preset', 'reverbPreset') || 'none') as VoiceReverbPreset
          })
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
        if (action === 'bind_bible_voice') {
          const bibleId = pickStr('bible_id', 'bibleId')
          const charId = pickStr('character_id', 'characterId')
          const charName = pickStr('character_name', 'characterName') || pickStr('speaker')
          const refAudio = pickStr('speaker_audio_path', 'speakerAudioPath') || pickStr('audio_path', 'audioPath')
          if (!bibleId || (!charId && !charName)) {
            return { ok: false, data: { ok: false, action, error: 'bible_id and character_id (or character_name) are required.' } }
          }
          const curBible = await dispatchNativeTool('manage_series_bible', { action: 'get', bibleId })
          if (!curBible.ok) {
            return { ok: false, data: { ok: false, action, error: 'Failed to load Series Bible.' } }
          }
          const bibleObj = (curBible.data.bible ?? curBible.data) as Record<string, unknown>
          const chars = Array.isArray(bibleObj.characters) ? [...(bibleObj.characters as Array<Record<string, unknown>>)] : []
          let matched = false
          const nextChars = chars.map((ch) => {
            const idMatch = charId && String(ch.id || '') === charId
            const nameMatch = !charId && charName && String(ch.name || '') === charName
            if (!idMatch && !nameMatch) return ch
            matched = true
            const prevVp = (ch.voiceProfile && typeof ch.voiceProfile === 'object' ? ch.voiceProfile : {}) as Record<string, unknown>
            return {
              ...ch,
              voiceProfile: {
                ...prevVp,
                engine: pickStr('engine') || String(prevVp.engine || 'indextts'),
                speakerRefAudio: refAudio || String(prevVp.speakerRefAudio || ''),
                voiceDescription: pickStr('voice_description', 'voiceDescription') || String(prevVp.voiceDescription || ''),
                toneNotes: pickStr('tone_notes', 'toneNotes') || String(prevVp.toneNotes || ''),
                medianF0Hz: typeof args.median_f0_hz === 'number' ? args.median_f0_hz : Number(prevVp.medianF0Hz || 0),
                sampleRate: 48000
              }
            }
          })
          if (!matched) {
            nextChars.push({
              id: charId || `chr-${charName.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'voice'}`,
              name: charName || charId,
              voiceProfile: {
                engine: pickStr('engine') || 'indextts',
                speakerRefAudio: refAudio,
                voiceDescription: pickStr('voice_description', 'voiceDescription'),
                toneNotes: pickStr('tone_notes', 'toneNotes'),
                medianF0Hz: typeof args.median_f0_hz === 'number' ? args.median_f0_hz : 0,
                sampleRate: 48000
              }
            })
          }
          const updated = await dispatchNativeTool('manage_series_bible', {
            action: 'update',
            bibleId,
            characters: nextChars
          })
          return { ok: updated.ok, data: { action, mode: 'desktop', bibleId, matched, ...updated.data } }
        }
        return { ok: false, data: { ok: false, action, error: `Unsupported manage_voice_studio action: ${action}` } }
      }

      // #144 build_mv_pipeline -> Automated MV beat-sync storyboard, BS-RoFormer vocal slicing & timeline assembly
      if (toolName === 'build_mv_pipeline') {
        const mvMgr = deps.getMvPipelineManager?.() ?? null
        if (!mvMgr) {
          return {
            ok: false,
            data: {
              ok: false,
              code: 'EDIT_ONLY_MODE',
              error: 'MV Pipeline is unavailable in Edit-Only mode.'
            }
          }
        }
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'status'
        try {
          if (action === 'status') {
            return { ok: true, data: mvMgr.getStatus() as unknown as Record<string, unknown> }
          }
          if (action === 'list_skills') {
            const out = mvMgr.listSkills()
            return { ok: true, data: out }
          }
          if (action === 'compile_prompts') {
            const out = mvMgr.compilePrompts(args)
            return { ok: out.ok !== false, data: out }
          }
          if (action === 'check_storyboard') {
            const out = mvMgr.checkStoryboard(args)
            return { ok: out.ok !== false, data: out }
          }
          if (action === 'render_mv_shots') {
            const out = await mvMgr.renderMvShots(args)
            return { ok: out.ok !== false, data: out }
          }
          if (action === 'plan_storyboard') {
            const out = await mvMgr.planStoryboard(args)
            return { ok: out.ok !== false, data: out }
          }
          if (action === 'slice_vocals') {
            const out = await mvMgr.sliceVocals(args)
            return { ok: out.ok !== false, data: out }
          }
          if (action === 'assemble_beat_cut') {
            const out = await mvMgr.assembleBeatCut(args)
            return { ok: out.ok !== false, data: out }
          }
          if (action === 'run_full_mv') {
            const out = await mvMgr.runFullMv(args)
            return { ok: out.ok !== false, data: out }
          }
          return { ok: false, data: { ok: false, action, error: `Unsupported build_mv_pipeline action: ${action}` } }
        } catch (err) {
          return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
        }
      }

      // #146 manage_fonts -> SIL OFL 1.1 open-source commercial CJK font download manager (available in all modes incl. Edit-Only)
      if (toolName === 'manage_fonts') {
        const fm = deps.getFontManager?.() ?? null
        if (!fm) {
          return { ok: false, data: { ok: false, error: 'FontManager is not initialized.' } }
        }
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list'
        try {
          if (action === 'list' || action === 'scan_system') {
            const snap = fm.getSnapshot()
            return { ok: true, data: { ok: true, action, ...snap } }
          }
          if (action === 'status') {
            const snap = fm.getSnapshot()
            return {
              ok: true,
              data: {
                ok: true,
                action,
                fontsDir: snap.fontsDir,
                mirror: snap.mirror,
                customBaseUrl: snap.customBaseUrl,
                systemOflCount: snap.systemOflCount,
                managedInstalledCount: snap.managedInstalledCount,
                catalogCount: snap.items.length,
                jpConflictCount: snap.jpConflictWarnings.length,
                jpConflictWarnings: snap.jpConflictWarnings,
                queue: snap.queue
              }
            }
          }
          if (action === 'download') {
            const fontId = typeof args.font_id === 'string' ? args.font_id.trim() : ''
            if (!fontId) return { ok: false, data: { ok: false, error: 'font_id is required for action=download' } }
            const r = await fm.downloadFont(fontId)
            return { ok: r.ok, data: { ...r, action, fontId, queue: fm.getDownloadQueue() } }
          }
          if (action === 'download_pack') {
            const packId = (typeof args.pack_id === 'string' ? args.pack_id.trim() : 'core_vf') as FontPackId
            const r = await fm.downloadPack(packId)
            return { ok: r.ok, data: { ...r, action, packId, queue: fm.getDownloadQueue() } }
          }
          if (action === 'pause') {
            const targetId = typeof args.font_id === 'string' && args.font_id.trim()
              ? args.font_id.trim()
              : typeof args.task_id === 'string' && args.task_id.trim()
                ? args.task_id.trim()
                : undefined
            const r = fm.pauseDownload(targetId)
            return { ok: r.ok, data: { ...r, action, queue: fm.getDownloadQueue() } }
          }
          if (action === 'resume') {
            const targetId = typeof args.font_id === 'string' && args.font_id.trim()
              ? args.font_id.trim()
              : typeof args.task_id === 'string' && args.task_id.trim()
                ? args.task_id.trim()
                : undefined
            const r = fm.resumeDownload(targetId)
            return { ok: r.ok, data: { ...r, action, queue: fm.getDownloadQueue() } }
          }
          if (action === 'cancel') {
            const targetId = typeof args.font_id === 'string' && args.font_id.trim()
              ? args.font_id.trim()
              : typeof args.task_id === 'string' && args.task_id.trim()
                ? args.task_id.trim()
                : ''
            if (!targetId) return { ok: false, data: { ok: false, error: 'font_id or task_id is required for action=cancel' } }
            const r = fm.cancelDownload(targetId)
            return { ok: r.ok, data: { ...r, action, queue: fm.getDownloadQueue() } }
          }
          if (action === 'clear_finished') {
            const r = fm.clearFinishedDownloads()
            return { ok: r.ok, data: { ...r, action, queue: fm.getDownloadQueue() } }
          }
          if (action === 'remove') {
            const fontId = typeof args.font_id === 'string' ? args.font_id.trim() : ''
            if (!fontId) return { ok: false, data: { ok: false, error: 'font_id is required for action=remove' } }
            const r = fm.removeFont(fontId)
            return { ok: r.ok, data: { ...r, action, fontId } }
          }
          if (action === 'import_local') {
            const fontId = typeof args.font_id === 'string' ? args.font_id.trim() : ''
            const filePath = typeof args.path === 'string' ? args.path.trim() : ''
            if (!fontId || !filePath) {
              return { ok: false, data: { ok: false, error: 'font_id and path are required for action=import_local' } }
            }
            const r = await fm.importLocalFont(fontId, filePath)
            return { ok: r.ok, data: { ...r, action, fontId, path: filePath } }
          }
          if (action === 'set_mirror') {
            const rawMirror = typeof args.mirror === 'string' ? args.mirror.trim().toLowerCase() : 'official'
            const mirror: FontMirrorMode = rawMirror === 'gh-proxy' || rawMirror === 'custom' ? rawMirror : 'official'
            const customBaseUrl = typeof args.custom_base_url === 'string' ? args.custom_base_url : undefined
            const r = fm.setMirror(mirror, customBaseUrl)
            return { ok: r.ok, data: { ...r, action } }
          }
          if (action === 'open_folder') {
            const r = await fm.openFontsFolder()
            return { ok: r.ok, data: { ...r, action } }
          }
          return { ok: false, data: { ok: false, action, error: `Unsupported manage_fonts action: ${action}` } }
        } catch (err) {
          return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
        }
      }

      // #147 manage_extras_studio -> 28 presets, 16MP 2x6 sheet, lossless crop & bit-exact feathered cell patch
      if (toolName === 'manage_extras_studio') {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'status'
        const pickStr = (k1: string, k2?: string): string => {
          const v1 = args[k1]
          if (typeof v1 === 'string' && v1.trim()) return v1.trim()
          if (k2) {
            const v2 = args[k2]
            if (typeof v2 === 'string' && v2.trim()) return v2.trim()
          }
          return ''
        }
        const decodeFallbackToPng = (absPath: string): Buffer | null => {
          try {
            const img = nativeImage.createFromPath(absPath)
            if (img.isEmpty()) return null
            return img.toPNG()
          } catch {
            return null
          }
        }
        const resolveStudioAssetPath = async (assetId: string): Promise<string> => {
          if (!assetId) return ''
          const st = await dispatchNativeTool('get_studio_state', {})
          if (!st.ok) return ''
          const proj = (st.data.project ?? {}) as Record<string, unknown>
          const list = Array.isArray(proj.assets) ? (proj.assets as Array<Record<string, unknown>>) : []
          const hit = list.find((a) => String(a.id || '') === assetId)
          return hit && typeof hit.filePath === 'string' ? hit.filePath : ''
        }
        const resolveExtrasOutputDir = async (): Promise<string> => {
          const st = await dispatchNativeTool('get_studio_state', {})
          const ws =
            st.ok && typeof st.data.workspaceDir === 'string' && st.data.workspaceDir.trim()
              ? st.data.workspaceDir.trim()
              : join(app.getPath('userData'), 'extras_studio')
          const dir = join(ws, 'extras_studio')
          mkdirSync(dir, { recursive: true })
          return dir
        }

        try {
          if (action === 'status') {
            const builtInSamples: ExtrasBuiltInSample[] = []
            try {
              const casesDir = locateCasesDir()
              if (casesDir) {
                const extrasCatPath = join(casesDir, 'extras', 'catalog.json')
                if (existsSync(extrasCatPath)) {
                  const parsed = JSON.parse(readFileSync(extrasCatPath, 'utf-8')) as {
                    samples?: Array<Record<string, unknown>>
                  }
                  for (const s of Array.isArray(parsed.samples) ? parsed.samples : []) {
                    const relFile = typeof s.file === 'string' ? s.file.trim() : ''
                    if (!relFile) continue
                    const absFile = join(casesDir, 'extras', relFile)
                    if (!existsSync(absFile)) continue
                    const relPatch = typeof s.patchCandidateFile === 'string' ? s.patchCandidateFile.trim() : ''
                    const absPatch = relPatch ? join(casesDir, 'extras', relPatch) : ''
                    builtInSamples.push({
                      id: String(s.id || relFile),
                      presetId: String(s.presetId || 'urban_family_drama'),
                      layoutMode: s.layoutMode === 'acting_1x6_1x6' ? 'acting_1x6_1x6' : 'grid_2x6',
                      nameZh: String(s.nameZh || s.nameEn || s.id || ''),
                      nameEn: String(s.nameEn || s.nameZh || s.id || ''),
                      descZh: String(s.descZh || ''),
                      descEn: String(s.descEn || ''),
                      width: Number(s.width || 2688),
                      height: Number(s.height || 1536),
                      filePath: absFile,
                      ...(absPatch && existsSync(absPatch) ? { patchCandidatePath: absPatch } : {})
                    })
                  }
                }
              }
            } catch {
              // ignore malformed optional sample catalog
            }
            return {
              ok: true,
              data: {
                ok: true,
                action,
                mode: 'desktop',
                presetCount: EXTRAS_GENRE_PRESETS.length,
                categories: ['drama', 'commercial', 'lifelike'],
                layouts: ['grid_2x6', 'acting_1x6_1x6', 'single_replace'],
                supports16mpSupersampling: true,
                supportsLosslessCellPatch: true,
                m4ActingGuardEnabled: true,
                builtInSamples
              }
            }
          }

          if (action === 'list_presets') {
            const category = pickStr('category') || 'all'
            const query = pickStr('query')
            const presets = listExtrasPresetsSummary({ category, query })
            return {
              ok: true,
              data: {
                ok: true,
                action,
                mode: 'desktop',
                total: presets.length,
                presets
              }
            }
          }

          if (action === 'compile_prompt') {
            const presetId = pickStr('preset_id', 'presetId') || 'urban_family_drama'
            const rawLayout = pickStr('layout_mode', 'layoutMode')
            const layoutMode: ExtrasLayoutMode =
              rawLayout === 'acting_1x6_1x6' || rawLayout === 'single_replace' ? rawLayout : 'grid_2x6'
            const rawModel = pickStr('model')
            const model: ExtrasImageModel = rawModel === 'ideogram_4_6' ? 'ideogram_4_6' : 'h3_image'
            const rawRes = pickStr('resolution')
            const resolution: ExtrasResolutionPreset =
              rawRes === '2k' || rawRes === '4k' || rawRes === '16mp'
                ? rawRes
                : model === 'h3_image'
                  ? '16mp'
                  : '2k'
            const parsedCell = parseCellId(pickStr('cell_id', 'cellId'))
            const compiled = compileExtrasPrompt({
              presetId,
              layoutMode,
              model,
              resolution,
              lifelikeSkin: args.lifelike_skin !== false && args.lifelikeSkin !== false,
              hasStyleReference: Boolean(pickStr('style_ref_asset_id', 'styleRefAssetId')),
              sunlitDefault: Boolean(args.sunlit_default ?? args.sunlitDefault),
              targetCellId: parsedCell?.cellId,
              replaceDescription: pickStr('replace_description', 'replaceDescription'),
              targetCellFraming: (pickStr('target_cell_framing', 'targetCellFraming') || undefined) as
                | 'full_body'
                | 'upper_body'
                | 'closeup'
                | undefined,
              extraNotes: pickStr('extra_notes', 'extraNotes')
            })
            return {
              ok: true,
              data: {
                ok: true,
                action,
                mode: 'desktop',
                ...compiled
              }
            }
          }

          if (action === 'generate_sheet') {
            const presetId = pickStr('preset_id', 'presetId') || 'urban_family_drama'
            const preset = getExtrasPresetById(presetId)
            const rawLayout = pickStr('layout_mode', 'layoutMode')
            const layoutMode: ExtrasLayoutMode =
              rawLayout === 'acting_1x6_1x6' || rawLayout === 'single_replace' ? rawLayout : preset.recommendedLayout
            const rawModel = pickStr('model')
            const model: ExtrasImageModel = rawModel === 'ideogram_4_6' ? 'ideogram_4_6' : 'h3_image'
            const rawRes = pickStr('resolution')
            const resolution: ExtrasResolutionPreset =
              rawRes === '2k' || rawRes === '4k' || rawRes === '16mp'
                ? rawRes
                : model === 'h3_image'
                  ? '16mp'
                  : '2k'
            const styleRefId = pickStr('style_ref_asset_id', 'styleRefAssetId')
            const parsedCell = parseCellId(pickStr('cell_id', 'cellId'))
            const compiled = compileExtrasPrompt({
              presetId,
              layoutMode,
              model,
              resolution,
              lifelikeSkin: args.lifelike_skin !== false && args.lifelikeSkin !== false,
              hasStyleReference: Boolean(styleRefId),
              sunlitDefault: Boolean(args.sunlit_default ?? args.sunlitDefault),
              targetCellId: parsedCell?.cellId,
              replaceDescription: pickStr('replace_description', 'replaceDescription'),
              targetCellFraming: (pickStr('target_cell_framing', 'targetCellFraming') || undefined) as
                | 'full_body'
                | 'upper_body'
                | 'closeup'
                | undefined,
              extraNotes: pickStr('extra_notes', 'extraNotes')
            })

            const rawPromptOverride = pickStr('prompt')
            const finalPrompt = rawPromptOverride
              ? sanitizeLifelikeText(rawPromptOverride).text
              : compiled.prompt
            const assetName =
              pickStr('name') ||
              (layoutMode === 'single_replace'
                ? `Extras_${presetId}_${parsedCell?.cellId || 'R1C1'}_cand`
                : `Extras_${presetId}_${layoutMode === 'acting_1x6_1x6' ? '1x6x2' : '2x6'}_${compiled.resolution}`)

            const genArgs: Record<string, unknown> = {
              kind: 'character',
              name: assetName,
              prompt: finalPrompt,
              model: compiled.model,
              resolution: compiled.resolution,
              aspectRatio: layoutMode === 'single_replace' ? '2:3' : '16:9',
              width: layoutMode === 'single_replace' ? 928 : compiled.width,
              height: layoutMode === 'single_replace' ? 1536 : compiled.height,
              task: styleRefId ? 'edit' : 't2i',
              ...(styleRefId ? { sourceAssetId: styleRefId, refAssetIds: [styleRefId] } : {}),
              ...(typeof args.steps === 'number' ? { steps: args.steps } : {}),
              ...(typeof args.seed === 'number' ? { seed: args.seed } : {}),
              ...(pickStr('upscaler') && pickStr('upscaler') !== 'none' ? { upscaler: pickStr('upscaler') } : {})
            }
            const genRes = await dispatchNativeTool('generate_asset_image', genArgs)
            return {
              ok: genRes.ok,
              data: {
                ok: genRes.ok,
                action,
                mode: 'desktop',
                compiled,
                ...genRes.data
              }
            }
          }

          if (action === 'crop_cells') {
            const rawLayout = pickStr('layout_mode', 'layoutMode')
            const layoutMode: ExtrasLayoutMode =
              rawLayout === 'acting_1x6_1x6' || rawLayout === 'single_replace' ? rawLayout : 'grid_2x6'
            if (args.merge_vertical_acting_column === true && layoutMode === 'acting_1x6_1x6') {
              const guard = validateCellSelectionForVideo(layoutMode, ['R1C1', 'R2C1'], {
                mergeVerticalActingColumn: true
              })
              return {
                ok: false,
                data: {
                  ok: false,
                  action,
                  code: guard.code,
                  error: guard.messageEn,
                  messageZh: guard.messageZh
                }
              }
            }
            let sheetPath = pickStr('sheet_path', 'sheetPath')
            const sheetAssetId = pickStr('sheet_asset_id', 'sheetAssetId')
            if (!sheetPath && sheetAssetId) {
              sheetPath = await resolveStudioAssetPath(sheetAssetId)
            }
            if (!sheetPath || !existsSync(sheetPath)) {
              return {
                ok: false,
                data: { ok: false, action, error: 'sheet_path (or valid sheet_asset_id) pointing to an existing image is required.' }
              }
            }
            const rawCells = Array.isArray(args.cells) ? args.cells : []
            const cells: ExtrasCellId[] = []
            for (const c of rawCells) {
              const p = parseCellId(String(c || ''))
              if (p && !cells.includes(p.cellId)) cells.push(p.cellId)
            }
            if (cells.length === 0) {
              return { ok: false, data: { ok: false, action, error: 'At least one valid cell ID (R1C1..R2C6) is required.' } }
            }
            const insetRatio =
              typeof args.inset_ratio === 'number'
                ? args.inset_ratio
                : typeof args.insetRatio === 'number'
                  ? args.insetRatio
                  : 0.02
            const generateRef2vaCopy = args.generate_ref2va_copy !== false && args.generateRef2vaCopy !== false
            const autoImport = args.auto_import !== false && args.autoImport !== false
            const presetId = pickStr('preset_id', 'presetId') || 'urban_family_drama'
            const preset = getExtrasPresetById(presetId)
            const roleLabels: Record<string, string> = {}
            for (const slot of preset.roster) roleLabels[slot.cellId] = slot.roleEn

            const outDir = await resolveExtrasOutputDir()
            const cropRes = await cropExtrasSheetCells({
              sheetPath,
              cells,
              outputDir: outDir,
              insetRatio,
              layoutMode,
              generateRef2vaCopy,
              roleLabels,
              decodeFallbackToPng
            })

            if (autoImport) {
              for (const item of cropRes.items) {
                const hdImp = await dispatchNativeTool('import_asset', {
                  path: item.filePath,
                  kind: 'character',
                  name: `Extra_${item.cellId}_${item.roleLabel.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 24)}`
                })
                if (hdImp.ok && typeof hdImp.data.assetId === 'string') {
                  item.assetId = hdImp.data.assetId
                }
                if (item.ref2vaFilePath) {
                  const rImp = await dispatchNativeTool('import_asset', {
                    path: item.ref2vaFilePath,
                    kind: 'character',
                    name: `Extra_${item.cellId}_Ref2VA`
                  })
                  if (rImp.ok && typeof rImp.data.assetId === 'string') {
                    item.ref2vaAssetId = rImp.data.assetId
                  }
                }
              }
            }

            return {
              ok: true,
              data: {
                ok: true,
                action,
                mode: 'desktop',
                sheetWidth: cropRes.sheetWidth,
                sheetHeight: cropRes.sheetHeight,
                croppedCount: cropRes.items.length,
                items: cropRes.items
              }
            }
          }

          if (action === 'patch_cell') {
            let sheetPath = pickStr('sheet_path', 'sheetPath')
            const sheetAssetId = pickStr('sheet_asset_id', 'sheetAssetId')
            if (!sheetPath && sheetAssetId) sheetPath = await resolveStudioAssetPath(sheetAssetId)
            const patchPath = pickStr('patch_image_path', 'patchImagePath')
            const parsedCell = parseCellId(pickStr('cell_id', 'cellId'))
            if (!sheetPath || !existsSync(sheetPath)) {
              return { ok: false, data: { ok: false, action, error: 'Valid sheet_path or sheet_asset_id is required.' } }
            }
            if (!patchPath || !existsSync(patchPath)) {
              return { ok: false, data: { ok: false, action, error: 'Valid patch_image_path is required.' } }
            }
            if (!parsedCell) {
              return { ok: false, data: { ok: false, action, error: 'Valid cell_id (R1C1..R2C6) is required.' } }
            }
            const featherPx =
              typeof args.feather_px === 'number'
                ? args.feather_px
                : typeof args.featherPx === 'number'
                  ? args.featherPx
                  : 4
            const outDir = await resolveExtrasOutputDir()
            const patched = await patchExtrasSheetCell({
              sheetPath,
              patchImagePath: patchPath,
              cellId: parsedCell.cellId,
              outputDir: outDir,
              featherPx,
              decodeFallbackToPng
            })
            if (patched.ok && args.auto_import !== false && args.autoImport !== false) {
              const imp = await dispatchNativeTool('import_asset', {
                path: patched.outputPath,
                kind: 'character',
                name: pickStr('name') || `Extras_Patched_${parsedCell.cellId}`
              })
              if (imp.ok && typeof imp.data.assetId === 'string') {
                patched.assetId = imp.data.assetId
              }
            }
            return {
              ok: patched.ok,
              data: {
                action,
                mode: 'desktop',
                ...patched
              }
            }
          }

          if (action === 'downscale_sheet') {
            let sheetPath = pickStr('sheet_path', 'sheetPath')
            const sheetAssetId = pickStr('sheet_asset_id', 'sheetAssetId')
            if (!sheetPath && sheetAssetId) sheetPath = await resolveStudioAssetPath(sheetAssetId)
            if (!sheetPath || !existsSync(sheetPath)) {
              return { ok: false, data: { ok: false, action, error: 'Valid sheet_path or sheet_asset_id is required.' } }
            }
            const targetWidth =
              typeof args.target_width === 'number'
                ? args.target_width
                : typeof args.targetWidth === 'number'
                  ? args.targetWidth
                  : 2688
            const targetHeight =
              typeof args.target_height === 'number'
                ? args.target_height
                : typeof args.targetHeight === 'number'
                  ? args.targetHeight
                  : undefined
            const outDir = await resolveExtrasOutputDir()
            const downRes = await downscaleExtrasSheet({
              sheetPath,
              outputDir: outDir,
              targetWidth,
              targetHeight,
              decodeFallbackToPng
            })
            let assetId: string | undefined
            if (args.auto_import !== false && args.autoImport !== false) {
              const imp = await dispatchNativeTool('import_asset', {
                path: downRes.outputPath,
                kind: 'character',
                name: pickStr('name') || `Extras_Preview_${downRes.width}x${downRes.height}`
              })
              if (imp.ok && typeof imp.data.assetId === 'string') {
                assetId = imp.data.assetId
              }
            }
            return {
              ok: true,
              data: {
                ok: true,
                action,
                mode: 'desktop',
                ...downRes,
                ...(assetId ? { assetId } : {})
              }
            }
          }

          if (action === 'dispatch_to_shot') {
            const rawLayout = pickStr('layout_mode', 'layoutMode')
            const layoutMode: ExtrasLayoutMode =
              rawLayout === 'acting_1x6_1x6' || rawLayout === 'single_replace' ? rawLayout : 'grid_2x6'
            const rawCells = Array.isArray(args.cells) ? args.cells : []
            const cells: ExtrasCellId[] = []
            for (const c of rawCells) {
              const p = parseCellId(String(c || ''))
              if (p && !cells.includes(p.cellId)) cells.push(p.cellId)
            }
            if (cells.length > 0 || args.merge_vertical_acting_column === true) {
              const guard = validateCellSelectionForVideo(layoutMode, cells.length > 0 ? cells : ['R1C1'], {
                mergeVerticalActingColumn: args.merge_vertical_acting_column === true,
                maxSlots: 3
              })
              if (!guard.allowed) {
                return {
                  ok: false,
                  data: {
                    ok: false,
                    action,
                    code: guard.code,
                    error: guard.messageEn,
                    messageZh: guard.messageZh
                  }
                }
              }
            }
            const assetIds = Array.isArray(args.asset_ids)
              ? args.asset_ids.map((x) => String(x || '').trim()).filter(Boolean)
              : Array.isArray(args.assetIds)
                ? args.assetIds.map((x) => String(x || '').trim()).filter(Boolean)
                : []
            if (assetIds.length === 0) {
              return { ok: false, data: { ok: false, action, error: 'asset_ids (1-3 cropped extra character asset IDs) is required.' } }
            }
            if (assetIds.length > 3) {
              return {
                ok: false,
                data: {
                  ok: false,
                  action,
                  code: 'MAX_REF_SLOTS_EXCEEDED',
                  error: `At most 3 extra reference slots per shot are allowed (got ${assetIds.length}).`
                }
              }
            }
            const rawDispatch = pickStr('dispatch_mode', 'dispatchMode')
            const dispatchMode: ExtrasDispatchMode =
              rawDispatch === 'v4_firstframe_i2va' ? 'v4_firstframe_i2va' : 'v3_ref2va'
            let shotId = pickStr('shot_id', 'shotId')
            if (!shotId) {
              const addRes = await dispatchNativeTool('add_shot', {
                title:
                  pickStr('shot_title', 'shotTitle') ||
                  (dispatchMode === 'v3_ref2va'
                    ? `Extras Ref2VA (${assetIds.length} cast)`
                    : `Extras I2VA Keyframe (${assetIds.length} cast)`),
                mode: dispatchMode === 'v3_ref2va' ? 'ref2va' : 'i2va'
              })
              if (!addRes.ok || typeof addRes.data.shotId !== 'string') {
                return { ok: false, data: { ok: false, action, error: 'Failed to create target shot.' } }
              }
              shotId = addRes.data.shotId
            }

            if (dispatchMode === 'v3_ref2va') {
              const refs = assetIds.map((id) => ({
                assetId: id,
                role: 'ref',
                sizeMode: 'match',
                strength: 0.85
              }))
              const bindRes = await dispatchNativeTool('bind_shot_refs', { shotId, refs })
              await dispatchNativeTool('update_shot', { shotId, patch: { mode: 'ref2va' } })
              return {
                ok: bindRes.ok,
                data: {
                  ok: bindRes.ok,
                  action,
                  mode: 'desktop',
                  dispatchMode,
                  shotId,
                  boundAssetIds: assetIds
                }
              }
            }

            const bindRes = await dispatchNativeTool('bind_shot_refs', {
              shotId,
              firstFrameAssetId: assetIds[0],
              ...(assetIds.length > 1
                ? {
                    refs: assetIds.slice(1).map((id) => ({
                      assetId: id,
                      role: 'ref',
                      sizeMode: 'match',
                      strength: 0.8
                    }))
                  }
                : {})
            })
            return {
              ok: bindRes.ok,
              data: {
                ok: bindRes.ok,
                action,
                mode: 'desktop',
                dispatchMode,
                shotId,
                boundAssetIds: assetIds
              }
            }
          }

          return { ok: false, data: { ok: false, action, error: `Unsupported manage_extras_studio action: ${action}` } }
        } catch (err) {
          return {
            ok: false,
            data: {
              ok: false,
              action,
              error: err instanceof Error ? err.message : String(err)
            }
          }
        }
      }

      // #145 forensic_qa_repair -> 5-dimension forensic visual/audio QA & bounded auto-repair loop
      if (toolName === 'forensic_qa_repair') {
        const fqMgr = deps.getForensicRepairManager?.() ?? null
        if (!fqMgr) {
          return {
            ok: false,
            data: {
              ok: false,
              code: 'EDIT_ONLY_MODE',
              error: 'Forensic QA Repair is unavailable in Edit-Only mode.'
            }
          }
        }
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'status'
        try {
          if (action === 'status') {
            return { ok: true, data: fqMgr.getStatus() }
          }
          if (action === 'audit_media') {
            const rep = await fqMgr.auditMedia(args)
            return { ok: true, data: { ...rep } }
          }
          if (action === 'audit_project_shots') {
            const out = await fqMgr.auditProjectShots(args)
            return { ok: out.ok !== false, data: out }
          }
          if (action === 'auto_repair_loop') {
            const out = await fqMgr.autoRepairLoop(args)
            return { ok: true, data: { ...out } }
          }
          return { ok: false, data: { ok: false, action, error: `Unsupported forensic_qa_repair action: ${action}` } }
        } catch (err) {
          return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
        }
      }

      // #93 generate_speech: route voxcpm2 / indextts / voxcpm2_indextts via VoiceStudioManager & clamp Kokoro natural speed
      if (toolName === 'generate_speech') {
        const gsAction = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'synthesize'
        const gsEngine = typeof args.engine === 'string' ? args.engine.trim().toLowerCase() : 'auto'
        if (gsAction === 'synthesize' && gsEngine === 'kokoro') {
          const lang = typeof args.language === 'string' ? args.language : 'zh-CN'
          const clamped = clampKokoroSpeed(typeof args.speed === 'number' ? args.speed : undefined, lang)
          if (clamped.clamped) {
            args.speed = clamped.speed
          }
        }
        if (
          gsAction === 'synthesize' &&
          (gsEngine === 'voxcpm2' || gsEngine === 'indextts' || gsEngine === 'voxcpm2_indextts')
        ) {
          const voiceMgr = deps.getVoiceStudioManager?.() ?? null
          if (voiceMgr) {
            const st = voiceMgr.getStatus()
            if (
              !st.isolated &&
              ((gsEngine === 'voxcpm2' && st.voxcpm2Ready) ||
                (gsEngine === 'indextts' && st.indexttsReady) ||
                (gsEngine === 'voxcpm2_indextts' && (st.voxcpm2Ready || st.indexttsReady)))
            ) {
              const txt = typeof args.text === 'string' ? args.text.trim() : ''
              const res = await voiceMgr.synthesizeLine({
                engine: gsEngine as VoiceEngineMode,
                speaker: typeof args.speaker === 'string' ? args.speaker : undefined,
                text: txt,
                ttsText: typeof args.tts_text === 'string' ? args.tts_text : undefined,
                language: typeof args.language === 'string' ? args.language : 'zh',
                voiceDescription: typeof args.voice_description === 'string' ? args.voice_description : undefined,
                speakerAudioPath: typeof args.clone_ref_audio_path === 'string' ? args.clone_ref_audio_path : undefined,
                promptWavPath: typeof args.clone_ref_audio_path === 'string' ? args.clone_ref_audio_path : undefined,
                promptText: typeof args.prompt_text === 'string' ? args.prompt_text : undefined,
                emoMode: Array.isArray(args.emo_vector)
                  ? 'vector'
                  : typeof args.emo_audio_prompt === 'string' && args.emo_audio_prompt.trim()
                    ? 'audio'
                    : 'inherit',
                emoVector: Array.isArray(args.emo_vector) ? (args.emo_vector as number[]) : undefined,
                emoAudioPrompt: typeof args.emo_audio_prompt === 'string' ? args.emo_audio_prompt : undefined,
                emoAlpha: typeof args.emo_alpha === 'number' ? args.emo_alpha : undefined,
                durationFactor: typeof args.duration_factor === 'number' ? args.duration_factor : undefined,
                outWavPath: typeof args.out_wav_path === 'string' ? args.out_wav_path : undefined
              })
              if (res.ok && res.wavPath && args.add_to_timeline !== false) {
                const imp = await dispatchNativeTool('import_media', { paths: [res.wavPath] }).catch(() => null)
                const imported = Array.isArray(imp?.data?.imported) ? (imp.data.imported as Array<{ id?: string }>) : []
                if (imported[0]?.id) {
                  await dispatchNativeTool('add_clip', {
                    asset_id: imported[0].id,
                    track: typeof args.track_id === 'string' ? args.track_id : 'A1',
                    ...(typeof args.timeline_start === 'number' ? { start: args.timeline_start } : {})
                  }).catch(() => null)
                }
              }
              return { ok: res.ok, data: { mode: 'desktop', ...res } }
            }
          }
        }
      }

      // #92 separate_vocals: route bsroformer / htdemucs_6stems (or auto when ready) through YuE2 MusicStudioManager
      if (toolName === 'separate_vocals') {
        const svAction = typeof args.action === 'string' ? args.action.trim().toLowerCase() : ''
        const rawEngine = typeof args.stem_engine === 'string' ? args.stem_engine.trim().toLowerCase() : 'auto'
        if (svAction === 'export_stems' && rawEngine !== 'spleeter' && rawEngine !== 'dsp') {
          const musicMgr = deps.getMusicStudioManager?.() ?? null
          if (musicMgr) {
            const snap = await musicMgr.getStatus({ probeOnline: false })
            const wantsBs = rawEngine === 'bsroformer'
            const wantsHt = rawEngine === 'htdemucs_6stems' || args.export_6stems === true
            const autoBs = rawEngine === 'auto' && snap.bsroformerReady
            if (wantsBs || wantsHt || autoBs) {
              const targetEngine: MusicStemEngine = wantsHt ? 'htdemucs_6stems' : 'bsroformer'
              // Resolve input audio path from explicit clip_id via native get_project
              let inputPath = typeof args.input_path === 'string' ? args.input_path.trim() : ''
              if (!inputPath && typeof args.clip_id === 'string' && args.clip_id.trim()) {
                const proj = await dispatchNativeTool('get_project', {})
                const clips = (proj.data.clips ?? []) as Array<{ id?: string; assetId?: string; asset_id?: string }>
                const assets = (proj.data.assets ?? []) as Array<{ id?: string; path?: string }>
                const clip = clips.find((c) => c.id === args.clip_id)
                const aid = clip?.assetId || clip?.asset_id
                const asset = aid ? assets.find((a) => a.id === aid) : undefined
                if (asset?.path) inputPath = asset.path
              }
              if (inputPath && existsSync(inputPath)) {
                const outDir =
                  typeof args.out_vocals_path === 'string' && args.out_vocals_path.trim()
                    ? dirname(resolve(args.out_vocals_path))
                    : undefined
                const sepRes = await musicMgr.separateStemsLocal(inputPath, {
                  engine: targetEngine,
                  outputDir: outDir
                })
                if (sepRes.ok) {
                  let updatedRoomJson: string | undefined
                  const importedAssetIds: string[] = []
                  if (args.import_to_timeline === true && sepRes.stems.length > 0) {
                    const paths = sepRes.stems.map((s) => s.path).filter((p) => existsSync(p))
                    if (paths.length > 0) {
                      const imp = await dispatchNativeTool('import_media', { paths })
                      if (imp.updatedRoomJson) updatedRoomJson = imp.updatedRoomJson
                      const imported = (imp.data.imported ?? imp.data.assets ?? []) as Array<{ id?: string; asset_id?: string }>
                      for (let i = 0; i < imported.length; i += 1) {
                        const aid = imported[i]?.id || imported[i]?.asset_id
                        if (!aid) continue
                        importedAssetIds.push(aid)
                        const addRes = await dispatchNativeTool('add_clip', {
                          asset_id: aid,
                          track: `A${Math.min(8, i + 1)}`,
                          start: 0
                        })
                        if (addRes.updatedRoomJson) updatedRoomJson = addRes.updatedRoomJson
                      }
                    }
                  }
                  return {
                    ok: true,
                    data: {
                      ok: true,
                      action: 'export_stems',
                      mode: 'desktop',
                      stem_engine: targetEngine,
                      vocals_path: sepRes.vocalPath,
                      background_path: sepRes.instrumentalPath,
                      stems: sepRes.stems,
                      auto_paused_vram: sepRes.autoPausedVram,
                      imported_asset_ids: importedAssetIds,
                      ...(updatedRoomJson ? { updatedRoomJson } : {})
                    }
                  }
                }
                // Explicit non-auto engine failure returns error; auto falls back to C++ spleeter/dsp
                if (rawEngine !== 'auto') {
                  return {
                    ok: false,
                    data: { ok: false, action: 'export_stems', stem_engine: targetEngine, error: sepRes.error }
                  }
                }
              }
            }
          }
        }
      }

      // Never swallow get_hardware_and_tela_status: let C++ StudioMcpEngine return gpu/imageModels/upscalerModels/videoCapabilities/discoveredCheckpoints/discoveredLoras/workers,
      // then enrich cleanly in augmentToolResult.
      if (toolName === 'get_hardware_and_tela_status') {
        return null
      }

      // #135 manage_engine -> Desktop TelaEngineManager (status passes through to C++ and is merged in augmentToolResult)
      if (toolName === 'manage_engine') {
        const attachDep = (payload: Record<string, unknown>): Record<string, unknown> => payload
        const telaMgr = deps.getTelaEngineManager?.() ?? null
        if (!telaMgr) return null // Graceful fallback to C++ headless manage_engine

        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'status'

        // v2.3.0 Local Render ETA Predictor & Plain-Language Failure Explainer
        if (action === 'estimate_eta') {
          const etaReq: RenderEtaRequest = {
            kind: typeof args.kind === 'string' ? args.kind : undefined,
            mode: typeof args.mode === 'string' ? args.mode : undefined,
            megapixels: typeof args.megapixels === 'number' ? args.megapixels : undefined,
            frames: typeof args.frames === 'number' ? args.frames : undefined,
            takes: typeof args.takes === 'number' ? args.takes : undefined,
            steps: typeof args.steps === 'number' ? args.steps : undefined
          }
          const eta = getSharedRenderEtaPredictor().estimateEta(etaReq)
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...eta } }
        }
        if (action === 'record_render_sample') {
          const wallSec =
            typeof args.wall_sec === 'number'
              ? args.wall_sec
              : typeof args.wallSec === 'number'
                ? args.wallSec
                : 0
          if (!(wallSec > 0)) {
            return { ok: false, data: { ok: false, action, error: 'record_render_sample requires positive wall_sec.' } }
          }
          const mp = typeof args.megapixels === 'number' ? args.megapixels : 0.5
          const frames = typeof args.frames === 'number' ? args.frames : 73
          const steps = typeof args.steps === 'number' ? args.steps : 4
          const takes = typeof args.takes === 'number' ? args.takes : 1
          const saved = getSharedRenderEtaPredictor().recordSample({
            kind: typeof args.kind === 'string' ? args.kind : 'video',
            mode: typeof args.mode === 'string' ? args.mode : 't2va',
            megapixels: mp,
            frames,
            steps,
            takes,
            wallSec,
            workUnits: Math.max(0.1, mp * Math.max(1, frames) * Math.max(1, steps))
          })
          return { ok: true, data: { ok: true, action, mode: 'desktop', sample: saved } }
        }
        if (action === 'explain_failure') {
          const rawErr =
            typeof args.raw_error === 'string'
              ? args.raw_error
              : typeof args.rawError === 'string'
                ? args.rawError
                : ''
          const lang = (typeof args.lang === 'string' ? args.lang : 'zh') as FailureExplainLang
          return { ok: true, data: { ok: true, action, mode: 'desktop', failure: explainRenderFailure(rawErr, lang) } }
        }

        if (action === 'status' || action === 'list_recipes' || action === 'verify_recipe') {
          return null
        }

        if (action === 'list_tela_versions') {
          const versions = await telaMgr.listTelaVersions({ refreshRemote: false })
          return {
            ok: true,
            data: attachDep({
              ok: true,
              action: 'list_tela_versions',
              mode: 'desktop',
              count: versions.length,
              cudaRecommendation: telaMgr.getCudaRecommendation(),
              versions
            })
          }
        }

        if (action === 'list_models') {
          const snap = telaMgr.getStatusSnapshot()
          return {
            ok: true,
            data: attachDep({
              ok: true,
              action: 'list_models',
              mode: 'desktop',
              model_dirs: [snap.modelsDir, ...snap.extraModelDirs].filter(Boolean),
              agent_confirm_threshold_gb: snap.agentConfirmThresholdGb,
              count: snap.packs.length,
              model_packs: snap.packs
            })
          }
        }

        if (action === 'install_tela') {
          const version = typeof args.version === 'string' ? args.version.trim() : undefined
          const rawCuda =
            typeof args.cuda_variant === 'string'
              ? args.cuda_variant.trim().toLowerCase()
              : typeof args.cudaVariant === 'string'
                ? args.cudaVariant.trim().toLowerCase()
                : 'auto'
          const cudaVariant: 'auto' | 'cu128' | 'cu134' =
            rawCuda === 'cu128' || rawCuda === 'cu134' ? rawCuda : 'auto'
          const includeW4a4 = Boolean(args.include_w4a4 ?? args.includeW4a4)
          const auth = telaMgr.checkDownloadAuthorization({
            includeTela: true,
            telaVersion: version,
            cudaVariant,
            includeW4a4,
            initiatedByAgent: true
          })
          if (auth.needsUserConfirmation) {
            const confirmationId = `confirm_${randomUUID().slice(0, 12)}`
            const win = deps.getMainWindow()
            const uiDispatched = Boolean(win && !win.isDestroyed())
            if (uiDispatched) {
              win!.webContents.send('engine:confirmation-required', {
                confirmationId,
                action: 'install_tela',
                version,
                cudaVariant,
                includeW4a4,
                authorization: auth
              })
            }
            return {
              ok: true,
              data: attachDep({
                ok: true,
                action: 'install_tela',
                status: 'PENDING_USER_CONFIRMATION',
                confirmation_id: confirmationId,
                reason: auth.reasons.join('+'),
                reasons: auth.reasons,
                total_download_gb: auth.totalGb,
                threshold_gb: auth.thresholdGb,
                licenses_to_accept: auth.pendingLicenses,
                ui_prompt_dispatched: uiDispatched,
                message: auth.reason
              })
            }
          }
          const res = await telaMgr.installTelaVersion({ version, cudaVariant, includeW4a4, initiatedByAgent: true })
          return { ok: res.ok, data: attachDep({ action: 'install_tela', mode: 'desktop', ...res }) }
        }

        if (action === 'activate_tela') {
          const version = typeof args.version === 'string' ? args.version.trim() : ''
          if (!version) {
            return { ok: false, data: attachDep({ ok: false, action, error: 'version is required for activate_tela.' }) }
          }
          const res = telaMgr.activateTelaVersion(version)
          return { ok: res.ok, data: attachDep({ action: 'activate_tela', mode: 'desktop', ...res }) }
        }

        if (action === 'download_models') {
          const packIds = Array.isArray(args.pack_ids)
            ? args.pack_ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            : undefined
          const rawPreset = typeof args.preset === 'string' ? args.preset.trim().toLowerCase() : ''
          const preset =
            rawPreset === 'minimal' || rawPreset === 'standard' || rawPreset === 'full'
              ? (rawPreset as ModelPresetId)
              : undefined
          if ((!packIds || packIds.length === 0) && !preset) {
            return {
              ok: false,
              data: attachDep({
                ok: false,
                action: 'download_models',
                error: 'download_models requires pack_ids or preset (minimal | full | upscale).'
              })
            }
          }
          const res = telaMgr.downloadModelPacks({
            packIds,
            preset,
            initiatedByAgent: true
          })
          if (res.needsUserConfirmation && res.authorization) {
            const confirmationId = `confirm_${randomUUID().slice(0, 12)}`
            const win = deps.getMainWindow()
            const uiDispatched = Boolean(win && !win.isDestroyed())
            if (uiDispatched) {
              win!.webContents.send('engine:confirmation-required', {
                confirmationId,
                action: 'download_models',
                packIds,
                preset,
                authorization: res.authorization
              })
            }
            return {
              ok: true,
              data: attachDep({
                ok: true,
                action: 'download_models',
                status: 'PENDING_USER_CONFIRMATION',
                confirmation_id: confirmationId,
                reason: res.authorization.reasons.join('+'),
                reasons: res.authorization.reasons,
                total_download_gb: res.authorization.totalGb,
                threshold_gb: res.authorization.thresholdGb,
                licenses_to_accept: res.authorization.pendingLicenses,
                ui_prompt_dispatched: uiDispatched,
                message: res.authorization.reason
              })
            }
          }
          return { ok: res.ok, data: attachDep({ action: 'download_models', mode: 'desktop', ...res }) }
        }

        if (action === 'list_downloads') {
          return {
            ok: true,
            data: attachDep({
              ok: true,
              action: 'list_downloads',
              mode: 'desktop',
              queue: telaMgr.downloadEngine.getQueueState()
            })
          }
        }

        if (action === 'pause_download') {
          const taskId = typeof args.task_id === 'string' ? args.task_id.trim() : ''
          const paused = taskId
            ? telaMgr.downloadEngine.pauseTask(taskId)
              ? 1
              : 0
            : telaMgr.downloadEngine.pauseAll()
          return {
            ok: true,
            data: attachDep({
              ok: true,
              action: 'pause_download',
              mode: 'desktop',
              task_id: taskId,
              paused,
              queue: telaMgr.downloadEngine.getQueueState()
            })
          }
        }

        if (action === 'resume_download' || action === 'retry_download') {
          const taskId = typeof args.task_id === 'string' ? args.task_id.trim() : ''
          const resumed = taskId
            ? telaMgr.downloadEngine.resumeTask(taskId)
              ? 1
              : 0
            : telaMgr.downloadEngine.resumeAll()
          return {
            ok: true,
            data: attachDep({
              ok: true,
              action,
              mode: 'desktop',
              task_id: taskId,
              resumed,
              queue: telaMgr.downloadEngine.getQueueState()
            })
          }
        }

        if (action === 'clear_downloads') {
          const cleared = telaMgr.downloadEngine.clearFinishedTasks()
          return {
            ok: true,
            data: attachDep({
              ok: true,
              action: 'clear_downloads',
              mode: 'desktop',
              cleared,
              queue: telaMgr.downloadEngine.getQueueState()
            })
          }
        }

        if (action === 'cancel_download') {
          const taskId = typeof args.task_id === 'string' ? args.task_id.trim() : ''
          const canceled = taskId
            ? telaMgr.downloadEngine.cancelTask(taskId)
              ? 1
              : 0
            : telaMgr.downloadEngine.cancelAll()
          return {
            ok: true,
            data: attachDep({
              ok: true,
              action: 'cancel_download',
              mode: 'desktop',
              task_id: taskId,
              canceled,
              queue: telaMgr.downloadEngine.getQueueState()
            })
          }
        }

        if (action === 'adopt') {
          const exePath = typeof args.tela_exe_path === 'string' ? args.tela_exe_path.trim() : ''
          const modelDir = typeof args.model_dir === 'string' ? args.model_dir.trim() : ''
          if (!exePath && !modelDir) {
            return {
              ok: false,
              data: attachDep({ ok: false, action: 'adopt', error: 'adopt requires tela_exe_path and/or model_dir.' })
            }
          }
          const out: Record<string, unknown> = { ok: true, action: 'adopt', mode: 'desktop' }
          if (exePath) {
            const r = telaMgr.adoptTelaExe(exePath, { activate: true })
            if (!r.ok) return { ok: false, data: attachDep({ ok: false, action: 'adopt', error: r.error }) }
            out.tela_entry = r.entry
            out.tela_exe = r.entry?.exePath
          }
          if (modelDir) {
            const scan = telaMgr.adoptModelDir(modelDir, { verifySha256InBackground: false })
            out.model_scan = scan
            out.model_dir = modelDir
          }
          return { ok: true, data: attachDep(out) }
        }

        if (action === 'set_config') {
          const applied: Record<string, unknown> = {}
          const netPatch: Record<string, unknown> = {}
          if (typeof args.hf_mirror === 'string' && args.hf_mirror.trim()) {
            const m = args.hf_mirror.trim().toLowerCase()
            if (m !== 'official' && m !== 'hf-mirror' && m !== 'custom') {
              return {
                ok: false,
                data: attachDep({ ok: false, action: 'set_config', error: 'hf_mirror must be official, hf-mirror or custom.' })
              }
            }
            if (m === 'official') {
              netPatch.hfSourceMode = 'official'
            } else if (m === 'custom') {
              netPatch.hfSourceMode = 'custom'
            } else {
              netPatch.hfSourceMode = 'mirror'
              netPatch.hfMirrorId = 'hf-mirror'
            }
            applied.hf_mirror = m
          }
          if (typeof args.hf_mirror_custom_url === 'string') {
            netPatch.hfCustomUrlTemplate = args.hf_mirror_custom_url.trim()
            applied.hf_mirror_custom_url = netPatch.hfCustomUrlTemplate
          }
          if (typeof args.hf_token === 'string') {
            netPatch.hfToken = args.hf_token.trim()
            applied.hf_token_configured = Boolean(args.hf_token.trim())
          }
          if (typeof args.proxy_url === 'string') {
            const pu = args.proxy_url.trim()
            netPatch.proxyUrl = pu
            netPatch.proxyMode = pu ? 'custom' : 'system'
            applied.proxy_url = pu
          }
          if (Object.keys(netPatch).length > 0) {
            telaMgr.updateNetworkSettings(netPatch)
          }
          if (typeof args.agent_confirm_threshold_gb === 'number' && Number.isFinite(args.agent_confirm_threshold_gb)) {
            const clamped = telaMgr.setAgentConfirmThresholdGb(args.agent_confirm_threshold_gb)
            applied.agent_confirm_threshold_gb = clamped
          }
          if (Array.isArray(args.model_dirs)) {
            const dirs = args.model_dirs.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            if (dirs.length > 0) {
              telaMgr.setModelDirectories(dirs[0], dirs.slice(1))
              applied.model_dirs = dirs
            }
          } else if (typeof args.model_dir === 'string' && args.model_dir.trim()) {
            telaMgr.setModelDirectories(args.model_dir.trim())
            applied.model_dir = args.model_dir.trim()
          }
          if (typeof args.vram_tier_preset === 'string' && args.vram_tier_preset.trim()) {
            const presetRaw = args.vram_tier_preset.trim().toLowerCase()
            const validPresets = new Set(['auto', 'vram_6_8g', 'vram_12_16g', 'vram_24g', 'vram_32g_plus'])
            if (!validPresets.has(presetRaw)) {
              return {
                ok: false,
                data: attachDep({
                  ok: false,
                  action: 'set_config',
                  error: 'vram_tier_preset must be auto, vram_6_8g, vram_12_16g, vram_24g, or vram_32g_plus.'
                })
              }
            }
            const spillOverride = typeof args.spill_dir === 'string' ? args.spill_dir.trim() : undefined
            const rt = telaMgr.applyVramTierPreset(presetRaw as VramTierPresetId, spillOverride)
            applied.vram_tier_preset = rt.vramTierPreset
            applied.runtime = rt
          }
          const rtPatch: Record<string, unknown> = {}
          if (typeof args.spill_dir === 'string') {
            rtPatch.spillDir = args.spill_dir.trim()
            applied.spill_dir = rtPatch.spillDir
          }
          if (typeof args.vram_budget === 'string') {
            rtPatch.vramBudget = args.vram_budget.trim()
            applied.vram_budget = rtPatch.vramBudget
          }
          if (typeof args.video_vae_quant === 'string') {
            rtPatch.videoVaeQuant = args.video_vae_quant.trim()
            applied.video_vae_quant = rtPatch.videoVaeQuant
          }
          if (typeof args.auto_downscale_refs_1024 === 'boolean') {
            rtPatch.autoDownscaleRefs1024 = args.auto_downscale_refs_1024
            applied.auto_downscale_refs_1024 = rtPatch.autoDownscaleRefs1024
          }
          if (typeof args.allow_low_vram_spectral === 'boolean') {
            rtPatch.allowLowVramSpectral = args.allow_low_vram_spectral
            applied.allow_low_vram_spectral = rtPatch.allowLowVramSpectral
          }
          if (Object.keys(rtPatch).length > 0) {
            const rt = telaMgr.updateRuntimePrefs(rtPatch)
            applied.runtime = rt
          }
          if (Object.keys(applied).length === 0) {
            return {
              ok: false,
              data: attachDep({ ok: false, action: 'set_config', error: 'Provide at least one config field.' })
            }
          }
          return { ok: true, data: attachDep({ ok: true, action: 'set_config', mode: 'desktop', applied }) }
        }

        return { ok: false, data: attachDep({ ok: false, action, error: `Unsupported manage_engine action: ${action}` }) }
      }

      // Helper: resolve providerKind / free flag for Spend Desk from args or local providers.json
      const resolveProviderMetaForSpend = (
        providerIdRaw: string,
        rawArgs: Record<string, unknown>
      ): { providerKind: string; free: boolean } => {
        const pvLow = providerIdRaw.trim().toLowerCase()
        if (!pvLow || pvLow === 'local' || pvLow === 'tela' || pvLow === 'auto' || pvLow === 'ollama_local') {
          return { providerKind: pvLow === 'ollama_local' ? 'ollama_local' : 'local', free: true }
        }
        const explicitFree = rawArgs.free === true
        const explicitKind =
          typeof rawArgs.provider_kind === 'string'
            ? rawArgs.provider_kind.trim()
            : typeof rawArgs.providerKind === 'string'
              ? rawArgs.providerKind.trim()
              : ''
        if (explicitKind) {
          return { providerKind: explicitKind, free: explicitFree }
        }
        try {
          const override = process.env.DIRECTCUT_PROVIDERS_CONFIG_PATH?.trim()
          const cfgPath = override
            ? override
            : process.platform === 'win32'
              ? join(process.env.APPDATA?.trim() || '', 'DirectCut', 'engines', 'providers.json')
              : join(process.env.XDG_CONFIG_HOME?.trim() || join(process.env.HOME || '', '.config'), 'DirectCut', 'engines', 'providers.json')
          if (cfgPath && existsSync(cfgPath)) {
            const parsed = JSON.parse(readFileSync(cfgPath, 'utf-8')) as {
              providers?: Array<{ id?: string; kind?: string; free?: boolean }>
            }
            const found = parsed.providers?.find((p) => String(p?.id || '').trim().toLowerCase() === pvLow)
            if (found) {
              const fk = String(found.kind || 'openai_compatible').trim() || 'openai_compatible'
              return { providerKind: fk, free: explicitFree || found.free === true }
            }
          }
        } catch {
          // fall through to safe billable default for unknown non-local provider IDs
        }
        return { providerKind: 'openai_compatible', free: explicitFree }
      }

      // #117 batch_render_shots Overnight Hunt powerSaveBlocker bridge (v2.4.0)
      if (toolName === 'batch_render_shots') {
        const brAction = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'run'
        const ovMgr = getSharedOvernightHuntManager()
        if (brAction === 'start_overnight') {
          const isDry = args.dryRun === true || args.dry_run === true
          const preventSleep = args.preventSleep !== false && args.prevent_sleep !== false
          const variantsPerShot = typeof args.variantsPerShot === 'number'
            ? Math.max(2, Math.min(12, Math.round(args.variantsPerShot)))
            : 4
          const variationStrategy =
            args.variationStrategy === 'seed_sweep' ||
            args.variationStrategy === 'balanced' ||
            args.variationStrategy === 'lighting_micro' ||
            args.variationStrategy === 'camera_micro'
              ? args.variationStrategy
              : 'balanced'
          const shotIds = Array.isArray(args.shotIds)
            ? args.shotIds.filter((x): x is string => typeof x === 'string')
            : []
          const effectiveShots = shotIds.length > 0 ? shotIds : ['default']
          const variants = effectiveShots.flatMap((sid) =>
            Array.from({ length: variantsPerShot }, (_, idx) => ({
              label: `${sid}_v${idx + 1}`,
              shotId: sid === 'default' ? undefined : sid,
              params: { strategy: variationStrategy }
            }))
          )
          const batchRec = ovMgr.startBatch({
            title: `Overnight Hunt (${effectiveShots.length} shots × ${variantsPerShot})`,
            variants,
            preventSleep,
            dryRun: isDry,
            batchId: typeof args.batchId === 'string' && args.batchId.trim() ? args.batchId.trim() : undefined
          })
          return {
            ok: true,
            data: {
              ok: true,
              action: 'start_overnight',
              mode: 'desktop',
              batchId: batchRec.batchId,
              status: batchRec.status,
              dryRun: isDry,
              preventSleep: batchRec.preventSleep,
              sleepBlockerActive: ovMgr.isSleepBlockerActive(),
              variantsPerShot,
              variationStrategy,
              totalVariants: batchRec.totalCount,
              completedVariants: batchRec.completedCount,
              batch: batchRec
            }
          }
        }
        if (brAction === 'overnight_status') {
          const bid = typeof args.batchId === 'string' ? args.batchId.trim() : ''
          if (bid) {
            const rec = ovMgr.getStatus(bid)
            return {
              ok: true,
              data: {
                ok: true,
                action: 'overnight_status',
                mode: 'desktop',
                batchId: bid,
                status: rec ? rec.status : 'not_found',
                sleepBlockerActive: ovMgr.isSleepBlockerActive(),
                batch: rec
              }
            }
          }
          const batches = ovMgr.listBatches()
          return {
            ok: true,
            data: {
              ok: true,
              action: 'overnight_status',
              mode: 'desktop',
              count: batches.length,
              sleepBlockerActive: ovMgr.isSleepBlockerActive(),
              batches
            }
          }
        }
        if (brAction === 'cancel_overnight') {
          const bid = typeof args.batchId === 'string' ? args.batchId.trim() : ''
          const cancelled = bid ? ovMgr.cancelBatch(bid) : null
          return {
            ok: true,
            data: {
              ok: true,
              action: 'cancel_overnight',
              mode: 'desktop',
              batchId: bid,
              cancelled: Boolean(cancelled),
              sleepBlockerActive: ovMgr.isSleepBlockerActive(),
              batch: cancelled
            }
          }
        }
      }

      // #141 build_website_sizzle live SSRF-guarded HTML snapshot injection (v2.4.0)
      if (toolName === 'build_website_sizzle') {
        const rawUrl = typeof args.url === 'string' ? args.url.trim() : ''
        const hasHtml = typeof args.html === 'string' && args.html.trim().length > 0
        const hasHtmlPath =
          (typeof args.html_path === 'string' && args.html_path.trim().length > 0) ||
          (typeof args.htmlPath === 'string' && args.htmlPath.trim().length > 0)
        if (rawUrl && !hasHtml && !hasHtmlPath) {
          const allowLoopback =
            (args.allow_loopback === true || args.allowLoopback === true) &&
            process.env.DIRECTCUT_ALLOW_LOOPBACK_SIZZLE === '1'
          try {
            const snap = await fetchSafeWebsiteSnapshot(rawUrl, { allowLoopback })
            // Inject fetched snapshot directly into args and pass through to C++ engine.
            args.html = snap.rawHtmlSnippet
            if (!args.product_name && snap.title) args.product_name = snap.title
            if (!args.tagline && snap.description) args.tagline = snap.description
            if (!args.brand_color && snap.brandColor) args.brand_color = snap.brandColor
            return null
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err)
            return { ok: false, data: { ok: false, error: msg } }
          }
        }
      }

      // #136 manage_providers Spend Desk actions (v2.3.0)
      if (toolName === 'manage_providers') {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list'
        if (action === 'canvas_cli') {
          return handleCanvasCliAction(args, {
            importAsset: async (assetArgs) => dispatchNativeTool('import_asset', assetArgs)
          })
        }
        const spend = getSharedSpendDeskManager()
        if (action === 'get_budget') {
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...spend.getSnapshot() } }
        }
        if (action === 'set_budget') {
          const policy =
            args.policy && typeof args.policy === 'object' && !Array.isArray(args.policy)
              ? (args.policy as Partial<SpendPolicy>)
              : {}
          const snap = spend.setPolicy(policy)
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...snap } }
        }
        if (action === 'estimate_cost') {
          const targetTool =
            typeof args.tool_name === 'string'
              ? args.tool_name
              : typeof args.toolName === 'string'
                ? args.toolName
                : 'render_shot_draft'
          const pvRaw =
            typeof args.provider_id === 'string'
              ? args.provider_id
              : typeof args.providerId === 'string'
                ? args.providerId
                : ''
          const pvMeta = resolveProviderMetaForSpend(pvRaw, args)
          const est = spend.estimateCost({
            providerId: pvRaw || undefined,
            providerKind: pvMeta.providerKind,
            free: pvMeta.free,
            toolName: targetTool,
            args
          })
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...est } }
        }
        if (action === 'approve_spend') {
          const aid = typeof args.approval_id === 'string' ? args.approval_id : (typeof args.approvalId === 'string' ? args.approvalId : '')
          const note = typeof args.note === 'string' ? args.note : undefined
          const res = spend.approveSpend(aid, note)
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
        if (action === 'reject_spend') {
          const aid = typeof args.approval_id === 'string' ? args.approval_id : (typeof args.approvalId === 'string' ? args.approvalId : '')
          const note = typeof args.note === 'string' ? args.note : undefined
          const res = spend.rejectSpend(aid, note)
          return { ok: res.ok, data: { action, mode: 'desktop', ...res } }
        }
      }

      // v2.3.0 Spend Desk circuit breaker before explicit paid remote provider execution
      const tgeAction =
        toolName === 'timeline_generative_edit' && typeof args.action === 'string'
          ? args.action.trim().toLowerCase()
          : ''
      const isExemptTgeAction = tgeAction === 'list_ops' || tgeAction === 'apply_take'
      if (
        (toolName === 'render_shot_draft' ||
          toolName === 'refine_shot' ||
          toolName === 'upscale_media' ||
          toolName === 'generate_asset_image' ||
          toolName === 'generate_speech' ||
          toolName === 'timeline_generative_edit') &&
        !isExemptTgeAction &&
        args.dry_run !== true &&
        args.dryRun !== true &&
        args.plan_only !== true &&
        args.planOnly !== true
      ) {
        const pvRaw = typeof args.provider_id === 'string' ? args.provider_id : (typeof args.providerId === 'string' ? args.providerId : '')
        const pvLow = pvRaw.trim().toLowerCase()
        if (pvLow && pvLow !== 'local' && pvLow !== 'tela' && pvLow !== 'auto' && pvLow !== 'ollama_local') {
          const pvMeta = resolveProviderMetaForSpend(pvRaw, args)
          const spend = getSharedSpendDeskManager()
          const deskId = typeof args.desk_id === 'string' ? args.desk_id : (typeof args.deskId === 'string' ? args.deskId : undefined)
          const approvalToken =
            typeof args.approval_token === 'string'
              ? args.approval_token
              : typeof args.approvalToken === 'string'
                ? args.approvalToken
                : undefined
          const decision = spend.checkAndReserve({
            providerId: pvRaw,
            providerKind: pvMeta.providerKind,
            free: pvMeta.free,
            toolName,
            args,
            deskId,
            approvalToken
          })
          if (!decision.allowed) {
            if (deskId && decision.approval) {
              getSharedAgentCrewManager().flagNeedsYou(
                deskId,
                `SPEND_CONFIRMATION_REQUIRED ($${decision.estimate.estimatedUsd.toFixed(3)}): ${decision.approval.approvalId}`
              )
            }
            return {
              ok: false,
              data: {
                ok: false,
                code: 'SPEND_CONFIRMATION_REQUIRED',
                approvalId: decision.approval?.approvalId,
                estimate: decision.estimate,
                spentTodayUsd: decision.spentTodayUsd,
                remainingTodayUsd: decision.remainingTodayUsd,
                message: decision.message || 'Remote paid call requires spend confirmation.'
              }
            }
          }
        }
      }

      // #138 manage_agent_crew (desktop multi-agent crew desks, queue, inbox, memory, draft race & GPU mutex)
      if (toolName === 'manage_agent_crew') {
        const crew = getSharedAgentCrewManager()
        const memStore = getSharedCrewMemoryStore()
        const noteStore = getSharedDirectorNoteStore()
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list_desks'
        if (action === 'list_agents') {
          return { ok: true, data: { ok: true, action, mode: 'desktop', agents: crew.listAgents() } }
        }
        if (action === 'list_desks') {
          return {
            ok: true,
            data: { ok: true, action, mode: 'desktop', maxDesks: crew.maxActiveDesks, desks: crew.listDesks() }
          }
        }
        if (action === 'gpu_lock_status') {
          return { ok: true, data: { ok: true, action, mode: 'desktop', ...getSharedGpuSerialMutex().getSnapshot() } }
        }
        if (action === 'list_inbox') {
          const items = buildCrewInboxItems(crew.listDesks(), noteStore.list(), memStore.getSnapshot())
          return { ok: true, data: { ok: true, action, mode: 'desktop', count: items.length, items } }
        }
        if (action === 'get_memory') {
          return { ok: true, data: { ok: true, action, mode: 'desktop', memory: memStore.getSnapshot() } }
        }
        if (action === 'propose_memory') {
          try {
            const scope: CrewMemoryScope = args.scope === 'project' ? 'project' : 'global'
            const entry = typeof args.entry === 'string' ? args.entry : typeof args.content === 'string' ? args.content : ''
            const proposal = memStore.propose(scope, entry, {
              reason: typeof args.reason === 'string' ? args.reason : undefined,
              deskId: typeof args.desk_id === 'string' ? args.desk_id : undefined
            })
            return { ok: true, data: { ok: true, action, mode: 'desktop', proposal, memory: memStore.getSnapshot() } }
          } catch (err) {
            return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
          }
        }
        if (action === 'save_memory') {
          const scope: CrewMemoryScope = args.scope === 'project' ? 'project' : 'global'
          const content = typeof args.content === 'string' ? args.content : ''
          const memory = memStore.save(scope, content)
          return { ok: true, data: { ok: true, action, mode: 'desktop', memory } }
        }
        if (action === 'accept_memory') {
          const pid = typeof args.proposal_id === 'string' ? args.proposal_id.trim() : ''
          const r = memStore.acceptProposal(pid)
          return { ok: r.ok, data: { ok: r.ok, action, mode: 'desktop', memory: r.snapshot, error: r.error } }
        }
        if (action === 'reject_memory') {
          const pid = typeof args.proposal_id === 'string' ? args.proposal_id.trim() : ''
          const r = memStore.rejectProposal(pid)
          return { ok: r.ok, data: { ok: r.ok, action, mode: 'desktop', memory: r.snapshot, error: r.error } }
        }
        if (action === 'spawn_desk') {
          const r = await crew.spawnDesk({
            deskId: typeof args.desk_id === 'string' ? args.desk_id : undefined,
            title: typeof args.title === 'string' ? args.title : undefined,
            role: typeof args.role === 'string' ? (args.role as CrewRole) : undefined,
            agentId: typeof args.agent_id === 'string' ? args.agent_id : undefined,
            model: typeof args.model === 'string' ? args.model : undefined,
            isolationMode:
              args.isolation_mode === 'live' || args.isolation_mode === 'draft' ? args.isolation_mode : undefined,
            mcpGroups: typeof args.mcp_groups === 'string' ? args.mcp_groups : undefined
          })
          return { ok: r.ok, data: { ok: r.ok, action, mode: 'desktop', desk: r.desk, error: r.error } }
        }
        if (action === 'spawn_preset') {
          const presetRaw = typeof args.preset_id === 'string' ? args.preset_id.trim().toLowerCase() : 'h3_3desk_studio'
          const presetId: CrewPresetId = presetRaw === 'h3_4desk_race' ? 'h3_4desk_race' : 'h3_3desk_studio'
          const r = await crew.spawnPreset(presetId, {
            agentId: typeof args.agent_id === 'string' ? args.agent_id : undefined,
            model: typeof args.model === 'string' ? args.model : undefined
          })
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        const deskId = typeof args.desk_id === 'string' ? args.desk_id.trim() : ''
        if (action === 'compare_drafts') {
          const deskIdB = typeof args.desk_id_b === 'string' ? args.desk_id_b.trim() : undefined
          const cmp = await crew.compareDrafts(deskId || undefined, deskIdB)
          return { ok: cmp.ok, data: { action, mode: 'desktop', ...cmp } }
        }
        if (action === 'send_prompt') {
          const r = crew.sendPrompt(deskId, typeof args.prompt === 'string' ? args.prompt : '', '', {
            queueIfBusy: args.queue_if_busy !== false
          })
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        if (action === 'queue_prompt') {
          const r = crew.queuePrompt(deskId, typeof args.prompt === 'string' ? args.prompt : '')
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        if (action === 'remove_queued') {
          const qid = typeof args.queue_id === 'string' ? args.queue_id.trim() : ''
          const r = crew.removeQueuedPrompt(deskId, qid)
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        if (action === 'clear_queue') {
          const r = crew.clearQueue(deskId)
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        if (action === 'flush_queue') {
          const r = crew.flushQueue(deskId, { dryRun: args.dry_run === true })
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        if (action === 'cancel_desk') {
          const cancelled = crew.cancelDesk(deskId)
          return { ok: cancelled, data: { ok: cancelled, action, mode: 'desktop', deskId } }
        }
        if (action === 'resolve_needs_you' || action === 'reply_needs_you') {
          const replyText = typeof args.reply_text === 'string' ? args.reply_text : undefined
          const approved = args.approved === false ? false : true
          const r = crew.resolveNeedsYou(deskId, approved, replyText, '', {
            autoContinue: args.auto_continue === true || Boolean(replyText && replyText.trim())
          })
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        if (action === 'merge_draft') {
          const r = await crew.mergeDraft(deskId, {
            saveSnapshot: args.save_snapshot !== false,
            discardLoserDeskId: typeof args.discard_loser_desk_id === 'string' ? args.discard_loser_desk_id : undefined
          })
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        if (action === 'close_desk') {
          const r = await crew.closeDesk(deskId)
          return { ok: r.ok, data: { action, mode: 'desktop', ...r } }
        }
        return { ok: false, data: { ok: false, action, error: `Unsupported manage_agent_crew action: ${action}` } }
      }

      // #139 manage_director_notes (timestamped visual frame-markup/shot/diff review annotations)
      if (toolName === 'manage_director_notes') {
        const store = getSharedDirectorNoteStore()
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list'
        try {
          if (action === 'get_storage_dir') {
            return { ok: true, data: { ok: true, action, mode: 'desktop', storage: store.getStorageInfo() } }
          }
          if (action === 'set_storage_dir') {
            const storageDir = typeof args.storage_dir === 'string' ? args.storage_dir : ''
            const storage = store.setStorageDir(storageDir)
            return { ok: true, data: { ok: true, action, mode: 'desktop', storage } }
          }
          if (action === 'list') {
            const notes = store.list({
              deskId: typeof args.desk_id === 'string' && args.desk_id.trim() ? args.desk_id.trim() : undefined,
              status:
                args.status === 'open' || args.status === 'dispatched' || args.status === 'resolved'
                  ? (args.status as DirectorNoteStatus)
                  : undefined
            })
            return {
              ok: true,
              data: { ok: true, action, mode: 'desktop', count: notes.length, notes, storage: store.getStorageInfo() }
            }
          }
          if (action === 'add') {
            const note = store.add({
              anchorKind:
                args.anchor_kind === 'timeline_frame' || args.anchor_kind === 'shot_card' || args.anchor_kind === 'draft_diff'
                  ? (args.anchor_kind as DirectorNoteAnchorKind)
                  : 'timeline_frame',
              stage: typeof args.stage === 'string' ? args.stage : undefined,
              timecodeSec: typeof args.timecode_sec === 'number' ? args.timecode_sec : undefined,
              clipId: typeof args.clip_id === 'string' ? args.clip_id : undefined,
              track: typeof args.track === 'string' ? args.track : undefined,
              shotId: typeof args.shot_id === 'string' ? args.shot_id : undefined,
              takeId: typeof args.take_id === 'string' ? args.take_id : undefined,
              nodeId: typeof args.node_id === 'string' ? args.node_id : undefined,
              draftToken: typeof args.draft_token === 'string' ? args.draft_token : undefined,
              comment: typeof args.comment === 'string' ? args.comment : '',
              frameDataUrl: typeof args.frame_data_url === 'string' ? args.frame_data_url : undefined,
              annotations: Array.isArray(args.annotations) ? (args.annotations as DirectorAnnotationShape[]) : undefined,
              roi:
                args.roi && typeof args.roi === 'object' && !Array.isArray(args.roi)
                  ? (args.roi as NormalizedRoiBox)
                  : undefined,
              deskId: typeof args.desk_id === 'string' ? args.desk_id : undefined
            })
            return { ok: true, data: { ok: true, action, mode: 'desktop', note } }
          }
          if (action === 'update') {
            const noteId = typeof args.note_id === 'string' ? args.note_id.trim() : ''
            const note = store.update(noteId, {
              comment: typeof args.comment === 'string' ? args.comment : undefined,
              deskId: typeof args.desk_id === 'string' ? args.desk_id : undefined,
              status:
                args.status === 'open' || args.status === 'dispatched' || args.status === 'resolved'
                  ? (args.status as DirectorNoteStatus)
                  : undefined
            })
            return { ok: true, data: { ok: true, action, mode: 'desktop', note } }
          }
          if (action === 'remove') {
            const noteId = typeof args.note_id === 'string' ? args.note_id.trim() : ''
            const ok = store.remove(noteId)
            return { ok, data: { ok, action, mode: 'desktop', removed: ok ? noteId : '' } }
          }
          if (action === 'dispatch') {
            const ids = Array.isArray(args.note_ids)
              ? args.note_ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              : typeof args.note_id === 'string' && args.note_id.trim()
                ? [args.note_id.trim()]
                : undefined
            const deskId = typeof args.desk_id === 'string' ? args.desk_id.trim() : undefined
            const dispatched = store.markDispatched(ids, deskId)
            let promptText = ''
            if (dispatched.length > 0) {
              promptText = store.formatDispatchPrompt(dispatched)
              if (deskId) {
                getSharedAgentCrewManager().sendPrompt(deskId, promptText, '', { dryRun: false })
              }
            }
            return { ok: true, data: { ok: true, action, mode: 'desktop', count: dispatched.length, notes: dispatched, prompt: promptText } }
          }
          if (action === 'resolve') {
            const ids = Array.isArray(args.note_ids)
              ? args.note_ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              : undefined
            const single = typeof args.note_id === 'string' ? args.note_id.trim() : undefined
            const updated = store.resolve(ids, single)
            return { ok: true, data: { ok: true, action, mode: 'desktop', count: updated.length, notes: updated } }
          }
          if (action === 'clear_resolved') {
            const removed = store.clearResolved()
            return { ok: true, data: { ok: true, action, mode: 'desktop', removed } }
          }
          return { ok: false, data: { ok: false, action, error: `Unsupported manage_director_notes action: ${action}` } }
        } catch (err) {
          return { ok: false, data: { ok: false, action, error: err instanceof Error ? err.message : String(err) } }
        }
      }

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
            data: buildMcpAboutPayload(String(eng.version || MCP_SSOT_VERSION), eng, MCP_SSOT_TOOL_COUNT)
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

      // #33 export_status: default_dir & show_in_folder native desktop parity
      if (toolName === 'export_status') {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : ''
        if (action === 'default_dir') {
          const defDir = join(app.getPath('videos'), 'DirectCut')
          const normalized = defDir.replace(/\\/g, '/')
          return {
            ok: true,
            data: {
              ok: true,
              action: 'default_dir',
              mode: 'desktop',
              path: normalized,
              exists: existsSync(defDir)
            }
          }
        }
        if (action === 'show_in_folder') {
          const dryRun = args.dry_run === true
          if (dryRun) return null
          const queue = deps.getExportQueue()
          let targetPath = typeof args.path === 'string' ? args.path.trim() : ''
          const jobId = typeof args.job_id === 'string' ? args.job_id.trim() : ''
          if (!targetPath && queue) {
            const snap = queue.getSnapshot()
            const matched = jobId
              ? snap.find((j) => j.jobId.toLowerCase() === jobId.toLowerCase() && j.outputPath)
              : snap.find((j) => j.status === 'done' && j.outputPath) ?? snap.find((j) => Boolean(j.outputPath))
            if (matched?.outputPath) targetPath = matched.outputPath
          }
          if (!targetPath) return null // fallback to native exports_ history or clean error
          const resolved = resolve(targetPath)
          if (!existsSync(resolved)) {
            return {
              ok: false,
              data: { ok: false, action: 'show_in_folder', error: `Export file or folder not found: ${targetPath}` }
            }
          }
          const isDir = statSync(resolved).isDirectory()
          const openOs = args.open_os !== false
          let revealed = false
          if (openOs) {
            if (isDir) {
              const openErr = await shell.openPath(resolved)
              revealed = !openErr
            } else {
              revealed = queue ? queue.showInFolder(resolved) : (shell.showItemInFolder(resolved), true)
            }
          }
          return {
            ok: true,
            data: {
              ok: true,
              action: 'show_in_folder',
              mode: 'desktop',
              path: resolved.replace(/\\/g, '/'),
              parent_dir: (isDir ? resolved : dirname(resolved)).replace(/\\/g, '/'),
              is_dir: isDir,
              exists: true,
              revealed,
              dry_run: false
            }
          }
        }
      }

      // #66 model_manager: download queue management, async enqueue & open_folder native desktop parity
      if (toolName === 'model_manager') {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : ''
        const mgr = deps.getModelManager()
        if (mgr && action === 'list_downloads') {
          return {
            ok: true,
            data: {
              ok: true,
              action: 'list_downloads',
              mode: 'desktop',
              queue: mgr.getDownloadQueue()
            }
          }
        }
        if (mgr && action === 'pause_download') {
          const targetId =
            (typeof args.task_id === 'string' && args.task_id.trim()) ||
            (typeof args.model_id === 'string' && args.model_id.trim()) ||
            ''
          const res = mgr.pauseDownload(targetId || undefined)
          return {
            ok: res.ok,
            data: {
              ok: res.ok,
              action: 'pause_download',
              mode: 'desktop',
              task_id: targetId,
              paused: res.paused,
              queue: res.snapshot.queue
            }
          }
        }
        if (mgr && action === 'resume_download') {
          const targetId =
            (typeof args.task_id === 'string' && args.task_id.trim()) ||
            (typeof args.model_id === 'string' && args.model_id.trim()) ||
            ''
          const res = mgr.resumeDownload(targetId || undefined)
          return {
            ok: res.ok,
            data: {
              ok: res.ok,
              action: 'resume_download',
              mode: 'desktop',
              task_id: targetId,
              resumed: res.resumed,
              ...(res.error ? { error: res.error } : {}),
              queue: res.snapshot.queue
            }
          }
        }
        if (mgr && action === 'cancel_download') {
          const targetId =
            (typeof args.task_id === 'string' && args.task_id.trim()) ||
            (typeof args.model_id === 'string' && args.model_id.trim()) ||
            ''
          const canceled = targetId ? (mgr.cancelDownload(targetId) ? 1 : 0) : mgr.cancelAllDownloads()
          return {
            ok: true,
            data: {
              ok: true,
              action: 'cancel_download',
              mode: 'desktop',
              task_id: targetId,
              canceled,
              queue: mgr.getDownloadQueue()
            }
          }
        }
        if (mgr && action === 'clear_downloads') {
          const res = mgr.clearFinishedDownloads()
          return {
            ok: res.ok,
            data: {
              ok: res.ok,
              action: 'clear_downloads',
              mode: 'desktop',
              cleared: res.cleared,
              queue: res.snapshot.queue
            }
          }
        }
        if (mgr && (action === 'download' || action === 'download_bundle') && args.async_enqueue === true) {
          const modelId = typeof args.model_id === 'string' ? args.model_id.trim() : ''
          if (!modelId) {
            return {
              ok: false,
              data: { ok: false, action, mode: 'desktop', error: 'model_id is required for async download.' }
            }
          }
          const res = mgr.enqueueDownload(modelId)
          return {
            ok: res.ok,
            data: {
              ok: res.ok,
              action,
              mode: 'desktop',
              model_id: modelId,
              task_ids: res.taskIds,
              ...(res.error ? { error: res.error } : {}),
              queue: res.snapshot.queue
            }
          }
        }
        if (action === 'open_folder') {
          const dryRun = args.dry_run === true
          if (dryRun) return null
          const dir = resolveModelsDir()
          mkdirSync(dir, { recursive: true })
          const openOs = args.open_os !== false
          const mgr = deps.getModelManager()
          let opened = false
          if (openOs) {
            opened = mgr ? mgr.openModelsFolder() : !(await shell.openPath(dir))
          }
          return {
            ok: true,
            data: {
              ok: true,
              action: 'open_folder',
              mode: 'desktop',
              models_dir: dir.replace(/\\/g, '/'),
              exists: existsSync(dir),
              opened,
              dry_run: false
            }
          }
        }
      }

      // #54 set_ui_state: OS GUI parity actions (clipboard_text, reveal_path, 12 native Electron dialogs)
      if (toolName === 'set_ui_state') {
        const hasClipboard = typeof args.clipboard_text === 'string'
        const hasReveal = typeof args.reveal_path === 'string'
        const hasDialog = typeof args.dialog === 'string'
        const dryRun = args.dry_run === true
        if ((hasClipboard || hasReveal || hasDialog) && !dryRun) {
          const osKeys = new Set([
            'clipboard_text',
            'reveal_path',
            'dialog',
            'dialog_default_path',
            'dialog_title',
            'open_os',
            'dry_run'
          ])
          const uiPatch: Record<string, unknown> = {}
          for (const [k, v] of Object.entries(args)) {
            if (!osKeys.has(k)) uiPatch[k] = v
          }
          if (Object.keys(uiPatch).length > 0) {
            deps.onUiStatePatched(uiPatch)
            try {
              getNativeAddon()?.syncUiState?.(JSON.stringify(uiPatch))
            } catch {
              // ignore optional native sync error
            }
          }

          const osActions: Record<string, unknown> = {}

          if (hasClipboard) {
            const ctext = String(args.clipboard_text)
            clipboard.writeText(ctext)
            osActions.clipboard = {
              ok: true,
              mode: 'desktop',
              dry_run: false,
              written: true,
              bytes: Buffer.byteLength(ctext, 'utf8')
            }
          }

          if (hasReveal) {
            const rp = String(args.reveal_path).trim()
            if (!rp) {
              return { ok: false, data: { ok: false, error: 'reveal_path must be a non-empty local path.' } }
            }
            const resolved = resolve(rp)
            if (!existsSync(resolved)) {
              return { ok: false, data: { ok: false, error: `Path not found for reveal_path: ${rp}` } }
            }
            const isDir = statSync(resolved).isDirectory()
            const openOs = args.open_os !== false
            let revealed = false
            if (openOs) {
              if (isDir) {
                const openErr = await shell.openPath(resolved)
                revealed = !openErr
              } else {
                shell.showItemInFolder(resolved)
                revealed = true
              }
            }
            osActions.reveal = {
              ok: true,
              mode: 'desktop',
              path: resolved.replace(/\\/g, '/'),
              parent_dir: (isDir ? resolved : dirname(resolved)).replace(/\\/g, '/'),
              is_dir: isDir,
              exists: true,
              revealed,
              dry_run: false
            }
          }

          if (hasDialog) {
            const dlg = String(args.dialog).trim().toLowerCase()
            const defaultPath =
              typeof args.dialog_default_path === 'string' && args.dialog_default_path.trim()
                ? args.dialog_default_path.trim()
                : undefined
            const customTitle =
              typeof args.dialog_title === 'string' && args.dialog_title.trim()
                ? args.dialog_title.trim()
                : undefined
            const win = deps.getMainWindow()
            const parentWin = win && !win.isDestroyed() ? win : undefined

            const libExts =
              process.platform === 'win32' ? ['dll'] : process.platform === 'darwin' ? ['dylib'] : ['so']
            const exeExts = process.platform === 'win32' ? ['exe', 'cmd', 'bat'] : ['*']

            const showOpen = async (opts: OpenDialogOptions): Promise<{ canceled: boolean; paths: string[] }> => {
              const res = parentWin ? await dialog.showOpenDialog(parentWin, opts) : await dialog.showOpenDialog(opts)
              return {
                canceled: res.canceled,
                paths: res.canceled ? [] : res.filePaths.map((p) => p.replace(/\\/g, '/'))
              }
            }
            const showSave = async (opts: SaveDialogOptions): Promise<{ canceled: boolean; paths: string[] }> => {
              const res = parentWin ? await dialog.showSaveDialog(parentWin, opts) : await dialog.showSaveDialog(opts)
              const fp = !res.canceled && res.filePath ? res.filePath.replace(/\\/g, '/') : ''
              return { canceled: res.canceled || !fp, paths: fp ? [fp] : [] }
            }

            let dlgRes: { canceled: boolean; paths: string[] } | null = null
            switch (dlg) {
              case 'open_project':
                dlgRes = await showOpen({
                  title: customTitle || 'Open DirectCut Project',
                  defaultPath,
                  filters: [{ name: 'DirectCut / Room Project', extensions: ['dcut', 'room', 'cutplay'] }],
                  properties: ['openFile']
                })
                break
              case 'save_project':
                dlgRes = await showSave({
                  title: customTitle || 'Save DirectCut Project',
                  defaultPath: defaultPath || 'Untitled.dcut',
                  filters: [
                    { name: 'DirectCut Project (.dcut)', extensions: ['dcut'] },
                    { name: 'Room Project (.room)', extensions: ['room'] }
                  ]
                })
                break
              case 'import_media':
                dlgRes = await showOpen({
                  title: customTitle || 'Import Media',
                  defaultPath,
                  filters: [
                    {
                      name: 'Media Files',
                      extensions: [
                        'mp4', 'mov', 'mkv', 'webm', 'avi', 'mxf', 'ts', 'mts', 'm2ts',
                        'wav', 'mp3', 'aac', 'm4a', 'flac', 'ogg', 'opus',
                        'png', 'jpg', 'jpeg', 'webp'
                      ]
                    }
                  ],
                  properties: ['openFile', 'multiSelections']
                })
                break
              case 'pick_cube':
                dlgRes = await showOpen({
                  title: customTitle || 'Import 3D LUT (.cube)',
                  defaultPath,
                  filters: [{ name: '3D LUT', extensions: ['cube'] }],
                  properties: ['openFile']
                })
                break
              case 'import_captions':
                dlgRes = await showOpen({
                  title: customTitle || 'Import Captions (.srt / .vtt)',
                  defaultPath,
                  filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt'] }],
                  properties: ['openFile']
                })
                break
              case 'export_captions':
                dlgRes = await showSave({
                  title: customTitle || 'Export Captions',
                  defaultPath: defaultPath || 'captions.srt',
                  filters: [
                    { name: 'SubRip (.srt)', extensions: ['srt'] },
                    { name: 'WebVTT (.vtt)', extensions: ['vtt'] }
                  ]
                })
                break
              case 'pick_watch_dir':
                dlgRes = await showOpen({
                  title: customTitle || 'Mount Local Media Folder (Watch Folder)',
                  defaultPath,
                  properties: ['openDirectory']
                })
                break
              case 'pick_export_dir':
                dlgRes = await showOpen({
                  title: customTitle || 'Select Export Folder',
                  defaultPath: defaultPath || join(app.getPath('videos'), 'DirectCut'),
                  properties: ['openDirectory', 'createDirectory']
                })
                break
              case 'pick_whisper_bin':
                dlgRes = await showOpen({
                  title: customTitle || 'Select whisper.cpp CLI Executable',
                  defaultPath,
                  filters: [{ name: 'Executable', extensions: exeExts }],
                  properties: ['openFile']
                })
                break
              case 'pick_whisper_model':
                dlgRes = await showOpen({
                  title: customTitle || 'Select Local AI Model (.bin / .gguf / .onnx)',
                  defaultPath,
                  filters: [{ name: 'AI Model', extensions: ['bin', 'gguf', 'onnx'] }],
                  properties: ['openFile']
                })
                break
              case 'pick_onnx_runtime':
                dlgRes = await showOpen({
                  title: customTitle || 'Select ONNX Runtime Shared Library',
                  defaultPath,
                  filters: [{ name: 'ONNX Runtime Library', extensions: libExts }],
                  properties: ['openFile']
                })
                break
              case 'pick_sherpa_runtime':
                dlgRes = await showOpen({
                  title: customTitle || 'Select sherpa-onnx C-API Shared Library',
                  defaultPath,
                  filters: [{ name: 'sherpa-onnx Library', extensions: libExts }],
                  properties: ['openFile']
                })
                break
              default:
                return {
                  ok: false,
                  data: {
                    ok: false,
                    error:
                      'dialog is open_project, save_project, import_media, pick_cube, import_captions, export_captions, pick_watch_dir, pick_export_dir, pick_whisper_bin, pick_whisper_model, pick_onnx_runtime or pick_sherpa_runtime.'
                  }
                }
            }

            osActions.dialog = {
              ok: true,
              mode: 'desktop',
              dialog: dlg,
              dry_run: false,
              canceled: dlgRes.canceled,
              paths: dlgRes.paths,
              path: dlgRes.paths[0] ?? ''
            }
          }

          return {
            ok: true,
            data: {
              ok: true,
              mode: 'desktop',
              applied: uiPatch,
              os_actions: osActions
            }
          }
        }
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

      // v2.3.0 Best-effort local render timing sample collection for ETA predictor
      if (
        !nativeIsError &&
        !isDraft &&
        (toolName === 'render_shot_draft' ||
          toolName === 'refine_shot' ||
          toolName === 'upscale_media' ||
          toolName === 'generate_asset_image')
      ) {
        const takeObj = base.take && typeof base.take === 'object' ? (base.take as Record<string, unknown>) : null
        const wallSec = Number(takeObj?.wallSec ?? base.wallSec ?? base.wall_sec ?? 0)
        if (Number.isFinite(wallSec) && wallSec > 0) {
          try {
            const w = Number(takeObj?.width ?? base.width ?? 0)
            const h = Number(takeObj?.height ?? base.height ?? 0)
            const mp = w > 0 && h > 0 ? Math.max(0.1, (w * h) / 1_000_000) : (toolName === 'generate_asset_image' ? 1.0 : 0.5)
            const frames = toolName === 'generate_asset_image' ? 1 : Number(takeObj?.frames ?? base.frames ?? 73)
            const steps = toolName === 'generate_asset_image' ? 8 : 4
            getSharedRenderEtaPredictor().recordSample({
              kind: toolName === 'generate_asset_image' ? 'image' : (toolName === 'upscale_media' ? 'upscale' : 'video'),
              mode: typeof args.mode === 'string' ? args.mode : toolName,
              megapixels: mp,
              frames,
              steps,
              takes: 1,
              wallSec,
              workUnits: Math.max(0.1, mp * Math.max(1, frames) * steps)
            })
          } catch {
            // non-blocking ETA sampling
          }
        }
        return null
      }

      // #135 manage_engine(status) & legacy alias get_hardware_and_tela_status: merge Desktop TelaEngineManager snapshot into C++ StudioMcpEngine payload
      if (
        toolName === 'get_hardware_and_tela_status' ||
        (toolName === 'manage_engine' &&
          (typeof args.action !== 'string' || args.action.trim().toLowerCase() === 'status'))
      ) {
        const telaMgr = deps.getTelaEngineManager?.() ?? null
        if (!telaMgr) return null
        const merged = mergeTelaStatusSnapshot(toolName, base, telaMgr)
        return { data: merged, ...(nativeIsError && !base.error ? { clearError: true } : {}) }
      }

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
        if (action === 'all') base.gpu_live = await queryGpuLiveMetrics()
        base.renderer_preview_backend = rendererPreviewBackend
        return { data: base }
      }

      // #30 export_status: fuse DesktopExportQueue with headless native export jobs
      if (toolName === 'export_status') {
        const queue = deps.getExportQueue()
        if (!queue) return null
        const action = typeof args.action === 'string' ? args.action : args.job_id ? 'status' : 'list'
        if (action === 'default_dir' || action === 'show_in_folder') return null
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
