// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import { tStudio, type UILanguage } from '../i18nStudio.ts'

export type AssetKind = 'character' | 'prop' | 'scene' | 'refmod' | 'audio'
export type ShotMode =
  | 'image'
  | 't2va'
  | 'i2va'
  | 'fl2va'
  | 'ref2va'
  | 'motion2va'
  | 'viggle_swap'
  | 'viggle_edit'
  | 'upscale_only'
export type QualityTier = 'draft' | 'balanced_latent_up' | 'native_1080p' | 'refine_7b'
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
export type VideoEngineId =
  | 'auto'
  | 'h3_fl2va'
  | 'fasth3_omniref'
  | 'pi_h3_1_5_4step'
  | 'pi_h3_1_5_2step'
  | 'h3_full_30step'
  | 'anyflow2_ref2va'
  | 'anyflow2_t2va'
  | 'pika_h3_flex'
  | 'lightx2v_turbo'
  | 'singularity_v1_3'
  | 'codec_opsd_ref2va'
  | 'viggle_swap'
  | 'viggle_edit'
export type TwoStageUpscalerId =
  | 'none'
  | 'seedvr2_7b_lab_1080p'
  | 'relayvsr_x2'
  | 'relayvsr_x4'
  | 'taomate_refvsr'
  | 'h3_latent_upscaler'
  | 'inplace_refine'
export type ViggleQuantMode = 'auto' | 'nvfp4' | 'nvfp4a8' | 'int8' | 'int4' | 'w4a8'
export type SpectralMode = 'off' | 'on' | 'fixed' | 'speed'
export type WorkspaceMode =
  | 'home'
  | 'canvas'
  | 'director3d'
  | 'adapt'
  | 'interactive'
  | 'assets'
  | 'video'
  | 'image'
  | 'upscale'
  | 'extras'
  | 'export'
export type UpscalerEngineId =
  | 'relayvsr_x2'
  | 'relayvsr_x4'
  | 'seedvr2_3b'
  | 'seedvr2_7b'
  | 'seedvr2_7b_sharp'
  | 'taomate_refvsr'
export type UpscalerColorFix = 'lab' | 'wavelet' | 'adain' | 'off'
export type UpscalerQuant = 'int8' | 'bf16'

export interface UpscalerModelDescriptor {
  id: UpscalerEngineId
  label: string
  family: 'relayvsr' | 'seedvr2' | 'taomate'
  defaultScale: number
  supportsCustomScale: boolean
  supportsQuantSwitch: boolean
  supportsColorFix: boolean
  supportsInterval: boolean
  detectedQuant?: string
  description: string
  recommendedFor?: string
  checkpointPath: string
  resolvedCheckpoint?: string
  resolvedVae?: string
  missingFiles?: string[]
  available: boolean
}
export type ImageTaskMode = 't2i' | 'edit' | 'inpaint'
export type ImageModelId =
  | 'ideogram_4_6'
  | 'h3_image'
  | 'fasth3_omniref_still'
  | 'h3_fl2va_still'
  | 'h3_ref2va_still'
  | 'canvas_cli'
  | 'canvas_cli_5_0_pro'
  | 'canvas_cli_5_0_lite'
  | 'custom'
export type ImageResolutionTier = '720p' | '1k' | '1.5k' | '2k' | '4k' | '16mp' | 'custom'
export type ImageAspectRatio = '1:1' | '16:9' | '9:16' | '3:4' | '4:3' | '2:3' | '3:2' | '21:9'
export type VideoResolutionTier = '480p' | '544p' | '768p' | '1080p' | 'custom'
export type VideoAspectRatio = '16:9' | '9:16' | '1:1' | '4:3' | '3:4' | '21:9'

export interface ImageModelDescriptor {
  id: ImageModelId
  label: string
  family: string
  primary?: boolean
  repoUrl?: string
  supportedVariants?: string[]
  detectedQuant?: string
  defaultSteps: number
  supportsSkinLora: boolean
  supportsRefs: boolean
  description: string
  checkpointPath: string
  resolvedCheckpoint?: string
  resolvedTextEncoder?: string
  resolvedVae?: string
  missingFiles?: string[]
  available: boolean
}

export interface DiscoveredModelInfo {
  name: string
  path: string
  source?: string
  family?: string
  sizeMb?: number
  canImage?: boolean
  canVideo?: boolean
}

export interface StudioAsset {
  id: string
  kind: AssetKind
  name: string
  filePath: string
  relativePath?: string
  refmodPath?: string
  prompt: string
  tags: string[]
  width: number
  height: number
  duration: number
  hasAudio: boolean
}

export interface ShotRefBinding {
  assetId: string
  role: 'ref' | 'first_frame' | 'last_frame' | 'audio' | string
  sizeMode: 'match' | 'max' | 'prompt' | 'raw' | string
  strength: number
}

export interface ShotTake {
  id: string
  tier: QualityTier
  outputPath: string
  audioPath?: string
  seed: number
  width: number
  height: number
  frames: number
  durationSec: number
  wallSec: number
  peakVramGib: number
  hasAudio: boolean
  inputFingerprint?: string
  engineSummary: string
  createdAt: string
}

export interface ShotCutToNext {
  kind: 'action' | 'reaction' | ''
  leadOut: string
  nextFrame: string
  match: string
}

export interface StudioShot {
  id: string
  code: string
  title: string
  mode: ShotMode
  preferredTier: QualityTier
  prompt: string
  audioPrompt: string
  speaker?: string
  dialogue?: string
  width: number
  height: number
  videoResolution?: VideoResolutionTier
  videoAspectRatio?: VideoAspectRatio
  durationSec?: number
  frames: number
  fps: number
  steps: number
  seed: number
  spark: boolean
  generateAudio: boolean
  firstFrameAssetId?: string
  lastFrameAssetId?: string
  motionVideoAssetId?: string
  motionVideoPath?: string
  motionEngine?: 'omniref_motion' | 'controlnet_canny'
  motionStrength?: number
  motionEndPct?: number
  motionAudioMode?: 'forced' | 'generate' | 'none'
  refCacheDna?: boolean
  videoEngine?: VideoEngineId
  twoStageUpscaler?: TwoStageUpscalerId
  viggleQuant?: ViggleQuantMode
  vigglePins?: string
  viggleMegapixels?: number
  spectralMode?: SpectralMode
  spectralSchedule?: string
  stepCache?: 'off' | 'liteca' | 'tea'
  windowBlend?: 'off' | 'average' | 'pin' | 'warmup'
  refTokensMode?: 'auto' | 'full' | 'codec'
  facefix?: boolean
  diffDiffusion?: boolean
  refs: ShotRefBinding[]
  dials: string[]
  loraPath?: string
  loraStrength?: number
  takes: ShotTake[]
  extra_fields?: Record<string, unknown>
  activeTakeId?: string
  sceneTag?: string
  cutToNext?: ShotCutToNext
  notes: string
}

export interface StudioCanvasNode {
  id: string
  kind: 'script' | 'character' | 'prop' | 'scene' | 'shot' | 'voice' | 'subtitle' | 'export' | string
  refId: string
  label: string
  x: number
  y: number
  width: number
  height: number
  data: Record<string, unknown>
}

export interface StudioCanvasEdge {
  id: string
  fromNodeId: string
  toNodeId: string
  port: 'ref' | 'first_frame' | 'last_frame' | 'audio' | 'flow' | 'subtitle' | string
}

export interface StudioCanvasGraph {
  revision: number
  nodes: StudioCanvasNode[]
  edges: StudioCanvasEdge[]
  canUndo?: boolean
  canRedo?: boolean
  undoDepth?: number
  redoDepth?: number
}

