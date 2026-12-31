// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut v2.0.0 Tela 引擎 IPC 与 Studio 主进程共享契约类型。
 * 零 Electron / DOM / Node 运行时依赖，供 main / preload / renderer 共同复用。
 */

import type {
  AdoptScanResult,
  DeletePackImpact,
  DeletePackResult,
  DownloadAuthorizationResult,
  DownloadProgressEvent,
  DownloadTask,
  EngineStatusSnapshot,
  GpuHardwareProfile,
  ModelCatalog,
  ModelPackStatus,
  ModelPresetId,
  ModelQuantVariant,
  NetworkSettings,
  RegisteredModelFile,
  TelaCudaVariant,
  TelaLocalConfig,
  TelaModelSubdir,
  TelaRuntimePrefs,
  TelaVersionEntry,
  TelaVersionListItem,
  VramTierPresetId
} from './telaEngineTypes'

/** Agent 通过 `manage_engine` 触发的 >阈值或未确认许可弹窗请求 */
export interface AgentDownloadConfirmationRequest {
  confirmationId: string
  action: 'install_tela' | 'download_models'
  version?: string
  packIds?: string[]
  preset?: ModelPresetId
  cudaVariant?: TelaCudaVariant
  includeW4a4?: boolean
  quantVariant?: ModelQuantVariant
  authorization: DownloadAuthorizationResult
  requestedAt?: string
}

/** 安装 Tela 版本请求选项 */
export interface TelaInstallVersionRequest {
  version?: string
  cudaVariant?: TelaCudaVariant
  includeW4a4?: boolean
  activate?: boolean
  initiatedByAgent?: boolean
  gpu?: GpuHardwareProfile
}

/** 安装 Tela 版本结果 */
export interface TelaInstallVersionResult {
  ok: boolean
  needsUserConfirmation?: boolean
  authorization?: DownloadAuthorizationResult
  installedVersion?: TelaVersionEntry
  errorCode?: string
  error?: string
}

/** 批量下载模型包请求 */
export interface TelaDownloadPacksRequest {
  packIds?: string[]
  preset?: ModelPresetId
  quantVariant?: ModelQuantVariant
  gpu?: GpuHardwareProfile
  includeOptional?: boolean
  initiatedByAgent?: boolean
}

/** 批量下载模型包结果 */
export interface TelaDownloadPacksResult {
  ok: boolean
  needsUserConfirmation?: boolean
  authorization?: DownloadAuthorizationResult
  enqueuedTasks: DownloadTask[]
  skippedInstalledKeys: string[]
  localImportOnlyPacks: string[]
  error?: string
}

/** 导入本地或自定义远程模型请求 */
export interface TelaImportCustomModelRequest {
  sourcePath?: string
  remoteUrl?: string
  repo?: string
  remotePath?: string
  revision?: string
  filename?: string
  targetSubdir: TelaModelSubdir
  packId?: string
  copyToModelsDir?: boolean
  expectedSha256?: string
}

/** Tela 引擎配置更新补丁 */
export interface TelaConfigPatch {
  modelsDir?: string
  extraModelDirs?: string[]
  network?: Partial<NetworkSettings>
  agentConfirmThresholdGb?: number
  runtime?: Partial<TelaRuntimePrefs>
  vramTierPreset?: VramTierPresetId
}

/** 接管已有 `tela.exe` 结果 */
export interface TelaAdoptExeResult {
  ok: boolean
  canceled?: boolean
  entry?: TelaVersionEntry
  error?: string
}

/** 接管已有模型目录结果 */
export interface TelaAdoptModelDirResult {
  ok: boolean
  canceled?: boolean
  scan?: AdoptScanResult
  error?: string
}

/** 用户响应 Agent 确认弹窗后的续跑结果 */
export interface AgentConfirmationResponseResult {
  ok: boolean
  confirmationId: string
  approved: boolean
  action?: 'install_tela' | 'download_models'
  needsUserConfirmation?: boolean
  authorization?: DownloadAuthorizationResult
  installResult?: TelaInstallVersionResult
  downloadResult?: TelaDownloadPacksResult
  error?: string
}

