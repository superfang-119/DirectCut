// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (Fang Zhiwei) (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut v2.0.0 Tela 引擎与模型库总控管理器。
 *
 * 职责覆盖 12 号规划全部核心模块：
 * 1. 原子读写 `%APPDATA%\DirectCut\engines\tela.json`（与 C++ 阶段 1.6 键名 100% 对齐）；
 * 2. 读取与联网刷新 `resources/engines/tela-catalog.json`（源码不写死任何下载地址与模型文件名）；
 * 3. Tela 多版本生命周期管理（列表/安装/校验 SHA256SUMS.txt/安全解压/切换/卸载/接管已有 tela.exe）；
 * 4. 模型库管理（推荐配置/GPU 变体推荐/共享文件去重/已有目录零下载接管与后台低优先级 SHA-256 校验/自定义导入/引用计数安全删除）；
 * 5. AI 能力就绪度精确计算（15 项能力 ready / missing 与缺失文件清单）；
 * 6. 许可确认与 Agent 5 GB 安全门禁（严禁替用户静默确认许可）。
 */

import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import {
  ALL_CAPABILITIES_DISABLED,
  CAPABILITY_IDS,
  VRAM_TIER_PRESETS,
  createDefaultNetworkSettings,
  createDefaultTelaRuntimePrefs,
  buildTelaCudaRecommendation,
  normalizeModelResidencyPrefs,
  makeModelFileKey,
  type AdoptScanEntry,
  type AdoptScanResult,
  type CapabilityId,
  type CapabilityReadiness,
  type DeletePackImpact,
  type DeletePackResult,
  type DiskSpaceInfo,
  type DownloadAuthorizationRequest,
  type DownloadAuthorizationResult,
  type DownloadConfirmationReason,
  type DownloadProgressEvent,
  type DownloadTask,
  type EngineStatusSnapshot,
  type GpuHardwareProfile,
  type LicenseSpec,
  type ModelCatalog,
  type ModelFileSpec,
  type ModelFileStatus,
  type ModelPackSpec,
  type ModelPackStatus,
  type ModelPackVariant,
  type ModelPresetId,
  type ModelQuantVariant,
  type NetworkSettings,
  type RegisteredModelFile,
  type TelaCudaBuildRecommendation,
  type TelaCudaVariant,
  type TelaLocalConfig,
  type TelaModelResidencyMode,
  type TelaModelResidencyPrefs,
  type TelaModelSubdir,
  type TelaReleaseAsset,
  type TelaReleaseEntry,
  type TelaRuntimePrefs,
  type TelaVersionEntry,
  type TelaVersionListItem,
  type VramTierPresetId
} from '../shared/telaEngineTypes'
import {
  computeFileSha256,
  DownloadEngineError,
  fetchTextWithNetwork,
  parseSha256Sums,
  queryDiskSpace,
  resolveGitHubReleaseAssetUrl,
  resolveGitHubReleasesApiUrl,
  resolveHuggingFaceApiUrl,
  resolveHuggingFaceUrl,
  TelaDownloadEngine,
  writeJsonAtomic
} from './telaDownloadEngine'

const MODEL_WEIGHT_EXTENSIONS = new Set(['.safetensors', '.bin', '.pt', '.pth', '.ckpt', '.gguf', '.onnx'])
const DEFAULT_AGENT_CONFIRM_THRESHOLD_GB = 5

/** 解析 `%APPDATA%\DirectCut\engines\tela.json` 默认路径 */
export function resolveTelaConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.DIRECTCUT_TELA_CONFIG_PATH?.trim()
  if (override) return resolve(override)
  if (process.platform === 'win32') {
    const appData = env.APPDATA?.trim() || join(homedir(), 'AppData', 'Roaming')
    return join(appData, 'DirectCut', 'engines', 'tela.json')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'DirectCut', 'engines', 'tela.json')
  }
  const xdg = env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config')
  return join(xdg, 'DirectCut', 'engines', 'tela.json')
}

/** 解析 `%LOCALAPPDATA%\DirectCut\engines\tela` 默认安装根目录 */
export function resolveTelaInstallRoot(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.DIRECTCUT_TELA_INSTALL_DIR?.trim()
  if (override) return resolve(override)
  if (process.platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || join(homedir(), 'AppData', 'Local')
    return join(localAppData, 'DirectCut', 'engines', 'tela')
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'DirectCut', 'engines', 'tela')
  }
  const xdgData = env.XDG_DATA_HOME?.trim() || join(homedir(), '.local', 'share')
  return join(xdgData, 'DirectCut', 'engines', 'tela')
}

/** 解析默认 `resources/engines/tela-catalog.json` 路径 */
export function resolveDefaultTelaCatalogPath(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.DIRECTCUT_TELA_CATALOG_PATH?.trim()
  if (override) return resolve(override)

  const candidates: string[] = []
  const resPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  if (resPath) {
    candidates.push(join(resPath, 'engines', 'tela-catalog.json'))
  }
  try {
    const thisDir = dirname(fileURLToPath(import.meta.url))
    candidates.push(resolve(thisDir, '../../../../resources/engines/tela-catalog.json'))
    candidates.push(resolve(thisDir, '../../../resources/engines/tela-catalog.json'))
    candidates.push(resolve(thisDir, '../../resources/engines/tela-catalog.json'))
  } catch {
    // 忽略非 ESM 场景
  }
  candidates.push(resolve(process.cwd(), 'resources/engines/tela-catalog.json'))
  candidates.push(resolve(process.cwd(), '../../resources/engines/tela-catalog.json'))

  for (const cand of candidates) {
    if (existsSync(cand)) return cand
  }
  return candidates[0] || resolve(process.cwd(), 'resources/engines/tela-catalog.json')
}

/** 规范化版本号（去除前导 v/V 与后缀空白） */
export function normalizeSemver(raw: string): string {
  const trimmed = (raw || '').trim()
  const m = /v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(trimmed)
  return m ? m[1] : trimmed.replace(/^[vV]/, '')
}

/** 比较两个语义化版本号（>0 表示 a > b，0 表示相等，<0 表示 a < b） */
export function compareSemver(a: string, b: string): number {
  const pa = normalizeSemver(a).split(/[-+]/)[0].split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = normalizeSemver(b).split(/[-+]/)[0].split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length, 3)
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0
    const db = pb[i] || 0
    if (da !== db) return da - db
  }
  return 0
}

/** 按显卡架构与显存自动推荐量化变体 */
export function recommendQuantVariantForGpu(
  catalog: ModelCatalog,
  gpu?: GpuHardwareProfile
): {
  quant: Exclude<ModelQuantVariant, 'auto'>
  fallbackOrder: Array<Exclude<ModelQuantVariant, 'auto'>>
  ruleId: string
  rationaleZh: string
} {
  if (gpu) {
    for (const rule of catalog.gpuVariantRules) {
      const smOk =
        (rule.minSmArch === undefined || (gpu.smArch !== undefined && gpu.smArch >= rule.minSmArch)) &&
        (rule.maxSmArch === undefined || (gpu.smArch !== undefined && gpu.smArch <= rule.maxSmArch))
      const vramOk =
        (rule.minVramMib === undefined || (gpu.totalVramMib !== undefined && gpu.totalVramMib >= rule.minVramMib)) &&
        (rule.maxVramMib === undefined || (gpu.totalVramMib !== undefined && gpu.totalVramMib <= rule.maxVramMib))
      // Blackwell 规则要求明确检测到 smArch；低显存规则要求明确检测到显存
      const hasCriteria =
        (rule.minSmArch !== undefined && gpu.smArch !== undefined) ||
        (rule.maxVramMib !== undefined && gpu.totalVramMib !== undefined) ||
        (rule.minVramMib !== undefined && gpu.totalVramMib !== undefined)
      if (hasCriteria && smOk && vramOk) {
        return {
          quant: rule.recommendedQuant,
          fallbackOrder: rule.fallbackOrder,
          ruleId: rule.id,
          rationaleZh: rule.rationaleZh
        }
      }
    }
  }
  const stdRule = catalog.gpuVariantRules.find((r) => r.id === 'standard') || catalog.gpuVariantRules[0]
  return {
    quant: stdRule?.recommendedQuant || 'int8_convrot',
    fallbackOrder: stdRule?.fallbackOrder || ['int8_convrot', 'int4', 'default'],
    ruleId: stdRule?.id || 'standard',
    rationaleZh: stdRule?.rationaleZh || '默认使用通用 int8_convrot 量化变体。'
  }
}

/** 为指定模型包选取最合适的量化变体 */
export function selectPackVariant(
  pack: ModelPackSpec,
  catalog: ModelCatalog,
  quantVariant: ModelQuantVariant = 'auto',
  gpu?: GpuHardwareProfile
): ModelPackVariant {
  if (quantVariant !== 'auto' && pack.variants[quantVariant]) {
    return pack.variants[quantVariant]
  }
  const rec = recommendQuantVariantForGpu(catalog, gpu)
  const order =
    quantVariant !== 'auto'
      ? [quantVariant, ...rec.fallbackOrder, pack.defaultVariant]
      : [...rec.fallbackOrder, pack.defaultVariant]
  for (const key of order) {
    if (pack.variants[key]) return pack.variants[key]
  }
  const firstKey = Object.keys(pack.variants)[0]
  return pack.variants[firstKey]
}

/** 判断路径是否严格位于指定根目录内部（防路径穿越删除） */
function isPathStrictlyInsideDir(rootDir: string, targetPath: string): boolean {
  let rootNorm = resolve(rootDir)
  let targetNorm = resolve(targetPath)
  try {
    rootNorm = realpathSync(rootNorm)
  } catch {
    // 忽略尚未存在
  }
  try {
    targetNorm = realpathSync(targetNorm)
  } catch {
    // 忽略尚未存在
  }
  if (process.platform === 'win32') {
    rootNorm = rootNorm.toLowerCase()
    targetNorm = targetNorm.toLowerCase()
  }
  const rel = relative(rootNorm, targetNorm)
  if (!rel || rel === '.' || isAbsolute(rel)) return false
  return !rel.split(/[\\/]/).includes('..')
}

/**
 * 纯 Node 内置标准 ZIP 安全解压器（防 Zip-Slip 路径穿越）。
 * 支持 Stored (0) 与 Deflated (8)；遇到 ZIP64 时自动回退至系统自带 `tar -xf`。
 */
export function extractZipSafe(zipPath: string, destDir: string): string[] {
  const absDest = resolve(destDir)
  mkdirSync(absDest, { recursive: true })
  const stat = statSync(zipPath)

  // 超大归档或潜在 ZIP64 回退至系统 bsdtar（Windows 10/11、macOS、Linux 均内置）
  if (stat.size > 1_800_000_000) {
    execFileSync('tar', ['-xf', zipPath, '-C', absDest], { stdio: 'pipe', timeout: 120_000 })
    return listFilesRecursive(absDest)
  }

  const buf = readFileSync(zipPath)
  // 从文件尾部查找 EOCD 签名 (0x06054b50)
  const minEocdOffset = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= minEocdOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) {
    throw new DownloadEngineError('EXTRACT_FAILED', `无效的 ZIP 归档（未找到 EOCD 头）: ${zipPath}`)
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16)
  if (totalEntries === 0xffff || centralDirOffset === 0xffffffff) {
    execFileSync('tar', ['-xf', zipPath, '-C', absDest], { stdio: 'pipe', timeout: 120_000 })
    return listFilesRecursive(absDest)
  }

  const extractedFiles: string[] = []
  let ptr = centralDirOffset

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) {
      throw new DownloadEngineError('EXTRACT_FAILED', `ZIP Central Directory 条目损坏 (index=${i})`)
    }
    const method = buf.readUInt16LE(ptr + 10)
    const compressedSize = buf.readUInt32LE(ptr + 20)
    const nameLen = buf.readUInt16LE(ptr + 28)
    const extraLen = buf.readUInt16LE(ptr + 30)
    const commentLen = buf.readUInt16LE(ptr + 32)
    const localHeaderOffset = buf.readUInt32LE(ptr + 42)
    const entryName = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf-8')
    ptr += 46 + nameLen + extraLen + commentLen

    const normalizedRel = entryName.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!normalizedRel) continue
    const outPath = resolve(absDest, normalizedRel)
    if (!isPathStrictlyInsideDir(absDest, outPath)) {
      throw new DownloadEngineError('EXTRACT_FAILED', `已拦截存在路径穿越风险的 ZIP 条目: ${entryName}`)
    }

    if (normalizedRel.endsWith('/')) {
      mkdirSync(outPath, { recursive: true })
      continue
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new DownloadEngineError('EXTRACT_FAILED', `ZIP Local File Header 损坏 (${entryName})`)
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const compressedData = buf.subarray(dataStart, dataStart + compressedSize)

    let content: Buffer
    if (method === 0) {
      content = compressedData
    } else if (method === 8) {
      content = inflateRawSync(compressedData)
    } else {
      throw new DownloadEngineError('EXTRACT_FAILED', `不支持的 ZIP 压缩算法 method=${method} (${entryName})`)
    }

    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, content)
    extractedFiles.push(outPath)
  }

  return extractedFiles
}

