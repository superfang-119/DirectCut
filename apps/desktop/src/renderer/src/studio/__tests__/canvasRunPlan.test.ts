// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateCanvasRunPlan } from '../components/canvas/canvasPortsAndLayout.ts'
import type { StudioCanvasNode, StudioShot } from '../studioTypes.ts'

async function loadAuditModel() {
  return import('../components/canvas/canvasAuditModel.ts').catch(() => null)
}

function shot(patch: Partial<StudioShot> = {}): StudioShot {
  return {
    id: 'shot_a', code: 'S01', title: 'Shot A', mode: 'ref2va', preferredTier: 'draft',
    prompt: 'Bright daylight', audioPrompt: '', width: 544, height: 960, frames: 73,
    fps: 24, steps: 4, seed: 1, spark: false, generateAudio: false, refs: [], dials: [],
    takes: [], notes: '', ...patch
  }
}

function shotNode(): StudioCanvasNode {
  return { id: 'node_shot_a', kind: 'shot', refId: 'shot_a', label: 'Shot A', x: 0, y: 0, width: 280, height: 360, data: {} }
}

describe('Canvas run plan and audit gate', () => {
  it('keeps the existing missing-reference block', () => {
    const rows = evaluateCanvasRunPlan([shotNode()], [], [shot()])
    assert.equal(rows.length, 1)
    assert.equal(rows[0].state, 'blocked')
    assert.equal(rows[0].blockReason, 'missing_refs')
  })

  it('blocks confirmation when native audit reports an error', async () => {
    const model = await loadAuditModel()
    assert.ok(model?.canConfirmCanvasRun, 'canConfirmCanvasRun must be exported')
    assert.equal(model.canConfirmCanvasRun(
      { runCount: 1, blockedCount: 0 },
      { revision: 1, findings: [], errorCount: 1, warningCount: 0, mainDurationSec: 15, durationByAct: {} }
    ), false)
  })

  it('blocks confirmation while audit is unavailable or local fixes are unresolved', async () => {
    const model = await loadAuditModel()
    assert.ok(model?.canConfirmCanvasRun, 'canConfirmCanvasRun must be exported')
    assert.equal(model.canConfirmCanvasRun({ runCount: 1, blockedCount: 0 }, null), false)
    assert.equal(model.canConfirmCanvasRun(
      { runCount: 1, blockedCount: 1 },
      { revision: 1, findings: [], errorCount: 0, warningCount: 0, mainDurationSec: 15, durationByAct: {} }
    ), false)
  })

  it('allows a reviewed warning when no errors remain', async () => {
    const model = await loadAuditModel()
    assert.ok(model?.canConfirmCanvasRun, 'canConfirmCanvasRun must be exported')
    assert.equal(model.canConfirmCanvasRun(
      { runCount: 2, blockedCount: 0 },
      { revision: 1, findings: [], errorCount: 0, warningCount: 1, mainDurationSec: 15, durationByAct: {} }
    ), true)
  })
})
