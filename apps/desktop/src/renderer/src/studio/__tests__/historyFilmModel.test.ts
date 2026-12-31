// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { historyExampleBible, historyFilmFromProject, pilotCandidates } from '../../../../shared/historyFilmModel.ts'
import { historyFilmFindingsText } from '../historyFilmPresentation.ts'
import { getStudioTemplates, type ShotTake, type StudioProject } from '../studioTypes.ts'

function take(id: string, outputPath: string): ShotTake {
  return { id, tier: 'draft', outputPath, seed: 1, width: 320, height: 180, frames: 24, durationSec: 1, wallSec: 1, peakVramGib: 1, hasAudio: true, engineSummary: 'fixture', createdAt: '2026-12-29T00:00:00Z' }
}

function project(extraFields?: Record<string, unknown>): StudioProject {
  return {
    version: 1, id: 'history', name: 'History', targetWidth: 1680, targetHeight: 720, targetFps: 24,
    assets: [], ...(extraFields ? { extra_fields: extraFields } : {}),
    shots: [{
      id: 'shot-1', code: 'I1', title: 'Captain', mode: 't2va', preferredTier: 'draft', prompt: '', audioPrompt: '', dialogue: 'We sail home',
      width: 1680, height: 720, frames: 24, fps: 24, steps: 4, seed: 1, spark: false, generateAudio: true, refs: [], dials: [], notes: '',
      extra_fields: { historyScene: { id: 'captain' } },
      takes: [take('missing', ''), take('image', 'captain.png'), take('real', 'captain.mp4')]
    }]
  }
}

describe('historyFilmModel', () => {
  it('builds the UI example from the shared canonical JSON', () => {
    const example = JSON.parse(readFileSync(new URL('../../../../shared/historyFilmExample.json', import.meta.url), 'utf8'))
    assert.deepEqual(historyExampleBible(), { ...example, targetDurationSec: 60 })
    assert.equal(example.targetDurationSec, 120)
    assert.equal(example.scenes.length, 6)
  })

  it('generates a synchronized C++ header from the same canonical JSON', () => {
    const directory = mkdtempSync(join(tmpdir(), 'directcut-history-example-'))
    const output = join(directory, 'history_film_example.hpp')
    const script = fileURLToPath(new URL('../../../../../../../scripts/codegen-history-example.mjs', import.meta.url))
    try {
      const generated = spawnSync(process.execPath, [script, '--output', output], { encoding: 'utf8' })
      assert.equal(generated.status, 0, generated.stderr || generated.stdout)
      const header = readFileSync(output, 'utf8')
      const payload = header.match(/R"DC_HISTORY\(([\s\S]*)\)DC_HISTORY"/)?.[1]
      assert.ok(payload)
      const example = JSON.parse(readFileSync(new URL('../../../../shared/historyFilmExample.json', import.meta.url), 'utf8'))
      assert.deepEqual(JSON.parse(payload), example)
      const checked = spawnSync(process.execPath, [script, '--check', '--output', output], { encoding: 'utf8' })
      assert.equal(checked.status, 0, checked.stderr || checked.stdout)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('reads the single project history state and tolerates older projects', () => {
    assert.equal(historyFilmFromProject(project()), null)
    const flattened = project()
    flattened.historyFilm = { title: 'Native flattened history' }
    flattened.historySchedule = { totalDurationSec: 60 }
    assert.equal(historyFilmFromProject(flattened)?.schedule.totalDurationSec, 60)
    const state = historyFilmFromProject(project({
      historyFilm: { title: 'History', sources: [{ id: 'source' }], claims: [{ id: 'claim' }], musicCulture: 'minang', pilotApproval: { approved: true, takeId: 'real' } },
      historySchedule: { totalDurationSec: 60, scenes: [] },
      historyMusic: { outputPath: 'score.wav', eventCount: 10 }
    }))
    assert.equal(state?.bible.title, 'History')
    assert.equal(state?.schedule.totalDurationSec, 60)
    assert.equal(state?.music?.outputPath, 'score.wav')
    assert.equal(state?.pilotApproval?.approved, true)
  })

  it('returns only nonempty video take paths with their expected dialogue', () => {
    const candidates = pilotCandidates(project({ historyFilm: { title: 'History' } }))
    assert.equal(candidates.length, 1)
    assert.equal(candidates[0].takeId, 'real')
    assert.equal(candidates[0].expectedDialogue, 'We sail home')
  })

  it('exposes the historical workflow in the localized template catalog', () => {
    const template = getStudioTemplates('en').find((item) => item.id === 'tpl_history_film_21x9')
    assert.ok(template)
    assert.equal(template?.category, 'history')
    assert.equal(template?.aspectRatio, '21:9')
    assert.equal(template?.workflowRecipe?.kind, 'history_film')
  })

  it('localizes audit findings without embedding UI strings in the component', () => {
    const findings = [{ code: 'MISSING_FACT_SOURCE', severity: 'error' as const, sceneId: 'claim-1' }]
    assert.match(historyFilmFindingsText(findings, 'en'), /source/i)
    assert.match(historyFilmFindingsText(findings, 'zh-CN'), /来源/)
    assert.match(historyFilmFindingsText(findings, 'en'), /claim-1/)
    assert.match(historyFilmFindingsText([{ code: 'NEW_ERROR', severity: 'warning' }], 'en'), /NEW_ERROR/)
  })
})