function listFilesRecursive(rootDir: string, visitedRealDirs = new Set<string>()): string[] {
  const results: string[] = []
  let realRoot = rootDir
  try {
    realRoot = realpathSync(rootDir)
  } catch {
    return results
  }
  const visitKey = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot
  if (visitedRealDirs.has(visitKey)) return results
  visitedRealDirs.add(visitKey)

  let entries: string[]
  try {
    entries = readdirSync(rootDir)
  } catch {
    return results
  }
  for (const name of entries) {
    const full = join(rootDir, name)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    if (st.isDirectory()) {
      results.push(...listFilesRecursive(full, visitedRealDirs))
    } else if (st.isFile()) {
      results.push(full)
    }
  }
  return results
}

/** 构造默认空本机配置（与 C++ 阶段 1.6 `tela.json` 键名 100% 对齐） */
export function createDefaultTelaLocalConfig(): TelaLocalConfig {
  return {
    schemaVersion: 1,
    activeVersionId: null,
    telaExe: '',
    versions: [],
    modelsDir: '',
    extraModelDirs: [],
    registeredFiles: {},
    network: createDefaultNetworkSettings(),
    acceptedLicenses: {},
    agentConfirmThresholdGb: DEFAULT_AGENT_CONFIRM_THRESHOLD_GB,
    updatedAt: new Date().toISOString()
  }
}

/** 去重后的单文件下载计划项 */
export interface PlannedModelFile {
  key: string
  spec: ModelFileSpec
  packIds: string[]
  alreadyInstalled: boolean
  localPath?: string
}

/** 模型包展开后的去重计划 */
export interface ResolvedPackPlan {
  packIds: string[]
  files: PlannedModelFile[]
  pendingFiles: PlannedModelFile[]
  totalApproxBytes: number
  pendingDownloadBytes: number
  licenses: LicenseSpec[]
  localImportOnlyPacks: string[]
}

/** Tela 引擎管理器构造选项 */
export interface TelaEngineManagerOptions {
  /** `%APPDATA%\DirectCut\engines\tela.json` 路径（可注入用于隔离测试） */
  configPath?: string
  /** `%LOCALAPPDATA%\DirectCut\engines\tela` 安装根目录（可注入用于隔离测试） */
  enginesInstallDir?: string
  /** `resources/engines/tela-catalog.json` 路径 */
  catalogPath?: string
  /** 下载队列持久化文件路径（默认同配置目录下的 `download-queue.json`） */
  queueStatePath?: string
  /** 磁盘空间查询注入点 */
  diskSpaceProvider?: (targetDir: string) => DiskSpaceInfo
  /** 下载前额外安全余量（默认 64 MiB） */
  diskReserveBytes?: number
  /** 探测已有 `tela.exe` 版本号钩子（默认运行 `tela --version`） */
  versionProber?: (exePath: string) => string | null
  /** 探测宿主机 CUDA 变体钩子（默认在非隔离生产环境调用 `nvidia-smi` 探测 R580+ / CUDA 13.x） */
  cudaVariantProber?: () => 'cu128' | 'cu134' | null
  /** 探测宿主机驱动版本与最高 CUDA 版本钩子（优先于 cudaVariantProber，用于驱动级推荐解释） */
  cudaEnvProber?: () => HostCudaEnvironment
  /** 进度事件回调 */
  onProgress?: (event: DownloadProgressEvent) => void
  /** 后台 SHA-256 校验完成单个文件时回调 */
  onBackgroundVerifyFile?: (file: RegisteredModelFile) => void
  /** 环境变量覆写（用于无副作用单测） */
  env?: NodeJS.ProcessEnv
}

/** 本机 NVIDIA 驱动与 CUDA 运行时探测结果 */
export interface HostCudaEnvironment {
  driverVersion: string
  maxCudaVersion: string
  variant: 'cu128' | 'cu134' | null
}

/** Tela 安装请求选项 */
export interface InstallTelaOptions {
  version?: string
  cudaVariant?: TelaCudaVariant
  includeW4a4?: boolean
  activate?: boolean
  initiatedByAgent?: boolean
  gpu?: GpuHardwareProfile
}

/** Tela 安装返回结果 */
export interface InstallTelaResult {
  ok: boolean
  needsUserConfirmation?: boolean
  authorization?: DownloadAuthorizationResult
  installedVersion?: TelaVersionEntry
  errorCode?: string
  error?: string
}

/** 批量模型包下载返回结果 */
export interface DownloadModelPacksResult {
  ok: boolean
  needsUserConfirmation?: boolean
  authorization?: DownloadAuthorizationResult
  enqueuedTasks: DownloadTask[]
  skippedInstalledKeys: string[]
  localImportOnlyPacks: string[]
  error?: string
}

/** 自定义/本地模型导入选项 */
export interface ImportCustomModelOptions {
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

/**
 * DirectCut v2.0.0 Tela 引擎与模型库总控管理器。
 */
export class TelaEngineManager {
  readonly configPath: string
  readonly enginesInstallDir: string
  readonly catalogPath: string
  readonly queueStatePath: string
  readonly downloadEngine: TelaDownloadEngine

  private readonly env: NodeJS.ProcessEnv
  private readonly diskSpaceProvider: (targetDir: string) => DiskSpaceInfo
  private readonly versionProber: (exePath: string) => string | null
  private readonly cudaVariantProber: () => 'cu128' | 'cu134' | null
  private readonly cudaEnvProber: () => HostCudaEnvironment
  private readonly onBackgroundVerifyFile?: (file: RegisteredModelFile) => void

  private catalog: ModelCatalog
  private config: TelaLocalConfig
  private bgVerifyController: AbortController | null = null
  private bgVerifyPromise: Promise<RegisteredModelFile[]> | null = null
  private cachedSnapshot: EngineStatusSnapshot | null = null
  private cachedSnapshotAt = 0
  private cachedSnapshotGpuKey = ''
  private static readonly SNAPSHOT_CACHE_TTL_MS = 2500

  constructor(options: TelaEngineManagerOptions = {}) {
    this.env = options.env || process.env
    this.configPath = resolve(options.configPath || resolveTelaConfigPath(this.env))
    this.enginesInstallDir = resolve(options.enginesInstallDir || resolveTelaInstallRoot(this.env))
    this.catalogPath = resolve(options.catalogPath || resolveDefaultTelaCatalogPath(this.env))
    this.queueStatePath = resolve(options.queueStatePath || join(dirname(this.configPath), 'download-queue.json'))
    this.diskSpaceProvider = options.diskSpaceProvider || queryDiskSpace
    this.versionProber = options.versionProber || defaultProbeTelaVersion
    const isIsolatedTestInstance = Boolean(options.configPath || options.enginesInstallDir)
    if (options.cudaEnvProber) {
      this.cudaEnvProber = options.cudaEnvProber
    } else if (options.cudaVariantProber) {
      const legacyProber = options.cudaVariantProber
      this.cudaEnvProber = () => ({ driverVersion: '', maxCudaVersion: '', variant: legacyProber() })
    } else {
      this.cudaEnvProber = isIsolatedTestInstance
        ? () => ({ driverVersion: '', maxCudaVersion: '', variant: null })
        : defaultProbeHostCudaEnv
    }
    this.cudaVariantProber = () => this.cudaEnvProber().variant
    this.onBackgroundVerifyFile = options.onBackgroundVerifyFile

    this.catalog = this.loadCatalogFromDisk()
    this.config = this.loadConfigFromDisk()

    this.downloadEngine = new TelaDownloadEngine({
      queueStatePath: this.queueStatePath,
      network: this.config.network,
      diskSpaceProvider: this.diskSpaceProvider,
      diskReserveBytes: options.diskReserveBytes,
      resolveTaskUrl: (task) => {
        if (task.repo && task.remotePath) {
          return resolveHuggingFaceUrl(
            { repo: task.repo, remotePath: task.remotePath, revision: task.revision || 'main' },
            this.config.network,
            this.catalog
          )
        }
        return null
      },
      onProgress: (ev) => {
        if (
          ev.task.state === 'completed' ||
          ev.task.state === 'failed' ||
          ev.task.state === 'cancelled' ||
          ev.task.state === 'paused'
        ) {
          this.invalidateCache()
        }
        options.onProgress?.(ev)
      },
      onTaskCompleted: (task) => this.handleDownloadCompleted(task)
    })
  }

  /** 显式失效 `getStatusSnapshot()` 内存缓存 */
  invalidateCache(): void {
    this.cachedSnapshot = null
    this.cachedSnapshotAt = 0
    this.cachedSnapshotGpuKey = ''
  }

  /** 读取当前内存中的目录清单副本 */
  getCatalog(): ModelCatalog {
    return JSON.parse(JSON.stringify(this.catalog)) as ModelCatalog
  }

  /** 读取当前持久化本机配置副本 */
  getConfig(): TelaLocalConfig {
    return JSON.parse(JSON.stringify(this.config)) as TelaLocalConfig
  }

  /** 重新从磁盘加载 `tela.json` */
  reloadConfig(): TelaLocalConfig {
    this.config = this.loadConfigFromDisk()
    this.downloadEngine.updateNetworkSettings(this.config.network)
    this.invalidateCache()
    return this.getConfig()
  }

  /** 设置模型主目录与只读附加目录 */
  setModelDirectories(modelsDir: string, extraModelDirs?: string[]): TelaLocalConfig {
    this.config.modelsDir = modelsDir.trim() ? resolve(modelsDir.trim()) : ''
    if (extraModelDirs !== undefined) {
      const seen = new Set<string>()
      const primaryNorm = this.config.modelsDir.toLowerCase()
      const cleanExtras: string[] = []
      for (const raw of extraModelDirs) {
        const trimmed = raw.trim()
        if (!trimmed) continue
        const abs = resolve(trimmed)
        const low = abs.toLowerCase()
        if (low === primaryNorm || seen.has(low)) continue
        seen.add(low)
        cleanExtras.push(abs)
      }
      this.config.extraModelDirs = cleanExtras
    }
    this.saveConfigToDisk()
    return this.getConfig()
  }

  /** 更新网络与下载设置（下载源、镜像、自定义模板、代理、HF Token、并发、限速） */
  updateNetworkSettings(patch: Partial<NetworkSettings>): NetworkSettings {
    this.config.network = {
      ...this.config.network,
      ...patch
    }
    this.downloadEngine.updateNetworkSettings(this.config.network)
    this.saveConfigToDisk()
    return { ...this.config.network }
  }

  /** 更新低显存四档、--spill-dir、老版量化 VAE 保护与参考图 1024px 预缩偏好（落盘 tela.json 供 C++ 侧秒读） */
  updateRuntimePrefs(patch: Partial<TelaRuntimePrefs>): TelaRuntimePrefs {
    const cur = this.config.runtime ?? createDefaultTelaRuntimePrefs()
    const next: TelaRuntimePrefs = {
      ...cur,
      ...(patch.vramTierPreset !== undefined ? { vramTierPreset: patch.vramTierPreset } : {}),
      ...(patch.vramBudget !== undefined ? { vramBudget: String(patch.vramBudget).trim() || 'auto' } : {}),
      ...(patch.spillDir !== undefined ? { spillDir: String(patch.spillDir).trim() ? resolve(String(patch.spillDir).trim()) : '' } : {}),
      ...(patch.videoVaeQuant !== undefined ? { videoVaeQuant: String(patch.videoVaeQuant).trim() } : {}),
      ...(typeof patch.autoDownscaleRefs1024 === 'boolean' ? { autoDownscaleRefs1024: patch.autoDownscaleRefs1024 } : {}),
      ...(typeof patch.allowLowVramSpectral === 'boolean' ? { allowLowVramSpectral: patch.allowLowVramSpectral } : {})
    }
    this.config.runtime = next
    this.saveConfigToDisk()
    return { ...next }
  }

  /** 一键应用消费级显卡分档抄作业预设（6-8G / 12-16G / 24G / 32G+） */
  applyVramTierPreset(presetId: VramTierPresetId, spillDirOverride?: string): TelaRuntimePrefs {
    if (presetId === 'auto') {
      return this.updateRuntimePrefs({
        vramTierPreset: 'auto',
        vramBudget: 'auto',
        videoVaeQuant: '',
        allowLowVramSpectral: false,
        ...(spillDirOverride !== undefined ? { spillDir: spillDirOverride } : {})
      })
    }
    const spec = VRAM_TIER_PRESETS.find((p) => p.id === presetId)
    if (!spec) {
      throw new Error(`Unknown VRAM tier preset: ${presetId}`)
    }
    return this.updateRuntimePrefs({
      vramTierPreset: spec.id,
      vramBudget: spec.vramBudget,
      videoVaeQuant: spec.videoVaeQuant,
      allowLowVramSpectral: spec.allowLowVramSpectral,
      autoDownscaleRefs1024: spec.autoDownscaleRefs1024,
      ...(spillDirOverride !== undefined ? { spillDir: spillDirOverride } : {})
    })
  }

  /** 更新 Agent 发起下载需弹窗确认的体积阈值（GB） */
  setAgentConfirmThresholdGb(thresholdGb: number): number {
    const safe = Number.isFinite(thresholdGb) && thresholdGb >= 0 ? thresholdGb : DEFAULT_AGENT_CONFIRM_THRESHOLD_GB
    this.config.agentConfirmThresholdGb = safe
    this.saveConfigToDisk()
    return safe
  }

