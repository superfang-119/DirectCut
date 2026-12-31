// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export type CanvasAuditCode =
  | 'missing_reference'
  | 'dangling_edge'
  | 'incompatible_model_mode'
  | 'aspect_ratio_mismatch'
  | 'duration_mismatch'
  | 'media_missing'
  | 'media_unreadable'
  | 'incompatible_reference_type'
  | 'cycle_detected'

export interface CanvasAuditFinding {
  code: CanvasAuditCode
  severity: 'error' | 'warning'
  nodeId?: string
  edgeId?: string
  shotId?: string
  messageKey: string
  params: Record<string, string | number>
  fix?: { kind: 'disconnect_edge' | 'select_asset' | 'use_auto_engine' | 'unify_aspect_ratio' }
}

export interface CanvasAuditReport {
  revision: number
  findings: CanvasAuditFinding[]
  errorCount: number
  warningCount: number
  mainDurationSec: number
  durationByAct: Record<string, number>
}

export interface CanvasRunConfirmationSummary {
  runCount: number
  blockedCount: number
}

export function canConfirmCanvasRun(
  summary: CanvasRunConfirmationSummary,
  audit: Pick<CanvasAuditReport, 'errorCount'> | null
): boolean {
  return summary.runCount > 0 && summary.blockedCount === 0 && audit !== null && audit.errorCount === 0
}
