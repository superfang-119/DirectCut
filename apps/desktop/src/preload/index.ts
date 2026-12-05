import { contextBridge, ipcRenderer } from 'electron'

export interface NativeProbeResult {
  ok: boolean
  version: string
  gpu: string
  passed: number
}

const api = {
  probeNative: (): Promise<NativeProbeResult> => ipcRenderer.invoke('native:probe'),
  openRoomDialog: (): Promise<{ filePath: string; content: string } | null> =>
    ipcRenderer.invoke('project:open-dialog')
}

contextBridge.exposeInMainWorld('openEditroom', api)
