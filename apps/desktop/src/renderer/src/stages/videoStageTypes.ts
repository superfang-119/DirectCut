// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { StudioShot } from '../studio/studioTypes'
import type { StudioTranslationKey } from '../i18nStudio'
import {
  normalizeVideoAspect,
  normalizeVideoResolution,
  normalizeVideoTaskMode,
  type VideoAspectPreset,
  type VideoGeneratorFormSnapshot,
  type VideoResolutionPreset
} from '../../../shared/videoHistoryModel'

export interface PendingVideoJob {
  jobId: string
  shotId: string
  form: VideoGeneratorFormSnapshot
  submittedAt: number
}

export interface VideoPreviewTarget {
  shotId: string
  takeId: string
  outputPath: string
  name: string
  prompt: string
  wallSec: number
  width: number
  height: number
  durationSec: number
  hasAudio: boolean
}


const MODE_LABEL_KEY_MAP: Record<string, StudioTranslationKey> = {
  t2va: 'videoModeT2va',
  i2va: 'videoModeI2va',
  fl2va: 'videoModeFl2va',
  ref2va: 'videoModeRef2va',
  motion2va: 'videoModeMotion2va',
  viggle_swap: 'videoModeViggleSwap',
  viggle_edit: 'videoModeViggleEdit'
}

export function modeLabelKeyFor(mode: string): StudioTranslationKey {
  return MODE_LABEL_KEY_MAP[mode] || 'videoModeT2va'
}

export function inferVideoAspectFromDims(width: number, height: number): VideoAspectPreset {
  if (!(width > 0) || !(height > 0)) return '16:9'
  const r = width / height
  if (r < 0.66) return '9:16'
  if (r < 0.85) return '3:4'
  if (r > 2.0) return '21:9'
  if (r < 1.25) return r < 1.06 ? '1:1' : '4:3'
  return '16:9'
}

export function buildVideoFormFromShot(shot: StudioShot): VideoGeneratorFormSnapshot {
  const fps = shot.fps > 0 ? shot.fps : 24
  const resolutionTier: VideoResolutionPreset = shot.videoResolution
    ? normalizeVideoResolution(shot.videoResolution)
    : normalizeVideoResolution(shot.height >= 1000 ? '1080p' : shot.height >= 700 ? '768p' : shot.height >= 530 ? '544p' : '480p')
  return {
    name: shot.title || '',
    mode: normalizeVideoTaskMode(shot.mode),
    prompt: shot.prompt || '',
    audioPrompt: shot.audioPrompt || '',
    dialogue: shot.dialogue || '',
    speaker: shot.speaker || '',
    videoEngine: shot.videoEngine || 'auto',
    resolutionTier,
    aspectRatio: shot.videoAspectRatio ? normalizeVideoAspect(shot.videoAspectRatio) : inferVideoAspectFromDims(shot.width, shot.height),
    width: shot.width,
    height: shot.height,
    durationSec: shot.durationSec && shot.durationSec > 0 ? shot.durationSec : Math.round((shot.frames / fps) * 100) / 100,
    frames: shot.frames,
    fps,
    steps: shot.steps || 8,
    seed: shot.seed || 0,
    generateAudio: shot.generateAudio !== false,
    spark: shot.spark !== false,
    facefix: Boolean(shot.facefix),
    twoStageUpscaler: shot.twoStageUpscaler || 'none',
    firstFrameAssetId: shot.firstFrameAssetId || '',
    lastFrameAssetId: shot.lastFrameAssetId || '',
    refAssetIds: (shot.refs || []).filter((r) => r.role === 'ref').map((r) => r.assetId),
    motionVideoAssetId: shot.motionVideoAssetId || '',
    motionVideoPath: shot.motionVideoPath || '',
    motionStrength: shot.motionStrength || 0.9,
    viggleQuant: shot.viggleQuant || 'auto',
    vigglePins: shot.vigglePins || '',
    viggleMegapixels: shot.viggleMegapixels || 0.38,
    loraPath: shot.loraPath || '',
    loraStrength: shot.loraStrength ?? 0.8,
    vramBudget: ''
  }
}
