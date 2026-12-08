import { app, shell } from 'electron'
import { createHash } from 'crypto'
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'path'
import { getNativeAddon } from './nativeBridge'

export type ModelKind = 'whisper' | 'face_onnx' | 'vision_onnx' | 'aesthetic_onnx' | 'vad_onnx'
export type ModelMirrorMode = 'official' | 'hf-mirror'

export interface ModelCatalogSpec {
  id: string
  kind: ModelKind
  name: string
  filename: string
  approxBytes: number
  recommended?: boolean
  repo: string
  repoFile: string
  expectedSha256?: string
  descriptionZh: string
  descriptionEn: string
}

export interface InstalledModelRecord {
  id: string
  kind: ModelKind
  filename: string
  path: string
  bytes: number
  sha256: string
  installedAt: string
}

export interface ModelRegistryFile {
  version: number
  mirror?: ModelMirrorMode
  active: Partial<Record<ModelKind, string>>
  installed: Record<string, InstalledModelRecord>
}

export interface ModelDownloadProgress {
  id: string
  state: 'downloading' | 'verifying' | 'done' | 'cancelled' | 'error'
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  progress: number
  error?: string
}

export interface ModelListItem extends ModelCatalogSpec {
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
  onnxRuntime: OnnxRuntimeStatus
  totalBytes: number
  active: Partial<Record<ModelKind, string>>
  items: ModelListItem[]
}

export const BUILTIN_MODEL_CATALOG: ReadonlyArray<ModelCatalogSpec> = [
  {
    id: 'whisper-tiny',
    kind: 'whisper',
    name: 'Whisper Tiny (GGML)',
    filename: 'ggml-tiny.bin',
    approxBytes: 77_700_000,
    repo: 'ggerganov/whisper.cpp',
    repoFile: 'resolve/main/ggml-tiny.bin',
    descriptionZh: '极速轻量级多语种语音转写，适合低内存预览与快速粗剪',
    descriptionEn: 'Ultra-fast lightweight multilingual ASR for rapid rough cuts'
  },
  {
    id: 'whisper-base',
    kind: 'whisper',
    name: 'Whisper Base (GGML)',
    filename: 'ggml-base.bin',
    approxBytes: 147_950_000,
    recommended: true,
    repo: 'ggerganov/whisper.cpp',
    repoFile: 'resolve/main/ggml-base.bin',
    descriptionZh: '速度与精度均衡的默认离线转写模型，适合日常字幕与口播防腰斩',
    descriptionEn: 'Balanced speed and accuracy for daily subtitles and speech-safe cuts'
  },
  {
    id: 'whisper-small',
    kind: 'whisper',
    name: 'Whisper Small (GGML)',
    filename: 'ggml-small.bin',
    approxBytes: 487_600_000,
    repo: 'ggerganov/whisper.cpp',
    repoFile: 'resolve/main/ggml-small.bin',
    descriptionZh: '高精度中英双语字幕识别，专有名词与嘈杂环境表现更佳',
    descriptionEn: 'Higher accuracy bilingual ASR for noisy audio and proper nouns'
  },
  {
    id: 'whisper-large-v3-turbo-q5',
    kind: 'whisper',
    name: 'Whisper Large-v3-Turbo Q5 (GGML)',
    filename: 'ggml-large-v3-turbo-q5_0.bin',
    approxBytes: 574_000_000,
    repo: 'ggerganov/whisper.cpp',
    repoFile: 'resolve/main/ggml-large-v3-turbo-q5_0.bin',
    descriptionZh: '旗舰级 Q5 量化转写模型，兼顾极高准确率与高速本地推理',
    descriptionEn: 'Flagship Q5 quantized model combining studio accuracy with fast local inference'
  },
  {
    id: 'onnx-yunet-face',
    kind: 'face_onnx',
    name: 'YuNet Face Detector (ONNX)',
    filename: 'face_detection_yunet_2023mar.onnx',
    approxBytes: 233_000,
    recommended: true,
    repo: 'opencv/face_detection_yunet',
    repoFile: 'resolve/main/face_detection_yunet_2023mar.onnx',
    descriptionZh: '超轻量人脸检测与关键点定位，驱动人像筛选、自动构图与竖屏跟焦',
    descriptionEn: 'Ultra-light ONNX face detection for portrait filtering and smart reframing'
  },
  {
    id: 'onnx-clip-vit-b32-visual',
    kind: 'vision_onnx',
    name: 'CLIP ViT-B/32 Visual INT8 (ONNX)',
    filename: 'clip-vit-b32-visual-int8.onnx',
    approxBytes: 91_800_000,
    recommended: true,
    repo: 'Qdrant/clip-ViT-B-32-vision',
    repoFile: 'resolve/main/model.onnx',
    descriptionZh: '本地语义视觉编码器，增强镜头场景标签、自然语言搜片与智能粗剪',
    descriptionEn: 'Local visual semantic encoder for scene tagging and natural-language search'
  },
  {
    id: 'onnx-aesthetic-v2',
    kind: 'aesthetic_onnx',
    name: 'Aesthetic Scorer v2 MLP (ONNX)',
    filename: 'aesthetic_scorer_mlp.onnx',
    approxBytes: 2_097_152,
    repo: 'shunk031/aesthetics-predictor-v2-sac-logos-ava1-l14-linearMSE',
    repoFile: 'resolve/main/model.onnx',
    descriptionZh: '画面构图与美学评分模型，用于优选最佳高光镜头与智能重排',
    descriptionEn: 'Visual composition and aesthetic scorer for selecting hero shots'
  },
  {
    id: 'silero-vad',
    kind: 'vad_onnx',
    name: 'Silero VAD v5 (ONNX)',
    filename: 'silero_vad.onnx',
    approxBytes: 2_300_000,
    recommended: true,
    repo: 'onnx-community/silero-vad',
    repoFile: 'resolve/main/onnx/model.onnx',
    descriptionZh: '轻量级神经网络人声端点检测（MIT，~2.2 MB），显著提升去静音与转写分段精度',
    descriptionEn: 'Lightweight neural voice activity detector (MIT, ~2.2 MB) for cleaner silence cuts & ASR gating'
  }
]

