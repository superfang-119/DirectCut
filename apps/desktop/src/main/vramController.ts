// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { GpuLiveMetrics } from '../shared/gpuLiveTelemetry.ts'
import { queryGpuLiveMetrics } from './gpuLiveTelemetry.ts'

export interface VramControllerDeps {
  getTelaEngineManager?: () => { getConfig?: () => { modelResidency?: { mode?: string } } } | null
  getVoiceStudioManager?: () => { unload: (target?: 'all' | 'voxcpm2' | 'indextts') => Promise<{ ok: boolean; unloadedEngines: string[] }> } | null
  getMusicStudioManager?: () => { unloadMusicPair: () => Promise<Record<string, unknown>> } | null
  queryGpu?: (cacheMs?: number) => Promise<GpuLiveMetrics>
  releaseNativeTela?: () => Promise<boolean> | boolean
}

export interface WorkspaceVramSnapshot {
  gpu_live: GpuLiveMetrics
  vram_slots: {
    tela_residency_mode: string
    voice_manager_loaded: boolean
    music_manager_loaded: boolean
    release_hint: string
  }
}

export interface ReleaseVramReport {
  ok: boolean
  action: 'release_vram'
  mode: 'desktop'
  vram_before_mb: number | null
  vram_after_mb: number | null
  freed_mb: number
  released_slots: string[]
  errors: string[]
  gpu_live: GpuLiveMetrics
}

export async function buildWorkspaceVramSnapshot(deps: VramControllerDeps): Promise<WorkspaceVramSnapshot> {
  const query = deps.queryGpu ?? queryGpuLiveMetrics
  let gpu: GpuLiveMetrics
  try {
    gpu = await query(1000)
  } catch (err) {
    gpu = {
      available: false,
      name: '',
      utilizationPct: null,
      usedMiB: null,
      freeMiB: null,
      totalMiB: null,
      sampledAt: Date.now(),
      error: err instanceof Error ? err.message : String(err)
    }
  }
  const telaMgr = deps.getTelaEngineManager?.() ?? null
  const residencyMode = telaMgr?.getConfig?.()?.modelResidency?.mode ?? 'uninitialized'
  return {
    gpu_live: gpu,
    vram_slots: {
      tela_residency_mode: residencyMode,
      voice_manager_loaded: Boolean(deps.getVoiceStudioManager?.()),
      music_manager_loaded: Boolean(deps.getMusicStudioManager?.()),
      release_hint: "Call manage_engine(action='release_vram') to softly free resident Tela/Voice/Music VRAM slots."
    }
  }
}

export function makeNativeTelaReleaser(
  addon: { mcpDispatch?: (reqJson: string, clientName?: string, draftToken?: string) => unknown } | null | undefined
): () => boolean {
  return () => {
    if (typeof addon?.mcpDispatch !== 'function') return false
    try {
      const req = JSON.stringify({
        jsonrpc: '2.0',
        id: 'vram_release',
        method: 'tools/call',
        params: { name: 'manage_tela_workers', arguments: { action: 'free_vram' } }
      })
      addon.mcpDispatch(req, 'DirectCutVram', '')
      return true
    } catch {
      return false
    }
  }
}

export async function releaseAllResidentVram(deps: VramControllerDeps): Promise<ReleaseVramReport> {
  const query = deps.queryGpu ?? queryGpuLiveMetrics
  const before = await query(0).catch(() => ({
    available: false,
    name: '',
    utilizationPct: null,
    usedMiB: null,
    freeMiB: null,
    totalMiB: null,
    sampledAt: Date.now(),
    error: 'GPU_LIVE_METRICS_UNAVAILABLE'
  }))

  const releasedSlots: string[] = []
  const errors: string[] = []

  // 1. Soft-free native Studio Tela resident workers (keeps shell alive if soft)
  if (deps.releaseNativeTela) {
    try {
      const ok = await deps.releaseNativeTela()
      if (ok) releasedSlots.push('tela_workers')
    } catch (err) {
      errors.push(`tela_workers: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 2. Unload Voice Studio resident NDJSON Python workers (VoxCPM2 / IndexTTS 2.5)
  const voiceMgr = deps.getVoiceStudioManager?.() ?? null
  if (voiceMgr) {
    try {
      const vr = await voiceMgr.unload('all')
      if (vr?.ok) {
        releasedSlots.push(...(vr.unloadedEngines?.length ? vr.unloadedEngines.map((e) => `voice:${e}`) : ['voice_studio']))
      }
    } catch (err) {
      errors.push(`voice_studio: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 3. Unload Music Studio resident YuE2 / ACE pair
  const musicMgr = deps.getMusicStudioManager?.() ?? null
  if (musicMgr) {
    try {
      const mr = await musicMgr.unloadMusicPair()
      if (mr?.ok !== false) releasedSlots.push('music_studio')
    } catch (err) {
      errors.push(`music_studio: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const after = await query(0).catch(() => before)
  const beforeMb = before.usedMiB
  const afterMb = after.usedMiB
  const freedMb =
    typeof beforeMb === 'number' && typeof afterMb === 'number'
      ? Math.max(0, Math.round(beforeMb - afterMb))
      : 0

  return {
    ok: errors.length === 0,
    action: 'release_vram',
    mode: 'desktop',
    vram_before_mb: beforeMb,
    vram_after_mb: afterMb,
    freed_mb: freedMb,
    released_slots: releasedSlots,
    errors,
    gpu_live: after
  }
}
