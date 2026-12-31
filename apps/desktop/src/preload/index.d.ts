// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type {
  CaseLibraryId,
  CaseLibraryItem,
  LoadCaseResult,
  MagicAuthRequired,
  MagicConfig,
  MagicDagTask,
  MagicEffort,
  MagicGhostClip,
  MagicProviderKind,
  MagicShowOp,
  MagicShowPlan,
  MagicStageEvent,
  MagicStageNote,
  MagicStageState,
  ModelBundleFileSpec,
  ModelDownloadProgress,
  ModelKind,
  ModelMirrorMode,
  SwarmActionKind,
  SwarmEvent,
  SwarmGradeDelta,
  SwarmPhase,
  SwarmZone
} from '../shared/desktopContracts'
import type { ImageHistoryEntry } from '../shared/imageHistoryModel'
import type { VideoHistoryEntry } from '../shared/videoHistoryModel'
import type {
  AgentConfirmationResponseResult,
  AgentDownloadConfirmationRequest,
  DirectCutTelaApi,
  StudioAgentHostSetupResult,
  StudioAgentHostStatus,
  StudioByoaAgentInfo,
  StudioByoaStreamEvent,
  StudioMcpStatus,
  StudioToolCallResult,
  TelaAdoptExeResult,
  TelaAdoptModelDirResult,
  TelaConfigPatch,
  TelaDownloadPacksRequest,
  TelaDownloadPacksResult,
  TelaImportCustomModelRequest,
  TelaInstallVersionRequest,
  TelaInstallVersionResult
} from '../shared/telaIpcTypes'

export type {
  AgentConfirmationResponseResult,
  AgentDownloadConfirmationRequest,
  DirectCutTelaApi,
  StudioAgentHostSetupResult,
  StudioAgentHostStatus,
  StudioByoaAgentInfo,
  StudioByoaStreamEvent,
  StudioMcpStatus,
  StudioToolCallResult,
  TelaAdoptExeResult,
  TelaAdoptModelDirResult,
  TelaConfigPatch,
  TelaDownloadPacksRequest,
  TelaDownloadPacksResult,
  TelaImportCustomModelRequest,
  TelaInstallVersionRequest,
  TelaInstallVersionResult
}


export interface CapcutCryptoConfigIpcResult {
  ok?: boolean
  canceled?: boolean
  engineDir: string
  adapterPath: string
  defaultAdapterPath?: string
  configPath?: string
  error?: string
}

export interface DirectStudioBridgeApi {
  callTool<T = Record<string, unknown>>(name: string, args?: Record<string, unknown>): Promise<{ ok: boolean; data?: T; updatedRoomJson?: string; error?: string }>
  getMcpStatus(): Promise<StudioMcpStatus>
  getAgentConfigs(): Promise<Record<string, string>>
  detectAgentHosts(): Promise<StudioAgentHostStatus[]>
  setupAgentHost(host: string, transport?: 'stdio' | 'http', installSkills?: boolean): Promise<StudioAgentHostSetupResult>
  installAgentSkills(host: string): Promise<{ ok: boolean; destDir: string; installed: string[]; error?: string }>
  discoverByoaAgents(): Promise<StudioByoaAgentInfo[]>
  runByoaTurn(opts: {
    agentId: string
    model?: string
    prompt: string
    projectSummary?: string
  }): Promise<{ ok: boolean; error?: string }>
  cancelByoaTurn(): Promise<boolean>
  onByoaEvent(cb: (evt: StudioByoaStreamEvent) => void): () => void
  pickFile(opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }): Promise<string | null>
  saveFile(opts?: { title?: string; defaultPath?: string; filters?: Array<{ name: string; extensions: string[] }> }): Promise<string | null>
  openPath(targetPath: string): Promise<boolean>
  saveTempMask(dataUrl: string): Promise<string | null>
  saveDataUrlImage(
    dataUrl: string,
    suggestedName?: string
  ): Promise<{ ok: boolean; filePath?: string; error?: string }>
  copyText(text: string): Promise<boolean>
  readText(): Promise<string>
  readImage(): Promise<string | null>
  mediaUrl(filePath: string): string
}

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
  editOnlyMode?: boolean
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

