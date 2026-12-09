export interface EngineStatus {
  addonLoaded: boolean
  gpuAvailable: boolean
  deviceName: string
  backendName: string
  gpuError: string
  audioAvailable: boolean
  version: string
  ffmpegVersion?: string
  avfilterAvailable?: boolean
  libassAvailable?: boolean
  ffmpegCliPath?: string
}

export interface ProbedMedia {
  ok: boolean
  error: string
  id?: string
  path?: string
  name?: string
  kind?: 'video' | 'audio' | 'image'
  duration?: number
  width?: number
  height?: number
  fps?: number
  hasAudio?: boolean
  videoCodec?: string
  audioCodec?: string
  sourceColor?: string
  waveformRms?: number[]
  waveformRate?: number
}

export interface RenderedFrame {
  width: number
  height: number
  rgba: Uint8Array
  preloadHit?: boolean
  transportMode?: string
  composeMs?: number
}

export interface PreviewTransportStats {
  transportMode: string
  stagingRingReuses?: number
  stagingRingAllocs?: number
  sharedRingAvailable?: boolean
  sharedTextureSupport?: boolean
  useHdr16fPreview?: boolean
  lastComposeMs?: number
  [extra: string]: unknown
}

export interface AudioTrackMeter {
  peakL: number
  peakR: number
  peakDb: number
  clipped: boolean
}

export interface AudioSnapshot {
  timelineSec: number
  playing: boolean
  peakL: number
  peakR: number
  rmsL: number
  rmsR: number
  dbL?: number
  dbR?: number
  peakHoldDbL?: number
  peakHoldDbR?: number
  clipped: boolean
  tracks?: Record<string, AudioTrackMeter>
}

export interface EnhanceProgressSnapshot {
  active: boolean
  progress: number
  stage?: string
  assetId?: string
  items?: Record<string, { active?: boolean; progress: number; stage?: string }>
}

export type UpdaterState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'unsupported'
  | 'error'

export interface UpdaterStatus {
  state: UpdaterState
  currentVersion: string
  latestVersion?: string
  releaseNotes?: string
  releaseUrl?: string
  downloadUrl?: string
  progress?: number
  downloadedBytes?: number
  totalBytes?: number
  downloadedFile?: string
  checkedAt?: number
  error?: string
  autoCheck: boolean
  testOrDevMode: boolean
}

export interface ScannedMediaPaths {
  files: string[]
  folderGroups: Array<{ name: string; files: string[] }>
}

export interface TranscriptWordItem {
  id?: string
  start: number
  end: number
  text: string
  speaker?: string
  clipId?: string
}

export interface ExportResult {
  ok: boolean
  error: string
  encoder: string
  framesWritten: number
  durationSec: number
  measuredLufs?: number
  truePeakDbtp?: number
}

export type ExportJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface ExportQueueJob {
  jobId: string
  filename: string
  outputPath: string
  format: 'mp4' | 'mov' | 'wav'
  codec: string
  width: number
  height: number
  status: ExportJobStatus
  progress: number
  stage: string
  etaSec?: number
  encoder?: string
  loudnessLufs?: number
  measuredLufs?: number
  truePeakDbtp?: number
  bytes?: number
  error?: string
  createdAt: number
  finishedAt?: number
}

export interface RecoverySnapshot {
  tabId: string
  title: string
  content: string
  updatedAt: number
}

export interface FcpxmlResult {
  ok: boolean
  error: string
  outputPath?: string
}

export interface McpClientInfo {
  id: string
  name: string
  lastSeen: number
  calls: number
  lastTool?: string
}

export interface McpActivityLog {
  time: number
  client: string
  method: string
  tool?: string
  ok: boolean
}

export interface McpServerStatus {
  enabled: boolean
  running: boolean
  port: number
  endpoint: string
  problem: string
  toolCount: number
  clients: McpClientInfo[]
  recentLogs: McpActivityLog[]
}

export type AgentClientId = 'claudeCode' | 'codex' | 'claudeDesktop' | 'cursor' | 'antigravity' | 'windsurf'

export interface AgentClientStatus {
  id: AgentClientId
  title: string
  transport: 'http' | 'stdio'
  installed: boolean
  connected: boolean
  configPath: string
  note: string
}