import { BRAND_NAME, getBrandEnv } from '../shared/brand'

export function resolveSharedAiCacheRoot(): string {
  const envDir = getBrandEnv('CACHE_DIR')
  if (envDir) return envDir
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    return join(process.env.LOCALAPPDATA, BRAND_NAME)
  }
  if (process.platform !== 'win32' && process.env.HOME) {
    return join(process.env.HOME, '.cache', BRAND_NAME)
  }
  return join(tmpdir(), `${BRAND_NAME}Cache`)
}

export function resolveModelsDir(): string {
  return join(resolveSharedAiCacheRoot(), 'Models')
}

export function resolveRegistryPath(): string {
  return join(resolveModelsDir(), 'registry.json')
}

function modelPrefsPath(): string {
  return join(app.getPath('userData'), 'model-prefs.json')
}

interface ModelPrefsFile {
  mirror: ModelMirrorMode
  onnxRuntimePath?: string
}

function loadModelPrefs(): ModelPrefsFile {
  try {
    const p = modelPrefsPath()
    if (!existsSync(p)) return { mirror: 'official' }
    const raw = JSON.parse(readFileSync(p, 'utf-8')) as { mirror?: string; onnxRuntimePath?: string }
    const onnxRuntimePath =
      typeof raw.onnxRuntimePath === 'string' && raw.onnxRuntimePath.trim()
        ? raw.onnxRuntimePath.trim()
        : undefined
    return {
      mirror: raw.mirror === 'hf-mirror' ? 'hf-mirror' : 'official',
      ...(onnxRuntimePath ? { onnxRuntimePath } : {})
    }
  } catch {
    return { mirror: 'official' }
  }
}

function saveModelPrefs(prefs: ModelPrefsFile): void {
  try {
    const p = modelPrefsPath()
    mkdirSync(dirname(p), { recursive: true })
    writeFileSync(p, JSON.stringify(prefs, null, 2), 'utf-8')
  } catch {
    // ignore preference write failure
  }
}

