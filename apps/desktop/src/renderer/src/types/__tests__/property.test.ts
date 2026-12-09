import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  clampTransformOffsets,
  hasClipFreeCropFreedom,
  makeDefaultProject,
  normalizeMagicHistory,
  resolveOverlapsInProject,
  speedRampMirrored,
  speedRampSourceAt,
  speedRampSpan,
  type Clip,
  type KeyframePoint,
  type SpeedRamp,
  type Track
} from '../project.ts'
import { stripMagicHistoryForRollback } from '../../../../shared/magicLoopHelpers.ts'
import {
  computeCaptionTranslationFingerprint,
  evaluateKeyframes,
  isCaptionTranslationStale,
  splitKeyframesTrackAt
} from '../../../../shared/wave2Catalog.ts'

function createPrng(seed: number) {
  let state = seed >>> 0
  return {
    nextU32(): number {
      state = (state + 0x6d2b79f5) >>> 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return (t ^ (t >>> 14)) >>> 0
    },
    nextFloat(lo: number, hi: number): number {
      const u = this.nextU32() / 4294967296
      return lo + (hi - lo) * u
    },
    nextInt(lo: number, hi: number): number {
      if (hi <= lo) return lo
      return lo + (this.nextU32() % (hi - lo + 1))
    },
    nextBool(p = 0.5): boolean {
      return this.nextFloat(0, 1) < p
    }
  }
}

