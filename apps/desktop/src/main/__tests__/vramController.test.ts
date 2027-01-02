// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorkspaceVramSnapshot, releaseAllResidentVram } from '../vramController.ts'
import type { GpuLiveMetrics } from '../../shared/gpuLiveTelemetry.ts'

function sampleGpu(usedMiB: number, totalMiB = 98304): GpuLiveMetrics {
  return {
    available: true,
    name: 'RTX PRO 6000',
    utilizationPct: 8,
    usedMiB,
    freeMiB: totalMiB - usedMiB,
    totalMiB,
    sampledAt: Date.now()
  }
}

describe('vramController (DC-F44)', () => {
  it('buildWorkspaceVramSnapshot reports live GPU metrics and resident slot status', async () => {
    const snap = await buildWorkspaceVramSnapshot({
      queryGpu: async () => sampleGpu(18432),
      getTelaEngineManager: () => ({ getConfig: () => ({ modelResidency: { mode: 'keep_resident' } }) }),
      getVoiceStudioManager: () => ({ unload: async () => ({ ok: true, unloadedEngines: [] }) }),
      getMusicStudioManager: () => null
    })
    assert.equal(snap.gpu_live.available, true)
    assert.equal(snap.gpu_live.usedMiB, 18432)
    assert.equal(snap.vram_slots.tela_residency_mode, 'keep_resident')
    assert.equal(snap.vram_slots.voice_manager_loaded, true)
    assert.equal(snap.vram_slots.music_manager_loaded, false)
  })

  it('releaseAllResidentVram coordinates Tela, Voice, and Music unload and computes freed_mb', async () => {
    let calls = 0
    const samples = [sampleGpu(32000), sampleGpu(4200)]
    let telaFreed = false
    let voiceUnloaded = false
    let musicUnloaded = false

    const rep = await releaseAllResidentVram({
      queryGpu: async () => samples[Math.min(calls++, samples.length - 1)],
      releaseNativeTela: async () => {
        telaFreed = true
        return true
      },
      getVoiceStudioManager: () => ({
        unload: async () => {
          voiceUnloaded = true
          return { ok: true, unloadedEngines: ['indextts'] }
        }
      }),
      getMusicStudioManager: () => ({
        unloadMusicPair: async () => {
          musicUnloaded = true
          return { ok: true, unloaded: true }
        }
      })
    })

    assert.equal(rep.ok, true)
    assert.equal(rep.action, 'release_vram')
    assert.equal(telaFreed, true)
    assert.equal(voiceUnloaded, true)
    assert.equal(musicUnloaded, true)
    assert.equal(rep.vram_before_mb, 32000)
    assert.equal(rep.vram_after_mb, 4200)
    assert.equal(rep.freed_mb, 27800)
    assert.deepEqual(rep.released_slots, ['tela_workers', 'voice:indextts', 'music_studio'])
    assert.deepEqual(rep.errors, [])
  })
})
