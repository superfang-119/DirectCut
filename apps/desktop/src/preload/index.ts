import { contextBridge, ipcRenderer, webUtils } from 'electron'

const api = {
  getEngineStatus: () => ipcRenderer.invoke('engine:status'),
  openImportDialog: () => ipcRenderer.invoke('media:import-dialog'),
  probeMedia: (filePath: string) => ipcRenderer.invoke('media:probe', filePath),
  renderThumbnail: (filePath: string, timeSec = 0.5, maxEdge = 320) =>
    ipcRenderer.invoke('media:thumbnail', filePath, timeSec, maxEdge),
  syncProject: (roomJson: string) => ipcRenderer.invoke('project:sync', roomJson),
  renderFrame: (timeSec: number, width: number, height: number) =>
    ipcRenderer.invoke('project:render-frame', timeSec, width, height),
  audioControl: (cmd: string, ...args: unknown[]) => ipcRenderer.invoke('audio:control', cmd, ...args),
  openRoomDialog: () => ipcRenderer.invoke('project:open-dialog'),
  saveRoomDialog: (roomJson: string, suggestedName: string) =>
    ipcRenderer.invoke('project:save-dialog', roomJson, suggestedName),
  exportProject: (
    roomJson: string,
    opts: { format: 'mp4' | 'wav'; codec: 'h264' | 'hevc'; width: number; height: number; rangeOnly: boolean; suggestedName: string }
  ) => ipcRenderer.invoke('project:export', roomJson, opts),
  getPathForFile: (file: File) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('openEditroom', api)