export interface MediaAnalysisSummary {
  ok: boolean
  kind?: string
  bpm?: number
  beatCount?: number
  barPhase?: number
  samples?: number
  bestMoments?: Array<{ start: number; end: number; score: number }>
}

export interface AutoEditResponse {
  ok: boolean
  error?: string
  roomJson?: string
  baseRoomJson?: string
  finalRoomJson?: string
  showOps?: MagicShowOp[]
  ghostClips?: MagicGhostClip[]
  summary?: string
  showPlan?: MagicShowPlan
}

export interface MediaSearchResponse {
  found: Array<{
    asset_id: string
    name: string
    notes?: string
    shows?: Array<{ tag: string; times: number[] }>
    said?: Array<{ start: number; end: number; words: string }>
  }>
  note?: string
}

export interface SilenceSegment {
  start: number
  end: number
  duration: number
  avg_db: number
}

export interface SilenceCutReport {
  dry_run?: boolean
  threshold_db?: number
  min_silence_sec?: number
  padding_sec?: number
  clips_processed?: number
  segments_removed?: number
  removed_seconds?: number
  silences?: SilenceSegment[]
}

export interface RemoveSilencesResponse {
  ok: boolean
  error?: string
  roomJson?: string
  report?: SilenceCutReport
}

export interface CaptionsImportResponse {
  ok: boolean
  error?: string
  roomJson?: string
  cueCount?: number
  format?: string
  path?: string
}

export interface CaptionsExportResponse {
  ok: boolean
  error?: string
  outputPath?: string
  cueCount?: number
  format?: string
}

export interface HealthIssue {
  id: string
  code: string
  severity: 'error' | 'warning' | 'info'
  message: string
  targets?: string[]
  auto_fixable: boolean
  fix_action?: string
}

export interface HealthCheckReport {
  score: number
  summary: {
    errors: number
    warnings: number
    info: number
    auto_fixable: number
  }
  issues: HealthIssue[]
  fixed_actions?: string[]
  loudness?: {
    integrated_lufs?: number
    true_peak_dbtp?: number
  }
}

export interface HealthCheckResponse {
  ok: boolean
  error?: string
  report?: HealthCheckReport
  roomJson?: string
}

export interface WaveformResult {
  waveformRms: Float32Array
  waveformRate: number
}

export type SwarmZone = 'media' | 'preview' | 'inspector' | 'timeline' | 'topbar'

export type SwarmPhase = 'start' | 'thinking' | 'acting' | 'done' | 'error'

export type SwarmActionKind =
  | 'place'
  | 'trim_head'
  | 'trim_tail'
  | 'move'
  | 'blade'
  | 'remove'
  | 'grade'
  | 'look'
  | 'transition'
  | 'fade_in'
  | 'fade_out'
  | 'gain'
  | 'type'
  | 'analyze'
  | 'inspect'
  | 'sequence'
  | 'other'

export interface SwarmGradeDelta {
  look?: string
  exposure?: number
  contrast?: number
  saturation?: number
}

export interface SwarmEvent {
  id: string
  timestamp: number
  agent: string
  color?: string
  tool: string
  zone: SwarmZone
  icon: string
  label: string
  activityText?: string
  draft?: boolean
  phase?: SwarmPhase
  actionKind?: SwarmActionKind
  targetClipIds?: string[]
  targetAssetId?: string
  targetTrack?: string
  fromTime?: number
  toTime?: number
  duration?: number
  transitionKind?: string
  gradeDelta?: SwarmGradeDelta
  typedText?: string
  gainDb?: number
  fadeSec?: number
}

export interface MagicGhostClip {
  id: string
  trackID: string
  trackName?: string
  kind: 'video' | 'audio' | 'image' | 'solid' | 'text'
  start: number
  duration: number
  linkID?: string
  assetID?: string
  name?: string
}

export interface MagicShowOp {
  id?: string
  kind: SwarmActionKind
  clipId?: string
  targetClipIds?: string[]
  assetId?: string
  trackID?: string
  trackName?: string
  clipKind?: 'video' | 'audio' | 'image' | 'solid' | 'text'
  name?: string
  linkID?: string
  fromTime?: number
  toTime?: number
  start?: number
  duration?: number
  sourceStart?: number
  transitionKind?: string
  gradeDelta?: SwarmGradeDelta
  typedText?: string
  gainDb?: number
  fadeSec?: number
  label?: string
}

