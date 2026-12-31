// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { Project } from '../types/project'

export type CapcutTargetVariant = 'cc' | 'lv'

export interface NormalizedImportWarning {
  code: string
  message: string
  segmentId: string
  materialId: string
  feature: string
  rawPreserved: boolean
  severity: string
}

export interface ImportWarningGroup {
  feature: string
  warnings: NormalizedImportWarning[]
}

export type ImportWarningLocation =
  | { kind: 'clip'; timeSec: number; clipId: string; segmentId: string }
  | { kind: 'caption'; timeSec: number; captionId: string; segmentId: string }

export type CapcutExportBlockReason = 'exporting' | 'target_exists' | 'empty_timeline' | null

export interface CapcutExportSummary {
  draftDir: string
  variant: string
  assetCount: number
  clipCount: number
  captionCount: number
  registeredAssetCount: number
  roundtripOk: boolean | null
  nativeReadback: string
  outputEncryption: string
  warningsCount: number
  warnings: NormalizedImportWarning[]
  losslessAdvanced: boolean | null
  unexportedTimelines: Array<{ id: string; name: string }>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function finiteNumber(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function sanitizeCapcutDraftName(raw: unknown): string {
  let name = String(raw ?? '').trim().replace(/\.(capcut|room|dcut|cutplay)$/i, '')
  name = name.replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '_').trim()
  name = name.replace(/[.\s]+$/g, '').slice(0, 100).replace(/[.\s]+$/g, '')
  return name || 'DirectCut_Export'
}

export function resolveCapcutSourceVariant(project: unknown): CapcutTargetVariant | null {
  const pkg = asRecord(asRecord(project)?.capcutSource)
  const v = typeof pkg?.variant === 'string' ? pkg.variant.trim().toLowerCase() : ''
  return v === 'cc' || v === 'lv' ? v : null
}

export function resolveCapcutTargetVariant(
  project: unknown,
  requested?: string
): { variant: CapcutTargetVariant; locked: boolean; conflict: boolean } {
  const source = resolveCapcutSourceVariant(project)
  if (source) {
    const req = String(requested ?? '').trim().toLowerCase()
    return { variant: source, locked: true, conflict: req !== '' && req !== source }
  }
  return { variant: requested === 'lv' ? 'lv' : 'cc', locked: false, conflict: false }
}

export function buildCapcutDraftOutputPath(exportDir: unknown, safeName: unknown): string {
  const dir = String(exportDir ?? '').trim()
  if (!dir) return ''
  const clean = sanitizeCapcutDraftName(safeName)
  const trimmedDir = dir.replace(/[\\/]+$/, '')
  const sep = dir.includes('\\') ? '\\' : '/'
  return `${trimmedDir}${sep}${clean}.capcut`
}

export function getCaptionEndSec(project: unknown): number {
  const caps = asRecord(asRecord(project)?.captions)
  const overrides = Array.isArray(caps?.overrides) ? caps.overrides : []
  let maxEnd = 0
  for (const item of overrides) {
    const ov = asRecord(item)
    if (!ov) continue
    const start = finiteNumber(ov.time, 0)
    const end = ov.end !== undefined && ov.end !== null ? finiteNumber(ov.end, start) : start
    if (end > maxEnd) maxEnd = end
  }
  return maxEnd
}

export interface UnsupportedCapcutClip {
  id: string
  kind: string
  reason: 'unsupported_kind' | 'unbound_asset' | 'asset_kind_mismatch'
}

export function findUnsupportedCapcutClips(project: unknown): UnsupportedCapcutClip[] {
  const p = asRecord(project)
  if (!p) return []
  const clips = Array.isArray(p.clips) ? p.clips : []
  const assets = Array.isArray(p.assets) ? p.assets : []
  const out: UnsupportedCapcutClip[] = []
  for (const raw of clips) {
    const c = asRecord(raw)
    if (!c) continue
    const id = typeof c.id === 'string' ? c.id : ''
    const kind = typeof c.kind === 'string' ? c.kind : ''
    if (kind !== 'video' && kind !== 'audio' && kind !== 'image') {
      out.push({ id, kind, reason: 'unsupported_kind' })
      continue
    }
    const assetId = typeof c.assetID === 'string' && c.assetID ? c.assetID : typeof c.assetId === 'string' ? c.assetId : ''
    const asset = assetId ? assets.map((a) => asRecord(a)).find((a) => a && a.id === assetId) : undefined
    if (!asset) {
      out.push({ id, kind, reason: 'unbound_asset' })
      continue
    }
    if ((kind === 'audio') !== (asset.kind === 'audio')) {
      out.push({ id, kind, reason: 'asset_kind_mismatch' })
    }
  }
  return out
}

export function evaluateCapcutExportBlock(input: {
  format: string
  clipCount: number
  durationSec: number
  captionCount: number
  targetExists?: boolean
  exporting?: boolean
}): CapcutExportBlockReason {
  if (input.exporting) return 'exporting'
  if (input.format === 'capcut_draft') {
    if (input.targetExists) return 'target_exists'
    if (input.clipCount > 0 && input.durationSec > 0) return null
    if (input.captionCount > 0) return null
    return 'empty_timeline'
  }
  return input.clipCount === 0 || input.durationSec <= 0 ? 'empty_timeline' : null
}

export function normalizeImportWarnings(warnings: unknown): NormalizedImportWarning[] {
  if (!Array.isArray(warnings)) return []
  return warnings.map((raw) => {
    const w = asRecord(raw) ?? {}
    const featureRaw = typeof w.feature === 'string' ? w.feature.trim() : ''
    return {
      code: typeof w.code === 'string' ? w.code : String(w.code ?? ''),
      message: typeof w.message === 'string' ? w.message : String(w.message ?? ''),
      segmentId: typeof w.segmentId === 'string' ? w.segmentId : '',
      materialId: typeof w.materialId === 'string' ? w.materialId : '',
      feature: featureRaw || 'other',
      rawPreserved: w.rawPreserved === true,
      severity: typeof w.severity === 'string' && w.severity ? w.severity : 'warning'
    }
  })
}

export function groupImportWarnings(warnings: unknown): ImportWarningGroup[] {
  const byFeature = new Map<string, NormalizedImportWarning[]>()
  for (const item of normalizeImportWarnings(warnings)) {
    const list = byFeature.get(item.feature) ?? []
    list.push(item)
    byFeature.set(item.feature, list)
  }
  return [...byFeature.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([feature, items]) => ({ feature, warnings: items }))
}

export function summarizeCapcutExportResult(data: unknown): CapcutExportSummary {
  const d = asRecord(data) ?? {}
  const report = asRecord(d.report) ?? {}
  const roundtrip = asRecord(d.roundtrip) ?? asRecord(report.roundtrip) ?? {}
  const advancedSync = asRecord(report.advancedSync)
  const warnings = normalizeImportWarnings(report.warnings ?? d.warnings)
  const draftDir = String(d.draft_dir || d.file || report.draftDir || '')
  const lossless = typeof advancedSync?.losslessAdvanced === 'boolean'
    ? advancedSync.losslessAdvanced
    : typeof report.losslessAdvanced === 'boolean'
      ? report.losslessAdvanced
      : null
  const rawUnexported = Array.isArray(report.unexportedTimelines) ? report.unexportedTimelines : []
  const unexportedTimelines = rawUnexported
    .map((item) => {
      if (typeof item === 'string') return item.trim() ? { id: item.trim(), name: item.trim() } : null
      const rec = asRecord(item)
      if (!rec) return null
      const id = typeof rec.id === 'string' ? rec.id : ''
      const name = typeof rec.name === 'string' && rec.name.trim() ? rec.name : id
      return id || name ? { id, name: name || id } : null
    })
    .filter((v): v is { id: string; name: string } => v !== null)
  return {
    draftDir,
    variant: typeof report.variant === 'string' ? report.variant : typeof d.variant === 'string' ? d.variant : '',
    assetCount: finiteNumber(report.assetCount),
    clipCount: finiteNumber(report.clipCount),
    captionCount: finiteNumber(report.captionCount),
    registeredAssetCount: finiteNumber(report.registeredAssetCount),
    roundtripOk: typeof roundtrip.ok === 'boolean' ? roundtrip.ok : null,
    nativeReadback: String(report.nativeReadback ?? d.nativeReadback ?? 'unverified'),
    outputEncryption: typeof report.outputEncryption === 'string' && report.outputEncryption
      ? report.outputEncryption
      : typeof d.output_encryption === 'string' && d.output_encryption
        ? d.output_encryption
        : 'plaintext',
    warningsCount: warnings.length,
    warnings,
    losslessAdvanced: lossless,
    unexportedTimelines
  }
}

export function resolveImportWarningLocation(warning: unknown, project: Project): ImportWarningLocation | null {
  const w = asRecord(warning)
  if (!w || !project) return null
  const segmentId = typeof w.segmentId === 'string' ? w.segmentId : ''
  if (!segmentId) return null

  const clips = Array.isArray(project.clips) ? project.clips : []
  const clip = clips.find((c) => {
    const cs = asRecord((c as unknown as Record<string, unknown>).capcutSource)
    return c.id === segmentId || cs?.segmentId === segmentId
  })
  if (clip) {
    const timeSec = Number.isFinite(clip.start) ? clip.start : 0
    return { kind: 'clip', timeSec, clipId: clip.id, segmentId }
  }

  const overrides = Array.isArray(project.captions?.overrides) ? project.captions!.overrides! : []
  let caption = overrides.find((ov) => ov.id === segmentId || ov.segmentId === segmentId)
  if (!caption) {
    const capSegments = project.captions?.capcutSegments
    if (Array.isArray(capSegments)) {
      const segEntry = capSegments
        .map((entry) => asRecord(entry))
        .find((entry) => entry?.segmentId === segmentId)
      const captionId = typeof segEntry?.captionId === 'string' ? segEntry.captionId : ''
      if (captionId) caption = overrides.find((ov) => ov.id === captionId)
    }
  }
  if (caption && Number.isFinite(caption.time)) {
    return { kind: 'caption', timeSec: caption.time, captionId: caption.id || '', segmentId }
  }
  return null
}
