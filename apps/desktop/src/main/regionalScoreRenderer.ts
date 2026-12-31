// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { MusicStudioManager } from './musicStudioManager'
import type { MusicEnginePresetId } from '../shared/musicStudioTypes'
import {
  compileRegionalScore,
  inspectRegionalWav,
  renderRegionalWav,
  type RegionalCulture,
  type RegionalSceneInput,
  type RegionalScoreInput
} from '../shared/regionalMusicEngine.ts'

export interface RegionalScoreRenderRequest extends RegionalScoreInput {
  title?: string
  outputPath?: string
  enginePreset?: MusicEnginePresetId
  seed?: number
}

export interface RegionalScoreRenderResult {
  outputPath: string
  engineId: 'directcut_music_studio' | 'directcut_regional_pcm'
  engineLabel: string
  styleSummary: string
  bpm: number
  keySignature: string
  durationSec: number
  sampleRate: number
  channels: number
  peak: number
  eventCount: number
  plannedEventCount: number
  approximation: string
  fallbackReason?: string
  pipelineStages?: string[]
}

export interface RegionalScoreRenderDeps {
  outputDir?: string
  musicStudio?: Pick<MusicStudioManager, 'getStatus' | 'createSong'>
  now?: () => number
  makeId?: () => string
}

interface HistoryToolResult {
  ok: boolean
  data: Record<string, unknown>
}

function historyObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export async function resolveRegionalHistoryContext(
  explicitScenes: RegionalSceneInput[],
  culture: unknown,
  dispatch: (action: 'status' | 'plan') => Promise<HistoryToolResult>
): Promise<{
  scenes: RegionalSceneInput[]
  plannedCulture: string
  plannedDuration: number
  historyBible?: Record<string, unknown>
}> {
  const status = await dispatch('status')
  const schedule = status.ok ? historyObject(status.data.historySchedule) : undefined
  const scheduledScenes = Array.isArray(schedule?.scenes) && schedule.scenes.length > 0
    ? schedule.scenes as RegionalSceneInput[]
    : undefined
  let scenes = explicitScenes.length > 0 ? explicitScenes : scheduledScenes || []
  let plannedCulture = scheduledScenes && typeof schedule?.musicCulture === 'string' ? schedule.musicCulture : ''
  let plannedDuration = scheduledScenes && typeof schedule?.totalDurationSec === 'number' ? schedule.totalDurationSec : 0
  if ((explicitScenes.length === 0 || typeof culture !== 'string') && !scheduledScenes) {
    const plan = await dispatch('plan')
    if (!plan.ok) throw new Error(String(plan.data.error || 'A history schedule or explicit scenes are required.'))
    if (scenes.length === 0 && Array.isArray(plan.data.scenes)) scenes = plan.data.scenes as RegionalSceneInput[]
    plannedCulture = typeof plan.data.musicCulture === 'string' ? plan.data.musicCulture : ''
    plannedDuration = typeof plan.data.totalDurationSec === 'number' ? plan.data.totalDurationSec : 0
  }
  return {
    scenes,
    plannedCulture,
    plannedDuration,
    historyBible: status.ok ? historyObject(status.data.historyFilm) : undefined
  }
}

const INSTRUMENTS: Record<RegionalCulture, string> = {
  jawa: 'metallophone-inspired mallet percussion, soft gong, restrained frame drum',
  sunda: 'plucked strings, bamboo-inspired flute, light hand percussion',
  minang: 'metallic mallet patterns, expressive flute-inspired melody, frame drum'
}

export async function renderRegionalScoreWithDirectCut(
  input: RegionalScoreRenderRequest,
  deps: RegionalScoreRenderDeps
): Promise<RegionalScoreRenderResult> {
  const score = compileRegionalScore(input)
  const outputPath = input.outputPath
    ? resolve(input.outputPath)
    : join(deps.outputDir || 'regional', `${input.culture}-${(deps.now || Date.now)()}-${(deps.makeId || randomUUID)().slice(0, 8)}.wav`)
  const title = input.title?.trim() || `Regional score · ${input.culture}`
  const preset = input.enginePreset
  let primaryError = ''
  const studio = deps.musicStudio
  const status = studio ? await studio.getStatus({ probeOnline: false }) : null
  if (studio && status?.configured) {
    try {
      const result = await studio.createSong({
        title,
        styleSpec: {
          genre: 'cinematic regional-inspired documentary instrumental',
          instruments: INSTRUMENTS[input.culture],
          mood: [...new Set(score.scenes.map((scene) => scene.mood || 'reflective'))].slice(0, 4).join(', '),
          bpm: score.bpm,
          instrumental: true
        },
        instrumental: true,
        outputDir: dirname(outputPath),
        sampleRate: 48000,
        bitDepth: 16,
        durationSec: score.durationSec,
        seed: input.seed,
        enginePreset: preset,
        importToLibrary: false,
        addToTimeline: false
      })
      if (!result.ok || !result.wavPath) throw new Error(result.error || 'DirectCut Music Studio did not return a WAV file.')
      const metrics = inspectRegionalWav(readFileSync(result.wavPath))
      return {
        outputPath: result.wavPath,
        engineId: 'directcut_music_studio',
        engineLabel: `DirectCut Music Studio · ${result.enginePreset || preset || 'yue2'}`,
        styleSummary: result.style,
        bpm: score.bpm,
        keySignature: score.keySignature,
        durationSec: metrics.durationSec,
        sampleRate: metrics.sampleRate,
        channels: metrics.channels,
        peak: metrics.peak,
        eventCount: 0,
        plannedEventCount: score.events.length,
        approximation: score.approximation,
        pipelineStages: result.pipelineStages
      }
    } catch (error) {
      primaryError = error instanceof Error ? error.message : String(error)
    }
  }
  if (preset) {
    throw new Error(`MUSIC_ENGINE_NOT_CONFIGURED: ${primaryError || `DirectCut Music Studio preset ${preset} is unavailable.`}`)
  }
  mkdirSync(dirname(outputPath), { recursive: true })
  const wav = renderRegionalWav(score)
  writeFileSync(outputPath, wav.bytes)
  return {
    outputPath,
    engineId: 'directcut_regional_pcm',
    engineLabel: `DirectCut Regional PCM · ${input.culture}`,
    styleSummary: score.approximation,
    bpm: score.bpm,
    keySignature: score.keySignature,
    durationSec: wav.durationSec,
    sampleRate: wav.sampleRate,
    channels: wav.channels,
    peak: wav.peak,
    eventCount: wav.eventCount,
    plannedEventCount: score.events.length,
    approximation: score.approximation,
    fallbackReason: primaryError || status?.error || 'DirectCut Music Studio is not configured.'
  }
}
