import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  amendUndoStep,
  applyClipAttributesToProject,
  applyTimelineTrimClipsToProject,
  buildDynamicCaptionBlocks,
  clampTransformOffsets,
  clipReversedFrom,
  cloneClipDeep,
  closeAllGaps,
  collectCarriedClipIds,
  computeTransitionHandleRoom,
  cropProjectToRange,
  defaultCaptionTrack,
  defaultColorGrade,
  defaultTextStyle,
  expandLinkedClipIds,
  extractClipAttributes,
  fitClipTransform,
  freezeClipAtPlayhead,
  hasCustomColorGrade,
  makeDefaultProject,
  makeRoomForTransitions,
  normalizeCaptionStyle,
  normalizeLoadedProject,
  normalizeMagicHistory,
  normalizeMediaFolderDiskPath,
  normalizeModelRegistryData,
  normalizeProjectTransitionKind,
  pullLeftAvoidingObstacles,
  resolveCaptionOutline,
  resolveOverlapsInProject,
  retimeClipDuration,
  rippleTrimHead,
  rippleTrimTail,
  shiftClipTransform,
  slipProjectClip,
  speedRampMirrored,
  speedRampSourceAt,
  speedRampSpan,
  splitProjectAt,
  trimClipHeadTo,
  trimClipTailTo,
  validateLocalBrainSlots,
  type Clip,
  type MediaAsset,
  type Project,
  type SpeedRamp,
  type UndoAmendMeta
} from '../project.ts'
import {
  CAPTION_ROW_H,
  DEFAULT_ROW_H,
  RULER_H,
  clampPointInRect,
  clampRectToViewport,
  computeAssetFallbackCardRect,
  computeFollowScrollX,
  computeFollowTrackScrollTop,
  computeTrackLayoutRows,
  hitTestTrackAtY,
  isYInCaptionRow,
  isYInRuler,
  orderedTracksForProject,
  pickActiveVisualTrackIdAtTime,
  pixelXToTime,
  timeToPixelX,
  totalTimelineContentHeight,
  tracksTopOffset
} from '../../utils/timelineLayout.ts'
import { computePboPingPongPlan, resolveFallbackPreviewBackend } from '../../utils/webglPreview.ts'
import {
  DEFAULT_RELEASE_REPO_SLUG,
  buildAppcastXml,
  buildLatestYml,
  buildSha256Sums,
  checkVersionConsistency,
  computeBufferDigests,
  extractCppMcpVersion,
  inspectSigningEnv,
  resolveLatestYmlFilename
} from '../../../../../../../scripts/release.mjs'
import {
  BUILTIN_LOOK_NAMES,
  CAPTION_ANCHORS,
  CAPTION_MOTIONS,
  CAPTION_STYLE_PRESETS,
  FX_PRESETS,
  KEYFRAME_PROPERTIES,
  NAMED_LAYOUT_PRESETS,
  TEXT_ANIMATION_CATEGORIES,
  TEXT_ANIMATION_PRESETS,
  TRANSITION_PRESETS,
  computeCaptionTranslationFingerprint,
  computeSlipSourceStart,
  evaluateKeyframes,
  isCaptionTranslationStale,
  normalizeTransitionKind,
  splitKeyframesMapAt,
  trimKeyframesHead,
  trimKeyframesTail
} from '../../../../shared/wave2Catalog.ts'
import {
  buildMcpAboutPayload,
  classifyProjectLoadError,
  computeProjectContentHash,
  mapMagicEngineToProvider,
  mapProviderToMagicEngine,
  mergeExportQueueSnapshots,
  normalizeMagicEffort,
  normalizePreviewBackendLabel,
  resolveShortcutActionId
} from '../../../../shared/mcpBridgeHelpers.ts'
import {
  CLAUDE_CLI_DISALLOWED_BUILTIN_TOOLS,
  STATIC_EDITOR_SYSTEM_PREFIX,
  buildClaudeCliArgs,
  buildMultimodalImageFollowupMessage,
  buildPartialProposalProject,
  buildPrefixCachedSystemPrompt,
  compactConversationMessages,
  countClaudeStreamToolDelta,
  createAutoVerifyStateMachine,
  extractMcpToolPayload,
  isLikelyVisionCapableModel,
  redactSensitiveText,
  stripMagicHistoryForRollback,
  type OrchestratorChatMessage
} from '../../../../shared/magicLoopHelpers.ts'
import {
  ALL_AGENT_CLIENT_IDS,
  isJsonMcpServerRegistered,
  removeJsonMcpServerAtomic,
  resolveAgentConfigPath,
  upsertJsonMcpServerAtomic
} from '../../../../shared/agentConfigHelpers.ts'
import {
  FileVersionStore,
  MAX_AUTO_VERSIONS,
  computeProjectVersionKey,
  isSafeVersionFilename,
  resolveSafeVersionFilePath
} from '../../../../shared/versionStoreHelpers.ts'
import { isShortcutAllowedOnSurface, resolveShortcutSurface } from '../../../../shared/shortcutSurface.ts'
import {
  BRAND_APP_ID,
  BRAND_MCP_BUILTIN_NAME,
  BRAND_NAME,
  BRAND_REPO_SLUG,
  BRAND_SLUG,
  getBrandEnv,
  isBrandEnvTrue,
  isSupportedProjectFilePath,
  readBrandStorage,
  removeBrandStorage,
  writeBrandStorage
} from '../../../../shared/brand.ts'