export interface StudioSubtitleCue {
  id: string
  shotId: string
  speaker: string
  text: string
  startSec: number
  endSec: number
}

export interface StudioProject {
  version: number
  id: string
  name: string
  targetWidth: number
  targetHeight: number
  targetFps: number
  assets: StudioAsset[]
  shots: StudioShot[]
  extra_fields?: Record<string, unknown>
  historyFilm?: Record<string, unknown>
  historySchedule?: Record<string, unknown>
  historyMusic?: Record<string, unknown>
  canvas?: StudioCanvasGraph
  subtitles?: StudioSubtitleCue[]
  stage3d?: Stage3DSceneState
  interactiveStory?: InteractiveStoryState
  localization?: LocalizationState
}

export interface StudioUiState {
  viewMode: 'storyboard' | 'timeline'
  selectedShotId: string
  selectedAssetId: string
  leftTakeId: string
  rightTakeId: string
}

export interface PreviewConfig {
  previewMode: 'off' | 'auto' | 'on'
  previewProto: 'kitty' | 'auto' | 'off'
  previewScale: number
  terminalKittySupported: boolean
}

export interface LivePreviewState {
  active: boolean
  stage: string
  stepText: string
  vramText: string
  computeText: string
  proto: string
  kittyFrameCount: number
  frameDataUrl: string
}

export interface StudioTemplateInfo {
  id: string
  name: string
  category: string
  aspectRatio: string
  resolution: string
  shotCount: number
  description: string
  tags: string[]
  author?: string
  badge?: string
  posterGradient?: string
  posterAccent?: string
  posterTag?: string
  estTimeHint?: string
  builtin?: boolean
  workflowHighlights?: string[]
  samplePremise?: string
  workflowRecipe?: {
    kind: 'ugc_15s' | 'product_hero' | 'game_pv' | 'anime_25d' | 'action_choreography' | 'music_mv' | string
    requiredInputs: Array<{ id: string; type: string; required: boolean }>
    steps: string[]
    durationContract: Record<string, unknown>
    deliveryPresets: string[]
  } | null
}

export interface CustomTemplateBundle {
  meta: StudioTemplateInfo
  projectSnapshot: StudioProject
  createdAt: string
  updatedAt: string
}

export type StoryInteractionStyle = 'drama_buttons' | 'character_walk' | 'prop_drag' | 'scene_hotspots' | string

export interface StoryVariableDef {
  key: string
  label: string
  type: 'number' | 'boolean' | 'string'
  initialValue: number | boolean | string
  min?: number
  max?: number
}

export interface StoryChoice {
  id: string
  label: string
  targetNodeId: string
  conditionExpr?: string
  effectExpr?: string
  hotspotX?: number
  hotspotY?: number
}

export interface StoryNode {
  id: string
  code: string
  title: string
  speaker?: string
  dialogue: string
  prompt?: string
  shotId?: string
  assetId?: string
  mediaPath?: string
  interactionStyle: StoryInteractionStyle
  isEnding?: boolean
  endingTag?: string
  choices: StoryChoice[]
}

export interface InteractiveStoryState {
  presetId?: string
  title: string
  genre?: string
  startNodeId: string
  variables: StoryVariableDef[]
  nodes: StoryNode[]
  updatedAt?: string
}

export interface ScultaBuildResult {
  ok?: boolean
  presetId?: string
  name: string
  glbPath: string
  assetId?: string
  engine: 'sculta_cli' | 'builtin_sculta_pipe' | string
  vertexCount: number
  triangleCount: number
  bytes: number
  code?: string
  error?: string
}

export interface LocaleShotLine {
  shotId: string
  shotCode: string
  speaker: string
  sourceText: string
  translatedText: string
  audioAssetId?: string
  audioPath?: string
  lipSynced?: boolean
  engineUsed?: string
  voiceId?: string
  durationSec?: number
  lipSyncStatus?: 'dry_run' | 'pending' | 'done' | 'failed' | 'skipped' | string
  lipSyncError?: string
}

export interface LocaleEntry {
  locale: string
  label: string
  lines: LocaleShotLine[]
  srtPath?: string
  updatedAt?: string
}

export interface LocalizationState {
  sourceLocale: string
  locales: LocaleEntry[]
  updatedAt?: string
}

export type Stage3DVec3 = [number, number, number]
export type Stage3DActorPose = 'idle' | 'walk' | 'run' | 'sit' | 'talk' | 'action' | 'hero_stand' | string

export interface Stage3DActor {
  id: string
  name: string
  role: string
  assetId?: string
  position: Stage3DVec3
  rotationY: number
  scale: number
  pose: Stage3DActorPose
  color: string
  visible?: boolean
}

export interface Stage3DCamera {
  id: string
  name: string
  lensMm: number
  position: Stage3DVec3
  target: Stage3DVec3
  fov: number
  aspectRatio: string
  shotType?: string
}

export interface Stage3DProp {
  id: string
  name: string
  kind: 'table' | 'chair' | 'pillar' | 'car' | 'crate' | 'screen' | 'lamp' | 'arch' | string
  position: Stage3DVec3
  rotationY: number
  scale: Stage3DVec3
  color: string
}

export interface Stage3DLightingPreset {
  id: string
  name: string
  keyColor: string
  keyIntensity: number
  keyAzimuthDeg: number
  keyElevationDeg: number
  fillColor: string
  fillIntensity: number
  ambientColor: string
  ambientIntensity: number
  skyTopColor: string
  skyBottomColor: string
  fogColor?: string
  fogDensity?: number
}

export interface Stage3DSceneState {
  presetId: string
  sceneName: string
  environment: string
  groundSize: number
  gridEnabled: boolean
  activeCameraId: string
  lighting: Stage3DLightingPreset
  actors: Stage3DActor[]
  props: Stage3DProp[]
  cameras: Stage3DCamera[]
  notes?: string
  updatedAt?: string
}

export interface Stage3DPresetSummary {
  id: string
  name: string
  tag: string
  desc: string
}

export function getStage3DPresetSummaries(lang?: UILanguage): Stage3DPresetSummary[] {
  return [
    {
      id: 'cyber_alley',
      name: tStudio(lang, 's3dPresetCyberAlleyName'),
      tag: tStudio(lang, 's3dPresetCyberAlleyTag'),
      desc: tStudio(lang, 's3dPresetCyberAlleyDesc')
    },
    {
      id: 'orbital_station',
      name: tStudio(lang, 's3dPresetOrbitalName'),
      tag: tStudio(lang, 's3dPresetOrbitalTag'),
      desc: tStudio(lang, 's3dPresetOrbitalDesc')
    },
    {
      id: 'tang_courtyard',
      name: tStudio(lang, 's3dPresetTangName'),
      tag: tStudio(lang, 's3dPresetTangTag'),
      desc: tStudio(lang, 's3dPresetTangDesc')
    },
    {
      id: 'studio_portrait',
      name: tStudio(lang, 's3dPresetPortraitName'),
      tag: tStudio(lang, 's3dPresetPortraitTag'),
      desc: tStudio(lang, 's3dPresetPortraitDesc')
    },
    {
      id: 'rooftop_noir',
      name: tStudio(lang, 's3dPresetRooftopName'),
      tag: tStudio(lang, 's3dPresetRooftopTag'),
      desc: tStudio(lang, 's3dPresetRooftopDesc')
    },
    {
      id: 'kpop_runway',
      name: tStudio(lang, 's3dPresetKpopName'),
      tag: tStudio(lang, 's3dPresetKpopTag'),
      desc: tStudio(lang, 's3dPresetKpopDesc')
    }
  ]
}