function isValidOnnxLibFile(filePath: string): boolean {
  if (!filePath || !existsSync(filePath)) return false
  try {
    if (!statSync(filePath).isFile()) return false
  } catch {
    return false
  }
  const low = filePath.toLowerCase()
  const ext = extname(low)
  if (process.platform === 'win32') return ext === '.dll'
  if (process.platform === 'darwin') return ext === '.dylib'
  return ext === '.so' || low.includes('.so.')
}

export function detectOnnxRuntimeStatus(customPath?: string): OnnxRuntimeStatus {
  // 1. Prefer live C++ OrtGetApiBase probe when native addon exposes it
  try {
    const addon = getNativeAddon()
    const nativeOrt = addon?.getOnnxRuntimeStatus?.()
    if (nativeOrt && typeof nativeOrt.available === 'boolean') {
      return {
        available: nativeOrt.available,
        path: typeof nativeOrt.path === 'string' ? nativeOrt.path.replace(/\\/g, '/') : '',
        apiVersion: typeof nativeOrt.apiVersion === 'number' && Number.isFinite(nativeOrt.apiVersion) ? nativeOrt.apiVersion : 0
      }
    }
  } catch {
    // fallback to filesystem probe
  }

  const libName =
    process.platform === 'win32'
      ? 'onnxruntime.dll'
      : process.platform === 'darwin'
        ? 'libonnxruntime.dylib'
        : 'libonnxruntime.so'

  const candidates: string[] = []
  const envDll = getBrandEnv('ONNXRUNTIME_DLL')
  if (envDll) candidates.push(envDll)
  if (customPath && customPath.trim()) candidates.push(customPath.trim())
  candidates.push(join(resolveModelsDir(), 'runtime', libName))

  const pathDirs = (process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':')
  for (const dir of pathDirs) {
    if (dir && dir.trim()) candidates.push(join(dir.trim(), libName))
  }
  if (process.platform === 'win32') {
    candidates.push(
      'E:/ai/Speech-Studio-0.3.5-portable-windows-x64/models/runtime/onnxruntime-win-x64-1.28.2/lib/onnxruntime.dll'
    )
  }

  for (const cand of candidates) {
    if (isValidOnnxLibFile(cand)) {
      return {
        available: true,
        path: resolve(cand).replace(/\\/g, '/'),
        apiVersion: 17
      }
    }
  }
  return { available: false, path: '', apiVersion: 0 }
}

function emptyRegistry(): ModelRegistryFile {
  return {
    version: 1,
    active: {},
    installed: {}
  }
}

export function readModelRegistry(): ModelRegistryFile {
  const regPath = resolveRegistryPath()
  if (!existsSync(regPath)) return emptyRegistry()
  try {
    const parsed = JSON.parse(readFileSync(regPath, 'utf-8')) as Partial<ModelRegistryFile>
    const reg: ModelRegistryFile = {
      version: 1,
      ...(parsed.mirror === 'hf-mirror' || parsed.mirror === 'official' ? { mirror: parsed.mirror } : {}),
      active: {},
      installed: {}
    }
    if (parsed.installed && typeof parsed.installed === 'object') {
      for (const [id, rec] of Object.entries(parsed.installed)) {
        if (!rec || typeof rec !== 'object' || typeof rec.path !== 'string') continue
        // Only expose records whose disk artifact still exists
        if (!existsSync(rec.path)) continue
        let bytes = typeof rec.bytes === 'number' && Number.isFinite(rec.bytes) ? rec.bytes : 0
        try {
          bytes = statSync(rec.path).size
        } catch {
          // keep recorded size
        }
        const rawInstalledAt = (rec as { installedAt?: unknown; installed_at?: unknown }).installedAt ??
          (rec as { installed_at?: unknown }).installed_at
        const installedAtIso =
          typeof rawInstalledAt === 'string' && rawInstalledAt.trim()
            ? rawInstalledAt.trim()
            : typeof rawInstalledAt === 'number' && Number.isFinite(rawInstalledAt)
              ? new Date(rawInstalledAt).toISOString()
              : new Date().toISOString()
        reg.installed[id] = {
          id: typeof rec.id === 'string' && rec.id ? rec.id : id,
          kind: (rec.kind as ModelKind) || 'whisper',
          filename: typeof rec.filename === 'string' ? rec.filename : '',
          path: rec.path.replace(/\\/g, '/'),
          bytes,
          sha256: typeof rec.sha256 === 'string' ? rec.sha256 : '',
          installedAt: installedAtIso
        }
      }
    }
    if (parsed.active && typeof parsed.active === 'object') {
      const kinds: ModelKind[] = ['whisper', 'face_onnx', 'vision_onnx', 'aesthetic_onnx', 'vad_onnx']
      for (const k of kinds) {
        const aid = parsed.active[k]
        if (typeof aid === 'string' && aid && reg.installed[aid]) {
          reg.active[k] = aid
        }
      }
    }
    return reg
  } catch {
    return emptyRegistry()
  }
}