function approx(actual: number, expected: number, eps = 1e-4, msg?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${msg ?? 'approx mismatch'}: expected ${expected} ± ${eps}, got ${actual}`
  )
}

function makeVideoClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: overrides.id ?? 'CLIP-1',
    trackID: overrides.trackID ?? 'V1',
    kind: overrides.kind ?? 'video',
    assetID: overrides.assetID ?? 'ASSET-1',
    start: overrides.start ?? 0,
    duration: overrides.duration ?? 6,
    sourceStart: overrides.sourceStart ?? 0,
    speed: overrides.speed ?? 1,
    fadeIn: overrides.fadeIn ?? 0,
    fadeOut: overrides.fadeOut ?? 0,
    gainDB: overrides.gainDB ?? 0,
    color: { r: 0, g: 0, b: 0, a: 1 },
    text: defaultTextStyle(''),
    grade: defaultColorGrade(),
    ...overrides
  }
}

function makeMinimalProject(clips: Clip[]): Project {
  return {
    width: 1920,
    height: 1080,
    fps: 30,
    settingsLocked: false,
    videoTracks: [
      { id: 'V1', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 },
      { id: 'V2', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: true, duckDB: -12 }
    ],
    audioTracks: [
      { id: 'A1', kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 },
      { id: 'A2', kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: true, duckDB: -12 }
    ],
    clips,
    assets: [
      { id: 'ASSET-1', name: 'interview.mp4', path: '/media/interview.mp4', kind: 'video', duration: 20, width: 1920, height: 1080, fps: 30, hasAudio: true }
    ]
  }
}

describe('SpeedRamp Simpson integration & bisection inversion', () => {
  const ramp: SpeedRamp = {
    inFrom: 1.0,
    inTo: 3.0,
    outFrom: 7.0,
    outTo: 9.0,
    startSpeed: 1.0,
    endSpeed: 0.5
  }

  it('round-trips speedRampSpan and speedRampSourceAt across all segments', () => {
    const mid = 2.5
    for (const sEnd of [0.5, 1.8, 3.0, 5.2, 8.1, 10.5]) {
      const dt = speedRampSpan(ramp, 0, sEnd, mid)
      assert.ok(dt > 0, `expected positive elapsed time for sEnd=${sEnd}`)
      const solved = speedRampSourceAt(ramp, 0, dt, mid)
      approx(solved, sEnd, 1e-4, `round-trip at sEnd=${sEnd}`)
    }
  })

  it('matches exact linear integral on flat plateau and mirrors cleanly on reverse', () => {
    // Between inTo=3 and outFrom=7 speed is constant mid=2.0 -> 4s source takes 2.0s timeline
    approx(speedRampSpan(ramp, 3.0, 7.0, 2.0), 2.0, 1e-9)

    const mirrored = speedRampMirrored(ramp, 10.0)
    approx(mirrored.inFrom, 1.0, 1e-9)
    approx(mirrored.inTo, 3.0, 1e-9)
    approx(mirrored.outFrom, 7.0, 1e-9)
    approx(mirrored.outTo, 9.0, 1e-9)
    approx(mirrored.startSpeed, 0.5, 1e-9)
    approx(mirrored.endSpeed, 1.0, 1e-9)
  })
})

describe('retimeClipDuration', () => {
  it('retimes constant speed, speed ramp, extreme high speed floor, and freeze frame', () => {
    const clip = makeVideoClip({ duration: 4.0, sourceStart: 0, speed: 1.0 })
    approx(retimeClipDuration(clip, 2.0, undefined, 30), 2.0, 1e-6)
    approx(retimeClipDuration(clip, 0.5, undefined, 30), 8.0, 1e-6)

    // Extreme speed must never collapse below 1 frame duration (1/fps)
    const tiny = makeVideoClip({ duration: 0.1, sourceStart: 0, speed: 1.0 })
    approx(retimeClipDuration(tiny, 100, undefined, 25), 1 / 25, 1e-6)

    // Speed ramp retiming integrates exact source span
    const ramp: SpeedRamp = { inFrom: 0, inTo: 1, outFrom: 3, outTo: 4, startSpeed: 1, endSpeed: 1 }
    const rampDur = retimeClipDuration(clip, 2.0, ramp, 30)
    assert.ok(rampDur > 2.0 && rampDur < 4.0, `expected ramp duration between 2s and 4s, got ${rampDur}`)

    // Frozen clip keeps its hold duration regardless of speed
    const frozen = makeVideoClip({ duration: 3.5, freeze: true })
    approx(retimeClipDuration(frozen, 4.0, undefined, 30), 3.5, 1e-6)
  })
})

describe('ZoomMove & AxisMove transform fitting and shifting on trim', () => {
  it('fits keyframes inside new clip length and shifts them on head trim', () => {
    const clip = makeVideoClip({
      start: 2.0,
      duration: 10.0,
      transform: {
        scale: 1.2,
        x: 0.05,
        y: -0.05,
        zoom: { mode: 'in', from: 1.0, p1: 1.0, p2: 3.0, p3: 7.0, p4: 9.0, smooth: true },
        xMove: { mode: 'in_out', from: 0, p1: 2.0, p2: 4.0, p3: 6.0, p4: 8.0, smooth: true }
      }
    })

    const fitted = fitClipTransform(clip.transform, 5.0)
    assert.ok(fitted?.zoom && fitted?.xMove)
    approx(fitted.zoom.p1, 1.0)
    approx(fitted.zoom.p2, 3.0)
    approx(fitted.zoom.p3, 5.0)
    approx(fitted.zoom.p4, 5.0)
    assert.equal(fitted.xMove.mode, 'inOut', 'legacy snake_case in_out mode normalizes to inOut')

    const shifted = shiftClipTransform(clip.transform, 2.5, 7.5)
    assert.ok(shifted?.zoom)
    approx(shifted.zoom.p1, 0.0)
    approx(shifted.zoom.p2, 0.5)
    approx(shifted.zoom.p3, 4.5)
    approx(shifted.zoom.p4, 6.5)

    const headTrimmed = trimClipHeadTo(clip, 4.0)
    approx(headTrimmed.start, 4.0)
    approx(headTrimmed.duration, 8.0)
    approx(headTrimmed.sourceStart, 2.0)
    approx(headTrimmed.transform?.zoom?.p2 ?? -1, 1.0)

    const tailTrimmed = trimClipTailTo(clip, 6.0)
    approx(tailTrimmed.duration, 4.0)
    approx(tailTrimmed.transform?.zoom?.p4 ?? -1, 4.0)
  })
})

describe('clampTransformOffsets (normal vs masked PiP freedom)', () => {
  it('clamps unmasked zoomed clips to prevent black borders', () => {
    // At scale 1.5, maxOff = (1.5 - 1) * 0.5 = 0.25
    const clamped = clampTransformOffsets({ scale: 1.5, x: 0.8, y: -0.6 }, false)
    approx(clamped.x, 0.25)
    approx(clamped.y, -0.25)
  })

  it('exempts masked PiP clips so users can freely position them up to ±1.0', () => {
    const pip = clampTransformOffsets({ scale: 1.5, x: 0.72, y: -0.65 }, true)
    approx(pip.x, 0.72)
    approx(pip.y, -0.65)
    const extreme = clampTransformOffsets({ scale: 1.5, x: 1.8, y: -1.4 }, true)
    approx(extreme.x, 1.0)
    approx(extreme.y, -1.0)
  })
})

describe('CaptionStyle.outline normalization & project schema migration', () => {
  it('handles boolean outline, numeric legacy outline, and false disable cleanly', () => {
    assert.deepEqual(resolveCaptionOutline({ size: 64, y: 0.8, highlight: true, outline: true, outlineWidth: 7 }), {
      enabled: true,
      width: 7
    })
    assert.deepEqual(resolveCaptionOutline({ size: 64, y: 0.8, highlight: true, outline: false, outlineWidth: 7 }), {
      enabled: false,
      width: 0
    })
    assert.deepEqual(resolveCaptionOutline({ size: 64, y: 0.8, highlight: true, outline: 6 }), {
      enabled: true,
      width: 6
    })
    assert.deepEqual(resolveCaptionOutline({ size: 64, y: 0.8, highlight: true, outline: 0 }), {
      enabled: false,
      width: 0
    })

    const norm = normalizeCaptionStyle({ size: 60, y: 0.78, highlight: true, outline: 8 })
    assert.equal(norm.outline, true)
    assert.equal(norm.outlineWidth, 8)
  })

  it('upgrades legacy untouched Levels midtones=0.5 to 1.0 and normalizes captions in normalizeLoadedProject', () => {
    const proj = makeDefaultProject()
    proj.captions = {
      ...defaultCaptionTrack(),
      style: { size: 58, y: 0.8, highlight: true, outline: 4 }
    }
    proj.clips[0] = {
      ...proj.clips[0],
      levels: { on: false, black: 0, white: 1, midtones: 0.5 }
    }
    const loaded = normalizeLoadedProject(proj)
    assert.equal(loaded.captions?.style.outline, true)
    assert.equal(loaded.captions?.style.outlineWidth, 4)
    approx(loaded.clips[0].levels?.midtones ?? 0, 1.0)
    assert.equal(hasCustomColorGrade(defaultColorGrade()), false)
    assert.equal(hasCustomColorGrade({ ...defaultColorGrade(), exposure: 0.4 }), true)
  })
})

describe('expandLinkedClipIds with locked track protection', () => {
  it('expands unlocked linked video+audio partners and respects locked tracks', () => {
    const vClip = makeVideoClip({ id: 'V-A', trackID: 'V1', linkID: 'LINK-1' })
    const aClip = makeVideoClip({ id: 'A-A', trackID: 'A1', kind: 'audio', linkID: 'LINK-1' })
    const lockedPartner = makeVideoClip({ id: 'A-LOCKED', trackID: 'A2', kind: 'audio', linkID: 'LINK-1' })
    const proj = makeMinimalProject([vClip, aClip, lockedPartner])

    const unlockedOnly = expandLinkedClipIds(proj, ['V-A'], false)
    assert.deepEqual(Array.from(unlockedOnly).sort(), ['A-A', 'V-A'])

    const withLocked = expandLinkedClipIds(proj, ['V-A'], true)
    assert.deepEqual(Array.from(withLocked).sort(), ['A-A', 'A-LOCKED', 'V-A'])
  })
})

describe('resolveOverlapsInProject (overwrite, split-middle, link cleanup)', () => {
  it('splits an underlying clip in two when an inserted clip lands in the middle', () => {
    const base = makeVideoClip({ id: 'BASE', trackID: 'V1', start: 0, duration: 10, sourceStart: 0 })
    const insert = makeVideoClip({ id: 'INS', trackID: 'V1', start: 3, duration: 2, sourceStart: 0 })
    const proj = makeMinimalProject([base, insert])

    const resolved = resolveOverlapsInProject(proj, new Set(['INS']))
    const onV1 = resolved.clips.filter((c) => c.trackID === 'V1').sort((a, b) => a.start - b.start)
    assert.equal(onV1.length, 3)
    approx(onV1[0].start, 0)
    approx(onV1[0].duration, 3)
    assert.equal(onV1[1].id, 'INS')
    approx(onV1[2].start, 5)
    approx(onV1[2].duration, 5)
    approx(onV1[2].sourceStart, 5)
  })

  it('removes completely covered clips and clears orphaned linkIDs', () => {
    const vOld = makeVideoClip({ id: 'VOLD', trackID: 'V1', start: 2, duration: 2, linkID: 'L1' })
    const aOld = makeVideoClip({ id: 'AOLD', trackID: 'A1', kind: 'audio', start: 2, duration: 2, linkID: 'L1' })
    const vNew = makeVideoClip({ id: 'VNEW', trackID: 'V1', start: 1, duration: 4 })
    const proj = makeMinimalProject([vOld, aOld, vNew])

    const resolved = resolveOverlapsInProject(proj, new Set(['VNEW']))
    assert.equal(resolved.clips.some((c) => c.id === 'VOLD'), false)
    const survivingAudio = resolved.clips.find((c) => c.id === 'AOLD')
    assert.ok(survivingAudio)
    assert.equal(survivingAudio.linkID, undefined, 'orphaned linkID must be cleared')
  })
})

describe('makeRoomForTransitions', () => {
  it('closes tiny seam gap and clamps transition duration to 90% of shorter neighbor', () => {
    const c1 = makeVideoClip({ id: 'C1', trackID: 'V1', start: 0, duration: 1.0 })
    const c2 = makeVideoClip({ id: 'C2', trackID: 'V1', start: 1.12, duration: 3.0 })
    const proj = makeMinimalProject([c1, c2])

    const next = makeRoomForTransitions(proj, 'C2', 2.0, 'dissolve')
    const updated = next.clips.find((c) => c.id === 'C2')
    assert.ok(updated)
    approx(updated.start, 1.0, 1e-4, '0.12s seam gap should snap closed')
    assert.equal(updated.transitionIn?.kind, 'dissolve')
    approx(updated.transitionIn?.duration ?? 0, 0.9, 1e-4, 'clamped to 90% of 1.0s preceding clip')
  })
})

describe('buildDynamicCaptionBlocks (C1 dynamic word stream + fixes + overrides)', () => {
  it('maps word transcripts through clip timing, deduplicates linked clips, applies captionFixes, and merges overrides', () => {
    const vClip = makeVideoClip({ id: 'V1C', trackID: 'V1', start: 1.0, duration: 5.0, sourceStart: 2.0, speed: 1.0, linkID: 'LK' })
    const aClip = makeVideoClip({ id: 'A1C', trackID: 'A1', kind: 'audio', start: 1.0, duration: 5.0, sourceStart: 2.0, speed: 1.0, linkID: 'LK' })
    const proj = makeMinimalProject([vClip, aClip])
    proj.captionFixes = {
      editrom: 'OpenEditroom'
    }
    proj.captions = {
      ...defaultCaptionTrack(),
      overrides: [{ time: 7.0, text: 'Manual Outro Title' }]
    }

    const blocks = buildDynamicCaptionBlocks(proj, {
      '/media/interview.mp4': [
        { start: 0.5, end: 1.0, text: 'trimmed_out' },
        { start: 2.0, end: 2.4, text: 'Welcome' },
        { start: 2.45, end: 2.9, text: 'to' },
        { start: 2.95, end: 3.5, text: 'editrom' },
        { start: 5.2, end: 5.8, text: 'Fast' },
        { start: 5.85, end: 6.4, text: 'editing' }
      ]
    })

    // 2 transcript blocks (split by >0.45s pause between 3.5 and 5.2) + 1 manual override = 3 blocks
    assert.equal(blocks.length, 3)
    assert.equal(blocks[0].source, 'transcript')
    assert.equal(blocks[0].text, 'Welcome to OpenEditroom')
    approx(blocks[0].start, 1.0)
    assert.equal(blocks[1].text, 'Fast editing')
    approx(blocks[1].start, 4.2)
    assert.equal(blocks[2].source, 'override')
    assert.equal(blocks[2].text, 'Manual Outro Title')
    approx(blocks[2].start, 7.0)
  })
})

describe('Timeline split, ripple trim, and closeAllGaps', () => {
  it('splits, ripple-trims head/tail, and closes gaps cleanly without mutating locked tracks', () => {
    const c1 = makeVideoClip({ id: 'C1', trackID: 'V1', start: 1.0, duration: 4.0, sourceStart: 0 })
    const c2 = makeVideoClip({ id: 'C2', trackID: 'V1', start: 7.0, duration: 3.0, sourceStart: 0 })
    const locked = makeVideoClip({ id: 'LOCK', trackID: 'V2', start: 5.0, duration: 2.0 })
    const proj = makeMinimalProject([c1, c2, locked])

    const closed = closeAllGaps(proj)
    assert.equal(closed.changed, true)
    approx(closed.project.clips.find((c) => c.id === 'C1')?.start ?? -1, 0)
    approx(closed.project.clips.find((c) => c.id === 'C2')?.start ?? -1, 4.0)
    approx(closed.project.clips.find((c) => c.id === 'LOCK')?.start ?? -1, 5.0, 1e-6, 'locked track unchanged')

    const split = splitProjectAt(closed.project, 2.0, new Set(['C1']))
    assert.equal(split.clips.filter((c) => c.trackID === 'V1').length, 3)

    const headRes = rippleTrimHead(closed.project, 'C1', 1.5)
    assert.equal(headRes.trimmed, true)
    approx(headRes.project.clips.find((c) => c.id === 'C1')?.duration ?? 0, 2.5)
    approx(headRes.project.clips.find((c) => c.id === 'C2')?.start ?? 0, 2.5)

    const tailRes = rippleTrimTail(closed.project, 'C1', 3.0)
    assert.equal(tailRes.trimmed, true)
    approx(tailRes.project.clips.find((c) => c.id === 'C1')?.duration ?? 0, 3.0)
    approx(tailRes.project.clips.find((c) => c.id === 'C2')?.start ?? 0, 3.0)
  })

  it('keeps downstream clips drift-free across multi-frame continuous left-edge Sticky trimming and reversal', () => {
    const c0 = makeVideoClip({ id: 'C0', trackID: 'V1', start: 0.0, duration: 5.0 })
    const c1 = makeVideoClip({ id: 'C1', trackID: 'V1', start: 5.0, duration: 4.0, sourceStart: 0 })
    const c2 = makeVideoClip({ id: 'C2', trackID: 'V1', start: 9.0, duration: 3.0, sourceStart: 0 })
    const c3 = makeVideoClip({ id: 'C3', trackID: 'V1', start: 13.0, duration: 2.0, sourceStart: 0 })
    let proj = makeMinimalProject([c0, c1, c2, c3])
    const origins = new Map<string, Clip>()

    // Frame 1: trim left edge +1.0s (start 6.0, dur 3.0)
    proj = applyTimelineTrimClipsToProject(
      proj,
      [{ clipId: 'C1', start: 6.0, duration: 3.0, sourceStart: 1.0 }],
      origins,
      'V1',
      'left'
    ).project
    approx(proj.clips.find((c) => c.id === 'C0')?.start ?? -1, 0.0, 1e-4, 'upstream C0 untouched')
    approx(proj.clips.find((c) => c.id === 'C1')?.start ?? -1, 5.0, 1e-4, 'C1 pinned at origin.start')
    approx(proj.clips.find((c) => c.id === 'C1')?.duration ?? -1, 3.0, 1e-4)
    approx(proj.clips.find((c) => c.id === 'C2')?.start ?? -1, 8.0, 1e-4, 'C2 pulled -1.0s')
    approx(proj.clips.find((c) => c.id === 'C3')?.start ?? -1, 12.0, 1e-4, 'C3 pulled -1.0s')

    // Frame 2: continue trimming +0.1s more (cumulative +1.1s: start 6.1, dur 2.9) — must NOT compound -1.1s!
    proj = applyTimelineTrimClipsToProject(
      proj,
      [{ clipId: 'C1', start: 6.1, duration: 2.9, sourceStart: 1.1 }],
      origins,
      'V1',
      'left'
    ).project
    approx(proj.clips.find((c) => c.id === 'C1')?.start ?? -1, 5.0, 1e-4)
    approx(proj.clips.find((c) => c.id === 'C1')?.duration ?? -1, 2.9, 1e-4)
    approx(proj.clips.find((c) => c.id === 'C2')?.start ?? -1, 7.9, 1e-4, 'C2 moved only -0.1s more, not -1.1s!')
    approx(proj.clips.find((c) => c.id === 'C3')?.start ?? -1, 11.9, 1e-4)

    // Frame 3: drag back to +0.4s (dur 3.6) -> downstream clips push back cleanly
    proj = applyTimelineTrimClipsToProject(
      proj,
      [{ clipId: 'C1', start: 5.4, duration: 3.6, sourceStart: 0.4 }],
      origins,
      'V1',
      'left'
    ).project
    approx(proj.clips.find((c) => c.id === 'C2')?.start ?? -1, 8.6, 1e-4)
    approx(proj.clips.find((c) => c.id === 'C3')?.start ?? -1, 12.6, 1e-4)

    // Frame 4: drag all the way back to origin (0.0s delta) -> exact zero-drift restoration
    proj = applyTimelineTrimClipsToProject(
      proj,
      [{ clipId: 'C1', start: 5.0, duration: 4.0, sourceStart: 0.0 }],
      origins,
      'V1',
      'left'
    ).project
    approx(proj.clips.find((c) => c.id === 'C1')?.start ?? -1, 5.0, 1e-4)
    approx(proj.clips.find((c) => c.id === 'C1')?.duration ?? -1, 4.0, 1e-4)
    approx(proj.clips.find((c) => c.id === 'C2')?.start ?? -1, 9.0, 1e-4)
    approx(proj.clips.find((c) => c.id === 'C3')?.start ?? -1, 13.0, 1e-4)
  })
})

describe('v1.5.0 computeTransitionHandleRoom (forward, reversed, speed & SpeedRamp)', () => {
  const asset: MediaAsset = {
    id: 'A1',
    name: 'shot.mp4',
    path: '/media/shot.mp4',
    kind: 'video',
    duration: 10.0,
    width: 1920,
    height: 1080,
    fps: 30,
    hasAudio: true
  }
  const assetMap = new Map<string, MediaAsset>([['A1', asset]])

  it('computes ok vs insufficient handle room for forward and reversed clips', () => {
    const prev = makeVideoClip({ id: 'P', assetID: 'A1', start: 0, duration: 4, sourceStart: 1, speed: 1 })
    const next = makeVideoClip({ id: 'N', assetID: 'A1', start: 4, duration: 4, sourceStart: 2, speed: 1 })
    // prev tail handle = 10 - (1+4) = 5s (150f); next head handle = 2s (60f)
    const okRoom = computeTransitionHandleRoom(prev, next, assetMap, 1.0, 30)
    assert.equal(okRoom.status, 'ok')
    approx(okRoom.prevTailSec, 5.0)
    assert.equal(okRoom.prevTailFrames, 150)
    approx(okRoom.nextHeadSec, 2.0)
    assert.equal(okRoom.nextHeadFrames, 60)

    // Reversed next clip starting at sourceStart=0.15s only has 0.15s head handle -> insufficient for 0.8s transition (needs 0.4s)
    const revShort = makeVideoClip({ id: 'R', assetID: 'A1', start: 4, duration: 3, sourceStart: 0.15, speed: 1, reversed: true })
    const shortRoom = computeTransitionHandleRoom(prev, revShort, assetMap, 0.8, 30)
    assert.equal(shortRoom.status, 'insufficient')
    approx(shortRoom.nextHeadSec, 0.15)
    assert.equal(shortRoom.nextHeadFrames, 4)
    approx(shortRoom.maxSafeDuration, 0.3, 1e-2)
  })

  it('scales handle room by constant speed, SpeedRamp boundary speed, and treats solids/freeze as unlimited', () => {
    // At 2x speed, 2s of source headroom corresponds to 1.0s of timeline handle
    const fastNext = makeVideoClip({ id: 'F', assetID: 'A1', start: 4, duration: 2, sourceStart: 2.0, speed: 2.0 })
    const prev = makeVideoClip({ id: 'P', assetID: 'A1', start: 0, duration: 4, sourceStart: 0, speed: 1.0 })
    const fastRoom = computeTransitionHandleRoom(prev, fastNext, assetMap, 1.0, 30)
    approx(fastRoom.nextHeadSec, 1.0)
    assert.equal(fastRoom.status, 'ok')

    const ramp: SpeedRamp = { inFrom: 0, inTo: 1, outFrom: 3, outTo: 4, startSpeed: 0.5, endSpeed: 2.0 }
    const rampNext = makeVideoClip({ id: 'RN', assetID: 'A1', start: 4, duration: 2, sourceStart: 0.5, speed: 1.0, ramp })
    const rampRoom = computeTransitionHandleRoom(prev, rampNext, assetMap, 1.0, 30)
    assert.ok(rampRoom.nextHeadSec > 0.5, `expected slowed ramp start speed (<1x) to stretch handle room, got ${rampRoom.nextHeadSec}`)

    const solid = makeVideoClip({ id: 'S', kind: 'solid', assetID: undefined, start: 0, duration: 4 })
    const solidRoom = computeTransitionHandleRoom(solid, fastNext, assetMap, 0.6, 30)
    assert.equal(solidRoom.prevUnlimited, true)
    assert.equal(solidRoom.nextUnlimited, false)
  })
})

describe('v1.5.0 collectCarriedClipIds & pullLeftAvoidingObstacles', () => {
  it('collects unlocked upper-track overlays inside primary span while skipping locked tracks and outside overlays', () => {
    const proj: Project = {
      width: 1920,
      height: 1080,
      fps: 30,
      settingsLocked: false,
      videoTracks: [
        { id: 'V1', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 },
        { id: 'V2', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 },
        { id: 'V3', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: true, duckDB: -12 }
      ],
      audioTracks: [
        { id: 'A1', kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: false, duckDB: -12 }
      ],
      clips: [
        makeVideoClip({ id: 'MAIN', trackID: 'V1', start: 2.0, duration: 4.0 }),
        makeVideoClip({ id: 'TITLE_IN', trackID: 'V2', kind: 'text', start: 3.0, duration: 2.0, linkID: 'OL1' }),
        makeVideoClip({ id: 'SFX_IN', trackID: 'A1', kind: 'audio', start: 3.0, duration: 2.0, linkID: 'OL1' }),
        makeVideoClip({ id: 'TITLE_OUT', trackID: 'V2', kind: 'text', start: 8.0, duration: 1.5 }),
        makeVideoClip({ id: 'LOCKED_IN', trackID: 'V3', kind: 'text', start: 3.0, duration: 1.5 })
      ],
      assets: []
    }

    const carried = collectCarriedClipIds(proj, ['MAIN'])
    assert.deepEqual(Array.from(carried).sort(), ['SFX_IN', 'TITLE_IN'])
  })

  it('pulls clips left cleanly and stops without overlapping stationary obstacles (up to 30 steps)', () => {
    const obs = makeVideoClip({ id: 'OBS', trackID: 'V1', start: 0.0, duration: 3.0 })
    const m1 = makeVideoClip({ id: 'M1', trackID: 'V1', start: 4.5, duration: 2.0 })
    const m2 = makeVideoClip({ id: 'M2', trackID: 'V1', start: 7.0, duration: 2.0 })
    const proj = makeMinimalProject([obs, m1, m2])

    // Requesting 2.5s left pull would collide with OBS ending at 3.0s; safe pull is exactly 1.5s
    const res = pullLeftAvoidingObstacles(proj, 'V1', ['M1', 'M2'], 2.5, 30)
    assert.equal(res.hitObstacle, true)
    assert.ok(res.stepsUsed >= 1 && res.stepsUsed <= 30)
    approx(res.appliedDelta, 1.5)
    approx(res.project.clips.find((c) => c.id === 'M1')?.start ?? -1, 3.0)
    approx(res.project.clips.find((c) => c.id === 'M2')?.start ?? -1, 5.5)

    // Unobstructed pull of 1.0s succeeds fully with hitObstacle=false
    const freeRes = pullLeftAvoidingObstacles(proj, 'V1', ['M1', 'M2'], 1.0, 30)
    assert.equal(freeRes.hitObstacle, false)
    approx(freeRes.appliedDelta, 1.0)
    approx(freeRes.project.clips.find((c) => c.id === 'M1')?.start ?? -1, 3.5)
  })
})

describe('v1.5.0 amendUndoStep & normalizeModelRegistryData', () => {
  it('coalesces repeated rapid micro-edits within 1200ms and pushes new entries after timeout or tag change', () => {
    const p0 = makeDefaultProject()
    const p1 = { ...p0, fps: 24 }
    const p2 = { ...p0, fps: 25 }
    const p3 = { ...p0, fps: 60 }
    const stack: Project[] = []
    let meta: UndoAmendMeta | null = null

    const r1 = amendUndoStep(stack, p0, meta, 'clip:C1:gainDB', 1000, 1200)
    assert.equal(r1.amended, false)
    assert.equal(stack.length, 1)
    meta = r1.nextMeta

    // 400ms later, same tag -> amends in place, preserving original p0 snapshot
    const r2 = amendUndoStep(stack, p1, meta, 'clip:C1:gainDB', 1400, 1200)
    assert.equal(r2.amended, true)
    assert.equal(stack.length, 1)
    assert.equal(stack[0], p0)
    meta = r2.nextMeta

    // 1500ms later -> exceeds 1200ms window -> pushes new entry
    const r3 = amendUndoStep(stack, p2, meta, 'clip:C1:gainDB', 2900, 1200)
    assert.equal(r3.amended, false)
    assert.equal(stack.length, 2)
    meta = r3.nextMeta

    // Different tag immediately -> pushes new entry
    const r4 = amendUndoStep(stack, p3, meta, 'clip:C1:transform', 3000, 1200)
    assert.equal(r4.amended, false)
    assert.equal(stack.length, 3)
  })

  it('normalizes shared Models/registry.json and strips invalid kinds and dangling active pointers', () => {
    const raw = {
      version: 99,
      active: {
        whisper: 'whisper-base',
        face_onnx: 'missing-id',
        vision_onnx: 'whisper-base', // wrong kind mismatch -> must be stripped
        bogus_kind: 'whisper-base'
      },
      installed: {
        'whisper-base': {
          id: 'whisper-base',
          kind: 'whisper',
          filename: 'ggml-base.bin',
          path: 'C:\\Models\\ggml-base.bin',
          bytes: 147950000,
          sha256: 'abc123',
          installedAt: '2026-12-07T11:30:00Z'
        },
        'bad-empty': {
          id: 'bad-empty',
          kind: 'face_onnx',
          filename: 'x.onnx',
          path: '   ',
          bytes: 100
        },
        'bad-kind': {
          id: 'bad-kind',
          kind: 'unknown',
          path: '/tmp/foo.bin'
        }
      }
    }
    const norm = normalizeModelRegistryData(raw)
    assert.equal(norm.version, 1)
    assert.deepEqual(Object.keys(norm.installed), ['whisper-base'])
    assert.equal(norm.installed['whisper-base'].path, 'C:/Models/ggml-base.bin')
    assert.equal(norm.installed['whisper-base'].installedAt, '2026-12-07T11:30:00Z')
    assert.deepEqual(norm.active, { whisper: 'whisper-base' })
  })
})

describe('v1.6.0 clipReversedFrom & cropProjectToRange', () => {
  it('reverses clip flag, mirrors sourceStart & source-second SpeedRamp anchors, swaps fades, and clears linkID', () => {
    const assetDuration = 10.0
    const orig = makeVideoClip({
      id: 'c-orig',
      trackID: 'v1',
      start: 2,
      duration: 4,
      sourceStart: 1.5,
      speed: 1,
      assetID: 'a1',
      reversed: false,
      fadeIn: 0.4,
      fadeOut: 0.9,
      fadeInCurve: 'easeIn',
      fadeOutCurve: 'easeOut',
      linkID: 'lnk-1',
      ramp: { inFrom: 1.5, inTo: 3.0, outFrom: 6.5, outTo: 9.0, startSpeed: 0.5, endSpeed: 3.0 }
    })
    const rev = clipReversedFrom(orig, assetDuration, 'c-rev')
    assert.equal(rev.id, 'c-rev')
    assert.equal(rev.reversed, true)
    assert.equal(rev.reversedFrom, 'c-orig')
    assert.equal(rev.linkID, undefined)
    assert.equal(rev.fadeIn, 0.9)
    assert.equal(rev.fadeOut, 0.4)
    assert.equal(rev.fadeInCurve, 'easeOut')
    assert.equal(rev.fadeOutCurve, 'easeIn')
    assert.ok(rev.ramp)
    assert.equal(rev.ramp!.startSpeed, 3.0)
    assert.equal(rev.ramp!.endSpeed, 0.5)
    // Absolute source-second mirror against assetDuration=10.0
    approx(rev.ramp!.inFrom, 1.0, 1e-6, 'mirrored inFrom = 10 - 9.0')
    approx(rev.ramp!.inTo, 3.5, 1e-6, 'mirrored inTo = 10 - 6.5')
    approx(rev.ramp!.outFrom, 7.0, 1e-6, 'mirrored outFrom = 10 - 3.0')
    approx(rev.ramp!.outTo, 8.5, 1e-6, 'mirrored outTo = 10 - 1.5')
    assert.ok(rev.sourceStart >= 0 && rev.sourceStart <= assetDuration)
    // Reversing a reversed twin toggles reversed back to false and restores ramp anchors
    const revAgain = clipReversedFrom(rev, assetDuration, 'c-rev2')
    assert.equal(revAgain.reversed, false)
    assert.equal(revAgain.reversedFrom, 'c-rev')
    approx(revAgain.ramp!.inFrom, 1.5, 1e-6)
    approx(revAgain.ramp!.outTo, 9.0, 1e-6)
  })

  it('crops project to [start, end], preserving absolute source-second SpeedRamp & ZoomMove keyframes and shifting timeline to 0', () => {
    const p = makeDefaultProject()
    const v1 = p.videoTracks[0].id
    const a1 = p.audioTracks[0].id
    p.inPoint = 2
    p.outPoint = 8
    p.markers = [
      { id: 'm0', time: 1.0, name: 'Before', tint: 'white' },
      { id: 'm1', time: 4.5, name: 'Inside', tint: 'yellow' },
      { id: 'm2', time: 9.0, name: 'After', tint: 'red' }
    ]
    p.captions = {
      ...defaultCaptionTrack(),
      overrides: [
        { time: 1.5, text: 'drop' },
        { time: 5.0, text: 'keep' }
      ]
    }
    p.clips = [
      makeVideoClip({ id: 'outside-left', trackID: v1, start: 0, duration: 1.5, sourceStart: 0, assetID: 'a1' }),
      makeVideoClip({
        id: 'span-main',
        trackID: v1,
        start: 1.0,
        duration: 9.0,
        sourceStart: 0.5,
        assetID: 'a1',
        linkID: 'lnk-main',
        transform: {
          scale: 1.25,
          x: 0,
          y: 0,
          zoom: { mode: 'inOut', from: 1.0, p1: 1.0, p2: 3.0, p3: 6.0, p4: 8.5, smooth: true }
        },
        ramp: { inFrom: 1.5, inTo: 3.0, outFrom: 6.5, outTo: 9.0, startSpeed: 1, endSpeed: 2 }
      }),
      makeVideoClip({
        id: 'orphan-audio',
        trackID: a1,
        kind: 'audio',
        start: 0.0,
        duration: 1.2,
        sourceStart: 0,
        assetID: 'a1',
        linkID: 'lnk-main'
      })
    ]

    const cropped = cropProjectToRange(p, 2.0, 8.0)
    assert.deepEqual(cropped.croppedTo, [2.0, 8.0])
    assert.equal(cropped.inPoint, undefined)
    assert.equal(cropped.outPoint, undefined)
    assert.equal(cropped.clips.length, 1)

    const c = cropped.clips[0]
    assert.equal(c.id, 'span-main')
    assert.ok(Math.abs(c.start - 0) < 1e-6)
    assert.ok(Math.abs(c.duration - 6.0) < 1e-6)
    assert.equal(c.linkID, undefined, 'orphaned linkID whose partner was cropped out must be cleared')
    assert.ok(c.sourceStart > 0.5, 'head trim must advance sourceStart')
    assert.ok(c.transform?.zoom, 'ZoomMove must survive range crop')
    assert.ok(c.transform!.zoom!.p4 <= c.duration + 1e-6, 'ZoomMove keyframes must stay clamped within cropped duration')
    // Absolute source-second SpeedRamp anchors must remain untouched (never squashed to [0,1])
    assert.deepEqual(c.ramp, { inFrom: 1.5, inTo: 3.0, outFrom: 6.5, outTo: 9.0, startSpeed: 1, endSpeed: 2 })

    assert.equal(cropped.markers?.length, 1)
    assert.equal(cropped.markers![0].id, 'm1')
    assert.ok(Math.abs(cropped.markers![0].time - 2.5) < 1e-6)
    assert.equal(cropped.captions?.overrides?.length, 1)
    assert.ok(Math.abs(cropped.captions!.overrides![0].time - 3.0) < 1e-6)
  })
})

describe('v1.6.0 TimelineLayout geometry & hit-testing', () => {
  it('orders tracks Vn..V1 -> A1..An, converts coordinates, and hit-tests ruler/caption/track rows accurately', () => {
    const p = makeDefaultProject()
    const ordered = orderedTracksForProject(p)
    assert.equal(ordered.length, p.videoTracks.length + p.audioTracks.length)
    assert.equal(ordered[0].id, p.videoTracks[p.videoTracks.length - 1].id)
    assert.equal(ordered[ordered.length - 1].id, p.audioTracks[p.audioTracks.length - 1].id)

    assert.equal(tracksTopOffset(false), RULER_H)
    assert.equal(tracksTopOffset(true), RULER_H + CAPTION_ROW_H)
    assert.equal(timeToPixelX(5, 100, 120), 380)
    assert.ok(Math.abs(pixelXToTime(380, 100, 120) - 5) < 1e-9)
    assert.equal(pixelXToTime(-999, 100, 0), 0)

    const rows = computeTrackLayoutRows(ordered, true, DEFAULT_ROW_H)
    assert.equal(rows.length, ordered.length)
    assert.equal(rows[0].top, RULER_H + CAPTION_ROW_H)

    assert.equal(isYInRuler(10, 0), true)
    assert.equal(isYInRuler(150, 140), true)
    assert.equal(isYInCaptionRow(RULER_H + 5, true), true)
    assert.equal(isYInCaptionRow(RULER_H + 5, false), false)

    assert.equal(hitTestTrackAtY(RULER_H + 5, ordered, true, DEFAULT_ROW_H), null)
    const hit0 = hitTestTrackAtY(RULER_H + CAPTION_ROW_H + 10, ordered, true, DEFAULT_ROW_H)
    assert.equal(hit0?.rowIndex, 0)
    assert.equal(hit0?.track.id, ordered[0].id)
    const hit1 = hitTestTrackAtY(RULER_H + CAPTION_ROW_H + DEFAULT_ROW_H + 10, ordered, true, DEFAULT_ROW_H)
    assert.equal(hit1?.rowIndex, 1)
    assert.equal(hit1?.track.id, ordered[1].id)
    assert.equal(hitTestTrackAtY(9999, ordered, true, DEFAULT_ROW_H), null)
    assert.ok(totalTimelineContentHeight(ordered.length, true, DEFAULT_ROW_H) > rows[rows.length - 1].bottom)
  })
})

describe('Timeline auto-follow video viewport helpers', () => {
  it('computes horizontal scroll follow without jitter inside safe comfort band', () => {
    // 5.0s * 100 pps = 500px inside [80, 920] when scrollX=0, vw=1000 -> stays put (null)
    assert.equal(computeFollowScrollX(5.0, 100, 0, 1000, 'center'), null)

    // 18.0s * 100 pps = 1800px outside viewport -> jumps so target lands around 32% of viewport (1480px)
    const jumpRight = computeFollowScrollX(18.0, 100, 0, 1000, 'center')
    assert.equal(jumpRight, 1480)

    // 0.2s * 100 pps = 20px when already scrolled to 500px -> scrolls back cleanly clamped to >= 0
    const jumpLeft = computeFollowScrollX(0.2, 100, 500, 1000, 'center')
    assert.equal(jumpLeft, 0)

    // Playback page mode stays put before right guard and flips page cleanly past guard
    assert.equal(computeFollowScrollX(8.5, 100, 0, 1000, 'page'), null)
    assert.equal(computeFollowScrollX(9.6, 100, 0, 1000, 'page'), 810)
  })

  it('picks primary visual track covering target time and computes minimal vertical track scroll', () => {
    const p = makeDefaultProject()
    const v3Id = 'v3-extra'
    const v4Id = 'v4-top'
    p.videoTracks.push({ id: v3Id, kind: 'video' }, { id: v4Id, kind: 'video' })
    const v1Id = p.videoTracks[0].id
    const v2Id = p.videoTracks[1].id

    p.clips.push(
      {
        id: 'c-v2',
        trackID: v2Id,
        kind: 'video',
        assetID: 'a2',
        start: 10,
        duration: 4,
        sourceStart: 0,
        speed: 1,
        fadeIn: 0,
        fadeOut: 0,
        gainDB: 0,
        color: { r: 0, g: 0, b: 0, a: 1 },
        text: { string: '', font: 'Arial', size: 40, y: 0.8, color: { r: 1, g: 1, b: 1, a: 1 } }
      },
      {
        id: 'c-v1',
        trackID: v1Id,
        kind: 'video',
        assetID: 'a1',
        start: 10,
        duration: 4,
        sourceStart: 0,
        speed: 1,
        fadeIn: 0,
        fadeOut: 0,
        gainDB: 0,
        color: { r: 0, g: 0, b: 0, a: 1 },
        text: { string: '', font: 'Arial', size: 40, y: 0.8, color: { r: 1, g: 1, b: 1, a: 1 } }
      }
    )

    // Both V1 and V2 overlap at t=11s -> picks primary V1 track
    assert.equal(pickActiveVisualTrackIdAtTime(p, 11), v1Id)
    // Out-of-clip query falls back to first visual clip track (V2 first added in array or V1)
    assert.ok(pickActiveVisualTrackIdAtTime(p, 99) !== null)

    // V1 is at rowIndex 3 (ordered V4, V3, V2, V1); when viewportHeight=150 & scrollTop=0, V1 is off bottom
    const scrollDown = computeFollowTrackScrollTop(v1Id, p, DEFAULT_ROW_H, 0, 150)
    assert.ok(scrollDown !== null && scrollDown > 0)

    // Once scrolled directly onto V1, returns null (no redundant jump)
    assert.equal(computeFollowTrackScrollTop(v1Id, p, DEFAULT_ROW_H, scrollDown, 150), null)
  })

  it('clamps animation overlay rects & offscreen asset fallback cards strictly inside viewport containers', () => {
    const viewport = { left: 200, top: 616, width: 900, height: 180, right: 1100, bottom: 796 }

    // Clip spanning above top edge (covering ruler) gets cropped cleanly into track viewport
    const partialTop = clampRectToViewport({ left: 240, top: 580, width: 140, height: 76 }, viewport)
    assert.ok(partialTop !== null)
    assert.equal(partialTop!.top, 616)
    assert.equal(partialTop!.height, 40)

    // Offscreen clip completely outside right/bottom returns null
    assert.equal(clampRectToViewport({ left: 1150, top: 640, width: 100, height: 46 }, viewport), null)
    assert.equal(clampRectToViewport({ left: 250, top: 820, width: 100, height: 46 }, viewport), null)

    // Target point clamping inside track viewport stays safely padded away from toolbar and screen edge
    const pt = clampPointInRect({ x: 1580, y: 560 }, viewport, 12, 10)
    assert.equal(pt.x, 1088)
    assert.equal(pt.y, 626)

    // Scrolled-below media library card fallback stays 100% inside listRect (never protrudes past bottom into toolbar)
    const listRect = { left: 12, top: 220, width: 220, height: 320, bottom: 540 }
    const belowCard = computeAssetFallbackCardRect({ top: 590, bottom: 670 }, listRect)
    assert.ok(belowCard.top >= listRect.top && belowCard.bottom <= listRect.bottom - 5)

    const aboveCard = computeAssetFallbackCardRect({ top: 100, bottom: 180 }, listRect)
    assert.ok(aboveCard.top >= listRect.top + 5 && aboveCard.bottom <= listRect.bottom)
  })
})

describe('v1.6.0 LocalBrain slot validation & MediaFolder.diskPath normalization', () => {
  it('validates structured LocalBrain intent slots and rejects invalid intent/range/effort', () => {
    const valid = validateLocalBrainSlots({
      intent: 'choreograph',
      targets: ['hero', 'sunset'],
      exclude: ['blurry'],
      range: [1.5, 18.0],
      look: 'Kodak 2383',
      target_duration: 15,
      direction: 'best_first',
      effort: 'high'
    })
    assert.equal(valid.ok, true)
    if (valid.ok) {
      assert.equal(valid.slots.intent, 'choreograph')
      assert.deepEqual(valid.slots.range, [1.5, 18.0])
      assert.equal(valid.slots.effort, 'high')
    }

    const badIntent = validateLocalBrainSlots({ intent: 'delete_everything' })
    assert.equal(badIntent.ok, false)
    const badRange = validateLocalBrainSlots({ intent: 'grade', range: [10, 5] })
    assert.equal(badRange.ok, false)
    const badEffort = validateLocalBrainSlots({ intent: 'beat_sync', effort: 'turbo' })
    assert.equal(badEffort.ok, false)
  })

  it('normalizes Windows/POSIX diskPath and upgrades legacy disk_path in normalizeLoadedProject', () => {
    assert.equal(normalizeMediaFolderDiskPath('E:\\Footage\\Day1\\\\'), 'E:/Footage/Day1')
    assert.equal(normalizeMediaFolderDiskPath('  /Volumes/SSD/CamA/  '), '/Volumes/SSD/CamA')
    assert.equal(normalizeMediaFolderDiskPath('C:\\'), 'C:/')
    assert.equal(normalizeMediaFolderDiskPath('   '), undefined)

    const raw = makeDefaultProject()
    raw.folders = [
      {
        id: 'f1',
        name: 'CamA',
        assetIDs: ['a1'],
        ...({ disk_path: 'E:\\Shoot\\CamA\\' } as unknown as Record<string, unknown>)
      }
    ]
    const norm = normalizeLoadedProject(raw)
    assert.equal(norm.folders?.[0]?.diskPath, 'E:/Shoot/CamA')
  })
})

describe('v1.7.0 WebGL2 Dual-PBO ping-pong & fallback policy', () => {
  it('alternates PBO slots 0 <-> 1, detects realloc on dimension/capacity change, and falls back cleanly', () => {
    const frameBytes = 1280 * 720 * 4
    const p0 = computePboPingPongPlan(0, true, frameBytes, 0, true)
    assert.equal(p0.mode, 'webgl2-pbo')
    assert.equal(p0.slot, 0)
    assert.equal(p0.nextSlot, 1)
    assert.equal(p0.needsRealloc, true)

    const p1 = computePboPingPongPlan(p0.nextSlot, true, frameBytes, frameBytes, false)
    assert.equal(p1.mode, 'webgl2-pbo')
    assert.equal(p1.slot, 1)
    assert.equal(p1.nextSlot, 0)
    assert.equal(p1.needsRealloc, false)

    const pResize = computePboPingPongPlan(p1.nextSlot, true, 640 * 360 * 4, frameBytes, true)
    assert.equal(pResize.slot, 0)
    assert.equal(pResize.needsRealloc, true)

    const noPbo = computePboPingPongPlan(1, false, frameBytes, frameBytes, false)
    assert.equal(noPbo.mode, 'webgl2')
    assert.equal(noPbo.needsRealloc, false)

    assert.equal(resolveFallbackPreviewBackend(true, true), 'webgl2-pbo')
    assert.equal(resolveFallbackPreviewBackend(true, false), 'webgl2')
    assert.equal(resolveFallbackPreviewBackend(false, false), '2d')
  })
})

describe('v1.7.0 release.mjs version parity, signing gate & update metadata generation', () => {
  it('verifies 3-source version parity and detects skew reliably', () => {
    assert.equal(extractCppMcpVersion('  {"version", "1.7.0"},\n'), '1.7.0')
    assert.equal(extractCppMcpVersion('  {"version", "2.0.0-beta.1"},'), '2.0.0-beta.1')
    assert.equal(extractCppMcpVersion('no version literal here'), null)

    const sandbox = mkdtempSync(join(tmpdir(), 'oer-release-test-'))
    try {
      mkdirSync(join(sandbox, 'apps', 'desktop'), { recursive: true })
      mkdirSync(join(sandbox, 'native', 'mcp', 'src'), { recursive: true })
      writeFileSync(join(sandbox, 'package.json'), JSON.stringify({ version: '1.7.0' }), 'utf-8')
      writeFileSync(join(sandbox, 'apps', 'desktop', 'package.json'), JSON.stringify({ version: '1.7.0' }), 'utf-8')
      writeFileSync(join(sandbox, 'native', 'mcp', 'src', 'mcp_engine.cpp'), '{"version", "1.7.0"},', 'utf-8')

      const okRes = checkVersionConsistency(sandbox)
      assert.equal(okRes.ok, true)
      assert.equal(okRes.version, '1.7.0')
      assert.equal(okRes.mismatches.length, 0)

      writeFileSync(join(sandbox, 'apps', 'desktop', 'package.json'), JSON.stringify({ version: '1.6.0' }), 'utf-8')
      const badRes = checkVersionConsistency(sandbox)
      assert.equal(badRes.ok, false)
      assert.ok(badRes.mismatches.some((m) => m.includes('Version mismatch')))
    } finally {
      rmSync(sandbox, { recursive: true, force: true })
    }
  })

  it('enforces signing env readiness and emits deterministic SHA256SUMS, latest.yml & Sparkle appcast.xml', () => {
    const emptyEnv = inspectSigningEnv({}, 'all')
    assert.equal(emptyEnv.allReady, false)
    assert.ok(emptyEnv.platforms.win.missing.length >= 2)
    assert.ok(emptyEnv.platforms.mac.missing.length >= 5)
    assert.ok(emptyEnv.platforms.linux.missing.length >= 1)

    const fullEnv = inspectSigningEnv(
      {
        WIN_CSC_LINK: 'cert.p12',
        WIN_CSC_KEY_PASSWORD: 'secret',
        CSC_LINK: 'mac.p12',
        CSC_KEY_PASSWORD: 'secret',
        APPLE_ID: 'dev@example.com',
        APPLE_APP_SPECIFIC_PASSWORD: 'xxxx-yyyy',
        APPLE_TEAM_ID: 'TEAM1234',
        GPG_PRIVATE_KEY: 'gpg-key'
      },
      'all'
    )
    assert.equal(fullEnv.allReady, true)
    // Ensure secret values are never echoed into report arrays
    const serialized = JSON.stringify(fullEnv)
    assert.equal(serialized.includes('xxxx-yyyy'), false)
    assert.equal(serialized.includes('secret'), false)

    const winItem = {
      filename: 'DirectCut-1.8.0-win-x64.exe',
      os: 'windows',
      ...computeBufferDigests(Buffer.from('win-installer-bytes'))
    }
    const macItem = {
      filename: 'DirectCut-1.8.0-mac-arm64.dmg',
      os: 'macos',
      ...computeBufferDigests(Buffer.from('mac-dmg-bytes'))
    }
    const sums = buildSha256Sums([winItem, macItem])
    const lines = sums.trim().split('\n')
    assert.equal(lines.length, 2)
    assert.ok(lines[0].endsWith('  DirectCut-1.8.0-mac-arm64.dmg'))
    assert.ok(lines[1].endsWith('  DirectCut-1.8.0-win-x64.exe'))
    assert.match(lines[0], /^[0-9a-f]{64}  /)

    const yml = buildLatestYml({ version: '1.8.0', releaseDate: '2026-12-08T15:00:00Z', files: [winItem] })
    assert.ok(yml.includes('version: 1.8.0'))
    assert.ok(yml.includes(`sha512: ${winItem.sha512Base64}`))

    const xml = buildAppcastXml({
      version: '1.8.0',
      releaseDate: '2026-12-08T15:00:00Z',
      items: [winItem, macItem]
    })
    assert.equal(DEFAULT_RELEASE_REPO_SLUG, 'superfang-119/DirectCut')
    assert.ok(xml.includes('<title>DirectCut Updates</title>'))
    assert.ok(xml.includes('<title>DirectCut 1.8.0 (windows)</title>'))
    assert.ok(xml.includes('https://github.com/superfang-119/DirectCut/releases'))
    assert.ok(xml.includes('<sparkle:version>1.8.0</sparkle:version>'))
    assert.ok(xml.includes(`sparkle:sha256="${winItem.sha256}"`))
    assert.ok(xml.includes('<sparkle:os>macos</sparkle:os>'))

    // Per-platform electron-updater metadata filename mapping (prevents mac/linux clobbering Windows latest.yml)
    assert.equal(resolveLatestYmlFilename('win'), 'latest.yml')
    assert.equal(resolveLatestYmlFilename('all'), 'latest.yml')
    assert.equal(resolveLatestYmlFilename('mac'), 'latest-mac.yml')
    assert.equal(resolveLatestYmlFilename('linux'), 'latest-linux.yml')
  })
})

describe('v1.8.0 Desktop MCP bridge helpers & shared registry mirror', () => {
  it('maps Magic engine modes <-> providers, merges export queue snapshots with desktop precedence, and builds About payload', () => {
    assert.equal(mapMagicEngineToProvider('local'), 'fastpath')
    assert.equal(mapMagicEngineToProvider('cli'), 'claude-cli')
    assert.equal(mapMagicEngineToProvider('cli', 'codex-cli'), 'codex-cli')
    assert.equal(mapMagicEngineToProvider('api'), 'ollama')
    assert.equal(mapMagicEngineToProvider('api', 'lmstudio'), 'lmstudio')

    assert.equal(mapProviderToMagicEngine('fastpath'), 'local')
    assert.equal(mapProviderToMagicEngine('auto'), 'local')
    assert.equal(mapProviderToMagicEngine('claude-cli'), 'cli')
    assert.equal(mapProviderToMagicEngine('codex-cli'), 'cli')
    assert.equal(mapProviderToMagicEngine('ollama'), 'api')

    assert.equal(normalizeMagicEffort('high'), 'high')
    assert.equal(normalizeMagicEffort('invalid'), 'medium')
    assert.equal(normalizePreviewBackendLabel('webgl2-pbo'), 'webgl2-pbo')
    assert.equal(normalizePreviewBackendLabel('unknown'), '2d')

    const merged = mergeExportQueueSnapshots(
      [
        { job_id: 'j1', status: 'running', progress: 0.2 },
        { job_id: 'j2', status: 'done', progress: 1.0 }
      ],
      [
        { jobId: 'j1', status: 'running', progress: 0.75, filename: 'cut.mp4' },
        { jobId: 'j3', status: 'queued', progress: 0 }
      ]
    )
    assert.equal(merged.length, 3)
    const j1 = merged.find((j) => j.job_id === 'j1')
    assert.equal(j1?.progress, 0.75)
    assert.equal(j1?.filename, 'cut.mp4')

    const about = buildMcpAboutPayload('1.0.0', { addonLoaded: true, version: '1.0.0' })
    assert.equal(about.ok, true)
    assert.equal(about.app_name, 'DirectCut')
    assert.equal(about.name, 'DirectCut')
    assert.equal(about.repository, 'https://github.com/superfang-119/DirectCut')
    assert.equal(about.version, '1.0.0')
    assert.equal(about.mcp_tools, 83)
    assert.equal(about.ffmpeg_lgpl_dynamic, true)

    const validShortcutIds = new Set([
      'playPause',
      'split',
      'toolBlade',
      'toolSlip',
      'saveProject',
      'toggleMagicBar',
      'copyAttrs',
      'toggleSkim',
      'openProject'
    ])
    assert.equal(resolveShortcutActionId('split', validShortcutIds), 'split')
    assert.equal(resolveShortcutActionId('edit.split', validShortcutIds), 'split')
    assert.equal(resolveShortcutActionId('playback.toggle', validShortcutIds), 'playPause')
    assert.equal(resolveShortcutActionId('playback.stop', validShortcutIds), 'playPause')
    assert.equal(resolveShortcutActionId('view.skim', validShortcutIds), 'toggleSkim')
    assert.equal(resolveShortcutActionId('edit.copyAttrs', validShortcutIds), 'copyAttrs')
    assert.equal(resolveShortcutActionId('file.open', validShortcutIds), 'openProject')
    assert.equal(resolveShortcutActionId('TOOL.BLADE', validShortcutIds), 'toolBlade')
    assert.equal(resolveShortcutActionId('tool.slip', validShortcutIds), 'toolSlip')
    assert.equal(resolveShortcutActionId('ai.magic', validShortcutIds), 'toggleMagicBar')
    // Must never mis-map unimplemented selectAll onto copyAttrs
    assert.equal(resolveShortcutActionId('edit.selectAll', validShortcutIds), null)
    assert.equal(resolveShortcutActionId('unknown.action', validShortcutIds), null)
  })

  it('preserves shared mirror field in normalizeModelRegistryData', () => {
    const reg = normalizeModelRegistryData({
      version: 1,
      mirror: 'hf-mirror',
      active: {},
      installed: {}
    })
    assert.equal(reg.mirror, 'hf-mirror')
    const defReg = normalizeModelRegistryData({ version: 1, mirror: 'bogus', active: {}, installed: {} })
    assert.equal(defReg.mirror, 'official')
  })
})

describe('Phase 0 DirectCut brand constants & backward-compatible migration helpers', () => {
  it('exposes DirectCut identity and DirectCut GitHub release slug', () => {
    assert.equal(BRAND_NAME, 'DirectCut')
    assert.equal(BRAND_SLUG, 'directcut')
    assert.equal(BRAND_APP_ID, 'app.directcut.desktop')
    assert.equal(BRAND_REPO_SLUG, 'superfang-119/DirectCut')
    assert.equal(BRAND_MCP_BUILTIN_NAME, 'directcut-builtin')
  })

  it('prefers DIRECTCUT_* env vars and cleanly falls back to legacy OPENEDITROOM_*', () => {
    assert.equal(
      getBrandEnv('CACHE_DIR', { DIRECTCUT_CACHE_DIR: '/new', OPENEDITROOM_CACHE_DIR: '/old' }),
      '/new'
    )
    assert.equal(
      getBrandEnv('CACHE_DIR', { DIRECTCUT_CACHE_DIR: '   ', OPENEDITROOM_CACHE_DIR: '/old' }),
      '/old'
    )
    assert.equal(getBrandEnv('OPENEDITROOM_MCP_PORT', { DIRECTCUT_MCP_PORT: '47921' }), '47921')
    assert.equal(getBrandEnv('CACHE_DIR', {}), undefined)
    assert.equal(isBrandEnvTrue('TEST_MODE', { OPENEDITROOM_TEST_MODE: '1' }), true)
    assert.equal(isBrandEnvTrue('TEST_MODE', { DIRECTCUT_TEST_MODE: 'true' }), true)
    assert.equal(isBrandEnvTrue('TEST_MODE', { DIRECTCUT_TEST_MODE: '0', OPENEDITROOM_TEST_MODE: '1' }), false)
  })

  it('migrates legacy openeditroom.* localStorage keys forward to directcut.* and clears both on remove', () => {
    const map = new Map<string, string>([['openeditroom.language', 'zh-CN']])
    const store = {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(k, v)
      },
      removeItem: (k: string) => {
        map.delete(k)
      }
    }
    assert.equal(readBrandStorage('directcut.language', 'openeditroom.language', store), 'zh-CN')
    assert.equal(map.get('directcut.language'), 'zh-CN')

    writeBrandStorage('directcut.language', 'ja', store)
    assert.equal(readBrandStorage('directcut.language', 'openeditroom.language', store), 'ja')

    removeBrandStorage('directcut.language', 'openeditroom.language', store)
    assert.equal(map.has('directcut.language'), false)
    assert.equal(map.has('openeditroom.language'), false)
    assert.equal(readBrandStorage('directcut.language', 'openeditroom.language', store), null)
  })

  it('accepts .room, .dcut, and .cutplay project extensions case-insensitively', () => {
    assert.equal(isSupportedProjectFilePath('demo.room'), true)
    assert.equal(isSupportedProjectFilePath('C:\\Projects\\cut.DCUT'), true)
    assert.equal(isSupportedProjectFilePath('/tmp/legacy.CutPlay'), true)
    assert.equal(isSupportedProjectFilePath('clip.mp4'), false)
    assert.equal(isSupportedProjectFilePath(''), false)
  })
})

describe('Wave 1 (v1.9.0) AI loop hardening, 3-layer compaction, auto-verify, versions, 6 agents & surface scoping', () => {
  it('preserves KV Prefix Cache ordering (static prefix first, dynamic workspace & user request last) and hardens Claude CLI tools', () => {
    const p1 = buildPrefixCachedSystemPrompt('Current playhead: 1.00s', 'Cut silences')
    const p2 = buildPrefixCachedSystemPrompt('Current playhead: 9.50s', 'Apply warm grade')
    assert.ok(p1.startsWith(STATIC_EDITOR_SYSTEM_PREFIX))
    assert.ok(p2.startsWith(STATIC_EDITOR_SYSTEM_PREFIX))
    assert.equal(p1.slice(0, STATIC_EDITOR_SYSTEM_PREFIX.length), p2.slice(0, STATIC_EDITOR_SYSTEM_PREFIX.length))
    assert.ok(p1.indexOf('--- Dynamic Workspace Snapshot ---') > STATIC_EDITOR_SYSTEM_PREFIX.length - 1)
    assert.ok(p1.indexOf('--- User Request ---') > p1.indexOf('--- Dynamic Workspace Snapshot ---'))
    assert.ok(p1.endsWith('Cut silences'))

    const cliArgs = buildClaudeCliArgs({ mcpUrl: 'http://127.0.0.1:47920/mcp?draft=abc', effort: 'high' })
    assert.ok(cliArgs.includes('--disallowedTools'))
    for (const tool of CLAUDE_CLI_DISALLOWED_BUILTIN_TOOLS) {
      assert.ok(cliArgs.includes(tool), `Claude CLI must block built-in tool ${tool}`)
    }
    assert.ok(cliArgs.includes('mcp__directcut-builtin__export'))
    assert.ok(cliArgs.includes('mcp__directcut-builtin__save_project'))
  })

  it('runs 3-layer Context Compaction preserving UUIDs/paths & externalizing redacted oversized artifacts', () => {
    const clipUuid = '123e4567-e89b-12d3-a456-426614174000'
    const assetUuid = '987fcdeb-51a2-43d1-9012-111122223333'
    const secretPayload =
      'Header summary line\n' +
      'x'.repeat(260) +
      `\nclip=${clipUuid} asset=${assetUuid} path=C:\\Media\\interview_01.mp4 Authorization: Bearer supersecrettoken12345 api_key=sk-ant-secretvalue999999`

    const savedArtifacts = new Map<string, string>()
    const messages: OrchestratorChatMessage[] = [
      { role: 'system', content: STATIC_EDITOR_SYSTEM_PREFIX },
      { role: 'tool', tool_call_id: 't1', name: 'get_project', content: secretPayload + 'y'.repeat(3200) },
      { role: 'tool', tool_call_id: 't2', name: 'list_media', content: 'recent-1' },
      { role: 'tool', tool_call_id: 't3', name: 'get_scopes', content: 'recent-2' }
    ]

    const res = compactConversationMessages(messages, {
      keepRecentTools: 2,
      artifactThresholdChars: 1000,
      writeArtifact: (id, body) => {
        savedArtifacts.set(id, body)
        return id
      }
    })

    assert.equal(res.compactedCount, 1)
    assert.ok(res.preservedIdCount >= 2)
    const compactedTool = res.messages[1]
    assert.equal(compactedTool.role, 'tool')
    if (compactedTool.role === 'tool') {
      assert.ok(compactedTool.content.startsWith('[compacted get_project'))
      assert.ok(compactedTool.content.includes(clipUuid), 'UUID must survive Layer 2 compaction')
      assert.ok(compactedTool.content.includes(assetUuid), 'Asset UUID must survive Layer 2 compaction')
      assert.ok(compactedTool.content.includes('C:\\Media\\interview_01.mp4'), 'Media path must survive compaction')
    }
    assert.equal(savedArtifacts.size, 1)
    const storedBody = Array.from(savedArtifacts.values())[0]
    assert.equal(storedBody.includes('supersecrettoken12345'), false, 'Bearer token must be redacted')
    assert.equal(storedBody.includes('sk-ant-secretvalue999999'), false, 'API key must be redacted')
    assert.ok(redactSensitiveText('Bearer abcdefgh12345').includes('[REDACTED]'))
  })

  it('enforces autonomous self-verification once after timeline mutations and supports multimodal frame extraction', () => {
    const sm = createAutoVerifyStateMachine()
    // Read-only calls never trigger verification reminder
    sm.recordToolCall('get_project', {}, true)
    assert.equal(sm.evaluateBeforeFinish().needsVerification, false)

    // After a mutation without post-mutation verify -> nudge once
    sm.recordToolCall('add_clip', { asset_id: 'A1' }, true)
    const d1 = sm.evaluateBeforeFinish()
    assert.equal(d1.needsVerification, true)
    assert.ok((d1.reminderMessage || '').includes('get_frame'))

    // Never loops infinitely if nudged once already
    assert.equal(sm.evaluateBeforeFinish().needsVerification, false)

    // Verify step after mutation satisfies check immediately
    const sm2 = createAutoVerifyStateMachine()
    sm2.recordToolCall('script_edit', { action: 'apply' }, true)
    sm2.recordToolCall('view_contact_sheet', { count: 6 }, true)
    assert.equal(sm2.evaluateBeforeFinish().needsVerification, false)

    // Multimodal MCP image extraction & vision detection
    const mcpResp = JSON.stringify({
      result: {
        content: [
          { type: 'text', text: '{"ok":true}' },
          { type: 'image', mimeType: 'image/jpeg', data: 'QUJDRA==' }
        ]
      }
    })
    const payload = extractMcpToolPayload(mcpResp)
    assert.equal(payload.ok, true)
    assert.equal(payload.images.length, 1)
    const followup = buildMultimodalImageFollowupMessage('view_contact_sheet', payload.images)
    assert.equal(followup.content.length, 2)
    assert.equal(isLikelyVisionCapableModel('gpt-4o-mini'), true)
    assert.equal(isLikelyVisionCapableModel('qwen2.5-vl:7b'), true)
    assert.equal(isLikelyVisionCapableModel('deepseek-r1:14b'), false)
  })

  it('merges partial proposal selections cleanly and detects stale timeline fingerprints', () => {
    const base = {
      clips: [
        { id: 'c1', text: 'orig1' },
        { id: 'c2', text: 'orig2' }
      ]
    }
    const draftFinal = {
      clips: [
        { id: 'c1', text: 'edited1' },
        { id: 'c3', text: 'added3' }
      ]
    }
    // Accept only c1 edit & c3 add, reject c2 removal
    const merged = buildPartialProposalProject(base, draftFinal, new Set(['c1', 'c3']))
    assert.deepEqual(
      merged.clips.map((c) => `${c.id}:${c.text}`),
      ['c1:edited1', 'c2:orig2', 'c3:added3']
    )

    const h1 = computeProjectContentHash(JSON.stringify(base.clips))
    const h2 = computeProjectContentHash(JSON.stringify(draftFinal.clips))
    assert.notEqual(h1, h2)
    assert.equal(classifyProjectLoadError({ code: 'ENOENT' }), 'missing')
    assert.equal(classifyProjectLoadError({ code: 'EACCES' }), 'unreadable')
    assert.equal(classifyProjectLoadError(new SyntaxError('bad json')), 'unreadable')
  })

  it('persists shared byte-compatible Version snapshots with manual pinning, 30-auto cap, SHA-256 dedup & pre-restore backup', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'dc-ver-test-'))
    try {
      const store = new FileVersionStore(tmpRoot, MAX_AUTO_VERSIONS)
      const projKey = computeProjectVersionKey('C:\\Videos\\demo_cut.dcut')
      const roomA = JSON.stringify({ version: 1, project: { clips: [{ id: 'c1', start: 0, duration: 4 }] } })
      const roomB = JSON.stringify({ version: 1, project: { clips: [{ id: 'c1', start: 0, duration: 8 }] } })

      // 1. Manual snapshot + SHA-256 dedup
      const m1 = store.save({ projectKey: projKey, roomJson: roomA, name: 'Rough Cut', kind: 'manual', nowMs: 1000 })
      assert.equal(m1.ok, true)
      assert.equal(m1.deduplicated, false)
      const dupAuto = store.save({ projectKey: projKey, roomJson: roomA, kind: 'auto', nowMs: 1005 })
      assert.equal(dupAuto.deduplicated, true)

      // 2. Verify byte-compatible C++ index.json schema (`projectKey` + `entries[]` with `createdAt`, `clipCount`, `duration`, `file`)
      const indexJson = JSON.parse(readFileSync(join(store.getProjectDir(projKey), 'index.json'), 'utf8')) as {
        version: number
        projectKey: string
        entries: Array<{ id: string; kind: string; file: string; clipCount: number; duration: number; createdAt: string }>
      }
      assert.equal(indexJson.version, 1)
      assert.equal(indexJson.projectKey, projKey)
      assert.equal(indexJson.entries.length, 1)
      assert.equal(indexJson.entries[0].file, `${m1.snapshot.id}.room`)
      assert.equal(indexJson.entries[0].clipCount, 1)
      assert.equal(indexJson.entries[0].duration, 4)

      // 3. Push 34 distinct auto milestones -> auto strictly capped at 30 while manual snapshot is NEVER evicted
      for (let i = 0; i < 34; i++) {
        const body = JSON.stringify({ version: 1, project: { clips: [{ id: `a${i}`, start: 0, duration: i + 1 }] } })
        store.save({ projectKey: projKey, roomJson: body, kind: 'auto', nowMs: 2000 + i * 1000 })
      }
      const listed = store.list(projKey)
      const manuals = listed.versions.filter((v) => v.kind === 'manual')
      const autos = listed.versions.filter((v) => v.kind === 'auto')
      assert.equal(manuals.length, 1, 'Manual snapshot must never be evicted')
      assert.equal(manuals[0].id, m1.snapshot.id)
      assert.equal(autos.length, 30, 'Auto milestones must roll strictly at 30')

      // 4. Restore saves pre-restore safety backup first
      const restored = store.restore({ projectKey: projKey, versionId: m1.snapshot.id, currentRoomJson: roomB })
      assert.equal(restored.ok, true)
      assert.equal(restored.room_json, roomA)
      assert.ok(restored.backup_snapshot?.id, 'Pre-restore backup snapshot must be recorded')

      // 5. Delete works cleanly
      const del = store.delete(projKey, m1.snapshot.id)
      assert.equal(del.ok, true)
      assert.equal(store.list(projKey).versions.some((v) => v.id === m1.snapshot.id), false)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('resolves all 6 agent client config paths across platforms and writes JSON configs atomically while cleaning legacy openeditroom', () => {
    assert.equal(ALL_AGENT_CLIENT_IDS.length, 6)
    const env = { platform: 'win32' as const, homeDir: 'C:\\Users\\demo', appData: 'C:\\Users\\demo\\AppData\\Roaming' }
    assert.ok(resolveAgentConfigPath('claudeCode', env).endsWith('.claude.json'))
    assert.ok(resolveAgentConfigPath('codex', env).endsWith('config.toml'))
    assert.ok(resolveAgentConfigPath('claudeDesktop', env).endsWith('claude_desktop_config.json'))
    assert.ok(resolveAgentConfigPath('cursor', env).endsWith(join('.cursor', 'mcp.json')))
    assert.ok(resolveAgentConfigPath('antigravity', env).endsWith(join('.gemini', 'antigravity', 'mcp_config.json')))
    assert.ok(resolveAgentConfigPath('windsurf', env).endsWith(join('.codeium', 'windsurf', 'mcp_config.json')))

    const tmpRoot = mkdtempSync(join(tmpdir(), 'dc-agent-test-'))
    try {
      const cursorCfg = join(tmpRoot, '.cursor', 'mcp.json')
      mkdirSync(join(tmpRoot, '.cursor'), { recursive: true })
      writeFileSync(
        cursorCfg,
        JSON.stringify({ mcpServers: { openeditroom: { url: 'http://127.0.0.1:47920/mcp' }, keepMe: { url: 'http://localhost:9999' } } }),
        'utf8'
      )
      upsertJsonMcpServerAtomic(cursorCfg, { url: 'http://127.0.0.1:47920/mcp' })
      assert.equal(isJsonMcpServerRegistered(cursorCfg), true)
      const afterUpsert = JSON.parse(readFileSync(cursorCfg, 'utf8')) as { mcpServers: Record<string, unknown> }
      assert.ok(afterUpsert.mcpServers.directcut)
      assert.equal('openeditroom' in afterUpsert.mcpServers, false, 'Legacy openeditroom key must be removed on connect')
      assert.ok(afterUpsert.mcpServers.keepMe, 'Unrelated MCP servers must be preserved')

      assert.equal(removeJsonMcpServerAtomic(cursorCfg), true)
      assert.equal(isJsonMcpServerRegistered(cursorCfg), false)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('isolates destructive timeline shortcuts via data-shortcut-surface and normalizes 8-model vad_onnx slot', () => {
    const mediaChild = {
      parentElement: {
        getAttribute: (k: string) => (k === 'data-shortcut-surface' ? 'media' : null)
      }
    }
    assert.equal(resolveShortcutSurface(mediaChild), 'media')
    assert.equal(isShortcutAllowedOnSurface('deleteClips', 'media'), false)
    assert.equal(isShortcutAllowedOnSurface('rippleDeleteClips', 'inspector'), false)
    assert.equal(isShortcutAllowedOnSurface('deleteClips', 'modal'), false)
    assert.equal(isShortcutAllowedOnSurface('deleteClips', 'transcript'), false)
    assert.equal(isShortcutAllowedOnSurface('deleteClips', 'timeline'), true)
    assert.equal(isShortcutAllowedOnSurface('playPause', 'media'), true)
    assert.equal(isShortcutAllowedOnSurface('saveProject', 'modal'), true)
    assert.equal(isShortcutAllowedOnSurface('undo', 'transcript'), true)

    const reg8 = normalizeModelRegistryData({
      version: 1,
      mirror: 'official',
      active: { vad_onnx: 'silero-vad' },
      installed: {
        'silero-vad': {
          id: 'silero-vad',
          kind: 'vad_onnx',
          filename: 'silero_vad.onnx',
          path: 'C:/Cache/Models/silero_vad.onnx',
          bytes: 2300000,
          sha256: 'abc',
          installedAt: '2026-12-08T00:00:00Z'
        }
      }
    })
    assert.equal(reg8.active.vad_onnx, 'silero-vad')
    assert.equal(reg8.installed['silero-vad']?.kind, 'vad_onnx')
  })

  it('prevents recursive O(2^N) magicHistory bloat, expands linkID & videoTracks/audioTracks in partial apply, tracks concurrent Claude tool deltas, enforces path traversal guard & multi-action verify routing', () => {
    // 1. Strip magicHistory from rollback snapshot + cap beforeRoomJson retention to 5 newest entries
    const projWithHistory = {
      clips: [{ id: 'c1' }],
      magicHistory: [{ id: 'h0', time: 1, prompt: 'old', mode: 'llm', summary: 'old', beforeRoomJson: '{"nested":true}' }]
    }
    const stripped = stripMagicHistoryForRollback(projWithHistory)
    assert.equal(stripped.includes('magicHistory'), false, 'beforeRoomJson must strip magicHistory')
    const rawEntries = Array.from({ length: 8 }, (_, idx) => ({
      id: `h-${idx}`,
      time: 1000 + idx,
      prompt: `edit step ${idx}`,
      mode: 'llm',
      summary: `sum ${idx}`,
      beforeRoomJson: JSON.stringify({ version: 1, project: { clips: [], magicHistory: [{ id: 'leak' }] } })
    }))
    const normHist = normalizeMagicHistory(rawEntries)!
    assert.equal(normHist.length, 8)
    for (let i = 0; i < 5; i++) {
      assert.ok(normHist[i].beforeRoomJson, `Top 5 entry ${i} keeps beforeRoomJson`)
      assert.equal(normHist[i].beforeRoomJson!.includes('magicHistory'), false, 'Embedded magicHistory must be stripped')
    }
    for (let i = 5; i < 8; i++) {
      assert.equal(normHist[i].beforeRoomJson, undefined, `Entry ${i} beyond top 5 drops beforeRoomJson`)
    }

    // 2. Partial proposal expands shared linkID A/V partners bidirectionally & merges real videoTracks/audioTracks
    const baseLinked = {
      videoTracks: [{ id: 'V1' }],
      audioTracks: [{ id: 'A1' }],
      assets: [{ id: 'M1' }],
      clips: [
        { id: 'v1', trackID: 'V1', assetID: 'M1', linkID: 'L1', text: 'v-old' },
        { id: 'a1', trackID: 'A1', assetID: 'M1', linkID: 'L1', text: 'a-old' },
        { id: 'v2', trackID: 'V1', assetID: 'M1', text: 'v2-keep' }
      ]
    }
    const finalLinked = {
      videoTracks: [{ id: 'V1' }, { id: 'V2' }],
      audioTracks: [{ id: 'A1' }, { id: 'A2' }],
      assets: [{ id: 'M1' }, { id: 'M2' }],
      clips: [
        { id: 'v1', trackID: 'V1', assetID: 'M1', linkID: 'L1', text: 'v-new' },
        { id: 'a1', trackID: 'A1', assetID: 'M1', linkID: 'L1', text: 'a-new' },
        { id: 'v3', trackID: 'V2', assetID: 'M2', text: 'v3-added' }
      ]
    }
    // User only ticks `v1` and `v3` -> linked partner `a1` must auto-follow, `V2` and `M2` must be merged, `v2` preserved
    const mergedLinked = buildPartialProposalProject(baseLinked, finalLinked, new Set(['v1', 'v3']))
    assert.deepEqual(
      mergedLinked.clips.map((c) => `${c.id}:${c.text}`),
      ['v1:v-new', 'a1:a-new', 'v2:v2-keep', 'v3:v3-added']
    )
    assert.deepEqual(mergedLinked.videoTracks?.map((t) => t.id), ['V1', 'V2'])
    assert.deepEqual(mergedLinked.audioTracks?.map((t) => t.id), ['A1'])
    assert.deepEqual(mergedLinked.assets?.map((a) => a.id), ['M1', 'M2'])

    // 3. Claude CLI concurrent multi-tool_use & batched tool_result exact delta accounting
    let inFlight = 0
    const dUse = countClaudeStreamToolDelta({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', name: 'mcp__directcut-builtin__get_project' },
          { type: 'tool_use', name: 'mcp__directcut-builtin__list_media' },
          { type: 'tool_use', name: 'mcp__directcut-builtin__get_scopes' }
        ]
      }
    })
    assert.equal(dUse.delta, 3)
    inFlight += dUse.delta
    const dRes = countClaudeStreamToolDelta({
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: '1' },
          { type: 'tool_result', tool_use_id: '2' },
          { type: 'tool_result', tool_use_id: '3' }
        ]
      }
    })
    assert.equal(dRes.delta, -3)
    inFlight = Math.max(0, inFlight + dRes.delta)
    assert.equal(inFlight, 0, 'Batched multi tool_result must return inFlightToolCalls to 0')

    // 4. FileVersionStore blocks `../` path traversal in index.json
    assert.equal(isSafeVersionFilename('ver_123.room'), true)
    assert.equal(isSafeVersionFilename('../../evil.room'), false)
    assert.equal(isSafeVersionFilename('sub/a.room'), false)
    assert.equal(isSafeVersionFilename('C:\\evil.room'), false)
    const tmpRoot = mkdtempSync(join(tmpdir(), 'dc-ver-sec-'))
    try {
      const store = new FileVersionStore(tmpRoot)
      const projKey = computeProjectVersionKey('sec_test')
      const dir = store.getProjectDir(projKey)
      mkdirSync(dir, { recursive: true })
      const outsidePath = join(tmpRoot, 'outside.room')
      writeFileSync(outsidePath, '{"secret":true}', 'utf8')
      assert.equal(resolveSafeVersionFilePath(dir, '../../outside.room'), null)
      writeFileSync(
        join(dir, 'index.json'),
        JSON.stringify({
          version: 1,
          projectKey: projKey,
          entries: [
            {
              id: 'evil1',
              name: 'Traversal',
              kind: 'manual',
              createdAt: '2026-12-08T00:00:00Z',
              sha256: 'deadbeef',
              bytes: 16,
              clipCount: 0,
              duration: 0,
              file: '../../outside.room'
            }
          ]
        }),
        'utf8'
      )
      assert.equal(store.list(projKey).count, 0, 'Traversal entry must be stripped on read')
      assert.equal(store.restore({ projectKey: projKey, versionId: 'evil1' }).ok, false)
      assert.equal(store.delete(projKey, 'evil1').ok, false)
      assert.equal(readFileSync(outsidePath, 'utf8'), '{"secret":true}', 'Outside file must never be deleted')
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }

    // 5. Multi-action tools distinguish read vs write in autonomous self-verification state machine
    const smRead = createAutoVerifyStateMachine()
    smRead.recordToolCall('magic_director', { action: 'plan' }, true)
    smRead.recordToolCall('case_library', { action: 'list' }, true)
    smRead.recordToolCall('get_histogram', {}, true)
    smRead.recordToolCall('measure_loudness', {}, true)
    assert.equal(smRead.evaluateBeforeFinish().needsVerification, false)

    const smMut = createAutoVerifyStateMachine()
    smMut.recordToolCall('magic_director', { action: 'run' }, true)
    assert.equal(smMut.evaluateBeforeFinish().needsVerification, true, 'magic_director(run) must require verification')
  })
})

describe('Wave 2 (v2.0.0) Creative Suite: 18 FX, 16 transitions, 14 looks, 18 captions, cubic Bezier de Casteljau splitting, Slip & .room parity', () => {
  it('locks byte-exact catalog counts and canonical IDs across FX, transitions, looks, captions, layouts, and keyframes', () => {
    assert.equal(FX_PRESETS.length, 18)
    assert.equal(new Set(FX_PRESETS.map((f) => f.id)).size, 18)
    assert.equal(TRANSITION_PRESETS.length, 16)
    assert.equal(normalizeTransitionKind('whip_pan_left'), 'whipPanLeft')
    assert.equal(normalizeTransitionKind('burn_dissolve'), 'burnDissolve')
    assert.equal(normalizeTransitionKind('dip_to_black'), 'dipToBlack')
    assert.equal(normalizeTransitionKind('irisCircle'), 'irisCircle')
    assert.equal(normalizeProjectTransitionKind('page_curl'), 'pageCurl')

    assert.equal(BUILTIN_LOOK_NAMES.length, 14)
    assert.ok(BUILTIN_LOOK_NAMES.includes('Film print'))
    for (const stock of ['Classic Chrome', 'Portra 400', 'Velvia 50', 'Ricoh GR', 'Kodak Gold 200', 'CineStill 800T']) {
      assert.ok(BUILTIN_LOOK_NAMES.includes(stock), `Missing Wave 2 film stock ${stock}`)
    }

    assert.equal(CAPTION_STYLE_PRESETS.length, 19)
    assert.ok(CAPTION_STYLE_PRESETS.some((p) => p.id === 'cinema_clean'))
    assert.equal(CAPTION_MOTIONS.length, 5)
    assert.equal(CAPTION_ANCHORS.length, 9)
    assert.equal(NAMED_LAYOUT_PRESETS.length, 8)
    assert.equal(KEYFRAME_PROPERTIES.length, 9)
  })

  it('splits cubic Bezier keyframes via exact de Casteljau subdivision with < 1e-6 curve error across split_clip / trim_head / trim_tail', () => {
    const origPoints = [
      { time: 0, value: 1.0, easing: 'bezier' as const, handleOut: [0.18, 0.85] as [number, number] },
      { time: 4.0, value: 2.6, easing: 'linear' as const, handleIn: [0.78, 0.12] as [number, number] }
    ]
    const splitAt = 1.73
    const splitRes = splitKeyframesMapAt({ scale: origPoints }, splitAt)
    assert.ok(splitRes.left?.scale && splitRes.right?.scale)

    // Left segment [0, splitAt] must match original curve to < 1e-6 everywhere
    for (let i = 0; i <= 20; i++) {
      const t = (splitAt * i) / 20
      const expected = evaluateKeyframes(origPoints, t, 1.0)
      const actual = evaluateKeyframes(splitRes.left!.scale, t, 1.0)
      assert.ok(Math.abs(expected - actual) < 1e-6, `Left drift at t=${t}: expected ${expected}, got ${actual}`)
    }
    // Right segment [0, 4 - splitAt] must match original curve at (splitAt + localT) to < 1e-6 everywhere
    for (let i = 0; i <= 20; i++) {
      const localT = ((4.0 - splitAt) * i) / 20
      const expected = evaluateKeyframes(origPoints, splitAt + localT, 1.0)
      const actual = evaluateKeyframes(splitRes.right!.scale, localT, 1.0)
      assert.ok(Math.abs(expected - actual) < 1e-6, `Right drift at localT=${localT}: expected ${expected}, got ${actual}`)
    }

    // Verify trimKeyframesHead & trimKeyframesTail match too
    const trimmedHead = trimKeyframesHead({ scale: origPoints }, splitAt)
    assert.ok(Math.abs(evaluateKeyframes(trimmedHead?.scale, 0.8, 1) - evaluateKeyframes(origPoints, splitAt + 0.8, 1)) < 1e-6)
    const trimmedTail = trimKeyframesTail({ scale: origPoints }, splitAt)
    assert.ok(Math.abs(evaluateKeyframes(trimmedTail?.scale, 0.9, 1) - evaluateKeyframes(origPoints, 0.9, 1)) < 1e-6)

    // Verify splitProjectAt propagates exact Bezier split to both halves of a real Clip
    const proj = makeDefaultProject()
    proj.clips = [
      {
        ...proj.clips[0],
        id: 'kf-clip',
        start: 0,
        duration: 4.0,
        keyframes: { scale: origPoints }
      }
    ]
    const afterSplit = splitProjectAt(proj, splitAt)
    assert.equal(afterSplit.clips.length, 2)
    const [leftClip, rightClip] = afterSplit.clips
    assert.ok(Math.abs(evaluateKeyframes(leftClip.keyframes?.scale, 1.1, 1) - evaluateKeyframes(origPoints, 1.1, 1)) < 1e-6)
    assert.ok(Math.abs(evaluateKeyframes(rightClip.keyframes?.scale, 0.7, 1) - evaluateKeyframes(origPoints, splitAt + 0.7, 1)) < 1e-6)

    // Verify trimClipHeadTo & trimClipTailTo preserve curve values
    const headTrimmed = trimClipHeadTo(proj.clips[0], splitAt)
    assert.ok(Math.abs(evaluateKeyframes(headTrimmed.keyframes?.scale, 0.5, 1) - evaluateKeyframes(origPoints, splitAt + 0.5, 1)) < 1e-6)
    const tailTrimmed = trimClipTailTo(proj.clips[0], splitAt)
    assert.ok(Math.abs(evaluateKeyframes(tailTrimmed.keyframes?.scale, 1.2, 1) - evaluateKeyframes(origPoints, 1.2, 1)) < 1e-6)
  })

  it('maintains 100% lossless .room parity for legacy projects while round-tripping all Wave 2 optional fields', () => {
    const legacy = makeDefaultProject()
    const normalizedLegacy = normalizeLoadedProject(legacy)
    assert.equal('fxStack' in normalizedLegacy.clips[0], false)
    assert.equal('keyframes' in normalizedLegacy.clips[0], false)
    assert.equal('flexCrop' in normalizedLegacy.clips[0], false)
    assert.equal('backgroundFill' in normalizedLegacy.clips[0], false)
    assert.equal('multicamGroups' in normalizedLegacy, false)

    const rich: Project = {
      ...makeDefaultProject(),
      multicamGroups: [
        {
          id: 'mc-1',
          name: 'Interview A/B',
          syncMethod: 'audio',
          angles: [
            { angleIndex: 0, assetId: 'A1', name: 'Cam A', offsetSec: 0, confidence: 0.99 },
            { angleIndex: 1, assetId: 'A2', name: 'Cam B', offsetSec: 0.145, confidence: 0.93, muted: true }
          ]
        }
      ],
      captions: {
        hidden: false,
        style: {
          size: 74,
          y: 0.72,
          highlight: true,
          preset: 'tiktok_pop',
          motion: 'karaoke_pulse',
          anchor: 'bottom_center',
          pillBg: true,
          pillColor: { r: 0.05, g: 0.06, b: 0.08, a: 0.85 },
          pillRadius: 16,
          bilingualEnabled: true,
          bilingualLines: { '0.00': 'Hello world' },
          translationFingerprint: 'cap_12345678'
        },
        overrides: [{ time: 0, text: '你好世界' }]
      }
    }
    rich.clips[0] = {
      ...rich.clips[0],
      transform: { scale: 1.15, x: 0.05, y: -0.02, rotation: 12, scaleX: 1.0, scaleY: 0.92 },
      transitionIn: { kind: 'whip_pan_left' as unknown as 'whipPanLeft', duration: 0.35 },
      fxStack: [{ id: 'fx-1', kind: 'halation', enabled: true, intensity: 0.6, params: { threshold: 0.78 } }],
      flexCrop: { top: 0.05, bottom: 0.05, left: 0.1, right: 0.1, cornerRadius: 0.06 },
      backgroundFill: { mode: 'blur', blurRadius: 28, dim: 0.4 },
      multicamGroupId: 'mc-1',
      multicamAngleIndex: 1
    }

    const roundTripped = normalizeLoadedProject(JSON.parse(JSON.stringify(rich)) as Project)
    assert.equal(roundTripped.clips[0].transitionIn?.kind, 'whipPanLeft')
    assert.equal(roundTripped.clips[0].transform?.rotation, 12)
    assert.equal(roundTripped.clips[0].fxStack?.[0].kind, 'halation')
    assert.equal(roundTripped.clips[0].flexCrop?.cornerRadius, 0.06)
    assert.equal(roundTripped.clips[0].backgroundFill?.mode, 'blur')
    assert.equal(roundTripped.multicamGroups?.[0].angles.length, 2)
    assert.equal(roundTripped.captions?.style.preset, 'tiktok_pop')
    assert.equal(roundTripped.captions?.style.bilingualLines?.['0.00'], 'Hello world')
  })

  it('detects bilingual caption staleness cleanly via deterministic fingerprint', () => {
    const ovA = [{ time: 0.5, text: '欢迎来到剪辑台' }]
    const ovB = [{ time: 0.5, text: '欢迎来到 DirectCut 2.0' }]
    const fpA = computeCaptionTranslationFingerprint(ovA)
    const fpB = computeCaptionTranslationFingerprint(ovB)
    assert.notEqual(fpA, fpB)
    assert.equal(isCaptionTranslationStale(false, fpA, fpB), false)
    assert.equal(isCaptionTranslationStale(true, fpA, fpA), false)
    assert.equal(isCaptionTranslationStale(true, fpA, fpB), true)
    assert.equal(isCaptionTranslationStale(true, undefined, fpA), true)
  })

  it('performs Slip edit keeping timeline bounds fixed, linking A/V partners, clamping asset bounds, and respecting locked tracks', () => {
    const pureSlip = computeSlipSourceStart({
      currentSourceStart: 2.0,
      sourceSpanSec: 3.0,
      requestedDeltaSec: 10.0,
      assetDurationSec: 8.0
    })
    assert.equal(pureSlip.nextSourceStart, 5.0)
    assert.equal(pureSlip.appliedDeltaSec, 3.0)

    const proj = makeDefaultProject()
    const vTrack = proj.videoTracks[0].id
    const aTrack = proj.audioTracks[0].id
    const asset: MediaAsset = {
      id: 'asset-slip',
      path: 'C:/media/clip.mp4',
      name: 'clip.mp4',
      kind: 'video',
      duration: 10.0,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true
    }
    proj.assets = [asset]
    proj.clips = [
      {
        ...proj.clips[0],
        id: 'v-slip',
        trackID: vTrack,
        kind: 'video',
        assetID: asset.id,
        linkID: 'LINK-1',
        start: 1.5,
        duration: 3.0,
        sourceStart: 2.0,
        speed: 1.0
      },
      {
        ...proj.clips[0],
        id: 'a-slip',
        trackID: aTrack,
        kind: 'audio',
        assetID: asset.id,
        linkID: 'LINK-1',
        start: 1.5,
        duration: 3.0,
        sourceStart: 2.0,
        speed: 1.0
      }
    ]

    const slipped = slipProjectClip(proj, 'v-slip', 1.25)
    assert.equal(slipped.appliedDeltaSec, 1.25)
    assert.equal(slipped.affectedClipIds.length, 2)
    for (const c of slipped.project.clips) {
      assert.equal(c.start, 1.5, 'Slip must never shift clip timeline start')
      assert.equal(c.duration, 3.0, 'Slip must never change clip timeline duration')
      assert.equal(c.sourceStart, 3.25, 'Linked A/V sourceStart must slip in lockstep')
    }

    // Clamp at source start 0
    const clampedBack = slipProjectClip(proj, 'v-slip', -9.0)
    assert.equal(clampedBack.appliedDeltaSec, -2.0)
    assert.equal(clampedBack.project.clips[0].sourceStart, 0)

    // Locked audio partner blocks entire linked slip group so A/V never desynchronizes
    const lockedProj: Project = {
      ...proj,
      audioTracks: proj.audioTracks.map((t) => ({ ...t, locked: true }))
    }
    const blocked = slipProjectClip(lockedProj, 'v-slip', 1.0)
    assert.equal(blocked.appliedDeltaSec, 0)
    assert.equal(blocked.project.clips[0].sourceStart, 2.0)
  })

  it('classifies Wave 2 MCP tools #78-#83 read-only vs mutating actions accurately in auto-verify state machine', () => {
    const smRead = createAutoVerifyStateMachine()
    smRead.recordToolCall('set_fx_stack', { action: 'list_presets' }, true)
    smRead.recordToolCall('set_fx_stack', { action: 'get' }, true)
    smRead.recordToolCall('manage_keyframes', { action: 'get' }, true)
    smRead.recordToolCall('manage_keyframes', { action: 'evaluate' }, true)
    smRead.recordToolCall('apply_layout_and_reframe', { action: 'list_layouts' }, true)
    smRead.recordToolCall('track_and_safe_zones', { action: 'analyze_safe_zones' }, true)
    smRead.recordToolCall('multicam_edit', { action: 'list_groups' }, true)
    smRead.recordToolCall('ffmpeg_filter', { action: 'inspect_capabilities' }, true)
    smRead.recordToolCall('ffmpeg_filter', { action: 'list_presets' }, true)
    assert.equal(smRead.evaluateBeforeFinish().needsVerification, false)

    for (const [tool, act] of [
      ['set_fx_stack', 'add'],
      ['manage_keyframes', 'set'],
      ['apply_layout_and_reframe', 'apply_named_layout'],
      ['track_and_safe_zones', 'apply_caption_avoidance'],
      ['multicam_edit', 'switch_cam'],
      ['ffmpeg_filter', 'set_clip_filter'],
      ['ffmpeg_filter', 'set_master_filter'],
      ['ffmpeg_filter', 'set_subtitle_engine']
    ] as const) {
      const sm = createAutoVerifyStateMachine()
      sm.recordToolCall(tool, { action: act }, true)
      assert.equal(sm.evaluateBeforeFinish().needsVerification, true, `${tool}(${act}) must be classified as mutating`)
    }
  })

  it('auditor #252 regressions: strips default/empty .room fields, clears target FX on paste, freezes without keyframes while keeping rotation/scaleXY, guards overshoot de Casteljau & cross-checks dual implementations', () => {
    // 1. Cross-check 16 transition normalizers between wave2Catalog.ts & project.ts
    for (const tr of TRANSITION_PRESETS) {
      assert.equal(normalizeProjectTransitionKind(tr.id), normalizeTransitionKind(tr.id))
      assert.equal(normalizeProjectTransitionKind(tr.snakeId), normalizeTransitionKind(tr.snakeId))
    }

    // 2. Overshoot cubic Bezier split near S0[1] ≈ 0 + boundary single-point handle cleanup + dual cross-check
    const overshootPts = [
      { time: 0, value: 0.0, easing: 'bezier' as const, handleOut: [0.22, -0.45] as [number, number] },
      { time: 4.0, value: 1.0, easing: 'linear' as const, handleIn: [0.75, 1.4] as [number, number] }
    ]
    const oversplitCatalog = splitKeyframesMapAt({ x: overshootPts }, 0.95)
    const projOv = makeDefaultProject()
    projOv.clips = [{ ...projOv.clips[0], id: 'ov1', start: 0, duration: 4.0, keyframes: { x: overshootPts } }]
    const splitProjOv = splitProjectAt(projOv, 0.95)
    assert.deepEqual(splitProjOv.clips[0].keyframes?.x, oversplitCatalog.left?.x)
    assert.deepEqual(splitProjOv.clips[1].keyframes?.x, oversplitCatalog.right?.x)
    for (const pt of [...(oversplitCatalog.left?.x ?? []), ...(oversplitCatalog.right?.x ?? [])]) {
      assert.ok(Number.isFinite(pt.value))
      if (pt.handleOut) assert.ok(Number.isFinite(pt.handleOut[0]) && Number.isFinite(pt.handleOut[1]))
      if (pt.handleIn) assert.ok(Number.isFinite(pt.handleIn[0]) && Number.isFinite(pt.handleIn[1]))
    }
    // Single-point left split before first keyframe clears residual handles
    const boundarySplit = splitKeyframesMapAt(
      { scale: [{ time: 1.0, value: 1.2, easing: 'bezier', handleOut: [0.3, 0.8], handleIn: [0.7, 0.2] }] },
      0.5
    )
    assert.equal(boundarySplit.left?.scale[0].handleIn, undefined)
    assert.equal(boundarySplit.left?.scale[0].handleOut, undefined)

    // 3. normalizeLoadedProject strips empty/zero-default Wave 2 fields cleanly
    const polluted: Project = {
      ...makeDefaultProject(),
      multicamGroups: [],
      captions: {
        hidden: false,
        style: {
          size: 64,
          y: 0.78,
          highlight: true,
          pillBg: false,
          pillColor: { r: 0, g: 0, b: 0, a: 0.5 },
          pillRadius: 12,
          bilingualEnabled: false,
          bilingualLines: { '0.00': '   ' },
          translationFingerprint: 'stale_unused',
          motion: 'none'
        }
      }
    }
    polluted.clips[0] = {
      ...polluted.clips[0],
      transform: { scale: 1, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      fxStack: [],
      keyframes: { scale: [] },
      flexCrop: { top: 0, bottom: 0, left: 0, right: 0, cornerRadius: 0 },
      backgroundFill: { mode: 'none' }
    }
    const cleaned = normalizeLoadedProject(polluted)
    assert.equal('multicamGroups' in cleaned, false)
    assert.equal('fxStack' in cleaned.clips[0], false)
    assert.equal('keyframes' in cleaned.clips[0], false)
    assert.equal('flexCrop' in cleaned.clips[0], false)
    assert.equal('backgroundFill' in cleaned.clips[0], false)
    assert.equal('rotation' in (cleaned.clips[0].transform ?? {}), false)
    assert.equal('scaleX' in (cleaned.clips[0].transform ?? {}), false)
    assert.equal('scaleY' in (cleaned.clips[0].transform ?? {}), false)
    assert.equal('pillBg' in (cleaned.captions?.style ?? {}), false)
    assert.equal('bilingualEnabled' in (cleaned.captions?.style ?? {}), false)
    assert.equal('bilingualLines' in (cleaned.captions?.style ?? {}), false)
    assert.equal('motion' in (cleaned.captions?.style ?? {}), false)

    // 4. applyClipAttributesToProject clears stale fxStack/flexCrop/backgroundFill when source clip has none
    const pasteProj = makeDefaultProject()
    const cleanSource: Clip = { ...pasteProj.clips[0], id: 'src-clean' }
    const dirtyTarget: Clip = {
      ...pasteProj.clips[1],
      id: 'dst-dirty',
      fxStack: [{ id: 'f1', kind: 'glow', enabled: true, intensity: 0.6 }],
      flexCrop: { top: 0.1, bottom: 0.1, left: 0.1, right: 0.1, cornerRadius: 0.12 },
      backgroundFill: { mode: 'blur', blurRadius: 20, dim: 0.3 }
    }
    pasteProj.clips = [cleanSource, dirtyTarget]
    const copied = extractClipAttributes(cleanSource, 'clean', ['effects'])
    const pasted = applyClipAttributesToProject(pasteProj, new Set(['dst-dirty']), copied, ['effects'])
    const updatedTarget = pasted.project.clips.find((c) => c.id === 'dst-dirty')!
    assert.equal(updatedTarget.fxStack, undefined)
    assert.equal(updatedTarget.flexCrop, undefined)
    assert.equal(updatedTarget.backgroundFill, undefined)

    // 5. freezeClipAtPlayhead drops dynamic keyframes while keeping static rotation/scaleX/scaleY
    const freezeProj = makeDefaultProject()
    freezeProj.clips = [
      {
        ...freezeProj.clips[0],
        id: 'vid-freeze',
        kind: 'video',
        start: 0,
        duration: 4.0,
        transform: { scale: 1.2, x: 0.1, y: -0.05, rotation: 15, scaleX: 1.1, scaleY: 0.9 },
        keyframes: { scale: [{ time: 0, value: 1 }, { time: 4, value: 2 }] }
      }
    ]
    const frozen = freezeClipAtPlayhead(freezeProj, 'vid-freeze', 2.0, 1.5)
    assert.ok(frozen.freezeClipId)
    const freezeClip = frozen.project.clips.find((c) => c.id === frozen.freezeClipId)!
    assert.equal(freezeClip.keyframes, undefined)
    assert.equal(freezeClip.transform?.rotation, 15)
    assert.equal(freezeClip.transform?.scaleX, 1.1)
    assert.equal(freezeClip.transform?.scaleY, 0.9)

    // 6. Bilingual fingerprint strictly matches #260 cross-stack UTF-16 djb2 ADD spec (`overrides` or `asrLines` + `|fx:` fixes)
    const djb2AddRef = (s: string): string => {
      let h = 5381
      for (let i = 0; i < s.length; i++) h = (((h << 5) + h) + s.charCodeAt(i)) >>> 0
      return `cap_${h.toString(16).padStart(8, '0')}`
    }
    const fpEmpty = computeCaptionTranslationFingerprint([])
    assert.equal(fpEmpty, 'cap_00001505')
    const fpWithFix = computeCaptionTranslationFingerprint(
      [{ time: 0.5, text: ' Hello ' }],
      [{ start: 0.1, text: 'ignored when overrides present' }],
      { b: '2', a: '1' }
    )
    assert.equal(fpWithFix, djb2AddRef('0.500:Hello|fx:a=1;b=2'))
    const fpTr1 = computeCaptionTranslationFingerprint([], [{ start: 1.25, text: 'Hello world' }])
    const fpTr2 = computeCaptionTranslationFingerprint([], [{ start: 1.25, text: 'Hello DirectCut' }])
    assert.equal(fpTr1, djb2AddRef('1.250:Hello world'))
    assert.notEqual(fpTr1, fpTr2)
    assert.equal(isCaptionTranslationStale(true, fpTr1, fpTr2), true)

    // 7. FlexCrop.cornerRadius clamps strictly to [0, 0.5] and CaptionStyle.pillRadius clamps to [0, 64]
    const clampProj = makeDefaultProject()
    clampProj.clips[0] = {
      ...clampProj.clips[0],
      flexCrop: { top: 0.02, bottom: 0.02, left: 0.02, right: 0.02, cornerRadius: 0.9 }
    }
    clampProj.captions = {
      hidden: false,
      style: { size: 64, y: 0.78, highlight: true, pillBg: true, pillRadius: 120 }
    }
    const clampedNorm = normalizeLoadedProject(clampProj)
    assert.equal(clampedNorm.clips[0].flexCrop?.cornerRadius, 0.5)
    assert.equal(clampedNorm.captions?.style.pillRadius, 64)

    // 8. FFmpeg clip/master filters & subtitleRenderEngine normalize cleanly and survive copy/paste attributes
    const ffProj: Project = {
      ...makeDefaultProject(),
      masterFfmpegVf: 'cinema_sharpen',
      masterFfmpegAf: 'broadcast_limiter',
      subtitleRenderEngine: 'ffmpeg_ass'
    }
    ffProj.clips[0] = { ...ffProj.clips[0], id: 'ff1', ffmpegVf: 'cinema_optics_subtle', ffmpegAf: 'broadcast_voice' }
    ffProj.clips[1] = { ...ffProj.clips[1], id: 'ff2', ffmpegVf: 'none', ffmpegAf: '' }
    const ffNorm = normalizeLoadedProject(ffProj)
    assert.equal(ffNorm.masterFfmpegVf, 'cinema_sharpen')
    assert.equal(ffNorm.masterFfmpegAf, 'broadcast_limiter')
    assert.equal(ffNorm.subtitleRenderEngine, 'ffmpeg_ass')
    assert.equal(ffNorm.clips[0].ffmpegVf, 'cinema_optics_subtle')
    assert.equal(ffNorm.clips[0].ffmpegAf, 'broadcast_voice')
    assert.equal('ffmpegVf' in ffNorm.clips[1], false)
    assert.equal('ffmpegAf' in ffNorm.clips[1], false)
  })

  it('locks 12 pro text animation presets across 4 categories and preserves TextStyle fields in deep clone & .room normalization', () => {
    assert.equal(TEXT_ANIMATION_CATEGORIES.length, 4)
    assert.equal(TEXT_ANIMATION_PRESETS.length, 12)
    assert.equal(new Set(TEXT_ANIMATION_PRESETS.map((p) => p.id)).size, 12)
    for (const cat of TEXT_ANIMATION_CATEGORIES) {
      assert.equal(TEXT_ANIMATION_PRESETS.filter((p) => p.category === cat.id).length, 3)
    }

    const base = makeDefaultProject()
    const animatedClip: Clip = {
      id: 'txt-anim-1',
      trackID: base.videoTracks[1].id,
      kind: 'text',
      start: 0,
      duration: 3.0,
      sourceStart: 0,
      speed: 1,
      fadeIn: 0,
      fadeOut: 0,
      gainDB: 0,
      color: { r: 0, g: 0, b: 0, a: 0 },
      text: {
        ...defaultTextStyle('SPLIT'),
        animation: 'cross_slide',
        animationDuration: 0.85,
        animationLoop: true,
        animationAccent: { r: 1, g: 0.84, b: 0.12, a: 1 },
        secondaryText: 'NEXT'
      }
    }
    const cloned = cloneClipDeep(animatedClip)
    assert.equal(cloned.text.animation, 'cross_slide')
    assert.equal(cloned.text.animationDuration, 0.85)
    assert.equal(cloned.text.animationLoop, true)
    assert.equal(cloned.text.secondaryText, 'NEXT')
    assert.ok(cloned.text.animationAccent && cloned.text.animationAccent !== animatedClip.text.animationAccent)

    const norm = normalizeLoadedProject({ ...base, clips: [animatedClip] })
    assert.equal(norm.clips[0].text.animation, 'cross_slide')
    assert.equal(norm.clips[0].text.secondaryText, 'NEXT')
  })
})