export interface MagicDagTask {
  id: string
  after: string[]
  wave: number
  tool: string
  args?: Record<string, unknown>
  label?: string
}

export interface MagicShowPlan {
  id: string
  agent: string
  color: string
  summary: string
  detail?: string
  baseRoomJson: string
  finalRoomJson: string
  draftToken?: string
  ops: MagicShowOp[]
  ghostClips: MagicGhostClip[]
  dag?: { tasks: MagicDagTask[] }
  source?: 'magic' | 'auto_edit' | 'draft' | 'mcp'
}

export type MagicStageState =
  | 'idle'
  | 'looking'
  | 'analyzing'
  | 'thinking'
  | 'editing'
  | 'done'
  | 'aborted'

export interface MagicStageNote {
  agent: string
  text: string
  detail: string
  changed: boolean
}

export interface MagicStageEvent {
  state: MagicStageState
  worker: string
  color: string
  activity?: string
  focusAssetId?: string
  progress?: { done: number; total: number }
  ghostClips?: MagicGhostClip[]
  showPlan?: MagicShowPlan
  note?: MagicStageNote
}

export type CaseLibraryId =
  | 'case1_kiwi_vertical'
  | 'case2_kobin_kintsugi'
  | 'case3_birthday_montage'
  | 'case4_podcast_greenscreen'
  | 'case5_alpine_hdr_headless'

export interface CaseLibraryItem {
  id: CaseLibraryId
  aspect: '9:16' | '16:9'
  width: number
  height: number
  fps: number
  durationSec: number
  author: string
  category: 'shorts' | 'cinema' | 'montage' | 'podcast' | 'hdr'
  title: Record<string, string>
  subtitle: Record<string, string>
  prompt: string
  highlights: string[]
  thumbDataUrl: string
  clipCount: number
  assetCount: number
  recommendedExport: string
}

export interface LoadCaseResult {
  ok: boolean
  caseId: string
  title: string
  mode: 'direct' | 'animated'
  roomJson?: string
  baseRoomJson?: string
  showPlan?: MagicShowPlan
  summary?: string
  error?: string
}

export type MagicProviderKind =
  | 'auto'
  | 'fastpath'
  | 'claude-cli'
  | 'codex-cli'
  | 'ollama'
  | 'lmstudio'
  | 'openai'

export type MagicEffort = 'low' | 'medium' | 'high'

export interface MagicConfig {
  provider: MagicProviderKind
  baseUrl: string
  apiKey: string
  model: string
  previewInDraft: boolean
  swarmEnabled: boolean
  effort?: MagicEffort
  visionModel?: string
  visionBaseUrl?: string
  visionApiKey?: string
}

export interface MagicAuthRequired {
  provider: 'claude-cli' | 'codex-cli' | 'api'
  message: string
}

export type ModelKind = 'whisper' | 'face_onnx' | 'vision_onnx' | 'aesthetic_onnx' | 'vad_onnx'
export type ModelMirrorMode = 'official' | 'hf-mirror'

export interface ModelDownloadProgress {
  id: string
  state: 'downloading' | 'verifying' | 'done' | 'cancelled' | 'error'
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  progress: number
  error?: string
}

export interface ModelListItem {
  id: string
  kind: ModelKind
  name: string
  filename: string
  approxBytes: number
  recommended?: boolean
  repo: string
  repoFile: string
  descriptionZh: string
  descriptionEn: string
  installed: boolean
  active: boolean
  localPath?: string
  bytesOnDisk?: number
  sha256?: string
  installedAt?: string
  downloading?: ModelDownloadProgress
}

export interface OnnxRuntimeStatus {
  available: boolean
  path: string
  apiVersion: number
}

export interface ModelManagerSnapshot {
  modelsDir: string
  registryPath: string
  mirror: ModelMirrorMode
  customBaseUrl?: string
  customOnnxRuntimePath?: string
  onnxRuntime?: OnnxRuntimeStatus
  totalBytes: number
  active: Partial<Record<ModelKind, string>>
  items: ModelListItem[]
}