export type {
  CaseLibraryId,
  CaseLibraryItem,
  LoadCaseResult,
  MagicAuthRequired,
  MagicConfig,
  MagicDagTask,
  MagicEffort,
  MagicGhostClip,
  MagicProviderKind,
  MagicShowOp,
  MagicShowPlan,
  MagicStageEvent,
  MagicStageNote,
  MagicStageState,
  ModelBundleFileSpec,
  ModelDownloadProgress,
  ModelKind,
  ModelMirrorMode,
  SwarmActionKind,
  SwarmEvent,
  SwarmGradeDelta,
  SwarmPhase,
  SwarmZone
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
  directUrl?: string
  license?: string
  licenseUrl?: string
  bundleFiles?: ModelBundleFileSpec[]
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
  ok?: boolean
  available: boolean
  path: string
  apiVersion: number
  versionString?: string
  executionProvider?: string
  epPreference?: string
  dmlAvailable?: boolean
  cudaAvailable?: boolean
  availableProviders?: string[]
  lastSessionEp?: string
}

export interface OnnxRuntimeEpStatus {
  ok: boolean
  available: boolean
  path: string
  apiVersion: number
  versionString: string
  executionProvider: string
  epPreference: string
  dmlAvailable: boolean
  cudaAvailable: boolean
  availableProviders: string[]
  lastSessionEp: string
}

export interface MatteTrackKeyframeBridge {
  time: number
  x: number
  y: number
}

export interface InteractiveMattePointTrackBridge {
  positive: boolean
  keyframes: MatteTrackKeyframeBridge[]
}

