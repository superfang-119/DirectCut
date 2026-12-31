// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  CrewDeskSession,
  CrewDraftComparisonResult,
  CrewPresetId,
  CrewSpawnDeskOptions,
  CrewStateSnapshot,
  DirectorNote,
  DirectorNoteInput,
  DirectorNoteStatus,
  GpuLockSnapshot
} from '../shared/agentCrewTypes'
import type {
  DownloadProgressEvent,
  GpuHardwareProfile,
  ModelQuantVariant
} from '../shared/telaEngineTypes'
import type {
  ExplainedFailure,
  RenderEtaRequest,
  RenderEtaResult,
  SpendApproveResult,
  SpendDeskSnapshot,
  SpendPendingApproval,
  SpendPolicy
} from '../shared/spendDeskTypes'
import type { FailureExplainLang } from '../shared/renderFailureExplainer'
import type {
  AgentDownloadConfirmationRequest,
  DirectCutTelaApi,
  StudioByoaStreamEvent,
  TelaConfigPatch,
  TelaDownloadPacksRequest,
  TelaImportCustomModelRequest,
  TelaInstallVersionRequest
} from '../shared/telaIpcTypes'
import type { DirectCutMusicApi, Yue2ConfigPatch } from '../shared/musicStudioTypes'

const telaApi: DirectCutTelaApi = {
  getStatus: (gpu?: GpuHardwareProfile) => ipcRenderer.invoke('tela:get-status', gpu),
  getCatalog: () => ipcRenderer.invoke('tela:get-catalog'),
  listVersions: (opts?: { refreshRemote?: boolean }) => ipcRenderer.invoke('tela:list-versions', opts),
  installVersion: (opts?: TelaInstallVersionRequest) => ipcRenderer.invoke('tela:install-version', opts),
  activateVersion: (idOrTag: string) => ipcRenderer.invoke('tela:activate-version', idOrTag),
  uninstallVersion: (id: string) => ipcRenderer.invoke('tela:uninstall-version', id),
  adoptExe: (exePath?: string, opts?: { versionHint?: string; activate?: boolean; notes?: string }) =>
    ipcRenderer.invoke('tela:adopt-exe', exePath, opts),
  adoptModelDir: (dirPath?: string, opts?: { asPrimary?: boolean; verifySha256InBackground?: boolean }) =>
    ipcRenderer.invoke('tela:adopt-model-dir', dirPath, opts),
  adoptRootDir: (rootDir?: string) => ipcRenderer.invoke('tela:adopt-root-dir', rootDir),
  onConfigChanged: (cb: (status: import('../shared/telaEngineTypes').EngineStatusSnapshot) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: import('../shared/telaEngineTypes').EngineStatusSnapshot) => cb(payload)
    ipcRenderer.on('tela:config-changed', fn)
    return () => ipcRenderer.removeListener('tela:config-changed', fn)
  },
  listPacks: (opts?: { quantVariant?: ModelQuantVariant; gpu?: GpuHardwareProfile }) =>
    ipcRenderer.invoke('tela:list-packs', opts),
  downloadPacks: (req: TelaDownloadPacksRequest) => ipcRenderer.invoke('tela:download-packs', req),
  pauseDownload: (id?: string) => ipcRenderer.invoke('tela:pause-download', id),
  resumeDownload: (id?: string) => ipcRenderer.invoke('tela:resume-download', id),
  cancelDownload: (id?: string) => ipcRenderer.invoke('tela:cancel-download', id),
  clearFinishedDownloads: () => ipcRenderer.invoke('tela:clear-finished-downloads'),
  removeDownload: (id: string) => ipcRenderer.invoke('tela:remove-download', id),
  inspectDeletePackImpact: (packId: string) => ipcRenderer.invoke('tela:inspect-delete-pack-impact', packId),
  deletePack: (packId: string, opts?: { deleteDiskFiles?: boolean }) =>
    ipcRenderer.invoke('tela:delete-pack', packId, opts),
  importCustomModel: (req: TelaImportCustomModelRequest) => ipcRenderer.invoke('tela:import-custom-model', req),
  acceptLicense: (licenseId: string, meta?: { repo?: string; url?: string; version?: string }) =>
    ipcRenderer.invoke('tela:accept-license', licenseId, meta),
  setConfig: (patch: TelaConfigPatch) => ipcRenderer.invoke('tela:set-config', patch),
  refreshCatalog: () => ipcRenderer.invoke('tela:refresh-catalog'),
  pickDirectory: (title?: string) => ipcRenderer.invoke('tela:pick-directory', title),
  pickFile: (opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) =>
    ipcRenderer.invoke('tela:pick-file', opts),
  respondAgentConfirmation: (confirmationId: string, approved: boolean, acceptedLicenseIds?: string[]) =>
    ipcRenderer.invoke('tela:respond-agent-confirmation', confirmationId, approved, acceptedLicenseIds),
  onProgress: (cb: (ev: DownloadProgressEvent) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: DownloadProgressEvent): void => cb(payload)
    ipcRenderer.on('tela:progress', fn)
    return () => ipcRenderer.removeListener('tela:progress', fn)
  },
  onConfirmationRequired: (cb: (req: AgentDownloadConfirmationRequest) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: AgentDownloadConfirmationRequest): void => cb(payload)
    ipcRenderer.on('engine:confirmation-required', fn)
    return () => ipcRenderer.removeListener('engine:confirmation-required', fn)
  }
}