export interface WatchedFolderDescriptor {
  id: string
  name: string
  diskPath: string
}

export interface DiskFolderScanResult {
  folderId: string
  name: string
  diskPath: string
  exists: boolean
  files: string[]
}

export interface DiskFolderChangedEvent extends DiskFolderScanResult {
  timestamp: number
}

export interface StartupActionPayload {
  roomFiles: string[]
  pendingRoomPaths?: string[]
  mediaFiles: string[]
  seekSec: number | null
  scrubTest: boolean
}

export interface AppPrefs {
  language?: string
  theme?: string
  whisperBin?: string
  whisperModel?: string
  timeStyle?: 'timecode' | 'seconds'
  autoSave?: boolean
  hideMagic?: boolean
  recentFiles?: string[]
  lastExportDir?: string
}

export interface RelinkMediaResponse {
  ok: boolean
  canceled?: boolean
  error?: string
  relinkedCount?: number
  remainingMissing?: number
  newPath?: string
  searchDir?: string
  roomJson?: string
}

export interface TranscribeMediaResponse {
  ok: boolean
  error?: string
  status?: string
  backend?: string
  note?: string
  language?: string
  wordCount?: number
  cueCount?: number
  fullText?: string
  roomJson?: string
}

export interface DetectedLocalModels {
  ollama: string[]
  lmstudio: string[]
  claudeCli?: boolean
  codexCli?: boolean
  recommended?: {
    provider: 'ollama' | 'lmstudio' | 'claude-cli' | 'codex-cli'
    baseUrl: string
    model: string
  }
}

export interface MagicDraftDiff {
  added: Array<Record<string, unknown>>
  modified: Array<Record<string, unknown>>
  removed: Array<Record<string, unknown>>
  planOps?: MagicShowOp[]
  ghostClips?: MagicGhostClip[]
  baseRoomJson?: string
  finalRoomJson?: string
  summary?: string
  [key: string]: unknown
}

export interface MagicStepOutput {
  tool: string
  label: string
  ok: boolean
  text: string
}

export interface MagicRunResult {
  ok: boolean
  mode: 'fastpath' | 'llm' | 'none'
  route?: string
  reply: string
  needsConfig?: boolean
  authRequired?: MagicAuthRequired
  appliedImmediately?: boolean
  aborted?: boolean
  draftToken?: string
  diff?: MagicDraftDiff
  showPlan?: MagicShowPlan
  dag?: { tasks: MagicDagTask[] }
  stepOutputs?: MagicStepOutput[]
  resolvedMentions?: Record<string, unknown>
}

export interface McpDesktopRequest {
  requestId: string
  kind: 'manage_tabs' | 'manage_shortcuts'
  payload: Record<string, unknown>
}

export interface McpDesktopResponse {
  requestId: string
  ok: boolean
  data?: Record<string, unknown>
  error?: string
}