export interface TrackInteractiveMattePointsResult {
  ok: boolean
  clipId?: string
  pointTracks?: InteractiveMattePointTrackBridge[]
  trackedPoints?: number
  totalKeyframes?: number
  updatedRoomJson?: string
  error?: string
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
  queue?: import('../shared/telaEngineTypes').DownloadQueueState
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
  editOnlyMode?: boolean
  editOnlyForcedByEnv?: boolean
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

export interface FxPackageParamSpecBridge {
  id: string
  label: string
  labelZh?: string
  type: 'float' | 'int' | 'bool' | string
  defaultValue: number
  minValue: number
  maxValue: number
  step: number
  slot: number
}

export interface FxPackageManifestBridge {
  id: string
  name: string
  nameZh?: string
  version: string
  author: string
  license: string
  category: string
  kind: 'video' | 'audio' | 'transition' | string
  format: number
  description: string
  descriptionZh?: string
  packageDir: string
  fixtureCount: number
  params: FxPackageParamSpecBridge[]
  valid?: boolean
  validationError?: string
}

export interface FxPackageListResultBridge {
  ok: boolean
  generation: number
  searchDirs: string[]
  packages: FxPackageManifestBridge[]
  invalidPackages: FxPackageManifestBridge[]
  loadedCount?: number
  fallback?: boolean
  error?: string
}

export interface FxPackageFixtureCaseResultBridge {
  fixtureName: string
  passed: boolean
  meanAbsDiff: number
  maxAbsDiff: number
  detail: string
}

export interface FxPackageFixtureRunReportBridge {
  packageId: string
  kind: string
  ok: boolean
  passedCount: number
  totalCount: number
  error: string
  cases: FxPackageFixtureCaseResultBridge[]
}

export interface FxPackageFixtureBatchResultBridge {
  ok: boolean
  allPassed: boolean
  reports: FxPackageFixtureRunReportBridge[]
  error?: string
}

export interface ProjectImportReport {
  sourceFormat: string
  sourceFile?: string
  assetCount: number
  clipCount: number
  captionCount: number
  missingAssets: string[]
  degradedCount?: number
  variant?: string
  appVersion?: string
  draftVersion?: string | number
  draftNewVersion?: string | number
  rawPreservedCount?: number
  featureMatrix?: Record<string, unknown>
  otherTimelines?: Array<{ id?: string; name?: string; relativePath?: string }>
  encryption?: {
    l0?: string
    l1?: string
    l2?: string
    l3?: string
    [key: string]: unknown
  }
  mappedFeatureCounts?: Record<string, number>
  warnings: Array<{
    code: string
    message: string
    segmentId?: string
    materialId?: string
    feature?: string
    severity?: string
    rawPreserved?: boolean
  }>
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
  getCapcutCryptoConfig?: () => Promise<CapcutCryptoConfigIpcResult>
  saveCapcutCryptoConfig?: (patch: { engineDir?: string; adapterPath?: string }) => Promise<CapcutCryptoConfigIpcResult>
  pickCapcutEngineDir?: (defaultDir?: string) => Promise<CapcutCryptoConfigIpcResult>
  getDefaultExportDir?: () => Promise<string>
  readTranscripts?: (assetPaths: string[], projectFilePath?: string) => Promise<Record<string, TranscriptWordItem[]>>
  showMediaInFolder?: (filePath: string) => Promise<boolean>
  openPath?: (targetPath: string) => Promise<boolean>
  listSystemFonts?: () => Promise<string[]>
  extractWaveform: (filePath: string, peaksPerSec?: number, reversed?: boolean) => Promise<WaveformResult>
  setWindowFullscreen?: (flag: boolean) => Promise<boolean>
  isWindowFullscreen?: () => Promise<boolean>
  syncProject: (roomJson: string, title?: string, filePath?: string, onlyIfPristine?: boolean) => Promise<boolean>
  renderFrame: (timeSec: number, width: number, height: number) => Promise<RenderedFrame | null>
  getPreviewTransportStats?: () => Promise<PreviewTransportStats | null>
  reportPreviewBackend?: (backend: 'webgl2-pbo' | 'webgl2' | '2d') => Promise<boolean>
  audioControl: (cmd: string, ...args: unknown[]) => Promise<AudioSnapshot>
  getAudioMeters?: () => Promise<AudioSnapshot>
  getEnhanceProgress?: (assetId?: string) => Promise<EnhanceProgressSnapshot>
  openRoomDialog: (reportOnly?: boolean) => Promise<
    | { ok?: true; filePath: string; content?: string; sourceFilePath?: string; reportOnly?: boolean; title?: string; importReport?: ProjectImportReport }
    | { ok: false; filePath: string; reason: 'missing' | 'unreadable' | 'unsupported'; error?: string }
    | null
  >
  readRoomFile?: (filePath: string, reportOnly?: boolean) => Promise<
    | { ok?: true; filePath: string; content?: string; sourceFilePath?: string; reportOnly?: boolean; title?: string; importReport?: ProjectImportReport }
    | { ok: false; filePath: string; reason: 'missing' | 'unreadable' | 'unsupported'; error?: string }
    | null
  >
  consumePendingExternalFiles?: () => Promise<string[]>
  setDirtyState?: (state: { hasDirty: boolean; dirtyTitles: string[] }) => Promise<boolean>
  respondSaveAllBeforeQuit?: (ok: boolean) => Promise<boolean>
  saveRecoverySnapshot?: (tabId: string, title: string, roomJson: string) => Promise<{ ok: boolean; error?: string }>
  deleteRecoverySnapshot?: (tabId: string) => Promise<{ ok: boolean }>
  listRecoverySnapshots?: () => Promise<RecoverySnapshot[]>
  clearAllRecoverySnapshots?: () => Promise<{ ok: boolean }>
  saveRoomDialog: (roomJson: string, suggestedName: string, revision?: number) => Promise<string | null>
  saveRoomSilent: (filePath: string, roomJson: string, revision?: number) => Promise<{ ok: boolean; savedAt?: number; skippedStale?: boolean; error?: string }>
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

