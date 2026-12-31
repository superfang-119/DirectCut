// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { app } from 'electron'
import { randomUUID } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import type { CaseLibraryId, CaseLibraryItem, LoadCaseResult, MagicGhostClip, MagicShowOp, MagicShowPlan } from '../shared/desktopContracts'
import { getNativeAddon, markNativeProjectTouched } from './nativeBridge'
import { buildTelaShowcaseForStudio, TELA_SHOWCASE_ENTRIES, type TelaShowcaseEntry, type TelaShowcaseStudioRequest } from '../shared/telaShowcaseCatalog'
import { downloadTelaShowcaseVariant } from './telaShowcaseDownload'

export type { CaseLibraryId, CaseLibraryItem, LoadCaseResult }

interface RawCatalogEntry {
  id: CaseLibraryId
  template: string
  thumb: string
  aspect: '9:16' | '16:9'
  width: number
  height: number
  fps: number
  durationSec: number
  author: string
  category: 'shorts' | 'cinema' | 'montage' | 'podcast' | 'hdr'
  title: Record<string, string>
  subtitle: Record<string, string>
  prompt: string
  highlights: string[]
  clipCount: number
  assetCount: number
  recommendedExport: string
  source?: 'tela'
  targetSubMode?: string
  targetStage?: string
  targetSubview?: string
  variants?: TelaShowcaseEntry['variants']
}

interface RawCatalog {
  version?: number
  cases?: RawCatalogEntry[]
}

function toPosixPath(p: string): string {
  return p.replace(/\\/g, '/')
}

export function locateCasesDir(): string | null {
  const candidates = [
    resolve(app.getAppPath(), '..', '..', 'samples', 'cases'),
    resolve(app.getAppPath(), '..', '..', '..', '..', 'samples', 'cases'),
    resolve(__dirname, '..', '..', '..', '..', 'samples', 'cases'),
    resolve(process.cwd(), 'samples', 'cases'),
    resolve(process.cwd(), '..', '..', 'samples', 'cases'),
    resolve(process.resourcesPath, 'samples', 'cases')
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'catalog.json'))) return dir
  }
  return null
}

export function locateDemoMediaDir(): string | null {
  const candidates = [
    resolve(app.getAppPath(), '..', '..', 'samples', 'media'),
    resolve(app.getAppPath(), '..', '..', '..', '..', 'samples', 'media'),
    resolve(__dirname, '..', '..', '..', '..', 'samples', 'media'),
    resolve(process.cwd(), 'samples', 'media'),
    resolve(process.cwd(), '..', '..', 'samples', 'media'),
    resolve(process.resourcesPath, 'samples', 'media')
  ]
  for (const dir of candidates) {
    if (existsSync(dir)) return dir
  }
  return null
}

function readRawCatalog(casesDir: string): RawCatalogEntry[] {
  try {
    const raw = JSON.parse(readFileSync(join(casesDir, 'catalog.json'), 'utf-8')) as RawCatalog
    return [...(Array.isArray(raw.cases) ? raw.cases : []), ...TELA_SHOWCASE_ENTRIES]
  } catch {
    return [...TELA_SHOWCASE_ENTRIES]
  }
}

export function listCaseLibrary(): CaseLibraryItem[] {
  const casesDir = locateCasesDir()
  if (!casesDir) return []
  const entries = readRawCatalog(casesDir)
  return entries.map((entry) => {
    let thumbDataUrl = ''
    if (entry.thumb) {
      if (/^https:\/\//i.test(entry.thumb)) {
        thumbDataUrl = entry.thumb
      } else {
        const thumbPath = join(casesDir, entry.thumb)
        if (existsSync(thumbPath)) {
          try {
            const b64 = readFileSync(thumbPath).toString('base64')
            thumbDataUrl = `data:image/jpeg;base64,${b64}`
          } catch {
            thumbDataUrl = ''
          }
        }
      }
    }
    return {
      id: entry.id,
      aspect: entry.aspect,
      width: entry.width,
      height: entry.height,
      fps: entry.fps,
      durationSec: entry.durationSec,
      author: entry.author,
      category: entry.category,
      title: entry.title ?? { en: entry.id },
      subtitle: entry.subtitle ?? { en: '' },
      prompt: entry.prompt ?? '',
      highlights: Array.isArray(entry.highlights) ? entry.highlights : [],
      thumbDataUrl,
      clipCount: Number(entry.clipCount ?? 0),
      assetCount: Number(entry.assetCount ?? 0),
      recommendedExport: entry.recommendedExport ?? '',
      ...(entry.source ? { source: entry.source } : {}),
      ...(entry.targetSubMode ? { targetSubMode: entry.targetSubMode } : {}),
      ...(entry.targetStage ? { targetStage: entry.targetStage } : {}),
      ...(entry.targetSubview ? { targetSubview: entry.targetSubview } : {}),
      ...(entry.variants ? { variants: entry.variants } : {})
    }
  })
}