export function writeModelRegistry(reg: ModelRegistryFile): void {
  const dir = resolveModelsDir()
  mkdirSync(dir, { recursive: true })
  const regPath = resolveRegistryPath()
  const tmpPath = `${regPath}.${process.pid}.${Date.now()}.tmp`
  const activePayload: Record<ModelKind, string> = {
    whisper: reg.active.whisper || '',
    face_onnx: reg.active.face_onnx || '',
    vision_onnx: reg.active.vision_onnx || '',
    aesthetic_onnx: reg.active.aesthetic_onnx || '',
    vad_onnx: reg.active.vad_onnx || ''
  }
  const payload: Record<string, unknown> = {
    version: 1,
    mirror: reg.mirror === 'hf-mirror' ? 'hf-mirror' : 'official',
    active: activePayload,
    installed: reg.installed
  }
  writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8')
  renameSync(tmpPath, regPath)
}

async function computeFileSha256(filePath: string): Promise<string> {
  return await new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256')
    const rs = createReadStream(filePath)
    rs.on('data', (chunk) => hash.update(chunk))
    rs.on('error', reject)
    rs.on('end', () => resolvePromise(hash.digest('hex')))
  })
}

function isAllowedModelUrl(urlStr: string, hasCustomBase: boolean): boolean {
  try {
    const u = new URL(urlStr)
    if (hasCustomBase) {
      if (u.protocol === 'https:') return true
      if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true
      return false
    }
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    return (
      host === 'huggingface.co' ||
      host.endsWith('.huggingface.co') ||
      host === 'hf.co' ||
      host.endsWith('.hf.co') ||
      host === 'hf-mirror.com' ||
      host.endsWith('.hf-mirror.com')
    )
  } catch {
    return false
  }
}

function isSafeRedirectedModelUrl(urlStr: string, hasCustomBase: boolean): boolean {
  try {
    const u = new URL(urlStr)
    if (u.protocol === 'https:') return true
    if (
      hasCustomBase &&
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]')
    ) {
      return true
    }
    return false
  } catch {
    return false
  }
}

function normalizePathForCompare(p: string): string {
  let resolved = resolve(p)
  try {
    resolved = realpathSync(resolved)
  } catch {
    // keep lexical resolved path when target does not exist yet
  }
  return process.platform === 'win32' ? resolved.replace(/^[a-z]:/, (m) => m.toUpperCase()) : resolved
}

function isPathStrictlyInsideDir(rootDir: string, targetPath: string): boolean {
  const rootNorm = normalizePathForCompare(rootDir)
  const targetNorm = normalizePathForCompare(targetPath)
  const rel = relative(rootNorm, targetNorm)
  if (!rel || rel === '.' || isAbsolute(rel)) return false
  const parts = rel.split(/[\\/]/)
  return !parts.includes('..')
}

export class DesktopModelManager {
  private mirror: ModelMirrorMode
  private customOnnxRuntimePath?: string
  private activeDownloads = new Map<string, { ac: AbortController; progress: ModelDownloadProgress }>()
  private onProgress: (ev: ModelDownloadProgress) => void

