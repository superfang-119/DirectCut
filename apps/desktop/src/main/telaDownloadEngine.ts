// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (Fang Zhiwei) (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut v2.3.0 Tela 高可靠下载引擎。
 *
 * 核心能力：
 * 1. HTTP Range 探测 + 可配置分块并发 + `.part` 随机写断点续传（不支持 Range 自动降级单流）；
 * 2. 队列状态原子持久化到 `download-queue.json`，程序重启自动恢复未完成队列；
 * 3. 下载前目标盘剩余空间预检（含解压/临时缓冲余量，不足时拒绝并返回 `INSUFFICIENT_DISK_SPACE`）；
 * 4. 流式 SHA-256 校验与 `SHA256SUMS.txt` 解析（校验失败自动删除损坏 `.part` 文件并报错/重下）；
 * 5. 暂停 / 继续 / 取消 / 全局令牌桶限速（`maxBytesPerSec`）+ 实时进度回调（速度、ETA，对接任务中心）；
 * 6. 官方 / 预设镜像 / 自定义模板 URL 切换、系统/手动 HTTP(S) 代理、HF Token 注入（跨域重定向自动剥离）。
 *
 * 设计约束：零 Electron 运行时硬依赖，纯 Node.js 内置模块实现。
 */

import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  statfsSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { open as openFileHandle, type FileHandle } from 'node:fs/promises'
import * as http from 'node:http'
import * as https from 'node:https'
import * as net from 'node:net'
import { dirname, parse as parsePath, resolve } from 'node:path'
import * as tls from 'node:tls'
import {
  createDefaultNetworkSettings,
  type DiskSpaceInfo,
  type DownloadChunkRange,
  type DownloadErrorCode,
  type DownloadProgressEvent,
  type DownloadQueueState,
  type DownloadTask,
  type ModelCatalog,
  type NetworkSettings,
  type TelaModelSubdir
} from '../shared/telaEngineTypes'

const DEFAULT_USER_AGENT = 'DirectCut/3.0.0 (TelaEngineManager)'
const DEFAULT_DISK_RESERVE_BYTES = 64 * 1024 * 1024 // 64 MiB 临时与元数据安全余量
const MAX_REDIRECTS = 10
const MAX_CHUNKS_PER_FILE = 32
const MIN_EFFECTIVE_CHUNK_BYTES = 16 * 1024 // 16 KiB 下限（支持单元测试中较小文件的真实分块验证）

/** 结构化下载引擎异常 */
export class DownloadEngineError extends Error {
  readonly code: DownloadErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: DownloadErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'DownloadEngineError'
    this.code = code
    this.details = details
  }
}

/** 新增下载任务输入规格 */
export interface EnqueueDownloadSpec {
  id?: string
  kind: DownloadTask['kind']
  label: string
  url: string
  targetPath: string
  filename: string
  targetSubdir?: TelaModelSubdir
  modelId?: string
  packIds?: string[]
  repo?: string
  remotePath?: string
  revision?: string
  expectedSha256?: string
  approxBytes?: number
  extraRequiredBytes?: number
  allowLocalhost?: boolean
  sendHfToken?: boolean
}

/** 下载引擎配置选项 */
export interface TelaDownloadEngineOptions {
  /** 队列状态持久化文件路径（如 `%APPDATA%\DirectCut\engines\download-queue.json`） */
  queueStatePath: string
  /** 初始网络设置 */
  network?: Partial<NetworkSettings>
  /** 目标盘剩余空间探测注入点（默认使用 Node `statfsSync`） */
  diskSpaceProvider?: (targetDir: string) => DiskSpaceInfo
  /** 下载前额外保留的磁盘余量字节数（默认 64 MiB） */
  diskReserveBytes?: number
  /** 分块/单流遇到网络瞬断或 5xx 时的最大自动退避重试次数（默认 3） */
  maxTransientRetries?: number
  /** SHA-256 校验失败自动重试次数（默认 0，直接删文件报错） */
  autoRetryOnHashMismatch?: number
  /** 进度事件回调（对接任务中心 / IPC） */
  onProgress?: (event: DownloadProgressEvent) => void
  /** 单个任务完成回调（供引擎管理器登记注册表） */
  onTaskCompleted?: (task: DownloadTask) => void | Promise<void>
  /** 单个任务失败回调 */
  onTaskFailed?: (task: DownloadTask) => void | Promise<void>
  /** 运行/续传前动态解析最新下载 URL（支持暂停后切换镜像源直接续传已有 .part） */
  resolveTaskUrl?: (task: DownloadTask) => { url: string; allowLocalhost?: boolean } | null
  /** 是否在构造时自动从磁盘载入历史队列（不自动开始，除非显式 restoreQueue({ autoResume: true })） */
  loadPersistedOnInit?: boolean
}

/** 原子写 JSON 文件（tmp + rename），避免中途崩盘写坏配置/队列 */
export function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
  writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf-8')
  renameSync(tmpPath, filePath)
}

/** 查询目标目录所在磁盘剩余空间（向上寻找最近已存在的祖先目录） */
export function queryDiskSpace(targetDir: string): DiskSpaceInfo {
  let probe = resolve(targetDir)
  const root = parsePath(probe).root
  while (!existsSync(probe)) {
    const parent = dirname(probe)
    if (parent === probe || probe === root) break
    probe = parent
  }
  const st = statfsSync(probe)
  const blockSize = Number(st.bsize || 4096)
  const availableBytes = Math.max(0, Number(st.bavail) * blockSize)
  const totalBytes = Math.max(0, Number(st.blocks) * blockSize)
  return {
    targetDir: probe,
    availableBytes,
    totalBytes
  }
}

/** 流式计算文件 SHA-256（支持 AbortSignal 随时取消） */
export async function computeFileSha256(filePath: string, signal?: AbortSignal): Promise<string> {
  return await new Promise<string>((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(new DownloadEngineError('CANCELLED', 'SHA-256 校验已取消'))
      return
    }
    const hash = createHash('sha256')
    const rs = createReadStream(filePath, { highWaterMark: 1024 * 1024 })
    const onAbort = (): void => {
      rs.destroy()
      rejectPromise(new DownloadEngineError('CANCELLED', 'SHA-256 校验已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    rs.on('data', (chunk) => hash.update(chunk))
    rs.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      rejectPromise(new DownloadEngineError('IO_ERROR', `读取校验文件失败: ${err.message}`))
    })
    rs.on('end', () => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise(hash.digest('hex').toLowerCase())
    })
  })
}

/**
 * 解析标准 `SHA256SUMS.txt` 内容。
 * 兼容：
 * - `<64hex>  filename.zip`
 * - `<64hex> *filename.zip`
 * - `<64hex>  ./subdir/filename.zip`
 * 同时以原始相对路径和文件名（basename）建立索引。
 */
export function parseSha256Sums(content: string): Record<string, string> {
  const map: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line)
    if (!match) continue
    const hash = match[1].toLowerCase()
    const rawName = match[2].trim().replace(/^\.\//, '')
    if (!rawName) continue
    map[rawName] = hash
    const parts = rawName.split(/[\\/]/)
    const base = parts[parts.length - 1]
    if (base && !map[base]) {
      map[base] = hash
    }
  }
  return map
}

/** 校验目标 URL 安全性（默认强制 HTTPS；自定义模板/测试模式下允许本地环回 HTTP） */
export function isAllowedDownloadUrl(urlStr: string, allowLocalhost: boolean): boolean {
  try {
    const u = new URL(urlStr)
    if (u.protocol === 'https:') return true
    if (allowLocalhost && u.protocol === 'http:') {
      const host = u.hostname.toLowerCase()
      return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1'
    }
    return false
  } catch {
    return false
  }
}

/** 判断 URL 是否为本地环回地址（自动绕过代理） */
function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase()
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1'
}

/** 判断某模板或 URL 是否指向本地环回（用于决定是否放行本地 HTTP） */
function isLocalhostUrlString(urlStr: string): boolean {
  try {
    const u = new URL(urlStr)
    return isLoopbackHost(u.hostname)
  } catch {
    return false
  }
}

/** 解析 Hugging Face 模型文件最终下载地址（支持 official / mirror / custom 模板） */
export function resolveHuggingFaceUrl(
  params: { repo: string; remotePath: string; revision?: string },
  network: NetworkSettings,
  catalog: ModelCatalog
): { url: string; allowLocalhost: boolean } {
  const revision = (params.revision || 'main').trim() || 'main'
  const cleanRepo = params.repo.trim().replace(/^\/+|\/+$/g, '')
  const cleanPath = params.remotePath.trim().replace(/^\/+/, '')

  if (network.hfSourceMode === 'custom' && network.hfCustomUrlTemplate.trim()) {
    const tpl = network.hfCustomUrlTemplate.trim()
    let resolved: string
    if (tpl.includes('{repo}') || tpl.includes('{path}') || tpl.includes('{revision}')) {
      resolved = tpl
        .replace(/\{repo\}/g, cleanRepo)
        .replace(/\{revision\}/g, revision)
        .replace(/\{path\}/g, cleanPath)
    } else {
      resolved = `${tpl.replace(/\/+$/, '')}/${cleanRepo}/resolve/${revision}/${cleanPath}`
    }
    return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
  }

  if (network.hfSourceMode === 'mirror') {
    const mirror =
      catalog.downloadMirrors.huggingface.mirrors.find((m) => m.id === network.hfMirrorId) ||
      catalog.downloadMirrors.huggingface.mirrors[0]
    if (mirror) {
      const resolved = mirror.fileUrlTemplate
        .replace(/\{repo\}/g, cleanRepo)
        .replace(/\{revision\}/g, revision)
        .replace(/\{path\}/g, cleanPath)
      return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
    }
  }

  const official = catalog.downloadMirrors.huggingface.official
  const resolved = official.fileUrlTemplate
    .replace(/\{repo\}/g, cleanRepo)
    .replace(/\{revision\}/g, revision)
    .replace(/\{path\}/g, cleanPath)
  return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
}