  /** 用户显式接受指定许可证（仅应由用户点击 UI 确认后调用，严禁 Agent 静默调用） */
  acceptLicense(licenseId: string, meta?: { repo?: string; url?: string; version?: string }): TelaLocalConfig {
    const id = licenseId.trim()
    if (!id) throw new Error('licenseId 不能为空')
    this.config.acceptedLicenses[id] = {
      licenseId: id,
      repo: meta?.repo || '',
      url: meta?.url || '',
      ...(meta?.version ? { version: meta.version } : {}),
      acceptedAt: new Date().toISOString()
    }
    this.saveConfigToDisk()
    return this.getConfig()
  }

  isLicenseAccepted(licenseId: string): boolean {
    return Boolean(this.config.acceptedLicenses[licenseId])
  }

  /** 按 12 号规划第七节优先级解析当前可用 `tela.exe`（本机配置 -> 环境变量 -> PATH） */
  resolveEffectiveTelaExe(): { path: string; source: 'config' | 'env' | 'path' | 'none'; entry: TelaVersionEntry | null } {
    if (this.config.activeVersionId) {
      const entry = this.config.versions.find((v) => v.id === this.config.activeVersionId) || null
      if (entry && existsSync(entry.exePath)) {
        return { path: entry.exePath, source: 'config', entry }
      }
    }
    if (this.config.telaExe && existsSync(this.config.telaExe)) {
      const matched = this.config.versions.find((v) => v.exePath.toLowerCase() === this.config.telaExe.toLowerCase()) || null
      return { path: this.config.telaExe, source: 'config', entry: matched }
    }
    const envExe = (this.env.DIRECTCUT_TELA_EXE || this.env.DIRECTSTUDIO_TELA_EXE || '').trim()
    if (envExe && existsSync(envExe)) {
      return { path: resolve(envExe), source: 'env', entry: null }
    }
    const exeName = process.platform === 'win32' ? 'tela.exe' : 'tela'
    const pathSep = process.platform === 'win32' ? ';' : ':'
    for (const dir of (this.env.PATH || '').split(pathSep)) {
      const trimmed = dir.trim()
      if (!trimmed) continue
      const cand = join(trimmed, exeName)
      if (existsSync(cand)) {
        return { path: resolve(cand), source: 'path', entry: null }
      }
    }
    return { path: '', source: 'none', entry: null }
  }

  /**
   * 列出 Tela 可用与已安装版本（离线 catalog + 可选联网刷新 GitHub Releases）。
   */
  async listTelaVersions(options?: { refreshRemote?: boolean; signal?: AbortSignal }): Promise<TelaVersionListItem[]> {
    let releases = [...this.catalog.telaReleases]
    if (options?.refreshRemote) {
      try {
        const fetched = await this.fetchGitHubTelaReleases(options.signal)
        if (fetched.length > 0) {
          releases = this.mergeTelaReleases(fetched, releases)
          this.catalog.telaReleases = releases
          const latest = releases.find((r) => r.minSupported) || releases[0]
          if (latest) {
            this.catalog.recommendedTelaVersion = latest.version
          }
          this.invalidateCache()
        }
      } catch {
        // 联网失败时优雅回退至离线 catalog
      }
    }

    const byVersion = new Map<string, TelaVersionListItem>()
    for (const rel of releases) {
      const norm = normalizeSemver(rel.version)
      const installedEntry = this.config.versions.find((v) => normalizeSemver(v.version) === norm)
      const meetsMin = compareSemver(norm, this.catalog.minTelaVersion) >= 0
      byVersion.set(norm, {
        version: norm,
        tag: rel.tag || `v${norm}`,
        publishedAt: rel.publishedAt,
        recommended: norm === normalizeSemver(this.catalog.recommendedTelaVersion),
        minSupported: meetsMin,
        meetsMinVersion: meetsMin,
        releaseUrl: rel.releaseUrl,
        releaseNotesZh: rel.releaseNotesZh,
        releaseNotesEn: rel.releaseNotesEn,
        license: rel.license || this.catalog.telaLicense,
        installed: Boolean(installedEntry && existsSync(installedEntry.exePath)),
        active: Boolean(installedEntry && installedEntry.id === this.config.activeVersionId),
        ...(installedEntry ? { installedEntry: { ...installedEntry } } : {}),
        assets: rel.assets
      })
    }

    // 补充仅通过接管登记的自定义/历史本机版本
    for (const entry of this.config.versions) {
      const norm = normalizeSemver(entry.version)
      if (!byVersion.has(norm)) {
        const meetsMin = compareSemver(norm, this.catalog.minTelaVersion) >= 0
        byVersion.set(norm, {
          version: norm,
          tag: `v${norm}`,
          publishedAt: entry.installedAt,
          recommended: false,
          minSupported: meetsMin,
          meetsMinVersion: meetsMin,
          releaseUrl: `${this.catalog.downloadMirrors.github.official.baseUrl}/${this.catalog.githubRepo}/releases`,
          releaseNotesZh: entry.notes || '本机接管版本',
          releaseNotesEn: entry.notes || 'Adopted local Tela installation',
          license: this.catalog.telaLicense,
          installed: existsSync(entry.exePath),
          active: entry.id === this.config.activeVersionId,
          installedEntry: { ...entry },
          assets: {}
        })
      }
    }

    return Array.from(byVersion.values()).sort((a, b) => compareSemver(b.version, a.version))
  }

  /**
   * 联网刷新 HF 仓库文件大小与 LFS SHA-256（可选，离线完全可用）。
   */
  async refreshRemoteCatalog(options?: { signal?: AbortSignal }): Promise<{
    updatedTelaReleases: number
    updatedModelFiles: number
  }> {
    let updatedTelaReleases = 0
    let updatedModelFiles = 0

    try {
      const remoteReleases = await this.fetchGitHubTelaReleases(options?.signal)
      if (remoteReleases.length > 0) {
        this.catalog.telaReleases = this.mergeTelaReleases(remoteReleases, this.catalog.telaReleases)
        updatedTelaReleases = remoteReleases.length
        const latest = this.catalog.telaReleases[0]
        if (latest) this.catalog.recommendedTelaVersion = latest.version
      }
    } catch {
      // 忽略 GitHub 网络不可达
    }

    const repos = new Set<string>()
    for (const pack of this.catalog.modelPacks) {
      for (const variant of Object.values(pack.variants)) {
        for (const f of variant.files) {
          if (f.repo && !f.localImportOnly) repos.add(f.repo)
        }
      }
    }

    for (const repo of repos) {
      try {
        const { url, allowLocalhost } = resolveHuggingFaceApiUrl(repo, 'main', this.config.network, this.catalog)
        const resp = await fetchTextWithNetwork(url, this.config.network, {
          allowLocalhost,
          sendHfToken: true,
          signal: options?.signal,
          timeoutMs: 15_000
        })
        const tree = JSON.parse(resp.text) as Array<{
          path?: string
          size?: number
          lfs?: { oid?: string; size?: number }
        }>
        if (!Array.isArray(tree)) continue
        const byPath = new Map<string, { size: number; sha256: string }>()
        for (const node of tree) {
          if (!node || typeof node.path !== 'string') continue
          const sha = typeof node.lfs?.oid === 'string' && /^[a-fA-F0-9]{64}$/.test(node.lfs.oid) ? node.lfs.oid.toLowerCase() : ''
          const size = Number(node.lfs?.size || node.size || 0)
          byPath.set(node.path, { size, sha256: sha })
          byPath.set(basename(node.path), { size, sha256: sha })
        }
        for (const pack of this.catalog.modelPacks) {
          for (const variant of Object.values(pack.variants)) {
            for (const f of variant.files) {
              if (f.repo !== repo) continue
              const hit = byPath.get(f.remotePath) || byPath.get(f.filename)
              if (hit) {
                if (hit.size > 0) f.approxBytes = hit.size
                if (hit.sha256) f.sha256 = hit.sha256
                updatedModelFiles++
              }
            }
          }
        }
      } catch {
        // 单个仓库刷新失败不影响其他仓库
      }
    }

    this.invalidateCache()
    return { updatedTelaReleases, updatedModelFiles }
  }

  /**
   * 展开模型包或推荐配置，严格按 `${targetSubdir}/${filename}` 去重并汇总字节数与许可证。
   */
  resolvePackDownloadPlan(params: {
    packIds?: string[]
    preset?: ModelPresetId
    quantVariant?: ModelQuantVariant
    gpu?: GpuHardwareProfile
    includeOptional?: boolean
  }): ResolvedPackPlan {
    const requestedIds: string[] = []
    if (params.preset) {
      const preset = this.catalog.presets.find((p) => p.id === params.preset)
      if (!preset) throw new Error(`未知推荐配置档位: ${params.preset}`)
      requestedIds.push(...preset.packIds)
    }
    if (params.packIds && params.packIds.length > 0) {
      requestedIds.push(...params.packIds)
    }
    const uniquePackIds = Array.from(new Set(requestedIds))

    const fileMap = new Map<string, PlannedModelFile>()
    const licenseMap = new Map<string, LicenseSpec>()
    const localImportOnlyPacks: string[] = []

    for (const packId of uniquePackIds) {
      const pack = this.catalog.modelPacks.find((p) => p.id === packId)
      if (!pack) throw new Error(`未知模型包 ID: ${packId}`)
      if (pack.localImportOnly) {
        localImportOnlyPacks.push(pack.id)
        continue
      }
      const variant = selectPackVariant(pack, this.catalog, params.quantVariant || 'auto', params.gpu)
      if (pack.license.id && !licenseMap.has(pack.license.id)) {
        licenseMap.set(pack.license.id, pack.license)
      }

      for (const file of variant.files) {
        if (file.localImportOnly) continue
        if (file.required === false && !params.includeOptional) continue
        const key = makeModelFileKey(file.targetSubdir, file.filename)
        const existing = fileMap.get(key)
        if (existing) {
          if (!existing.packIds.includes(pack.id)) {
            existing.packIds.push(pack.id)
          }
          continue
        }
        const reg = this.config.registeredFiles[key]
        const alreadyInstalled = Boolean(reg && existsSync(reg.path) && !reg.verifyError)
        fileMap.set(key, {
          key,
          spec: file,
          packIds: [pack.id],
          alreadyInstalled,
          ...(alreadyInstalled && reg ? { localPath: reg.path } : {})
        })
      }
    }

    const files = Array.from(fileMap.values())
    const pendingFiles = files.filter((f) => !f.alreadyInstalled)
    const totalApproxBytes = files.reduce((sum, f) => sum + f.spec.approxBytes, 0)
    const pendingDownloadBytes = pendingFiles.reduce((sum, f) => sum + f.spec.approxBytes, 0)

    return {
      packIds: uniquePackIds,
      files,
      pendingFiles,
      totalApproxBytes,
      pendingDownloadBytes,
      licenses: Array.from(licenseMap.values()),
      localImportOnlyPacks
    }
  }

  /**
   * 许可与 Agent 安全确认门禁。
   * - 首次下载 Tela 必须确认 `BUSL-1.1`；
   * - 模型包按许可分组确认；
   * - Agent 发起下载超过 `agentConfirmThresholdGb`（默认 5 GB）或含未确认许可时，返回
   *   `{ allowed: false, needsUserConfirmation: true, reasons, reason, totalBytes, pendingLicenses }`，
   *   严禁替用户静默确认。
   */
  checkDownloadAuthorization(request: DownloadAuthorizationRequest): DownloadAuthorizationResult {
    const pendingLicenseMap = new Map<string, LicenseSpec>()
    let totalBytes = 0
    let filesToDownloadCount = 0
    let localImportOnlyPacks: string[] = []

    if (request.includeTela) {
      const targetVer =
        !request.telaVersion || request.telaVersion === 'latest'
          ? this.catalog.recommendedTelaVersion
          : normalizeSemver(request.telaVersion)
      const rel =
        this.catalog.telaReleases.find((r) => normalizeSemver(r.version) === targetVer) ||
        this.catalog.telaReleases[0]
      const license = rel?.license || this.catalog.telaLicense
      if (!this.isLicenseAccepted(license.id)) {
        pendingLicenseMap.set(license.id, license)
      }
      const cuda = this.resolveCudaVariant(request.cudaVariant || 'auto', request.gpu, rel?.assets)
      const asset = rel?.assets[cuda] || rel?.assets.cu128 || rel?.assets.cu134
      if (asset) {
        totalBytes += asset.approxBytes
        filesToDownloadCount++
        if (request.includeW4a4 && asset.w4a4Filename) {
          totalBytes += asset.w4a4ApproxBytes || 40_000_000
          filesToDownloadCount++
        }
      }
    }

    if ((request.packIds && request.packIds.length > 0) || request.preset) {
      const plan = this.resolvePackDownloadPlan({
        packIds: request.packIds,
        preset: request.preset,
        quantVariant: request.quantVariant,
        gpu: request.gpu,
        includeOptional: request.includeOptional
      })
      totalBytes += plan.pendingDownloadBytes
      filesToDownloadCount += plan.pendingFiles.length
      localImportOnlyPacks = plan.localImportOnlyPacks
      // 仅对实际尚需下载文件的模型包要求许可确认
      if (plan.pendingFiles.length > 0) {
        for (const lic of plan.licenses) {
          if (!this.isLicenseAccepted(lic.id)) {
            pendingLicenseMap.set(lic.id, lic)
          }
        }
      }
    }

    const pendingLicenses = Array.from(pendingLicenseMap.values())
    const thresholdGb = this.config.agentConfirmThresholdGb
    const totalGb = Number((totalBytes / 1e9).toFixed(2))
    const reasons: DownloadConfirmationReason[] = []

    if (pendingLicenses.length > 0) {
      reasons.push('LICENSE_ACCEPTANCE_REQUIRED')
    }
    if (request.initiatedByAgent && totalBytes > thresholdGb * 1e9) {
      reasons.push('EXCEEDS_SIZE_THRESHOLD')
    }

    const needsUserConfirmation = reasons.length > 0
    const reasonMessages: string[] = []
    if (reasons.includes('LICENSE_ACCEPTANCE_REQUIRED')) {
      reasonMessages.push(`需用户确认许可：${pendingLicenses.map((l) => l.id).join('、')}`)
    }
    if (reasons.includes('EXCEEDS_SIZE_THRESHOLD')) {
      reasonMessages.push(`Agent 发起的下载总量 ${totalGb} GB 超过确认阈值 ${thresholdGb} GB`)
    }

    return {
      allowed: !needsUserConfirmation,
      needsUserConfirmation,
      reasons,
      reason: reasonMessages.join('；'),
      totalBytes,
      totalGb,
      thresholdGb,
      pendingLicenses,
      filesToDownloadCount,
      localImportOnlyPacks
    }
  }

