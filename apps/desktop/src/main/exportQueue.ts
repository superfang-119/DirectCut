import { randomUUID } from 'crypto'
import { shell } from 'electron'
import { basename } from 'path'
import { getNativeAddon } from './nativeBridge'

export type ExportJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface ExportQueueJob {
  jobId: string
  filename: string
  outputPath: string
  format: 'mp4' | 'mov' | 'wav'
  codec: string
  width: number
  height: number
  status: ExportJobStatus
  progress: number
  stage: string
  etaSec?: number
  encoder?: string
  loudnessLufs?: number
  measuredLufs?: number
  truePeakDbtp?: number
  bytes?: number
  error?: string
  createdAt: number
  finishedAt?: number
}

interface QueuedPayload {
  jobId: string
  roomJson: string
  nativeOpts: Record<string, unknown>
}

export class DesktopExportQueue {
  private jobs: ExportQueueJob[] = []
  private payloads = new Map<string, QueuedPayload>()
  private runningJobId: string | null = null
  private cancelledIds = new Set<string>()
  private lastEmitTs = 0

  constructor(private readonly onQueueUpdated: (jobs: ExportQueueJob[]) => void) {}

  getSnapshot(): ExportQueueJob[] {
    return this.jobs.map((j) => ({ ...j }))
  }

  private emit(force = false): void {
    const now = Date.now()
    if (!force && now - this.lastEmitTs < 100) return
    this.lastEmitTs = now
    this.onQueueUpdated(this.getSnapshot())
  }

  enqueue(
    roomJson: string,
    nativeOpts: Record<string, unknown>,
    meta: {
      outputPath: string
      format: 'mp4' | 'mov' | 'wav'
      codec: string
      width: number
      height: number
    }
  ): ExportQueueJob {
    const jobId = randomUUID()
    const job: ExportQueueJob = {
      jobId,
      filename: basename(meta.outputPath) || `export.${meta.format}`,
      outputPath: meta.outputPath,
      format: meta.format,
      codec: meta.codec,
      width: meta.width,
      height: meta.height,
      status: 'queued',
      progress: 0,
      stage: 'queued',
      createdAt: Date.now()
    }
    this.jobs.unshift(job)
    if (this.jobs.length > 20) {
      // Keep active/queued jobs and drop oldest finished records
      const active = this.jobs.filter((j) => j.status === 'queued' || j.status === 'running')
      const finished = this.jobs.filter((j) => j.status !== 'queued' && j.status !== 'running').slice(0, 12)
      this.jobs = [...active, ...finished]
    }
    this.payloads.set(jobId, { jobId, roomJson, nativeOpts })
    this.emit(true)
    this.pump()
    return { ...job }
  }

  cancel(jobId: string): boolean {
    const job = this.jobs.find((j) => j.jobId === jobId)
    if (!job) return false
    if (job.status === 'queued') {
      this.cancelledIds.add(jobId)
      this.payloads.delete(jobId)
      job.status = 'cancelled'
      job.stage = 'cancelled'
      job.finishedAt = Date.now()
      this.emit(true)
      return true
    }
    if (job.status === 'running') {
      this.cancelledIds.add(jobId)
      const addon = getNativeAddon()
      const canceledNative = Boolean(addon?.cancelExport?.(jobId))
      job.stage = 'cancelling'
      this.emit(true)
      return canceledNative || true
    }
    return false
  }

  clearFinished(): ExportQueueJob[] {
    this.jobs = this.jobs.filter((j) => j.status === 'queued' || j.status === 'running')
    this.emit(true)
    return this.getSnapshot()
  }

  showInFolder(filePath: string): boolean {
    if (!filePath || typeof filePath !== 'string') return false
    try {
      shell.showItemInFolder(filePath)
      return true
    } catch {
      return false
    }
  }

  hasActiveExports(): boolean {
    return this.jobs.some((j) => j.status === 'queued' || j.status === 'running')
  }

  private pump(): void {
    if (this.runningJobId) return
    // Run oldest queued job first (FIFO)
    const next = [...this.jobs].reverse().find((j) => j.status === 'queued')
    if (!next) return
    const payload = this.payloads.get(next.jobId)
    if (!payload) {
      next.status = 'failed'
      next.error = 'Missing export payload'
      next.finishedAt = Date.now()
      this.emit(true)
      this.pump()
      return
    }
    this.payloads.delete(next.jobId)
    this.runningJobId = next.jobId
    void this.runJob(next, payload)
  }