/** 解析 Hugging Face 仓库文件树 API 地址（用于联网刷新 LFS SHA-256 与精确字节数） */
export function resolveHuggingFaceApiUrl(
  repo: string,
  revision: string,
  network: NetworkSettings,
  catalog: ModelCatalog
): { url: string; allowLocalhost: boolean } {
  const cleanRepo = repo.trim().replace(/^\/+|\/+$/g, '')
  const cleanRev = (revision || 'main').trim() || 'main'

  if (network.hfSourceMode === 'custom' && network.hfCustomUrlTemplate.trim()) {
    try {
      const u = new URL(network.hfCustomUrlTemplate.trim().replace(/\{[^}]+\}/g, 'placeholder'))
      const resolved = `${u.origin}/api/models/${cleanRepo}/tree/${cleanRev}?recursive=true`
      return { url: resolved, allowLocalhost: isLoopbackHost(u.hostname) }
    } catch {
      // 回退官方 API
    }
  }

  if (network.hfSourceMode === 'mirror') {
    const mirror =
      catalog.downloadMirrors.huggingface.mirrors.find((m) => m.id === network.hfMirrorId) ||
      catalog.downloadMirrors.huggingface.mirrors[0]
    if (mirror) {
      const resolved =
        mirror.apiUrlTemplate.replace(/\{repo\}/g, cleanRepo).replace(/\{revision\}/g, cleanRev) + '?recursive=true'
      return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
    }
  }

  const official = catalog.downloadMirrors.huggingface.official
  const resolved =
    official.apiUrlTemplate.replace(/\{repo\}/g, cleanRepo).replace(/\{revision\}/g, cleanRev) + '?recursive=true'
  return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
}

/** 解析 GitHub Release 资产下载地址（支持 official / mirror / custom 模板） */
export function resolveGitHubReleaseAssetUrl(
  params: { repo: string; tag: string; asset: string },
  network: NetworkSettings,
  catalog: ModelCatalog
): { url: string; allowLocalhost: boolean } {
  const cleanRepo = params.repo.trim().replace(/^\/+|\/+$/g, '')
  const cleanTag = params.tag.trim()
  const cleanAsset = params.asset.trim().replace(/^\/+/, '')

  if (network.githubSourceMode === 'custom' && network.githubCustomUrlTemplate.trim()) {
    const tpl = network.githubCustomUrlTemplate.trim()
    let resolved: string
    if (tpl.includes('{repo}') || tpl.includes('{tag}') || tpl.includes('{asset}')) {
      resolved = tpl
        .replace(/\{repo\}/g, cleanRepo)
        .replace(/\{tag\}/g, cleanTag)
        .replace(/\{asset\}/g, cleanAsset)
    } else {
      resolved = `${tpl.replace(/\/+$/, '')}/${cleanRepo}/releases/download/${cleanTag}/${cleanAsset}`
    }
    return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
  }

  if (network.githubSourceMode === 'mirror') {
    const mirror =
      catalog.downloadMirrors.github.mirrors.find((m) => m.id === network.githubMirrorId) ||
      catalog.downloadMirrors.github.mirrors[0]
    if (mirror) {
      const resolved = mirror.releaseUrlTemplate
        .replace(/\{repo\}/g, cleanRepo)
        .replace(/\{tag\}/g, cleanTag)
        .replace(/\{asset\}/g, cleanAsset)
      return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
    }
  }

  const official = catalog.downloadMirrors.github.official
  const resolved = official.releaseUrlTemplate
    .replace(/\{repo\}/g, cleanRepo)
    .replace(/\{tag\}/g, cleanTag)
    .replace(/\{asset\}/g, cleanAsset)
  return { url: resolved, allowLocalhost: isLocalhostUrlString(resolved) }
}

/** 解析 GitHub Releases 列表 API 地址 */
export function resolveGitHubReleasesApiUrl(
  repo: string,
  network: NetworkSettings,
  catalog: ModelCatalog
): { url: string; allowLocalhost: boolean } {
  const cleanRepo = repo.trim().replace(/^\/+|\/+$/g, '')
  if (network.githubSourceMode === 'custom' && network.githubCustomUrlTemplate.trim()) {
    try {
      const u = new URL(network.githubCustomUrlTemplate.trim().replace(/\{[^}]+\}/g, 'placeholder'))
      if (isLoopbackHost(u.hostname)) {
        return { url: `${u.origin}/repos/${cleanRepo}/releases`, allowLocalhost: true }
      }
    } catch {
      // 回退官方 API
    }
  }
  const base = catalog.downloadMirrors.github.official.apiBaseUrl.replace(/\/+$/, '')
  return { url: `${base}/repos/${cleanRepo}/releases`, allowLocalhost: isLocalhostUrlString(base) }
}

/** 判断目标主机是否命中 NO_PROXY 规则 */
function matchesNoProxy(hostname: string, noProxyRaw: string | undefined): boolean {
  if (!noProxyRaw) return false
  const lowHost = hostname.toLowerCase()
  for (const item of noProxyRaw.split(',')) {
    const rule = item.trim().toLowerCase()
    if (!rule) continue
    if (rule === '*') return true
    const cleanRule = rule.startsWith('.') ? rule.slice(1) : rule
    if (lowHost === cleanRule || lowHost.endsWith(`.${cleanRule}`)) return true
  }
  return false
}

/** 解析当前请求应使用的 HTTP(S) 代理 URL */
function resolveProxyUrlForTarget(targetUrl: URL, network: NetworkSettings): URL | null {
  if (isLoopbackHost(targetUrl.hostname)) return null
  if (network.proxyMode === 'none') return null

  let rawProxy = ''
  if (network.proxyMode === 'manual') {
    rawProxy = (network.proxyUrl || '').trim()
  } else {
    const noProxy = process.env.NO_PROXY || process.env.no_proxy
    if (matchesNoProxy(targetUrl.hostname, noProxy)) return null
    rawProxy =
      targetUrl.protocol === 'https:'
        ? process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || ''
        : process.env.HTTP_PROXY || process.env.http_proxy || ''
  }

  if (!rawProxy) return null
  try {
    const normalized = /^https?:\/\//i.test(rawProxy) ? rawProxy : `http://${rawProxy}`
    return new URL(normalized)
  } catch {
    return null
  }
}

/** 通过 HTTP 代理建立 HTTPS CONNECT 隧道 */
async function openConnectTunnel(
  proxyUrl: URL,
  targetHost: string,
  targetPort: number,
  signal?: AbortSignal
): Promise<net.Socket> {
  return await new Promise<net.Socket>((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(new DownloadEngineError('CANCELLED', '代理建链已取消'))
      return
    }
    const headers: Record<string, string> = {
      Host: `${targetHost}:${targetPort}`,
      'User-Agent': DEFAULT_USER_AGENT
    }
    if (proxyUrl.username || proxyUrl.password) {
      const auth = Buffer.from(
        `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`
      ).toString('base64')
      headers['Proxy-Authorization'] = `Basic ${auth}`
    }

    const proxyPort = proxyUrl.port ? Number(proxyUrl.port) : proxyUrl.protocol === 'https:' ? 443 : 80
    const connectReq = (proxyUrl.protocol === 'https:' ? https : http).request({
      host: proxyUrl.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers
    })

    const onAbort = (): void => {
      connectReq.destroy()
      rejectPromise(new DownloadEngineError('CANCELLED', '代理建链已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    connectReq.on('connect', (res, socket) => {
      signal?.removeEventListener('abort', onAbort)
      if (res.statusCode !== 200) {
        socket.destroy()
        rejectPromise(new DownloadEngineError('NETWORK_ERROR', `HTTP 代理 CONNECT 失败: ${res.statusCode}`))
        return
      }
      resolvePromise(socket)
    })
    connectReq.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      rejectPromise(new DownloadEngineError('NETWORK_ERROR', `连接代理失败: ${err.message}`))
    })
    connectReq.end()
  })
}

interface RawHttpResult {
  response: http.IncomingMessage
  finalUrl: string
  destroy: () => void
}