  /**
   * 下载并安装指定版本 Tela：
   * 门禁检查 → 下载 `SHA256SUMS.txt` → 下载 zip 校验 SHA-256 → 解压到 `%LOCALAPPDATA%\DirectCut\engines\tela\<ver>\` → 可选 `tela_w4a4` DLL → 登记并激活。
   */
  async installTelaVersion(options: InstallTelaOptions = {}): Promise<InstallTelaResult> {
    const auth = this.checkDownloadAuthorization({
      includeTela: true,
      telaVersion: options.version,
      cudaVariant: options.cudaVariant,
      includeW4a4: options.includeW4a4,
      initiatedByAgent: options.initiatedByAgent,
      gpu: options.gpu
    })
    if (auth.needsUserConfirmation) {
      return {
        ok: false,
        needsUserConfirmation: true,
        authorization: auth,
        error: auth.reason
      }
    }

    const requestedVer =
      !options.version || options.version === 'latest'
        ? this.catalog.recommendedTelaVersion
        : normalizeSemver(options.version)
    const release = this.catalog.telaReleases.find((r) => normalizeSemver(r.version) === requestedVer)
    if (!release) {
      return { ok: false, error: `未在清单中找到 Tela 版本: ${requestedVer}` }
    }

    const cuda = this.resolveCudaVariant(options.cudaVariant || 'auto', options.gpu, release.assets)
    const asset: TelaReleaseAsset | undefined = release.assets[cuda] || release.assets.cu128 || release.assets.cu134
    if (!asset) {
      return { ok: false, error: `Tela ${release.tag} 缺少 Windows ${cuda} 资产定义` }
    }

    // 1. 拉取并解析 SHA256SUMS.txt
    let shaMap: Record<string, string> = {}
    try {
      const sumsResolved = release.checksumsDirectUrl
        ? { url: release.checksumsDirectUrl, allowLocalhost: release.checksumsDirectUrl.includes('127.0.0.1') || release.checksumsDirectUrl.includes('localhost') }
        : resolveGitHubReleaseAssetUrl(
            { repo: this.catalog.githubRepo, tag: release.tag, asset: release.checksumsAsset || 'SHA256SUMS.txt' },
            this.config.network,
            this.catalog
          )
      const sumsResp = await fetchTextWithNetwork(sumsResolved.url, this.config.network, {
        allowLocalhost: sumsResolved.allowLocalhost,
        sendHfToken: false,
        timeoutMs: 20_000
      })
      shaMap = parseSha256Sums(sumsResp.text)
    } catch (err) {
      return {
        ok: false,
        errorCode: err instanceof DownloadEngineError ? err.code : 'NETWORK_ERROR',
        error: `获取 Tela ${release.tag} 校验清单 SHA256SUMS.txt 失败: ${err instanceof Error ? err.message : String(err)}`
      }
    }

    const expectedZipSha = shaMap[asset.filename] || (asset.fallbackFilename ? shaMap[asset.fallbackFilename] : '')
    if (!expectedZipSha) {
      return {
        ok: false,
        errorCode: 'SHA256_MISMATCH',
        error: `SHA256SUMS.txt 中未找到 ${asset.filename} 的校验哈希，已拒绝安装`
      }
    }

    // 2. 通过下载引擎下载 zip 并执行流式 SHA-256 校验（预留 1.5x 解压空间）
    const versionNorm = normalizeSemver(release.version)
    const cacheDir = join(this.enginesInstallDir, '.downloads')
    mkdirSync(cacheDir, { recursive: true })
    const zipTargetPath = join(cacheDir, `${release.tag}-${asset.filename}`)
    const zipResolved = asset.directUrl
      ? { url: asset.directUrl, allowLocalhost: asset.directUrl.includes('127.0.0.1') || asset.directUrl.includes('localhost') }
      : resolveGitHubReleaseAssetUrl(
          { repo: this.catalog.githubRepo, tag: release.tag, asset: asset.filename },
          this.config.network,
          this.catalog
        )

    const zipTask = this.downloadEngine.enqueue({
      kind: 'tela',
      label: `Tela ${release.tag} (${asset.cudaVariant})`,
      url: zipResolved.url,
      targetPath: zipTargetPath,
      filename: asset.filename,
      expectedSha256: expectedZipSha,
      approxBytes: asset.approxBytes,
      extraRequiredBytes: Math.ceil(asset.approxBytes * 1.5),
      allowLocalhost: zipResolved.allowLocalhost,
      sendHfToken: false
    })
    const finalZipTask = await this.downloadEngine.waitForTask(zipTask.id)
    if (finalZipTask.state !== 'completed') {
      return {
        ok: false,
        errorCode: finalZipTask.errorCode,
        error: finalZipTask.errorMessage || `Tela ${release.tag} 下载未完成 (${finalZipTask.state})`
      }
    }

    // 3. 安全解压至 `%LOCALAPPDATA%\DirectCut\engines\tela\<version>\`
    const installDir = join(this.enginesInstallDir, versionNorm)
    const stagingDir = `${installDir}.staging.${Date.now()}`
    try {
      extractZipSafe(zipTargetPath, stagingDir)
      if (existsSync(installDir)) {
        rmSync(installDir, { recursive: true, force: true })
      }
      renameSync(stagingDir, installDir)
    } catch (err) {
      try {
        if (existsSync(stagingDir)) rmSync(stagingDir, { recursive: true, force: true })
      } catch {
        // 忽略清理错误
      }
      return {
        ok: false,
        errorCode: 'EXTRACT_FAILED',
        error: `解压 Tela 归档失败: ${err instanceof Error ? err.message : String(err)}`
      }
    } finally {
      try {
        if (existsSync(zipTargetPath)) unlinkSync(zipTargetPath)
      } catch {
        // 忽略缓存清理错误
      }
    }

    const exePath = this.locateTelaExeInDir(installDir)
    if (!exePath) {
      return {
        ok: false,
        errorCode: 'EXTRACT_FAILED',
        error: `已解压 Tela ${release.tag}，但在目录中未找到 tela.exe (${installDir})`
      }
    }

    // 4. 可选下载 `tela_w4a4` DLL
    let w4a4Path: string | undefined
    if (options.includeW4a4 && asset.w4a4Filename) {
      const expectedDllSha = shaMap[asset.w4a4Filename] || ''
      const dllTarget = join(dirname(exePath), asset.w4a4Filename)
      const dllResolved = asset.w4a4DirectUrl
        ? { url: asset.w4a4DirectUrl, allowLocalhost: asset.w4a4DirectUrl.includes('127.0.0.1') || asset.w4a4DirectUrl.includes('localhost') }
        : resolveGitHubReleaseAssetUrl(
            { repo: this.catalog.githubRepo, tag: release.tag, asset: asset.w4a4Filename },
            this.config.network,
            this.catalog
          )
      const dllTask = this.downloadEngine.enqueue({
        kind: 'tela_w4a4',
        label: `Tela W4A4 (${asset.cudaVariant})`,
        url: dllResolved.url,
        targetPath: dllTarget,
        filename: asset.w4a4Filename,
        ...(expectedDllSha ? { expectedSha256: expectedDllSha } : {}),
        approxBytes: asset.w4a4ApproxBytes || 40_000_000,
        allowLocalhost: dllResolved.allowLocalhost,
        sendHfToken: false
      })
      const dllDone = await this.downloadEngine.waitForTask(dllTask.id)
      if (dllDone.state === 'completed') {
        w4a4Path = dllTarget
      }
    }

    // 5. 登记版本并按需激活
    const entryId = `managed-${versionNorm}-${asset.cudaVariant}`
    const entry: TelaVersionEntry = {
      id: entryId,
      version: versionNorm,
      exePath: resolve(exePath),
      installDir: resolve(installDir),
      source: 'managed',
      cudaVariant: asset.cudaVariant,
      hasW4a4: Boolean(w4a4Path),
      ...(w4a4Path ? { w4a4Path: resolve(w4a4Path) } : {}),
      installedAt: new Date().toISOString(),
      sha256: finalZipTask.actualSha256 || expectedZipSha
    }

    this.config.versions = this.config.versions.filter((v) => v.id !== entryId)
    this.config.versions.push(entry)
    if (options.activate !== false || !this.config.activeVersionId) {
      this.config.activeVersionId = entry.id
    }
    this.saveConfigToDisk()

    return {
      ok: true,
      installedVersion: { ...entry }
    }
  }

  /** 切换当前活跃 Tela 版本（支持按 id / 版本号 / tag 匹配） */
  activateTelaVersion(versionIdOrTag: string): { ok: boolean; activeVersion?: TelaVersionEntry; error?: string } {
    const query = versionIdOrTag.trim()
    const normQuery = normalizeSemver(query)
    const found = this.config.versions.find(
      (v) => v.id === query || normalizeSemver(v.version) === normQuery || `v${normalizeSemver(v.version)}` === query
    )
    if (!found) {
      return { ok: false, error: `未找到已登记的 Tela 版本: ${versionIdOrTag}` }
    }
    if (!existsSync(found.exePath)) {
      return { ok: false, error: `Tela 可执行文件不存在: ${found.exePath}` }
    }
    this.config.activeVersionId = found.id
    this.saveConfigToDisk()
    return { ok: true, activeVersion: { ...found } }
  }

  /**
   * 卸载 Tela 版本：
   * - 托管版本（`managed`）：仅删除严格位于 `enginesInstallDir` 内的安装目录；
   * - 接管版本（`adopted`）：仅从登记表移除，**绝不删除用户外部目录**。
   */
  uninstallTelaVersion(versionId: string): { ok: boolean; deletedFromDisk: boolean; error?: string } {
    const idx = this.config.versions.findIndex((v) => v.id === versionId || normalizeSemver(v.version) === normalizeSemver(versionId))
    if (idx < 0) {
      return { ok: false, deletedFromDisk: false, error: `未找到 Tela 版本: ${versionId}` }
    }
    const target = this.config.versions[idx]
    let deletedFromDisk = false

    if (target.source === 'managed' && target.installDir && existsSync(target.installDir)) {
      if (isPathStrictlyInsideDir(this.enginesInstallDir, target.installDir)) {
        rmSync(target.installDir, { recursive: true, force: true })
        deletedFromDisk = true
      }
    }

    this.config.versions.splice(idx, 1)
    if (this.config.activeVersionId === target.id) {
      const sorted = [...this.config.versions].sort((a, b) => compareSemver(b.version, a.version))
      this.config.activeVersionId = sorted[0]?.id || null
    }
    this.saveConfigToDisk()
    return { ok: true, deletedFromDisk }
  }

  /**
   * 接管已有 `tela.exe`（不复制文件，自动探测版本号并登记为 `adopted` 版本）。
   */
  adoptTelaExe(
    exePath: string,
    options?: { versionHint?: string; activate?: boolean; notes?: string }
  ): { ok: boolean; entry?: TelaVersionEntry; error?: string } {
    const absExe = resolve(exePath.trim())
    if (!existsSync(absExe)) {
      return { ok: false, error: `指定的 tela.exe 不存在: ${absExe}` }
    }
    const st = statSync(absExe)
    if (!st.isFile()) {
      return { ok: false, error: `指定路径不是可执行文件: ${absExe}` }
    }

    const probed = this.versionProber(absExe)
    const fromPath = extractVersionFromPath(absExe)
    const version = normalizeSemver(probed || fromPath || options?.versionHint || '0.0.0')
    const binDir = dirname(absExe)
    const installDir = basename(binDir).toLowerCase() === 'bin' ? dirname(binDir) : binDir

    // 检查是否已有同路径接管记录
    const existingIdx = this.config.versions.findIndex(
      (v) => resolve(v.exePath).toLowerCase() === absExe.toLowerCase()
    )
    const id = existingIdx >= 0 ? this.config.versions[existingIdx].id : `adopted-${version}-${Date.now().toString(36)}`
    const w4a4Candidates = ['tela_w4a4.dll', 'tela_w4a4-windows-x86_64-cu128.dll', 'tela_w4a4-windows-x86_64-cu134.dll']
    const w4a4Found = w4a4Candidates.map((n) => join(binDir, n)).find((p) => existsSync(p))

    const entry: TelaVersionEntry = {
      id,
      version,
      exePath: absExe,
      installDir: resolve(installDir),
      source: 'adopted',
      cudaVariant: 'unknown',
      hasW4a4: Boolean(w4a4Found),
      ...(w4a4Found ? { w4a4Path: resolve(w4a4Found) } : {}),
      installedAt: new Date().toISOString(),
      ...(options?.notes ? { notes: options.notes } : {})
    }

    if (existingIdx >= 0) {
      this.config.versions[existingIdx] = entry
    } else {
      this.config.versions.push(entry)
    }

    if (options?.activate !== false && (!this.config.activeVersionId || options?.activate === true)) {
      this.config.activeVersionId = entry.id
    }
    this.saveConfigToDisk()
    return { ok: true, entry: { ...entry } }
  }

