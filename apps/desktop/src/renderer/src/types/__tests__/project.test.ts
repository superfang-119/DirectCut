import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  amendUndoStep,
  applyTimelineTrimClipsToProject,
  buildDynamicCaptionBlocks,
  clampTransformOffsets,
  closeAllGaps,
  collectCarriedClipIds,
  computeTransitionHandleRoom,
  defaultCaptionTrack,
  defaultColorGrade,
  defaultTextStyle,
  expandLinkedClipIds,
  fitClipTransform,
  hasCustomColorGrade,
  makeDefaultProject,
  makeRoomForTransitions,
  normalizeCaptionStyle,
  normalizeLoadedProject,
  normalizeModelRegistryData,
  pullLeftAvoidingObstacles,
  resolveCaptionOutline,
  resolveOverlapsInProject,
  retimeClipDuration,
  rippleTrimHead,
  rippleTrimTail,
  shiftClipTransform,
  speedRampMirrored,
  speedRampSourceAt,
  speedRampSpan,
  splitProjectAt,
  trimClipHeadTo,
  trimClipTailTo,
  type Clip,
  type MediaAsset,
  type Project,
  type SpeedRamp,
  type UndoAmendMeta
} from '../project.ts'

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