/** 底层 HTTP(S) 请求（自动处理代理、重定向、跨域剥离认证头与 AbortSignal） */
async function openHttpResponse(options: {
  url: string
  method: 'GET' | 'HEAD'
  headers?: Record<string, string>
  network: NetworkSettings
  allowLocalhost: boolean
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<RawHttpResult> {
  let currentUrl = options.url
  const initialOrigin = (() => {
    try {
      return new URL(options.url).origin
    } catch {
      return ''
    }
  })()

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (options.signal?.aborted) {
      throw new DownloadEngineError('CANCELLED', '请求已取消')
    }
    if (!isAllowedDownloadUrl(currentUrl, options.allowLocalhost)) {
      throw new DownloadEngineError('UNTRUSTED_URL', `已拦截不受信任的下载地址: ${currentUrl}`, { url: currentUrl })
    }

    const target = new URL(currentUrl)
    const reqHeaders: Record<string, string> = {
      'User-Agent': DEFAULT_USER_AGENT,
      ...(options.headers || {})
    }
    // 跨域跳转自动剥离敏感认证头，避免将 HF Token 泄露给第三方对象存储/CDN
    if (target.origin !== initialOrigin) {
      delete reqHeaders.Authorization
      delete reqHeaders.authorization
    }

    const proxy = resolveProxyUrlForTarget(target, options.network)
    const result = await sendSingleHttpRequest({
      target,
      method: options.method,
      headers: reqHeaders,
      proxy,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 30_000
    })

    const status = result.response.statusCode || 0
    const location = result.response.headers.location
    if ((status === 301 || status === 302 || status === 303 || status === 307 || status === 308) && location) {
      result.response.resume()
      result.destroy()
      currentUrl = new URL(location, currentUrl).toString()
      continue
    }

    return {
      response: result.response,
      finalUrl: currentUrl,
      destroy: result.destroy
    }
  }

  throw new DownloadEngineError('NETWORK_ERROR', `重定向次数超过上限 (${MAX_REDIRECTS})`)
}

async function sendSingleHttpRequest(params: {
  target: URL
  method: 'GET' | 'HEAD'
  headers: Record<string, string>
  proxy: URL | null
  signal?: AbortSignal
  timeoutMs: number
}): Promise<{ response: http.IncomingMessage; destroy: () => void }> {
  const { target, method, headers, proxy, signal, timeoutMs } = params

  if (proxy && target.protocol === 'https:') {
    const targetPort = target.port ? Number(target.port) : 443
    const tunnelSocket = await openConnectTunnel(proxy, target.hostname, targetPort, signal)
    const tlsSocket = tls.connect({
      socket: tunnelSocket,
      servername: target.hostname
    })
    return await new Promise((resolvePromise, rejectPromise) => {
      const req = https.request(
        {
          hostname: target.hostname,
          port: targetPort,
          path: `${target.pathname}${target.search}`,
          method,
          headers,
          createConnection: () => tlsSocket
        },
        (res) => {
          signal?.removeEventListener('abort', onAbort)
          resolvePromise({
            response: res,
            destroy: () => {
              req.destroy()
              tlsSocket.destroy()
            }
          })
        }
      )
      const onAbort = (): void => {
        req.destroy()
        tlsSocket.destroy()
        rejectPromise(new DownloadEngineError('CANCELLED', '请求已取消'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`请求超时 (${timeoutMs} ms)`))
      })
      req.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort)
        if (signal?.aborted) {
          rejectPromise(new DownloadEngineError('CANCELLED', '请求已取消'))
          return
        }
        rejectPromise(new DownloadEngineError('NETWORK_ERROR', err.message))
      })
      req.end()
    })
  }

  return await new Promise((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(new DownloadEngineError('CANCELLED', '请求已取消'))
      return
    }
    const isHttps = target.protocol === 'https:'
    const useHttpProxy = Boolean(proxy && !isHttps)
    const reqHeaders: Record<string, string> = { ...headers }

    let reqOptions: http.RequestOptions
    if (useHttpProxy && proxy) {
      if (proxy.username || proxy.password) {
        const auth = Buffer.from(
          `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
        ).toString('base64')
        reqHeaders['Proxy-Authorization'] = `Basic ${auth}`
      }
      reqHeaders.Host = target.host
      reqOptions = {
        host: proxy.hostname,
        port: proxy.port ? Number(proxy.port) : 80,
        path: target.toString(),
        method,
        headers: reqHeaders
      }
    } else {
      reqOptions = {
        hostname: target.hostname,
        port: target.port ? Number(target.port) : isHttps ? 443 : 80,
        path: `${target.pathname}${target.search}`,
        method,
        headers: reqHeaders
      }
    }

    const req = (isHttps ? https : http).request(reqOptions, (res) => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise({
        response: res,
        destroy: () => req.destroy()
      })
    })
    const onAbort = (): void => {
      req.destroy()
      rejectPromise(new DownloadEngineError('CANCELLED', '请求已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`请求超时 (${timeoutMs} ms)`))
    })
    req.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      if (signal?.aborted) {
        rejectPromise(new DownloadEngineError('CANCELLED', '请求已取消'))
        return
      }
      rejectPromise(new DownloadEngineError('NETWORK_ERROR', err.message))
    })
    req.end()
  })
}

const TRANSIENT_RETRY_DELAYS_MS = [400, 1000, 2500] as const

function isRetryableDownloadError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return false
  if (!(err instanceof DownloadEngineError)) return false
  if (err.code === 'NETWORK_ERROR') return true
  if (err.code === 'HTTP_ERROR') {
    const status = Number(err.details?.status ?? 0)
    return status === 429 || status === 500 || status === 502 || status === 503 || status === 504
  }
  return false
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new DownloadEngineError('CANCELLED', '请求已取消')
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      rejectPromise(new DownloadEngineError('CANCELLED', '请求已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** 复用代理、镜像与 HF Token 请求远程文本资源（用于 SHA256SUMS.txt / GitHub API / HF API） */
export async function fetchTextWithNetwork(
  url: string,
  network: NetworkSettings,
  options?: {
    allowLocalhost?: boolean
    sendHfToken?: boolean
    headers?: Record<string, string>
    signal?: AbortSignal
    timeoutMs?: number
    maxRetries?: number
  }
): Promise<{ status: number; text: string; finalUrl: string }> {
  const maxRetries = Math.max(0, options?.maxRetries ?? 2)
  let lastErr: unknown
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fetchTextWithNetworkOnce(url, network, options)
    } catch (err) {
      lastErr = err
      if (attempt >= maxRetries || !isRetryableDownloadError(err, options?.signal)) {
        throw err
      }
      const delay = TRANSIENT_RETRY_DELAYS_MS[Math.min(attempt, TRANSIENT_RETRY_DELAYS_MS.length - 1)]
      await sleepWithAbort(delay, options?.signal)
    }
  }
  throw lastErr
}

async function fetchTextWithNetworkOnce(
  url: string,
  network: NetworkSettings,
  options?: {
    allowLocalhost?: boolean
    sendHfToken?: boolean
    headers?: Record<string, string>
    signal?: AbortSignal
    timeoutMs?: number
  }
): Promise<{ status: number; text: string; finalUrl: string }> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    ...(options?.headers || {})
  }
  if (options?.sendHfToken && network.hfToken.trim()) {
    headers.Authorization = `Bearer ${network.hfToken.trim()}`
  }
  const allowLocalhost = options?.allowLocalhost ?? isLocalhostUrlString(url)
  const opened = await openHttpResponse({
    url,
    method: 'GET',
    headers,
    network,
    allowLocalhost,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs ?? 20_000
  })

  return await new Promise((resolvePromise, rejectPromise) => {
    const chunks: Buffer[] = []
    const res = opened.response
    const onAbort = (): void => {
      opened.destroy()
      rejectPromise(new DownloadEngineError('CANCELLED', '请求已取消'))
    }
    options?.signal?.addEventListener('abort', onAbort, { once: true })
    res.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    })
    res.on('error', (err) => {
      options?.signal?.removeEventListener('abort', onAbort)
      rejectPromise(new DownloadEngineError('NETWORK_ERROR', err.message))
    })
    res.on('end', () => {
      options?.signal?.removeEventListener('abort', onAbort)
      const text = Buffer.concat(chunks).toString('utf-8')
      const status = res.statusCode || 0
      if (status < 200 || status >= 300) {
        rejectPromise(
          new DownloadEngineError('HTTP_ERROR', `HTTP ${status} (${opened.finalUrl})`, {
            status,
            url: opened.finalUrl
          })
        )
        return
      }
      resolvePromise({ status, text, finalUrl: opened.finalUrl })
    })
  })
}

/** 全局共享令牌桶限速器（支持运行时调整限速值与 AbortSignal 立即中断） */
export class TokenBucketLimiter {
  private maxBytesPerSec: number
  private tokens: number
  private lastRefillMs: number

  constructor(maxBytesPerSec: number) {
    this.maxBytesPerSec = Math.max(0, Math.floor(maxBytesPerSec || 0))
    this.tokens = this.maxBytesPerSec > 0 ? Math.max(this.maxBytesPerSec, 64 * 1024) : 0
    this.lastRefillMs = Date.now()
  }

  setRate(maxBytesPerSec: number): void {
    this.maxBytesPerSec = Math.max(0, Math.floor(maxBytesPerSec || 0))
    this.lastRefillMs = Date.now()
    if (this.maxBytesPerSec > 0) {
      this.tokens = Math.min(this.tokens, Math.max(this.maxBytesPerSec, 64 * 1024))
    }
  }

  getRate(): number {
    return this.maxBytesPerSec
  }

  async consume(bytes: number, signal?: AbortSignal): Promise<void> {
    if (this.maxBytesPerSec <= 0 || bytes <= 0) return

    let remaining = bytes
    while (remaining > 0) {
      if (signal?.aborted) {
        throw new DownloadEngineError('CANCELLED', '下载已暂停或取消')
      }
      const now = Date.now()
      const elapsedSec = Math.max(0, (now - this.lastRefillMs) / 1000)
      this.lastRefillMs = now
      const capacity = Math.max(this.maxBytesPerSec, 64 * 1024)
      this.tokens = Math.min(capacity, this.tokens + elapsedSec * this.maxBytesPerSec)

      if (this.tokens >= remaining) {
        this.tokens -= remaining
        return
      }

      if (this.tokens > 0) {
        remaining -= this.tokens
        this.tokens = 0
      }

      const waitMs = Math.max(10, Math.ceil((remaining / this.maxBytesPerSec) * 1000))
      await sleepAbortable(Math.min(waitMs, 250), signal)
    }
  }
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolvePromise, rejectPromise) => {
    if (signal?.aborted) {
      rejectPromise(new DownloadEngineError('CANCELLED', '等待已取消'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      rejectPromise(new DownloadEngineError('CANCELLED', '等待已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

interface RemoteProbeResult {
  totalBytes: number
  supportsRange: boolean
  finalUrl: string
  contentType: string
}

/** 从 Content-Range 响应头提取总字节数（例如 `bytes 0-0/12345` -> 12345） */
function parseTotalFromContentRange(headerValue: string | undefined): number {
  if (!headerValue) return 0
  const m = /\/(\d+)$/.exec(headerValue.trim())
  return m ? Number(m[1]) : 0
}

/** 按总大小与并发度规划分块区间 */
function buildChunkPlan(totalBytes: number, chunkConcurrency: number, preferredChunkSize: number): DownloadChunkRange[] {
  const safeConcurrency = Math.max(1, Math.min(MAX_CHUNKS_PER_FILE, Math.floor(chunkConcurrency)))
  const safePreferred = Math.max(MIN_EFFECTIVE_CHUNK_BYTES, Math.floor(preferredChunkSize))
  // 在不超过 MAX_CHUNKS_PER_FILE 的前提下，尽量切出至少 safeConcurrency 块以充分利用并发
  let count = Math.min(MAX_CHUNKS_PER_FILE, Math.max(safeConcurrency, Math.ceil(totalBytes / safePreferred)))
  const maxByMinUnit = Math.max(1, Math.floor(totalBytes / MIN_EFFECTIVE_CHUNK_BYTES))
  count = Math.min(count, maxByMinUnit)
  if (count <= 1) {
    return [{ index: 0, start: 0, end: totalBytes - 1, downloaded: 0, done: false }]
  }

  const chunkSize = Math.ceil(totalBytes / count)
  const chunks: DownloadChunkRange[] = []
  for (let i = 0; i < count; i++) {
    const start = i * chunkSize
    if (start >= totalBytes) break
    const end = Math.min(totalBytes - 1, start + chunkSize - 1)
    chunks.push({ index: i, start, end, downloaded: 0, done: false })
  }
  return chunks
}

interface ActiveTaskControl {
  ac: AbortController
  reason: 'none' | 'pause' | 'cancel'
  promise: Promise<DownloadTask>
  sendHfToken: boolean
  speedSamples: Array<{ ts: number; bytes: number }>
  lastProgressEmitMs: number
  lastPersistMs: number
}

/**
 * Tela 引擎与模型包下载队列管理器。
 */
export class TelaDownloadEngine {
  private readonly queueStatePath: string
  private network: NetworkSettings
  private readonly diskSpaceProvider: (targetDir: string) => DiskSpaceInfo
  private readonly diskReserveBytes: number
  private readonly maxTransientRetries: number
  private readonly autoRetryOnHashMismatch: number
  private readonly onProgress?: (event: DownloadProgressEvent) => void
  private readonly onTaskCompleted?: (task: DownloadTask) => void | Promise<void>
  private readonly onTaskFailed?: (task: DownloadTask) => void | Promise<void>
  private readonly resolveTaskUrl?: (task: DownloadTask) => { url: string; allowLocalhost?: boolean } | null
  private readonly limiter: TokenBucketLimiter

  private tasks = new Map<string, DownloadTask>()
  private taskOrder: string[] = []
  private taskSendHfToken = new Map<string, boolean>()
  private active = new Map<string, ActiveTaskControl>()
  private taskWaiters = new Map<string, Array<{ resolve: (t: DownloadTask) => void; reject: (e: Error) => void }>>()
  private idleWaiters: Array<() => void> = []

  constructor(options: TelaDownloadEngineOptions) {
    this.queueStatePath = resolve(options.queueStatePath)
    this.network = { ...createDefaultNetworkSettings(), ...(options.network || {}) }
    this.diskSpaceProvider = options.diskSpaceProvider || queryDiskSpace
    this.diskReserveBytes = options.diskReserveBytes ?? DEFAULT_DISK_RESERVE_BYTES
    this.maxTransientRetries = Math.max(0, options.maxTransientRetries ?? TRANSIENT_RETRY_DELAYS_MS.length)
    this.autoRetryOnHashMismatch = Math.max(0, options.autoRetryOnHashMismatch ?? 0)
    this.onProgress = options.onProgress
    this.onTaskCompleted = options.onTaskCompleted
    this.onTaskFailed = options.onTaskFailed
    this.resolveTaskUrl = options.resolveTaskUrl
    this.limiter = new TokenBucketLimiter(this.network.maxBytesPerSec)

    if (options.loadPersistedOnInit !== false) {
      this.loadPersistedQueueFromDisk()
    }
  }

  /** 更新网络设置（立即生效于限速器与后续连接） */
  updateNetworkSettings(patch: Partial<NetworkSettings>): NetworkSettings {
    this.network = { ...this.network, ...patch }
    this.limiter.setRate(this.network.maxBytesPerSec)
    this.pumpQueue()
    return { ...this.network }
  }

  getNetworkSettings(): NetworkSettings {
    return { ...this.network }
  }

  /** 将下载任务加入队列并立即触发调度（若存在同 ID/同目标路径的暂停或失败 .part，自动断点复用续传） */
  enqueue(spec: EnqueueDownloadSpec): DownloadTask {
    const id = spec.id || `dl_${randomUUID().slice(0, 12)}`
    const targetPath = resolve(spec.targetPath)
    const partPath = `${targetPath}.part`
    const allowLocalhost = spec.allowLocalhost ?? isLocalhostUrlString(spec.url)
    const now = new Date().toISOString()

    // 优先匹配同 ID；若未指定固定 ID，也复用同 targetPath 的活跃/可续传任务，避免重复覆盖 .part
    let existing = this.tasks.get(id)
    if (!existing && !spec.id) {
      const targetNorm = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath
      for (const candidate of this.tasks.values()) {
        const candNorm = process.platform === 'win32' ? candidate.targetPath.toLowerCase() : candidate.targetPath
        if (candNorm === targetNorm && candidate.state !== 'completed' && candidate.state !== 'cancelled') {
          existing = candidate
          break
        }
      }
    }

    if (existing) {
      if (existing.state === 'queued' || existing.state === 'downloading' || existing.state === 'verifying' || existing.state === 'extracting') {
        if (this.active.has(existing.id) || existing.state === 'queued') {
          return this.cloneTask(existing)
        }
      }
      if (existing.state === 'paused' || existing.state === 'failed' || (!this.active.has(existing.id) && existing.state !== 'completed' && existing.state !== 'cancelled')) {
        const hasPart = existsSync(existing.partPath) && (() => {
          try { return statSync(existing.partPath).size > 0 } catch { return false }
        })()
        existing.url = spec.url
        existing.allowLocalhost = allowLocalhost
        existing.label = spec.label
        existing.filename = spec.filename
        if (spec.targetSubdir) existing.targetSubdir = spec.targetSubdir
        if (spec.modelId) existing.modelId = spec.modelId
        if (spec.packIds) existing.packIds = [...spec.packIds]
        if (spec.repo) existing.repo = spec.repo
        if (spec.remotePath) existing.remotePath = spec.remotePath
        if (spec.revision) existing.revision = spec.revision
        if (spec.expectedSha256) existing.expectedSha256 = spec.expectedSha256.toLowerCase()
        if (spec.extraRequiredBytes !== undefined) existing.extraRequiredBytes = spec.extraRequiredBytes
        if (spec.approxBytes && existing.totalBytes <= 0) existing.totalBytes = Math.max(0, spec.approxBytes)
        if (!hasPart) {
          existing.downloadedBytes = 0
          existing.progress = 0
          existing.chunks = []
        }
        existing.state = 'queued'
        existing.speedBytesPerSec = 0
        existing.etaSec = null
        existing.errorCode = undefined
        existing.errorMessage = undefined
        existing.errorDetails = undefined
        existing.updatedAt = now
        this.taskSendHfToken.set(existing.id, spec.sendHfToken ?? (spec.kind === 'model_file' || spec.kind === 'custom_file' || spec.kind === 'local_ai_model'))
        this.persistQueueState()
        this.emitProgress(existing)
        this.pumpQueue()
        return this.cloneTask(existing)
      }
    }

    const task: DownloadTask = {
      id,
      kind: spec.kind,
      label: spec.label,
      url: spec.url,
      targetPath,
      partPath,
      filename: spec.filename,
      ...(spec.targetSubdir ? { targetSubdir: spec.targetSubdir } : {}),
      ...(spec.modelId ? { modelId: spec.modelId } : {}),
      ...(spec.packIds ? { packIds: [...spec.packIds] } : {}),
      ...(spec.repo ? { repo: spec.repo } : {}),
      ...(spec.remotePath ? { remotePath: spec.remotePath } : {}),
      ...(spec.revision ? { revision: spec.revision } : {}),
      ...(spec.expectedSha256 ? { expectedSha256: spec.expectedSha256.toLowerCase() } : {}),
      ...(spec.extraRequiredBytes ? { extraRequiredBytes: spec.extraRequiredBytes } : {}),
      state: 'queued',
      totalBytes: Math.max(0, spec.approxBytes || 0),
      downloadedBytes: 0,
      speedBytesPerSec: 0,
      etaSec: null,
      progress: 0,
      supportsRange: false,
      chunks: [],
      allowLocalhost,
      createdAt: now,
      updatedAt: now
    }

    this.tasks.set(id, task)
    if (!this.taskOrder.includes(id)) {
      this.taskOrder.push(id)
    }
    this.taskSendHfToken.set(id, spec.sendHfToken ?? (spec.kind === 'model_file' || spec.kind === 'custom_file' || spec.kind === 'local_ai_model'))
    this.persistQueueState()
    this.emitProgress(task)
    this.pumpQueue()
    return this.cloneTask(task)
  }

  /** 获取当前完整下载队列状态 */
  getQueueState(): DownloadQueueState {
    const list = this.taskOrder
      .map((id) => this.tasks.get(id))
      .filter((t): t is DownloadTask => Boolean(t))
      .map((t) => this.cloneTask(t))

    let activeCount = 0
    let queuedCount = 0
    let pausedCount = 0
    let failedCount = 0
    let completedCount = 0
    let totalBytes = 0
    let downloadedBytes = 0
    let aggregateSpeedBytesPerSec = 0

    for (const t of list) {
      if (t.state === 'downloading' || t.state === 'verifying' || t.state === 'extracting') {
        activeCount++
        aggregateSpeedBytesPerSec += t.speedBytesPerSec
      } else if (t.state === 'queued') {
        queuedCount++
      } else if (t.state === 'paused') {
        pausedCount++
      } else if (t.state === 'failed') {
        failedCount++
      } else if (t.state === 'completed') {
        completedCount++
      }
      if (t.state !== 'cancelled' && t.state !== 'failed') {
        totalBytes += t.totalBytes
        downloadedBytes += t.downloadedBytes
      }
    }

    return {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      activeCount,
      queuedCount,
      pausedCount,
      failedCount,
      completedCount,
      totalBytes,
      downloadedBytes,
      aggregateSpeedBytesPerSec,
      tasks: list
    }
  }

  /** 获取单个任务快照 */
  getTask(taskId: string): DownloadTask | undefined {
    const task = this.tasks.get(taskId)
    return task ? this.cloneTask(task) : undefined
  }

  /** 暂停指定任务（保留 `.part` 与分块进度供后续断点续传） */
  pauseTask(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task) return false
    if (task.state === 'completed' || task.state === 'cancelled') return false

    const ctrl = this.active.get(taskId)
    if (ctrl) {
      ctrl.reason = 'pause'
      ctrl.ac.abort()
      return true
    }

    if (task.state === 'queued' || (!this.active.has(taskId) && (task.state === 'downloading' || task.state === 'verifying' || task.state === 'extracting'))) {
      task.state = 'paused'
      task.speedBytesPerSec = 0
      task.etaSec = null
      task.updatedAt = new Date().toISOString()
      this.persistQueueState()
      this.emitProgress(task)
      return true
    }
    return false
  }

  /** 继续已暂停、失败或孤儿中断的任务（从 `.part` 断点继续下载） */
  resumeTask(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task) return false
    const isOrphanActive =
      !this.active.has(taskId) &&
      (task.state === 'downloading' || task.state === 'verifying' || task.state === 'extracting')
    if (task.state !== 'paused' && task.state !== 'failed' && !isOrphanActive) return false

    task.state = 'queued'
    task.errorCode = undefined
    task.errorMessage = undefined
    task.errorDetails = undefined
    task.updatedAt = new Date().toISOString()
    this.persistQueueState()
    this.emitProgress(task)
    this.pumpQueue()
    return true
  }

  /** 批量暂停所有进行中或排队中的任务（保留 .part 供断点续传） */
  pauseAll(): number {
    let count = 0
    for (const id of [...this.taskOrder]) {
      const t = this.tasks.get(id)
      if (!t) continue
      if (t.state === 'downloading' || t.state === 'queued' || t.state === 'verifying' || t.state === 'extracting') {
        if (this.pauseTask(id)) count++
      }
    }
    return count
  }

  /** 批量继续所有已暂停、失败或孤儿中断的任务 */
  resumeAll(): number {
    let count = 0
    for (const id of [...this.taskOrder]) {
      const t = this.tasks.get(id)
      if (!t) continue
      const isOrphanActive =
        !this.active.has(id) &&
        (t.state === 'downloading' || t.state === 'verifying' || t.state === 'extracting')
      if (t.state === 'paused' || t.state === 'failed' || isOrphanActive) {
        if (this.resumeTask(id)) count++
      }
    }
    return count
  }

  /** 移除指定任务记录（运行中先取消；默认同时删除残留 .part 文件） */
  removeTask(taskId: string, opts?: { deletePart?: boolean }): boolean {
    const task = this.tasks.get(taskId)
    if (!task) return false
    const deletePart = opts?.deletePart !== false
    if (this.active.has(taskId) || task.state === 'queued') {
      this.cancelTask(taskId)
    }
    if (deletePart && task.state !== 'completed') {
      this.safeDeletePart(task.partPath)
    }
    const snapshot = this.cloneTask(task)
    this.tasks.delete(taskId)
    this.taskSendHfToken.delete(taskId)
    this.taskOrder = this.taskOrder.filter((x) => x !== taskId)
    this.persistQueueState()
    this.emitProgress(snapshot)
    this.checkIdle()
    return true
  }

  /** 重试失败任务（`resumeTask` 语义别名） */
  retryTask(taskId: string): boolean {
    return this.resumeTask(taskId)
  }

  /** 取消任务并清理其 `.part` 临时文件 */
  cancelTask(taskId: string): boolean {
    const task = this.tasks.get(taskId)
    if (!task) return false
    if (task.state === 'completed' || task.state === 'cancelled') return false

    const ctrl = this.active.get(taskId)
    if (ctrl) {
      ctrl.reason = 'cancel'
      ctrl.ac.abort()
      return true
    }

    this.safeDeletePart(task.partPath)
    task.state = 'cancelled'
    task.speedBytesPerSec = 0
    task.etaSec = null
    task.chunks = []
    task.downloadedBytes = 0
    task.progress = 0
    task.errorCode = 'CANCELLED'
    task.errorMessage = '下载已取消'
    task.updatedAt = new Date().toISOString()
    this.persistQueueState()
    this.emitProgress(task)
    this.resolveTaskWaiters(task)
    this.checkIdle()
    return true
  }

  /** 取消队列中全部未完成任务 */
  cancelAll(): number {
    let count = 0
    for (const id of [...this.taskOrder]) {
      if (this.cancelTask(id)) count++
    }
    return count
  }

  /** 清理已完成/已取消/已失败的历史记录 */
  clearFinishedTasks(): number {
    let removed = 0
    let lastRemoved: DownloadTask | null = null
    for (const id of [...this.taskOrder]) {
      const t = this.tasks.get(id)
      if (t && (t.state === 'completed' || t.state === 'cancelled' || t.state === 'failed')) {
        lastRemoved = this.cloneTask(t)
        this.tasks.delete(id)
        this.taskSendHfToken.delete(id)
        this.taskOrder = this.taskOrder.filter((x) => x !== id)
        removed++
      }
    }
    if (removed > 0) {
      this.persistQueueState()
      if (lastRemoved) this.emitProgress(lastRemoved)
    }
    return removed
  }

  /**
   * 从磁盘恢复未完成的下载队列（用于应用重启恢复）。
   * - 上次异常退出时处于 `downloading` / `verifying` 的任务会自动转为可续传状态；
   * - `autoResume === true` 时立即恢复排队并接着 `.part` 断点续传。
   */
  restoreQueue(options?: { autoResume?: boolean }): DownloadTask[] {
    this.loadPersistedQueueFromDisk()
    const autoResume = options?.autoResume ?? true
    const restored: DownloadTask[] = []

    for (const id of this.taskOrder) {
      const task = this.tasks.get(id)
      if (!task) continue
      if (task.state === 'downloading' || task.state === 'verifying' || task.state === 'extracting') {
        task.state = autoResume ? 'queued' : 'paused'
        task.speedBytesPerSec = 0
        task.etaSec = null
        task.updatedAt = new Date().toISOString()
        restored.push(this.cloneTask(task))
      } else if (task.state === 'queued' || (task.state === 'paused' && autoResume)) {
        if (autoResume && task.state === 'paused') {
          task.state = 'queued'
          task.updatedAt = new Date().toISOString()
        }
        restored.push(this.cloneTask(task))
      }
    }

    this.persistQueueState()
    if (autoResume) {
      this.pumpQueue()
    }
    return restored
  }

  /** 等待某个任务达到终态（completed / failed / cancelled / paused） */
  waitForTask(taskId: string): Promise<DownloadTask> {
    const task = this.tasks.get(taskId)
    if (!task) {
      return Promise.reject(new Error(`未知下载任务: ${taskId}`))
    }
    if (
      task.state === 'completed' ||
      task.state === 'failed' ||
      task.state === 'cancelled' ||
      task.state === 'paused'
    ) {
      return Promise.resolve(this.cloneTask(task))
    }
    return new Promise<DownloadTask>((resolvePromise, rejectPromise) => {
      const list = this.taskWaiters.get(taskId) || []
      list.push({ resolve: resolvePromise, reject: rejectPromise })
      this.taskWaiters.set(taskId, list)
    })
  }

  /** 等待所有排队和运行中任务进入终态 */
  waitForAll(): Promise<DownloadQueueState> {
    if (!this.hasPendingOrActiveWork()) {
      return Promise.resolve(this.getQueueState())
    }
    return new Promise<DownloadQueueState>((resolvePromise) => {
      this.idleWaiters.push(() => resolvePromise(this.getQueueState()))
    })
  }

  /** 优雅停机（暂停所有活跃连接并保留 `.part` 供下次重启恢复） */
  async shutdown(): Promise<void> {
    const runningPromises: Array<Promise<DownloadTask>> = []
    for (const ctrl of this.active.values()) {
      ctrl.reason = 'pause'
      ctrl.ac.abort()
      runningPromises.push(ctrl.promise)
    }
    if (runningPromises.length > 0) {
      await Promise.allSettled(runningPromises)
    }
    this.persistQueueState()
  }

  private hasPendingOrActiveWork(): boolean {
    if (this.active.size > 0) return true
    for (const t of this.tasks.values()) {
      if (t.state === 'queued') return true
    }
    return false
  }

  private checkIdle(): void {
    if (!this.hasPendingOrActiveWork() && this.idleWaiters.length > 0) {
      const waiters = this.idleWaiters.splice(0, this.idleWaiters.length)
      for (const fn of waiters) fn()
    }
  }

  private resolveTaskWaiters(task: DownloadTask): void {
    const waiters = this.taskWaiters.get(task.id)
    if (!waiters || waiters.length === 0) return
    this.taskWaiters.delete(task.id)
    const snap = this.cloneTask(task)
    for (const w of waiters) {
      w.resolve(snap)
    }
  }

  private cloneTask(task: DownloadTask): DownloadTask {
    return {
      ...task,
      ...(task.packIds ? { packIds: [...task.packIds] } : {}),
      chunks: task.chunks.map((c) => ({ ...c })),
      ...(task.errorDetails ? { errorDetails: { ...task.errorDetails } } : {})
    }
  }

  private loadPersistedQueueFromDisk(): void {
    if (!existsSync(this.queueStatePath)) return
    try {
      const raw = JSON.parse(readFileSync(this.queueStatePath, 'utf-8')) as Partial<DownloadQueueState>
      if (!Array.isArray(raw.tasks)) return
      for (const item of raw.tasks) {
        if (!item || typeof item.id !== 'string' || typeof item.url !== 'string' || typeof item.targetPath !== 'string') {
          continue
        }
        if (this.tasks.has(item.id)) continue
        const partPath = item.partPath || `${item.targetPath}.part`
        const partExistsWithData = existsSync(partPath) && (() => {
          try { return statSync(partPath).size > 0 } catch { return false }
        })()
        const cloned: DownloadTask = {
          ...item,
          partPath,
          chunks: Array.isArray(item.chunks) ? item.chunks.map((c) => ({ ...c })) : [],
          speedBytesPerSec: 0,
          etaSec: null
        }
        if (cloned.state !== 'completed' && !partExistsWithData) {
          cloned.downloadedBytes = 0
          cloned.progress = 0
          cloned.chunks = []
        }
        this.tasks.set(cloned.id, cloned)
        this.taskOrder.push(cloned.id)
        this.taskSendHfToken.set(cloned.id, cloned.kind === 'model_file' || cloned.kind === 'custom_file' || cloned.kind === 'local_ai_model')
      }
    } catch {
      // 忽略损坏的队列缓存文件，避免阻塞启动
    }
  }

  private persistQueueState(): void {
    try {
      writeJsonAtomic(this.queueStatePath, this.getQueueState())
    } catch {
      // 持久化失败不崩溃下载主循环
    }
  }

  private emitProgress(task: DownloadTask): void {
    if (!this.onProgress) return
    this.onProgress({
      task: this.cloneTask(task),
      queue: this.getQueueState()
    })
  }

  private safeDeletePart(partPath: string): void {
    try {
      if (existsSync(partPath)) unlinkSync(partPath)
    } catch {
      // 忽略清理失败
    }
  }

  private pumpQueue(): void {
    const maxConcurrent = Math.max(1, Math.floor(this.network.maxConcurrentFiles || 2))
    while (this.active.size < maxConcurrent) {
      const nextId = this.taskOrder.find((id) => this.tasks.get(id)?.state === 'queued' && !this.active.has(id))
      if (!nextId) break
      const task = this.tasks.get(nextId)
      if (!task) break
      this.startTask(task)
    }
    this.checkIdle()
  }

  private startTask(task: DownloadTask): void {
    const ac = new AbortController()
    const sendHfToken = this.taskSendHfToken.get(task.id) ?? false
    const ctrl: ActiveTaskControl = {
      ac,
      reason: 'none',
      promise: Promise.resolve(task),
      sendHfToken,
      speedSamples: [{ ts: Date.now(), bytes: task.downloadedBytes }],
      lastProgressEmitMs: 0,
      lastPersistMs: Date.now()
    }
    ctrl.promise = this.runTaskLifecycle(task, ctrl)
    this.active.set(task.id, ctrl)
  }

  private async runTaskLifecycle(task: DownloadTask, ctrl: ActiveTaskControl): Promise<DownloadTask> {
    let hashRetryCount = 0

    try {
      while (true) {
        task.state = 'downloading'
        task.errorCode = undefined
        task.errorMessage = undefined
        task.errorDetails = undefined
        task.updatedAt = new Date().toISOString()
        this.persistQueueState()
        this.emitProgress(task)

        // 支持暂停后切换镜像源直接对旧 .part 发起续传
        if (this.resolveTaskUrl) {
          try {
            const refreshed = this.resolveTaskUrl(this.cloneTask(task))
            if (refreshed?.url) {
              task.url = refreshed.url
              if (refreshed.allowLocalhost !== undefined) {
                task.allowLocalhost = refreshed.allowLocalhost
              }
            }
          } catch {
            // 解析异常时沿用任务记录中的原 URL
          }
        }

        const allowLocalhost = Boolean(task.allowLocalhost || isLocalhostUrlString(task.url))
        const reqHeaders: Record<string, string> = {}
        if (ctrl.sendHfToken && this.network.hfToken.trim()) {
          reqHeaders.Authorization = `Bearer ${this.network.hfToken.trim()}`
        }

        // 1. 探测目标文件大小与是否支持 HTTP Range
        const probe = await this.probeRemote(task.url, reqHeaders, allowLocalhost, ctrl.ac.signal)
        if (probe.contentType.includes('text/html')) {
          throw new DownloadEngineError('HTML_RESPONSE', `服务器返回了 HTML 页面而非二进制文件 (${probe.finalUrl})`)
        }
        if (probe.totalBytes > 0) {
          task.totalBytes = probe.totalBytes
        }
        task.supportsRange = probe.supportsRange

        // 2. 磁盘剩余空间预检（含额外解压空间与安全余量）
        const targetDir = dirname(task.targetPath)
        this.assertSufficientDiskSpace(task, targetDir)
        mkdirSync(targetDir, { recursive: true })

        // 3. 按探测结果选择「分块并发 Range」或「单流下载/单流续传」
        const minSplitThreshold = Math.max(MIN_EFFECTIVE_CHUNK_BYTES * 2, this.network.chunkSizeBytes)
        const canSplitChunks =
          task.supportsRange &&
          task.totalBytes >= minSplitThreshold &&
          Math.max(1, this.network.chunkConcurrency) > 1

        if (canSplitChunks) {
          await this.downloadChunkedRange(task, ctrl, reqHeaders, allowLocalhost)
        } else {
          await this.downloadSingleStream(task, ctrl, reqHeaders, allowLocalhost)
        }

        if (ctrl.ac.signal.aborted) {
          throw new DownloadEngineError('CANCELLED', ctrl.reason === 'pause' ? '下载已暂停' : '下载已取消')
        }

        // 4. 流式 SHA-256 完整性校验
        task.state = 'verifying'
        task.speedBytesPerSec = 0
        task.etaSec = 0
        task.progress = 0.99
        task.updatedAt = new Date().toISOString()
        this.persistQueueState()
        this.emitProgress(task)

        const actualSha = await computeFileSha256(task.partPath, ctrl.ac.signal)
        task.actualSha256 = actualSha

        if (task.expectedSha256 && actualSha.toLowerCase() !== task.expectedSha256.toLowerCase()) {
          // 校验失败立即删除坏文件
          this.safeDeletePart(task.partPath)
          task.chunks = []
          task.downloadedBytes = 0
          task.progress = 0
          if (hashRetryCount < this.autoRetryOnHashMismatch) {
            hashRetryCount++
            continue
          }
          throw new DownloadEngineError(
            'SHA256_MISMATCH',
            `SHA-256 校验失败（文件 ${task.filename}）：期望 ${task.expectedSha256.slice(0, 12)}…，实际 ${actualSha.slice(0, 12)}…，已自动删除损坏文件`,
            {
              filename: task.filename,
              expectedSha256: task.expectedSha256,
              actualSha256: actualSha
            }
          )
        }

        // 5. 原子落盘替换 `.part` -> 目标文件
        renameSync(task.partPath, task.targetPath)
        const finalSize = statSync(task.targetPath).size
        task.totalBytes = finalSize
        task.downloadedBytes = finalSize
        task.progress = 1
        task.speedBytesPerSec = 0
        task.etaSec = 0
        task.state = 'completed'
        task.completedAt = new Date().toISOString()
        task.updatedAt = task.completedAt
        this.persistQueueState()
        this.emitProgress(task)
        if (this.onTaskCompleted) {
          await this.onTaskCompleted(this.cloneTask(task))
        }
        return this.cloneTask(task)
      }
    } catch (err) {
      const dlErr =
        err instanceof DownloadEngineError
          ? err
          : new DownloadEngineError('NETWORK_ERROR', err instanceof Error ? err.message : String(err))

      if (ctrl.reason === 'pause') {
        task.state = 'paused'
        task.speedBytesPerSec = 0
        task.etaSec = null
        task.errorCode = undefined
        task.errorMessage = undefined
        task.errorDetails = undefined
      } else if (ctrl.reason === 'cancel' || dlErr.code === 'CANCELLED') {
        this.safeDeletePart(task.partPath)
        task.state = 'cancelled'
        task.speedBytesPerSec = 0
        task.etaSec = null
        task.downloadedBytes = 0
        task.progress = 0
        task.chunks = []
        task.errorCode = 'CANCELLED'
        task.errorMessage = '下载已取消'
      } else {
        // SHA-256 失败已删坏文件；网络断流等错误保留 `.part` 和 `chunks` 以便重启/重试时断点续传！
        if (dlErr.code === 'SHA256_MISMATCH' || dlErr.code === 'HTML_RESPONSE' || dlErr.code === 'UNTRUSTED_URL') {
          this.safeDeletePart(task.partPath)
          task.chunks = []
          task.downloadedBytes = 0
          task.progress = 0
        }
        task.state = 'failed'
        task.speedBytesPerSec = 0
        task.etaSec = null
        task.errorCode = dlErr.code
        task.errorMessage = dlErr.message
        task.errorDetails = dlErr.details
      }

      task.updatedAt = new Date().toISOString()
      this.persistQueueState()
      this.emitProgress(task)
      if (task.state === 'failed' && this.onTaskFailed) {
        await this.onTaskFailed(this.cloneTask(task))
      }
      return this.cloneTask(task)
    } finally {
      this.active.delete(task.id)
      this.resolveTaskWaiters(task)
      this.pumpQueue()
    }
  }

  private assertSufficientDiskSpace(task: DownloadTask, targetDir: string): void {
    const disk = this.diskSpaceProvider(targetDir)
    let existingPartBytes = 0
    try {
      if (existsSync(task.partPath)) {
        existingPartBytes = statSync(task.partPath).size
      }
    } catch {
      existingPartBytes = 0
    }
    const remainingDownload = Math.max(0, task.totalBytes - Math.min(existingPartBytes, task.totalBytes))
    const requiredBytes = remainingDownload + (task.extraRequiredBytes || 0) + this.diskReserveBytes
    if (disk.availableBytes < requiredBytes) {
      throw new DownloadEngineError(
        'INSUFFICIENT_DISK_SPACE',
        `目标磁盘可用空间不足：需要 ${(requiredBytes / 1e9).toFixed(2)} GB，仅剩 ${(disk.availableBytes / 1e9).toFixed(2)} GB（目录：${disk.targetDir}）`,
        {
          requiredBytes,
          availableBytes: disk.availableBytes,
          targetDir: disk.targetDir
        }
      )
    }
  }

  private async probeRemote(
    url: string,
    baseHeaders: Record<string, string>,
    allowLocalhost: boolean,
    signal: AbortSignal
  ): Promise<RemoteProbeResult> {
    let headTotal = 0
    let headAcceptRanges = false
    let headContentType = ''
    let finalUrl = url

    try {
      const opened = await openHttpResponse({
        url,
        method: 'HEAD',
        headers: baseHeaders,
        network: this.network,
        allowLocalhost,
        signal,
        timeoutMs: 20_000
      })
      const status = opened.response.statusCode || 0
      finalUrl = opened.finalUrl
      headContentType = String(opened.response.headers['content-type'] || '').toLowerCase()
      const cl = Number(opened.response.headers['content-length'] || 0)
      const ar = String(opened.response.headers['accept-ranges'] || '').toLowerCase()
      opened.response.resume()
      opened.destroy()

      if (status >= 200 && status < 300) {
        headTotal = Number.isFinite(cl) && cl > 0 ? cl : 0
        headAcceptRanges = ar.includes('bytes')
        if (headTotal > 0 && headAcceptRanges) {
          return {
            totalBytes: headTotal,
            supportsRange: true,
            finalUrl,
            contentType: headContentType
          }
        }
        if (headTotal > 0 && ar === 'none') {
          return {
            totalBytes: headTotal,
            supportsRange: false,
            finalUrl,
            contentType: headContentType
          }
        }
      } else if (status !== 405 && status !== 501 && status !== 403) {
        throw new DownloadEngineError('HTTP_ERROR', `HEAD 请求失败: HTTP ${status} (${finalUrl})`, {
          status,
          url: finalUrl
        })
      }
    } catch (err) {
      if (err instanceof DownloadEngineError && (err.code === 'CANCELLED' || err.code === 'UNTRUSTED_URL' || err.code === 'HTTP_ERROR')) {
        throw err
      }
      // HEAD 不支持或失败时继续尝试 1 字节 Range 探测
    }

    // 二次探测：GET Range: bytes=0-0（兼容禁用 HEAD 的 CDN/HF 节点）
    const rangeOpen = await openHttpResponse({
      url,
      method: 'GET',
      headers: { ...baseHeaders, Range: 'bytes=0-0' },
      network: this.network,
      allowLocalhost,
      signal,
      timeoutMs: 20_000
    })
    const status = rangeOpen.response.statusCode || 0
    finalUrl = rangeOpen.finalUrl
    const contentType = String(rangeOpen.response.headers['content-type'] || '').toLowerCase()
    const contentRange = rangeOpen.response.headers['content-range']
    const contentLength = Number(rangeOpen.response.headers['content-length'] || 0)
    rangeOpen.response.resume()
    rangeOpen.destroy()

    if (status === 206) {
      const total = parseTotalFromContentRange(typeof contentRange === 'string' ? contentRange : undefined) || headTotal
      return {
        totalBytes: total,
        supportsRange: total > 0,
        finalUrl,
        contentType
      }
    }
    if (status >= 200 && status < 300) {
      return {
        totalBytes: Number.isFinite(contentLength) && contentLength > 0 ? contentLength : headTotal,
        supportsRange: false,
        finalUrl,
        contentType
      }
    }
    throw new DownloadEngineError('HTTP_ERROR', `文件探测失败: HTTP ${status} (${finalUrl})`, {
      status,
      url: finalUrl
    })
  }

  private async downloadChunkedRange(
    task: DownloadTask,
    ctrl: ActiveTaskControl,
    baseHeaders: Record<string, string>,
    allowLocalhost: boolean
  ): Promise<void> {
    const partExists = existsSync(task.partPath)
    let canReuseChunks = false
    if (partExists && task.chunks.length > 0) {
      const lastChunk = task.chunks[task.chunks.length - 1]
      const expectedEnd = task.totalBytes - 1
      const partStat = statSync(task.partPath)
      if (lastChunk.end === expectedEnd && partStat.size <= task.totalBytes) {
        canReuseChunks = true
      }
    }

    if (!canReuseChunks) {
      task.chunks = buildChunkPlan(
        task.totalBytes,
        Math.max(1, this.network.chunkConcurrency),
        this.network.chunkSizeBytes
      )
      task.downloadedBytes = 0
      this.safeDeletePart(task.partPath)
    } else {
      // 重算已完成字节总和，确保与分块状态严格一致
      task.downloadedBytes = task.chunks.reduce((sum, c) => sum + c.downloaded, 0)
    }

    this.persistQueueState()
    const fh: FileHandle = await openFileHandle(task.partPath, partExists && canReuseChunks ? 'r+' : 'w+')
    let fallbackToSingleStream = false

    try {
      const pendingChunks = task.chunks.filter((c) => !c.done && c.start + c.downloaded <= c.end)
      const concurrency = Math.max(1, Math.min(this.network.chunkConcurrency, pendingChunks.length || 1))
      let cursor = 0
      let firstError: Error | null = null

      const worker = async (): Promise<void> => {
        while (!firstError && !fallbackToSingleStream) {
          if (ctrl.ac.signal.aborted) return
          const myIdx = cursor++
          if (myIdx >= pendingChunks.length) return
          const chunk = pendingChunks[myIdx]
          try {
            let okRange = true
            for (let attempt = 0; ; attempt++) {
              try {
                okRange = await this.fetchOneChunk(task, chunk, fh, ctrl, baseHeaders, allowLocalhost)
                break
              } catch (chunkErr) {
                if (attempt >= this.maxTransientRetries || !isRetryableDownloadError(chunkErr, ctrl.ac.signal)) {
                  throw chunkErr
                }
                const delay = TRANSIENT_RETRY_DELAYS_MS[Math.min(attempt, TRANSIENT_RETRY_DELAYS_MS.length - 1)]
                await sleepWithAbort(delay, ctrl.ac.signal)
              }
            }
            if (!okRange) {
              fallbackToSingleStream = true
              return
            }
          } catch (err) {
            if (!firstError) {
              firstError = err instanceof Error ? err : new Error(String(err))
            }
            return
          }
        }
      }

      await Promise.all(Array.from({ length: concurrency }, () => worker()))
      try {
        await fh.sync()
      } catch {
        // 忽略个别文件系统不支持 fsync
      }

      if (fallbackToSingleStream) {
        await fh.close()
        task.supportsRange = false
        task.chunks = []
        task.downloadedBytes = 0
        this.safeDeletePart(task.partPath)
        await this.downloadSingleStream(task, ctrl, baseHeaders, allowLocalhost)
        return
      }

      if (firstError) {
        throw firstError
      }
    } finally {
      try {
        await fh.close()
      } catch {
        // 已关闭时忽略
      }
      this.persistQueueState()
    }
  }

  private async fetchOneChunk(
    task: DownloadTask,
    chunk: DownloadChunkRange,
    fh: FileHandle,
    ctrl: ActiveTaskControl,
    baseHeaders: Record<string, string>,
    allowLocalhost: boolean
  ): Promise<boolean> {
    const reqStart = chunk.start + chunk.downloaded
    if (reqStart > chunk.end) {
      chunk.done = true
      return true
    }

    const opened = await openHttpResponse({
      url: task.url,
      method: 'GET',
      headers: {
        ...baseHeaders,
        Range: `bytes=${reqStart}-${chunk.end}`
      },
      network: this.network,
      allowLocalhost,
      signal: ctrl.ac.signal,
      timeoutMs: 45_000
    })

    const res = opened.response
    const status = res.statusCode || 0
    const contentType = String(res.headers['content-type'] || '').toLowerCase()
    if (contentType.includes('text/html')) {
      res.resume()
      opened.destroy()
      throw new DownloadEngineError('HTML_RESPONSE', `分块响应异常返回 HTML (${opened.finalUrl})`)
    }
    if (status === 200) {
      // 服务器实际忽略了 Range，通知上层降级为单流
      res.resume()
      opened.destroy()
      return false
    }
    if (status !== 206) {
      res.resume()
      opened.destroy()
      throw new DownloadEngineError('HTTP_ERROR', `分块下载失败: HTTP ${status} (bytes=${reqStart}-${chunk.end})`, {
        status,
        chunkIndex: chunk.index
      })
    }

    const expectedChunkRemaining = chunk.end - reqStart + 1
    let writtenInThisCall = 0

    try {
      for await (const raw of res) {
        if (ctrl.ac.signal.aborted) {
          opened.destroy()
          throw new DownloadEngineError('CANCELLED', '下载已中断')
        }
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
        if (buf.byteLength === 0) continue

        await this.limiter.consume(buf.byteLength, ctrl.ac.signal)

        const allowedBytes = Math.min(buf.byteLength, expectedChunkRemaining - writtenInThisCall)
        if (allowedBytes <= 0) break

        const writePos = chunk.start + chunk.downloaded
        await fh.write(buf, 0, allowedBytes, writePos)
        chunk.downloaded += allowedBytes
        writtenInThisCall += allowedBytes
        task.downloadedBytes += allowedBytes
        this.recordProgressTick(task, ctrl)
      }
    } catch (err) {
      opened.destroy()
      if (err instanceof DownloadEngineError) throw err
      if (ctrl.ac.signal.aborted) {
        throw new DownloadEngineError('CANCELLED', '下载已中断')
      }
      throw new DownloadEngineError('NETWORK_ERROR', `分块 ${chunk.index} 流式读取中断: ${err instanceof Error ? err.message : String(err)}`)
    }

    if (chunk.start + chunk.downloaded <= chunk.end) {
      throw new DownloadEngineError(
        'NETWORK_ERROR',
        `分块 ${chunk.index} 未完整接收（已写入 ${chunk.downloaded}/${chunk.end - chunk.start + 1} 字节，连接提前关闭）`
      )
    }

    chunk.done = true
    this.persistQueueState()
    return true
  }

  private async downloadSingleStream(
    task: DownloadTask,
    ctrl: ActiveTaskControl,
    baseHeaders: Record<string, string>,
    allowLocalhost: boolean
  ): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.downloadSingleStreamOnce(task, ctrl, baseHeaders, allowLocalhost)
        return
      } catch (err) {
        if (attempt >= this.maxTransientRetries || !isRetryableDownloadError(err, ctrl.ac.signal)) {
          throw err
        }
        const delay = TRANSIENT_RETRY_DELAYS_MS[Math.min(attempt, TRANSIENT_RETRY_DELAYS_MS.length - 1)]
        await sleepWithAbort(delay, ctrl.ac.signal)
      }
    }
  }

  private async downloadSingleStreamOnce(
    task: DownloadTask,
    ctrl: ActiveTaskControl,
    baseHeaders: Record<string, string>,
    allowLocalhost: boolean
  ): Promise<void> {
    let resumeOffset = 0
    if (task.supportsRange && existsSync(task.partPath)) {
      const existingSize = statSync(task.partPath).size
      if (existingSize > 0 && (task.totalBytes <= 0 || existingSize < task.totalBytes)) {
        resumeOffset = existingSize
      } else if (task.totalBytes > 0 && existingSize === task.totalBytes) {
        task.downloadedBytes = existingSize
        return
      }
    }

    const reqHeaders: Record<string, string> = { ...baseHeaders }
    if (resumeOffset > 0) {
      reqHeaders.Range = `bytes=${resumeOffset}-`
    }

    const opened = await openHttpResponse({
      url: task.url,
      method: 'GET',
      headers: reqHeaders,
      network: this.network,
      allowLocalhost,
      signal: ctrl.ac.signal,
      timeoutMs: 45_000
    })

    const res = opened.response
    const status = res.statusCode || 0
    const contentType = String(res.headers['content-type'] || '').toLowerCase()
    if (contentType.includes('text/html')) {
      res.resume()
      opened.destroy()
      throw new DownloadEngineError('HTML_RESPONSE', `下载响应异常返回 HTML (${opened.finalUrl})`)
    }

    const appendMode = resumeOffset > 0 && status === 206
    if (status === 416 && resumeOffset > 0) {
      res.resume()
      opened.destroy()
      if (task.totalBytes > 0 && resumeOffset === task.totalBytes) {
        task.downloadedBytes = resumeOffset
        return
      }
      // 远端文件已变化或本地 .part 越界，清理后归零重下一次
      this.safeDeletePart(task.partPath)
      task.downloadedBytes = 0
      task.progress = 0
      task.chunks = []
      await this.downloadSingleStreamOnce(task, ctrl, baseHeaders, allowLocalhost)
      return
    }
    if (status !== 200 && status !== 206) {
      res.resume()
      opened.destroy()
      throw new DownloadEngineError('HTTP_ERROR', `下载失败: HTTP ${status} (${opened.finalUrl})`, {
        status,
        url: opened.finalUrl
      })
    }

    if (!appendMode) {
      resumeOffset = 0
    }
    const headerLen = Number(res.headers['content-length'] || 0)
    if (appendMode) {
      const totalFromRange = parseTotalFromContentRange(
        typeof res.headers['content-range'] === 'string' ? res.headers['content-range'] : undefined
      )
      if (totalFromRange > 0) task.totalBytes = totalFromRange
      else if (headerLen > 0) task.totalBytes = resumeOffset + headerLen
    } else if (headerLen > 0) {
      task.totalBytes = headerLen
    }

    task.downloadedBytes = resumeOffset
    const out = createWriteStream(task.partPath, { flags: appendMode ? 'a' : 'w' })
    let streamError: Error | null = null
    out.on('error', (e) => {
      if (!streamError) streamError = e instanceof Error ? e : new Error(String(e))
    })

    try {
      for await (const raw of res) {
        if (streamError) throw streamError
        if (ctrl.ac.signal.aborted) {
          opened.destroy()
          throw new DownloadEngineError('CANCELLED', '下载已中断')
        }
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
        if (buf.byteLength === 0) continue

        await this.limiter.consume(buf.byteLength, ctrl.ac.signal)

        if (!out.write(buf)) {
          await new Promise<void>((resolveDrain, rejectDrain) => {
            const cleanup = (): void => {
              out.off('drain', onDrain)
              out.off('error', onErr)
              out.off('close', onClose)
            }
            const onDrain = (): void => {
              cleanup()
              resolveDrain()
            }
            const onErr = (err: Error): void => {
              cleanup()
              rejectDrain(err)
            }
            const onClose = (): void => {
              cleanup()
              rejectDrain(streamError || new Error('输出文件流异常关闭'))
            }
            out.once('drain', onDrain)
            out.once('error', onErr)
            out.once('close', onClose)
          })
        }

        task.downloadedBytes += buf.byteLength
        this.recordProgressTick(task, ctrl)
      }
    } catch (err) {
      opened.destroy()
      out.destroy()
      if (err instanceof DownloadEngineError) throw err
      if (ctrl.ac.signal.aborted) {
        throw new DownloadEngineError('CANCELLED', '下载已中断')
      }
      throw new DownloadEngineError('NETWORK_ERROR', `单流下载中断: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      if (!out.destroyed) {
        await new Promise<void>((resolveEnd) => {
          out.once('finish', () => resolveEnd())
          out.once('error', () => resolveEnd())
          out.once('close', () => resolveEnd())
          out.end()
        })
      }
    }

    if (streamError) {
      throw new DownloadEngineError('IO_ERROR', `写入临时文件失败: ${(streamError as Error).message}`)
    }
    if (task.totalBytes > 0 && task.downloadedBytes < task.totalBytes) {
      throw new DownloadEngineError(
        'NETWORK_ERROR',
        `下载未完成即断开连接（已收到 ${task.downloadedBytes}/${task.totalBytes} 字节）`
      )
    }
    if (task.downloadedBytes <= 0) {
      throw new DownloadEngineError('NETWORK_ERROR', '下载得到空文件')
    }
  }

  private recordProgressTick(task: DownloadTask, ctrl: ActiveTaskControl): void {
    const now = Date.now()
    ctrl.speedSamples.push({ ts: now, bytes: task.downloadedBytes })
    // 保留最近 2.5 秒滑动窗口计算平滑实时速度
    while (ctrl.speedSamples.length > 2 && now - ctrl.speedSamples[0].ts > 2500) {
      ctrl.speedSamples.shift()
    }
    const oldest = ctrl.speedSamples[0]
    const dtSec = Math.max(0.05, (now - oldest.ts) / 1000)
    const speed = Math.max(0, Math.round((task.downloadedBytes - oldest.bytes) / dtSec))

    task.speedBytesPerSec = speed
    if (task.totalBytes > 0) {
      task.progress = Math.min(0.99, task.downloadedBytes / task.totalBytes)
      const rem = Math.max(0, task.totalBytes - task.downloadedBytes)
      task.etaSec = speed > 0 ? Math.ceil(rem / speed) : null
    } else {
      task.progress = 0.5
      task.etaSec = null
    }
    task.updatedAt = new Date(now).toISOString()

    if (now - ctrl.lastProgressEmitMs >= 100) {
      ctrl.lastProgressEmitMs = now
      this.emitProgress(task)
    }
    if (now - ctrl.lastPersistMs >= 1000) {
      ctrl.lastPersistMs = now
      this.persistQueueState()
    }
  }
}