function buildShowDiffFallback(finalDoc: Record<string, unknown>): {
  ops: MagicShowOp[]
  ghostClips: MagicGhostClip[]
} {
  const proj = (finalDoc.project ?? finalDoc) as Record<string, unknown>
  const clips = Array.isArray(proj.clips) ? (proj.clips as Array<Record<string, unknown>>) : []
  const tracks = [
    ...(Array.isArray(proj.videoTracks) ? (proj.videoTracks as Array<Record<string, unknown>>) : []),
    ...(Array.isArray(proj.audioTracks) ? (proj.audioTracks as Array<Record<string, unknown>>) : [])
  ]
  const trackNameById = new Map<string, string>()
  for (const t of tracks) {
    if (typeof t.id === 'string' && typeof t.name === 'string') {
      trackNameById.set(t.id, t.name)
    }
  }

  const sorted = [...clips].sort((a, b) => Number(a.start ?? 0) - Number(b.start ?? 0))
  const ops: MagicShowOp[] = []
  const ghostClips: MagicGhostClip[] = []

  for (const c of sorted) {
    const id = typeof c.id === 'string' ? c.id : randomUUID()
    const trackID = typeof c.trackID === 'string' ? c.trackID : 'V1'
    const trackName = trackNameById.get(trackID) || trackID
    const kind = (typeof c.kind === 'string' ? c.kind : 'video') as MagicGhostClip['kind']
    const start = Number(c.start ?? 0)
    const duration = Math.max(0.1, Number(c.duration ?? 1))
    const assetID = typeof c.assetID === 'string' ? c.assetID : undefined
    const name = typeof c.name === 'string' ? c.name : id
    const linkID = typeof c.linkID === 'string' ? c.linkID : undefined

    ghostClips.push({ id, trackID, trackName, kind, start, duration, linkID, assetID, name })

    if (kind === 'text') {
      const textObj = (c.text as Record<string, unknown> | undefined) ?? {}
      const typedText = typeof textObj.text === 'string' ? textObj.text : name
      ops.push({
        id: `op_${id}_type`,
        kind: 'type',
        clipId: id,
        targetClipIds: [id],
        trackID,
        trackName,
        clipKind: kind,
        name,
        start,
        duration,
        typedText,
        label: `Title: ${typedText.slice(0, 28)}`
      })
    } else {
      ops.push({
        id: `op_${id}_place`,
        kind: 'place',
        clipId: id,
        targetClipIds: [id],
        assetId: assetID,
        trackID,
        trackName,
        clipKind: kind,
        name,
        linkID,
        start,
        duration,
        sourceStart: Number(c.sourceStart ?? 0),
        label: `Place ${name}`
      })
    }

    const grade = c.grade as Record<string, unknown> | undefined
    if (grade && typeof grade === 'object' && (grade.look || grade.exposure || grade.contrast || grade.saturation)) {
      ops.push({
        id: `op_${id}_grade`,
        kind: typeof grade.look === 'string' && grade.look ? 'look' : 'grade',
        clipId: id,
        targetClipIds: [id],
        trackID,
        trackName,
        start,
        duration,
        gradeDelta: {
          ...(typeof grade.look === 'string' && grade.look ? { look: grade.look } : {}),
          ...(typeof grade.exposure === 'number' ? { exposure: grade.exposure } : {}),
          ...(typeof grade.contrast === 'number' ? { contrast: grade.contrast } : {}),
          ...(typeof grade.saturation === 'number' ? { saturation: grade.saturation } : {})
        },
        label: typeof grade.look === 'string' && grade.look ? `Look: ${grade.look}` : `Grade ${name}`
      })
    }

    const tr = c.transitionIn as Record<string, unknown> | undefined
    if (tr && typeof tr.kind === 'string' && tr.kind !== 'none') {
      ops.push({
        id: `op_${id}_tr`,
        kind: 'transition',
        clipId: id,
        targetClipIds: [id],
        trackID,
        trackName,
        start,
        duration: Number(tr.duration ?? 0.35),
        transitionKind: tr.kind as MagicShowOp['transitionKind'],
        label: `Transition: ${tr.kind}`
      })
    }

    const gainDb = typeof c.gainDb === 'number' ? c.gainDb : 0
    if (Math.abs(gainDb) >= 0.5) {
      ops.push({
        id: `op_${id}_gain`,
        kind: 'gain',
        clipId: id,
        targetClipIds: [id],
        trackID,
        trackName,
        start,
        duration,
        gainDb,
        label: `Gain ${gainDb > 0 ? '+' : ''}${gainDb.toFixed(1)} dB`
      })
    }
  }

  return { ops, ghostClips }
}