const envEditOnlyRaw = String(process.env.DIRECTCUT_EDIT_ONLY || process.env.OPENEDITROOM_EDIT_ONLY || '')
  .trim()
  .toLowerCase()
const initialEditOnlyMode =
  envEditOnlyRaw === '1' || envEditOnlyRaw === 'true' || envEditOnlyRaw === 'yes' || envEditOnlyRaw === 'on'

const api = {
  initialEditOnlyMode,
  getEngineStatus: () => ipcRenderer.invoke('engine:status'),
  openImportDialog: () => ipcRenderer.invoke('media:import-dialog'),
  getSampleMediaPaths: () => ipcRenderer.invoke('media:sample-files'),
  probeMedia: (filePath: string) => ipcRenderer.invoke('media:probe', filePath),
  probeMediaBatch: (filePaths: string[]) => ipcRenderer.invoke('media:probe-batch', filePaths),
  renderThumbnail: (filePath: string, timeSec = 0.5, maxEdge = 320) =>
    ipcRenderer.invoke('media:thumbnail', filePath, timeSec, maxEdge),
  renderThumbnailJpeg: (filePath: string, timeSec = 0.5, maxEdge = 240) =>
    ipcRenderer.invoke('media:thumbnail-jpeg', filePath, timeSec, maxEdge),
  renderAssetFrame: (filePath: string, timeSec: number, width: number, height: number) =>
    ipcRenderer.invoke('media:render-asset-frame', filePath, timeSec, width, height),
  extractFilmstrip: (filePath: string, timesSec: number[], maxEdge = 160, gradeJson?: string) =>
    ipcRenderer.invoke('media:extract-filmstrip', filePath, timesSec, maxEdge, gradeJson),
  checkFilesExist: (paths: string[]) => ipcRenderer.invoke('media:check-exists', paths),
  fileExists: (filePath: string) => ipcRenderer.invoke('fs:file-exists', filePath),
  statFiles: (paths: string[]) => ipcRenderer.invoke('fs:stat-files', paths),
  scanMediaPaths: (paths: string[]) => ipcRenderer.invoke('media:scan-paths', paths),
  pickExportDir: (defaultDir?: string) => ipcRenderer.invoke('export:pick-dir', defaultDir),
  getCapcutCryptoConfig: () => ipcRenderer.invoke('capcut-crypto:get-config'),
  saveCapcutCryptoConfig: (patch: { engineDir?: string; adapterPath?: string }) =>
    ipcRenderer.invoke('capcut-crypto:save-config', patch),
  pickCapcutEngineDir: (defaultDir?: string) => ipcRenderer.invoke('capcut-crypto:pick-engine-dir', defaultDir),
  getDefaultExportDir: () => ipcRenderer.invoke('export:default-dir'),
  readTranscripts: (assetPaths: string[], projectFilePath?: string) =>
    ipcRenderer.invoke('captions:read-transcripts', assetPaths, projectFilePath),
  showMediaInFolder: (filePath: string) => ipcRenderer.invoke('media:show-in-folder', filePath),
  openPath: (targetPath: string) => ipcRenderer.invoke('studio:open-path', targetPath),
  listSystemFonts: () => ipcRenderer.invoke('system:list-fonts'),
  extractWaveform: (filePath: string, peaksPerSec = 50, reversed = false) =>
    ipcRenderer.invoke('media:waveform', filePath, peaksPerSec, reversed),
  setWindowFullscreen: (flag: boolean) => ipcRenderer.invoke('window:set-fullscreen', flag),
  isWindowFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  syncProject: (roomJson: string, title?: string, filePath?: string, onlyIfPristine?: boolean) =>
    ipcRenderer.invoke('project:sync', roomJson, title, filePath, onlyIfPristine),
  renderFrame: (timeSec: number, width: number, height: number) =>
    ipcRenderer.invoke('project:render-frame', timeSec, width, height),
  getPreviewTransportStats: () => ipcRenderer.invoke('preview:transport-stats'),
  reportPreviewBackend: (backend: 'webgl2-pbo' | 'webgl2' | '2d') =>
    ipcRenderer.invoke('preview:report-backend', backend),
  audioControl: (cmd: string, ...args: unknown[]) => ipcRenderer.invoke('audio:control', cmd, ...args),
  getAudioMeters: () => ipcRenderer.invoke('audio:meters'),
  getEnhanceProgress: (assetId?: string) => ipcRenderer.invoke('ai:enhance-progress', assetId),
  openRoomDialog: (reportOnly?: boolean) => ipcRenderer.invoke('project:open-dialog', reportOnly),
  readRoomFile: (filePath: string, reportOnly?: boolean) => ipcRenderer.invoke('project:read-file', filePath, reportOnly),
  consumePendingExternalFiles: () => ipcRenderer.invoke('project:consume-external-files'),
  setDirtyState: (state: { hasDirty: boolean; dirtyTitles: string[] }) =>
    ipcRenderer.invoke('project:set-dirty-state', state),
  respondSaveAllBeforeQuit: (ok: boolean) => ipcRenderer.invoke('project:save-all-response', ok),
  saveRecoverySnapshot: (tabId: string, title: string, roomJson: string) =>
    ipcRenderer.invoke('recovery:save', tabId, title, roomJson),
  deleteRecoverySnapshot: (tabId: string) => ipcRenderer.invoke('recovery:delete', tabId),
  listRecoverySnapshots: () => ipcRenderer.invoke('recovery:list'),
  clearAllRecoverySnapshots: () => ipcRenderer.invoke('recovery:clear-all'),
  saveRoomDialog: (roomJson: string, suggestedName: string, revision?: number) =>
    ipcRenderer.invoke('project:save-dialog', roomJson, suggestedName, revision),
  saveRoomSilent: (filePath: string, roomJson: string, revision?: number) =>
    ipcRenderer.invoke('project:save-silent', filePath, roomJson, revision),
  exportProject: (
    roomJson: string,
    opts: {
      format: 'mp4' | 'mov' | 'wav'
      codec: 'h264' | 'hevc' | 'hevc10' | 'av1' | 'av1_10bit' | 'prores422hq' | 'prores4444'
      colorSpace?: 'sdr' | 'hlg' | 'pq'
      width: number
      height: number
      fps?: number
      rangeOnly: boolean
      suggestedName: string
      targetLufs?: number | null
      reframeX?: number
      reframeY?: number
      upscaleFsr1?: boolean
      quality?: 'high' | 'web'
      noAudio?: boolean
      outputPath?: string
    }
  ) => ipcRenderer.invoke('project:export', roomJson, opts),
  enqueueExport: (
    roomJson: string,
    opts: {
      format: 'mp4' | 'mov' | 'wav'
      codec: 'h264' | 'hevc' | 'hevc10' | 'av1' | 'av1_10bit' | 'prores422hq' | 'prores4444'
      colorSpace?: 'sdr' | 'hlg' | 'pq'
      width: number
      height: number
      fps?: number
      rangeOnly: boolean
      suggestedName: string
      targetLufs?: number | null
      reframeX?: number
      reframeY?: number
      upscaleFsr1?: boolean
      quality?: 'high' | 'web'
      noAudio?: boolean
      outputPath?: string
    }
  ) => ipcRenderer.invoke('export:enqueue', roomJson, opts),
  getExportQueue: () => ipcRenderer.invoke('export:queue-list'),
  cancelExportJob: (jobId: string) => ipcRenderer.invoke('export:cancel', jobId),
  clearFinishedExports: () => ipcRenderer.invoke('export:clear-finished'),
  showExportInFolder: (filePath: string) => ipcRenderer.invoke('export:show-in-folder', filePath),
  exportFcpxml: (roomJson: string, title: string, suggestedName: string) =>
    ipcRenderer.invoke('project:export-fcpxml', roomJson, title, suggestedName),
  openCubeDialog: () => ipcRenderer.invoke('color:pick-cube-dialog'),
  computeHistogram64: (timeSec: number) => ipcRenderer.invoke('color:histogram64', timeSec),
  getBuiltInLooks: () => ipcRenderer.invoke('color:builtin-looks'),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),

  // Phase 2+: Full-Software 56-Tool MCP Platform & Local AI Analysis
  getMcpStatus: () => ipcRenderer.invoke('mcp:status'),
  setMcpEnabled: (enabled: boolean) => ipcRenderer.invoke('mcp:set-enabled', enabled),
  setMcpEditOnlyMode: (enabled: boolean) => ipcRenderer.invoke('mcp:set-edit-only-mode', enabled),
  syncUiState: (uiState: Record<string, unknown>) => ipcRenderer.invoke('mcp:sync-ui-state', uiState),
  getAgentClients: () => ipcRenderer.invoke('mcp:agents-status'),
  connectAgentClient: (id: 'claudeCode' | 'codex' | 'claudeDesktop') =>
    ipcRenderer.invoke('mcp:connect-agent', id),
  disconnectAgentClient: (id: 'claudeCode' | 'codex' | 'claudeDesktop') =>
    ipcRenderer.invoke('mcp:disconnect-agent', id),
  getCliPath: () => ipcRenderer.invoke('mcp:cli-path'),
  copyText: (text: string) => ipcRenderer.invoke('clipboard:write', text),
  analyzeMedia: (filePath: string, kind: string) => ipcRenderer.invoke('ai:analyze-media', filePath, kind),
  autoEdit: () => ipcRenderer.invoke('ai:auto-edit'),
  searchMedia: (shows: string, said: string) => ipcRenderer.invoke('ai:search-media', shows, said),
  removeSilences: (opts: {
    clipId?: string
    track?: string
    thresholdDb?: number
    minSilenceSec?: number
    paddingSec?: number
    dryRun?: boolean
  }) => ipcRenderer.invoke('ai:remove-silences', opts),
  importCaptionsDialog: (roomJson: string, replace = true) =>
    ipcRenderer.invoke('captions:import-dialog', roomJson, replace),
  exportCaptionsDialog: (roomJson: string, format: 'srt' | 'vtt', suggestedName: string) =>
    ipcRenderer.invoke('captions:export-dialog', roomJson, format, suggestedName),
  runProjectHealthCheck: (
    roomJson: string,
    opts?: {
      auto_fix?: boolean
      fix_codes?: string[]
      prune_unused_media?: boolean
      check_loudness?: boolean
    }
  ) => ipcRenderer.invoke('project:health-check', roomJson, opts),
  relinkMediaFileDialog: (assetId: string) => ipcRenderer.invoke('media:relink-file-dialog', assetId),
  relinkMediaDirDialog: () => ipcRenderer.invoke('media:relink-dir-dialog'),
  transcribeMedia: (
    roomJson: string,
    opts?: {
      assetId?: string
      language?: string
      whisperBin?: string
      modelPath?: string
      force?: boolean
      vadFallback?: boolean
      applyToCaptions?: boolean
      maxCharsPerLine?: number
      replaceExisting?: boolean
      oneClickStyled?: boolean
      preset?: string
    }
  ) => ipcRenderer.invoke('ai:transcribe-media', roomJson, opts),
  pickAudioRefFile: () => ipcRenderer.invoke('audio:pick-ref-file'),
  readAudioPreviewDataUrl: (filePath: string) => ipcRenderer.invoke('audio:read-preview-data-url', filePath),
  pickSettingsFile: (kind: 'whisperBin' | 'whisperModel') =>
    ipcRenderer.invoke('settings:pick-file-dialog', kind),

  onMcpProjectUpdated: (cb: (roomJson: string) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, roomJson: string): void => cb(roomJson)
    ipcRenderer.on('mcp:project-updated', fn)
    return () => ipcRenderer.removeListener('mcp:project-updated', fn)
  },
  onMcpPlayback: (cb: (payload: { action: string; time: number }) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: { action: string; time: number }): void => cb(payload)
    ipcRenderer.on('mcp:playback', fn)
    return () => ipcRenderer.removeListener('mcp:playback', fn)
  },
  onMcpStatusChanged: (cb: (status: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, status: unknown): void => cb(status)
    ipcRenderer.on('mcp:status-changed', fn)
    return () => ipcRenderer.removeListener('mcp:status-changed', fn)
  },
  onMcpUiPatched: (cb: (patch: Record<string, unknown>) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, patch: Record<string, unknown>): void => cb(patch)
    ipcRenderer.on('mcp:ui-patched', fn)
    return () => ipcRenderer.removeListener('mcp:ui-patched', fn)
  },
  onMcpDesktopRequest: (cb: (req: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, req: unknown): void => cb(req)
    ipcRenderer.on('mcp:desktop-request', fn)
    return () => ipcRenderer.removeListener('mcp:desktop-request', fn)
  },
  respondMcpDesktopRequest: (resp: { requestId: string; ok: boolean; data?: Record<string, unknown>; error?: string }) =>
    ipcRenderer.invoke('mcp:desktop-response', resp),
  onMcpProjectMeta: (cb: (meta: { title: string; filePath: string }) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, meta: { title: string; filePath: string }): void => cb(meta)
    ipcRenderer.on('mcp:project-meta', fn)
    return () => ipcRenderer.removeListener('mcp:project-meta', fn)
  },
  onSwarmEvent: (cb: (ev: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, ev: unknown): void => cb(ev)
    ipcRenderer.on('mcp:swarm-event', fn)
    return () => ipcRenderer.removeListener('mcp:swarm-event', fn)
  },
  onMagicStage: (cb: (ev: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, ev: unknown): void => cb(ev)
    ipcRenderer.on('mcp:magic-stage', fn)
    return () => ipcRenderer.removeListener('mcp:magic-stage', fn)
  },
  onExportQueueUpdated: (cb: (jobs: unknown[]) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, jobs: unknown[]): void => cb(jobs)
    ipcRenderer.on('export:queue-updated', fn)
    return () => ipcRenderer.removeListener('export:queue-updated', fn)
  },
  onOpenExternalFile: (cb: (filePath: string) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, filePath: string): void => cb(filePath)
    ipcRenderer.on('project:open-external-file', fn)
    return () => ipcRenderer.removeListener('project:open-external-file', fn)
  },
  consumeStartupActions: () => ipcRenderer.invoke('app:consume-startup-actions'),
  reportScrubTest: (report: {
    ok: boolean
    backend: string
    framesRendered: number
    avgFrameMs: number
    preloadHits: number
    durationSec: number
    error?: string
  }) => ipcRenderer.invoke('app:report-scrub-test', report),
  onStartupAction: (cb: (payload: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: unknown): void => cb(payload)
    ipcRenderer.on('app:startup-action', fn)
    return () => ipcRenderer.removeListener('app:startup-action', fn)
  },
  onRequestSaveAllBeforeQuit: (cb: () => void) => {
    const fn = (): void => cb()
    ipcRenderer.on('project:request-save-all-before-quit', fn)
    return () => ipcRenderer.removeListener('project:request-save-all-before-quit', fn)
  },
  onWindowFullscreenChanged: (cb: (isFullscreen: boolean) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, flag: boolean): void => cb(Boolean(flag))
    ipcRenderer.on('window:fullscreen-changed', fn)
    return () => ipcRenderer.removeListener('window:fullscreen-changed', fn)
  },
  onMenuAction: (cb: (ev: { action: string; payload?: unknown }) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: { action: string; payload?: unknown }): void => cb(payload)
    ipcRenderer.on('menu:action', fn)
    return () => ipcRenderer.removeListener('menu:action', fn)
  },
  getUpdaterStatus: () => ipcRenderer.invoke('updater:status'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  setUpdaterAutoCheck: (enabled: boolean) => ipcRenderer.invoke('updater:set-auto-check', enabled),
  showAboutDialog: () => ipcRenderer.invoke('help:about'),
  onUpdaterStatus: (cb: (status: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, status: unknown): void => cb(status)
    ipcRenderer.on('updater:status', fn)
    return () => ipcRenderer.removeListener('updater:status', fn)
  },

  // Phase 4: Magic AI Orchestrator & Draft Sandbox
  getMagicConfig: () => ipcRenderer.invoke('magic:get-config'),
  setMagicConfig: (patch: Record<string, unknown>) => ipcRenderer.invoke('magic:set-config', patch),
  getAppPrefs: () => ipcRenderer.invoke('settings:get-prefs'),
  setAppPrefs: (patch: {
    language?: string
    theme?: string
    whisperBin?: string
    whisperModel?: string
    timeStyle?: 'timecode' | 'seconds'
    autoSave?: boolean
    hideMagic?: boolean
    editOnlyMode?: boolean
    recentFiles?: string[]
    lastExportDir?: string
  }) => ipcRenderer.invoke('settings:set-prefs', patch),
  detectLocalModels: () => ipcRenderer.invoke('magic:detect-models'),
  getGpuTelemetry: () => ipcRenderer.invoke('gpu:get-live-metrics'),
  launchMagicLogin: (provider: 'claude-cli' | 'codex-cli') => ipcRenderer.invoke('magic:launch-login', provider),
  runMagic: (req: {
    prompt: string
    playhead: number
    selectedClipId?: string
    previewInDraft?: boolean
    effort?: 'low' | 'medium' | 'high'
  }) => ipcRenderer.invoke('magic:run', req),
  abortMagic: () => ipcRenderer.invoke('magic:abort'),
  commitMagicDraft: (token: string, skipShow = false) => ipcRenderer.invoke('magic:commit-draft', token, skipShow),
  discardMagicDraft: (token: string) => ipcRenderer.invoke('magic:discard-draft', token),

  // v1.5.0: In-App Local Model Manager (shared <ai_cache_root>/Models/registry.json)
  listModels: () => ipcRenderer.invoke('models:list'),
  getModelDownloadQueue: () => ipcRenderer.invoke('models:queue'),
  downloadModel: (id: string) => ipcRenderer.invoke('models:download', id),
  pauseModelDownload: (id?: string) => ipcRenderer.invoke('models:pause', id),
  resumeModelDownload: (id?: string) => ipcRenderer.invoke('models:resume', id),
  cancelModelDownload: (id: string) => ipcRenderer.invoke('models:cancel', id),
  cancelAllModelDownloads: () => ipcRenderer.invoke('models:cancel-all'),
  clearFinishedModelDownloads: () => ipcRenderer.invoke('models:clear-finished'),
  removeModelDownloadTask: (taskId: string) => ipcRenderer.invoke('models:remove-download', taskId),
  activateModel: (id: string) => ipcRenderer.invoke('models:activate', id),
  deleteModel: (id: string) => ipcRenderer.invoke('models:delete', id),
  setModelMirror: (mirror: 'official' | 'hf-mirror') => ipcRenderer.invoke('models:set-mirror', mirror),
  openModelsFolder: () => ipcRenderer.invoke('models:open-folder'),
  setOnnxRuntimePath: (dllPath: string) => ipcRenderer.invoke('models:set-onnx-runtime', dllPath),
  pickOnnxRuntimePath: () => ipcRenderer.invoke('models:pick-onnx-runtime'),
  importLocalModel: (id: string, explicitPath?: string) => ipcRenderer.invoke('models:import-local', id, explicitPath),
  onModelProgress: (cb: (ev: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, progress: unknown): void => cb(progress)
    ipcRenderer.on('models:progress', fn)
    return () => ipcRenderer.removeListener('models:progress', fn)
  },
  onModelQueue: (cb: (queue: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, queue: unknown): void => cb(queue)
    ipcRenderer.on('models:queue', fn)
    return () => ipcRenderer.removeListener('models:queue', fn)
  },

  // v2.7.0+: SIL OFL 1.1 Open-Source Font Download Manager
  listFonts: () => ipcRenderer.invoke('fonts:list'),
  getFontDownloadQueue: () => ipcRenderer.invoke('fonts:queue'),
  downloadFont: (id: string) => ipcRenderer.invoke('fonts:download', id),
  downloadFontPack: (packId: string) => ipcRenderer.invoke('fonts:download-pack', packId),
  pauseFontDownload: (id?: string) => ipcRenderer.invoke('fonts:pause', id),
  resumeFontDownload: (id?: string) => ipcRenderer.invoke('fonts:resume', id),
  cancelFontDownload: (id: string) => ipcRenderer.invoke('fonts:cancel', id),
  clearFinishedFontDownloads: () => ipcRenderer.invoke('fonts:clear-finished'),
  removeFont: (id: string) => ipcRenderer.invoke('fonts:remove', id),
  setFontMirror: (mirror: 'official' | 'gh-proxy' | 'custom', customBaseUrl?: string) =>
    ipcRenderer.invoke('fonts:set-mirror', mirror, customBaseUrl),
  openFontsFolder: () => ipcRenderer.invoke('fonts:open-folder'),
  importLocalFont: (id: string, explicitPath?: string) => ipcRenderer.invoke('fonts:import-local', id, explicitPath),
  onFontProgress: (cb: (ev: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, progress: unknown): void => cb(progress)
    ipcRenderer.on('fonts:progress', fn)
    return () => ipcRenderer.removeListener('fonts:progress', fn)
  },
  onFontQueue: (cb: (queue: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, queue: unknown): void => cb(queue)
    ipcRenderer.on('fonts:queue', fn)
    return () => ipcRenderer.removeListener('fonts:queue', fn)
  },

  // v1.6.0: Bidirectional Disk Watch Folders
  watchFolders: (entries: Array<{ id: string; name: string; diskPath: string }>) =>
    ipcRenderer.invoke('folders:watch', entries),
  unwatchFolders: (folderId?: string) => ipcRenderer.invoke('folders:unwatch', folderId),
  syncDiskFolders: (entries: Array<{ id: string; name: string; diskPath: string }>) =>
    ipcRenderer.invoke('folders:sync-disk', entries),
  pickWatchFolder: () => ipcRenderer.invoke('folders:pick-watch-dir'),
  onDiskFolderChanged: (cb: (ev: unknown) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, ev: unknown): void => cb(ev)
    ipcRenderer.on('folders:disk-changed', fn)
    return () => ipcRenderer.removeListener('folders:disk-changed', fn)
  },

  listCaseLibrary: () => ipcRenderer.invoke('cases:list'),
  loadCaseTemplate: (caseId: string, mode: 'direct' | 'animated' = 'direct', variantId?: string) =>
    ipcRenderer.invoke('cases:load', caseId, mode, variantId),
  listSoundLibrary: () => ipcRenderer.invoke('sound-library:list'),
  readSoundLibraryPreview: (soundId: string) => ipcRenderer.invoke('sound-library:preview', soundId),

  // v1.9.0: Wave 1 native tool bridges (script_edit, transcript_edit, verify_export_qa, view_contact_sheet, manage_versions)
  callMcpTool: (toolName: string, args: Record<string, unknown> = {}) =>
    ipcRenderer.invoke('mcp:call-tool', toolName, args),
  // Wave 6: Declarative FX Packages (WGSL + FFmpeg audio + Transition packages)
  listFxPackages: () => ipcRenderer.invoke('fx-packages:list'),
  reloadFxPackages: (extraDirs?: string[]) => ipcRenderer.invoke('fx-packages:reload', extraDirs),
  runFxPackageFixtures: (pkgId?: string) => ipcRenderer.invoke('fx-packages:run-fixtures', pkgId),
  // Wave 7: ONNX GPU EP Switch & Interactive Matte Point Tracking
  getOnnxRuntimeStatus: () => ipcRenderer.invoke('onnx:get-status'),
  setOnnxExecutionProvider: (pref: string) => ipcRenderer.invoke('onnx:set-ep', pref),
  trackInteractiveMattePoints: (
    clipId: string,
    opts?: { sampleStepSec?: number; windowRadius?: number; maxSamples?: number }
  ) => ipcRenderer.invoke('interactive-matte:track-points', clipId, opts),
  versionsAction: (req: {
    action: 'list' | 'save' | 'restore' | 'delete'
    projectKey?: string
    projectPath?: string
    projectTitle?: string
    roomJson?: string
    versionId?: string
    name?: string
    kind?: 'manual' | 'auto'
  }) => ipcRenderer.invoke('versions:action', req),

  // v2.0.0: External Tela AI Engine & Local Model Library Manager (lazy)
  tela: telaApi,

  // v2.4.0+: External YuE2 Music Studio bridge (lazy)
  music: {
    getStatus: () => ipcRenderer.invoke('music:get-status'),
    configure: (patch: Yue2ConfigPatch) => ipcRenderer.invoke('music:configure', patch),
    pickDir: () => ipcRenderer.invoke('music:pick-dir')
  } satisfies DirectCutMusicApi,

  // v2.3.0: Render ETA Predictor, Plain-Language Failure Explainer & Spend Desk
  estimateRenderEta: (req?: RenderEtaRequest) =>
    ipcRenderer.invoke('v23:estimate-render-eta', req) as Promise<RenderEtaResult>,
  explainRenderFailure: (rawError: string, lang?: FailureExplainLang) =>
    ipcRenderer.invoke('v23:explain-render-failure', rawError, lang) as Promise<ExplainedFailure>,
  getSpendDeskSnapshot: () =>
    ipcRenderer.invoke('v23:get-spend-snapshot') as Promise<SpendDeskSnapshot>,
  setSpendDeskPolicy: (policy: Partial<SpendPolicy>) =>
    ipcRenderer.invoke('v23:set-spend-policy', policy) as Promise<SpendDeskSnapshot>,
  approveSpendRequest: (approvalId: string, note?: string) =>
    ipcRenderer.invoke('v23:approve-spend', approvalId, note) as Promise<SpendApproveResult>,
  rejectSpendRequest: (approvalId: string, note?: string) =>
    ipcRenderer.invoke('v23:reject-spend', approvalId, note) as Promise<{
      ok: boolean
      error?: string
      approval?: SpendPendingApproval
    }>,
  imageHistory: {
    list: () => ipcRenderer.invoke('image-history:list'),
    add: (entry: import('../shared/imageHistoryModel').ImageHistoryEntry) => ipcRenderer.invoke('image-history:add', entry),
    remove: (id: string) => ipcRenderer.invoke('image-history:remove', id),
    clear: () => ipcRenderer.invoke('image-history:clear'),
    setFavorite: (id: string, favorite: boolean) => ipcRenderer.invoke('image-history:favorite', id, favorite)
  },
  videoHistory: {
    list: () => ipcRenderer.invoke('video-history:list'),
    add: (entry: import('../shared/videoHistoryModel').VideoHistoryEntry) => ipcRenderer.invoke('video-history:add', entry),
    remove: (id: string) => ipcRenderer.invoke('video-history:remove', id),
    clear: () => ipcRenderer.invoke('video-history:clear'),
    setFavorite: (id: string, favorite: boolean) => ipcRenderer.invoke('video-history:favorite', id, favorite)
  }
}

