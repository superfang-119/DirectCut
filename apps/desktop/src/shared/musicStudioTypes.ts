// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

/**
 * DirectCut v2.4.0+ YuE2 Studio 外挂音乐工坊共享类型定义。
 * 零 Electron / DOM / Node 运行时依赖，前后端（main / preload / renderer）共用。
 */

export type MusicStudioAction =
  | 'status'
  | 'configure'
  | 'engine_pause'
  | 'engine_resume'
  | 'list_loras'
  | 'compile_style'
  | 'abc_inspect'
  | 'abc_compare'
  | 'abc_strip_chords'
  | 'abc_compile'
  | 'abc_instrumentalize'
  | 'compose_score'
  | 'transcribe_score'
  | 'create_song'
  | 'split_stems'
  | 'slice_vocals_for_shots'
  | 'align_karaoke_to_captions'
  | 'refine_lrc_vad'
  | 'restore_audio'
  | 'list_music_engines'
  | 'install_music_recipe'
  | 'music_pair_unload'
  | 'write_song'
  | 'list_library'
  | 'save_library_item'
  | 'delete_library_item'
  | 'render_regional_score'
  | 'raw_mcp'

export type MusicEnginePresetId =
  | 'ace_compose_yue2_render'
  | 'ace_flash'
  | 'yue2'
  | 'minimax_music3'
  | 'acestep_1_5'

export type AceFlashBackend = 'acemusic-cpp' | 'hotstep' | 'audio.cpp'
export type AceFlashVariant = 'bf16' | 'q8_0' | 'q6_k' | 'q4_k_m' | 'q4_0' | 'f16'
export type AceStepMode = 'create' | 'plan' | 'understand' | 'repaint'

export interface MusicEngineRecipeProfile {
  engine: string
  model: string
  family: string
  title: string
  variant?: string
  ready: boolean
  installable?: boolean
  missingBytes?: number
  supportsAbc?: boolean
  supportsLyrics?: boolean
  supportsAdapters?: boolean
  defaultForFamily?: boolean
  musicSource?: Record<string, unknown>
  licenseUrl?: string
}

export interface MusicEnginePresetMeta {
  id: MusicEnginePresetId
  title: string
  bestFor: string
  combo?: boolean
  defaultBackend?: AceFlashBackend
  defaultLoopDepth?: number
  ready: boolean
  missingBytes?: number
  recommendedEngine?: string
  recommendedModel?: string
  licenseUrl?: string
  profiles: MusicEngineRecipeProfile[]
}

export interface MusicEnginesCatalogSnapshot {
  ok: boolean
  online: boolean
  isolated: boolean
  activePair?: Record<string, unknown> | null
  presets: MusicEnginePresetMeta[]
  profiles: MusicEngineRecipeProfile[]
  error?: string
}

export interface MusicInstallRecipeRequest {
  recipeEngine?: string
  recipeModel?: string
  confirmInstall?: boolean
}

export interface MusicInstallRecipeResult {
  ok: boolean
  status: 'PENDING_USER_CONFIRMATION' | 'INSTALL_STARTED' | 'ALREADY_READY' | 'ERROR'
  engine: string
  model: string
  missingBytes?: number
  missingGb?: number
  licenseUrl?: string
  message: string
  raw?: Record<string, unknown>
  error?: string
}

export type MusicStemEngine = 'bsroformer' | 'htdemucs_6stems'

export type MusicAlignEngine = 'auto' | 'qwen3_forced_aligner' | 'crisperwhisper'

export type MusicStemName = 'vocals' | 'instrumental' | 'drums' | 'bass' | 'guitar' | 'piano' | 'other'

export type AbcVoiceName = 'Vocal' | 'Ins'

export type AbcSectionLabel =
  | 'intro'
  | 'verse'
  | 'pre-chorus'
  | 'chorus'
  | 'bridge'
  | 'interlude'
  | 'outro'
  | 'instrumental'

/** 持久化在 tela.json -> yue2 节点中的外挂配置 */
export interface Yue2EngineConfig {
  /** YuE2 Studio 根目录（含 YuE2-Studio.exe 与 data/），空字符串表示未配置 */
  installDir: string
  /** Streamable HTTP MCP 端点，默认 http://127.0.0.1:8791/mcp */
  mcpUrl: string
  /** 导出音频或分轨完成后自动调用 engine_pause 释放约 12.7 GB 显存，默认 true */
  autoPauseVram: boolean
}

export interface Yue2ConfigPatch {
  installDir?: string
  mcpUrl?: string
  autoPauseVram?: boolean
}