export const STAGE3D_PRESET_SUMMARIES: Stage3DPresetSummary[] = getStage3DPresetSummaries('en')

export interface AdaptSampleInfo {
  id: string
  title: string
  genre: string
  aspectRatio: VideoAspectRatio
  style: string
  durationHint: string
  logline: string
  storyText: string
  tags: string[]
}

export interface AdaptCharacterInfo {
  name: string
  role: string
  archetype: string
  visualPrompt: string
  voiceStyle: string
}

export interface AdaptSceneInfo {
  tag: string
  name: string
  timeOfDay: string
  visualPrompt: string
}

export interface AdaptCausalLink {
  step: number
  beat: string
  cause: string
  effect: string
  tensionLevel: number
}

export interface AdaptDirection {
  id: string
  title: string
  hookStrategy: string
  tone: string
  summary: string
  recommendedAspectRatio: VideoAspectRatio
  recommendedStyle: string
}

export interface AdaptAnalysisResult {
  ok?: boolean
  title: string
  sourceType: 'sample' | 'text' | 'video' | string
  sampleId?: string
  videoMeta?: {
    path: string
    width: number
    height: number
    durationSec: number
    fps: number
    hasAudio: boolean
  }
  extractedFrames?: string[]
  contactSheetPath?: string
  analysisEngine?: string
  vlmSummary?: string
  logline: string
  genre: string
  causalChain: AdaptCausalLink[]
  characters: AdaptCharacterInfo[]
  scenes: AdaptSceneInfo[]
  directions: AdaptDirection[]
}

export interface AdaptDraftShot {
  code: string
  title: string
  sceneTag: string
  mode: ShotMode
  durationSec: number
  speaker: string
  dialogue: string
  prompt: string
  audioPrompt: string
  refNames: string[]
  cutToNext?: ShotCutToNext
}

export interface AdaptDraftScript {
  ok?: boolean
  title: string
  directionId: string
  aspectRatio: VideoAspectRatio
  resolution: VideoResolutionTier
  style: string
  characters: AdaptCharacterInfo[]
  scenes: AdaptSceneInfo[]
  shots: AdaptDraftShot[]
}

export interface RecentProjectEntry {
  id: string
  name: string
  projectPath: string
  workspaceDir?: string
  shotCount: number
  aspectRatio: string
  templateId?: string
  lastOutputPath?: string
  updatedAt: string
}

export interface ShareExportManifest {
  ok?: boolean
  projectName: string
  projectPath?: string
  outputPath: string
  platformPreset: string
  aspectRatio: string
  resolution: string
  durationSec: number
  shotCount: number
  titleSuggestions: string[]
  hashtags: string[]
  description: string
  checklist: Array<{ label: string; passed: boolean; detail?: string }>
  markdownPath: string
  jsonPath: string
  markdownContent: string
  createdAt: string
}

export interface AuditIssue {
  severity: 'error' | 'warning'
  code: string
  shotId: string
  shotCode: string
  message: string
  suggestion: string
}

export interface ShotAuditRow {
  shotId: string
  shotCode: string
  title: string
  mode: string
  status: 'reuse' | 'ready' | 'warning' | 'blocked'
  inputFingerprint: string
  reusableTakeId: string
  durationSec: number
  issues: AuditIssue[]
}

export interface ProjectAuditReport {
  ok: boolean
  tier: string
  totalShots: number
  reusableShots: number
  readyShots: number
  warningShots: number
  blockedShots: number
  totalDurationSec: number
  aspectRatios: string[]
  projectIssues: AuditIssue[]
  shots: ShotAuditRow[]
}

export interface AgentHostStatus {
  host: string
  label: string
  configPath: string
  detected: boolean
  configExists: boolean
  configured: boolean
  transportMode: string
}

export interface AgentHostSetupResult {
  ok: boolean
  host: string
  label: string
  transport: string
  configPath: string
  skillsInstalled?: boolean
  error?: string
}

export interface ByoaAgentInfo {
  id: string
  label: string
  binary: string
  installed: boolean
  resolvedPath: string
  defaultModels: string[]
  mcpConfigured: boolean
  mcpTransport: string
  description: string
}

export interface ByoaStreamEvent {
  type: 'start' | 'log' | 'assistant' | 'tool' | 'done' | 'error'
  agentId: string
  model?: string
  text: string
  exitCode?: number
  timestamp: string
}

const splitPipe = (raw: string): string[] => raw.split('|').filter(Boolean)

