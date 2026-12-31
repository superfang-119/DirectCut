export class ProjectSyncGate {
  private tail: Promise<unknown> = Promise.resolve()
  private latestSeqValue = 0
  private completedSeqValue = 0
  private pendingFailure: { seq: number; error: unknown } | null = null

  enqueueSync<T>(task: () => Promise<T> | T): Promise<T> {
    this.latestSeqValue += 1
    const seq = this.latestSeqValue
    const run = this.tail.then(async () => {
      try {
        const result = await task()
        if (result === false) {
          throw new Error(`project:sync task ${seq} returned false (native model was not updated)`)
        }
        this.completedSeqValue = Math.max(this.completedSeqValue, seq)
        if (this.pendingFailure && this.pendingFailure.seq <= seq) this.pendingFailure = null
        return result
      } catch (err) {
        if (!this.pendingFailure || seq > this.pendingFailure.seq) this.pendingFailure = { seq, error: err }
        throw err
      }
    })
    this.tail = run.then(() => undefined, () => undefined)
    return run
  }

  async waitForIdle(options?: { propagateFailure?: boolean }): Promise<void> {
    for (;;) {
      const snapshot = this.tail
      await snapshot
      if (snapshot === this.tail) break
    }
    if (options?.propagateFailure !== false && this.pendingFailure) {
      const failure = this.pendingFailure.error
      throw failure instanceof Error ? failure : new Error(String(failure))
    }
  }

  getState(): { latestSeq: number; completedSeq: number } {
    return { latestSeq: this.latestSeqValue, completedSeq: this.completedSeqValue }
  }
}

export const projectSyncGate = new ProjectSyncGate()

export interface ProjectSyncTaskAddon {
  setProjectJsonAsync?: (roomJson: string, title?: string, filePath?: string) => Promise<boolean>
  setProjectJson: (roomJson: string, title?: string, filePath?: string) => boolean
}

export async function enqueueRendererProjectSync(
  gate: ProjectSyncGate,
  args: { roomJson: string; title?: string; filePath?: string; onlyIfPristine?: boolean },
  deps: {
    ensureAddon: () => Promise<ProjectSyncTaskAddon | null>
    isNativeProjectPristine: () => boolean
    markTouched: () => void
  }
): Promise<boolean> {
  const result = await gate.enqueueSync(async (): Promise<boolean | { skipped: true }> => {
    if (args.onlyIfPristine && !deps.isNativeProjectPristine()) return { skipped: true }
    const addon = await deps.ensureAddon()
    if (!addon) return false
    deps.markTouched()
    if (addon.setProjectJsonAsync) return (await addon.setProjectJsonAsync(args.roomJson, args.title, args.filePath)) ? true : false
    return addon.setProjectJson(args.roomJson, args.title, args.filePath) ? true : false
  })
  if (result === false || (typeof result === 'object' && result !== null && 'skipped' in result)) return false
  return true
}