export interface Yue2StatusSnapshot {
  ok: boolean
  configured: boolean
  isolated: boolean
  online: boolean
  enginePaused?: boolean
  configSource: 'none' | 'env' | 'tela_json'
  configPath: string
  config: Yue2EngineConfig
  exeExists: boolean
  bsroformerReady: boolean
  htdemucsReady: boolean
  apolloReady: boolean
  audiocppServerReady?: boolean
  qwenAlignerReady?: boolean
  qwenAlignerPath?: string
  freeVramGb?: number
  keepLoadedFreeGb?: number
  activeJobCount?: number
  loraCount: number
  studioVersion?: string
  statusText?: string
  rawStatus?: Record<string, unknown>
  error?: string
}

export interface Yue2LoraAdapterInfo {
  id: string
  name: string
  dir: string
  type?: string
  style?: string
  description?: string
  trigger?: string
  baseModel?: string
  instrumental?: boolean
  meta?: Record<string, unknown>
}

/** YuE2 官方 6 段式英文逗号描述符输入规格 */
export interface MusicStyleSpec {
  /** 语言（如 Mandarin / English / Japanese / Cantonese）或纯音乐模式下自动设为 Instrumental */
  language?: string
  /** 曲风与年代/子流派（如 2020s indie piano pop ballad） */
  genre?: string
  /** 唱法与音色（如 clear emotional female soprano vocal）；纯音乐模式下自动替换 */
  vocal?: string
  /** 乐器与织体（如 warm acoustic upright piano, fingerstyle guitar） */
  instruments?: string
  /** 情绪与旋律气质（如 nostalgic bittersweet yearning） */
  mood?: string
  /** 速度 BPM（正整数） */
  bpm?: number
  /** 是否纯音乐（自动加 Instrumental, 前缀与 no vocals 尾部双保险） */
  instrumental?: boolean
  /** 可选 ABC 乐谱文本（用于在纯音乐模式下提取 % section 对齐空结构标签） */
  abc?: string
  /** 可选显式段落列表（当未提供 abc 时用于生成空结构标签） */
  sections?: string[]
  /** 可选自定义补充描述符（会过滤常见祈使句前缀与禁词） */
  extra?: string
}

export interface CompiledMusicStyleResult {
  style: string
  instrumental: boolean
  emptyLyricsTemplate: string
  sections: string[]
  bpm?: number
  warnings: string[]
}

export interface AbcNoteReportItem {
  onset_quarters: string
  midi_pitch: number
  duration_quarters: string
}

export interface AbcVoiceReport {
  sounding_notes: number
  measures: number
  notes: AbcNoteReportItem[]
  chords: Array<[string, string]>
  keys: Array<[string, string]>
  bars: Array<[string, string, [number, number]]>
}

export interface AbcInspectReport {
  scope: string
  sha256: string
  bpm: number
  unit_length: string
  duration_quarters: string
  nominal_duration_seconds: number
  voices: Record<AbcVoiceName, AbcVoiceReport>
  event_roundtrip?: boolean
}

export interface AbcCompareReport {
  match: boolean
  compared_voices: AbcVoiceName[]
  tempo_change_allowed: boolean
  differences: string[]
  scope: string
}

export interface AbcCompileBarInput {
  meter?: string
  key?: string
  section?: AbcSectionLabel
}

/** events.json 编译输入（所有时间为四分音符计数，整数或分数字符串，禁止浮点） */
export interface AbcCompileEventInput {
  bpm: number
  key?: string
  bars: AbcCompileBarInput[]
  /** [onsetQuarters, durationQuarters, midiPitch] */
  notes: Array<[number | string, number | string, number]>
  /** [onsetQuarters, chordSymbol] */
  chords?: Array<[number | string, string]>
}

export interface AbcCompileResult {
  abc: string
  check: AbcInspectReport
}

export interface AbcAffectedInsNote {
  ins_note: number
  onset: string
  pitch: number
  duration: string
  retained_segments: Array<[string, string]>
}

export interface AbcInstrumentalizeTransfer {
  vocal_notes_before: number
  vocal_notes_after: number
  original_ins_notes: number
  unaltered_ins_notes: number
  output_ins_notes: number
  vocal_pitch_onset_duration_preserved: boolean
  meter_and_tempo_preserved: boolean
  chords: string
  overlap_policy: 'vocal' | 'error'
  affected_ins_notes: AbcAffectedInsNote[]
  nominal_seconds: number
}

export interface AbcInstrumentalizeResult {
  abc: string
  transfer: AbcInstrumentalizeTransfer
}

export interface MusicHarmonyOptions {
  strength?: number
  follow_lyrics?: boolean
  section_strength?: number
  outside_bonus?: number
}

