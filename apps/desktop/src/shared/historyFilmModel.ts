// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import historyFilmExample from './historyFilmExample.json' with { type: 'json' }

export type HistoryLanguage = 'zh-CN' | 'en' | string

export interface HistoryProject {
  extra_fields?: Record<string, unknown>
  historyFilm?: Record<string, unknown>
  historySchedule?: Record<string, unknown>
  historyMusic?: Record<string, unknown>
  shots: Array<{
    id: string
    code: string
    title: string
    dialogue?: string
    takes: Array<{ id: string; outputPath: string }>
  }>
}

export interface HistoryFinding {
  code: string
  severity: 'error' | 'warning'
  sceneId?: string
}

export interface HistoryFilmState {
  bible: Record<string, unknown>
  schedule: Record<string, unknown>
  music?: Record<string, unknown>
  pilotApproval?: Record<string, unknown>
}

export interface PilotCandidate {
  shotId: string
  takeId: string
  outputPath: string
  expectedDialogue: string
  label: string
}

function objectField(source: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = source[key]
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function historyFilmFromProject(project: HistoryProject): HistoryFilmState | null {
  const extra: Record<string, unknown> = { ...project, ...(project.extra_fields || {}) }
  const bible = objectField(extra, 'historyFilm')
  if (!bible) return null
  return {
    bible,
    schedule: objectField(extra, 'historySchedule') || {},
    music: objectField(extra, 'historyMusic'),
    pilotApproval: objectField(bible, 'pilotApproval')
  }
}

export function pilotCandidates(project: HistoryProject): PilotCandidate[] {
  return project.shots.flatMap((shot) => shot.takes
    .filter((take) => take.outputPath.trim().length > 0 && /\.(mp4|mov|mkv|webm|avi)$/i.test(take.outputPath))
    .map((take) => ({
      shotId: shot.id,
      takeId: take.id,
      outputPath: take.outputPath,
      expectedDialogue: shot.dialogue || '',
      label: `${shot.code || shot.title} · ${take.id}`
    })))
}

const FINDING_KEYS: Record<string, string> = {
  MISSING_FACT_SOURCE: 'historyFindingMissingSource',
  INVALID_FACT_SOURCE: 'historyFindingInvalidSource',
  FICTION_DISCLOSURE_REQUIRED: 'historyFindingDisclosure',
  DURATION_BUDGET_EXCEEDED: 'historyFindingDuration',
  MISSING_HOOK: 'historyFindingHook',
  MISSING_CHARACTER_INTRODUCTION: 'historyFindingIntroduction',
  CAUSALITY_ORDER_INVALID: 'historyFindingCausality',
  PILOT_APPROVAL_REQUIRED: 'historyFindingPilot',
  PILOT_MEDIA_INVALID: 'historyFindingMedia',
  PILOT_DIALOGUE_MISMATCH: 'historyFindingDialogue'
}

export function historyFilmFindingsText(
  findings: HistoryFinding[],
  lang: HistoryLanguage | undefined,
  translate?: (key: string, lang: HistoryLanguage | undefined) => string
): string {
  return findings.map((finding) => {
    const code = finding.code.split(':')[0]
    const label = FINDING_KEYS[code] && translate ? translate(FINDING_KEYS[code], lang) : finding.code
    return `${label}${finding.sceneId ? ` · ${finding.sceneId}` : ''}`
  }).join('\n')
}

export function historyExampleBible(): Record<string, unknown> {
  return { ...structuredClone(historyFilmExample), targetDurationSec: 60 }
}