  /**
   * 扫描并接管已有模型目录（如本机 `<tela-root>/models` 或 ComfyUI `models` 嵌套子目录）：
   * - 按文件名与大小即时识别并登记，零下载、零复制；
   * - 可选异步启动后台低优先级 SHA-256 校验。
   */
  adoptModelDir(
    dirPath: string,
    options?: { asPrimary?: boolean; verifySha256InBackground?: boolean }
  ): AdoptScanResult {
    const absDir = resolve(dirPath.trim())
    if (!existsSync(absDir) || !statSync(absDir).isDirectory()) {
      throw new Error(`模型目录不存在或不是文件夹: ${absDir}`)
    }

    const catalogIndex = this.buildCatalogFilenameIndex()
    const allFiles = listFilesRecursive(absDir)
    const entries: AdoptScanEntry[] = []
    const newlyAdoptedKeys: string[] = []
    let totalBytes = 0

    for (const fullPath of allFiles) {
      const ext = extname(fullPath).toLowerCase()
      if (!MODEL_WEIGHT_EXTENSIONS.has(ext)) continue

      let st
      try {
        st = statSync(fullPath)
      } catch {
        continue
      }
      if (!st.isFile() || st.size <= 0) continue

      const filename = basename(fullPath)
      const lowFilename = filename.toLowerCase()
      const hit = catalogIndex.get(lowFilename)

      let targetSubdir: TelaModelSubdir | null = null
      let matchedCatalog = false
      let packIds: string[] = []
      let repo: string | undefined
      let remotePath: string | undefined

      if (hit) {
        targetSubdir = hit.targetSubdir
        matchedCatalog = true
        packIds = [...hit.packIds]
        repo = hit.repo || undefined
        remotePath = hit.remotePath || undefined
      } else {
        // 识别社区/自训模型（例如位于标准子目录 loras/、diffusion_models/ 等下的 .safetensors）
        const inferredSubdir = inferSubdirFromPath(absDir, fullPath, this.catalog.modelSubdirs)
        if (inferredSubdir) {
          targetSubdir = inferredSubdir
          matchedCatalog = false
          packIds = inferredSubdir === 'loras' ? ['custom_community_lora'] : []
        }
      }

      if (!targetSubdir) continue

      const key = makeModelFileKey(targetSubdir, filename)
      const prev = this.config.registeredFiles[key]
      const isNew = !prev
      const mergedPackIds = Array.from(new Set([...(prev?.packIds || []), ...packIds]))

      this.config.registeredFiles[key] = {
        key,
        filename,
        targetSubdir,
        path: resolve(fullPath),
        bytes: st.size,
        sha256: prev && prev.path.toLowerCase() === resolve(fullPath).toLowerCase() ? prev.sha256 : '',
        sha256Verified: prev && prev.path.toLowerCase() === resolve(fullPath).toLowerCase() ? prev.sha256Verified : false,
        source: prev?.source === 'downloaded' && prev.path.toLowerCase() === resolve(fullPath).toLowerCase() ? 'downloaded' : 'adopted',
        packIds: mergedPackIds,
        ...(repo ? { repo } : {}),
        ...(remotePath ? { remotePath } : {}),
        installedAt: prev?.installedAt || new Date().toISOString()
      }

      totalBytes += st.size
      newlyAdoptedKeys.push(key)
      entries.push({
        key,
        filename,
        targetSubdir,
        path: resolve(fullPath),
        bytes: st.size,
        matchedCatalog,
        packIds: mergedPackIds,
        isNew
      })
    }

    // 记录目录到主目录或只读附加目录
    if (options?.asPrimary || !this.config.modelsDir) {
      this.config.modelsDir = absDir
      this.config.extraModelDirs = this.config.extraModelDirs.filter((d) => resolve(d).toLowerCase() !== absDir.toLowerCase())
    } else if (
      resolve(this.config.modelsDir).toLowerCase() !== absDir.toLowerCase() &&
      !this.config.extraModelDirs.some((d) => resolve(d).toLowerCase() === absDir.toLowerCase())
    ) {
      this.config.extraModelDirs.push(absDir)
    }

    this.saveConfigToDisk()

    let backgroundVerificationScheduled = false
    if (options?.verifySha256InBackground && newlyAdoptedKeys.length > 0) {
      void this.verifyRegisteredFilesInBackground(newlyAdoptedKeys)
      backgroundVerificationScheduled = true
    }

    const caps = this.computeCapabilities()
    const capabilitiesReady = caps.filter((c) => c.ready).map((c) => c.id)

    return {
      scannedDir: absDir,
      scannedFilesCount: allFiles.length,
      recognizedCount: entries.length,
      newlyRegisteredCount: entries.filter((e) => e.isNew).length,
      totalBytes,
      entries,
      capabilitiesReady,
      backgroundVerificationScheduled
    }
  }

  /**
   * 后台低优先级 SHA-256 校验：逐个计算已接管文件的哈希并与已知 catalog SHA-256 核对。
   */
  verifyRegisteredFilesInBackground(keys?: string[]): Promise<RegisteredModelFile[]> {
    this.stopBackgroundVerification()
    const ac = new AbortController()
    this.bgVerifyController = ac

    const targetKeys =
      keys && keys.length > 0
        ? keys.filter((k) => Boolean(this.config.registeredFiles[k]))
        : Object.keys(this.config.registeredFiles).filter((k) => !this.config.registeredFiles[k].sha256Verified)

    const expectedShaIndex = this.buildExpectedSha256Index()

    const runner = (async (): Promise<RegisteredModelFile[]> => {
      const updated: RegisteredModelFile[] = []
      for (const key of targetKeys) {
        if (ac.signal.aborted) break
        const rec = this.config.registeredFiles[key]
        if (!rec || !existsSync(rec.path)) continue
        try {
          // 低优先级让出事件循环，避免阻塞 UI 与编辑响应
          await new Promise((r) => setTimeout(r, 5))
          if (ac.signal.aborted) break
          const sha = await computeFileSha256(rec.path, ac.signal)
          const expected = expectedShaIndex.get(key.toLowerCase()) || ''
          rec.sha256 = sha
          rec.lastVerifiedAt = new Date().toISOString()
          if (expected && sha.toLowerCase() !== expected.toLowerCase()) {
            rec.sha256Verified = false
            rec.verifyError = `SHA-256 不匹配（期望 ${expected.slice(0, 12)}…，实际 ${sha.slice(0, 12)}…）`
          } else {
            rec.sha256Verified = true
            rec.verifyError = undefined
          }
          this.saveConfigToDisk()
          const snapshot = { ...rec, packIds: [...rec.packIds] }
          updated.push(snapshot)
          this.onBackgroundVerifyFile?.(snapshot)
        } catch (err) {
          if (ac.signal.aborted) break
          rec.sha256Verified = false
          rec.verifyError = err instanceof Error ? err.message : String(err)
          this.saveConfigToDisk()
        }
      }
      return updated
    })()

    this.bgVerifyPromise = runner
    return runner
  }

  /** 停止后台 SHA-256 校验 */
  stopBackgroundVerification(): void {
    if (this.bgVerifyController) {
      this.bgVerifyController.abort()
      this.bgVerifyController = null
    }
  }

  /** 等待当前后台校验完成（主要用于测试与优雅停机） */
  async waitForBackgroundVerification(): Promise<RegisteredModelFile[]> {
    if (!this.bgVerifyPromise) return []
    return await this.bgVerifyPromise
  }

  /**
   * 导入自定义模型（支持本地 `.safetensors` 文件导入，或自定义 URL / HF 仓库地址下载登记）。
   * 同时作为 `minimax_h3_latent_upscaler_3d_conv_v1_bf16` 与社区/自训 LoRA 的统一入口。
   */
  async importCustomModel(
    options: ImportCustomModelOptions
  ): Promise<{ ok: boolean; file?: RegisteredModelFile; task?: DownloadTask; error?: string }> {
    const subdir = options.targetSubdir
    if (!this.catalog.modelSubdirs.includes(subdir)) {
      return { ok: false, error: `不支持的模型子目录: ${subdir}` }
    }

    // 模式 A：本地文件导入
    if (options.sourcePath && options.sourcePath.trim()) {
      const srcPath = resolve(options.sourcePath.trim())
      if (!existsSync(srcPath) || !statSync(srcPath).isFile()) {
        return { ok: false, error: `本地模型文件不存在: ${srcPath}` }
      }
      const st = statSync(srcPath)
      if (st.size <= 0) {
        return { ok: false, error: `本地模型文件为空: ${srcPath}` }
      }
      const filename = (options.filename || basename(srcPath)).trim()
      let finalPath = srcPath

      if (options.copyToModelsDir) {
        if (!this.config.modelsDir) {
          return { ok: false, error: '尚未配置模型主目录 modelsDir，无法执行复制导入' }
        }
        const destDir = join(this.config.modelsDir, subdir)
        mkdirSync(destDir, { recursive: true })
        finalPath = join(destDir, filename)
        if (resolve(srcPath).toLowerCase() !== resolve(finalPath).toLowerCase()) {
          const tmp = `${finalPath}.${process.pid}.${Date.now()}.part`
          copyFileSync(srcPath, tmp)
          renameSync(tmp, finalPath)
        }
      }

      const sha256 = await computeFileSha256(finalPath)
      if (options.expectedSha256 && sha256.toLowerCase() !== options.expectedSha256.toLowerCase()) {
        if (options.copyToModelsDir && finalPath !== srcPath && existsSync(finalPath)) {
          unlinkSync(finalPath)
        }
        return { ok: false, error: `导入文件 SHA-256 校验失败（实际 ${sha256.slice(0, 12)}…）` }
      }

      const key = makeModelFileKey(subdir, filename)
      const catalogHit = this.buildCatalogFilenameIndex().get(filename.toLowerCase())
      const packIds = Array.from(
        new Set([
          ...(options.packId ? [options.packId] : []),
          ...(catalogHit?.packIds || []),
          ...(subdir === 'loras' && !catalogHit ? ['custom_community_lora'] : [])
        ])
      )

      const record: RegisteredModelFile = {
        key,
        filename,
        targetSubdir: subdir,
        path: resolve(finalPath),
        bytes: statSync(finalPath).size,
        sha256,
        sha256Verified: true,
        source: 'imported',
        packIds,
        installedAt: new Date().toISOString(),
        lastVerifiedAt: new Date().toISOString()
      }
      this.config.registeredFiles[key] = record
      this.saveConfigToDisk()
      return { ok: true, file: { ...record, packIds: [...record.packIds] } }
    }

    // 模式 B：自定义下载地址或 HF 仓库直连下载
    if (!this.config.modelsDir) {
      return { ok: false, error: '请先设置模型存储主目录（modelsDir）后再下载自定义模型' }
    }

    let url = ''
    let allowLocalhost = false
    let filename = (options.filename || '').trim()

    if (options.remoteUrl && options.remoteUrl.trim()) {
      url = options.remoteUrl.trim()
      allowLocalhost = url.includes('127.0.0.1') || url.includes('localhost')
      if (!filename) {
        try {
          filename = basename(new URL(url).pathname)
        } catch {
          filename = 'custom_model.safetensors'
        }
      }
    } else if (options.repo && options.remotePath) {
      const resolved = resolveHuggingFaceUrl(
        { repo: options.repo, remotePath: options.remotePath, revision: options.revision || 'main' },
        this.config.network,
        this.catalog
      )
      url = resolved.url
      allowLocalhost = resolved.allowLocalhost
      if (!filename) filename = basename(options.remotePath)
    } else {
      return { ok: false, error: '请提供 sourcePath、remoteUrl 或 repo + remotePath' }
    }

    const destPath = join(this.config.modelsDir, subdir, filename)
    const catalogHit = this.buildCatalogFilenameIndex().get(filename.toLowerCase())
    const packIds = Array.from(
      new Set([
        ...(options.packId ? [options.packId] : []),
        ...(catalogHit?.packIds || []),
        ...(subdir === 'loras' && !catalogHit ? ['custom_community_lora'] : [])
      ])
    )

    const task = this.downloadEngine.enqueue({
      kind: 'custom_file',
      label: filename,
      url,
      targetPath: destPath,
      filename,
      targetSubdir: subdir,
      packIds,
      repo: options.repo,
      remotePath: options.remotePath,
      revision: options.revision,
      expectedSha256: options.expectedSha256,
      allowLocalhost,
      sendHfToken: Boolean(options.repo)
    })

    return { ok: true, task }
  }