export function getStudioTemplates(lang?: UILanguage): StudioTemplateInfo[] {
  const official = tStudio(lang, 'tplAuthorOfficial')
  const original = tStudio(lang, 'tplAuthorOriginal')
  return [
    {
      id: 'tpl_short_drama_9x16',
      name: tStudio(lang, 'tplShortDramaName'),
      category: 'short-drama',
      aspectRatio: '9:16',
      resolution: '544p',
      shotCount: 3,
      description: tStudio(lang, 'tplShortDramaDesc'),
      tags: splitPipe(tStudio(lang, 'tplShortDramaTags')),
      author: official,
      badge: tStudio(lang, 'tplShortDramaBadge'),
      posterGradient: 'linear-gradient(135deg, #1b2838 0%, #3a4f6d 55%, #8b5e3c 100%)',
      posterAccent: '#f59e0b',
      posterTag: tStudio(lang, 'tplShortDramaPosterTag'),
      estTimeHint: tStudio(lang, 'tplShortDramaTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplShortDramaHighlights')),
      samplePremise: tStudio(lang, 'tplShortDramaPremise')
    },
    {
      id: 'tpl_comic_16x9',
      name: tStudio(lang, 'tplComicName'),
      category: 'comic-drama',
      aspectRatio: '16:9',
      resolution: '544p',
      shotCount: 3,
      description: tStudio(lang, 'tplComicDesc'),
      tags: splitPipe(tStudio(lang, 'tplComicTags')),
      author: official,
      badge: tStudio(lang, 'tplComicBadge'),
      posterGradient: 'linear-gradient(135deg, #143638 0%, #2e6b62 55%, #d9a05b 100%)',
      posterAccent: '#34d399',
      posterTag: tStudio(lang, 'tplComicPosterTag'),
      estTimeHint: tStudio(lang, 'tplComicTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplComicHighlights')),
      samplePremise: tStudio(lang, 'tplComicPremise')
    },
    {
      id: 'tpl_mv_stage',
      name: tStudio(lang, 'tplMvStageName'),
      category: 'music-mv',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplMvStageDesc'),
      tags: splitPipe(tStudio(lang, 'tplMvStageTags')),
      author: official,
      badge: tStudio(lang, 'tplMvStageBadge'),
      posterGradient: 'linear-gradient(135deg, #1e293b 0%, #475569 55%, #6366f1 100%)',
      posterAccent: '#818cf8',
      posterTag: tStudio(lang, 'tplMvStagePosterTag'),
      estTimeHint: tStudio(lang, 'tplMvStageTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplMvStageHighlights')),
      samplePremise: tStudio(lang, 'tplMvStagePremise')
    },
    {
      id: 'tpl_product_tvc',
      name: tStudio(lang, 'tplProductTvcName'),
      category: 'commercial',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplProductTvcDesc'),
      tags: splitPipe(tStudio(lang, 'tplProductTvcTags')),
      author: official,
      badge: tStudio(lang, 'tplProductTvcBadge'),
      posterGradient: 'linear-gradient(135deg, #3b352d 0%, #8c7a64 55%, #e2d5c1 100%)',
      posterAccent: '#fbbf24',
      posterTag: tStudio(lang, 'tplProductTvcPosterTag'),
      estTimeHint: tStudio(lang, 'tplProductTvcTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplProductTvcHighlights')),
      samplePremise: tStudio(lang, 'tplProductTvcPremise')
    },
    {
      id: 'tpl_motion2va_dance',
      name: tStudio(lang, 'tplMotionDanceName'),
      category: 'motion-ref',
      aspectRatio: '9:16',
      resolution: '544p',
      shotCount: 2,
      description: tStudio(lang, 'tplMotionDanceDesc'),
      tags: splitPipe(tStudio(lang, 'tplMotionDanceTags')),
      author: official,
      badge: tStudio(lang, 'tplMotionDanceBadge'),
      posterGradient: 'linear-gradient(135deg, #1b1b3a 0%, #4a2c6b 55%, #ec4899 100%)',
      posterAccent: '#f472b6',
      posterTag: tStudio(lang, 'tplMotionDancePosterTag'),
      estTimeHint: tStudio(lang, 'tplMotionDanceTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplMotionDanceHighlights')),
      samplePremise: tStudio(lang, 'tplMotionDancePremise')
    },
    {
      id: 'tpl_ab_compare',
      name: tStudio(lang, 'tplAbCompareName'),
      category: 'ab-test',
      aspectRatio: '16:9',
      resolution: '544p',
      shotCount: 2,
      description: tStudio(lang, 'tplAbCompareDesc'),
      tags: splitPipe(tStudio(lang, 'tplAbCompareTags')),
      author: official,
      badge: tStudio(lang, 'tplAbCompareBadge'),
      posterGradient: 'linear-gradient(135deg, #0f172a 0%, #1e40af 55%, #06b6d4 100%)',
      posterAccent: '#22d3ee',
      posterTag: tStudio(lang, 'tplAbComparePosterTag'),
      estTimeHint: tStudio(lang, 'tplAbCompareTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplAbCompareHighlights')),
      samplePremise: tStudio(lang, 'tplAbComparePremise')
    },
    {
      id: 'tpl_period_romance_9x16',
      name: tStudio(lang, 'tplPeriodRomanceName'),
      category: 'short-drama',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplPeriodRomanceDesc'),
      tags: splitPipe(tStudio(lang, 'tplPeriodRomanceTags')),
      author: original,
      badge: tStudio(lang, 'tplPeriodRomanceBadge'),
      posterGradient: 'linear-gradient(135deg, #3b1725 0%, #7c2d3b 55%, #d4a373 100%)',
      posterAccent: '#fb7185',
      posterTag: tStudio(lang, 'tplPeriodRomancePosterTag'),
      estTimeHint: tStudio(lang, 'tplPeriodRomanceTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplPeriodRomanceHighlights')),
      samplePremise: tStudio(lang, 'tplPeriodRomancePremise')
    },
    {
      id: 'tpl_scifi_noir_16x9',
      name: tStudio(lang, 'tplScifiNoirName'),
      category: 'short-drama',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplScifiNoirDesc'),
      tags: splitPipe(tStudio(lang, 'tplScifiNoirTags')),
      author: original,
      badge: tStudio(lang, 'tplScifiNoirBadge'),
      posterGradient: 'linear-gradient(135deg, #09111e 0%, #173a5e 55%, #38bdf8 100%)',
      posterAccent: '#38bdf8',
      posterTag: tStudio(lang, 'tplScifiNoirPosterTag'),
      estTimeHint: tStudio(lang, 'tplScifiNoirTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplScifiNoirHighlights')),
      samplePremise: tStudio(lang, 'tplScifiNoirPremise')
    },
    {
      id: 'tpl_folklore_ink_16x9',
      name: tStudio(lang, 'tplFolkloreInkName'),
      category: 'comic-drama',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplFolkloreInkDesc'),
      tags: splitPipe(tStudio(lang, 'tplFolkloreInkTags')),
      author: original,
      badge: tStudio(lang, 'tplFolkloreInkBadge'),
      posterGradient: 'linear-gradient(135deg, #1b2421 0%, #3a4f49 55%, #cbd5c0 100%)',
      posterAccent: '#a7f3d0',
      posterTag: tStudio(lang, 'tplFolkloreInkPosterTag'),
      estTimeHint: tStudio(lang, 'tplFolkloreInkTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplFolkloreInkHighlights')),
      samplePremise: tStudio(lang, 'tplFolkloreInkPremise')
    },
    {
      id: 'tpl_kpop_multicam_16x9',
      name: tStudio(lang, 'tplKpopMulticamName'),
      category: 'music-mv',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplKpopMulticamDesc'),
      tags: splitPipe(tStudio(lang, 'tplKpopMulticamTags')),
      author: original,
      badge: tStudio(lang, 'tplKpopMulticamBadge'),
      posterGradient: 'linear-gradient(135deg, #1f1035 0%, #6d28d9 55%, #f43f5e 100%)',
      posterAccent: '#e879f9',
      posterTag: tStudio(lang, 'tplKpopMulticamPosterTag'),
      estTimeHint: tStudio(lang, 'tplKpopMulticamTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplKpopMulticamHighlights')),
      samplePremise: tStudio(lang, 'tplKpopMulticamPremise')
    },
    {
      id: 'tpl_pet_ip_comedy_9x16',
      name: tStudio(lang, 'tplPetComedyName'),
      category: 'short-drama',
      aspectRatio: '9:16',
      resolution: '544p',
      shotCount: 3,
      description: tStudio(lang, 'tplPetComedyDesc'),
      tags: splitPipe(tStudio(lang, 'tplPetComedyTags')),
      author: original,
      badge: tStudio(lang, 'tplPetComedyBadge'),
      posterGradient: 'linear-gradient(135deg, #422006 0%, #b45309 55%, #fde68a 100%)',
      posterAccent: '#fcd34d',
      posterTag: tStudio(lang, 'tplPetComedyPosterTag'),
      estTimeHint: tStudio(lang, 'tplPetComedyTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplPetComedyHighlights')),
      samplePremise: tStudio(lang, 'tplPetComedyPremise')
    },
    {
      id: 'tpl_action_camera_tvc_16x9',
      name: tStudio(lang, 'tplActionCamName'),
      category: 'commercial',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplActionCamDesc'),
      tags: splitPipe(tStudio(lang, 'tplActionCamTags')),
      author: original,
      badge: tStudio(lang, 'tplActionCamBadge'),
      posterGradient: 'linear-gradient(135deg, #064e3b 0%, #0d9488 55%, #fef08a 100%)',
      posterAccent: '#2dd4bf',
      posterTag: tStudio(lang, 'tplActionCamPosterTag'),
      estTimeHint: tStudio(lang, 'tplActionCamTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplActionCamHighlights')),
      samplePremise: tStudio(lang, 'tplActionCamPremise')
    },
    {
      id: 'tpl_talking_head_ugc_9x16',
      name: tStudio(lang, 'tplTalkingHeadName'),
      category: 'commercial',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplTalkingHeadDesc'),
      tags: splitPipe(tStudio(lang, 'tplTalkingHeadTags')),
      author: original,
      badge: tStudio(lang, 'tplTalkingHeadBadge'),
      posterGradient: 'linear-gradient(135deg, #1e293b 0%, #334155 55%, #38bdf8 100%)',
      posterAccent: '#60a5fa',
      posterTag: tStudio(lang, 'tplTalkingHeadPosterTag'),
      estTimeHint: tStudio(lang, 'tplTalkingHeadTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplTalkingHeadHighlights')),
      samplePremise: tStudio(lang, 'tplTalkingHeadPremise')
    },
    {
      id: 'tpl_viggle_character_swap_9x16',
      name: tStudio(lang, 'tplViggleSwapName'),
      category: 'motion-ref',
      aspectRatio: '9:16',
      resolution: '544p',
      shotCount: 3,
      description: tStudio(lang, 'tplViggleSwapDesc'),
      tags: splitPipe(tStudio(lang, 'tplViggleSwapTags')),
      author: original,
      badge: tStudio(lang, 'tplViggleSwapBadge'),
      posterGradient: 'linear-gradient(135deg, #311042 0%, #7e22ce 55%, #22d3ee 100%)',
      posterAccent: '#c084fc',
      posterTag: tStudio(lang, 'tplViggleSwapPosterTag'),
      estTimeHint: tStudio(lang, 'tplViggleSwapTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplViggleSwapHighlights')),
      samplePremise: tStudio(lang, 'tplViggleSwapPremise')
    },
    {
      id: 'tpl_stage3d_blocking_16x9',
      name: tStudio(lang, 'tplStage3dBlockingName'),
      category: 'director3d',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplStage3dBlockingDesc'),
      tags: splitPipe(tStudio(lang, 'tplStage3dBlockingTags')),
      author: original,
      badge: tStudio(lang, 'tplStage3dBlockingBadge'),
      posterGradient: 'linear-gradient(135deg, #111827 0%, #1f2937 55%, #f97316 100%)',
      posterAccent: '#fb923c',
      posterTag: tStudio(lang, 'tplStage3dBlockingPosterTag'),
      estTimeHint: tStudio(lang, 'tplStage3dBlockingTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplStage3dBlockingHighlights')),
      samplePremise: tStudio(lang, 'tplStage3dBlockingPremise')
    },
    {
      id: 'tpl_multi_ep_trailer_9x16',
      name: tStudio(lang, 'tplMultiEpTrailerName'),
      category: 'short-drama',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplMultiEpTrailerDesc'),
      tags: splitPipe(tStudio(lang, 'tplMultiEpTrailerTags')),
      author: original,
      badge: tStudio(lang, 'tplMultiEpTrailerBadge'),
      posterGradient: 'linear-gradient(135deg, #2b0b18 0%, #991b1b 55%, #f59e0b 100%)',
      posterAccent: '#f87171',
      posterTag: tStudio(lang, 'tplMultiEpTrailerPosterTag'),
      estTimeHint: tStudio(lang, 'tplMultiEpTrailerTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplMultiEpTrailerHighlights')),
      samplePremise: tStudio(lang, 'tplMultiEpTrailerPremise')
    },
    {
      id: 'tpl_viggle_scene_edit_16x9',
      name: tStudio(lang, 'tplViggleEditName'),
      category: 'motion-ref',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplViggleEditDesc'),
      tags: splitPipe(tStudio(lang, 'tplViggleEditTags')),
      author: original,
      badge: tStudio(lang, 'tplViggleEditBadge'),
      posterGradient: 'linear-gradient(135deg, #0f172a 0%, #0e7490 55%, #22d3ee 100%)',
      posterAccent: '#22d3ee',
      posterTag: tStudio(lang, 'tplViggleEditPosterTag'),
      estTimeHint: tStudio(lang, 'tplViggleEditTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplViggleEditHighlights')),
      samplePremise: tStudio(lang, 'tplViggleEditPremise')
    },
    {
      id: 'tpl_pih3_768_to_1080_fast',
      name: tStudio(lang, 'tplPiH3FastName'),
      category: 'ab-test',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplPiH3FastDesc'),
      tags: splitPipe(tStudio(lang, 'tplPiH3FastTags')),
      author: original,
      badge: tStudio(lang, 'tplPiH3FastBadge'),
      posterGradient: 'linear-gradient(135deg, #172554 0%, #2563eb 55%, #38bdf8 100%)',
      posterAccent: '#60a5fa',
      posterTag: tStudio(lang, 'tplPiH3FastPosterTag'),
      estTimeHint: tStudio(lang, 'tplPiH3FastTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplPiH3FastHighlights')),
      samplePremise: tStudio(lang, 'tplPiH3FastPremise')
    },
    {
      id: 'tpl_ecommerce_ugc_15s_9x16',
      name: tStudio(lang, 'tplEcommerceUgcName'),
      category: 'commercial',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplEcommerceUgcDesc'),
      tags: splitPipe(tStudio(lang, 'tplEcommerceUgcTags')),
      author: original,
      badge: tStudio(lang, 'tplEcommerceUgcBadge'),
      posterGradient: 'linear-gradient(135deg, #0f172a 0%, #be123c 55%, #fb7185 100%)',
      posterAccent: '#fb7185',
      posterTag: tStudio(lang, 'tplEcommerceUgcPosterTag'),
      estTimeHint: tStudio(lang, 'tplEcommerceUgcTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplEcommerceUgcHighlights')),
      samplePremise: tStudio(lang, 'tplEcommerceUgcPremise')
    },
    {
      id: 'tpl_game_pv_hybrid_16x9',
      name: tStudio(lang, 'tplGamePvName'),
      category: 'music-mv',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplGamePvDesc'),
      tags: splitPipe(tStudio(lang, 'tplGamePvTags')),
      author: original,
      badge: tStudio(lang, 'tplGamePvBadge'),
      posterGradient: 'linear-gradient(135deg, #0c1220 0%, #3730a3 55%, #38bdf8 100%)',
      posterAccent: '#38bdf8',
      posterTag: tStudio(lang, 'tplGamePvPosterTag'),
      estTimeHint: tStudio(lang, 'tplGamePvTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplGamePvHighlights')),
      samplePremise: tStudio(lang, 'tplGamePvPremise')
    },
    {
      id: 'tpl_suspense_hook_duel_9x16',
      name: tStudio(lang, 'tplSuspenseDuelName'),
      category: 'short-drama',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplSuspenseDuelDesc'),
      tags: splitPipe(tStudio(lang, 'tplSuspenseDuelTags')),
      author: original,
      badge: tStudio(lang, 'tplSuspenseDuelBadge'),
      posterGradient: 'linear-gradient(135deg, #111827 0%, #334155 55%, #f59e0b 100%)',
      posterAccent: '#fbbf24',
      posterTag: tStudio(lang, 'tplSuspenseDuelPosterTag'),
      estTimeHint: tStudio(lang, 'tplSuspenseDuelTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplSuspenseDuelHighlights')),
      samplePremise: tStudio(lang, 'tplSuspenseDuelPremise')
    },
    {
      id: 'tpl_guofeng_motion_comic_16x9',
      name: tStudio(lang, 'tplGuofengComicName'),
      category: 'comic-drama',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplGuofengComicDesc'),
      tags: splitPipe(tStudio(lang, 'tplGuofengComicTags')),
      author: original,
      badge: tStudio(lang, 'tplGuofengComicBadge'),
      posterGradient: 'linear-gradient(135deg, #064e3b 0%, #0f766e 55%, #eab308 100%)',
      posterAccent: '#2dd4bf',
      posterTag: tStudio(lang, 'tplGuofengComicPosterTag'),
      estTimeHint: tStudio(lang, 'tplGuofengComicTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplGuofengComicHighlights')),
      samplePremise: tStudio(lang, 'tplGuofengComicPremise')
    },
    {
      id: 'tpl_multilang_knowledge_host_9x16',
      name: tStudio(lang, 'tplMultilangHostName'),
      category: 'commercial',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplMultilangHostDesc'),
      tags: splitPipe(tStudio(lang, 'tplMultilangHostTags')),
      author: original,
      badge: tStudio(lang, 'tplMultilangHostBadge'),
      posterGradient: 'linear-gradient(135deg, #1e1b4b 0%, #2563eb 55%, #10b981 100%)',
      posterAccent: '#34d399',
      posterTag: tStudio(lang, 'tplMultilangHostPosterTag'),
      estTimeHint: tStudio(lang, 'tplMultilangHostTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplMultilangHostHighlights')),
      samplePremise: tStudio(lang, 'tplMultilangHostPremise')
    },
    {
      id: 'tpl_luxury_product_hero_16x9',
      name: tStudio(lang, 'tplLuxuryProductName'),
      category: 'commercial',
      aspectRatio: '16:9',
      resolution: '768p',
      shotCount: 3,
      description: tStudio(lang, 'tplLuxuryProductDesc'),
      tags: splitPipe(tStudio(lang, 'tplLuxuryProductTags')),
      author: original,
      badge: tStudio(lang, 'tplLuxuryProductBadge'),
      posterGradient: 'linear-gradient(135deg, #18181b 0%, #3f3f46 55%, #d4af37 100%)',
      posterAccent: '#eab308',
      posterTag: tStudio(lang, 'tplLuxuryProductPosterTag'),
      estTimeHint: tStudio(lang, 'tplLuxuryProductTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplLuxuryProductHighlights')),
      samplePremise: tStudio(lang, 'tplLuxuryProductPremise')
    },
    {
      id: 'tpl_lifelike_ccd_night_reel_9x16',
      name: tStudio(lang, 'tplLifelikeCcdName'),
      category: 'short-drama',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplLifelikeCcdDesc'),
      tags: splitPipe(tStudio(lang, 'tplLifelikeCcdTags')),
      author: original,
      badge: tStudio(lang, 'tplLifelikeCcdBadge'),
      posterGradient: 'linear-gradient(135deg, #12151c 0%, #6d1f2e 55%, #f59e0b 100%)',
      posterAccent: '#fb923c',
      posterTag: tStudio(lang, 'tplLifelikeCcdPosterTag'),
      estTimeHint: tStudio(lang, 'tplLifelikeCcdTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplLifelikeCcdHighlights')),
      samplePremise: tStudio(lang, 'tplLifelikeCcdPremise')
    },
    {
      id: 'tpl_lifelike_microexpr_4pack_9x16',
      name: tStudio(lang, 'tplLifelikeMicroexprName'),
      category: 'ab-test',
      aspectRatio: '9:16',
      resolution: '768p',
      shotCount: 4,
      description: tStudio(lang, 'tplLifelikeMicroexprDesc'),
      tags: splitPipe(tStudio(lang, 'tplLifelikeMicroexprTags')),
      author: original,
      badge: tStudio(lang, 'tplLifelikeMicroexprBadge'),
      posterGradient: 'linear-gradient(135deg, #1f2937 0%, #4b5563 55%, #9ca3af 100%)',
      posterAccent: '#60a5fa',
      posterTag: tStudio(lang, 'tplLifelikeMicroexprPosterTag'),
      estTimeHint: tStudio(lang, 'tplLifelikeMicroexprTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplLifelikeMicroexprHighlights')),
      samplePremise: tStudio(lang, 'tplLifelikeMicroexprPremise')
    },
    {
      id: 'tpl_history_film_21x9',
      name: tStudio(lang, 'tplHistoryName'),
      category: 'history',
      aspectRatio: '21:9',
      resolution: '768p',
      shotCount: 6,
      description: tStudio(lang, 'tplHistoryDesc'),
      tags: splitPipe(tStudio(lang, 'tplHistoryTags')),
      author: original,
      badge: tStudio(lang, 'tplHistoryBadge'),
      posterGradient: 'linear-gradient(135deg, #18181b 0%, #513a1f 55%, #b58a4a 100%)',
      posterAccent: '#d4af37',
      posterTag: tStudio(lang, 'tplHistoryPosterTag'),
      estTimeHint: tStudio(lang, 'tplHistoryTime'),
      builtin: true,
      workflowHighlights: splitPipe(tStudio(lang, 'tplHistoryHighlights')),
      samplePremise: tStudio(lang, 'tplHistoryPremise'),
      workflowRecipe: {
        kind: 'history_film',
        requiredInputs: [
          { id: 'bibleJson', type: 'text', required: true },
          { id: 'targetDurationSec', type: 'number', required: true },
          { id: 'musicCulture', type: 'text', required: true },
          { id: 'requirePilotApproval', type: 'boolean', required: false }
        ],
        steps: ['fact ledger', 'character introductions', 'schedule', 'pilot approval', 'regional PCM'],
        durationContract: { minSec: 60, maxSec: 600 },
        deliveryPresets: ['21:9', 'history_wav', 'source_manifest', 'srt']
      }
    }
  ]
}

