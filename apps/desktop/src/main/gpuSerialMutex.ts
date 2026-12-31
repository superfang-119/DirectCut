// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { GpuLockEntry, GpuLockSnapshot } from '../shared/agentCrewTypes'
import { isCanvasCliImageModel } from '../shared/imageLibraryModel.ts'

/**
 * Full whitelist of local GPU-intensive MCP tools guarded by GpuSerialMutex.
 * Includes Studio inference, DirectML ONNX operators, local TTS, and NVENC/AV1 export.
 */
export const LOCAL_GPU_HEAVY_TOOLS: ReadonlySet<string> = new Set([
  // Studio / Tela local inference
  'generate_asset_image',
  'edit_image',
  'inpaint_image',
  'render_shot_draft',
  'refine_shot',
  'batch_render_shots',
  'apply_lip_sync',
  'upscale_shot',
  'upscale_media',
  'render_3d_views',
  'generate_speech',
  'timeline_generative_edit',
  'manage_music_studio',
  'manage_voice_studio',
  'build_mv_pipeline',
  'forensic_qa_repair',
  'manage_extras_studio',
  // DirectML / ONNX heavy operators
  'separate_vocals',
  'interactive_matte',
  'enhance_and_stabilize',
  'transcribe_media',
  // Hardware encoder export
  'export',
  'manage_delivery_pack'
])

/**
 * Returns true only when a tool call will occupy local GPU VRAM/compute.
 * Read-only / dry-run / planning actions and explicit remote providers are exempt.
 */
export function shouldAcquireLocalGpuLock(
  toolName: string,
  args: Record<string, unknown> = {}
): boolean {
  if (!LOCAL_GPU_HEAVY_TOOLS.has(toolName)) return false

  if (args.dryRun === true || args.dry_run === true || args.planOnly === true || args.plan_only === true) return false
  if (toolName === 'generate_asset_image' && typeof args.model === 'string' && isCanvasCliImageModel(args.model)) return false
  const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : ''
  if (
    toolName === 'manage_music_studio' &&
    (action === 'status' ||
      action === 'configure' ||
      action === 'list_loras' ||
      action === 'compile_style' ||
      action === 'abc_inspect' ||
      action === 'abc_compare' ||
      action === 'abc_strip_chords' ||
      action === 'abc_compile' ||
      action === 'abc_instrumentalize' ||
      action === 'engine_pause' ||
      action === 'slice_vocals_for_shots' ||
      action === 'refine_lrc_vad' ||
      action === 'list_music_engines' ||
      action === 'install_music_recipe' ||
      action === 'music_pair_unload' ||
      action === 'write_song' ||
      action === 'list_library' ||
      action === 'save_library_item' ||
      action === 'delete_library_item')
  ) {
    return false
  }
  if (
    toolName === 'manage_voice_studio' &&
    (action === 'status' ||
      action === 'configure' ||
      action === 'unload' ||
      action === 'analyze_voice_qc' ||
      action === 'bind_bible_voice' ||
      action === 'apply_scene_reverb')
  ) {
    return false
  }
  if (
    toolName === 'build_mv_pipeline' &&
    (action === 'status' || action === 'plan_storyboard' || action === 'assemble_beat_cut')
  ) {
    return false
  }
  if (
    toolName === 'forensic_qa_repair' &&
    (action === 'status' || action === 'audit_media' || action === 'audit_project_shots')
  ) {
    return false
  }
  if (
    toolName === 'manage_extras_studio' &&
    (action === 'status' ||
      action === 'list_presets' ||
      action === 'compile_prompt' ||
      action === 'crop_cells' ||
      action === 'patch_cell' ||
      action === 'downscale_sheet' ||
      action === 'dispatch_to_shot')
  ) {
    return false
  }
  if (toolName === 'manage_delivery_pack' && action !== 'export_dual_versions') {
    return false
  }
  if (
    action === 'plan' ||
    action === 'status' ||
    action === 'presets' ||
    action === 'list' ||
    action === 'list_ops' ||
    action === 'apply_take'
  ) {
    return false
  }

  // Exempt explicit remote providers (v2.1.0 #136 manage_providers) from local single-GPU mutex
  const rawProvider = args.providerId ?? args.provider_id
  if (typeof rawProvider === 'string') {
    const pv = rawProvider.trim().toLowerCase()
    if (pv && pv !== 'local' && pv !== 'tela' && pv !== 'auto') {
      return false
    }
  }
  return true
}

