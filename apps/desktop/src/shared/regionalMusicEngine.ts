// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

export type RegionalCulture = 'jawa' | 'sunda' | 'minang'
export type RegionalVoiceRole = 'drone' | 'pulse' | 'melody' | 'gong' | 'drum'

export interface RegionalSceneInput {
  id: string
  kind: 'narration' | 'dialogue' | 'silence'
  startSec: number
  endSec: number
  speechStartSec?: number
  speechEndSec?: number
  melodyStartSec?: number
  mood?: string
  duckRatio?: number
  threshold?: number
}

export interface RegionalScoreInput {
  culture: RegionalCulture
  scenes: RegionalSceneInput[]
  targetDurationSec: number
}

export interface RegionalNoteEvent {
  startSec: number
  durationSec: number
  midi: number
  role: RegionalVoiceRole
  velocity: number
  pan: number
}

export interface RegionalScore {
  culture: RegionalCulture
  durationSec: number
  scenes: RegionalSceneInput[]
  events: RegionalNoteEvent[]
  approximation: string
  bpm: number
  keySignature: string
}

export interface RegionalWav {
  bytes: Uint8Array
  sampleRate: number
  channels: number
  durationSec: number
  peak: number
  eventCount: number
}

const APPROXIMATION = 'Approximate procedural style, not an authoritative reconstruction of traditional instruments or modes.'
const CULTURES = {
  jawa: { root: 50, scale: [0, 1, 3, 7, 8], bpm: 72, key: 'D pelog-inspired' },
  sunda: { root: 57, scale: [0, 2, 4, 7, 9], bpm: 84, key: 'A pentatonic-inspired' },
  minang: { root: 50, scale: [0, 2, 3, 7, 9], bpm: 96, key: 'D minor-pentatonic-inspired' }
} as const

const REGIONAL_WAV_CACHE_MAX_BYTES = 24 * 1024 * 1024
const regionalWavCache = new Map<string, RegionalWav>()
let regionalWavCacheBytes = 0

