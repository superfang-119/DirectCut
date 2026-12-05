export interface NativeProbeResult {
  ok: boolean
  version: string
  gpu: string
  passed: number
}

export interface OpenEditroomBridge {
  probeNative: () => Promise<NativeProbeResult>
  openRoomDialog: () => Promise<{ filePath: string; content: string } | null>
}

declare global {
  interface Window {
    openEditroom: OpenEditroomBridge
  }
}
