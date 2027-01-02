// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { dirname, extname, resolve } from 'node:path'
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

const { MCP_SSOT_TOOL_COUNT, MCP_SSOT_TOOL_MAP, MCP_SSOT_TOOLS, isMcpSsotToolName } = await import(
  '../../shared/mcpGeneratedCatalog'
)
const { LOCAL_GPU_HEAVY_TOOLS, shouldAcquireLocalGpuLock } = await import('../gpuSerialMutex')
const { buildMcpAboutPayload } = await import('../../shared/mcpBridgeHelpers')

describe('DirectCut v2.9.0 #148 manage_delivery_pack & #27 auto_edit(beat_onset_cut)', () => {
  it('registers manage_delivery_pack in export group and updates SSOT tool count to 154', () => {
    assert.equal(MCP_SSOT_TOOL_COUNT, 154)
    assert.equal(MCP_SSOT_TOOLS.length, 154)
    assert.equal(isMcpSsotToolName('manage_delivery_pack'), true)

    const tool = MCP_SSOT_TOOL_MAP.manage_delivery_pack
    assert.ok(tool)
    assert.equal(tool.index, 148)
    assert.equal(tool.group, 'export')
    assert.equal(tool.category, 'export')
    for (const p of [
      'action',
      'shots',
      'vertical_text',
      'seal_text',
      'plaque_style',
      'place_on_track',
      'overlay_track',
      'base_name',
      'save_projects',
      'hero_time_sec',
      'ratios'
    ]) {
      assert.ok(tool.paramNames.includes(p), `missing param on manage_delivery_pack: ${p}`)
    }

    const autoEdit = MCP_SSOT_TOOL_MAP.auto_edit
    assert.ok(autoEdit)
    assert.ok(autoEdit.description.includes('beat_onset_cut'))
    for (const p of [
      'drum_stem_path',
      'drum_asset_id',
      'audio_asset_id',
      'video_asset_ids',
      'min_shot_sec',
      'max_duration_sec',
      'snap_fps',
      'bgm_gain_db',
      'mute_source_audio',
      'plan_only'
    ]) {
      assert.ok(autoEdit.paramNames.includes(p), `missing param on auto_edit: ${p}`)
    }

    const about = buildMcpAboutPayload('2.9.0', null)
    assert.equal(about.mcp_tools, 154)
  })

  it('acquires GpuSerialMutex only for manage_delivery_pack(export_dual_versions) and exempts CPU-only actions', () => {
    assert.equal(LOCAL_GPU_HEAVY_TOOLS.has('manage_delivery_pack'), true)
    assert.equal(shouldAcquireLocalGpuLock('manage_delivery_pack', { action: 'export_dual_versions' }), true)
    assert.equal(shouldAcquireLocalGpuLock('manage_delivery_pack', { action: 'status' }), false)
    assert.equal(shouldAcquireLocalGpuLock('manage_delivery_pack', { action: 'blind_review' }), false)
    assert.equal(shouldAcquireLocalGpuLock('manage_delivery_pack', { action: 'generate_vertical_plaque' }), false)
    assert.equal(shouldAcquireLocalGpuLock('manage_delivery_pack', { action: 'generate_covers' }), false)
  })
})