function finiteTime(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid regional score ${label}.`)
  return value
}

function stableIndex(id: string, length: number): number {
  let hash = 2166136261
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619)
  return (hash >>> 0) % length
}

function hasMelodySpace(scene: RegionalSceneInput, startSec: number, durationSec: number): boolean {
  if (scene.kind === 'silence') return true
  return startSec >= (scene.speechEndSec ?? scene.startSec) + 0.1 || startSec + durationSec <= (scene.speechStartSec ?? scene.startSec)
}

export function compileRegionalScore(input: RegionalScoreInput): RegionalScore {
  if (!(input.culture in CULTURES)) throw new Error(`Unknown regional music culture: ${String(input.culture)}.`)
  if (!Array.isArray(input.scenes) || input.scenes.length === 0) throw new Error('Regional score requires at least one scene.')
  const durationSec = finiteTime(input.targetDurationSec, 'duration')
  if (durationSec <= 0 || durationSec > 600) throw new Error('Regional score duration must be within 0–600 seconds.')
  const profile = CULTURES[input.culture]
  const scenes = input.scenes.map((scene, index) => {
    const normalized = {
      ...scene,
      speechStartSec: scene.kind === 'silence' ? scene.startSec : scene.speechStartSec,
      speechEndSec: scene.kind === 'silence' ? scene.startSec : scene.speechEndSec
    }
    if (!normalized.id || !['narration', 'dialogue', 'silence'].includes(normalized.kind)) throw new Error(`Invalid scene at index ${index}.`)
    finiteTime(normalized.startSec, 'scene start')
    finiteTime(normalized.endSec, 'scene end')
    const speechStartSec = finiteTime(normalized.speechStartSec ?? normalized.startSec, 'speech start')
    const speechEndSec = finiteTime(normalized.speechEndSec ?? normalized.startSec, 'speech end')
    if (normalized.endSec <= normalized.startSec || normalized.startSec < 0 || normalized.endSec > durationSec + 0.001) {
      throw new Error(`Invalid scene duration: ${normalized.id}.`)
    }
    if (normalized.kind !== 'silence' &&
      (speechStartSec < normalized.startSec || speechEndSec <= speechStartSec || speechEndSec > normalized.endSec)) {
      throw new Error(`Invalid speech interval: ${normalized.id}.`)
    }
    return { ...normalized, speechStartSec, speechEndSec }
  })
  const events: RegionalNoteEvent[] = []
  for (const scene of scenes) {
    const length = scene.endSec - scene.startSec
    const moodOffset = stableIndex(scene.id, profile.scale.length)
    for (let start = scene.startSec; start < scene.endSec - 0.01; start += 3.2) {
      events.push({ startSec: start, durationSec: Math.min(3.2, scene.endSec - start), midi: profile.root - 12, role: 'drone', velocity: 0.22, pan: 0 })
    }
    const beat = 60 / profile.bpm
    for (let start = scene.startSec, step = 0; start < scene.endSec - 0.03; start += beat, step++) {
      events.push({ startSec: start, durationSec: Math.min(0.32, scene.endSec - start), midi: profile.root + 12 + profile.scale[(step + moodOffset) % profile.scale.length], role: 'pulse', velocity: 0.19, pan: step % 2 === 0 ? -0.3 : 0.3 })
      if (step % 2 === 0) events.push({ startSec: start, durationSec: Math.min(0.24, scene.endSec - start), midi: profile.root - 24, role: 'drum', velocity: scene.kind === 'silence' ? 0.25 : 0.16, pan: 0 })
    }
    events.push({ startSec: scene.startSec, durationSec: Math.min(2.4, length), midi: profile.root - 12, role: 'gong', velocity: scene.kind === 'silence' ? 0.34 : 0.19, pan: -0.08 })
    const melodyStart = Math.max(scene.startSec, scene.melodyStartSec ?? (scene.kind === 'silence' ? scene.startSec : scene.speechEndSec + 0.15))
    for (let start = melodyStart, step = 0; start < scene.endSec - 0.06; start += beat, step++) {
      const noteDuration = Math.min(beat * 0.85, scene.endSec - start)
      if (!hasMelodySpace(scene, start, noteDuration)) continue
      events.push({
        startSec: start,
        durationSec: noteDuration,
        midi: profile.root + 12 + profile.scale[(step + moodOffset) % profile.scale.length],
        role: 'melody', velocity: 0.26, pan: 0.18
      })
    }
  }
  events.sort((a, b) => a.startSec - b.startSec || a.role.localeCompare(b.role))
  return { culture: input.culture, durationSec, scenes, events, approximation: APPROXIMATION, bpm: profile.bpm, keySignature: profile.key }
}

function midiFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

function synthesize(event: RegionalNoteEvent, timeSec: number, noise: number): number {
  const progress = Math.min(1, timeSec / event.durationSec)
  const frequency = midiFrequency(event.midi)
  const phase = Math.PI * 2 * frequency * timeSec
  if (event.role === 'drone') {
    const envelope = Math.min(1, timeSec / 0.12, (event.durationSec - timeSec) / 0.18)
    return (Math.sin(phase) + 0.16 * Math.sin(phase * 2)) * envelope
  }
  if (event.role === 'pulse') {
    return (Math.sin(phase) + 0.4 * Math.sin(phase * 2.756) + 0.22 * Math.sin(phase * 4.07)) * Math.exp(-timeSec * 14) * Math.min(1, timeSec / 0.003)
  }
  if (event.role === 'melody') {
    const vibrato = 1 + 0.002 * Math.sin(Math.PI * 2 * 5 * timeSec)
    const envelope = Math.min(1, timeSec / 0.035, (event.durationSec - timeSec) / 0.12)
    return (Math.sin(phase * vibrato) + 0.08 * Math.sin(phase * 2 * vibrato)) * envelope
  }
  if (event.role === 'gong') {
    return (Math.sin(phase) * 0.8 + Math.sin(phase * 1.483) * 0.34 + Math.sin(phase * 2.137) * 0.2) * Math.exp(-timeSec * 2.2) * Math.min(1, timeSec / 0.012)
  }
  const sweep = Math.PI * 2 * (85 * timeSec + 42 * (1 - Math.exp(-timeSec * 26)) / 26)
  return (Math.sin(sweep) * 0.85 + noise * 0.3) * Math.exp(-timeSec * 19) * Math.min(1, timeSec / 0.002) * (1 - progress * 0.1)
}

interface RegionalWaveformCache {
  samples: Float64Array
  scaledSamples: Float64Array
  drumEnvelope?: Float64Array
}

function regionalWaveformKey(event: RegionalNoteEvent): string {
  return `${event.role}:${event.midi}:${event.durationSec}:${event.velocity}`
}

function buildRegionalWaveform(event: RegionalNoteEvent, sampleRate: number, sampleCount: number): RegionalWaveformCache {
  const samples = new Float64Array(sampleCount)
  const drumEnvelope = event.role === 'drum' ? new Float64Array(sampleCount) : undefined
  const scaledSamples = drumEnvelope ? samples : new Float64Array(sampleCount)
  for (let frame = 0; frame < sampleCount; frame++) {
    const timeSec = frame / sampleRate
    if (!drumEnvelope) {
      samples[frame] = synthesize(event, timeSec, 0)
      scaledSamples[frame] = samples[frame] * event.velocity
      continue
    }
    const progress = Math.min(1, timeSec / event.durationSec)
    const sweep = Math.PI * 2 * (85 * timeSec + 42 * (1 - Math.exp(-timeSec * 26)) / 26)
    samples[frame] = Math.sin(sweep) * 0.85
    drumEnvelope[frame] = Math.exp(-timeSec * 19) * Math.min(1, timeSec / 0.002) * (1 - progress * 0.1)
  }
  return { samples, scaledSamples, drumEnvelope }
}

function advanceRegionalNoise(state: number, steps: number): number {
  if (steps <= 16) {
    for (let index = 0; index < steps; index++) state = (state * 1664525 + 1013904223) >>> 0
    return state
  }
  let multiplier = 1
  let increment = 0
  let currentMultiplier = 1664525
  let currentIncrement = 1013904223
  let remaining = steps
  while (remaining > 0) {
    if (remaining & 1) {
      multiplier = Math.imul(multiplier, currentMultiplier) >>> 0
      increment = (Math.imul(increment, currentMultiplier) + currentIncrement) >>> 0
    }
    currentIncrement = (Math.imul(currentMultiplier, currentIncrement) + currentIncrement) >>> 0
    currentMultiplier = Math.imul(currentMultiplier, currentMultiplier) >>> 0
    remaining >>>= 1
  }
  return (Math.imul(multiplier, state) + increment) >>> 0
}

function regionalFrameAtOrAfter(timeSec: number, sampleRate: number): number {
  let frame = Math.max(0, Math.ceil(timeSec * sampleRate))
  while (frame > 0 && (frame - 1) / sampleRate >= timeSec) frame--
  while (frame / sampleRate < timeSec) frame++
  return frame
}

function regionalFrameAtOrBefore(timeSec: number, sampleRate: number): number {
  let frame = Math.max(0, Math.floor(timeSec * sampleRate))
  while ((frame + 1) / sampleRate <= timeSec) frame++
  while (frame > 0 && frame / sampleRate > timeSec) frame--
  return frame
}

export function renderRegionalWav(score: RegionalScore): RegionalWav {
  const cacheKey = JSON.stringify(score)
  const cached = regionalWavCache.get(cacheKey)
  if (cached) {
    regionalWavCache.delete(cacheKey)
    regionalWavCache.set(cacheKey, cached)
    return { ...cached, bytes: cached.bytes.slice() }
  }
  const sampleRate = 48000
  const channels = 2
  const frameCount = Math.round(score.durationSec * sampleRate)
  if (!Number.isInteger(frameCount) || frameCount <= 0 || frameCount > 600 * sampleRate) throw new Error('Invalid regional WAV duration.')
  const bytes = new Uint8Array(44 + frameCount * 4)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i)
  }
  ascii(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, frameCount * 4, true)

  const waveformCounts = new Map<string, number>()
  for (const event of score.events) {
    const key = regionalWaveformKey(event)
    waveformCounts.set(key, (waveformCounts.get(key) || 0) + 1)
  }
  const waveformCache = new Map<string, RegionalWaveformCache>()
  const events = score.events.map((event) => ({
    event,
    from: Math.max(0, Math.round(event.startSec * sampleRate)),
    to: Math.min(frameCount, Math.round((event.startSec + event.durationSec) * sampleRate))
  })).filter((entry) => entry.to > entry.from).map((entry) => {
    const key = regionalWaveformKey(entry.event)
    const sampleCount = entry.to - entry.from
    let waveform = waveformCache.get(key)
    if ((waveformCounts.get(key) || 0) > 1 && (!waveform || waveform.samples.length < sampleCount)) {
      waveform = buildRegionalWaveform(entry.event, sampleRate, sampleCount)
      waveformCache.set(key, waveform)
    }
    const pan = Math.max(-1, Math.min(1, entry.event.pan))
    const reusable = (waveformCounts.get(key) || 0) > 1 ? waveform : undefined
    return {
      ...entry,
      samples: reusable?.samples,
      scaledSamples: reusable?.scaledSamples,
      drumEnvelope: reusable?.drumEnvelope,
      isDrum: entry.event.role === 'drum',
      velocity: entry.event.velocity,
      leftGain: Math.sqrt((1 - pan) * 0.5),
      rightGain: Math.sqrt((1 + pan) * 0.5)
    }
  })
  const sceneTimings = score.scenes.map((scene) => ({
    endFrame: regionalFrameAtOrAfter(scene.endSec, sampleRate),
    speechStartFrame: regionalFrameAtOrAfter(scene.speechStartSec ?? scene.startSec, sampleRate),
    speechEndFrame: regionalFrameAtOrBefore(scene.speechEndSec ?? scene.startSec, sampleRate),
    duckRatio: scene.kind === 'silence' ? 1 : 1 / Math.max(1, scene.duckRatio ?? 5)
  }))
  const active: Array<(typeof events)[number]> = []
  const left = new Float32Array(frameCount)
  const right = new Float32Array(frameCount)
  let peak = 0
  const boundaries = new Set<number>([0, frameCount])
  for (const entry of events) {
    boundaries.add(entry.from)
    boundaries.add(entry.to)
  }
  for (const timing of sceneTimings) {
    boundaries.add(timing.endFrame)
    boundaries.add(timing.speechStartFrame)
    boundaries.add(timing.speechEndFrame + 1)
  }
  const blockFrames = [...boundaries].filter((frame) => frame >= 0 && frame <= frameCount).sort((a, b) => a - b)
  let nextEvent = 0
  let sceneIndex = 0
  let noiseState = 0x41c6ce57
  let pendingNoiseSteps = 0
  for (let blockIndex = 0; blockIndex + 1 < blockFrames.length; blockIndex++) {
    const blockStart = blockFrames[blockIndex]
    const blockEnd = blockFrames[blockIndex + 1]
    while (nextEvent < events.length && events[nextEvent].from <= blockStart) active.push(events[nextEvent++])
    while (sceneIndex + 1 < sceneTimings.length && blockStart >= sceneTimings[sceneIndex].endFrame) sceneIndex++
    const timing = sceneTimings[sceneIndex]
    const duck = timing && blockStart >= timing.speechStartFrame && blockStart <= timing.speechEndFrame ? timing.duckRatio : 1
    for (let frame = blockStart; frame < blockEnd; frame++) {
      for (let i = active.length - 1; i >= 0; i--) {
        const entry = active[i]
        if (frame === blockStart && entry.to <= frame) {
          active[i] = active[active.length - 1]
          active.pop()
          continue
        }
        let noise = 0
        if (entry.isDrum) {
          noiseState = advanceRegionalNoise(noiseState, pendingNoiseSteps + 1)
          pendingNoiseSteps = 0
          noise = noiseState / 0xffffffff - 0.5
        } else {
          pendingNoiseSteps++
        }
        const localFrame = frame - entry.from
        const samples = entry.samples
        const drumEnvelope = entry.drumEnvelope
        const scaledSamples = entry.scaledSamples
        const value = samples && drumEnvelope
          ? (samples[localFrame] + noise * 0.3) * drumEnvelope[localFrame] * entry.velocity * duck
          : scaledSamples
            ? scaledSamples[localFrame] * duck
            : synthesize(entry.event, localFrame / sampleRate, noise) * entry.velocity * duck
        left[frame] += value * entry.leftGain
        right[frame] += value * entry.rightGain
      }
      peak = Math.max(peak, Math.abs(left[frame]), Math.abs(right[frame]))
    }
  }
  const gain = peak > 0 ? 0.78 / peak : 1
  peak *= gain
  const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1
  const pcmSamples = littleEndian ? new Int16Array(bytes.buffer, 44, frameCount * channels) : null
  if (pcmSamples) {
    let sample = 0
    for (let frame = 0; frame < frameCount; frame++) {
      pcmSamples[sample++] = Math.round(left[frame] * gain * 32767)
      pcmSamples[sample++] = Math.round(right[frame] * gain * 32767)
    }
  } else {
    for (let frame = 0; frame < frameCount; frame++) {
      view.setInt16(44 + frame * 4, Math.round(left[frame] * gain * 32767), true)
      view.setInt16(46 + frame * 4, Math.round(right[frame] * gain * 32767), true)
    }
  }
  const result = { bytes, sampleRate, channels, durationSec: score.durationSec, peak, eventCount: events.length }
  if (bytes.length <= REGIONAL_WAV_CACHE_MAX_BYTES) {
    const stored = { ...result, bytes: result.bytes.slice() }
    regionalWavCache.set(cacheKey, stored)
    regionalWavCacheBytes += stored.bytes.length
    while (regionalWavCacheBytes > REGIONAL_WAV_CACHE_MAX_BYTES) {
      const oldestKey = regionalWavCache.keys().next().value as string | undefined
      if (oldestKey === undefined) break
      const oldest = regionalWavCache.get(oldestKey)
      regionalWavCache.delete(oldestKey)
      regionalWavCacheBytes -= oldest?.bytes.length || 0
    }
  }
  return result
}


export interface RegionalAudioMetrics {
  sampleRate: number
  channels: number
  durationSec: number
  peak: number
}

export function inspectRegionalWav(bytes: Uint8Array): RegionalAudioMetrics {
  if (bytes.length < 44) throw new Error('Invalid regional WAV: file is too small.')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const text = (offset: number, length: number): string => String.fromCharCode(...bytes.subarray(offset, offset + length))
  if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') throw new Error('Invalid regional WAV: RIFF/WAVE header is required.')
  let offset = 12
  let format = 0
  let channels = 0
  let sampleRate = 0
  let bits = 0
  let dataOffset = -1
  let dataLength = 0
  while (offset + 8 <= bytes.length) {
    const kind = text(offset, 4)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + size > bytes.length) throw new Error(`Invalid regional WAV: truncated ${kind} chunk.`)
    if (kind === 'fmt ') {
      if (size < 16) throw new Error('Invalid regional WAV: fmt chunk is too small.')
      format = view.getUint16(start, true)
      channels = view.getUint16(start + 2, true)
      sampleRate = view.getUint32(start + 4, true)
      bits = view.getUint16(start + 14, true)
    } else if (kind === 'data') {
      dataOffset = start
      dataLength = size
    }
    offset = start + size + (size % 2)
  }
  if (format !== 1 || channels !== 2 || sampleRate !== 48000 || bits !== 16 || dataOffset < 0 || dataLength < 4) {
    throw new Error('Regional WAV must be PCM16, 48kHz stereo audio.')
  }
  let peak = 0
  for (let i = dataOffset; i + 1 < dataOffset + dataLength; i += 2) {
    peak = Math.max(peak, Math.abs(view.getInt16(i, true) / 32768))
  }
  return { sampleRate, channels, durationSec: dataLength / (sampleRate * channels * 2), peak }
}
