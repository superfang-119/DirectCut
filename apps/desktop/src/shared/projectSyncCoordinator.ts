export interface SyncPayload {
  json: string
  title: string
  filePath: string
}

export type SyncSender = (json: string, title?: string, filePath?: string, onlyIfPristine?: boolean) => Promise<unknown>

export class ProjectSyncCoordinator {
  private sentSeq = 0
  private completedSeqValue = 0
  private inFlight: Promise<void> | null = null

  get completedSeq(): number {
    return this.completedSeqValue
  }

  private launch(seq: number, payload: SyncPayload, send: SyncSender, onCompleted?: (seq: number) => void, onlyIfPristine?: boolean): Promise<void> {
    this.sentSeq = Math.max(this.sentSeq, seq)
    const task = (async () => {
      const result = await send(payload.json, payload.title, payload.filePath, onlyIfPristine)
      if (result === false) {
        if (onlyIfPristine) return
        throw new Error(`Native project sync did not succeed (seq=${seq}, result=false)`)
      }
      this.completedSeqValue = Math.max(this.completedSeqValue, seq)
      if (onCompleted) onCompleted(seq)
    })()
    const tracked = task.finally(() => {
      if (this.inFlight === tracked) this.inFlight = null
    })
    this.inFlight = tracked
    void tracked.catch(() => undefined)
    return tracked
  }

  async flush(getSeq: () => number, makePayload: () => SyncPayload, send: SyncSender, onCompleted?: (seq: number) => void): Promise<void> {
    for (;;) {
      if (this.inFlight) {
        await this.inFlight
        continue
      }
      const seq = getSeq()
      if (seq <= this.sentSeq && this.completedSeqValue >= seq) return
      await this.launch(seq, makePayload(), send, onCompleted)
    }
  }

  async syncPristine(getSeq: () => number, makePayload: () => SyncPayload, send: SyncSender, onCompleted?: (seq: number) => void): Promise<void> {
    if (this.inFlight) await this.inFlight
    const seq = Math.max(0, getSeq())
    await this.launch(seq, makePayload(), send, onCompleted, true)
  }
}

let registeredFlusher: (() => Promise<void>) | null = null

export function registerNativeSyncFlusher(fn: (() => Promise<void>) | null): void {
  registeredFlusher = fn
}

export async function flushNativeSyncBeforeExport(): Promise<void> {
  if (registeredFlusher) await registeredFlusher()
}

export async function runExportWithSyncGate(options: {
  flushSync: () => Promise<void>
  runExport: () => Promise<unknown>
  onSyncFailure: (message: string) => void
}): Promise<{ ok: boolean; error?: string }> {
  try {
    await options.flushSync()
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    options.onSyncFailure(message)
    return { ok: false, error: message }
  }
  await options.runExport()
  return { ok: true }
}
