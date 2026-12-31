// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { formatGpuMemoryGiB, parseNvidiaSmiCsv } from '../../shared/gpuLiveTelemetry.ts'

describe('GPU live telemetry', () => {
  it('parses NVIDIA compute and memory metrics without losing precision', () => {
    const metrics = parseNvidiaSmiCsv('NVIDIA Test GPU, 37, 7918, 88644, 97887\n', 1234)
    assert.deepEqual(metrics, {
      available: true,
      name: 'NVIDIA Test GPU',
      utilizationPct: 37,
      usedMiB: 7918,
      freeMiB: 88644,
      totalMiB: 97887,
      sampledAt: 1234
    })
    assert.equal(formatGpuMemoryGiB(metrics.usedMiB), '7.73')
    assert.equal(formatGpuMemoryGiB(metrics.totalMiB), '95.6')
    assert.equal(formatGpuMemoryGiB(null), '--')
  })

  it('rejects malformed or negative metrics', () => {
    assert.throws(() => parseNvidiaSmiCsv(''), /Empty/)
    assert.throws(() => parseNvidiaSmiCsv('GPU, 2, 3'), /Incomplete/)
    assert.throws(() => parseNvidiaSmiCsv('GPU, -1, 2, 3, 4'), /Invalid/)
  })
})