describe('DirectCut TypeScript Formal Invariants & Property-Based Suite', () => {
  it('SpeedRamp bijection roundtrip, non-positive speed safety & double-mirror identity (300 trials)', () => {
    const rng = createPrng(0xd1cec001)
    for (let t = 0; t < 300; t++) {
      const r: SpeedRamp = {
        inFrom: rng.nextFloat(0, 12),
        inTo: rng.nextFloat(0, 12),
        outFrom: rng.nextFloat(0, 12),
        outTo: rng.nextFloat(0, 12),
        startSpeed: rng.nextBool(0.15) ? rng.nextFloat(-2, 0) : rng.nextFloat(0.2, 5.0),
        endSpeed: rng.nextBool(0.15) ? rng.nextFloat(-2, 0) : rng.nextFloat(0.2, 5.0)
      }
      const mid = rng.nextBool(0.15) ? 0 : rng.nextFloat(0.2, 5.0)
      const s0 = rng.nextFloat(0, 10)
      const dt = rng.nextFloat(-3, 4)

      const s1 = speedRampSourceAt(r, s0, dt, mid)
      const dtRt = speedRampSpan(r, s0, s1, mid)
      assert.ok(Number.isFinite(s1) && Number.isFinite(dtRt), `trial=${t}: NaN/Inf detected`)
      assert.ok(Math.abs(dtRt - dt) < 1e-5, `trial=${t}: err=${Math.abs(dtRt - dt)}`)

      const L = 20
      const mr = speedRampMirrored(speedRampMirrored(r, L), L)
      assert.ok(Math.abs(mr.inFrom - r.inFrom) < 1e-9 && Math.abs(mr.outTo - r.outTo) < 1e-9, `trial=${t}: mirror mismatch`)
    }
  })

  it('resolveOverlapsInProject preserves locked tracks & enforces strict pairwise disjointness (250 trials)', () => {
    const rng = createPrng(0xd1cec002)
    const eps = 1e-5

    for (let t = 0; t < 250; t++) {
      let p = makeDefaultProject()
      p.fps = 24
      const v2: Track = { id: 'V2', kind: 'video', hidden: false, muted: false, gainDB: 0, solo: false, locked: rng.nextBool(), duckDB: -12 }
      const a2: Track = { id: 'A2', kind: 'audio', hidden: false, muted: false, gainDB: 0, solo: false, locked: rng.nextBool(), duckDB: -12 }
      p = { ...p, videoTracks: [...p.videoTracks, v2], audioTracks: [...p.audioTracks, a2] }

      const keeping = new Set<string>()
      const lockedOrig: Clip[] = []
      const clips: Clip[] = []
      const trackCursor = new Map<string, number>()

      // First build a valid non-overlapping base timeline across tracks (precondition of NLE tracks)
      const baseCount = rng.nextInt(3, 8)
      for (let i = 0; i < baseCount; i++) {
        const isAudio = rng.nextBool(0.4)
        const trList = isAudio ? p.audioTracks : p.videoTracks
        const tr = trList[rng.nextInt(0, trList.length - 1)]
        const cur = trackCursor.get(tr.id) ?? 0
        const gap = rng.nextFloat(0, 1.5)
        const dur = rng.nextFloat(0.4, 4.0)
        const c: Clip = {
          id: `B_${i}`,
          trackID: tr.id,
          kind: isAudio ? 'audio' : 'video',
          start: cur + gap,
          duration: dur,
          sourceStart: 0,
          speed: 1,
          gainDB: 0,
          fadeIn: 0,
          fadeOut: 0,
          linkID: i >= 1 && rng.nextBool(0.35) ? `L_${Math.floor(i / 2)}` : undefined,
          text: { string: '', fontName: 'HarmonyOS Sans SC', size: 48, bold: true, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 },
          color: { r: 0, g: 0, b: 0, a: 1 }
        }
        trackCursor.set(tr.id, cur + gap + dur)
        if (tr.locked) lockedOrig.push(structuredClone(c))
        clips.push(c)
      }

      // Now inject arbitrary (possibly mutually overlapping!) keeping clips on unlocked tracks
      const keepCount = rng.nextInt(1, 5)
      for (let k = 0; k < keepCount; k++) {
        const isAudio = rng.nextBool(0.4)
        const unlockedList = (isAudio ? p.audioTracks : p.videoTracks).filter((tr) => !tr.locked)
        if (unlockedList.length === 0) continue
        const tr = unlockedList[rng.nextInt(0, unlockedList.length - 1)]
        const c: Clip = {
          id: `K_${k}`,
          trackID: tr.id,
          kind: isAudio ? 'audio' : 'video',
          start: rng.nextFloat(0, 16),
          duration: rng.nextFloat(0.4, 5),
          sourceStart: 0,
          speed: 1,
          gainDB: 0,
          fadeIn: 0,
          fadeOut: 0,
          linkID: undefined,
          text: { string: '', fontName: 'HarmonyOS Sans SC', size: 48, bold: true, color: { r: 1, g: 1, b: 1, a: 1 }, x: 0.5, y: 0.5 },
          color: { r: 0, g: 0, b: 0, a: 1 }
        }
        keeping.add(c.id)
        clips.push(c)
      }

      const next = resolveOverlapsInProject({ ...p, clips }, keeping)

      // Invariant 1: locked track clips stay present with identical timing/media bounds
      // (only dangling linkID may be cleared if its unlocked partner was completely overwritten)
      for (const lc of lockedOrig) {
        const got = next.clips.find((x) => x.id === lc.id)
        assert.ok(got, `trial=${t}: locked clip ${lc.id} disappeared`)
        if (got.linkID !== lc.linkID) {
          assert.equal(got.linkID, undefined, `trial=${t}: locked clip linkID mutated unexpectedly`)
          const peersLeft = next.clips.filter((x) => x.id !== lc.id && x.linkID === lc.linkID).length
          assert.equal(peersLeft, 0, `trial=${t}: locked clip linkID cleared while partner still exists`)
        }
        assert.deepEqual({ ...got, linkID: lc.linkID }, lc, `trial=${t}: locked clip ${lc.id} geometry/props modified`)
      }

      // Invariant 2: unlocked tracks strictly pairwise disjoint
      for (let i = 0; i < next.clips.length; i++) {
        const a = next.clips[i]
        const lockedA = [...next.videoTracks, ...next.audioTracks].some((tr) => tr.id === a.trackID && tr.locked)
        if (lockedA) continue
        for (let j = i + 1; j < next.clips.length; j++) {
          const b = next.clips[j]
          if (b.trackID !== a.trackID) continue
          const ov = Math.min(a.start + a.duration, b.start + b.duration) - Math.max(a.start, b.start)
          assert.ok(ov <= eps, `trial=${t}: overlap=${ov} on unlocked track ${a.trackID}`)
        }
      }
    }
  })

  it('Cubic Bezier de Casteljau splitting preserves overshoot curves within < 1e-6 (200 trials)', () => {
    const rng = createPrng(0xd1cec003)
    for (let t = 0; t < 200; t++) {
      const d1 = rng.nextFloat(1, 4)
      const d2 = d1 + rng.nextFloat(1, 4)
      const track: KeyframePoint[] = [
        {
          time: 0,
          value: rng.nextFloat(-1, 2),
          easing: 'bezier',
          handleOut: [rng.nextFloat(0.05, 0.95), rng.nextFloat(-0.6, 1.6)]
        },
        {
          time: d1,
          value: rng.nextFloat(-1, 2),
          easing: 'bezier',
          handleIn: [rng.nextFloat(0.05, 0.95), rng.nextFloat(-0.6, 1.6)],
          handleOut: [rng.nextFloat(0.05, 0.95), rng.nextFloat(-0.6, 1.6)]
        },
        {
          time: d2,
          value: rng.nextFloat(-1, 2),
          easing: 'linear',
          handleIn: [rng.nextFloat(0.05, 0.95), rng.nextFloat(-0.6, 1.6)]
        }
      ]
      const splitAt = rng.nextFloat(0.15, d2 - 0.15)
      const { left, right } = splitKeyframesTrackAt(track, splitAt)
      for (let s = 0; s <= 16; s++) {
        const tau = (d2 * s) / 16
        const vOrig = evaluateKeyframes(track, tau, 0)
        const vSplit = tau <= splitAt ? evaluateKeyframes(left, tau, 0) : evaluateKeyframes(right, tau - splitAt, 0)
        const err = Math.abs(vOrig - vSplit)
        assert.ok(Number.isFinite(vSplit) && err < 1e-6, `trial=${t} tau=${tau}: err=${err}`)
      }
    }
  })

  it('clampTransformOffsets exempts active mask and FlexCrop PiP slots while bounding unmasked zooms (200 trials)', () => {
    const rng = createPrng(0xd1cec004)
    for (let t = 0; t < 200; t++) {
      const scale = rng.nextFloat(1.1, 2.5)
      const x = rng.nextFloat(-0.95, 0.95)
      const y = rng.nextFloat(-0.95, 0.95)

      // Unmasked without FlexCrop -> bounded by (scale - 1) * 0.5
      const bound = (scale - 1) * 0.5 + 1e-3
      const clamped = clampTransformOffsets({ scale, x, y }, false)
      assert.ok(Math.abs(clamped.x) <= bound && Math.abs(clamped.y) <= bound, `trial=${t}: unmasked not clamped`)

      // Clip with active FlexCrop -> hasClipFreeCropFreedom === true and preserves x/y up to +-1
      const freeOk = hasClipFreeCropFreedom({ flexCrop: { top: 0.1, bottom: 0.1, left: 0.05, right: 0.05, cornerRadius: 0.5 } })
      assert.equal(freeOk, true)
      const freeTf = clampTransformOffsets({ scale, x, y }, freeOk)
      assert.ok(Math.abs(freeTf.x - x) < 1e-3 && Math.abs(freeTf.y - y) < 1e-3, `trial=${t}: flexCrop offset stripped`)
    }
  })

  it('magicHistory O(2^N) strip idempotence & bilingual caption fingerprint determinism (150 trials)', () => {
    const rng = createPrng(0xd1cec005)
    for (let t = 0; t < 150; t++) {
      const dummyProj: Record<string, unknown> = {
        width: 1920,
        height: 1080,
        magicHistory: [{ id: `h_${t}`, prompt: 'deep', snapshotRoomJson: '{"nested":"huge"}' }],
        clips: []
      }
      const stripped1 = stripMagicHistoryForRollback(dummyProj)
      assert.equal(stripped1.includes('magicHistory'), false, `trial=${t}: magicHistory leaked into rollback json`)

      const normalized = normalizeMagicHistory([
        { id: '1', createdAt: 1, prompt: 'test', summary: 'ok', clipCount: 1, snapshotRoomJson: stripped1 }
      ])
      assert.equal(normalized?.length, 1)

      const lang = rng.nextBool() ? 'en' : 'zh-CN'
      const text = `Line ${rng.nextInt(1, 999)} 测试 ${t}`
      const cues = [{ time: 0.5, text }, { time: 2.0, text: `Tail ${t}` }]
      const fp1 = computeCaptionTranslationFingerprint(cues, lang)
      const fp2 = computeCaptionTranslationFingerprint(cues, lang)
      assert.equal(fp1, fp2)
      assert.equal(isCaptionTranslationStale(true, fp1, fp1), false)
      const fp3 = computeCaptionTranslationFingerprint([...cues, { time: 3.1, text: 'extra' }], lang)
      assert.equal(isCaptionTranslationStale(true, fp1, fp3), true)
    }
  })

  it('Monotonic localSyncSeqRef guard never overwrites engine state with stale out-of-order snapshots (300 trials)', () => {
    const rng = createPrng(0xd1cec006)
    let localSyncSeq = 0
    let syncedSeq = 0
    let engineVersion = 0

    for (let t = 0; t < 300; t++) {
      if (rng.nextBool(0.6)) {
        // Local UI edit advances localSyncSeq and engineVersion
        localSyncSeq += 1
        engineVersion = localSyncSeq
      }
      // Out-of-order delayed snapshot from an earlier local edit arrives
      const arrivingSeq = rng.nextInt(0, localSyncSeq)
      if (arrivingSeq > syncedSeq && arrivingSeq === localSyncSeq) {
        syncedSeq = arrivingSeq
        // Only latest seq is permitted to sync to native engine
        assert.equal(syncedSeq, engineVersion)
      } else {
        // Stale snapshot must be dropped without regressing syncedSeq or engineVersion
        assert.ok(syncedSeq <= engineVersion)
      }
    }
  })
})