export const STUDIO_TEMPLATES: StudioTemplateInfo[] = getStudioTemplates('en')

export interface StudioStateSnapshot {
  workspaceDir: string
  projectFilePath: string
  canUndo: boolean
  canRedo: boolean
  undoDepth: number
  uiState: StudioUiState
  availableTemplates?: StudioTemplateInfo[]
  previewConfig?: PreviewConfig
  jobSummary: { running: number; queued: number; completed: number; failed: number }
  project: StudioProject
}

export interface RenderJob {
  servedVia?: string
  previewTakePath?: string
  jobId: string
  shotId: string
  label: string
  tier: QualityTier
  status: JobStatus
  outputPath: string
  logPath: string
  wallSec: number
  error: string
  perf?: {
    load?: string
    enc?: string
    dit?: string
    vae?: string
    total?: string
    peakVram?: string
    deloadDetected?: boolean
  }
}

export interface TelaWorkerInfo {
  workerId: string
  modelLabel: string
  port: number
  running: boolean
  ready: boolean
  logPath: string
}

export interface TelaHardwareStatus {
  telaExe: string
  telaVersion: string
  gpu: {
    ok: boolean
    name: string
    totalVramMiB: number
    freeVramMiB: number
    smArch: number
  }
  missingComponents: string[]
  imageModels?: ImageModelDescriptor[]
  upscalerModels?: UpscalerModelDescriptor[]
  videoCapabilities?: {
    t2va: boolean
    i2va: boolean
    fl2va: boolean
    ref2va: boolean
    motion2vaOmniref: boolean
    motion2vaControlnet: boolean
    controlnetUnionPath?: string
    piH3154Step?: boolean
    piH3152Step?: boolean
    viggleSwap?: boolean
    viggleEdit?: boolean
    piH3154StepPath?: string
    viggleSwapPath?: string
    viggleEditPath?: string
    blackwellNvfp4Ready?: boolean
    anyflow2Ref2va?: boolean
    anyflow2T2va?: boolean
    pikaH3Flex?: boolean
    lightx2vTurbo?: boolean
    singularityV13?: boolean
    codecOpsdRef2va?: boolean
    taomateRefvsr?: boolean
  }
  discoveredCheckpoints?: DiscoveredModelInfo[]
  discoveredLoras?: DiscoveredModelInfo[]
  executionPlan: {
    mode: string
    recommendedVramBudget: string
    allowConcurrentServeAndUpscale: boolean
    allowPixelUpscalerInServe: boolean
    rationale: string
  }
  workers: TelaWorkerInfo[]
  error: string
}

