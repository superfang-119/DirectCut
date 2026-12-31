// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { CanvasRunReviewRow } from '../components/canvas/canvasPortsAndLayout.ts'
import type { StudioShot } from '../studioTypes.ts'
import type { RenderEtaResult } from '../../../../shared/spendDeskTypes.ts'
import type { CanvasAuditReport } from '../components/canvas/canvasAuditModel.ts'

const model = await import('../components/canvas/canvasRunEstimate.ts')

function shot(patch: Partial<StudioShot>): StudioShot {
  return {
    id: 'shot_a', code: 'S01', title: 'Shot A', mode: 't2va', prompt: 'Daylight', audioPrompt: '',
    width: 544, height: 960, frames: 73, fps: 24, steps: 4, seed: 1, spark: false,
    generateAudio: false, refs: [], dials: [], takes: [], notes: '', ...patch
  }
}

function row(shotId: string, state: CanvasRunReviewRow['state']): CanvasRunReviewRow {
  return { nodeId: `node_${shotId}`, shotId, label: shotId, mode: 't2va', videoEngine: 'auto', state, isStale: false, hasTake: state === 'reuse', fixes: [] }
}

function eta(estimatedSec: number, minSec: number, maxSec: number, sampleCount: number): RenderEtaResult {
  return { estimatedSec, minSec, maxSec, sampleCount, source: 'exact_median', workUnits: estimatedSec, summary: `${estimatedSec}s` }
}

describe('Canvas per-shot ETA aggregation', () => {
  it('uses each real shot specification instead of a fixed t2va preset', () => {
    const requests = model.collectCanvasRunEstimateRequests(
      [row('shot_a', 'run'), row('shot_b', 'run')],
      [shot({ id: 'shot_a' }), shot({ id: 'shot_b', mode: 'i2va', width: 1280, height: 720, frames: 121, steps: 8 })],
      {}, {}
    )
    assert.equal(requests.length, 2)
    assert.deepEqual(requests.map((r) => [r.width, r.height, r.frames, r.steps, r.takes]), [
      [544, 960, 73, 4, 1], [1280, 720, 121, 8, 1]
    ])
  })

  it('excludes skipped, unresolved and reused work unless explicitly forced', () => {
    const requests = model.collectCanvasRunEstimateRequests(
      [row('run', 'run'), row('reuse', 'reuse'), row('blocked', 'blocked'), row('skip', 'blocked'), row('forced', 'reuse')],
      ['run', 'reuse', 'blocked', 'skip', 'forced'].map((id) => shot({ id })),
      { node_blocked: 'fix_default_prompt', node_skip: '__skip__' },
      { node_forced: true }
    )
    assert.deepEqual(requests.map((r) => r.mode), ['t2va', 't2va', 't2va'])
    assert.equal(requests.length, 3)
  })

  it('excludes shots with unresolved native audit errors', () => {
    const audit: CanvasAuditReport = {
      revision: 1, errorCount: 1, warningCount: 0, mainDurationSec: 0, durationByAct: {},
      findings: [{ code: 'media_unreadable', severity: 'error', nodeId: 'node_bad', shotId: 'bad', messageKey: 'media_unreadable', params: {} }]
    }
    const requests = model.collectCanvasRunEstimateRequests(
      [row('good', 'run'), row('bad', 'run')],
      [shot({ id: 'good' }), shot({ id: 'bad' })],
      {}, {}, audit
    )
    assert.deepEqual(requests.map((request) => request.mode), ['t2va'])
    assert.equal(requests.length, 1)
  })

  it('sums per-shot serial estimates, ranges, samples and work units', () => {
    const total = model.summarizeRenderEtaResults([eta(4, 3, 5, 10), eta(8, 6, 10, 20)])
    assert.deepEqual([total.estimatedSec, total.minSec, total.maxSec, total.sampleCount, total.workUnits], [12, 9, 15, 30, 12])
    assert.equal(total.source, 'per_shot_sum')
  })
})