  private async runJob(job: ExportQueueJob, payload: QueuedPayload): Promise<void> {
    const addon = getNativeAddon()
    if (!addon) {
      job.status = 'failed'
      job.error = 'Native addon not loaded'
      job.finishedAt = Date.now()
      this.runningJobId = null
      this.emit(true)
      this.pump()
      return
    }

    job.status = 'running'
    job.progress = 0.01
    job.stage = 'preparing'
    const startedAt = Date.now()
    this.emit(true)

    try {
      if (addon.exportProjectWithProgress) {
        const optsPayload = JSON.stringify({
          ...payload.nativeOpts,
          jobId: job.jobId,
          roomJson: payload.roomJson
        })
        const res = await addon.exportProjectWithProgress(optsPayload, (ev) => {
          if (job.status !== 'running') return
          const p = Math.max(0, Math.min(1, Number.isFinite(ev.progress) ? ev.progress : job.progress))
          job.progress = p
          if (ev.stage) job.stage = ev.stage
          if (typeof ev.etaSec === 'number' && Number.isFinite(ev.etaSec) && ev.etaSec >= 0) {
            job.etaSec = ev.etaSec
          } else if (p > 0.03 && p < 0.995) {
            const elapsedSec = (Date.now() - startedAt) / 1000
            job.etaSec = Math.max(0, (elapsedSec / p) * (1 - p))
          }
          this.emit(false)
        })

        if (res.cancelled || this.cancelledIds.has(job.jobId)) {
          job.status = 'cancelled'
          job.stage = 'cancelled'
          job.etaSec = undefined
        } else if (res.ok) {
          job.status = 'done'
          job.progress = 1
          job.stage = 'done'
          job.etaSec = 0
          if (res.outputPath) job.outputPath = res.outputPath
          if (res.encoder) job.encoder = res.encoder
          const lufs = typeof res.measuredLufs === 'number' ? res.measuredLufs : res.loudnessLufs
          if (typeof lufs === 'number') {
            job.loudnessLufs = lufs
            job.measuredLufs = lufs
          }
          if (typeof res.truePeakDbtp === 'number') job.truePeakDbtp = res.truePeakDbtp
          if (typeof res.bytes === 'number') job.bytes = res.bytes
        } else {
          job.status = 'failed'
          job.stage = 'failed'
          job.etaSec = undefined
          job.error = res.error || 'Export failed'
        }
      } else {
        // Smooth fallback to exportProjectAsync / sync exportProject while native addon is upgrading
        const pulse = setInterval(() => {
          if (job.status !== 'running') return
          job.progress = Math.min(0.92, job.progress + (0.92 - job.progress) * 0.08)
          job.stage = 'encoding'
          this.emit(false)
        }, 350)

        try {
          const res = addon.exportProjectAsync
            ? await addon.exportProjectAsync(payload.roomJson, payload.nativeOpts)
            : addon.exportProject(payload.roomJson, payload.nativeOpts)

          if (this.cancelledIds.has(job.jobId)) {
            job.status = 'cancelled'
            job.stage = 'cancelled'
          } else if (res.ok) {
            job.status = 'done'
            job.progress = 1
            job.stage = 'done'
            job.etaSec = 0
            job.encoder = res.encoder
            if (typeof res.measuredLufs === 'number') job.loudnessLufs = res.measuredLufs
            if (typeof res.truePeakDbtp === 'number') job.truePeakDbtp = res.truePeakDbtp
          } else {
            job.status = 'failed'
            job.stage = 'failed'
            job.error = res.error || 'Export failed'
          }
        } finally {
          clearInterval(pulse)
        }
      }
    } catch (err) {
      if (this.cancelledIds.has(job.jobId)) {
        job.status = 'cancelled'
        job.stage = 'cancelled'
      } else {
        job.status = 'failed'
        job.stage = 'failed'
        job.error = err instanceof Error ? err.message : String(err)
      }
    } finally {
      this.cancelledIds.delete(job.jobId)
      job.finishedAt = Date.now()
      this.runningJobId = null
      this.emit(true)
      this.pump()
    }
  }
}