/**
 * Determines whether a Studio render tool may have enqueued async background jobs
 * into C++ RenderJobQueue and therefore must keep holding GpuSerialMutex until idle.
 */
export function shouldTrailNativeRenderQueue(
  toolName: string,
  args: Record<string, unknown> = {}
): boolean {
  if (toolName === 'batch_render_shots') {
    return args.wait !== true && args.dryRun !== true && args.dry_run !== true
  }
  if (
    toolName === 'render_shot_draft' ||
    toolName === 'refine_shot' ||
    toolName === 'upscale_shot' ||
    toolName === 'upscale_media' ||
    toolName === 'generate_asset_image' ||
    toolName === 'apply_lip_sync'
  ) {
    return args.async === true
  }
  return false
}

export interface AcquireGpuLockOptions {
  holder: string
  tool: string
  deskId?: string
  signal?: AbortSignal
  timeoutMs?: number
}

interface InternalWaiter {
  entry: GpuLockEntry
  resolve: (release: () => void) => void
  reject: (err: Error) => void
  cleanupAbort?: () => void
}

const DEFAULT_TIMEOUT_MS = 1_800_000
const DEFAULT_FILE_LOCK_POLL_MS = 220

function resolveDefaultGpuLockFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.DIRECTCUT_GPU_LOCK_FILE?.trim()
  if (raw) {
    const low = raw.toLowerCase()
    if (low === 'none' || low === 'off' || low === 'disabled') return ''
    return resolve(raw)
  }
  const telaIso = (env.DIRECTCUT_TELA_CONFIG_PATH || '').trim().toLowerCase()
  if (telaIso === 'none' || telaIso === 'off' || telaIso === 'disabled') {
    return ''
  }
  return join(homedir(), '.directcut', 'gpu_serial.lock')
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code
    return code === 'EPERM'
  }
}

function parseLockFileOwnerPid(lockPath: string): { holder: string; pid: number; timestampMs: number } | null {
  try {
    const raw = readFileSync(lockPath, 'utf-8').trim()
    if (!raw) return null
    if (raw.startsWith('{')) {
      const obj = JSON.parse(raw) as Record<string, unknown>
      const pid = typeof obj.pid === 'number' ? obj.pid : Number.parseInt(String(obj.pid ?? ''), 10)
      const ts = typeof obj.acquiredAt === 'number' ? obj.acquiredAt : Number.parseFloat(String(obj.timestampMs ?? '0'))
      return {
        holder: typeof obj.holder === 'string' ? obj.holder : '',
        pid: Number.isFinite(pid) ? pid : -1,
        timestampMs: Number.isFinite(ts) ? (ts < 1e12 ? ts * 1000 : ts) : 0
      }
    }
    const parts = raw.split('|')
    if (parts.length < 2) return null
    const pid = Number.parseInt(parts[1], 10)
    const ts = parts.length >= 4 ? Number.parseFloat(parts[3]) : Number.parseFloat(parts[2] || '0')
    return {
      holder: parts[0] || '',
      pid: Number.isFinite(pid) ? pid : -1,
      timestampMs: Number.isFinite(ts) ? (ts < 1e12 ? ts * 1000 : ts) : 0
    }
  } catch {
    return null
  }
}

export interface GpuSerialMutexOptions {
  concurrency?: number
  lockFilePath?: string | null
  fileLockPollMs?: number
}

export class GpuSerialMutex {
  readonly concurrency: number
  readonly lockFilePath: string
  private readonly fileLockPollMs: number
  private activeMap = new Map<string, GpuLockEntry>()
  private waiters: InternalWaiter[] = []
  private seq = 0
  private listeners = new Set<(snap: GpuLockSnapshot) => void>()