const directStudioApi = {
  callTool: <T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}) =>
    ipcRenderer.invoke('studio:call-tool', name, args) as Promise<{
      ok: boolean
      data?: T
      imageBase64?: string
      imageMime?: string
      error?: string
    }>,
  getMcpStatus: () => ipcRenderer.invoke('studio:mcp-status'),
  getAgentConfigs: () => ipcRenderer.invoke('studio:agent-configs'),
  detectAgentHosts: () => ipcRenderer.invoke('studio:detect-agent-hosts'),
  setupAgentHost: (host: string, transport: 'stdio' | 'http' = 'stdio', installSkills = true) =>
    ipcRenderer.invoke('studio:setup-agent-host', host, transport, installSkills),
  installAgentSkills: (host: string) => ipcRenderer.invoke('studio:install-agent-skills', host),
  discoverByoaAgents: () => ipcRenderer.invoke('studio:discover-byoa-agents'),
  runByoaTurn: (opts: { agentId: string; model?: string; prompt: string; projectSummary?: string }) =>
    ipcRenderer.invoke('studio:run-byoa-turn', opts),
  cancelByoaTurn: () => ipcRenderer.invoke('studio:cancel-byoa-turn'),
  onByoaEvent: (cb: (evt: StudioByoaStreamEvent) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: StudioByoaStreamEvent): void => cb(payload)
    ipcRenderer.on('studio:byoa-event', fn)
    return () => ipcRenderer.removeListener('studio:byoa-event', fn)
  },
  pickFile: (opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) =>
    ipcRenderer.invoke('studio:pick-file', opts),
  saveFile: (opts?: { title?: string; defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }) =>
    ipcRenderer.invoke('studio:save-file', opts),
  openPath: (targetPath: string) => ipcRenderer.invoke('studio:open-path', targetPath),
  saveTempMask: (dataUrl: string) => ipcRenderer.invoke('studio:save-temp-mask', dataUrl),
  saveDataUrlImage: (dataUrl: string, suggestedName?: string) =>
    ipcRenderer.invoke('studio:save-data-url-image', dataUrl, suggestedName),
  copyText: (text: string) => ipcRenderer.invoke('studio:copy-text', text),
  readText: () => ipcRenderer.invoke('clipboard:read') as Promise<string>,
  readImage: () => ipcRenderer.invoke('clipboard:read-image') as Promise<string | null>,
  mediaUrl: (filePath: string): string =>
    filePath ? `directstudio-media://local?path=${encodeURIComponent(filePath)}` : ''
}