  initialEditOnlyMode?: boolean
  getMcpStatus: () => Promise<McpServerStatus | null>
  setMcpEnabled: (enabled: boolean) => Promise<McpServerStatus | null>
  setMcpEditOnlyMode?: (enabled: boolean) => Promise<McpServerStatus | null>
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
      oneClickStyled?: boolean
      preset?: string
    }
  ) => Promise<TranscribeMediaResponse>
  pickAudioRefFile?: () => Promise<string | null>
  readAudioPreviewDataUrl?: (filePath: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>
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
  getGpuTelemetry: () => Promise<import('../shared/gpuLiveTelemetry').GpuLiveMetrics>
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
  getModelDownloadQueue?: () => Promise<import('../shared/telaEngineTypes').DownloadQueueState>
  downloadModel?: (id: string) => Promise<{ ok: boolean; paused?: boolean; error?: string; snapshot: ModelManagerSnapshot }>
  pauseModelDownload?: (id?: string) => Promise<{ ok: boolean; paused: number; snapshot: ModelManagerSnapshot }>
  resumeModelDownload?: (id?: string) => Promise<{ ok: boolean; resumed: number; error?: string; snapshot: ModelManagerSnapshot }>
  cancelModelDownload?: (id: string) => Promise<boolean>
  cancelAllModelDownloads?: () => Promise<number>
  clearFinishedModelDownloads?: () => Promise<{ ok: boolean; cleared: number; snapshot: ModelManagerSnapshot }>
  removeModelDownloadTask?: (taskId: string) => Promise<{ ok: boolean; removed: boolean; snapshot: ModelManagerSnapshot }>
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
  onModelQueue?: (cb: (queue: import('../shared/telaEngineTypes').DownloadQueueState) => void) => () => void

  listFonts?: () => Promise<import('../shared/fontCatalogTypes').FontManagerSnapshot>
  getFontDownloadQueue?: () => Promise<import('../shared/telaEngineTypes').DownloadQueueState>
  downloadFont?: (id: string) => Promise<{ ok: boolean; taskId?: string; alreadyInstalled?: boolean; error?: string }>
  downloadFontPack?: (
    packId: import('../shared/fontCatalogTypes').FontPackId
  ) => Promise<{ ok: boolean; queuedCount: number; skippedCount: number; error?: string }>
  pauseFontDownload?: (id?: string) => Promise<{ ok: boolean; pausedCount: number }>
  resumeFontDownload?: (id?: string) => Promise<{ ok: boolean; resumedCount: number }>
  cancelFontDownload?: (id: string) => Promise<{ ok: boolean }>
  clearFinishedFontDownloads?: () => Promise<{ ok: boolean; removed: number }>
  removeFont?: (id: string) => Promise<{ ok: boolean; error?: string }>
  setFontMirror?: (
    mirror: import('../shared/fontCatalogTypes').FontMirrorMode,
    customBaseUrl?: string
  ) => Promise<{ ok: boolean; mirror: import('../shared/fontCatalogTypes').FontMirrorMode; customBaseUrl?: string; error?: string }>
  openFontsFolder?: () => Promise<{ ok: boolean; path: string }>
  importLocalFont?: (
    id: string,
    explicitPath?: string
  ) => Promise<{ ok: boolean; canceled?: boolean; error?: string; snapshot: import('../shared/fontCatalogTypes').FontManagerSnapshot }>
  onFontProgress?: (cb: (ev: import('../shared/fontCatalogTypes').FontDownloadProgress) => void) => () => void
  onFontQueue?: (cb: (queue: import('../shared/telaEngineTypes').DownloadQueueState) => void) => () => void

  watchFolders?: (entries: WatchedFolderDescriptor[]) => Promise<{ watched: number; activeIds: string[] }>
  unwatchFolders?: (folderId?: string) => Promise<boolean>
  syncDiskFolders?: (entries: WatchedFolderDescriptor[]) => Promise<DiskFolderScanResult[]>
  pickWatchFolder?: () => Promise<
    | { canceled: true }
    | { canceled: false; diskPath: string; name: string; files: string[] }
  >
  onDiskFolderChanged?: (cb: (ev: DiskFolderChangedEvent) => void) => () => void

  listCaseLibrary: () => Promise<CaseLibraryItem[]>
  loadCaseTemplate: (caseId: string, mode?: 'direct' | 'animated', variantId?: string) => Promise<LoadCaseResult>
  listSoundLibrary?: () => Promise<{
    ok: boolean
    libraryDir?: string
    license?: string
    error?: string
    items: Array<{
      id: string
      name_en: string
      name_zh: string
      category: string
      duration: number
      bpm?: number | null
      tags?: string[]
      filename: string
      absPath: string
      exists: boolean
      generator?: string
      sha256?: string
      bytes?: number
    }>
  }>
  readSoundLibraryPreview?: (soundId: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>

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
  listFxPackages?: () => Promise<FxPackageListResultBridge>
  reloadFxPackages?: (extraDirs?: string[]) => Promise<FxPackageListResultBridge>
  runFxPackageFixtures?: (pkgId?: string) => Promise<FxPackageFixtureBatchResultBridge>
  getOnnxRuntimeStatus?: () => Promise<OnnxRuntimeEpStatus>
  setOnnxExecutionProvider?: (pref: string) => Promise<OnnxRuntimeEpStatus>
  trackInteractiveMattePoints?: (
    clipId: string,
    opts?: { sampleStepSec?: number; windowRadius?: number; maxSamples?: number }
  ) => Promise<TrackInteractiveMattePointsResult>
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
  tela: DirectCutTelaApi
  music?: DirectCutMusicApi
  estimateRenderEta: (req?: RenderEtaRequest) => Promise<RenderEtaResult>
  explainRenderFailure: (rawError: string, lang?: FailureExplainLang) => Promise<ExplainedFailure>
  getSpendDeskSnapshot: () => Promise<SpendDeskSnapshot>
  setSpendDeskPolicy: (policy: Partial<SpendPolicy>) => Promise<SpendDeskSnapshot>
  approveSpendRequest: (approvalId: string, note?: string) => Promise<SpendApproveResult>
  rejectSpendRequest: (approvalId: string, note?: string) => Promise<{
    ok: boolean
    error?: string
    approval?: SpendPendingApproval
  }>
  imageHistory: {
    list: () => Promise<{ ok: boolean; items: ImageHistoryEntry[]; filePath?: string; backend?: 'sqlite' | 'json'; error?: string }>
    add: (entry: ImageHistoryEntry) => Promise<{ ok: boolean; items: ImageHistoryEntry[]; error?: string }>
    remove: (id: string) => Promise<{ ok: boolean; items: ImageHistoryEntry[]; error?: string }>
    clear: () => Promise<{ ok: boolean; items: ImageHistoryEntry[]; error?: string }>
    setFavorite: (id: string, favorite: boolean) => Promise<{ ok: boolean; items: ImageHistoryEntry[]; error?: string }>
  }
  videoHistory: {
    list: () => Promise<{ ok: boolean; items: VideoHistoryEntry[]; filePath?: string; backend?: 'sqlite' | 'json'; error?: string }>
    add: (entry: VideoHistoryEntry) => Promise<{ ok: boolean; items: VideoHistoryEntry[]; error?: string }>
    remove: (id: string) => Promise<{ ok: boolean; items: VideoHistoryEntry[]; error?: string }>
    clear: () => Promise<{ ok: boolean; items: VideoHistoryEntry[]; error?: string }>
    setFavorite: (id: string, favorite: boolean) => Promise<{ ok: boolean; items: VideoHistoryEntry[]; error?: string }>
  }
}

import type {
  CrewDeskSession,
  CrewDraftComparisonResult,
  CrewPresetId,
  CrewSpawnDeskOptions,
  CrewStateSnapshot,
  DirectorNote,
  CrewInboxItem,
  CrewMemoryProposal,
  CrewMemoryScope,
  CrewMemorySnapshot,
  CrewSendPromptOptions,
  CrewSendPromptResult,
  DirectorNoteInput,
  DirectorNoteStatus,
  DirectorNoteStorageInfo,
  GpuLockSnapshot
} from '../shared/agentCrewTypes'
import type {
  ExplainedFailure,
  RenderEtaRequest,
  RenderEtaResult,
  SpendApproveResult,
  SpendDeskSnapshot,
  SpendPendingApproval,
  SpendPolicy
} from '../shared/spendDeskTypes'
import type { DirectCutMusicApi } from '../shared/musicStudioTypes'
import type { FailureExplainLang } from '../shared/renderFailureExplainer'

export interface DirectCutCrewBridgeApi {
  getState: () => Promise<CrewStateSnapshot>
  spawnDesk: (opts?: CrewSpawnDeskOptions) => Promise<{ ok: boolean; desk?: CrewDeskSession; error?: string }>
  spawnPreset: (
    presetId: CrewPresetId,
    opts?: { agentId?: string; model?: string }
  ) => Promise<{
    ok: boolean
    presetId: CrewPresetId
    desks: CrewDeskSession[]
    errors: string[]
  }>
  sendPrompt: (
    deskId: string,
    prompt: string,
    projectSummary?: string,
    opts?: CrewSendPromptOptions
  ) => Promise<CrewSendPromptResult>
  queuePrompt: (
    deskId: string,
    prompt: string,
    noteIds?: string[]
  ) => Promise<{ ok: boolean; queueId?: string; queueLength?: number; desk?: CrewDeskSession; error?: string }>
  removeQueued: (deskId: string, queueId: string) => Promise<{ ok: boolean; desk?: CrewDeskSession; error?: string }>
  clearQueue: (deskId: string) => Promise<{ ok: boolean; removed: number; desk?: CrewDeskSession; error?: string }>
  flushQueue: (
    deskId: string,
    opts?: { projectSummary?: string; dryRun?: boolean }
  ) => Promise<{
    ok: boolean
    mergedCount: number
    combinedPrompt: string
    dispatched: boolean
    desk?: CrewDeskSession
    error?: string
  }>
  cancelDesk: (deskId: string) => Promise<boolean>
  closeDesk: (deskId: string) => Promise<{ ok: boolean; closed?: string; error?: string }>
  resolveNeedsYou: (
    deskId: string,
    approved: boolean,
    replyText?: string,
    projectSummary?: string,
    opts?: { autoContinue?: boolean; dryRun?: boolean }
  ) => Promise<{ ok: boolean; continued?: boolean; desk?: CrewDeskSession; error?: string }>
  getInbox: () => Promise<CrewInboxItem[]>
  getMemory: () => Promise<CrewMemorySnapshot>
  saveMemory: (scope: CrewMemoryScope, content: string) => Promise<CrewMemorySnapshot>
  proposeMemory: (
    scope: CrewMemoryScope,
    entry: string,
    meta?: { reason?: string; deskId?: string }
  ) => Promise<CrewMemoryProposal>
  acceptMemory: (proposalId: string) => Promise<{ ok: boolean; snapshot: CrewMemorySnapshot; error?: string }>
  rejectMemory: (proposalId: string) => Promise<{ ok: boolean; snapshot: CrewMemorySnapshot; error?: string }>
  compareDrafts: (deskIdA?: string, deskIdB?: string) => Promise<CrewDraftComparisonResult>
  mergeDraft: (deskId: string, opts?: { saveSnapshot?: boolean; discardLoserDeskId?: string }) => Promise<{
    ok: boolean
    diff?: Record<string, unknown>
    snapshotSaved?: boolean
    error?: string
  }>
  cancelGpuQueued: (ticketId: string) => Promise<boolean>
  addNote: (input: DirectorNoteInput) => Promise<DirectorNote>
  updateNote: (
    noteId: string,
    patch: { comment?: string; deskId?: string; status?: DirectorNoteStatus }
  ) => Promise<DirectorNote>
  removeNote: (noteId: string) => Promise<boolean>
  dispatchNotes: (noteIds?: string[], deskId?: string) => Promise<{
    ok: boolean
    count: number
    notes: DirectorNote[]
    prompt: string
    sendResult?: { ok: boolean; queued?: boolean; error?: string } | null
  }>
  resolveNotes: (noteIds?: string[], singleNoteId?: string) => Promise<DirectorNote[]>
  clearResolvedNotes: () => Promise<number>
  getNotesStorage: () => Promise<DirectorNoteStorageInfo>
  setNotesStorage: (customDir: string) => Promise<DirectorNoteStorageInfo>
  pickNotesStorageDir: () => Promise<{ canceled: boolean; storage: DirectorNoteStorageInfo }>
  captureFrame: (timecodeSec?: number) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>
  onStateUpdated: (cb: (snap: CrewStateSnapshot) => void) => () => void
  onGpuLockUpdated: (cb: (snap: GpuLockSnapshot) => void) => () => void
}

declare global {
  interface Window {
    directCut: DirectCutBridge
    directStudio: DirectStudioBridgeApi
    directCutCrew: DirectCutCrewBridgeApi
  }
}
