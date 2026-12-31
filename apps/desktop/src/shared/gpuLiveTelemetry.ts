// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

export interface GpuLiveMetrics {
  available: boolean
  name: string
  utilizationPct: number | null
  usedMiB: number | null
  freeMiB: number | null
  totalMiB: number | null
  sampledAt: number
  error?: string
}

function finiteMetric(value: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`Invalid GPU metric: ${value}`)
  return parsed
}

export function parseNvidiaSmiCsv(stdout: string, sampledAt = Date.now()): GpuLiveMetrics {
  const line = stdout.split(/\r?\n/).find((entry) => entry.trim().length > 0)
  if (!line) throw new Error('Empty nvidia-smi response')
  const fields = line.split(',').map((entry) => entry.trim())
  if (fields.length < 5) throw new Error('Incomplete nvidia-smi response')
  return {
    available: true,
    name: fields[0],
    utilizationPct: finiteMetric(fields[1]),
    usedMiB: finiteMetric(fields[2]),
    freeMiB: finiteMetric(fields[3]),
    totalMiB: finiteMetric(fields[4]),
    sampledAt
  }
}

export function formatGpuMemoryGiB(valueMiB: number | null | undefined): string {
  if (typeof valueMiB !== 'number' || !Number.isFinite(valueMiB) || valueMiB < 0) return '--'
  const gib = valueMiB / 1024
  return gib >= 10 ? gib.toFixed(1) : gib.toFixed(2)
}
