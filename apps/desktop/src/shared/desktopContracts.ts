// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { TelaShowcaseStudioRequest, TelaShowcaseVariant } from './telaShowcaseCatalog'

/**
 * 主进程与 Preload 共享的纯类型契约（零运行时依赖）。
 * 所有跨 IPC 传递的 Swarm / Magic / CaseLibrary / ModelManager 核心类型均以此文件为唯一真源。
 */

export type SwarmZone = 'media' | 'preview' | 'inspector' | 'timeline' | 'topbar'

export type SwarmPhase = 'start' | 'thinking' | 'acting' | 'done' | 'error'

export type SwarmActionKind =
  | 'place'
  | 'trim_head'
  | 'trim_tail'
  | 'move'
  | 'blade'
  | 'remove'
  | 'grade'
  | 'look'
  | 'transition'
  | 'fade_in'
  | 'fade_out'
  | 'gain'
  | 'type'
  | 'analyze'
  | 'inspect'
  | 'sequence'
  | 'other'

export interface SwarmGradeDelta {
  look?: string
  exposure?: number
  contrast?: number
  saturation?: number
}

export interface SwarmEvent {
  id: string
  timestamp: number
  agent: string
  color?: string
  tool: string
  zone: SwarmZone
  icon: string
  label: string
  activityText?: string
  draft?: boolean
  phase?: SwarmPhase
  actionKind?: SwarmActionKind
  targetClipIds?: string[]
  targetAssetId?: string
  targetTrack?: string
  fromTime?: number
  toTime?: number
  duration?: number
  transitionKind?: string
  gradeDelta?: SwarmGradeDelta
  typedText?: string
  gainDb?: number
  fadeSec?: number
}

export interface MagicGhostClip {
  id: string
  trackID: string
  trackName?: string
  kind: 'video' | 'audio' | 'image' | 'solid' | 'text' | 'shape'
  start: number
  duration: number
  linkID?: string
  assetID?: string
  name?: string
}

export interface MagicShowOp {
  id?: string
  kind: SwarmActionKind
  clipId?: string
  targetClipIds?: string[]
  assetId?: string
  trackID?: string
  trackName?: string
  clipKind?: 'video' | 'audio' | 'image' | 'solid' | 'text' | 'shape' | 'transition'
  name?: string
  linkID?: string
  fromTime?: number
  toTime?: number
  start?: number
  duration?: number
  sourceStart?: number
  transitionKind?: string
  gradeDelta?: SwarmGradeDelta
  typedText?: string
  gainDb?: number
  fadeSec?: number
  label?: string
}

export interface MagicDagTask {
  id: string
  after: string[]
  wave: number
  tool: string
  args?: Record<string, unknown>
  label?: string
}

export interface MagicShowPlan {
  id: string
  agent: string
  color: string
  summary: string
  detail?: string
  baseRoomJson: string
  finalRoomJson: string
  draftToken?: string
  ops: MagicShowOp[]
  ghostClips: MagicGhostClip[]
  dag?: { tasks: MagicDagTask[] }
  source?: 'magic' | 'auto_edit' | 'draft' | 'mcp'
}

export type MagicStageState =
  | 'idle'
  | 'looking'
  | 'analyzing'
  | 'thinking'
  | 'editing'
  | 'done'
  | 'aborted'

export interface MagicStageNote {
  agent: string
  text: string
  detail: string
  changed: boolean
}

export interface MagicStageEvent {
  state: MagicStageState
  worker: string
  color: string
  activity?: string
  focusAssetId?: string
  progress?: { done: number; total: number }
  ghostClips?: MagicGhostClip[]
  showPlan?: MagicShowPlan
  note?: MagicStageNote
}

export type CaseLibraryId = string

export interface CaseLibraryItem {
  id: CaseLibraryId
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
  thumbDataUrl: string
  clipCount: number
  assetCount: number
  recommendedExport: string
  source?: 'tela'
  targetSubMode?: string
  targetStage?: string
  targetSubview?: string
  variants?: TelaShowcaseVariant[]
  selectedVariantId?: string
}

export interface LoadCaseResult {
  ok: boolean
  caseId: string
  title: string
  mode: 'direct' | 'animated'
  roomJson?: string
  showcase?: TelaShowcaseStudioRequest
  baseRoomJson?: string
  showPlan?: MagicShowPlan
  summary?: string
  error?: string
  targetSubMode?: string
  targetStage?: string
  targetSubview?: string
}

export type MagicProviderKind =
  | 'auto'
  | 'fastpath'
  | 'claude-cli'
  | 'codex-cli'
  | 'ollama'
  | 'lmstudio'
  | 'openai'

export type MagicEffort = 'low' | 'medium' | 'high'

export interface MagicConfig {
  provider: MagicProviderKind
  baseUrl: string
  apiKey: string
  model: string
  previewInDraft: boolean
  swarmEnabled: boolean
  effort?: MagicEffort
  /** Optional vision sidecar model for text-only primary models when inspecting frames */
  visionModel?: string
  visionBaseUrl?: string
  visionApiKey?: string
}

export interface MagicAuthRequired {
  provider: 'claude-cli' | 'codex-cli' | 'api'
  message: string
}

export type ModelKind =
  | 'whisper'
  | 'face_onnx'
  | 'vision_onnx'
  | 'aesthetic_onnx'
  | 'vad_onnx'
  | 'matting_onnx'
  | 'interactive_matte_onnx'
  | 'enhance_onnx'
  | 'audio_sep_onnx'
  | 'stem_onnx'
  | 'tts_onnx'
  | 'tts_clone_onnx'

export type ModelMirrorMode = 'official' | 'hf-mirror'

export interface ModelDownloadProgress {
  id: string
  taskId?: string
  state: 'queued' | 'downloading' | 'paused' | 'verifying' | 'done' | 'cancelled' | 'error'
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  etaSec?: number | null
  supportsRange?: boolean
  progress: number
  error?: string
}

export interface ModelBundleFileSpec {
  filename: string
  hfPath: string
  approxBytes: number
  sha256?: string
}
