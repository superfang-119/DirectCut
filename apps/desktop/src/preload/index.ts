import { contextBridge, ipcRenderer, webUtils } from 'electron'

const api = {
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
  getDefaultExportDir: () => ipcRenderer.invoke('export:default-dir'),
  readTranscripts: (assetPaths: string[], projectFilePath?: string) =>
    ipcRenderer.invoke('captions:read-transcripts', assetPaths, projectFilePath),
  showMediaInFolder: (filePath: string) => ipcRenderer.invoke('media:show-in-folder', filePath),
  listSystemFonts: () => ipcRenderer.invoke('system:list-fonts'),
  extractWaveform: (filePath: string, peaksPerSec = 50, reversed = false) =>
    ipcRenderer.invoke('media:waveform', filePath, peaksPerSec, reversed),
  setWindowFullscreen: (flag: boolean) => ipcRenderer.invoke('window:set-fullscreen', flag),
  isWindowFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  syncProject: (roomJson: string, title?: string, filePath?: string) =>
    ipcRenderer.invoke('project:sync', roomJson, title, filePath),
  renderFrame: (timeSec: number, width: number, height: number) =>
    ipcRenderer.invoke('project:render-frame', timeSec, width, height),
  getPreviewTransportStats: () => ipcRenderer.invoke('preview:transport-stats'),
  reportPreviewBackend: (backend: 'webgl2-pbo' | 'webgl2' | '2d') =>
    ipcRenderer.invoke('preview:report-backend', backend),
  audioControl: (cmd: string, ...args: unknown[]) => ipcRenderer.invoke('audio:control', cmd, ...args),
  getAudioMeters: () => ipcRenderer.invoke('audio:meters'),
  getEnhanceProgress: (assetId?: string) => ipcRenderer.invoke('ai:enhance-progress', assetId),
  openRoomDialog: () => ipcRenderer.invoke('project:open-dialog'),
  readRoomFile: (filePath: string) => ipcRenderer.invoke('project:read-file', filePath),
  consumePendingExternalFiles: () => ipcRenderer.invoke('project:consume-external-files'),
  setDirtyState: (state: { hasDirty: boolean; dirtyTitles: string[] }) =>
    ipcRenderer.invoke('project:set-dirty-state', state),
  respondSaveAllBeforeQuit: (ok: boolean) => ipcRenderer.invoke('project:save-all-response', ok),
  saveRecoverySnapshot: (tabId: string, title: string, roomJson: string) =>
    ipcRenderer.invoke('recovery:save', tabId, title, roomJson),
  deleteRecoverySnapshot: (tabId: string) => ipcRenderer.invoke('recovery:delete', tabId),
  listRecoverySnapshots: () => ipcRenderer.invoke('recovery:list'),
  clearAllRecoverySnapshots: () => ipcRenderer.invoke('recovery:clear-all'),
  saveRoomDialog: (roomJson: string, suggestedName: string) =>
    ipcRenderer.invoke('project:save-dialog', roomJson, suggestedName),
  saveRoomSilent: (filePath: string, roomJson: string) =>
    ipcRenderer.invoke('project:save-silent', filePath, roomJson),
  exportProject: (
    roomJson: string,
    opts: {
      format: 'mp4' | 'mov' | 'wav'
      codec: 'h264' | 'hevc' | 'hevc10' | 'prores422hq' | 'prores4444'
      colorSpace?: 'sdr' | 'hlg' | 'pq'
      width: number
      height: number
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
      codec: 'h264' | 'hevc' | 'hevc10' | 'prores422hq' | 'prores4444'
      colorSpace?: 'sdr' | 'hlg' | 'pq'
      width: number
      height: number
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
    }
  ) => ipcRenderer.invoke('ai:transcribe-media', roomJson, opts),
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
    recentFiles?: string[]
    lastExportDir?: string
  }) => ipcRenderer.invoke('settings:set-prefs', patch),
  detectLocalModels: () => ipcRenderer.invoke('magic:detect-models'),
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
  downloadModel: (id: string) => ipcRenderer.invoke('models:download', id),
  cancelModelDownload: (id: string) => ipcRenderer.invoke('models:cancel', id),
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
  loadCaseTemplate: (caseId: string, mode: 'direct' | 'animated' = 'direct') =>
    ipcRenderer.invoke('cases:load', caseId, mode),

  // v1.9.0: Wave 1 native tool bridges (script_edit, transcript_edit, verify_export_qa, view_contact_sheet, manage_versions)
  callMcpTool: (toolName: string, args: Record<string, unknown> = {}) =>
    ipcRenderer.invoke('mcp:call-tool', toolName, args),
  versionsAction: (req: {
    action: 'list' | 'save' | 'restore' | 'delete'
    projectKey?: string
    projectPath?: string
    projectTitle?: string
    roomJson?: string
    versionId?: string
    name?: string
    kind?: 'manual' | 'auto'
  }) => ipcRenderer.invoke('versions:action', req)
}

contextBridge.exposeInMainWorld('directCut', api)
// Legacy alias preserved for smooth migration & automated tooling compatibility
contextBridge.exposeInMainWorld('openEditroom', api)
