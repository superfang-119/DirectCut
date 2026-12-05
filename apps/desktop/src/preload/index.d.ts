export interface EngineStatus {
  addonLoaded: boolean
  gpuAvailable: boolean
  deviceName: string
  backendName: string
  gpuError: string
  audioAvailable: boolean
  version: string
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
  waveformRms?: number[]
  waveformRate?: number
}

export interface RenderedFrame {
  width: number
  height: number
  rgba: Uint8Array
}

export interface AudioSnapshot {
  timelineSec: number
  playing: boolean
  peakL: number
  peakR: number
  rmsL: number
  rmsR: number
  clipped: boolean
}

export interface ExportResult {
  ok: boolean
  error: string
  encoder: string
  framesWritten: number
  durationSec: number
}

export interface OpenEditroomBridge {
  getEngineStatus: () => Promise<EngineStatus>
  openImportDialog: () => Promise<string[]>
  probeMedia: (filePath: string) => Promise<ProbedMedia>
  renderThumbnail: (filePath: string, timeSec?: number, maxEdge?: number) => Promise<RenderedFrame | null>
  syncProject: (roomJson: string) => Promise<boolean>
  renderFrame: (timeSec: number, width: number, height: number) => Promise<RenderedFrame | null>
  audioControl: (cmd: string, ...args: unknown[]) => Promise<AudioSnapshot>
  openRoomDialog: () => Promise<{ filePath: string; content: string } | null>
  saveRoomDialog: (roomJson: string, suggestedName: string) => Promise<string | null>
  exportProject: (
    roomJson: string,
    opts: { format: 'mp4' | 'wav'; codec: 'h264' | 'hevc'; width: number; height: number; rangeOnly: boolean; suggestedName: string }
  ) => Promise<ExportResult>
  getPathForFile: (file: File) => string
}

declare global {
  interface Window {
    openEditroom: OpenEditroomBridge
  }
}