export interface MusicCreateSongRequest {
  title?: string
  /** 直接提供完整 style；若为空则由 styleSpec 编译 */
  style?: string
  styleSpec?: MusicStyleSpec
  lyrics?: string
  instrumental?: boolean
  abc?: string
  abcContinue?: string
  cot?: 'full' | 'melody' | 'none'
  lora?: string
  loraStrength?: number
  /** 防循环和弦设置，默认 { strength: 8, follow_lyrics: true, section_strength: 6, outside_bonus: 2 } */
  harmony?: MusicHarmonyOptions | false
  outputDir?: string
  sampleRate?: number
  bitDepth?: 16 | 24
  targetLufs?: number
  ceilingDbtp?: number
  seed?: number
  autoPauseVram?: boolean
  importToLibrary?: boolean
  addToTimeline?: boolean
  timelineTrack?: string
  timelineStartSec?: number
  /** 五档场景预设（默认 yue2 保持向后兼容） */
  enginePreset?: MusicEnginePresetId
  /** 当 ACE 组合流未产出 ABC 或 YuE2 不可用时，是否允许显式回退至备选引擎（默认 false，严禁静默降级） */
  allowFallback?: boolean
  /** 可选显式覆盖底层 music_source */
  musicSource?: Record<string, unknown>
  aceBackend?: AceFlashBackend
  aceVariant?: AceFlashVariant
  /** ACE Flash 循环深度（1..3，ace_flash 推荐 3） */
  loopDepth?: number
  samplerMode?: 'ab3' | 'euler' | 'midpoint'
  steps?: number
  redo?: '12' | '16' | '32'
  keyscale?: string
  timesignature?: string
  /** 多版抽卡批次（1..4，供 MiniMax-Music3） */
  synthBatchSize?: number
  acestepMode?: AceStepMode
  durationSec?: number
  songId?: string
}

export interface MusicCreateSongResult {
  ok: boolean
  jobId?: string
  songId?: string
  title?: string
  style: string
  lyrics: string
  wavPath?: string
  sampleRate: number
  bitDepth: number
  targetLufs: number
  autoPausedVram: boolean
  importedAssetId?: string
  updatedRoomJson?: string
  rawExport?: Record<string, unknown>
  enginePreset?: MusicEnginePresetId
  musicSourceUsed?: Record<string, unknown>
  composedAbc?: string
  pipelineStages?: string[]
  loopDepth?: number
  autoUnloadedPair?: boolean
  planResult?: Record<string, unknown>
  error?: string
}

export interface MusicStemFileItem {
  name: MusicStemName | string
  path: string
  sampleRate?: number
  durationSec?: number
}

export interface MusicStemSplitResult {
  ok: boolean
  engine: MusicStemEngine | 'auto'
  inputPath: string
  outputDir: string
  songId?: string
  stems: MusicStemFileItem[]
  vocalPath?: string
  instrumentalPath?: string
  autoPausedVram: boolean
  importedAssetIds?: string[]
  updatedRoomJson?: string
  error?: string
}

export interface MusicShotSliceInput {
  shotId: string
  startSec: number
  endSec: number
  label?: string
}

export interface MusicVocalSliceItem {
  shotId: string
  startSec: number
  endSec: number
  durationSec: number
  path: string
  boundToStudioSlot?: boolean
}

export interface KaraokeCaptionWord {
  text: string
  start: number
  end: number
}

export interface KaraokeCaptionCue {
  id?: string
  text: string
  taggedText?: string
  start: number
  end: number
  words?: KaraokeCaptionWord[]
}

export interface KaraokeVadReportSummary {
  applied: boolean
  thresholdDb: number
  noiseFloorDb: number
  stepSec: number
  audioDurationSec: number
  islandsCount: number
  totalLines: number
  repairedLines: number
  silenceCharsBefore: number
  silenceCharsAfter: number
  duplicateTsFixed: number
  maxShiftSec: number
  lineDiffs: Array<{
    lineIndex: number
    text: string
    oldStartSec: number
    newStartSec: number
    shiftSec: number
    reason: string
    silenceCharsBefore: number
    silenceCharsAfter: number
  }>
}

export interface MusicKaraokeAlignResult {
  ok: boolean
  songId?: string
  inputPath?: string
  vocalPathUsed?: string
  providerRequested: string
  providerSwitched: boolean
  alignEngineUsed?: 'qwen3_forced_aligner' | 'crisperwhisper' | 'vad_only'
  qwenReady?: boolean
  containsCjk: boolean
  lrcText: string
  cues: KaraokeCaptionCue[]
  vadApplied?: boolean
  vadReport?: KaraokeVadReportSummary
  appliedToCaptions: boolean
  updatedRoomJson?: string
  error?: string
}

export interface MusicBridgePickDirResult {
  ok: boolean
  canceled?: boolean
  dirPath?: string
  exeExists?: boolean
  bsroformerReady?: boolean
  htdemucsReady?: boolean
  apolloReady?: boolean
  error?: string
}

export interface DirectCutMusicApi {
  getStatus: () => Promise<Yue2StatusSnapshot>
  configure: (patch: Yue2ConfigPatch) => Promise<Yue2StatusSnapshot>
  pickDir: () => Promise<MusicBridgePickDirResult>
}