export async function loadCaseTemplate(
  caseId: string,
  mode: 'direct' | 'animated' = 'direct',
  variantId = ''
): Promise<LoadCaseResult> {
  const casesDir = locateCasesDir()
  if (!casesDir) {
    return {
      ok: false,
      caseId,
      title: '',
      mode,
      error: 'Built-in Case Library directory (samples/cases) not found.'
    }
  }
  const entries = readRawCatalog(casesDir)
  const entry = entries.find((c) => c.id === caseId)
  if (!entry) {
    return {
      ok: false,
      caseId,
      title: '',
      mode,
      error: `Unknown case id: ${caseId}`
    }
  }

  try {
    let rawTpl = ''
    let showcase: TelaShowcaseStudioRequest | undefined
    let targetSubMode = entry.targetSubMode
    let targetStage = entry.targetStage
    let targetSubview = entry.targetSubview
    if (entry.variants && entry.variants.length > 0) {
      const variant = entry.variants.find((item) => item.id === variantId) || entry.variants[0]
      const filePath = await downloadTelaShowcaseVariant(join(app.getPath('userData'), 'TelaShowcaseCache', entry.id), variant)
      const probe = getNativeAddon()?.probeMedia(filePath)
      showcase = buildTelaShowcaseForStudio(entry as TelaShowcaseEntry, variant, filePath, {
        durationSec: probe?.duration,
        width: probe?.width,
        height: probe?.height,
        fps: probe?.fps,
        hasAudio: probe?.hasAudio
      })
      targetSubMode = variant.targetSubMode
      targetStage = variant.targetStage
      targetSubview = variant.targetSubview
    } else {
      const tplPath = join(casesDir, entry.template)
      if (!existsSync(tplPath)) {
        return {
          ok: false,
          caseId,
          title: entry.title?.en || entry.id,
          mode,
          error: `Case template file missing: ${entry.template}`
        }
      }
      const casesMediaDir = toPosixPath(join(casesDir, 'media'))
      const demoMediaDir = toPosixPath(locateDemoMediaDir() ?? join(casesDir, '..', 'media'))
      rawTpl = readFileSync(tplPath, 'utf-8')
        .replace(/\{\{CASES_MEDIA\}\}/g, casesMediaDir)
        .replace(/\{\{DEMO_MEDIA\}\}/g, demoMediaDir)
    }

    if (showcase) {
      const title = entry.title?.en || entry.id
      return {
        ok: true,
        caseId: entry.id,
        title,
        mode: 'direct',
        showcase,
        summary: title,
        ...(targetSubMode ? { targetSubMode } : {}),
        ...(targetStage ? { targetStage } : {}),
        ...(targetSubview ? { targetSubview } : {})
      }
    }

    const finalDoc = JSON.parse(rawTpl) as Record<string, unknown>
    const finalRoomJson = JSON.stringify(finalDoc)

    const baseDoc = JSON.parse(rawTpl) as Record<string, unknown>
    const baseProj = (baseDoc.project ?? baseDoc) as Record<string, unknown>
    baseProj.clips = []
    delete baseProj.markers
    delete baseProj.captions
    const baseRoomJson = JSON.stringify(baseDoc)

    const title = entry.title?.en || entry.id
    const addon = getNativeAddon()
    const summary = `${title} · ${entry.clipCount} clips (${entry.aspect})`
    if (mode !== 'animated') {
      if (addon?.setProjectJson) {
        markNativeProjectTouched()
        addon.setProjectJson(finalRoomJson, `${entry.id}.room`, '')
      }
      return {
        ok: true,
        caseId: entry.id,
        title,
        mode: 'direct',
        roomJson: finalRoomJson,
        summary,
        ...(targetSubMode ? { targetSubMode } : {}),
        ...(targetStage ? { targetStage } : {}),
        ...(targetSubview ? { targetSubview } : {})
      }
    }

    let ops: MagicShowOp[] = []
    let ghostClips: MagicGhostClip[] = []
    if (addon?.buildMagicShowDiff) {
      try {
        const diffObj = JSON.parse(addon.buildMagicShowDiff(baseRoomJson, finalRoomJson)) as {
          planOps?: MagicShowOp[]
          ghostClips?: MagicGhostClip[]
        }
        if (Array.isArray(diffObj.planOps)) ops = diffObj.planOps
        if (Array.isArray(diffObj.ghostClips)) ghostClips = diffObj.ghostClips
      } catch {
        // fallback below
      }
    }
    if (ops.length === 0) {
      const fb = buildShowDiffFallback(finalDoc)
      ops = fb.ops
      ghostClips = fb.ghostClips
    }

    const showPlan: MagicShowPlan = {
      id: randomUUID(),
      agent: 'Case Library',
      color: '#F59E0B',
      summary: `${title} (${ops.length} edits)`,
      detail: `${entry.author} · ${entry.aspect} · ${entry.recommendedExport}`,
      baseRoomJson,
      finalRoomJson,
      ops,
      ghostClips,
      source: 'magic'
    }

    return {
      ok: true,
      caseId: entry.id,
      title,
      mode: 'animated',
      roomJson: finalRoomJson,
      baseRoomJson,
      showPlan,
      summary: showPlan.summary,
      ...(targetSubMode ? { targetSubMode } : {}),
      ...(targetStage ? { targetStage } : {}),
      ...(targetSubview ? { targetSubview } : {})
    }
  } catch (err) {
    return {
      ok: false,
      caseId,
      title: entry.title?.en || entry.id,
      mode,
      error: err instanceof Error ? err.message : String(err)
    }
  }
}