export interface McpStatus {
  running: boolean
  port: number
  url: string
  toolCount: number
}

export interface ToolCallResult<T = Record<string, unknown>> {
  ok: boolean
  data?: T
  updatedRoomJson?: string
  error?: string
}

/** Aligns H3 frames to `17k + 5` inside [5, 362]. */
export function alignH3Frames(frames: number): number {
  const clamped = Math.max(5, Math.min(362, Math.round(frames)))
  const k = Math.max(0, Math.round((clamped - 5) / 17))
  return Math.max(5, Math.min(362, 17 * k + 5))
}

/** Converts duration in seconds (at `fps`, default 24) to the aligned H3 `17k + 5` frame count. */
export function framesFromDurationSec(durationSec: number, fps = 24): number {
  const effFps = fps > 0 ? fps : 24
  const clampedSec = Math.max(0.2, Math.min(20, durationSec))
  return alignH3Frames(Math.round(clampedSec * effFps))
}

/** Aligns width/height to a positive multiple of 32. */
export function alignDim32(dim: number): number {
  const clamped = Math.max(64, Math.round(dim))
  return Math.max(64, Math.floor((clamped + 16) / 32) * 32)
}

export function getVideoResolutionTiers(
  lang?: UILanguage
): Array<{ id: Exclude<VideoResolutionTier, 'custom'>; label: string; hint: string }> {
  return [
    { id: '480p', label: '480p', hint: tStudio(lang, 'videoRes480Hint') },
    { id: '544p', label: '544p', hint: tStudio(lang, 'videoRes544Hint') },
    { id: '768p', label: '768p', hint: tStudio(lang, 'videoRes768Hint') },
    { id: '1080p', label: '1080p', hint: tStudio(lang, 'videoRes1080Hint') }
  ]
}

