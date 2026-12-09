import { app } from 'electron'
import { existsSync } from 'fs'
import { createRequire } from 'module'
import { dirname, resolve } from 'path'

export interface NativeEngineStatus {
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

export interface NativeProbeMedia {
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
  waveformRms?: Float32Array
  waveformRate?: number
}

export interface NativeRenderedFrame {
  width: number
  height: number
  rgba: Buffer
  preloadHit?: boolean
  transportMode?: string
  composeMs?: number
}

export interface NativePreviewTransportStats {
  transportMode: string
  stagingRingReuses?: number
  stagingRingAllocs?: number
  sharedRingAvailable?: boolean
  sharedTextureSupport?: boolean
  useHdr16fPreview?: boolean
  lastComposeMs?: number
  [extra: string]: unknown
}

export interface NativeOnnxRuntimeStatus {
  available: boolean
  path: string
  apiVersion: number
  version?: string
}

export interface NativeAudioTrackMeter {
  peakL: number
  peakR: number
  peakDb: number
  clipped: boolean
}

export interface NativeAudioSnapshot {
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
  tracks?: Record<string, NativeAudioTrackMeter>
}

export interface NativeEnhanceProgress {
  active: boolean
  progress: number
  stage?: string
  assetId?: string
  items?: Record<string, { active?: boolean; progress: number; stage?: string }>
}

export interface NativeExportResult {
  ok: boolean
  error: string
  encoder: string
  framesWritten: number
  durationSec: number
  measuredLufs?: number
  truePeakDbtp?: number
}

export interface NativeFcpxmlResult {
  ok: boolean
  error: string
  outputPath?: string
}

export interface NativeMcpDispatchResult {
  parseError: boolean
  isNotification: boolean
  responseJson: string
  liveProjectMutated: boolean
  updatedRoomJson?: string
  playbackChanged: boolean
  playbackAction: string
  playbackTime: number
  uiChanged?: boolean
  uiPatchJson?: string
  projectMetaChanged?: boolean
  projectTitle?: string
  projectFilePath?: string
  swarmEventJson?: string
  committedShowDiffJson?: string
}

export interface NativeCommitDraftResult {
  ok: boolean
  updatedRoomJson?: string
  baseRoomJson?: string
  finalRoomJson?: string
  planOps?: Array<Record<string, unknown>>
  ghostClips?: Array<Record<string, unknown>>
}

export interface NativeAutoEditResult {
  ok: boolean
  error?: string
  roomJson?: string
  baseRoomJson?: string
  finalRoomJson?: string
  showOps?: Array<Record<string, unknown>>
  ghostClips?: Array<Record<string, unknown>>
  summary?: string
}

interface CoreAddonModule {
  getCoreInfo: () => {
    version: string
    gpuEngine: string
    mediaEngine: string
    audioEngine: string
    mcpTools?: number
    ffmpegVersion?: string
    avfilterAvailable?: boolean
    libassAvailable?: boolean
    ffmpegCliPath?: string
  }
  initEngine: (shaderDir: string) => {
    gpuAvailable: boolean
    deviceName: string
    backendName: string
    gpuError: string
    audioAvailable: boolean
  }
  shutdownEngine?: () => boolean
  probeMedia: (filePath: string) => NativeProbeMedia
  probeMediaBatchAsync?: (filePaths: string[]) => Promise<NativeProbeMedia[]>
  renderThumbnailJpegAsync?: (filePath: string, timeSec: number, maxEdge: number) => Promise<Buffer | null>
  renderAssetFrameAsync?: (
    filePath: string,
    timeSec: number,
    width: number,
    height: number
  ) => Promise<NativeRenderedFrame | null>
  extractFilmstripAsync?: (
    filePath: string,
    timesSec: number[],
    maxEdge: number,
    gradeJson?: string
  ) => Promise<Array<Buffer | null>>
  extractWaveformAsync?: (
    filePath: string,
    peaksPerSec: number,
    reversed?: boolean
  ) => Promise<{ waveformRms: Float32Array; waveformRate: number }>
  analyzeMediaAsync?: (filePath: string, kind: string) => Promise<string>
  setProjectJson: (roomJson: string, title?: string, filePath?: string) => boolean
  renderFrame: (timeSec: number, width: number, height: number) => NativeRenderedFrame
  renderFrameAsync?: (timeSec: number, width: number, height: number) => Promise<NativeRenderedFrame>
  renderFrameRawRgbaAsync?: (timeSec: number, width: number, height: number) => Promise<NativeRenderedFrame>
  getPreviewTransportStats?: () => NativePreviewTransportStats
  setHdr16fPreview?: (enabled: boolean) => boolean
  warmAssetCacheAsync?: (filePath: string) => Promise<boolean>
  getOnnxRuntimeStatus?: () => NativeOnnxRuntimeStatus
  setOnnxRuntimeDll?: (dllPath: string) => NativeOnnxRuntimeStatus | boolean
  setOnnxRuntimePath?: (dllPath: string) => NativeOnnxRuntimeStatus | boolean
  compileIntentSlots?: (...args: unknown[]) => string
  renderThumbnail: (filePath: string, timeSec: number, maxEdge: number) => NativeRenderedFrame | null
  audioControl: (cmd: string, ...args: unknown[]) => NativeAudioSnapshot
  getAudioMeters?: () => NativeAudioSnapshot
  getEnhanceProgress?: (assetId?: string) => NativeEnhanceProgress
  exportProject: (roomJson: string, options: Record<string, unknown>) => NativeExportResult
  exportProjectAsync?: (roomJson: string, options: Record<string, unknown>) => Promise<NativeExportResult>
  exportProjectWithProgress?: (
    optsJson: string,
    onProgress: (ev: { jobId: string; progress: number; stage: string; etaSec?: number }) => void
  ) => Promise<{
    ok: boolean
    jobId?: string
    cancelled?: boolean
    outputPath?: string
    bytes?: number
    encoder?: string
    loudnessLufs?: number
    measuredLufs?: number
    truePeakDbtp?: number
    error?: string
  }>
  cancelExport?: (jobId: string) => boolean
  exportFcpxml: (roomJson: string, title: string, outputPath: string) => NativeFcpxmlResult
  computeFrameHistogram64: (timeSec: number) => Float32Array
  getBuiltInLooks: () => string[]
  mcpDispatch: (reqJson: string, clientName?: string, draftToken?: string) => NativeMcpDispatchResult
  mcpToolList: () => string
  syncUiState?: (uiStateJson: string) => boolean
  setSamplesDir?: (dir: string) => boolean
  analyzeMedia: (filePath: string, kind: string) => string
  autoEdit: () => NativeAutoEditResult
  autoEditAsync?: () => Promise<NativeAutoEditResult>
  searchMedia: (shows: string, said: string) => string
  planMagicFastPath?: (
    prompt: string,
    playheadSec: number,
    selectedClipId: string,
    effort?: 'low' | 'medium' | 'high'
  ) => string
  openDraft?: () => string
  computeDraftDiff?: (token: string) => string
  commitDraft?: (token: string) => NativeCommitDraftResult
  discardDraft?: (token: string) => boolean
  describeSwarmEvent?: (clientName: string, toolName: string, argsJson: string) => string
  // v1.1.0 & v1.2.0 Surpass APIs
  removeSilences?: (optsJson: string) => unknown
  removeSilencesAsync?: (optsJson: string) => Promise<unknown>
  computeVideoScopes?: (timeSec: number) => unknown
  importCaptionsFile?: (roomJson: string, filePath: string, replace?: boolean) => unknown
  exportCaptionsFile?: (roomJson: string, filePath: string, format?: string) => unknown
  runProjectHealthCheck?: (roomJson: string, optsJson?: string) => unknown
  runProjectHealthCheckAsync?: (roomJson: string, optsJson?: string) => Promise<unknown>
  transcribeMedia?: (roomJson: string, optsJson?: string) => {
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
  transcribeMediaAsync?: (roomJson: string, optsJson?: string) => Promise<{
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
  }>
  buildMagicShowDiff?: (baseRoomJson: string, finalRoomJson: string) => string
}

let loadedAddon: CoreAddonModule | null = null
let cachedStatus: NativeEngineStatus | null = null

function locateAddonPath(): string | null {
  const candidates = [
    resolve(app.getAppPath(), '..', '..', 'native', 'build-addon', 'Release', 'directcut_core.node'),
    resolve(app.getAppPath(), '..', '..', '..', '..', 'native', 'build-addon', 'Release', 'directcut_core.node'),
    resolve(app.getAppPath(), '..', '..', 'native', 'build-addon', 'addon', 'Release', 'directcut_core.node'),
    resolve(__dirname, '..', '..', '..', '..', 'native', 'build-addon', 'Release', 'directcut_core.node'),
    resolve(process.cwd(), 'native', 'build-addon', 'Release', 'directcut_core.node'),
    resolve(process.cwd(), '..', '..', 'native', 'build-addon', 'Release', 'directcut_core.node'),
    resolve(process.resourcesPath, 'native', 'directcut_core.node')
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

export function getNativeAddon(): CoreAddonModule | null {
  if (loadedAddon) return loadedAddon
  const addonPath = locateAddonPath()
  if (!addonPath) return null

  // Ensure Windows LoadLibrary finds wgpu_native.dll & FFmpeg LGPL DLLs placed beside the .node binary.
  const dir = dirname(addonPath)
  const sep = process.platform === 'win32' ? ';' : ':'
  if (!(process.env.PATH || '').includes(dir)) {
    process.env.PATH = `${dir}${sep}${process.env.PATH || ''}`
  }

  try {
    const req = createRequire(import.meta.url)
    loadedAddon = req(addonPath) as CoreAddonModule
    const shaderDir = resolve(dir, 'shaders')
    const init = loadedAddon.initEngine(shaderDir)
    const info = loadedAddon.getCoreInfo()
    cachedStatus = {
      addonLoaded: true,
      gpuAvailable: init.gpuAvailable,
      deviceName: init.deviceName,
      backendName: init.backendName,
      gpuError: init.gpuError,
      audioAvailable: init.audioAvailable,
      version: info.version,
      ffmpegVersion: info.ffmpegVersion,
      avfilterAvailable: info.avfilterAvailable,
      libassAvailable: info.libassAvailable,
      ffmpegCliPath: info.ffmpegCliPath
    }
    return loadedAddon
  } catch (err) {
    cachedStatus = {
      addonLoaded: false,
      gpuAvailable: false,
      deviceName: 'Unavailable',
      backendName: 'None',
      gpuError: err instanceof Error ? err.message : String(err),
      audioAvailable: false,
      version: '1.0.0'
    }
    return null
  }
}

export function getEngineStatus(): NativeEngineStatus {
  if (!cachedStatus) {
    getNativeAddon()
  }
  return (
    cachedStatus ?? {
      addonLoaded: false,
      gpuAvailable: false,
      deviceName: 'Addon not built (run pnpm build:addon)',
      backendName: 'None',
      gpuError: 'directcut_core.node not found',
      audioAvailable: false,
      version: '1.0.0'
    }
  )
}

export function shutdownNativeEngine(): void {
  try {
    loadedAddon?.shutdownEngine?.()
  } catch {
    // ignore teardown errors during app quit
  }
}