  constructor(concurrencyOrOpts?: number | GpuSerialMutexOptions, extraOpts?: Omit<GpuSerialMutexOptions, 'concurrency'>) {
    const opts: GpuSerialMutexOptions =
      typeof concurrencyOrOpts === 'number'
        ? { concurrency: concurrencyOrOpts, ...(extraOpts || {}) }
        : concurrencyOrOpts || {}
    const envRaw = Number.parseInt(process.env.DIRECTCUT_GPU_CONCURRENCY || '1', 10)
    const fallback = Number.isFinite(envRaw) && envRaw >= 1 ? envRaw : 1
    this.concurrency =
      typeof opts.concurrency === 'number' && Number.isFinite(opts.concurrency) && opts.concurrency >= 1
        ? Math.floor(opts.concurrency)
        : fallback
    this.lockFilePath =
      opts.lockFilePath === null || opts.lockFilePath === ''
        ? ''
        : typeof opts.lockFilePath === 'string'
          ? resolve(opts.lockFilePath)
          : resolveDefaultGpuLockFilePath()
    this.fileLockPollMs = Math.max(25, opts.fileLockPollMs ?? DEFAULT_FILE_LOCK_POLL_MS)
  }

  getSnapshot(): GpuLockSnapshot {
    return {
      concurrency: this.concurrency,
      active: Array.from(this.activeMap.values()).map((e) => ({ ...e })),
      queued: this.waiters.map((w) => ({ ...w.entry })),
      ...(this.lockFilePath ? { lockFilePath: this.lockFilePath } : {})
    }
  }

  onChange(listener: (snap: GpuLockSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    if (this.listeners.size === 0) return
    const snap = this.getSnapshot()
    for (const fn of this.listeners) {
      try {
        fn(snap)
      } catch {
        // never break mutex scheduling on subscriber error
      }
    }
  }

  cancelQueued(ticketId: string): boolean {
    const idx = this.waiters.findIndex((w) => w.entry.ticketId === ticketId)
    if (idx < 0) return false
    const [waiter] = this.waiters.splice(idx, 1)
    waiter.cleanupAbort?.()
    waiter.reject(new Error('GPU_LOCK_CANCELLED'))
    this.emit()
    return true
  }

  private createRelease(ticketId: string, timeoutMs: number): () => void {
    let released = false
    const watchdog = setTimeout(() => {
      if (!released) {
        release()
      }
    }, Math.max(100, timeoutMs))
    if (typeof watchdog.unref === 'function') watchdog.unref()

    const release = (): void => {
      if (released) return
      released = true
      clearTimeout(watchdog)
      this.activeMap.delete(ticketId)
      this.pump()
      this.emit()
    }
    return release
  }

  private pump(): void {
    while (this.activeMap.size < this.concurrency && this.waiters.length > 0) {
      const next = this.waiters.shift()!
      next.cleanupAbort?.()
      const activeEntry: GpuLockEntry = {
        ...next.entry,
        acquiredAt: Date.now()
      }
      this.activeMap.set(activeEntry.ticketId, activeEntry)
      next.resolve(this.createRelease(activeEntry.ticketId, DEFAULT_TIMEOUT_MS))
    }
  }

  private async acquireCrossProcessLockFile(
    entry: GpuLockEntry,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<() => void> {
    if (!this.lockFilePath || this.concurrency > 1) return () => {}
    const lockPath = this.lockFilePath
    const deadline = Date.now() + timeoutMs
    mkdirSync(dirname(lockPath), { recursive: true })

    while (true) {
      if (signal?.aborted) throw new Error('GPU_LOCK_CANCELLED')
      try {
        const fd = openSync(lockPath, 'wx')
        try {
          const payload = `${entry.holder}|${process.pid}|${entry.tool}|${Date.now()}\n`
          writeSync(fd, payload)
        } finally {
          closeSync(fd)
        }
        let cleaned = false
        return () => {
          if (cleaned) return
          cleaned = true
          try {
            const owner = parseLockFileOwnerPid(lockPath)
            if (!owner || owner.pid === process.pid) {
              unlinkSync(lockPath)
            }
          } catch {
            // ignore already removed
          }
        }
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code
        if (code !== 'EEXIST') {
          return () => {}
        }
        // Check for stale PID lock left behind by a crashed external process
        const owner = parseLockFileOwnerPid(lockPath)
        if (owner && owner.pid > 0 && owner.pid !== process.pid && !isProcessAlive(owner.pid)) {
          try {
            if (existsSync(lockPath)) unlinkSync(lockPath)
            continue
          } catch {
            // race with another contender; retry on next tick
          }
        }
        if (Date.now() >= deadline) {
          throw new Error(`GPU_FILE_LOCK_TIMEOUT: cross-process lock held at ${lockPath}`)
        }
        await new Promise<void>((resolveTick, rejectTick) => {
          const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolveTick()
          }, this.fileLockPollMs)
          const onAbort = (): void => {
            clearTimeout(timer)
            rejectTick(new Error('GPU_LOCK_CANCELLED'))
          }
          signal?.addEventListener('abort', onAbort, { once: true })
        })
      }
    }
  }