  constructor(onProgress: (ev: ModelDownloadProgress) => void) {
    this.onProgress = onProgress
    const prefs = loadModelPrefs()
    this.mirror = prefs.mirror
    this.customOnnxRuntimePath = prefs.onnxRuntimePath
    if (this.customOnnxRuntimePath && !getBrandEnv('ONNXRUNTIME_DLL') && isValidOnnxLibFile(this.customOnnxRuntimePath)) {
      process.env.DIRECTCUT_ONNXRUNTIME_DLL = this.customOnnxRuntimePath
      try {
        const addon = getNativeAddon()
        if (addon?.setOnnxRuntimeDll) addon.setOnnxRuntimeDll(this.customOnnxRuntimePath)
        else addon?.setOnnxRuntimePath?.(this.customOnnxRuntimePath)
      } catch {
        // ignore optional native override error
      }
    }
  }

  getSnapshot(): ModelManagerSnapshot {
    const modelsDir = resolveModelsDir()
    const registryPath = resolveRegistryPath()
    const reg = readModelRegistry()
    if (reg.mirror === 'hf-mirror' || reg.mirror === 'official') {
      this.mirror = reg.mirror
    }
    const customBase = getBrandEnv('MODEL_BASE_URL') || undefined
    const onnxRuntime = detectOnnxRuntimeStatus(this.customOnnxRuntimePath)

    let totalBytes = 0
    const items: ModelListItem[] = BUILTIN_MODEL_CATALOG.map((spec) => {
      const rec = reg.installed[spec.id]
      const installed = Boolean(rec && existsSync(rec.path))
      if (installed && rec) totalBytes += rec.bytes
      const dl = this.activeDownloads.get(spec.id)?.progress
      return {
        ...spec,
        installed,
        active: installed && reg.active[spec.kind] === spec.id,
        localPath: rec?.path,
        bytesOnDisk: rec?.bytes,
        sha256: rec?.sha256,
        installedAt: rec?.installedAt,
        downloading: dl
      }
    })

    return {
      modelsDir,
      registryPath,
      mirror: this.mirror,
      customBaseUrl: customBase,
      customOnnxRuntimePath: this.customOnnxRuntimePath,
      onnxRuntime,
      totalBytes,
      active: reg.active,
      items
    }
  }

  setMirror(mirror: ModelMirrorMode): ModelManagerSnapshot {
    this.mirror = mirror === 'hf-mirror' ? 'hf-mirror' : 'official'
    saveModelPrefs({
      mirror: this.mirror,
      ...(this.customOnnxRuntimePath ? { onnxRuntimePath: this.customOnnxRuntimePath } : {})
    })
    try {
      const reg = readModelRegistry()
      reg.mirror = this.mirror
      writeModelRegistry(reg)
    } catch {
      // ignore registry write error when cache dir is unavailable
    }
    return this.getSnapshot()
  }

  setOnnxRuntimePath(rawPath: string): { ok: boolean; error?: string; snapshot: ModelManagerSnapshot } {
    const cleaned = (rawPath || '').trim()
    if (!cleaned) {
      this.customOnnxRuntimePath = undefined
      delete process.env.DIRECTCUT_ONNXRUNTIME_DLL
      delete process.env.OPENEDITROOM_ONNXRUNTIME_DLL
      try {
        const addon = getNativeAddon()
        if (addon?.setOnnxRuntimeDll) addon.setOnnxRuntimeDll('')
        else addon?.setOnnxRuntimePath?.('')
      } catch {
        // ignore
      }
      saveModelPrefs({ mirror: this.mirror })
      return { ok: true, snapshot: this.getSnapshot() }
    }
    if (!isValidOnnxLibFile(cleaned)) {
      return {
        ok: false,
        error: 'Selected file is not a valid ONNX Runtime library (.dll / .dylib / .so)',
        snapshot: this.getSnapshot()
      }
    }
    const normalized = resolve(cleaned).replace(/\\/g, '/')
    this.customOnnxRuntimePath = normalized
    process.env.DIRECTCUT_ONNXRUNTIME_DLL = normalized
    try {
      const addon = getNativeAddon()
      if (addon?.setOnnxRuntimeDll) addon.setOnnxRuntimeDll(normalized)
      else addon?.setOnnxRuntimePath?.(normalized)
    } catch {
      // ignore
    }
    saveModelPrefs({ mirror: this.mirror, onnxRuntimePath: normalized })
    return { ok: true, snapshot: this.getSnapshot() }
  }

