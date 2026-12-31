// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

import { execFile } from 'node:child_process'
import { parseNvidiaSmiCsv, type GpuLiveMetrics } from '../shared/gpuLiveTelemetry.ts'

let cached: { at: number; metrics: GpuLiveMetrics } | null = null
let inFlight: Promise<GpuLiveMetrics> | null = null

function unavailable(error: string): GpuLiveMetrics {
  return {
    available: false,
    name: '',
    utilizationPct: null,
    usedMiB: null,
    freeMiB: null,
    totalMiB: null,
    sampledAt: Date.now(),
    error
  }
}

async function queryNvidiaSmi(): Promise<GpuLiveMetrics> {
  if (process.platform !== 'win32') return unavailable('GPU_LIVE_METRICS_UNSUPPORTED')
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=name,utilization.gpu,memory.used,memory.free,memory.total', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: 1500, maxBuffer: 64 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve(unavailable('GPU_LIVE_METRICS_UNAVAILABLE'))
          return
        }
        try {
          resolve(parseNvidiaSmiCsv(stdout))
        } catch {
          resolve(unavailable('GPU_LIVE_METRICS_INVALID_RESPONSE'))
        }
      }
    )
  })
}

export async function queryGpuLiveMetrics(cacheMs = 1000): Promise<GpuLiveMetrics> {
  const now = Date.now()
  if (cached && now - cached.at < cacheMs) return cached.metrics
  if (inFlight) return inFlight
  inFlight = queryNvidiaSmi()
    .then((metrics) => {
      cached = { at: Date.now(), metrics }
      return metrics
    })
    .finally(() => {
      inFlight = null
    })
  return inFlight
}