  acquire(opts: AcquireGpuLockOptions): Promise<() => void> {
    if (opts.signal?.aborted) {
      return Promise.reject(new Error('GPU_LOCK_CANCELLED'))
    }
    const ticketId = `gpu_${++this.seq}_${Date.now().toString(36)}`
    const timeoutMs = typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_TIMEOUT_MS
    const entry: GpuLockEntry = {
      ticketId,
      holder: opts.holder || 'Agent',
      deskId: opts.deskId,
      tool: opts.tool,
      enqueuedAt: Date.now()
    }

    const wrapWithFileLock = async (memRelease: () => void): Promise<() => void> => {
      if (!this.lockFilePath || this.concurrency > 1) return memRelease
      try {
        const fileRelease = await this.acquireCrossProcessLockFile(entry, timeoutMs, opts.signal)
        let done = false
        return () => {
          if (done) return
          done = true
          fileRelease()
          memRelease()
        }
      } catch (err) {
        memRelease()
        throw err
      }
    }

    if (this.activeMap.size < this.concurrency && this.waiters.length === 0) {
      const activeEntry: GpuLockEntry = { ...entry, acquiredAt: Date.now() }
      this.activeMap.set(ticketId, activeEntry)
      this.emit()
      return wrapWithFileLock(this.createRelease(ticketId, timeoutMs))
    }

    return new Promise<() => void>((resolve, reject) => {
      const waiter: InternalWaiter = {
        entry,
        resolve: (memRelease) => {
          void wrapWithFileLock(memRelease).then(resolve, reject)
        },
        reject
      }
      if (opts.signal) {
        const onAbort = (): void => {
          this.cancelQueued(ticketId)
        }
        opts.signal.addEventListener('abort', onAbort, { once: true })
        waiter.cleanupAbort = () => {
          opts.signal?.removeEventListener('abort', onAbort)
        }
      }
      this.waiters.push(waiter)
      this.emit()
    })
  }

  async runExclusive<T>(opts: AcquireGpuLockOptions, task: () => Promise<T>): Promise<T> {
    const release = await this.acquire(opts)
    try {
      return await task()
    } finally {
      release()
    }
  }
}

/**
 * Waits until C++ RenderJobQueue reports zero running/queued jobs when an async
 * Studio render tool finishes its initial HTTP enqueue handshake.
 */
export async function waitForNativeRenderIdleIfNeeded(
  toolName: string,
  args: Record<string, unknown>,
  resultObj: Record<string, unknown> | null,
  pollQueueFn: () => Promise<{ jobs?: Array<{ status?: string }> } | null>,
  opts?: { pollIntervalMs?: number; maxWaitMs?: number; signal?: AbortSignal }
): Promise<void> {
  if (!shouldTrailNativeRenderQueue(toolName, args)) return
  if (!resultObj || resultObj.ok === false || resultObj.isError === true) return

  const pollIntervalMs = Math.max(20, opts?.pollIntervalMs ?? 250)
  const maxWaitMs = Math.max(100, opts?.maxWaitMs ?? 1_800_000)
  const deadline = Date.now() + maxWaitMs

  while (Date.now() < deadline) {
    if (opts?.signal?.aborted) return
    const q = await pollQueueFn().catch(() => null)
    const jobs = Array.isArray(q?.jobs) ? q!.jobs : []
    const busy = jobs.some((j) => j?.status === 'running' || j?.status === 'queued')
    if (!busy) return
    await new Promise<void>((r) => {
      setTimeout(r, pollIntervalMs)
    })
  }
}

let sharedGpuMutex: GpuSerialMutex | null = null

export function getSharedGpuSerialMutex(): GpuSerialMutex {
  if (!sharedGpuMutex) {
    sharedGpuMutex = new GpuSerialMutex()
  }
  return sharedGpuMutex
}