export const VIDEO_RESOLUTION_TIERS = getVideoResolutionTiers('en')

export const VIDEO_ASPECT_RATIOS: Array<{ id: VideoAspectRatio; label: string; rw: number; rh: number }> = [
  { id: '16:9', label: '16:9', rw: 16, rh: 9 },
  { id: '9:16', label: '9:16', rw: 9, rh: 16 },
  { id: '1:1', label: '1:1', rw: 1, rh: 1 },
  { id: '4:3', label: '4:3', rw: 4, rh: 3 },
  { id: '3:4', label: '3:4', rw: 3, rh: 4 },
  { id: '21:9', label: '21:9', rw: 21, rh: 9 }
]

export const VIDEO_DURATION_PRESETS: Array<{ sec: number; label: string }> = [
  { sec: 2, label: '2s' },
  { sec: 3, label: '3s' },
  { sec: 5, label: '5s' },
  { sec: 8, label: '8s' },
  { sec: 10, label: '10s' },
  { sec: 15, label: '15s' }
]

const VIDEO_PRESET_MATRIX: Record<VideoAspectRatio, Record<Exclude<VideoResolutionTier, 'custom'>, [number, number]>> = {
  '16:9': { '480p': [832, 480], '544p': [960, 544], '768p': [1344, 768], '1080p': [1920, 1088] },
  '9:16': { '480p': [480, 832], '544p': [544, 960], '768p': [768, 1344], '1080p': [1088, 1920] },
  '1:1': { '480p': [608, 608], '544p': [736, 736], '768p': [992, 992], '1080p': [1440, 1440] },
  '4:3': { '480p': [704, 544], '544p': [832, 640], '768p': [1152, 864], '1080p': [1664, 1248] },
  '3:4': { '480p': [544, 704], '544p': [640, 832], '768p': [864, 1152], '1080p': [1248, 1664] },
  '21:9': { '480p': [960, 416], '544p': [1120, 480], '768p': [1536, 640], '1080p': [2176, 928] }
}

/** Resolves 32px-aligned (width, height) for a video resolution tier and aspect ratio. */
export function resolveVideoDimensions(
  tier: VideoResolutionTier,
  ratio: VideoAspectRatio
): { width: number; height: number } {
  const effectiveTier: Exclude<VideoResolutionTier, 'custom'> = tier === 'custom' ? '544p' : tier
  const pair = VIDEO_PRESET_MATRIX[ratio]?.[effectiveTier] || [960, 544]
  return { width: pair[0], height: pair[1] }
}

export function getImageResolutionTiers(
  lang?: UILanguage
): Array<{ id: Exclude<ImageResolutionTier, 'custom'>; label: string; hint: string }> {
  return [
    { id: '720p', label: '720p', hint: tStudio(lang, 'imageRes720Hint') },
    { id: '1k', label: '1K', hint: tStudio(lang, 'imageRes1kHint') },
    { id: '1.5k', label: '1.5K', hint: tStudio(lang, 'imageRes15kHint') },
    { id: '2k', label: '2K', hint: tStudio(lang, 'imageRes2kHint') },
    { id: '4k', label: '4K', hint: tStudio(lang, 'imageRes4kHint') },
    { id: '16mp', label: '16MP', hint: tStudio(lang, 'imageRes16mpHint') }
  ]
}

export const IMAGE_RESOLUTION_TIERS = getImageResolutionTiers('en')

export const IMAGE_ASPECT_RATIOS: Array<{ id: ImageAspectRatio; label: string; rw: number; rh: number }> = [
  { id: '1:1', label: '1:1', rw: 1, rh: 1 },
  { id: '16:9', label: '16:9', rw: 16, rh: 9 },
  { id: '9:16', label: '9:16', rw: 9, rh: 16 },
  { id: '3:4', label: '3:4', rw: 3, rh: 4 },
  { id: '4:3', label: '4:3', rw: 4, rh: 3 },
  { id: '2:3', label: '2:3', rw: 2, rh: 3 },
  { id: '3:2', label: '3:2', rw: 3, rh: 2 },
  { id: '21:9', label: '21:9', rw: 21, rh: 9 }
]

const IMAGE_PRESET_MATRIX: Record<ImageAspectRatio, Record<Exclude<ImageResolutionTier, 'custom'>, [number, number]>> = {
  '1:1': { '720p': [768, 768], '1k': [1024, 1024], '1.5k': [1344, 1344], '2k': [1536, 1536], '4k': [2880, 2880], '16mp': [4096, 4096] },
  '16:9': { '720p': [1024, 576], '1k': [1344, 768], '1.5k': [1792, 1024], '2k': [2048, 1152], '4k': [3840, 2176], '16mp': [5376, 3040] },
  '9:16': { '720p': [576, 1024], '1k': [768, 1344], '1.5k': [1024, 1792], '2k': [1152, 2048], '4k': [2176, 3840], '16mp': [3040, 5376] },
  '3:4': { '720p': [672, 896], '1k': [896, 1184], '1.5k': [1152, 1536], '2k': [1344, 1792], '4k': [2496, 3328], '16mp': [3456, 4608] },
  '4:3': { '720p': [896, 672], '1k': [1184, 896], '1.5k': [1536, 1152], '2k': [1792, 1344], '4k': [3328, 2496], '16mp': [4608, 3456] },
  '2:3': { '720p': [640, 960], '1k': [832, 1248], '1.5k': [1088, 1632], '2k': [1248, 1888], '4k': [2368, 3552], '16mp': [3264, 4896] },
  '3:2': { '720p': [960, 640], '1k': [1248, 832], '1.5k': [1632, 1088], '2k': [1888, 1248], '4k': [3552, 2368], '16mp': [4896, 3264] },
  '21:9': { '720p': [1152, 512], '1k': [1536, 672], '1.5k': [2048, 896], '2k': [2304, 992], '4k': [4096, 1760], '16mp': [6144, 2624] }
}