  /**
   * 批量下载模型包（支持 preset 或 packIds，自动去重、跳过已装、先过许可与 Agent 5GB 门禁）。
   */
  downloadModelPacks(request: {
    packIds?: string[]
    preset?: ModelPresetId
    quantVariant?: ModelQuantVariant
    gpu?: GpuHardwareProfile
    includeOptional?: boolean
    initiatedByAgent?: boolean
  }): DownloadModelPacksResult {
    const auth = this.checkDownloadAuthorization({
      packIds: request.packIds,
      preset: request.preset,
      quantVariant: request.quantVariant,
      gpu: request.gpu,
      includeOptional: request.includeOptional,
      initiatedByAgent: request.initiatedByAgent
    })
    if (auth.needsUserConfirmation) {
      return {
        ok: false,
        needsUserConfirmation: true,
        authorization: auth,
        enqueuedTasks: [],
        skippedInstalledKeys: [],
        localImportOnlyPacks: auth.localImportOnlyPacks,
        error: auth.reason
      }
    }

    if (!this.config.modelsDir) {
      return {
        ok: false,
        enqueuedTasks: [],
        skippedInstalledKeys: [],
        localImportOnlyPacks: auth.localImportOnlyPacks,
        error: '尚未配置模型主目录 modelsDir'
      }
    }

    const plan = this.resolvePackDownloadPlan({
      packIds: request.packIds,
      preset: request.preset,
      quantVariant: request.quantVariant,
      gpu: request.gpu,
      includeOptional: request.includeOptional
    })

    const skippedInstalledKeys: string[] = []
    const enqueuedTasks: DownloadTask[] = []

    for (const item of plan.files) {
      if (item.alreadyInstalled) {
        skippedInstalledKeys.push(item.key)
        // 为已装共享文件补充关联 packIds，保持引用计数准确
        const rec = this.config.registeredFiles[item.key]
        if (rec) {
          rec.packIds = Array.from(new Set([...rec.packIds, ...item.packIds]))
        }
        continue
      }

      const resolved = resolveHuggingFaceUrl(
        { repo: item.spec.repo, remotePath: item.spec.remotePath, revision: item.spec.revision },
        this.config.network,
        this.catalog
      )
      const targetPath = join(this.config.modelsDir, item.spec.targetSubdir, item.spec.filename)
      const task = this.downloadEngine.enqueue({
        kind: 'model_file',
        label: `${item.spec.filename}`,
        url: resolved.url,
        targetPath,
        filename: item.spec.filename,
        targetSubdir: item.spec.targetSubdir,
        packIds: item.packIds,
        repo: item.spec.repo,
        remotePath: item.spec.remotePath,
        revision: item.spec.revision,
        expectedSha256: item.spec.sha256 || undefined,
        approxBytes: item.spec.approxBytes,
        allowLocalhost: resolved.allowLocalhost,
        sendHfToken: true
      })
      enqueuedTasks.push(task)
    }

    if (skippedInstalledKeys.length > 0) {
      this.saveConfigToDisk()
    }

    return {
      ok: true,
      enqueuedTasks,
      skippedInstalledKeys,
      localImportOnlyPacks: plan.localImportOnlyPacks
    }
  }

  /**
   * 删除模型包前预评估影响：共享文件引用计数检查 + 将失效的功能能力列表。
   */
  inspectDeletePackImpact(packId: string): DeletePackImpact {
    const pack = this.catalog.modelPacks.find((p) => p.id === packId)
    if (!pack) {
      throw new Error(`未知模型包 ID: ${packId}`)
    }

    const packFileKeys = this.collectAllRegisteredKeysForPack(pack)
    const activeOtherPacksByKey = this.computeActivePackUsageMap(packId)

    const deletableFiles: string[] = []
    const keptSharedFiles: Array<{ key: string; usedByPacks: string[] }> = []
    let reclaimableBytes = 0

    for (const key of packFileKeys) {
      const rec = this.config.registeredFiles[key]
      if (!rec) continue
      const otherUsers = activeOtherPacksByKey.get(key) || []
      if (otherUsers.length > 0) {
        keptSharedFiles.push({ key, usedByPacks: otherUsers })
      } else {
        deletableFiles.push(key)
        reclaimableBytes += rec.bytes
      }
    }

    // 模拟删除后的能力表，精确列出受影响而变为不可用的能力
    const beforeCaps = this.computeCapabilities(this.config.registeredFiles)
    const simulatedFiles: Record<string, RegisteredModelFile> = { ...this.config.registeredFiles }
    for (const key of deletableFiles) {
      delete simulatedFiles[key]
    }
    const afterCaps = this.computeCapabilities(simulatedFiles)
    const affectedCapabilities: CapabilityId[] = []
    for (let i = 0; i < beforeCaps.length; i++) {
      if (beforeCaps[i].ready && !afterCaps[i].ready) {
        affectedCapabilities.push(beforeCaps[i].id)
      }
    }

    return {
      packId,
      deletableFiles,
      keptSharedFiles,
      reclaimableBytes,
      affectedCapabilities
    }
  }