const directCutCrewApi = {
  getState: () => ipcRenderer.invoke('crew:get-state') as Promise<CrewStateSnapshot>,
  spawnDesk: (opts?: CrewSpawnDeskOptions) =>
    ipcRenderer.invoke('crew:spawn-desk', opts) as Promise<{ ok: boolean; desk?: CrewDeskSession; error?: string }>,
  spawnPreset: (presetId: CrewPresetId, opts?: { agentId?: string; model?: string }) =>
    ipcRenderer.invoke('crew:spawn-preset', presetId, opts) as Promise<{
      ok: boolean
      presetId: CrewPresetId
      desks: CrewDeskSession[]
      errors: string[]
    }>,
  sendPrompt: (
    deskId: string,
    prompt: string,
    projectSummary = '',
    opts?: { agentId?: string; model?: string; dryRun?: boolean; queueIfBusy?: boolean; noteIds?: string[] }
  ) =>
    ipcRenderer.invoke('crew:send-prompt', deskId, prompt, projectSummary, opts) as Promise<{
      ok: boolean
      desk?: CrewDeskSession
      queued?: boolean
      queueId?: string
      queueLength?: number
      error?: string
    }>,
  queuePrompt: (deskId: string, prompt: string, noteIds?: string[]) =>
    ipcRenderer.invoke('crew:queue-prompt', deskId, prompt, noteIds) as Promise<{
      ok: boolean
      queueId?: string
      queueLength?: number
      desk?: CrewDeskSession
      error?: string
    }>,
  removeQueued: (deskId: string, queueId: string) =>
    ipcRenderer.invoke('crew:remove-queued', deskId, queueId) as Promise<{
      ok: boolean
      desk?: CrewDeskSession
      error?: string
    }>,
  clearQueue: (deskId: string) =>
    ipcRenderer.invoke('crew:clear-queue', deskId) as Promise<{
      ok: boolean
      removed: number
      desk?: CrewDeskSession
      error?: string
    }>,
  flushQueue: (deskId: string, opts?: { projectSummary?: string; dryRun?: boolean }) =>
    ipcRenderer.invoke('crew:flush-queue', deskId, opts) as Promise<{
      ok: boolean
      mergedCount: number
      combinedPrompt: string
      dispatched: boolean
      desk?: CrewDeskSession
      error?: string
    }>,
  cancelDesk: (deskId: string) => ipcRenderer.invoke('crew:cancel-desk', deskId) as Promise<boolean>,
  closeDesk: (deskId: string) =>
    ipcRenderer.invoke('crew:close-desk', deskId) as Promise<{ ok: boolean; closed?: string; error?: string }>,
  resolveNeedsYou: (
    deskId: string,
    approved: boolean,
    replyText?: string,
    projectSummary = '',
    opts?: { autoContinue?: boolean; dryRun?: boolean }
  ) =>
    ipcRenderer.invoke('crew:resolve-needs-you', deskId, approved, replyText, projectSummary, opts) as Promise<{
      ok: boolean
      continued?: boolean
      desk?: CrewDeskSession
      error?: string
    }>,
  getInbox: () => ipcRenderer.invoke('crew:get-inbox'),
  getMemory: () => ipcRenderer.invoke('crew:get-memory'),
  saveMemory: (scope: 'global' | 'project', content: string) =>
    ipcRenderer.invoke('crew:save-memory', scope, content),
  proposeMemory: (scope: 'global' | 'project', entry: string, meta?: { reason?: string; deskId?: string }) =>
    ipcRenderer.invoke('crew:propose-memory', scope, entry, meta),
  acceptMemory: (proposalId: string) => ipcRenderer.invoke('crew:accept-memory', proposalId),
  rejectMemory: (proposalId: string) => ipcRenderer.invoke('crew:reject-memory', proposalId),
  compareDrafts: (deskIdA?: string, deskIdB?: string) =>
    ipcRenderer.invoke('crew:compare-drafts', deskIdA, deskIdB) as Promise<CrewDraftComparisonResult>,
  mergeDraft: (deskId: string, opts?: { saveSnapshot?: boolean; discardLoserDeskId?: string }) =>
    ipcRenderer.invoke('crew:merge-draft', deskId, opts) as Promise<{
      ok: boolean
      diff?: Record<string, unknown>
      snapshotSaved?: boolean
      error?: string
    }>,
  cancelGpuQueued: (ticketId: string) => ipcRenderer.invoke('crew:cancel-gpu-queued', ticketId) as Promise<boolean>,
  addNote: (input: DirectorNoteInput) => ipcRenderer.invoke('crew:add-note', input) as Promise<DirectorNote>,
  updateNote: (noteId: string, patch: { comment?: string; deskId?: string; status?: DirectorNoteStatus }) =>
    ipcRenderer.invoke('crew:update-note', noteId, patch) as Promise<DirectorNote>,
  removeNote: (noteId: string) => ipcRenderer.invoke('crew:remove-note', noteId) as Promise<boolean>,
  dispatchNotes: (noteIds?: string[], deskId?: string) =>
    ipcRenderer.invoke('crew:dispatch-notes', noteIds, deskId) as Promise<{
      ok: boolean
      count: number
      notes: DirectorNote[]
      prompt: string
      sendResult?: { ok: boolean; queued?: boolean; error?: string } | null
    }>,
  resolveNotes: (noteIds?: string[], singleNoteId?: string) =>
    ipcRenderer.invoke('crew:resolve-notes', noteIds, singleNoteId) as Promise<DirectorNote[]>,
  clearResolvedNotes: () => ipcRenderer.invoke('crew:clear-resolved-notes') as Promise<number>,
  getNotesStorage: () => ipcRenderer.invoke('crew:get-notes-storage'),
  setNotesStorage: (customDir: string) => ipcRenderer.invoke('crew:set-notes-storage', customDir),
  pickNotesStorageDir: () => ipcRenderer.invoke('crew:pick-notes-storage-dir'),
  captureFrame: (timecodeSec?: number) =>
    ipcRenderer.invoke('crew:capture-frame', timecodeSec) as Promise<{ ok: boolean; dataUrl?: string; error?: string }>,
  onStateUpdated: (cb: (snap: CrewStateSnapshot) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: CrewStateSnapshot): void => cb(payload)
    ipcRenderer.on('crew:state-updated', fn)
    return () => ipcRenderer.removeListener('crew:state-updated', fn)
  },
  onGpuLockUpdated: (cb: (snap: GpuLockSnapshot) => void) => {
    const fn = (_ev: Electron.IpcRendererEvent, payload: GpuLockSnapshot): void => cb(payload)
    ipcRenderer.on('crew:gpu-lock-updated', fn)
    return () => ipcRenderer.removeListener('crew:gpu-lock-updated', fn)
  }
}

contextBridge.exposeInMainWorld('directCut', api)
contextBridge.exposeInMainWorld('directStudio', directStudioApi)
contextBridge.exposeInMainWorld('directCutCrew', directCutCrewApi)