/** Resolves 32px-aligned (width, height) for the selected resolution tier and aspect ratio. */
export function resolveImageDimensions(
  tier: ImageResolutionTier,
  ratio: ImageAspectRatio
): { width: number; height: number } {
  const effectiveTier: Exclude<ImageResolutionTier, 'custom'> = tier === 'custom' ? '1k' : tier
  const pair = IMAGE_PRESET_MATRIX[ratio]?.[effectiveTier] || [1024, 1024]
  return { width: pair[0], height: pair[1] }
}

export function getFallbackImageModels(lang?: UILanguage): ImageModelDescriptor[] {
  return [
    {
      id: 'ideogram_4_6',
      label: 'Ideogram 4.6 dev',
      family: 'ideogram4',
      primary: true,
      repoUrl: 'https://huggingface.co/ideogram-ai/Ideogram-4.6-dev-Comfy',
      supportedVariants: ['int8_convrot', 'bf16'],
      detectedQuant: 'INT8',
      defaultSteps: 8,
      supportsSkinLora: true,
      supportsRefs: true,
      description: tStudio(lang, 'imgModelIdeogramDesc'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'h3_image',
      label: 'MiniMax-H3-Image',
      family: 'h3',
      primary: true,
      repoUrl: 'https://huggingface.co/Comfy-Org/MiniMax-H3-Image',
      supportedVariants: ['int8_convrot', 'bf16', 'w4a8', 'nvfp4'],
      detectedQuant: 'INT8',
      defaultSteps: 8,
      supportsSkinLora: false,
      supportsRefs: true,
      description: tStudio(lang, 'imgModelH3ImageDesc'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'fasth3_omniref_still',
      label: 'FastH3 OmniRef 8-Step',
      family: 'h3',
      primary: false,
      defaultSteps: 8,
      supportsSkinLora: false,
      supportsRefs: true,
      description: tStudio(lang, 'imgModelFastH3Desc'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'h3_fl2va_still',
      label: tStudio(lang, 'imgModelFl2vaLabel'),
      family: 'h3',
      primary: false,
      defaultSteps: 8,
      supportsSkinLora: false,
      supportsRefs: true,
      description: tStudio(lang, 'imgModelFl2vaDesc'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'h3_ref2va_still',
      label: tStudio(lang, 'imgModelRef2vaLabel'),
      family: 'h3',
      primary: false,
      defaultSteps: 12,
      supportsSkinLora: false,
      supportsRefs: true,
      description: tStudio(lang, 'imgModelRef2vaDesc'),
      checkpointPath: '',
      available: true
    }
  ]
}

export const FALLBACK_IMAGE_MODELS: ImageModelDescriptor[] = getFallbackImageModels('en')

export function getFallbackUpscalerModels(lang?: UILanguage): UpscalerModelDescriptor[] {
  return [
    {
      id: 'relayvsr_x2',
      label: 'RelayVSR 2×',
      family: 'relayvsr',
      defaultScale: 2,
      supportsCustomScale: false,
      supportsQuantSwitch: true,
      supportsColorFix: false,
      supportsInterval: true,
      detectedQuant: 'INT8',
      description: tStudio(lang, 'upsRelayX2Desc'),
      recommendedFor: tStudio(lang, 'upsRelayX2Rec'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'relayvsr_x4',
      label: 'RelayVSR 4× (4K)',
      family: 'relayvsr',
      defaultScale: 4,
      supportsCustomScale: false,
      supportsQuantSwitch: true,
      supportsColorFix: false,
      supportsInterval: true,
      detectedQuant: 'INT8',
      description: tStudio(lang, 'upsRelayX4Desc'),
      recommendedFor: tStudio(lang, 'upsRelayX4Rec'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'seedvr2_3b',
      label: 'SeedVR2 3B',
      family: 'seedvr2',
      defaultScale: 2,
      supportsCustomScale: true,
      supportsQuantSwitch: true,
      supportsColorFix: true,
      supportsInterval: false,
      detectedQuant: 'INT8',
      description: tStudio(lang, 'upsSeed3bDesc'),
      recommendedFor: tStudio(lang, 'upsSeed3bRec'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'seedvr2_7b',
      label: 'SeedVR2 7B',
      family: 'seedvr2',
      defaultScale: 2,
      supportsCustomScale: true,
      supportsQuantSwitch: true,
      supportsColorFix: true,
      supportsInterval: false,
      detectedQuant: 'INT8',
      description: tStudio(lang, 'upsSeed7bDesc'),
      recommendedFor: tStudio(lang, 'upsSeed7bRec'),
      checkpointPath: '',
      available: true
    },
    {
      id: 'seedvr2_7b_sharp',
      label: 'SeedVR2 7B Sharp',
      family: 'seedvr2',
      defaultScale: 2,
      supportsCustomScale: true,
      supportsQuantSwitch: true,
      supportsColorFix: true,
      supportsInterval: false,
      detectedQuant: 'INT8',
      description: tStudio(lang, 'upsSeed7bSharpDesc'),
      recommendedFor: tStudio(lang, 'upsSeed7bSharpRec'),
      checkpointPath: '',
      available: false
    },
    {
      id: 'taomate_refvsr',
      label: 'TaoMate-RefVSR',
      family: 'taomate',
      defaultScale: 2,
      supportsCustomScale: true,
      supportsQuantSwitch: true,
      supportsColorFix: false,
      supportsInterval: false,
      detectedQuant: 'INT8',
      description: tStudio(lang, 'upsTaomateDesc'),
      recommendedFor: tStudio(lang, 'upsTaomateRec'),
      checkpointPath: '',
      available: false
    }
  ]
}

export const FALLBACK_UPSCALER_MODELS: UpscalerModelDescriptor[] = getFallbackUpscalerModels('en')

const BANNED_CFG1_NEGATIVES = [
  'no music',
  'no background music',
  'no crying',
  'no text',
  'no subtitle',
  'without music',
  'without blur',
  'no crowd'
]

export function detectPromptWarnings(prompt: string, mode: ShotMode, lang?: UILanguage): string[] {
  const warnings: string[] = []
  const trimmed = prompt.trim()
  if (!trimmed) {
    warnings.push(tStudio(lang, 'promptWarnEmpty'))
    return warnings
  }
  if (mode !== 'image') {
    const low = trimmed.toLowerCase()
    for (const phrase of BANNED_CFG1_NEGATIVES) {
      if (low.includes(phrase)) {
        warnings.push(tStudio(lang, 'promptWarnBannedNeg', { phrase }))
      }
    }
    if (low.includes('...') && (trimmed.includes('"') || trimmed.includes('\u201c'))) {
      warnings.push(tStudio(lang, 'promptWarnEllipsisSubtitle'))
    }
  }
  return warnings
}

export function buildMediaUrl(filePath: string): string {
  if (!filePath) return ''
  return `studio-media://local?path=${encodeURIComponent(filePath)}`
}

export function isVideoPath(filePath: string): boolean {
  return /\.(mp4|mov|mkv|webm|avi)$/i.test(filePath)
}

export function buildAgentMcpConfigs(mcpUrl: string, cliExePath: string, lang?: UILanguage): Record<string, string> {
  const url = mcpUrl || 'http://127.0.0.1:47920/mcp'
  const httpConfig = {
    mcpServers: {
      directcut: { url }
    }
  }
  const stdioConfig = {
    mcpServers: {
      directcut: {
        command: cliExePath || 'directcut-cli.exe',
        args: ['--mcp']
      }
    }
  }
  return {
    [tStudio(lang, 'mcpConfigHttpLabel')]: JSON.stringify(httpConfig, null, 2),
    [tStudio(lang, 'mcpConfigStdioLabel')]: JSON.stringify(stdioConfig, null, 2)
  }
}