export interface DirectCutBridge {
  getEngineStatus: () => Promise<EngineStatus>
  openImportDialog: () => Promise<string[]>
  getSampleMediaPaths: () => Promise<string[]>
  probeMedia: (filePath: string) => Promise<ProbedMedia>
  probeMediaBatch: (filePaths: string[]) => Promise<ProbedMedia[]>
  renderThumbnail: (filePath: string, timeSec?: number, maxEdge?: number) => Promise<RenderedFrame | null>
  renderThumbnailJpeg: (filePath: string, timeSec?: number, maxEdge?: number) => Promise<Uint8Array | null>
  renderAssetFrame?: (filePath: string, timeSec: number, width: number, height: number) => Promise<RenderedFrame | null>
  extractFilmstrip?: (
    filePath: string,
    timesSec: number[],
    maxEdge?: number,
    gradeJson?: string
  ) => Promise<Array<Uint8Array | null>>
  checkFilesExist?: (paths: string[]) => Promise<Record<string, boolean>>
  fileExists?: (filePath: string) => Promise<boolean>
  statFiles?: (paths: string[]) => Promise<Record<string, { exists: boolean; mtimeMs: number; size: number }>>
  scanMediaPaths?: (paths: string[]) => Promise<ScannedMediaPaths>
  pickExportDir?: (defaultDir?: string) => Promise<string | null>
  getDefaultExportDir?: () => Promise<string>
  readTranscripts?: (assetPaths: string[], projectFilePath?: string) => Promise<Record<string, TranscriptWordItem[]>>
  showMediaInFolder?: (filePath: string) => Promise<boolean>
  listSystemFonts?: () => Promise<string[]>
  extractWaveform: (filePath: string, peaksPerSec?: number, reversed?: boolean) => Promise<WaveformResult>
  setWindowFullscreen?: (flag: boolean) => Promise<boolean>
  isWindowFullscreen?: () => Promise<boolean>
  syncProject: (roomJson: string, title?: string, filePath?: string) => Promise<boolean>
  renderFrame: (timeSec: number, width: number, height: number) => Promise<RenderedFrame | null>
  getPreviewTransportStats?: () => Promise<PreviewTransportStats | null>
  reportPreviewBackend?: (backend: 'webgl2-pbo' | 'webgl2' | '2d') => Promise<boolean>
  audioControl: (cmd: string, ...args: unknown[]) => Promise<AudioSnapshot>
  getAudioMeters?: () => Promise<AudioSnapshot>
  getEnhanceProgress?: (assetId?: string) => Promise<EnhanceProgressSnapshot>
  openRoomDialog: () => Promise<
    | { ok?: true; filePath: string; content: string }
    | { ok: false; filePath: string; reason: 'missing' | 'unreadable' | 'unsupported'; error?: string }
    | null
  >
  readRoomFile?: (filePath: string) => Promise<
    | { ok?: true; filePath: string; content: string }
    | { ok: false; filePath: string; reason: 'missing' | 'unreadable' | 'unsupported'; error?: string }
    | null
  >
  consumePendingExternalFiles?: () => Promise<string[]>
  setDirtyState?: (state: { hasDirty: boolean; dirtyTitles: string[] }) => Promise<boolean>
  respondSaveAllBeforeQuit?: (ok: boolean) => Promise<boolean>
  saveRecoverySnapshot?: (tabId: string, title: string, roomJson: string) => Promise<{ ok: boolean }>
  deleteRecoverySnapshot?: (tabId: string) => Promise<{ ok: boolean }>
  listRecoverySnapshots?: () => Promise<RecoverySnapshot[]>
  clearAllRecoverySnapshots?: () => Promise<{ ok: boolean }>
  saveRoomDialog: (roomJson: string, suggestedName: string) => Promise<string | null>
  saveRoomSilent: (filePath: string, roomJson: string) => Promise<{ ok: boolean; savedAt?: number; error?: string }>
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
      masteringEngine?: 'ffmpeg_avfilter' | 'native'
      subtitleEngine?: 'native' | 'ffmpeg_ass'
      noAudio?: boolean
      outputPath?: string
    }
  ) => Promise<ExportResult>
  enqueueExport?: (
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
      masteringEngine?: 'ffmpeg_avfilter' | 'native'
      subtitleEngine?: 'native' | 'ffmpeg_ass'
      noAudio?: boolean
      outputPath?: string
    }
  ) => Promise<{ ok: boolean; canceled?: boolean; jobId?: string; outputPath?: string; job?: ExportQueueJob; error?: string }>
  getExportQueue?: () => Promise<ExportQueueJob[]>
  cancelExportJob?: (jobId: string) => Promise<boolean>
  clearFinishedExports?: () => Promise<ExportQueueJob[]>
  showExportInFolder?: (filePath: string) => Promise<boolean>
  exportFcpxml: (roomJson: string, title: string, suggestedName: string) => Promise<FcpxmlResult>
  openCubeDialog: () => Promise<string | null>
  computeHistogram64: (timeSec: number) => Promise<number[]>
  getBuiltInLooks: () => Promise<string[]>
  getPathForFile: (file: File) => string

  getMcpStatus: () => Promise<McpServerStatus | null>
  setMcpEnabled: (enabled: boolean) => Promise<McpServerStatus | null>
  syncUiState: (uiState: Record<string, unknown>) => Promise<boolean>
  getAgentClients: () => Promise<AgentClientStatus[]>
  connectAgentClient: (id: AgentClientId) => Promise<{ ok: boolean; message: string }>
  disconnectAgentClient: (id: AgentClientId) => Promise<{ ok: boolean; message: string }>
  getCliPath: () => Promise<string>
  copyText: (text: string) => Promise<boolean>
  analyzeMedia: (filePath: string, kind: string) => Promise<MediaAnalysisSummary>
  autoEdit: () => Promise<AutoEditResponse>
  searchMedia: (shows: string, said: string) => Promise<MediaSearchResponse>
  removeSilences: (opts: {
    clipId?: string
    track?: string
    thresholdDb?: number
    minSilenceSec?: number
    paddingSec?: number
    dryRun?: boolean
  }) => Promise<RemoveSilencesResponse>
  importCaptionsDialog: (roomJson: string, replace?: boolean) => Promise<CaptionsImportResponse>
  exportCaptionsDialog: (roomJson: string, format: 'srt' | 'vtt', suggestedName: string) => Promise<CaptionsExportResponse>
  runProjectHealthCheck: (
    roomJson: string,
    opts?: {
      auto_fix?: boolean
      fix_codes?: string[]
      prune_unused_media?: boolean
      check_loudness?: boolean
    }
  ) => Promise<HealthCheckResponse>
  relinkMediaFileDialog: (assetId: string) => Promise<RelinkMediaResponse>
  relinkMediaDirDialog: () => Promise<RelinkMediaResponse>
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
  ) => Promise<TranscribeMediaResponse>
  pickSettingsFile: (kind: 'whisperBin' | 'whisperModel') => Promise<string | null>

  onMcpProjectUpdated: (cb: (roomJson: string) => void) => () => void
  onMcpPlayback: (cb: (payload: { action: string; time: number }) => void) => () => void
  onMcpStatusChanged: (cb: (status: McpServerStatus) => void) => () => void
  onMcpUiPatched: (cb: (patch: Record<string, unknown>) => void) => () => void
  onMcpDesktopRequest?: (cb: (req: McpDesktopRequest) => void) => () => void
  respondMcpDesktopRequest?: (resp: McpDesktopResponse) => Promise<boolean>
  onMcpProjectMeta: (cb: (meta: { title: string; filePath: string }) => void) => () => void
  onSwarmEvent: (cb: (ev: SwarmEvent) => void) => () => void
  onMagicStage: (cb: (ev: MagicStageEvent) => void) => () => void
  onExportQueueUpdated?: (cb: (jobs: ExportQueueJob[]) => void) => () => void
  onOpenExternalFile?: (cb: (filePath: string) => void) => () => void
  consumeStartupActions?: () => Promise<StartupActionPayload>
  reportScrubTest?: (report: {
    ok: boolean
    backend: string
    framesRendered: number
    avgFrameMs: number
    preloadHits: number
    durationSec: number
    error?: string
  }) => Promise<boolean>
  onStartupAction?: (cb: (payload: StartupActionPayload) => void) => () => void
  onRequestSaveAllBeforeQuit?: (cb: () => void) => () => void
  onWindowFullscreenChanged?: (cb: (isFullscreen: boolean) => void) => () => void
  onMenuAction?: (cb: (ev: { action: string; payload?: unknown }) => void) => () => void
  getUpdaterStatus?: () => Promise<UpdaterStatus | null>
  checkForUpdates?: () => Promise<UpdaterStatus | null>
  downloadUpdate?: () => Promise<UpdaterStatus | null>
  installUpdate?: () => Promise<{ ok: boolean; error?: string }>
  setUpdaterAutoCheck?: (enabled: boolean) => Promise<UpdaterStatus | null>
  showAboutDialog?: () => Promise<boolean>
  onUpdaterStatus?: (cb: (status: UpdaterStatus) => void) => () => void

  getMagicConfig: () => Promise<MagicConfig>
  setMagicConfig: (patch: Partial<MagicConfig>) => Promise<MagicConfig>
  getAppPrefs: () => Promise<AppPrefs>
  setAppPrefs: (patch: Partial<AppPrefs>) => Promise<AppPrefs>
  detectLocalModels: () => Promise<DetectedLocalModels>
  launchMagicLogin?: (provider: 'claude-cli' | 'codex-cli') => Promise<{ ok: boolean; message: string }>
  runMagic: (req: {
    prompt: string
    playhead: number
    selectedClipId?: string
    previewInDraft?: boolean
    effort?: MagicEffort
  }) => Promise<MagicRunResult>
  abortMagic: () => Promise<{ ok: boolean; aborted: boolean }>
  commitMagicDraft: (token: string, skipShow?: boolean) => Promise<{ ok: boolean; roomJson?: string; showPlan?: MagicShowPlan }>
  discardMagicDraft: (token: string) => Promise<boolean>

  listModels?: () => Promise<ModelManagerSnapshot>
  downloadModel?: (id: string) => Promise<{ ok: boolean; error?: string; snapshot: ModelManagerSnapshot }>
  cancelModelDownload?: (id: string) => Promise<boolean>
  activateModel?: (id: string) => Promise<{ ok: boolean; error?: string; snapshot: ModelManagerSnapshot }>
  deleteModel?: (id: string) => Promise<{ ok: boolean; error?: string; snapshot: ModelManagerSnapshot }>
  setModelMirror?: (mirror: ModelMirrorMode) => Promise<ModelManagerSnapshot>
  openModelsFolder?: () => Promise<boolean>
  setOnnxRuntimePath?: (dllPath: string) => Promise<{ ok: boolean; error?: string; snapshot: ModelManagerSnapshot }>
  pickOnnxRuntimePath?: () => Promise<{ ok: boolean; canceled?: boolean; error?: string; snapshot: ModelManagerSnapshot }>
  importLocalModel?: (
    id: string,
    explicitPath?: string
  ) => Promise<{ ok: boolean; canceled?: boolean; error?: string; snapshot: ModelManagerSnapshot }>
  onModelProgress?: (cb: (ev: ModelDownloadProgress) => void) => () => void

  watchFolders?: (entries: WatchedFolderDescriptor[]) => Promise<{ watched: number; activeIds: string[] }>
  unwatchFolders?: (folderId?: string) => Promise<boolean>
  syncDiskFolders?: (entries: WatchedFolderDescriptor[]) => Promise<DiskFolderScanResult[]>
  pickWatchFolder?: () => Promise<
    | { canceled: true }
    | { canceled: false; diskPath: string; name: string; files: string[] }
  >
  onDiskFolderChanged?: (cb: (ev: DiskFolderChangedEvent) => void) => () => void

  listCaseLibrary: () => Promise<CaseLibraryItem[]>
  loadCaseTemplate: (caseId: string, mode?: 'direct' | 'animated') => Promise<LoadCaseResult>

  callMcpTool?: (
    toolName: string,
    args?: Record<string, unknown>
  ) => Promise<{
    ok: boolean
    text?: string
    data?: Record<string, unknown> | null
    images?: Array<{ mimeType: string; dataBase64: string }>
    mutated?: boolean
    updatedRoomJson?: string
    error?: string
  }>
  versionsAction?: (req: {
    action: 'list' | 'save' | 'restore' | 'delete'
    projectKey?: string
    projectPath?: string
    projectTitle?: string
    roomJson?: string
    versionId?: string
    name?: string
    kind?: 'manual' | 'auto'
  }) => Promise<{
    ok: boolean
    project_key?: string
    deduplicated?: boolean
    versions?: Array<{
      id: string
      name: string
      kind: 'manual' | 'auto'
      createdAt: string
      sha256: string
      bytes: number
      clipCount?: number
      duration?: number
      file?: string
    }>
    snapshot?: {
      id: string
      name: string
      kind: 'manual' | 'auto'
      createdAt: string
      sha256: string
      bytes: number
      clipCount?: number
      duration?: number
    }
    restored?: { id: string; name: string }
    backup_snapshot?: { id: string; name: string }
    updatedRoomJson?: string
    error?: string
  }>
}

export type OpenEditroomBridge = DirectCutBridge

declare global {
  interface Window {
    directCut: DirectCutBridge
    /** Legacy compatibility alias pointing to `window.directCut`. */
    openEditroom: DirectCutBridge
  }
}