/** 暴露在 `window.directCut.tela` 上的完整 Tela 引擎与模型管理 API */
export interface DirectCutTelaApi {
  getStatus: (gpu?: GpuHardwareProfile) => Promise<EngineStatusSnapshot>
  getCatalog: () => Promise<ModelCatalog>
  listVersions: (opts?: { refreshRemote?: boolean }) => Promise<TelaVersionListItem[]>
  installVersion: (opts?: TelaInstallVersionRequest) => Promise<TelaInstallVersionResult>
  activateVersion: (idOrTag: string) => Promise<{ ok: boolean; activeVersion?: TelaVersionEntry; error?: string }>
  uninstallVersion: (id: string) => Promise<{ ok: boolean; deletedFromDisk: boolean; error?: string }>
  adoptExe: (
    exePath?: string,
    opts?: { versionHint?: string; activate?: boolean; notes?: string }
  ) => Promise<TelaAdoptExeResult>
  adoptModelDir: (
    dirPath?: string,
    opts?: { asPrimary?: boolean; verifySha256InBackground?: boolean }
  ) => Promise<TelaAdoptModelDirResult>
  adoptRootDir: (
    rootDir?: string
  ) => Promise<{
    ok: boolean
    canceled?: boolean
    exePath?: string
    modelsDir?: string
    modelScan?: { recognizedCount?: number; scannedDir?: string } | null
    status?: EngineStatusSnapshot
    error?: string
  }>
  onConfigChanged: (cb: (status: EngineStatusSnapshot) => void) => () => void
  listPacks: (opts?: { quantVariant?: ModelQuantVariant; gpu?: GpuHardwareProfile }) => Promise<ModelPackStatus[]>
  downloadPacks: (req: TelaDownloadPacksRequest) => Promise<TelaDownloadPacksResult>
  pauseDownload: (id?: string) => Promise<boolean | number>
  resumeDownload: (id?: string) => Promise<boolean | number>
  cancelDownload: (id?: string) => Promise<{ ok: boolean; canceled: number }>
  clearFinishedDownloads?: () => Promise<{ ok: boolean; cleared: number; queue?: DownloadProgressEvent['queue'] }>
  removeDownload?: (id: string) => Promise<{ ok: boolean; removed: boolean; queue?: DownloadProgressEvent['queue'] }>
  inspectDeletePackImpact: (packId: string) => Promise<{ ok: boolean; impact?: DeletePackImpact; error?: string }>
  deletePack: (packId: string, opts?: { deleteDiskFiles?: boolean }) => Promise<DeletePackResult>
  importCustomModel: (
    req: TelaImportCustomModelRequest
  ) => Promise<{ ok: boolean; file?: RegisteredModelFile; task?: DownloadTask; error?: string }>
  acceptLicense: (
    licenseId: string,
    meta?: { repo?: string; url?: string; version?: string }
  ) => Promise<{ ok: boolean; config?: TelaLocalConfig; error?: string }>
  setConfig: (patch: TelaConfigPatch) => Promise<{ ok: boolean; status?: EngineStatusSnapshot; error?: string }>
  refreshCatalog: () => Promise<{
    ok: boolean
    updatedTelaReleases: number
    updatedModelFiles: number
    catalog?: ModelCatalog
    error?: string
  }>
  pickDirectory: (title?: string) => Promise<string | null>
  pickFile: (opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => Promise<string | null>
  respondAgentConfirmation: (
    confirmationId: string,
    approved: boolean,
    acceptedLicenseIds?: string[]
  ) => Promise<AgentConfirmationResponseResult>
  onProgress: (cb: (ev: DownloadProgressEvent) => void) => () => void
  onConfirmationRequired: (cb: (req: AgentDownloadConfirmationRequest) => void) => () => void
}

// ==================== DirectStudio 桥接共享类型（零 Renderer 依赖） ====================

export interface StudioAgentHostStatus {
  host: string
  label: string
  configPath: string
  detected: boolean
  configExists: boolean
  configured: boolean
  transportMode: string
}

export interface StudioAgentHostSetupResult {
  ok: boolean
  host: string
  label: string
  transport: string
  configPath: string
  skillsInstalled?: boolean
  error?: string
}

export interface StudioByoaAgentInfo {
  id: string
  label: string
  binary: string
  installed: boolean
  resolvedPath: string
  defaultModels: string[]
  mcpConfigured: boolean
  mcpTransport: string
  description: string
}

export interface StudioByoaStreamEvent {
  type: 'start' | 'log' | 'assistant' | 'tool' | 'done' | 'error'
  agentId: string
  model?: string
  text: string
  exitCode?: number
  timestamp: string
}

export interface StudioMcpStatus {
  running: boolean
  port: number
  url: string
  toolCount: number
}

export interface StudioToolCallResult<T = Record<string, unknown>> {
  ok: boolean
  data?: T
  imageBase64?: string
  imageMime?: string
  error?: string
}