  /**
   * 安全删除模型包（严格执行共享文件引用计数）：
   * - 仅当某文件不再被任何其他已安装模型包引用时删除；
   * - 仅物理删除位于可写 `modelsDir` 内且非符号链接的文件（不误删外部只读接管目录）。
   */
  deleteModelPack(packId: string, options?: { deleteDiskFiles?: boolean }): DeletePackResult {
    try {
      const impact = this.inspectDeletePackImpact(packId)
      const deleteDisk = options?.deleteDiskFiles !== false
      let reclaimedBytes = 0
      const deletedFiles: string[] = []

      for (const key of impact.deletableFiles) {
        const rec = this.config.registeredFiles[key]
        if (!rec) continue
        if (deleteDisk && this.config.modelsDir && existsSync(rec.path)) {
          if (isPathStrictlyInsideDir(this.config.modelsDir, rec.path)) {
            const lst = lstatSync(rec.path)
            if (!lst.isSymbolicLink() && lst.isFile()) {
              unlinkSync(rec.path)
              reclaimedBytes += rec.bytes
            }
          }
        }
        delete this.config.registeredFiles[key]
        deletedFiles.push(key)
      }

      // 保留共享文件，但把当前被删包 ID 从其 packIds 移除
      for (const shared of impact.keptSharedFiles) {
        const rec = this.config.registeredFiles[shared.key]
        if (rec) {
          rec.packIds = rec.packIds.filter((id) => id !== packId)
        }
      }

      this.saveConfigToDisk()
      return {
        ok: true,
        packId,
        deletedFiles,
        keptSharedFiles: impact.keptSharedFiles,
        reclaimedBytes,
        affectedCapabilities: impact.affectedCapabilities
      }
    } catch (err) {
      return {
        ok: false,
        packId,
        deletedFiles: [],
        keptSharedFiles: [],
        reclaimedBytes: 0,
        affectedCapabilities: [],
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  /**
   * 精确计算全部 AI 能力的就绪度与缺失文件列表（兼容既有 15 项 + Tela v0.5.25 新增 7 项）。
   */
  computeCapabilities(
    filesOverride?: Record<string, RegisteredModelFile>
  ): CapabilityReadiness[] {
    const regFiles = filesOverride || this.config.registeredFiles
    const validBySubdirAndName = new Map<string, RegisteredModelFile>()
    for (const rec of Object.values(regFiles)) {
      if (!rec || rec.verifyError || !existsSync(rec.path)) continue
      validBySubdirAndName.set(`${rec.targetSubdir}/${rec.filename.toLowerCase()}`, rec)
    }

    const mapped = this.catalog.capabilities.map((cap) => {
      const matchedFiles: string[] = []
      const missingFiles: string[] = []
      const missingSlots: CapabilityReadiness['missingSlots'] = []

      for (const group of cap.requirementGroups) {
        let hit: RegisteredModelFile | undefined
        for (const candidateName of group.anyOfFilenames) {
          const found = validBySubdirAndName.get(`${group.targetSubdir}/${candidateName.toLowerCase()}`)
          if (found) {
            hit = found
            break
          }
        }
        if (hit) {
          matchedFiles.push(hit.key)
        } else {
          const suggested = group.anyOfFilenames[0] || ''
          missingFiles.push(suggested)
          missingSlots.push({
            slotId: group.slotId,
            labelZh: group.labelZh,
            targetSubdir: group.targetSubdir,
            suggestedFilename: suggested
          })
        }
      }

      const ready = missingSlots.length === 0
      return {
        id: cap.id,
        nameZh: cap.nameZh,
        nameEn: cap.nameEn,
        status: ready ? ('ready' as const) : ('missing' as const),
        ready,
        matchedFiles,
        missingFiles,
        missingSlots,
        recommendedPackIds: [...cap.recommendedPackIds]
      }
    })

    // Ensure every capability ID in CAPABILITY_IDS has an entry even if loaded against an older custom catalog
    const seen = new Set<string>(mapped.map((c) => c.id))
    for (const capId of CAPABILITY_IDS) {
      if (!seen.has(capId)) {
        mapped.push({
          id: capId,
          nameZh: capId,
          nameEn: capId,
          status: ALL_CAPABILITIES_DISABLED[capId] ? 'ready' : 'missing',
          ready: Boolean(ALL_CAPABILITIES_DISABLED[capId]),
          matchedFiles: [],
          missingFiles: [],
          missingSlots: [],
          recommendedPackIds: []
        })
      }
    }
    return mapped
  }

  /** 计算全部模型包的当前安装与下载状态视图 */
  listModelPackStatuses(options?: { quantVariant?: ModelQuantVariant; gpu?: GpuHardwareProfile }): ModelPackStatus[] {
    const queue = this.downloadEngine.getQueueState()
    const activeByKey = new Map<string, DownloadTask>()
    for (const t of queue.tasks) {
      if (t.targetSubdir && (t.state === 'queued' || t.state === 'downloading' || t.state === 'verifying' || t.state === 'paused')) {
        activeByKey.set(makeModelFileKey(t.targetSubdir, t.filename), t)
      }
    }

    return this.catalog.modelPacks.map((pack) => {
      const variant = selectPackVariant(pack, this.catalog, options?.quantVariant || 'auto', options?.gpu)
      const fileStatuses: ModelFileStatus[] = variant.files.map((f) => {
        const key = makeModelFileKey(f.targetSubdir, f.filename)
        const reg = this.findRegisteredFileForSpec(f)
        const dl = activeByKey.get(key)

        let status: ModelFileStatus['status'] = 'missing'
        if (reg && existsSync(reg.path)) {
          status = reg.verifyError ? 'verify_failed' : 'installed'
        } else if (dl) {
          status = 'downloading'
        }

        return {
          key,
          filename: f.filename,
          targetSubdir: f.targetSubdir,
          approxBytes: f.approxBytes,
          required: f.required !== false,
          shared: Boolean(f.shared),
          localImportOnly: Boolean(f.localImportOnly || pack.localImportOnly),
          status,
          ...(reg ? { localPath: reg.path, bytesOnDisk: reg.bytes, sha256: reg.sha256, sha256Verified: reg.sha256Verified, verifyError: reg.verifyError } : {}),
          ...(dl ? { downloadTaskId: dl.id, downloadProgress: dl.progress } : {})
        }
      })

      const requiredFiles = fileStatuses.filter((f) => f.required)
      let packStatus: ModelPackStatus['status'] = 'missing'
      if (fileStatuses.some((f) => f.status === 'verify_failed')) {
        packStatus = 'verify_failed'
      } else if (fileStatuses.some((f) => f.status === 'downloading')) {
        packStatus = 'downloading'
      } else if (requiredFiles.length > 0 && requiredFiles.every((f) => f.status === 'installed')) {
        packStatus = 'installed'
      } else if (fileStatuses.some((f) => f.status === 'installed')) {
        packStatus = 'partial'
      }

      return {
        id: pack.id,
        nameZh: pack.nameZh,
        nameEn: pack.nameEn,
        category: pack.category,
        descriptionZh: pack.descriptionZh,
        descriptionEn: pack.descriptionEn,
        capabilities: [...pack.capabilities],
        minTelaVersion: pack.minTelaVersion,
        gpuRequirement: pack.gpuRequirement,
        license: pack.license,
        localImportOnly: Boolean(pack.localImportOnly),
        isCustomSlot: Boolean(pack.isCustomSlot),
        selectedVariant: variant.variantId,
        availableVariants: Object.keys(pack.variants),
        totalApproxBytes: requiredFiles.reduce((s, f) => s + f.approxBytes, 0),
        installedBytes: fileStatuses.reduce((s, f) => s + (f.status === 'installed' ? f.bytesOnDisk || f.approxBytes : 0), 0),
        status: packStatus,
        files: fileStatuses
      }
    })
  }

  /** 获取完整状态快照（带 2500ms TTL 缓存，供设置 UI 与 MCP `manage_engine(action='status')` 使用） */
  getStatusSnapshot(gpu?: GpuHardwareProfile): EngineStatusSnapshot {
    const gpuKey = gpu
      ? JSON.stringify({
          smArch: gpu.smArch ?? null,
          totalVramMib: gpu.totalVramMib ?? null,
          driverVersion: gpu.driverVersion ?? ''
        })
      : ''
    const now = Date.now()
    if (
      this.cachedSnapshot &&
      this.cachedSnapshotGpuKey === gpuKey &&
      now - this.cachedSnapshotAt < TelaEngineManager.SNAPSHOT_CACHE_TTL_MS
    ) {
      return {
        ...this.cachedSnapshot,
        capabilities: { ...this.cachedSnapshot.capabilities },
        capabilityList: [...this.cachedSnapshot.capabilityList],
        installedVersions: this.cachedSnapshot.installedVersions.map((v) => ({ ...v })),
        extraModelDirs: [...this.cachedSnapshot.extraModelDirs],
        network: { ...this.cachedSnapshot.network },
        acceptedLicenses: { ...this.cachedSnapshot.acceptedLicenses },
        ...(this.cachedSnapshot.cudaRecommendation
          ? { cudaRecommendation: { ...this.cachedSnapshot.cudaRecommendation } }
          : {})
      }
    }

    const resolvedExe = this.resolveEffectiveTelaExe()
    const activeVersion = resolvedExe.entry ? { ...resolvedExe.entry } : null
    const latestVersion = normalizeSemver(this.catalog.recommendedTelaVersion)
    const activeSemver = activeVersion ? normalizeSemver(activeVersion.version) : ''
    const meetsMinVersion = Boolean(activeSemver && compareSemver(activeSemver, this.catalog.minTelaVersion) >= 0)
    const updateAvailable = Boolean(activeSemver && compareSemver(latestVersion, activeSemver) > 0)

    const capabilityList = this.computeCapabilities()
    const capabilities = {} as Record<CapabilityId, CapabilityReadiness>
    for (const c of capabilityList) {
      capabilities[c.id] = c
    }

    let diskSpace: DiskSpaceInfo | null = null
    if (this.config.modelsDir) {
      try {
        diskSpace = this.diskSpaceProvider(this.config.modelsDir)
      } catch {
        diskSpace = null
      }
    }

    const { hfToken, ...safeNetwork } = this.config.network
    const rec = recommendQuantVariantForGpu(this.catalog, gpu)

    const snapshot: EngineStatusSnapshot = {
      configured: Boolean(resolvedExe.path),
      configPath: this.configPath,
      catalogVersion: this.catalog.catalogVersion,
      minTelaVersion: this.catalog.minTelaVersion,
      recommendedTelaVersion: latestVersion,
      activeVersion,
      telaExeResolved: resolvedExe.path,
      telaExeSource: resolvedExe.source,
      meetsMinVersion,
      updateAvailable,
      latestVersion,
      installedVersions: this.config.versions.map((v) => ({ ...v })),
      modelsDir: this.config.modelsDir,
      extraModelDirs: [...this.config.extraModelDirs],
      diskSpace,
      recommendedQuant: rec.quant,
      cudaRecommendation: this.getCudaRecommendation({ gpu }),
      capabilities,
      capabilityList,
      packs: this.listModelPackStatuses({ gpu }),
      queue: this.downloadEngine.getQueueState(),
      network: {
        ...safeNetwork,
        hasHfToken: Boolean(hfToken && hfToken.trim())
      },
      runtime: {
        ...createDefaultTelaRuntimePrefs(),
        ...(this.config.runtime || {})
      },
      acceptedLicenses: { ...this.config.acceptedLicenses },
      agentConfirmThresholdGb: this.config.agentConfirmThresholdGb
    }
    this.cachedSnapshot = snapshot
    this.cachedSnapshotAt = now
    this.cachedSnapshotGpuKey = gpuKey
    return {
      ...snapshot,
      capabilities: { ...snapshot.capabilities },
      capabilityList: [...snapshot.capabilityList],
      installedVersions: snapshot.installedVersions.map((v) => ({ ...v })),
      extraModelDirs: [...snapshot.extraModelDirs],
      network: { ...snapshot.network },
      acceptedLicenses: { ...snapshot.acceptedLicenses },
      cudaRecommendation: snapshot.cudaRecommendation
        ? { ...snapshot.cudaRecommendation }
        : undefined
    }
  }

  /** 停机清理：停止后台校验并优雅暂停活跃下载（保留 `.part` 供下次恢复） */
  async shutdown(): Promise<void> {
    this.stopBackgroundVerification()
    await this.downloadEngine.shutdown()
  }

  // ===================== 私有辅助方法 =====================

  private loadCatalogFromDisk(): ModelCatalog {
    if (!existsSync(this.catalogPath)) {
      throw new Error(`未找到 Tela 模型目录清单文件: ${this.catalogPath}`)
    }
    const raw = JSON.parse(readFileSync(this.catalogPath, 'utf-8')) as ModelCatalog
    if (!raw || typeof raw.schemaVersion !== 'number' || !Array.isArray(raw.modelPacks) || !Array.isArray(raw.telaReleases)) {
      throw new Error(`tela-catalog.json 格式不合法: ${this.catalogPath}`)
    }
    return raw
  }

  private loadConfigFromDisk(): TelaLocalConfig {
    const def = createDefaultTelaLocalConfig()
    if (!existsSync(this.configPath)) {
      return def
    }
    try {
      const raw = JSON.parse(readFileSync(this.configPath, 'utf-8')) as Partial<TelaLocalConfig>
      const versions: TelaVersionEntry[] = Array.isArray(raw.versions) ? raw.versions.filter((v) => v && typeof v.id === 'string') : []
      const activeVersionId =
        typeof raw.activeVersionId === 'string' && versions.some((v) => v.id === raw.activeVersionId)
          ? raw.activeVersionId
          : null
      const activeEntry = versions.find((v) => v.id === activeVersionId)
      const telaExe = activeEntry?.exePath || (typeof raw.telaExe === 'string' ? raw.telaExe : '')

      return {
        schemaVersion: 1,
        activeVersionId,
        telaExe,
        versions,
        modelsDir: typeof raw.modelsDir === 'string' ? raw.modelsDir : '',
        extraModelDirs: Array.isArray(raw.extraModelDirs) ? raw.extraModelDirs.filter((d): d is string => typeof d === 'string') : [],
        registeredFiles:
          raw.registeredFiles && typeof raw.registeredFiles === 'object' ? { ...raw.registeredFiles } : {},
        network: {
          ...createDefaultNetworkSettings(),
          ...(raw.network && typeof raw.network === 'object' ? raw.network : {})
        },
        runtime: {
          ...createDefaultTelaRuntimePrefs(),
          ...(raw.runtime && typeof raw.runtime === 'object' ? raw.runtime : {})
        },
        ...(normalizeModelResidencyPrefs(raw.modelResidency)
          ? { modelResidency: normalizeModelResidencyPrefs(raw.modelResidency) }
          : {}),
        acceptedLicenses:
          raw.acceptedLicenses && typeof raw.acceptedLicenses === 'object' ? { ...raw.acceptedLicenses } : {},
        agentConfirmThresholdGb:
          typeof raw.agentConfirmThresholdGb === 'number' && Number.isFinite(raw.agentConfirmThresholdGb)
            ? raw.agentConfirmThresholdGb
            : DEFAULT_AGENT_CONFIRM_THRESHOLD_GB,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString()
      }
    } catch {
      return def
    }
  }

  /** 更新并持久化模型驻留策略（与 C++ manage_tela_workers(set_residency) 写同一 tela.json 字段） */
  updateModelResidency(patch: {
    mode?: TelaModelResidencyMode
    maxResidentSlots?: number
    idleSeconds?: number
    unloadGranularity?: 'soft' | 'hard'
  }): TelaModelResidencyPrefs {
    const base = this.config.modelResidency || { mode: 'keep_resident', maxResidentSlots: 1, idleSeconds: 300, unloadGranularity: 'soft' as const }
    const next = normalizeModelResidencyPrefs({
      ...base,
      ...patch
    }) || base
    this.config.modelResidency = next
    this.saveConfigToDisk()
    return { ...next }
  }

  private saveConfigToDisk(): void {
    const activeEntry = this.config.versions.find((v) => v.id === this.config.activeVersionId)
    this.config.telaExe = activeEntry?.exePath || ''
    this.config.updatedAt = new Date().toISOString()
    let mrToWrite = this.config.modelResidency
    if (!mrToWrite && existsSync(this.configPath)) {
      try {
        const disk = JSON.parse(readFileSync(this.configPath, 'utf-8')) as { modelResidency?: unknown }
        mrToWrite = normalizeModelResidencyPrefs(disk.modelResidency)
      } catch {
        mrToWrite = undefined
      }
    }
    writeJsonAtomic(this.configPath, {
      ...this.config,
      ...(mrToWrite ? { modelResidency: mrToWrite } : {})
    })
    this.invalidateCache()
  }

  /** 按驱动版本 / 最高 CUDA 版本与资产可用性计算 cu128 / cu134 推荐（供快照、预览与安装解析共用） */
  getCudaRecommendation(options?: {
    gpu?: GpuHardwareProfile
    assets?: Partial<Record<'cu128' | 'cu134', TelaReleaseAsset>>
  }): TelaCudaBuildRecommendation {
    const env = this.cudaEnvProber()
    const gpuDriver = options?.gpu?.driverVersion?.trim() || ''
    const driverVersion = gpuDriver || env.driverVersion
    const maxCudaVersion = env.maxCudaVersion
    const fallbackVariant = this.cudaVariantProber()
    return buildTelaCudaRecommendation({
      driverVersion,
      maxCudaVersion,
      fallbackVariant,
      ...(options?.assets
        ? {
            availableVariants: {
              cu128: Boolean(options.assets.cu128),
              cu134: Boolean(options.assets.cu134)
            }
          }
        : {})
    })
  }

  private resolveCudaVariant(
    requested: TelaCudaVariant,
    gpu?: GpuHardwareProfile,
    availableAssets?: Partial<Record<'cu128' | 'cu134', TelaReleaseAsset>>
  ): 'cu128' | 'cu134' {
    if (requested === 'cu128' || requested === 'cu134') return requested
    return this.getCudaRecommendation({ gpu, assets: availableAssets }).variant
  }

  private locateTelaExeInDir(rootDir: string): string | null {
    const exeName = process.platform === 'win32' ? 'tela.exe' : 'tela'
    const directCandidates = [join(rootDir, 'bin', exeName), join(rootDir, exeName)]
    for (const c of directCandidates) {
      if (existsSync(c) && statSync(c).isFile()) return c
    }
    const all = listFilesRecursive(rootDir)
    const found = all.find((p) => basename(p).toLowerCase() === exeName)
    return found || null
  }

  private handleDownloadCompleted(task: DownloadTask): void {
    if ((task.kind !== 'model_file' && task.kind !== 'custom_file') || !task.targetSubdir) return
    const key = makeModelFileKey(task.targetSubdir, task.filename)
    const prev = this.config.registeredFiles[key]
    const packIds = Array.from(new Set([...(prev?.packIds || []), ...(task.packIds || [])]))
    this.config.registeredFiles[key] = {
      key,
      filename: task.filename,
      targetSubdir: task.targetSubdir,
      path: resolve(task.targetPath),
      bytes: task.totalBytes,
      sha256: task.actualSha256 || '',
      sha256Verified: true,
      source: 'downloaded',
      packIds,
      ...(task.repo ? { repo: task.repo } : {}),
      ...(task.remotePath ? { remotePath: task.remotePath } : {}),
      installedAt: new Date().toISOString(),
      lastVerifiedAt: new Date().toISOString()
    }
    this.saveConfigToDisk()
  }

  private buildCatalogFilenameIndex(): Map<
    string,
    { targetSubdir: TelaModelSubdir; packIds: string[]; repo: string; remotePath: string }
  > {
    const idx = new Map<string, { targetSubdir: TelaModelSubdir; packIds: string[]; repo: string; remotePath: string }>()
    const upsert = (name: string, subdir: TelaModelSubdir, packId: string, repo: string, remotePath: string): void => {
      const low = name.toLowerCase()
      const existing = idx.get(low)
      if (existing) {
        if (!existing.packIds.includes(packId)) existing.packIds.push(packId)
      } else {
        idx.set(low, { targetSubdir: subdir, packIds: [packId], repo, remotePath })
      }
    }

    for (const pack of this.catalog.modelPacks) {
      for (const variant of Object.values(pack.variants)) {
        for (const f of variant.files) {
          upsert(f.filename, f.targetSubdir, pack.id, f.repo, f.remotePath)
          if (f.alternateFilenames) {
            for (const alt of f.alternateFilenames) {
              upsert(alt, f.targetSubdir, pack.id, f.repo, f.remotePath)
            }
          }
        }
      }
    }
    return idx
  }

  private buildExpectedSha256Index(): Map<string, string> {
    const idx = new Map<string, string>()
    for (const pack of this.catalog.modelPacks) {
      for (const variant of Object.values(pack.variants)) {
        for (const f of variant.files) {
          if (f.sha256) {
            idx.set(makeModelFileKey(f.targetSubdir, f.filename).toLowerCase(), f.sha256.toLowerCase())
          }
        }
      }
    }
    return idx
  }

  private findRegisteredFileForSpec(spec: ModelFileSpec): RegisteredModelFile | undefined {
    const primary = this.config.registeredFiles[makeModelFileKey(spec.targetSubdir, spec.filename)]
    if (primary) return primary
    if (spec.alternateFilenames) {
      for (const alt of spec.alternateFilenames) {
        const hit = this.config.registeredFiles[makeModelFileKey(spec.targetSubdir, alt)]
        if (hit) return hit
      }
    }
    return undefined
  }

  private collectAllRegisteredKeysForPack(pack: ModelPackSpec): string[] {
    const keys = new Set<string>()
    for (const variant of Object.values(pack.variants)) {
      for (const f of variant.files) {
        const primaryKey = makeModelFileKey(f.targetSubdir, f.filename)
        if (this.config.registeredFiles[primaryKey]) keys.add(primaryKey)
        if (f.alternateFilenames) {
          for (const alt of f.alternateFilenames) {
            const altKey = makeModelFileKey(f.targetSubdir, alt)
            if (this.config.registeredFiles[altKey]) keys.add(altKey)
          }
        }
      }
    }
    // 兼顾手工通过 packIds 关联的文件（如社区 LoRA）
    for (const [key, rec] of Object.entries(this.config.registeredFiles)) {
      if (rec.packIds.includes(pack.id)) keys.add(key)
    }
    return Array.from(keys)
  }

  /**
   * 统计「除 excludedPackId 之外，哪些已安装的模型包仍在引用每个 fileKey」。
   * 一个其他模型包被视为“已安装并活跃引用某共享文件”，当且仅当该包存在至少一个非纯共享专属文件已安装，或显式拥有已登记文件。
   */
  private computeActivePackUsageMap(excludedPackId: string): Map<string, string[]> {
    const usage = new Map<string, string[]>()
    const addUsage = (key: string, pid: string): void => {
      if (pid === excludedPackId) return
      const arr = usage.get(key) || []
      if (!arr.includes(pid)) arr.push(pid)
      usage.set(key, arr)
    }

    for (const otherPack of this.catalog.modelPacks) {
      if (otherPack.id === excludedPackId) continue
      const allKeysInOther = this.collectAllRegisteredKeysForPack(otherPack)
      if (allKeysInOther.length === 0) continue

      // 判断 otherPack 是否真的处于安装/部分安装状态（而非仅碰巧共享了某个文件）
      let hasUniqueOrPrimaryInstalled = false
      for (const variant of Object.values(otherPack.variants)) {
        const nonSharedFiles = variant.files.filter((f) => !f.shared && f.required !== false)
        if (nonSharedFiles.length === 0) {
          // 例如 h3_common 全是共享核心组件，只要其文件全部/部分在注册表且明确标了该 packId，则算作在用
          if (allKeysInOther.some((k) => this.config.registeredFiles[k]?.packIds.includes(otherPack.id))) {
            hasUniqueOrPrimaryInstalled = true
          }
        } else if (
          nonSharedFiles.some((f) => {
            const reg = this.findRegisteredFileForSpec(f)
            return Boolean(reg && existsSync(reg.path))
          })
        ) {
          hasUniqueOrPrimaryInstalled = true
        }
      }

      if (hasUniqueOrPrimaryInstalled) {
        for (const key of allKeysInOther) {
          addUsage(key, otherPack.id)
        }
      }
    }

    return usage
  }

  private async fetchGitHubTelaReleases(signal?: AbortSignal): Promise<TelaReleaseEntry[]> {
    const { url, allowLocalhost } = resolveGitHubReleasesApiUrl(this.catalog.githubRepo, this.config.network, this.catalog)
    const resp = await fetchTextWithNetwork(url, this.config.network, {
      allowLocalhost,
      sendHfToken: false,
      headers: { Accept: 'application/vnd.github+json' },
      signal,
      timeoutMs: 15_000
    })
    const payload = JSON.parse(resp.text) as Array<{
      tag_name?: string
      published_at?: string
      html_url?: string
      body?: string
      draft?: boolean
      prerelease?: boolean
      assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>
    }>
    if (!Array.isArray(payload)) return []

    const parsed: TelaReleaseEntry[] = []
    for (const rel of payload) {
      if (!rel || rel.draft || rel.prerelease || !rel.tag_name) continue
      const version = normalizeSemver(rel.tag_name)
      const assetsObj: Partial<Record<'cu128' | 'cu134', TelaReleaseAsset>> = {}
      const relAssets = Array.isArray(rel.assets) ? rel.assets : []
      let checksumsAsset = 'SHA256SUMS.txt'
      let checksumsDirectUrl: string | undefined

      for (const a of relAssets) {
        if (!a?.name) continue
        if (a.name === 'SHA256SUMS.txt') {
          checksumsAsset = a.name
          checksumsDirectUrl = a.browser_download_url
        } else if (/^tela-windows-x86_64-cu128\.zip$/i.test(a.name)) {
          assetsObj.cu128 = {
            ...(assetsObj.cu128 || { cudaVariant: 'cu128', filename: a.name, approxBytes: a.size || 0 }),
            cudaVariant: 'cu128',
            filename: a.name,
            approxBytes: a.size || 0,
            directUrl: a.browser_download_url
          }
        } else if (/^tela-windows-x86_64\.zip$/i.test(a.name) && !assetsObj.cu128) {
          assetsObj.cu128 = {
            cudaVariant: 'cu128',
            filename: a.name,
            approxBytes: a.size || 0,
            directUrl: a.browser_download_url
          }
        } else if (/^tela-windows-x86_64-cu134\.zip$/i.test(a.name)) {
          assetsObj.cu134 = {
            ...(assetsObj.cu134 || { cudaVariant: 'cu134', filename: a.name, approxBytes: a.size || 0 }),
            cudaVariant: 'cu134',
            filename: a.name,
            approxBytes: a.size || 0,
            directUrl: a.browser_download_url
          }
        } else if (/^tela_w4a4-windows-x86_64-cu128\.dll$/i.test(a.name)) {
          assetsObj.cu128 = {
            ...(assetsObj.cu128 || { cudaVariant: 'cu128', filename: 'tela-windows-x86_64-cu128.zip', approxBytes: 0 }),
            w4a4Filename: a.name,
            w4a4ApproxBytes: a.size || 0,
            w4a4DirectUrl: a.browser_download_url
          }
        } else if (/^tela_w4a4-windows-x86_64-cu134\.dll$/i.test(a.name)) {
          assetsObj.cu134 = {
            ...(assetsObj.cu134 || { cudaVariant: 'cu134', filename: 'tela-windows-x86_64-cu134.zip', approxBytes: 0 }),
            w4a4Filename: a.name,
            w4a4ApproxBytes: a.size || 0,
            w4a4DirectUrl: a.browser_download_url
          }
        }
      }

      if (!assetsObj.cu128 && !assetsObj.cu134) continue
      const minSupported = compareSemver(version, this.catalog.minTelaVersion) >= 0
      parsed.push({
        version,
        tag: rel.tag_name,
        publishedAt: rel.published_at || new Date().toISOString(),
        recommended: false,
        minSupported,
        releaseUrl:
          rel.html_url ||
          `${this.catalog.downloadMirrors.github.official.baseUrl}/${this.catalog.githubRepo}/releases/tag/${rel.tag_name}`,
        checksumsAsset,
        ...(checksumsDirectUrl ? { checksumsDirectUrl } : {}),
        releaseNotesZh: rel.body?.trim() || `Tela ${rel.tag_name} 官方发布版本`,
        releaseNotesEn: rel.body?.trim() || `Tela ${rel.tag_name} official release`,
        license: this.catalog.telaLicense,
        assets: assetsObj
      })
    }

    return parsed.sort((a, b) => compareSemver(b.version, a.version))
  }

  private mergeTelaReleases(remote: TelaReleaseEntry[], fallback: TelaReleaseEntry[]): TelaReleaseEntry[] {
    const merged = new Map<string, TelaReleaseEntry>()
    for (const r of fallback) merged.set(normalizeSemver(r.version), r)
    for (const r of remote) merged.set(normalizeSemver(r.version), r)
    const list = Array.from(merged.values()).sort((a, b) => compareSemver(b.version, a.version))
    list.forEach((item, idx) => {
      item.recommended = idx === 0 && item.minSupported
    })
    return list
  }
}

const probedTelaVersionCache = new Map<string, { mtimeMs: number; version: string | null }>()
let probedHostCudaEnvCache: { checked: boolean; env: HostCudaEnvironment } = {
  checked: false,
  env: { driverVersion: '', maxCudaVersion: '', variant: null }
}

/** 从 `nvidia-smi` 输出解析推荐 CUDA 发行变体（支持新驱动 `CUDA UMD Version` 与传统 `CUDA Version` / `Driver Version`） */
export function parseCudaVariantFromNvidiaSmiOutput(smiText: string): 'cu128' | 'cu134' | null {
  const text = smiText || ''
  if (!text.trim()) return null
  const cudaMatch = /CUDA(?:\s+UMD)?\s+Version:\s*(\d+(?:\.\d+)?)/i.exec(text)
  if (cudaMatch) {
    const cudaVer = Number.parseFloat(cudaMatch[1])
    if (Number.isFinite(cudaVer)) {
      return cudaVer >= 13.0 ? 'cu134' : 'cu128'
    }
  }
  const driverMatch = /(?:Driver|KMD)\s+Version:\s*(\d+(?:\.\d+)?)/i.exec(text) || /^\s*(\d{3}(?:\.\d+)?)\s*$/m.exec(text)
  if (driverMatch) {
    const major = Number.parseFloat(driverMatch[1])
    if (Number.isFinite(major)) {
      if (major >= 580) return 'cu134'
      if (major >= 570) return 'cu128'
    }
  }
  return null
}

/** 从 `nvidia-smi` 输出同时提取驱动版本号与最高 CUDA 支持版本 */
export function parseCudaEnvFromNvidiaSmiOutput(smiText: string): HostCudaEnvironment {
  const text = smiText || ''
  if (!text.trim()) return { driverVersion: '', maxCudaVersion: '', variant: null }
  const cudaMatch = /CUDA(?:\s+UMD)?\s+Version:\s*(\d+(?:\.\d+)?)/i.exec(text)
  const driverMatch =
    /(?:Driver|KMD)\s+Version:\s*(\d{3}(?:\.\d+)?)/i.exec(text) ||
    /NVIDIA-SMI\s+(\d{3}(?:\.\d+)?)/i.exec(text) ||
    /^\s*(\d{3}(?:\.\d+)?)\s*$/m.exec(text)
  return {
    driverVersion: driverMatch ? driverMatch[1] : '',
    maxCudaVersion: cudaMatch ? cudaMatch[1] : '',
    variant: parseCudaVariantFromNvidiaSmiOutput(text)
  }
}

/** 探测宿主机 `nvidia-smi` 驱动与 CUDA 环境（模块级缓存，失败静默返回空字段） */
function defaultProbeHostCudaEnv(): HostCudaEnvironment {
  if (probedHostCudaEnvCache.checked) return { ...probedHostCudaEnvCache.env }
  let env: HostCudaEnvironment = { driverVersion: '', maxCudaVersion: '', variant: null }
  try {
    const out = execFileSync('nvidia-smi', [], {
      encoding: 'utf-8',
      timeout: 2500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    env = parseCudaEnvFromNvidiaSmiOutput(out)
  } catch {
    env = { driverVersion: '', maxCudaVersion: '', variant: null }
  }
  probedHostCudaEnvCache = { checked: true, env }
  return { ...env }
}

/** 默认通过 `tela --version` 探测版本号（按 `(exePath, mtimeMs)` 缓存，避免主线程重复同步 spawn） */
function defaultProbeTelaVersion(exePath: string): string | null {
  try {
    const normPath = process.platform === 'win32' ? resolve(exePath).toLowerCase() : resolve(exePath)
    const mtimeMs = statSync(exePath).mtimeMs
    const cached = probedTelaVersionCache.get(normPath)
    if (cached && cached.mtimeMs === mtimeMs) {
      return cached.version
    }
    const out = execFileSync(exePath, ['--version'], {
      encoding: 'utf-8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const m = /v?(\d+\.\d+\.\d+)/.exec(out || '')
    const version = m ? m[1] : null
    probedTelaVersionCache.set(normPath, { mtimeMs, version })
    return version
  } catch {
    return null
  }
}

/** 从路径段（如 `.../v0.5.23/bin/tela.exe`）提取版本号 */
function extractVersionFromPath(filePath: string): string | null {
  const m = /[\\/]v?(\d+\.\d+\.\d+)(?:[\\/]|$)/i.exec(filePath)
  return m ? m[1] : null
}

/** 根据文件相对路径推断所属标准 Tela 模型子目录（兼容 ComfyUI 嵌套子目录） */
function inferSubdirFromPath(
  rootDir: string,
  fullPath: string,
  validSubdirs: TelaModelSubdir[]
): TelaModelSubdir | null {
  const rel = relative(rootDir, fullPath)
  const parts = rel.split(/[\\/]/).map((s) => s.toLowerCase())
  for (const part of parts) {
    if ((validSubdirs as string[]).includes(part)) {
      return part as TelaModelSubdir
    }
  }
  return null
}
