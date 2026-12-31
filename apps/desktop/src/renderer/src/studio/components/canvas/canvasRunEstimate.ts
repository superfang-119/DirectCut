// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { RenderEtaRequest, RenderEtaResult } from '../../../../../shared/spendDeskTypes'
import type { StudioShot } from '../../studioTypes'
import type { CanvasRunReviewRow } from './canvasPortsAndLayout'
import type { CanvasAuditReport } from './canvasAuditModel'

export interface CanvasRunEstimateSummary {
  estimatedSec: number
  minSec: number
  maxSec: number
  sampleCount: number
  workUnits: number
  source: 'per_shot_sum'
}

export function collectCanvasRunEstimateRequests(
  rows: CanvasRunReviewRow[],
  shots: StudioShot[],
  selectedFixes: Record<string, string>,
  forceRerun: Record<string, boolean>,
  audit?: CanvasAuditReport | null
): RenderEtaRequest[] {
  const shotById = new Map(shots.map((shot) => [shot.id, shot]))
  const auditErrorShotIds = new Set<string>()
  const auditErrorNodeIds = new Set<string>()
  for (const finding of audit?.findings ?? []) {
    if (finding.severity !== 'error') continue
    if (finding.shotId) auditErrorShotIds.add(finding.shotId)
    if (finding.nodeId) auditErrorNodeIds.add(finding.nodeId)
  }
  const requests: RenderEtaRequest[] = []
  for (const row of rows) {
    if (auditErrorShotIds.has(row.shotId) || auditErrorNodeIds.has(row.nodeId)) continue
    if (row.state === 'blocked' && (!selectedFixes[row.nodeId] || selectedFixes[row.nodeId] === '__skip__')) continue
    if (row.state === 'reuse' && !forceRerun[row.nodeId]) continue
    const shot = shotById.get(row.shotId)
    if (!shot) continue
    requests.push({
      kind: shot.mode === 'image' ? 'image' : shot.mode === 'upscale_only' ? 'upscale' : 'video',
      mode: shot.mode,
      width: shot.width,
      height: shot.height,
      frames: shot.frames,
      durationSec: shot.durationSec,
      fps: shot.fps,
      takes: 1,
      steps: shot.steps
    })
  }
  return requests
}

export function summarizeRenderEtaResults(results: RenderEtaResult[]): CanvasRunEstimateSummary {
  const roundSec = (value: number) => Math.round(value * 10) / 10
  return {
    estimatedSec: roundSec(results.reduce((sum, result) => sum + result.estimatedSec, 0)),
    minSec: roundSec(results.reduce((sum, result) => sum + result.minSec, 0)),
    maxSec: roundSec(results.reduce((sum, result) => sum + result.maxSec, 0)),
    sampleCount: results.reduce((sum, result) => sum + result.sampleCount, 0),
    workUnits: Math.round(results.reduce((sum, result) => sum + result.workUnits, 0) * 100) / 100,
    source: 'per_shot_sum'
  }
}