  private resolveDownloadUrl(spec: ModelCatalogSpec): { url: string; hasCustomBase: boolean } {
    const customBase = getBrandEnv('MODEL_BASE_URL')
    if (customBase) {
      const cleanBase = customBase.replace(/\/+$/, '')
      const lowBase = cleanBase.toLowerCase()
      const isHfHost = lowBase.includes('huggingface.co') || lowBase.includes('hf-mirror.com')
      return {
        url: isHfHost ? `${cleanBase}/${spec.repo}/${spec.repoFile}` : `${cleanBase}/${spec.filename}`,
        hasCustomBase: true
      }
    }
    const host = this.mirror === 'hf-mirror' ? 'https://hf-mirror.com' : 'https://huggingface.co'
    return {
      url: `${host}/${spec.repo}/${spec.repoFile}`,
      hasCustomBase: false
    }
  }

  private emitProgress(ev: ModelDownloadProgress): void {
    const slot = this.activeDownloads.get(ev.id)
    if (slot) slot.progress = ev
    this.onProgress(ev)
  }

  async downloadModel(id: string): Promise<{ ok: boolean; error?: string; snapshot: ModelManagerSnapshot }> {
    const spec = BUILTIN_MODEL_CATALOG.find((m) => m.id === id)
    if (!spec) {
      return { ok: false, error: `Unknown model id: ${id}`, snapshot: this.getSnapshot() }
    }
    if (this.activeDownloads.has(id)) {
      return { ok: false, error: 'Model is already downloading', snapshot: this.getSnapshot() }
    }

    const { url, hasCustomBase } = this.resolveDownloadUrl(spec)
    if (!isAllowedModelUrl(url, hasCustomBase)) {
      return { ok: false, error: `Blocked untrusted model URL: ${url}`, snapshot: this.getSnapshot() }
    }

    const dir = resolveModelsDir()
    mkdirSync(dir, { recursive: true })
    const targetPath = join(dir, spec.filename)
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.part`

    const ac = new AbortController()
    const initProg: ModelDownloadProgress = {
      id,
      state: 'downloading',
      downloadedBytes: 0,
      totalBytes: spec.approxBytes,
      speedBps: 0,
      progress: 0
    }
    this.activeDownloads.set(id, { ac, progress: initProg })
    this.emitProgress(initProg)

    try {
      const resp = await fetch(url, {
        signal: ac.signal,
        redirect: 'follow',
        headers: { 'User-Agent': `${BRAND_NAME}/2.0.0` }
      })
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`)
      }
      if (resp.url && !isSafeRedirectedModelUrl(resp.url, hasCustomBase)) {
        try {
          await resp.body.cancel()
        } catch {
          // ignore body cancel error
        }
        throw new Error(`Blocked insecure redirect URL: ${resp.url}`)
      }
      const contentType = (resp.headers.get('content-type') || '').toLowerCase()
      if (contentType.includes('text/html')) {
        try {
          await resp.body.cancel()
        } catch {
          // ignore body cancel error
        }
        throw new Error('Unexpected HTML error page received instead of model binary')
      }
      const headerLen = Number(resp.headers.get('content-length') || 0)
      const totalBytes = headerLen > 0 ? headerLen : spec.approxBytes
      const hash = createHash('sha256')
      const out = createWriteStream(tmpPath)
      let writeErr: Error | null = null
      out.on('error', (e) => {
        if (!writeErr) writeErr = e instanceof Error ? e : new Error(String(e))
      })
      const reader = resp.body.getReader()

      let downloadedBytes = 0
      const startedAt = Date.now()
      let lastEmit = 0

      try {
        while (true) {
          if (writeErr) throw writeErr
          const { done, value } = await reader.read()
          if (done) break
          if (!value) continue
          if (writeErr) throw writeErr
          const buf = Buffer.from(value)
          hash.update(buf)
          if (!out.write(buf)) {
            await new Promise<void>((res, rej) => {
              if (writeErr) {
                rej(writeErr)
                return
              }
              const onDrain = (): void => {
                out.off('error', onErr)
                out.off('close', onClose)
                res()
              }
              const onErr = (err: Error): void => {
                out.off('drain', onDrain)
                out.off('close', onClose)
                rej(err)
              }
              const onClose = (): void => {
                out.off('drain', onDrain)
                out.off('error', onErr)
                rej(writeErr || new Error('Output stream closed unexpectedly'))
              }
              out.once('drain', onDrain)
              out.once('error', onErr)
              out.once('close', onClose)
            })
          }
          downloadedBytes += buf.byteLength
          const now = Date.now()
          if (now - lastEmit >= 120) {
            lastEmit = now
            const elapsedSec = Math.max(0.05, (now - startedAt) / 1000)
            this.emitProgress({
              id,
              state: 'downloading',
              downloadedBytes,
              totalBytes,
              speedBps: Math.round(downloadedBytes / elapsedSec),
              progress: totalBytes > 0 ? Math.min(0.99, downloadedBytes / totalBytes) : 0.5
            })
          }
        }
      } finally {
        if (writeErr || out.destroyed) {
          out.destroy()
        } else {
          await new Promise<void>((res) => {
            const doneClose = (): void => {
              out.off('finish', doneClose)
              out.off('error', doneClose)
              out.off('close', doneClose)
              res()
            }
            out.once('finish', doneClose)
            out.once('error', doneClose)
            out.once('close', doneClose)
            out.end()
          })
        }
      }

      if (writeErr) {
        throw writeErr
      }
      if (ac.signal.aborted) {
        throw new Error('CANCELLED')
      }
      if (downloadedBytes <= 0) {
        throw new Error('Downloaded model file is empty')
      }

      this.emitProgress({
        id,
        state: 'verifying',
        downloadedBytes,
        totalBytes: downloadedBytes || totalBytes,
        speedBps: 0,
        progress: 0.99
      })

      const sha256 = hash.digest('hex')
      if (spec.expectedSha256 && sha256.toLowerCase() !== spec.expectedSha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch (got ${sha256.slice(0, 12)}…)`)
      }

      renameSync(tmpPath, targetPath)
      const finalBytes = statSync(targetPath).size

      const reg = readModelRegistry()
      reg.mirror = this.mirror
      reg.installed[spec.id] = {
        id: spec.id,
        kind: spec.kind,
        filename: spec.filename,
        path: targetPath.replace(/\\/g, '/'),
        bytes: finalBytes,
        sha256,
        installedAt: new Date().toISOString()
      }
      if (!reg.active[spec.kind]) {
        reg.active[spec.kind] = spec.id
      }
      writeModelRegistry(reg)

      this.activeDownloads.delete(id)
      this.onProgress({
        id,
        state: 'done',
        downloadedBytes: finalBytes,
        totalBytes: finalBytes,
        speedBps: 0,
        progress: 1
      })
      return { ok: true, snapshot: this.getSnapshot() }
    } catch (err) {
      try {
        if (existsSync(tmpPath)) unlinkSync(tmpPath)
      } catch {
        // ignore cleanup failure
      }
      const isCancelled = ac.signal.aborted || (err instanceof Error && (err.name === 'AbortError' || err.message === 'CANCELLED'))
      const errMsg = isCancelled ? 'Download cancelled' : err instanceof Error ? err.message : String(err)
      this.activeDownloads.delete(id)
      this.onProgress({
        id,
        state: isCancelled ? 'cancelled' : 'error',
        downloadedBytes: 0,
        totalBytes: spec.approxBytes,
        speedBps: 0,
        progress: 0,
        error: isCancelled ? undefined : errMsg
      })
      return { ok: false, error: errMsg, snapshot: this.getSnapshot() }
    }
  }

  cancelDownload(id: string): boolean {
    const slot = this.activeDownloads.get(id)
    if (!slot) return false
    slot.ac.abort()
    return true
  }

  async importLocalModel(id: string, sourceFilePath: string): Promise<{ ok: boolean; error?: string; snapshot: ModelManagerSnapshot }> {
    const spec = BUILTIN_MODEL_CATALOG.find((m) => m.id === id)
    if (!spec) {
      return { ok: false, error: `Unknown model id: ${id}`, snapshot: this.getSnapshot() }
    }
    if (!sourceFilePath || !existsSync(sourceFilePath)) {
      return { ok: false, error: 'Selected file does not exist', snapshot: this.getSnapshot() }
    }
    let tmpPartPath = ''
    try {
      const srcStat = statSync(sourceFilePath)
      if (!srcStat.isFile()) {
        return { ok: false, error: 'Selected path is not a regular file', snapshot: this.getSnapshot() }
      }
      if (srcStat.size <= 0) {
        return { ok: false, error: 'Selected model file is empty', snapshot: this.getSnapshot() }
      }
      const dir = resolveModelsDir()
      mkdirSync(dir, { recursive: true })
      const targetPath = join(dir, spec.filename)
      const samePath =
        normalizePathForCompare(sourceFilePath).toLowerCase() === normalizePathForCompare(targetPath).toLowerCase()
      let sha256 = ''
      let bytes = srcStat.size
      if (!samePath) {
        tmpPartPath = `${targetPath}.${process.pid}.${Date.now()}.part`
        copyFileSync(sourceFilePath, tmpPartPath)
        sha256 = await computeFileSha256(tmpPartPath)
        bytes = statSync(tmpPartPath).size
        renameSync(tmpPartPath, targetPath)
        tmpPartPath = ''
      } else {
        sha256 = await computeFileSha256(targetPath)
        bytes = statSync(targetPath).size
      }
      const reg = readModelRegistry()
      reg.mirror = this.mirror
      reg.installed[spec.id] = {
        id: spec.id,
        kind: spec.kind,
        filename: spec.filename,
        path: targetPath.replace(/\\/g, '/'),
        bytes,
        sha256,
        installedAt: new Date().toISOString()
      }
      if (!reg.active[spec.kind]) {
        reg.active[spec.kind] = spec.id
      }
      writeModelRegistry(reg)
      return { ok: true, snapshot: this.getSnapshot() }
    } catch (err) {
      if (tmpPartPath) {
        try {
          if (existsSync(tmpPartPath)) unlinkSync(tmpPartPath)
        } catch {
          // ignore temp cleanup error
        }
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err), snapshot: this.getSnapshot() }
    }
  }

  activateModel(id: string): { ok: boolean; error?: string; snapshot: ModelManagerSnapshot } {
    const spec = BUILTIN_MODEL_CATALOG.find((m) => m.id === id)
    if (!spec) return { ok: false, error: `Unknown model id: ${id}`, snapshot: this.getSnapshot() }
    const reg = readModelRegistry()
    const rec = reg.installed[id]
    if (!rec || !existsSync(rec.path)) {
      return { ok: false, error: 'Model is not installed', snapshot: this.getSnapshot() }
    }
    reg.active[spec.kind] = id
    writeModelRegistry(reg)
    return { ok: true, snapshot: this.getSnapshot() }
  }

  deleteModel(id: string): { ok: boolean; error?: string; snapshot: ModelManagerSnapshot } {
    this.cancelDownload(id)
    const reg = readModelRegistry()
    const rec = reg.installed[id]
    if (rec && existsSync(rec.path)) {
      const resolvedRoot = resolve(resolveModelsDir())
      const resolvedTarget = resolve(rec.path)
      if (isPathStrictlyInsideDir(resolvedRoot, resolvedTarget)) {
        try {
          unlinkSync(resolvedTarget)
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err), snapshot: this.getSnapshot() }
        }
      }
    }
    delete reg.installed[id]
    const kinds: ModelKind[] = ['whisper', 'face_onnx', 'vision_onnx', 'aesthetic_onnx']
    for (const k of kinds) {
      if (reg.active[k] === id) {
        const fallback = Object.values(reg.installed).find((r) => r.kind === k)
        if (fallback) reg.active[k] = fallback.id
        else delete reg.active[k]
      }
    }
    writeModelRegistry(reg)
    return { ok: true, snapshot: this.getSnapshot() }
  }

  openModelsFolder(): boolean {
    const dir = resolveModelsDir()
    mkdirSync(dir, { recursive: true })
    void shell.openPath(dir)
    return true
  }

  cancelAll(): void {
    for (const slot of this.activeDownloads.values()) {
      slot.ac.abort()
    }
    this.activeDownloads.clear()
  }
}
