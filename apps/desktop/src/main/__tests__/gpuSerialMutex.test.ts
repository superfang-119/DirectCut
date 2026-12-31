// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !extname(specifier) &&
      context.parentURL?.startsWith('file:')
    ) {
      const parentDir = dirname(fileURLToPath(context.parentURL))
      const tsCandidate = resolve(parentDir, `${specifier}.ts`)
      if (existsSync(tsCandidate)) {
        return { url: pathToFileURL(tsCandidate).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  }
})

const {
  GpuSerialMutex,
  shouldAcquireLocalGpuLock,
  waitForNativeRenderIdleIfNeeded
} = await import('../gpuSerialMutex')

describe('GpuSerialMutex (v2.2.0 single-GPU serial gate)', () => {
  it('serializes concurrent acquires strictly in FIFO order', async () => {
    const mutex = new GpuSerialMutex(1)
    const order: string[] = []
    let activeNow = 0
    let maxActive = 0

    const runTask = (name: string, ms: number) =>
      mutex.runExclusive({ holder: name, tool: 'render_shot_draft' }, async () => {
        activeNow += 1
        maxActive = Math.max(maxActive, activeNow)
        order.push(`start:${name}`)
        await new Promise((r) => setTimeout(r, ms))
        order.push(`end:${name}`)
        activeNow -= 1
      })

    await Promise.all([runTask('A', 25), runTask('B', 15), runTask('C', 10)])
    assert.equal(maxActive, 1)
    assert.deepEqual(order, ['start:A', 'end:A', 'start:B', 'end:B', 'start:C', 'end:C'])
    const snap = mutex.getSnapshot()
    assert.equal(snap.active.length, 0)
    assert.equal(snap.queued.length, 0)
  })

  it('cancels queued waiter via AbortSignal without blocking subsequent tasks', async () => {
    const mutex = new GpuSerialMutex(1)
    const releaseA = await mutex.acquire({ holder: 'A', tool: 'export' })
    const acB = new AbortController()
    const pB = mutex.acquire({ holder: 'B', tool: 'refine_shot', signal: acB.signal })
    const pC = mutex.acquire({ holder: 'C', tool: 'upscale_shot' })

    assert.equal(mutex.getSnapshot().queued.length, 2)
    acB.abort()
    await assert.rejects(pB, /GPU_LOCK_CANCELLED/)
    assert.equal(mutex.getSnapshot().queued.length, 1)

    releaseA()
    const releaseC = await pC
    assert.equal(mutex.getSnapshot().active[0]?.holder, 'C')
    releaseC()
    assert.equal(mutex.getSnapshot().active.length, 0)
  })

  it('exempts dry-run, planning actions, and remote providers from local GPU lock', () => {
    assert.equal(shouldAcquireLocalGpuLock('render_shot_draft', {}), true)
    assert.equal(shouldAcquireLocalGpuLock('refine_shot', { async: true }), true)
    assert.equal(shouldAcquireLocalGpuLock('export', {}), true)
    assert.equal(shouldAcquireLocalGpuLock('batch_render_shots', { dryRun: true }), false)
    assert.equal(shouldAcquireLocalGpuLock('render_shot_draft', { action: 'plan' }), false)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { providerId: 'remote-openai' }), false)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { provider_id: 'my-cloud-v1' }), false)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { providerId: 'local' }), true)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { providerId: 'tela' }), true)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { model: 'canvas_cli' }), false)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { model: 'canvas_cli_5_0_pro' }), false)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { model: 'canvas_cli_5_0_lite' }), false)
    assert.equal(shouldAcquireLocalGpuLock('generate_asset_image', { model: 'h3_image' }), true)
    assert.equal(shouldAcquireLocalGpuLock('add_title', {}), false)
  })

  it('trails async native RenderJobQueue until jobs become idle before releasing', async () => {
    let polls = 0
    await waitForNativeRenderIdleIfNeeded(
      'batch_render_shots',
      { wait: false },
      { ok: true, queued: 2 },
      async () => {
        polls += 1
        return {
          jobs: polls < 3 ? [{ status: 'running' }] : [{ status: 'completed' }]
        }
      },
      { pollIntervalMs: 20, maxWaitMs: 500 }
    )
    assert.equal(polls, 3)
  })

  it('coordinates cross-process OS lock file and automatically recovers stale dead PIDs', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'dc-gpu-lock-'))
    const lockFile = join(tmpDir, 'gpu_serial.lock')
    try {
      // Pre-seed a stale lock file referencing a non-existent PID
      writeFileSync(lockFile, JSON.stringify({ pid: 99999999, holder: 'crashed-proc', acquiredAt: 1 }), 'utf-8')
      const m1 = new GpuSerialMutex({ concurrency: 1, lockFilePath: lockFile, fileLockPollMs: 15 })
      const m2 = new GpuSerialMutex({ concurrency: 1, lockFilePath: lockFile, fileLockPollMs: 15 })
      let active = 0
      let maxActive = 0
      const trace: string[] = []
      await Promise.all([
        m1.runExclusive({ holder: 'proc-1', tool: 'render_shot_draft' }, async () => {
          active += 1
          maxActive = Math.max(maxActive, active)
          trace.push('p1:start')
          assert.equal(existsSync(lockFile), true)
          await new Promise((r) => setTimeout(r, 40))
          trace.push('p1:end')
          active -= 1
        }),
        (async () => {
          await new Promise((r) => setTimeout(r, 10))
          await m2.runExclusive({ holder: 'proc-2', tool: 'export' }, async () => {
            active += 1
            maxActive = Math.max(maxActive, active)
            trace.push('p2:start')
            await new Promise((r) => setTimeout(r, 20))
            trace.push('p2:end')
            active -= 1
          })
        })()
      ])
      assert.equal(maxActive, 1)
      assert.deepEqual(trace, ['p1:start', 'p1:end', 'p2:start', 'p2:end'])
      assert.equal(existsSync(lockFile), false)
      assert.equal(m1.getSnapshot().lockFilePath, lockFile)
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
