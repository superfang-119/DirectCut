// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './music-stage.css'
import { StudioIcon } from '../../components/Icons'
import type { AppLanguage } from '../../i18n'
import { StudioI18nProvider, useStudioI18n } from '../../i18nStudio'
import type {
  AbcInspectReport,
  AceFlashBackend,
  AceFlashVariant,
  AceStepMode,
  MusicEnginePresetId,
  MusicEnginePresetMeta,
  MusicInstallRecipeResult,
  Yue2StatusSnapshot
} from '../../../../shared/musicStudioTypes'
import {
  analyzeLyrics,
  createDefaultSeedDraft,
  prependMusicTrack,
  parseLyricsToSections,
  resolveChordSymbols,
  serializeSectionsToLyrics,
  type MusicTrackItem,
  type SongDraft,
  type SongSection,
  type SongSectionKind,
  type StyleInspirationPreset
} from '../../../../shared/songwritingEngine'
import type { MvStoryboardPlan } from '../../../../shared/mvPipelineTypes'
import { MV_GENRE_MAPPINGS } from '../../../../shared/mvSkillsCatalog'
import type { MvCompiledShotPrompt, MvStoryboardAuditResult } from '../../../../shared/mvH3PromptCompiler'
import type { StudioAsset, StudioShot } from '../../studio/studioTypes'
import type { RegionalCulture, RegionalSceneInput } from '../../../../shared/regionalMusicEngine'
import type { RegionalScoreResult } from './RegionalScorePanel'

function toStudioMediaUrl(filePath: string): string {
  return `studio-media://local?path=${encodeURIComponent(filePath)}`
}
import {
  auditionChordProgression,
  computeEffectiveStemGain,
  decodeMediaWaveformPeaks,
  generateGentlePlaceholderPeaks,
  type StemMixChannelState
} from './musicAudioEngine'
import { MusicComposerPopover, type PendingInstallState } from './MusicComposerPopover'
import { MusicVinylPlayerRail, type SyncedKaraokeLine } from './MusicVinylPlayerRail'
import {
  MusicPostDrawer,
  type AbcMetricsSnapshot,
  type KaraokeCueRow,
  type MusicDrawerTab,
  type StemItemRow
} from './MusicPostDrawer'
import { SoundTaskTabs } from '../../studio/components/SoundTaskTabs'

export interface MusicStageProps {
  language: AppLanguage
  assets: StudioAsset[]
  shots: StudioShot[]
  editOnlyMode?: boolean
  onOpenSettings: () => void
  onRefreshState?: () => Promise<void> | void
  onNotify: (msg: string, isError?: boolean) => void
  onApplyRoomJson?: (roomJson: string, toast?: string) => void
  onOpenVoiceStudio?: () => void
  onImportAudioToTimeline?: (filePath: string) => Promise<void> | void
}

type MusicEngineState = 'online' | 'paused' | 'unconfigured' | 'isolated' | 'offline'

const RHYME_PALETTE = ['#f5d98e', '#7dd3fc', '#6ee7b7', '#fda4af', '#c4b5fd', '#fdba74']

const DEFAULT_ABC_SAMPLE = [
  'X:1',
  'T:Summer Gardenia',
  'M:4/4',
  'L:1/8',
  'Q:1/4=88',
  'K:C',
  '"C"C2 E2 G2 c2 | "G"B2 G2 D4 | "Am"A2 c2 e2 A2 | "F"F2 A2 c4 |]'
].join('\n')

const SECTION_QUICK_KINDS: ReadonlyArray<{ kind: SongSectionKind; label: string }> = [
  { kind: 'verse', label: 'Verse' },
  { kind: 'pre-chorus', label: 'Pre-Chorus' },
  { kind: 'chorus', label: 'Chorus' },
  { kind: 'bridge', label: 'Bridge' },
  { kind: 'outro', label: 'Outro' }
]

const PRESET_DEFAULT_ENGINE: Record<MusicEnginePresetId, { engine: string; model: string }> = {
  ace_compose_yue2_render: { engine: 'acemusic-cpp', model: 'acemusic-flash-bf16' },
  ace_flash: { engine: 'hotstep', model: 'hotstep-flash-q8_0' },
  yue2: { engine: 'yue2-cpp', model: 'local' },
  minimax_music3: { engine: 'minimaxmusic-cpp', model: 'default' },
  acestep_1_5: { engine: 'acestep-cpp', model: 'balanced' }
}

function fmtShortTime(sec: number): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const mm = Math.floor(s / 60)
  const ss = Math.floor(s % 60)
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}

function extractString(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return ''
}

function extractNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k]
    if (typeof v === 'number' && Number.isFinite(v)) return v
  }
  return null
}

function parseLoraList(data: Record<string, unknown> | null | undefined): Array<{ id: string; name: string }> {
  if (!data) return []
  const raw = Array.isArray(data.loras) ? data.loras : Array.isArray(data.items) ? data.items : []
  const out: Array<{ id: string; name: string }> = []
  for (const entry of raw) {
    if (typeof entry === 'string' && entry.trim()) {
      out.push({ id: entry.trim(), name: entry.trim() })
    } else if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>
      const id = extractString(rec, ['id', 'name', 'filename', 'path'])
      const name = extractString(rec, ['name', 'label', 'id', 'filename']) || id
      if (id) out.push({ id, name })
    }
  }
  return out
}

function parseAbcMetrics(data: Record<string, unknown> | null | undefined): AbcMetricsSnapshot | null {
  if (!data) return null
  const inspect = (data.check && typeof data.check === 'object'
    ? data.check
    : data.report && typeof data.report === 'object'
      ? data.report
      : data) as Partial<AbcInspectReport> & Record<string, unknown>
  const voices = inspect.voices && typeof inspect.voices === 'object' ? inspect.voices : undefined
  const vocalNotes = typeof voices?.Vocal?.sounding_notes === 'number' ? voices.Vocal.sounding_notes : 0
  const insNotes = typeof voices?.Ins?.sounding_notes === 'number' ? voices.Ins.sounding_notes : 0
  const totalVoiceNotes = voices ? vocalNotes + insNotes : null
  const vocalBars = typeof voices?.Vocal?.measures === 'number' ? voices.Vocal.measures : 0
  const insBars = typeof voices?.Ins?.measures === 'number' ? voices.Ins.measures : 0
  const maxVoiceBars = voices ? Math.max(vocalBars, insBars) : null
  const firstKey =
    (Array.isArray(voices?.Vocal?.keys) && voices.Vocal.keys[0]?.[1]) ||
    (Array.isArray(voices?.Ins?.keys) && voices.Ins.keys[0]?.[1]) ||
    extractString(inspect, ['key', 'key_signature', 'keySignature']) ||
    '-'
  const notes =
    totalVoiceNotes !== null
      ? totalVoiceNotes
      : extractNumber(inspect, ['note_count', 'notes', 'sounding_notes', 'soundingNotes'])
  const bars =
    maxVoiceBars !== null
      ? maxVoiceBars
      : extractNumber(inspect, ['bar_count', 'bars', 'measures', 'measure_count'])
  const durSec = extractNumber(inspect, [
    'nominal_duration_seconds',
    'duration_sec',
    'durationSec',
    'nominal_duration_sec',
    'nominalDurationSec'
  ])
  const durText = durSec !== null ? `${durSec.toFixed(1)}s` : extractString(inspect, ['duration', 'nominal_duration']) || '-'
  return {
    notes: notes !== null ? notes : '-',
    bars: bars !== null ? bars : '-',
    key: firstKey,
    duration: durText
  }
}

function parseStemResults(data: Record<string, unknown> | null | undefined): StemItemRow[] {
  if (!data) return []
  const items: StemItemRow[] = []
  const pushItem = (kind: string, pathStr: string, label?: string) => {
    const clean = pathStr.trim()
    if (!clean || items.some((x) => x.path === clean)) return
    items.push({ kind, label: label || kind, path: clean })
  }
  if (data.stems && typeof data.stems === 'object' && !Array.isArray(data.stems)) {
    for (const [k, v] of Object.entries(data.stems as Record<string, unknown>)) {
      if (typeof v === 'string') pushItem(k, v)
      else if (v && typeof v === 'object') {
        const p = extractString(v as Record<string, unknown>, ['path', 'file_path', 'output_path'])
        if (p) pushItem(k, p)
      }
    }
  }
  if (Array.isArray(data.stems)) {
    for (const entry of data.stems) {
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>
        const kind = extractString(rec, ['kind', 'name', 'stem']) || 'other'
        const p = extractString(rec, ['path', 'file_path', 'output_path'])
        if (p) pushItem(kind, p, extractString(rec, ['label', 'name']) || kind)
      }
    }
  }
  const vocals = extractString(data, ['vocalPath', 'vocals_path', 'vocal_path', 'vocalsPath'])
  if (vocals) pushItem('vocals', vocals)
  const inst = extractString(data, ['instrumentalPath', 'instrumental_path', 'background_path', 'accompaniment_path'])
  if (inst) pushItem('other', inst, 'instrumental')
  const restored = extractString(data, ['restoredPath', 'restored_path', 'output_path', 'outputPath'])
  if (restored) pushItem('restored', restored)
  return items
}

function parseCueList(data: Record<string, unknown> | null | undefined): KaraokeCueRow[] {
  if (!data) return []
  const raw = Array.isArray(data.cues)
    ? data.cues
    : Array.isArray(data.segments)
      ? data.segments
      : Array.isArray(data.captions)
        ? data.captions
        : []
  const out: KaraokeCueRow[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const startSec = extractNumber(rec, ['startSec', 'start_sec', 'start']) ?? 0
    const endSec = extractNumber(rec, ['endSec', 'end_sec', 'end']) ?? startSec
    const text = extractString(rec, ['text', 'lyric', 'word', 'content'])
    if (text) out.push({ startSec, endSec, text })
  }
  return out
}

function createInitialStemMixer(): Record<string, StemMixChannelState> {
  const kinds = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']
  const out: Record<string, StemMixChannelState> = {}
  for (const id of kinds) {
    out[id] = { id, muted: false, solo: false, gain: 1.0 }
  }
  return out
}

function pickPalettePair(seed: string): [string, string] {
  const pairs: Array<[string, string]> = [
    ['#6c4327', '#dfb264'],
    ['#3d2e5c', '#c8a2f8'],
    ['#1d4c52', '#7dd3fc'],
    ['#5d2a34', '#f4a28c'],
    ['#2a4a36', '#9ae6b4']
  ]
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0
  return pairs[h % pairs.length]
}

const MusicStageInner: React.FC<MusicStageProps> = ({
  language,
  assets,
  shots,
  editOnlyMode = false,
  onOpenSettings,
  onRefreshState,
  onNotify,
  onApplyRoomJson,
  onOpenVoiceStudio,
  onImportAudioToTimeline
}) => {
  const { t } = useStudioI18n(language)
  const tRef = useRef(t)
  tRef.current = t
  const didInitRef = useRef(false)

  // ---- Engine status & presets ----
  const [engineState, setEngineState] = useState<MusicEngineState>('unconfigured')
  const [probing, setProbing] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null)
  const [enginePreset, setEnginePreset] = useState<MusicEnginePresetId>('ace_compose_yue2_render')
  const [enginePresetsMeta, setEnginePresetsMeta] = useState<MusicEnginePresetMeta[]>([])
  const [aceBackend, setAceBackend] = useState<AceFlashBackend>('acemusic-cpp')
  const [aceVariant, setAceVariant] = useState<AceFlashVariant>('bf16')
  const [loopDepth, setLoopDepth] = useState(3)
  const [batchSize, setBatchSize] = useState(1)
  const [acestepMode, setAcestepMode] = useState<AceStepMode>('create')
  const [loras, setLoras] = useState<Array<{ id: string; name: string }>>([])
  const [selectedLora, setSelectedLora] = useState('')
  const [harmonyGuard, setHarmonyGuard] = useState(true)
  const [autoImportTimeline, setAutoImportTimeline] = useState(true)
  const [pendingInstall, setPendingInstall] = useState<PendingInstallState | null>(null)
  const [qwenAlignerReady, setQwenAlignerReady] = useState(false)

  // ---- Songbook library & active draft ----
  const seedDraft = useMemo(() => createDefaultSeedDraft(), [])
  const [drafts, setDrafts] = useState<SongDraft[]>([seedDraft])
  const [activeDraftId, setActiveDraftId] = useState<string>(seedDraft.id)
  const [tracks, setTracks] = useState<MusicTrackItem[]>([])
  const [activeTrackId, setActiveTrackId] = useState<string>('')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  // ---- Editable songwriting state (bound to active draft) ----
  const [songTitle, setSongTitle] = useState(seedDraft.title)
  const [stylePrompt, setStylePrompt] = useState(seedDraft.stylePrompt)
  const [inspirationPrompt, setInspirationPrompt] = useState('')
  const [activeInspirationId, setActiveInspirationId] = useState('')
  const [mode, setMode] = useState<'song' | 'instrumental' | 'cover'>(seedDraft.mode)
  const [bpm, setBpm] = useState(seedDraft.bpm)
  const [keySignature, setKeySignature] = useState(seedDraft.keySignature)
  const [chordPresetId, setChordPresetId] = useState(seedDraft.chordPresetId)
  const [durationSec, setDurationSec] = useState(seedDraft.durationSec)
  const [lyrics, setLyrics] = useState(seedDraft.lyrics)
  const [rawEditMode, setRawEditMode] = useState(false)
  const [focusedLoc, setFocusedLoc] = useState<{ sectionIdx: number; lineIdx: number } | null>({
    sectionIdx: 1,
    lineIdx: 0
  })
  const [extraEmptyLine, setExtraEmptyLine] = useState<{ sectionIdx: number; lineIdx: number } | null>(null)

  // ---- Overlays: Bottom Composer Popover + Right Slide-Over Post Drawer ----
  const [composerOpen, setComposerOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<MusicDrawerTab>('stems')
  const [regionalCulture, setRegionalCulture] = useState<RegionalCulture>('minang')
  const [regionalDuration, setRegionalDuration] = useState(60)
  const [regionalResult, setRegionalResult] = useState<RegionalScoreResult | null>(null)

  // ---- Post-production states (Stems / ABC / Karaoke / MV) ----
  const [inputAudioPath, setInputAudioPath] = useState('')
  const [stemResults, setStemResults] = useState<StemItemRow[]>([])
  const [stemMixer, setStemMixer] = useState<Record<string, StemMixChannelState>>(createInitialStemMixer)
  const [abcText, setAbcText] = useState(DEFAULT_ABC_SAMPLE)
  const [abcMetrics, setAbcMetrics] = useState<AbcMetricsSnapshot | null>(null)
  const [karaokeLang, setKaraokeLang] = useState<'zh' | 'ja' | 'ko' | 'en'>('zh')
  const [karaokeEngine, setKaraokeEngine] = useState<'auto' | 'qwen3_forced_aligner' | 'crisperwhisper'>('auto')
  const [karaokeVadSnap, setKaraokeVadSnap] = useState(true)
  const [karaokeVadSummary, setKaraokeVadSummary] = useState<{
    engine: string
    repaired: number
    silCleared: number
    maxShift: number
  } | null>(null)
  const [karaokeCues, setKaraokeCues] = useState<KaraokeCueRow[]>([])

  const [mvGenreKey, setMvGenreKey] = useState('coastal_pop')
  const [mvSkillKey, setMvSkillKey] = useState('lofi_vlog')
  const [mvRenderTier, setMvRenderTier] = useState<'fast' | 'balanced' | 'cinema_1344' | 'hero_1088'>('cinema_1344')
  const [mvTwoStep, setMvTwoStep] = useState(true)
  const [mvRealBeats, setMvRealBeats] = useState(true)
  const [mvFilmLook, setMvFilmLook] = useState(true)
  const [mvKaraoke, setMvKaraoke] = useState(true)
  const [mvBusy, setMvBusy] = useState(false)
  const [mvPlan, setMvPlan] = useState<MvStoryboardPlan | null>(null)
  const [mvAudit, setMvAudit] = useState<MvStoryboardAuditResult | null>(null)
  const [mvCompiled, setMvCompiled] = useState<MvCompiledShotPrompt[]>([])

  // ---- Audio Player + Synchronized Multi-Stem HTMLAudio Refs ----
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stemAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map())
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [audioDuration, setAudioDuration] = useState(0)
  const [abLoop, setAbLoop] = useState<{ a: number | null; b: number | null }>({ a: null, b: null })
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>(() =>
    generateGentlePlaceholderPeaks('seed-summer-gardenia', 64)
  )
  const saveTimerRef = useRef<number | null>(null)

  const activeTrack = useMemo(
    () => tracks.find((tr) => tr.id === activeTrackId) ?? tracks[0] ?? null,
    [activeTrackId, tracks]
  )

  const audioAssets = useMemo(
    () =>
      assets
        .filter((a) => a.kind === 'audio' || a.hasAudio || /\.(wav|mp3|flac|m4a|ogg|aac)$/i.test(a.filePath || ''))
        .map((a) => ({ id: a.id, name: a.name, filePath: a.filePath || '' }))
        .filter((a) => Boolean(a.filePath)),
    [assets]
  )

  const sections = useMemo(() => parseLyricsToSections(lyrics), [lyrics])
  const lyricsAudit = useMemo(() => analyzeLyrics(lyrics, bpm), [lyrics, bpm])

  const lineAuditMap = useMemo(() => {
    const map = new Map<string, (typeof lyricsAudit.lines)[number]>()
    for (const item of lyricsAudit.lines) {
      map.set(`${item.sectionIndex}:${item.lineIndex}`, item)
    }
    return map
  }, [lyricsAudit])

  const fallbackKaraokePair = useMemo(() => {
    const nonEmpty: string[] = []
    for (const sec of sections) {
      for (const ln of sec.lines) {
        if (ln.trim()) nonEmpty.push(ln.trim())
      }
    }
    return {
      cur: nonEmpty[0] || songTitle || t('musicNewDraftTitle'),
      next: nonEmpty[1] || ''
    }
  }, [sections, songTitle, t])

  const syncedKaraokeLines: SyncedKaraokeLine[] = useMemo(
    () => karaokeCues.map((c) => ({ startSec: c.startSec, endSec: c.endSec, text: c.text })),
    [karaokeCues]
  )

  const callMusicTool = useCallback(
    async (args: Record<string, unknown>) => {
      const fn = window.directCut?.callMcpTool
      if (!fn) {
        return {
          ok: false as const,
          error: tRef.current('musicErrNoBridge'),
          data: null as Record<string, unknown> | null,
          updatedRoomJson: undefined as string | undefined
        }
      }
      try {
        const res = await fn('manage_music_studio', args)
        return {
          ok: Boolean(res?.ok),
          error: res?.error,
          data: (res?.data ?? null) as Record<string, unknown> | null,
          updatedRoomJson: res?.updatedRoomJson
        }
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : String(err),
          data: null as Record<string, unknown> | null,
          updatedRoomJson: undefined as string | undefined
        }
      }
    },
    []
  )

  const applyDraftToEditor = useCallback((draft: SongDraft) => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    setExtraEmptyLine(null)
    setActiveDraftId(draft.id)
    setSongTitle(draft.title)
    setStylePrompt(draft.stylePrompt)
    setMode(draft.mode || 'song')
    setBpm(draft.bpm || 92)
    setKeySignature(draft.keySignature || 'C Major')
    setChordPresetId(draft.chordPresetId || '1645')
    setDurationSec(draft.durationSec || 120)
    setLyrics(draft.lyrics || '')
    if (draft.abcScore) setAbcText(draft.abcScore)
    if (draft.referenceAudioPath) setInputAudioPath(draft.referenceAudioPath)
  }, [])

  // ---- Initial Load: persistent songbook library + non-blocking YuE2 probe ----
  const refreshLibrary = useCallback(async () => {
    if (editOnlyMode || !window.directCut?.callMcpTool) return
    const res = await callMusicTool({ action: 'list_library' })
    if (!res.ok || !res.data) return
    const libDrafts = Array.isArray(res.data.drafts) ? (res.data.drafts as SongDraft[]) : []
    const libTracks = Array.isArray(res.data.tracks) ? (res.data.tracks as MusicTrackItem[]) : []
    if (libDrafts.length > 0) {
      setDrafts(libDrafts)
      applyDraftToEditor(libDrafts[0])
    }
    if (libTracks.length > 0) {
      setTracks(libTracks)
      setActiveTrackId((prev) => prev || libTracks[0].id)
      setInputAudioPath((prev) => prev || libTracks[0].filePath)
    }
  }, [applyDraftToEditor, callMusicTool, editOnlyMode])

  const probeStatusAndLoras = useCallback(
    async (manual = false) => {
      if (editOnlyMode || !window.directCut?.callMcpTool) return
      if (manual) setProbing(true)
      try {
        const st = await callMusicTool({ action: 'status' })
        if (!st.ok) {
          setEngineState('offline')
          return
        }
        const d = (st.data ?? {}) as Partial<Yue2StatusSnapshot> & Record<string, unknown>
        if (d.isolated === true) {
          setEngineState('isolated')
          setLoras([])
          setEnginePresetsMeta([])
          setQwenAlignerReady(false)
          return
        }
        if (typeof d.qwenAlignerReady === 'boolean') setQwenAlignerReady(d.qwenAlignerReady)
        const isConfigured =
          d.configured !== false &&
          Boolean(d.config?.installDir || d.install_dir || d.installDir || d.reachable || d.online)
        if (!isConfigured) {
          setEngineState('unconfigured')
          return
        }
        if (d.enginePaused || d.paused || d.vramPaused) setEngineState('paused')
        else if (d.reachable || d.online) setEngineState('online')
        else setEngineState('offline')

        const [lr, eng] = await Promise.all([
          callMusicTool({ action: 'list_loras' }),
          callMusicTool({ action: 'list_music_engines' })
        ])
        if (lr.ok) setLoras(parseLoraList(lr.data))
        if (eng.ok && Array.isArray(eng.data?.presets)) {
          setEnginePresetsMeta(eng.data.presets as MusicEnginePresetMeta[])
        }
        if (eng.ok && Array.isArray(eng.data?.profiles)) {
          const qwenProf = (eng.data.profiles as Array<Record<string, unknown>>).find(
            (p) => p.engine === 'qwen3_forced_aligner' || p.model === 'qwen3-align-06b-q8'
          )
          if (qwenProf && typeof qwenProf.ready === 'boolean') {
            setQwenAlignerReady(qwenProf.ready)
          }
        }
      } finally {
        if (manual) setProbing(false)
      }
    },
    [callMusicTool, editOnlyMode]
  )

  useEffect(() => {
    if (editOnlyMode || didInitRef.current) return
    didInitRef.current = true
    void refreshLibrary()
    void probeStatusAndLoras(false)
  }, [editOnlyMode, probeStatusAndLoras, refreshLibrary])

  // ---- Auto-save active draft (debounced 700ms) ----
  const buildCurrentDraft = useCallback((): SongDraft => {
    const existing = drafts.find((d) => d.id === activeDraftId)
    const now = Date.now()
    return {
      id: activeDraftId,
      title: songTitle.trim() || t('musicNewDraftTitle'),
      stylePrompt,
      styleTags: existing?.styleTags ?? [],
      language,
      bpm,
      keySignature,
      chordPresetId,
      mode,
      durationSec,
      lyrics,
      abcScore: abcText,
      referenceAudioPath: inputAudioPath || undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
  }, [
    abcText,
    activeDraftId,
    bpm,
    chordPresetId,
    drafts,
    durationSec,
    inputAudioPath,
    keySignature,
    language,
    lyrics,
    mode,
    songTitle,
    stylePrompt,
    t
  ])

  const persistDraftNow = useCallback(
    (draft: SongDraft) => {
      setDrafts((prev) => {
        const idx = prev.findIndex((d) => d.id === draft.id)
        if (idx < 0) return [draft, ...prev]
        const next = [...prev]
        next[idx] = draft
        return next
      })
      if (!editOnlyMode && window.directCut?.callMcpTool) {
        void callMusicTool({ action: 'save_library_item', item_kind: 'draft', item_id: draft.id, item_payload: draft })
      }
    },
    [callMusicTool, editOnlyMode]
  )

  useEffect(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      persistDraftNow(buildCurrentDraft())
    }, 700)
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    }
  }, [songTitle, stylePrompt, bpm, keySignature, chordPresetId, mode, durationSec, lyrics, abcText])

  // ---- Decode fine-bar waveform whenever active track changes ----
  useEffect(() => {
    const filePath = activeTrack?.filePath || inputAudioPath
    if (!filePath) {
      setWaveformPeaks(generateGentlePlaceholderPeaks(activeDraftId || 'seed', 64))
      return
    }
    let alive = true
    setWaveformPeaks(generateGentlePlaceholderPeaks(filePath, 64))
    const url = toStudioMediaUrl(filePath)
    void decodeMediaWaveformPeaks(url, 64).then((decoded) => {
      if (!alive || !decoded) return
      setWaveformPeaks(decoded.peaks)
      if (decoded.durationSec > 0) setAudioDuration(decoded.durationSec)
    })
    return () => {
      alive = false
    }
  }, [activeDraftId, activeTrack?.filePath, inputAudioPath])

  // ---- Sync multi-stem HTMLAudio volumes on M/S/Gain changes ----
  useEffect(() => {
    const all = Object.values(stemMixer)
    for (const [kind, el] of stemAudiosRef.current.entries()) {
      const ch = stemMixer[kind]
      if (!ch) continue
      el.volume = Math.min(1, computeEffectiveStemGain(ch, all))
    }
  }, [stemMixer])

  // Clean up stem audio elements on unmount
  useEffect(() => {
    return () => {
      for (const el of stemAudiosRef.current.values()) {
        el.pause()
        el.src = ''
      }
      stemAudiosRef.current.clear()
    }
  }, [])

  const syncStemAudios = useCallback(
    (play: boolean, seekTo?: number) => {
      if (stemResults.length === 0) return
      const all = Object.values(stemMixer)
      for (const row of stemResults) {
        const key = row.kind.toLowerCase()
        let el = stemAudiosRef.current.get(key)
        const targetSrc = toStudioMediaUrl(row.path)
        if (!el) {
          el = new Audio(targetSrc)
          el.preload = 'auto'
          stemAudiosRef.current.set(key, el)
        } else if (el.src !== targetSrc) {
          el.src = targetSrc
        }
        const ch = stemMixer[key] ?? { id: key, muted: false, solo: false, gain: 1.0 }
        el.volume = Math.min(1, computeEffectiveStemGain(ch, all))
        if (seekTo !== undefined && Number.isFinite(seekTo)) {
          try {
            el.currentTime = Math.max(0, seekTo)
          } catch {
            // ignore before metadata loaded
          }
        }
        if (play) void el.play().catch(() => undefined)
        else el.pause()
      }
    },
    [stemMixer, stemResults]
  )

  const handleTogglePlay = useCallback(() => {
    const audio = audioRef.current
    const targetPath = activeTrack?.filePath || inputAudioPath
    if (!audio || !targetPath) {
      // Audition chord progression if no audio file is loaded yet
      auditionChordProgression(resolveChordSymbols(keySignature, chordPresetId), bpm, 'epiano')
      return
    }
    const desiredSrc = toStudioMediaUrl(targetPath)
    if (!audio.src || audio.getAttribute('data-path') !== targetPath) {
      audio.src = desiredSrc
      audio.setAttribute('data-path', targetPath)
    }
    const useStemMix = drawerOpen && drawerTab === 'stems' && stemResults.length >= 2
    if (isPlaying) {
      audio.pause()
      syncStemAudios(false)
      setIsPlaying(false)
    } else {
      audio.muted = useStemMix
      void audio
        .play()
        .then(() => {
          setIsPlaying(true)
          if (useStemMix) syncStemAudios(true, audio.currentTime)
        })
        .catch(() => {
          setIsPlaying(false)
        })
    }
  }, [activeTrack?.filePath, bpm, chordPresetId, drawerOpen, drawerTab, inputAudioPath, isPlaying, keySignature, stemResults.length, syncStemAudios])

  const handleSeek = useCallback(
    (sec: number) => {
      const dur = audioDuration || activeTrack?.durationSec || durationSec || 120
      const clamped = Math.max(0, Math.min(dur, sec))
      setCurrentTime(clamped)
      if (audioRef.current && audioRef.current.src) {
        audioRef.current.currentTime = clamped
      }
      if (isPlaying) syncStemAudios(true, clamped)
    },
    [activeTrack?.durationSec, audioDuration, durationSec, isPlaying, syncStemAudios]
  )

  const handleSeekDelta = useCallback(
    (delta: number) => {
      handleSeek(currentTime + delta)
    },
    [currentTime, handleSeek]
  )

  const handleCycleAbLoop = useCallback(() => {
    if (abLoop.a === null) {
      setAbLoop({ a: currentTime, b: null })
      onNotify(t('musicAbLoopSetA', { time: fmtShortTime(currentTime) }), false)
    } else if (abLoop.b === null) {
      const a = Math.min(abLoop.a, currentTime)
      const b = Math.max(abLoop.a + 1, currentTime)
      setAbLoop({ a, b })
      onNotify(t('musicAbLoopSetB', { a: fmtShortTime(a), b: fmtShortTime(b) }), false)
    } else {
      setAbLoop({ a: null, b: null })
      onNotify(t('musicAbLoopCleared'), false)
    }
  }, [abLoop, currentTime, onNotify, t])

  const formatFriendlyMusicError = useCallback(
    (rawMsg?: string): string => {
      const raw = (rawMsg || '').trim()
      if (!raw) return tRef.current('commonFailed')
      if (/local music engine is busy/i.test(raw)) {
        return tRef.current('musicErrEngineBusy')
      }
      const jsonIdx = raw.indexOf('{')
      if (jsonIdx >= 0) {
        try {
          const parsed = JSON.parse(raw.slice(jsonIdx)) as Record<string, unknown>
          const inner =
            (typeof parsed.message === 'string' && parsed.message.trim()) ||
            (typeof parsed.error === 'string' && parsed.error.trim()) ||
            ''
          if (inner) {
            if (/local music engine is busy/i.test(inner)) return tRef.current('musicErrEngineBusy')
            const prefix = raw.slice(0, jsonIdx).replace(/:\s*$/, '').trim()
            return prefix ? `${prefix}: ${inner}` : inner
          }
        } catch {
          // fall through to clean truncation
        }
      }
      return raw.length > 180 ? `${raw.slice(0, 177)}...` : raw
    },
    []
  )

  // ---- Generic busy-guarded MCP action runner ----
  const runMusicAction = useCallback(
    async (
      key: string,
      args: Record<string, unknown>,
      onSuccess?: (data: Record<string, unknown> | null, updatedRoomJson?: string) => void
    ) => {
      if (busyAction) return
      setBusyAction(key)
      setFeedback(null)
      try {
        const res = await callMusicTool(args)
        if (!res.ok) {
          const msg = formatFriendlyMusicError(res.error)
          setFeedback({ text: msg, isError: true })
          return
        }
        onSuccess?.(res.data, res.updatedRoomJson)
      } finally {
        setBusyAction(null)
      }
    },
    [busyAction, callMusicTool, formatFriendlyMusicError]
  )

  // ---- Songbook draft CRUD ----
  const handleCreateNewDraft = () => {
    const now = Date.now()
    const fresh: SongDraft = {
      id: `draft_${now.toString(36)}`,
      title: t('musicNewDraftTitle'),
      stylePrompt: '',
      styleTags: [],
      language,
      bpm: 92,
      keySignature: 'C Major',
      chordPresetId: '1645',
      mode: 'song',
      durationSec: 120,
      lyrics: '[Verse 1]\n\n[Chorus]\n',
      createdAt: now,
      updatedAt: now
    }
    persistDraftNow(fresh)
    applyDraftToEditor(fresh)
    setFocusedLoc({ sectionIdx: 0, lineIdx: 0 })
  }

  const handleDeleteDraft = (draftId: string) => {
    if (drafts.length <= 1) return
    const remaining = drafts.filter((d) => d.id !== draftId)
    setDrafts(remaining)
    if (activeDraftId === draftId && remaining[0]) {
      applyDraftToEditor(remaining[0])
    }
    if (!editOnlyMode && window.directCut?.callMcpTool) {
      void callMusicTool({ action: 'delete_library_item', item_kind: 'draft', item_id: draftId })
    }
  }

  // ---- Poetic Canvas Section/Line Editing ----
  const sectionDisplayLabel = (sec: SongSection): string => {
    switch (sec.kind) {
      case 'intro':
        return t('musicSecIntro')
      case 'verse':
        return t('musicSecVerse')
      case 'pre-chorus':
        return t('musicSecPreChorus')
      case 'chorus':
        return t('musicSecChorus')
      case 'bridge':
        return t('musicSecBridge')
      case 'interlude':
        return t('musicSecInterlude')
      case 'outro':
        return t('musicSecOutro')
      default:
        return sec.label.toUpperCase()
    }
  }

  const getDisplayLinesForSection = (sec: SongSection, sIdx: number): string[] => {
    const base = sec.lines.length > 0 ? [...sec.lines] : ['']
    if (extraEmptyLine && extraEmptyLine.sectionIdx === sIdx) {
      const idx = Math.max(0, Math.min(base.length, extraEmptyLine.lineIdx))
      base.splice(idx, 0, '')
    }
    return base
  }

  const updateSections = (mutator: (draftSections: SongSection[]) => SongSection[]) => {
    const cloned = sections.map((s) => ({ ...s, lines: [...s.lines] }))
    const updated = mutator(cloned)
    setLyrics(serializeSectionsToLyrics(updated))
  }

  const handleLineChange = (sIdx: number, lIdx: number, val: string) => {
    const curLines = getDisplayLinesForSection(sections[sIdx] ?? { id: '', kind: 'verse', label: '', energy: 2, lines: [] }, sIdx)
    curLines[lIdx] = val
    setExtraEmptyLine(null)
    updateSections((list) => {
      if (!list[sIdx]) return list
      list[sIdx].lines = curLines
      return list
    })
  }

  const handleLineKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, sIdx: number, lIdx: number) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      setExtraEmptyLine({ sectionIdx: sIdx, lineIdx: lIdx + 1 })
      setFocusedLoc({ sectionIdx: sIdx, lineIdx: lIdx + 1 })
    } else if (e.key === 'Backspace' && e.currentTarget.value === '') {
      if (extraEmptyLine && extraEmptyLine.sectionIdx === sIdx && extraEmptyLine.lineIdx === lIdx) {
        e.preventDefault()
        setExtraEmptyLine(null)
        setFocusedLoc({ sectionIdx: sIdx, lineIdx: Math.max(0, lIdx - 1) })
      } else if ((sections[sIdx]?.lines.length ?? 0) > 1) {
        e.preventDefault()
        updateSections((list) => {
          if (!list[sIdx]) return list
          list[sIdx].lines.splice(lIdx, 1)
          return list
        })
        setFocusedLoc({ sectionIdx: sIdx, lineIdx: Math.max(0, lIdx - 1) })
      }
    }
  }

  const handleAddSection = (kind: SongSectionKind, label: string) => {
    updateSections((list) => [
      ...list,
      {
        id: `sec_${Date.now().toString(36)}`,
        kind,
        label,
        energy: kind === 'chorus' ? 4 : 3,
        lines: ['']
      }
    ])
  }

  // ---- AI Songwriting (Full draft / Rewrite line / Polish rhyme / Expand chorus) ----
  const handleAiWriteSong = (
    writeMode: 'draft_song' | 'rewrite_section' | 'polish_rhyme' | 'expand_chorus',
    sectionTarget?: { sectionIdx: number; lineIdx: number }
  ) => {
    const targetSec = sectionTarget ? sections[sectionTarget.sectionIdx] : undefined
    const targetLineText =
      sectionTarget && targetSec ? targetSec.lines[sectionTarget.lineIdx] || '' : ''
    void runMusicAction(
      'write_song',
      {
        action: 'write_song',
        write_mode: writeMode === 'expand_chorus' ? 'continue_section' : writeMode,
        inspiration: inspirationPrompt.trim() || stylePrompt.trim() || songTitle.trim() || 'sunlit acoustic indie ballad',
        title: songTitle.trim() || undefined,
        language,
        style: stylePrompt.trim() || undefined,
        lyrics,
        target_line: targetLineText || undefined,
        bpm,
        keyscale: keySignature,
        chord_preset_id: chordPresetId
      },
      (data) => {
        if (!data) return
        const nextTitle = extractString(data, ['title'])
        const nextLyrics = extractString(data, ['lyrics'])
        const nextStyle = extractString(data, ['stylePrompt', 'style_prompt'])
        const nextBpm = extractNumber(data, ['bpm'])
        const nextKey = extractString(data, ['keySignature', 'key_signature'])
        const nextChord = extractString(data, ['chordPresetId', 'chord_preset_id'])
        if (writeMode === 'draft_song' && nextTitle) setSongTitle(nextTitle)
        if (nextLyrics) setLyrics(nextLyrics)
        if (writeMode === 'draft_song' && nextStyle) setStylePrompt(nextStyle)
        if (writeMode === 'draft_song' && nextBpm) setBpm(nextBpm)
        if (writeMode === 'draft_song' && nextKey) setKeySignature(nextKey)
        if (writeMode === 'draft_song' && nextChord) setChordPresetId(nextChord)
        const msg = writeMode === 'draft_song' ? t('musicAiDraftSuccess') : t('musicAiPolishSuccess')
        setFeedback({ text: msg, isError: false })
        onNotify(msg, false)
      }
    )
  }

  const handleApplyInspirationPreset = (preset: StyleInspirationPreset) => {
    setActiveInspirationId(preset.id)
    setStylePrompt(preset.stylePrompt)
    setBpm(preset.bpm)
    setKeySignature(`${preset.keyRoot} Major`)
    setChordPresetId(preset.chordPresetId)
    setMode(preset.instrumental ? 'instrumental' : 'song')
  }

  // ---- Audio Generation & Engine Recipe Management ----
  const handleSelectPreset = (nextId: MusicEnginePresetId) => {
    setEnginePreset(nextId)
    setPendingInstall(null)
    if (nextId === 'ace_compose_yue2_render') {
      setAceBackend('acemusic-cpp')
      setAceVariant('bf16')
    } else if (nextId === 'ace_flash') {
      setAceBackend('hotstep')
      setAceVariant('q8_0')
      setLoopDepth(3)
    }
  }

  const handleRequestInstallRecipe = (override?: { engine: string; model: string }) => {
    const meta = enginePresetsMeta.find((m) => m.id === enginePreset)
    const fallback = PRESET_DEFAULT_ENGINE[enginePreset]
    const targetEngine = override?.engine || meta?.recommendedEngine || fallback.engine
    const targetModel = override?.model || meta?.recommendedModel || fallback.model
    void runMusicAction(
      'install_recipe_check',
      {
        action: 'install_music_recipe',
        recipe_engine: targetEngine,
        recipe_model: targetModel,
        confirm_install: false
      },
      (data) => {
        const res = (data ?? {}) as Partial<MusicInstallRecipeResult>
        if (res.status === 'ALREADY_READY') {
          if (targetEngine === 'qwen3_forced_aligner') setQwenAlignerReady(true)
          setFeedback({ text: t('musicPresetReady'), isError: false })
          return
        }
        setComposerOpen(true)
        setPendingInstall({
          engine: res.engine || targetEngine,
          model: res.model || targetModel,
          missingGb: res.missingGb,
          licenseUrl: res.licenseUrl
        })
      }
    )
  }

  const handleConfirmInstallRecipe = () => {
    if (!pendingInstall) return
    const { engine, model } = pendingInstall
    void runMusicAction(
      'install_recipe_confirm',
      {
        action: 'install_music_recipe',
        recipe_engine: engine,
        recipe_model: model,
        confirm_install: true
      },
      () => {
        setPendingInstall(null)
        const msg = t('musicInstallStartedToast')
        setFeedback({ text: msg, isError: false })
        onNotify(msg, false)
        if (engine === 'qwen3_forced_aligner') void probeStatusAndLoras(false)
      }
    )
  }

  const handleCreateSong = (overrideAbc?: string) => {
    if (mode !== 'instrumental' && !lyrics.trim()) {
      const msg = t('musicErrNeedLyrics')
      setFeedback({ text: msg, isError: true })
      onNotify(msg, true)
      return
    }
    const args: Record<string, unknown> = {
      action: 'create_song',
      engine_preset: enginePreset,
      title: songTitle.trim() || undefined,
      style: stylePrompt.trim() || undefined,
      style_spec: {
        language: mode === 'instrumental' ? 'none' : language,
        genre: stylePrompt.trim() || 'indie pop',
        vocal: mode === 'instrumental' ? 'instrumental' : 'warm expressive vocal',
        instruments: stylePrompt.trim() || 'acoustic guitar, piano',
        mood: 'cinematic, natural',
        bpm
      },
      lyrics: mode === 'instrumental' ? '' : lyrics,
      instrumental: mode === 'instrumental',
      harmony: harmonyGuard ? { strength: 8, follow_lyrics: true, section_strength: 6, outside_bonus: 2 } : false,
      lora: selectedLora || undefined,
      duration_sec: Math.max(15, Math.min(360, durationSec)),
      target_lufs: -14,
      sample_rate: 48000,
      import_to_timeline: autoImportTimeline,
      add_to_timeline: autoImportTimeline,
      ...(overrideAbc ? { abc: overrideAbc } : {}),
      ...(enginePreset === 'ace_compose_yue2_render' || enginePreset === 'ace_flash'
        ? { ace_backend: aceBackend, ace_variant: aceVariant, loop_depth: loopDepth }
        : {}),
      ...(enginePreset === 'minimax_music3' ? { synth_batch_size: batchSize } : {}),
      ...(enginePreset === 'acestep_1_5' ? { acestep_mode: acestepMode } : {}),
      ...(mode === 'cover' && inputAudioPath.trim() ? { input_path: inputAudioPath.trim() } : {})
    }
    void runMusicAction('create_song', args, (data, roomJson) => {
      const composed = extractString(data ?? {}, ['composedAbc', 'composed_abc'])
      if (composed) {
        setAbcText(composed)
        onNotify(t('musicComboSyncedAbcToast'), false)
      }
      const outPath = extractString(data ?? {}, ['wavPath', 'output_path', 'master_path', 'audio_path', 'path'])
      if (outPath) {
        setInputAudioPath(outPath)
        const [hueA, hueB] = pickPalettePair(outPath)
        const newTrack: MusicTrackItem = {
          id: `trk_${Date.now().toString(36)}`,
          draftId: activeDraftId,
          title: songTitle.trim() || t('musicNewDraftTitle'),
          filePath: outPath,
          engineLabel: enginePreset,
          styleSummary: stylePrompt.trim(),
          bpm,
          keySignature,
          durationSec,
          sampleRate: 48000,
          lufs: -14,
          starred: false,
          coverHueA: hueA,
          coverHueB: hueB,
          createdAt: Date.now()
        }
        setTracks((prev) => prependMusicTrack(prev, newTrack))
        setActiveTrackId(newTrack.id)
      }
      const msg = outPath ? `${t('musicSongCreatedToast')}: ${outPath}` : t('musicSongCreatedToast')
      setFeedback({ text: msg, isError: false })
      setComposerOpen(false)
      if (roomJson && onApplyRoomJson) onApplyRoomJson(roomJson, msg)
      else onNotify(msg, false)
      void onRefreshState?.()
    })
  }

  const handleImportLocalAudio = async () => {
    const picker = window.directCut?.openImportDialog
    if (!picker) return
    const paths = await picker()
    const audioPath = (paths || []).find((p) => /\.(wav|mp3|flac|m4a|ogg|aac)$/i.test(p))
    if (!audioPath) return
    const baseName = audioPath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || t('musicNewDraftTitle')
    const [hueA, hueB] = pickPalettePair(audioPath)
    const item: MusicTrackItem = {
      id: `trk_${Date.now().toString(36)}`,
      draftId: activeDraftId,
      title: baseName,
      filePath: audioPath,
      engineLabel: 'Local',
      styleSummary: '48kHz Audio',
      bpm,
      keySignature,
      durationSec: 0,
      starred: false,
      coverHueA: hueA,
      coverHueB: hueB,
      createdAt: Date.now()
    }
    setTracks((prev) => prependMusicTrack(prev, item))
    setActiveTrackId(item.id)
    setInputAudioPath(audioPath)
    if (!editOnlyMode && window.directCut?.callMcpTool) {
      void callMusicTool({ action: 'save_library_item', item_kind: 'track', item_id: item.id, item_payload: item })
    }
    onNotify(t('musicLocalAudioImported'), false)
  }

  const handleToggleStar = (track: MusicTrackItem) => {
    const updated: MusicTrackItem = { ...track, starred: !track.starred }
    setTracks((prev) => prev.map((x) => (x.id === track.id ? updated : x)))
    if (!editOnlyMode && window.directCut?.callMcpTool) {
      void callMusicTool({ action: 'save_library_item', item_kind: 'track', item_id: updated.id, item_payload: updated })
    }
  }

  const handlePushTrackToTimeline = async () => {
    const targetPath = activeTrack?.filePath || inputAudioPath.trim()
    if (!targetPath) {
      onNotify(t('musicPushTimelineNeedTrack'), true)
      return
    }
    if (onImportAudioToTimeline) {
      await onImportAudioToTimeline(targetPath)
      onNotify(t('musicPushTimelineSuccess'), false)
      return
    }
    onNotify(t('musicPushTimelineSuccess'), false)
  }

  // ---- Post Drawer Handlers: Stems / ABC / Karaoke / MV ----
  const handleSplitStems = (engine: 'bsroformer' | 'htdemucs_6stems') => {
    if (!inputAudioPath.trim()) {
      onNotify(t('musicErrNeedAudio'), true)
      return
    }
    void runMusicAction(
      `split_${engine}`,
      {
        action: 'split_stems',
        input_path: inputAudioPath.trim(),
        stem_engine: engine,
        export_6stems: engine === 'htdemucs_6stems',
        import_to_timeline: false
      },
      (data) => {
        setStemResults(parseStemResults(data))
        onNotify(t('musicActionOk'), false)
      }
    )
  }

  const handleRestoreAudio = () => {
    if (!inputAudioPath.trim()) {
      onNotify(t('musicErrNeedAudio'), true)
      return
    }
    void runMusicAction(
      'restore_audio',
      { action: 'restore_audio', input_path: inputAudioPath.trim(), sample_rate: 48000 },
      (data) => {
        const parsed = parseStemResults(data)
        if (parsed.length > 0) setStemResults((prev) => [...parsed, ...prev])
        onNotify(t('musicActionOk'), false)
      }
    )
  }

  const handlePushStemsToTimeline = () => {
    if (!inputAudioPath.trim()) {
      onNotify(t('musicErrNeedAudio'), true)
      return
    }
    void runMusicAction(
      'push_stems',
      {
        action: 'split_stems',
        input_path: inputAudioPath.trim(),
        stem_engine: stemResults.length > 2 ? 'htdemucs_6stems' : 'bsroformer',
        export_6stems: stemResults.length > 2,
        import_to_timeline: true,
        add_to_timeline: true
      },
      (_data, roomJson) => {
        const msg = t('musicStemsPushedToast')
        if (roomJson && onApplyRoomJson) onApplyRoomJson(roomJson, msg)
        else onNotify(msg, false)
        void onRefreshState?.()
      }
    )
  }

  const handleSliceVocalsForShots = () => {
    const vocalStem = stemResults.find((x) => x.kind.toLowerCase().includes('vocal'))
    const vocalPath = vocalStem?.path || inputAudioPath.trim()
    if (!vocalPath) {
      onNotify(t('musicErrNeedAudio'), true)
      return
    }
    void runMusicAction(
      'slice_vocals',
      {
        action: 'slice_vocals_for_shots',
        vocal_path: vocalPath,
        input_path: inputAudioPath.trim() || vocalPath,
        shot_ids: shots.map((s) => s.id),
        bind_to_shots: true
      },
      (_data, roomJson) => {
        const msg = t('musicSliceVocalsDone')
        if (roomJson && onApplyRoomJson) onApplyRoomJson(roomJson, msg)
        else onNotify(msg, false)
        void onRefreshState?.()
      }
    )
  }

  const handleComposeScore = () => {
    void runMusicAction(
      'compose_score',
      {
        action: 'compose_score',
        title: songTitle.trim() || undefined,
        style: stylePrompt.trim() || undefined,
        lyrics: mode === 'instrumental' ? '' : lyrics,
        instrumental: mode === 'instrumental',
        harmony: harmonyGuard ? { strength: 8, follow_lyrics: true, section_strength: 6, outside_bonus: 2 } : false
      },
      (data) => {
        const next = extractString(data ?? {}, ['abc', 'score', 'result'])
        if (next) setAbcText(next)
        const m = parseAbcMetrics(data)
        if (m) setAbcMetrics(m)
        onNotify(t('musicActionOk'), false)
      }
    )
  }

  const handleTranscribeScore = () => {
    if (!inputAudioPath.trim()) {
      onNotify(t('musicErrNeedAudio'), true)
      return
    }
    void runMusicAction('transcribe_score', { action: 'transcribe_score', input_path: inputAudioPath.trim() }, (data) => {
      const next = extractString(data ?? {}, ['abc', 'score', 'result'])
      if (next) setAbcText(next)
      const m = parseAbcMetrics(data)
      if (m) setAbcMetrics(m)
      onNotify(t('musicActionOk'), false)
    })
  }

  const handleInspectAbc = () => {
    if (!abcText.trim()) {
      onNotify(t('musicErrNeedAbc'), true)
      return
    }
    void runMusicAction('abc_inspect', { action: 'abc_inspect', abc: abcText }, (data) => {
      setAbcMetrics(parseAbcMetrics(data))
      onNotify(t('musicActionOk'), false)
    })
  }

  const handleInstrumentalizeAbc = () => {
    if (!abcText.trim()) {
      onNotify(t('musicErrNeedAbc'), true)
      return
    }
    void runMusicAction('abc_instrumentalize', { action: 'abc_instrumentalize', abc: abcText }, (data) => {
      const next = extractString(data ?? {}, ['abc', 'abc_after', 'score', 'result'])
      if (next) setAbcText(next)
      setAbcMetrics(parseAbcMetrics(data) ?? abcMetrics)
      onNotify(t('musicActionOk'), false)
    })
  }

  const handleStripAbcChords = () => {
    if (!abcText.trim()) {
      onNotify(t('musicErrNeedAbc'), true)
      return
    }
    void runMusicAction('abc_strip_chords', { action: 'abc_strip_chords', abc: abcText }, (data) => {
      const next = extractString(data ?? {}, ['abc', 'abc_after', 'score', 'result'])
      if (next) setAbcText(next)
      onNotify(t('musicActionOk'), false)
    })
  }

  const handleAlignKaraoke = () => {
    const vocalStem = stemResults.find((x) => x.kind.toLowerCase().includes('vocal'))
    const targetAudio = vocalStem?.path || inputAudioPath.trim()
    if (!targetAudio) {
      onNotify(t('musicErrNeedAudio'), true)
      return
    }
    void runMusicAction(
      'align_karaoke',
      {
        action: 'align_karaoke_to_captions',
        vocal_path: targetAudio,
        input_path: targetAudio,
        lyrics,
        language: karaokeLang,
        align_engine: karaokeEngine,
        vad_snap: karaokeVadSnap,
        apply_captions: true,
        import_to_timeline: true
      },
      (data, roomJson) => {
        setKaraokeCues(parseCueList(data))
        if (data && typeof data.qwenReady === 'boolean') setQwenAlignerReady(data.qwenReady)
        const vr = data?.vadReport && typeof data.vadReport === 'object' ? (data.vadReport as Record<string, unknown>) : null
        if (vr && vr.applied === true) {
          const silBefore = typeof vr.silenceCharsBefore === 'number' ? vr.silenceCharsBefore : 0
          const silAfter = typeof vr.silenceCharsAfter === 'number' ? vr.silenceCharsAfter : 0
          setKaraokeVadSummary({
            engine: typeof data?.alignEngineUsed === 'string' ? data.alignEngineUsed : karaokeEngine,
            repaired: typeof vr.repairedLines === 'number' ? vr.repairedLines : 0,
            silCleared: Math.max(0, silBefore - silAfter),
            maxShift: typeof vr.maxShiftSec === 'number' ? vr.maxShiftSec : 0
          })
        } else {
          setKaraokeVadSummary(null)
        }
        const msg = t('musicActionOk')
        if (roomJson && onApplyRoomJson) onApplyRoomJson(roomJson, msg)
        else onNotify(msg, false)
        void onRefreshState?.()
      }
    )
  }

  // ---- Record-Grade MV 6-Step Handlers ----
  const callMvTool = async (args: Record<string, unknown>, onDone: (data: unknown) => void) => {
    const fn = window.directCut?.callMcpTool
    if (!fn) {
      onNotify(t('musicErrNoBridge'), true)
      return
    }
    setMvBusy(true)
    try {
      const res = await fn('build_mv_pipeline', args)
      if (res?.ok) onDone(res.data)
      else onNotify(res?.error || t('commonFailed'), true)
    } finally {
      setMvBusy(false)
    }
  }

  const handleRenderRegional = async (): Promise<void> => {
    setBusyAction('regional')
    try {
      const history = await window.directStudio.callTool<{ historySchedule?: Record<string, unknown> }>('manage_history_film', { action: 'status' })
      const schedule = history.data?.historySchedule
      const scheduledScenes = Array.isArray(schedule?.scenes) ? schedule.scenes as RegionalSceneInput[] : []
      const scheduledDuration = Number(schedule?.totalDurationSec || 0)
      const scenes = scheduledScenes.length > 0 && Math.abs(scheduledDuration - regionalDuration) < 0.001
        ? scheduledScenes
        : [{ id: 'regional-silence', kind: 'silence' as const, startSec: 0, endSec: regionalDuration, speechStartSec: 0, speechEndSec: 0, melodyStartSec: 0 }]
      const result = await callMusicTool({
        action: 'render_regional_score', culture: regionalCulture,
        target_duration_sec: regionalDuration, scenes
      })
      const data = result.data as { ok?: boolean; outputPath?: string; eventCount?: number; peak?: number; durationSec?: number; engineLabel?: string; track?: MusicTrackItem } | undefined
      if (!result.ok || data?.ok === false || !data?.outputPath) {
        onNotify(result.error || t('historyActionFailed'), true)
        return
      }
      setRegionalResult({
        outputPath: data.outputPath, eventCount: Number(data.eventCount || 0),
        peak: Number(data.peak || 0), durationSec: Number(data.durationSec || regionalDuration),
        engineLabel: data.engineLabel
      })
      const track = data.track
      if (track && typeof track.id === 'string' && track.id && typeof track.filePath === 'string' && track.filePath) {
        setTracks((prev) => prependMusicTrack(prev, track))
        setActiveTrackId((prev) => prev || track.id)
        setInputAudioPath((prev) => prev || track.filePath)
      } else {
        await refreshLibrary()
      }
      onNotify(t('musicRegionalDone'))
    } catch (error) {
      onNotify(error instanceof Error ? error.message : String(error), true)
    } finally {
      setBusyAction(null)
    }
  }

  const openRegionalDrawer = (): void => {
    openDrawerTo('regional')
    void window.directStudio.callTool<{ historySchedule?: Record<string, unknown> }>('manage_history_film', { action: 'status' }).then((result) => {
      const schedule = result.data?.historySchedule
      if (!schedule || !Array.isArray(schedule.scenes) || schedule.scenes.length === 0) return
      const duration = Number(schedule.totalDurationSec || 0)
      if (duration >= 1 && duration <= 600) setRegionalDuration(duration)
      const culture = schedule.musicCulture
      if (culture === 'jawa' || culture === 'sunda' || culture === 'minang') setRegionalCulture(culture)
    }).catch(() => {})
  }

  const openDrawerTo = (tab: MusicDrawerTab) => {
    setDrawerTab(tab)
    setDrawerOpen(true)
    setComposerOpen(false)
  }

  const statusText = probing
    ? t('musicStatusChecking')
    : engineState === 'online'
      ? t('musicStatusOnline')
      : engineState === 'paused'
        ? t('musicStatusPaused')
        : engineState === 'isolated'
          ? t('musicStatusIsolated')
          : engineState === 'offline'
            ? t('musicStatusOffline')
            : t('musicStatusUnconfigured')

  const statusClass =
    engineState === 'online'
      ? 'is-online'
      : engineState === 'paused'
        ? 'is-paused'
        : engineState === 'offline'
          ? 'is-offline'
          : ''

  const effectiveDuration = audioDuration || activeTrack?.durationSec || durationSec || 120
  const currentProgress = effectiveDuration > 0 ? Math.max(0, Math.min(1, currentTime / effectiveDuration)) : 0

  return (
    <div className="ms-root" data-testid="view-music-studio">
      {/* Hidden native HTML5 audio element driving real playback & A-B loop */}
      <audio
        ref={audioRef}
        preload="metadata"
        onTimeUpdate={(e) => {
          const cur = e.currentTarget.currentTime
          if (abLoop.a !== null && abLoop.b !== null && cur >= abLoop.b) {
            e.currentTarget.currentTime = abLoop.a
            setCurrentTime(abLoop.a)
            if (isPlaying) syncStemAudios(true, abLoop.a)
            return
          }
          setCurrentTime(cur)
        }}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setAudioDuration(e.currentTarget.duration)
          }
        }}
        onEnded={() => {
          setIsPlaying(false)
          syncStemAudios(false)
        }}
      />

      <SoundTaskTabs
        lang={language}
        active="music"
        onChange={(task) => {
          if (task === 'voice') onOpenVoiceStudio?.()
        }}
        onOpenStems={() => openDrawerTo('stems')}
        stemsActive={drawerOpen && drawerTab === 'stems'}
      />

      {/* Minimalist 44px Top Bar */}
      <header className="ms-topbar" data-testid="music-studio-topbar">
        <div className="ms-topbar-left">
          <div className="ms-breadcrumb">
            <span className="ms-breadcrumb-root">{t('musicBreadcrumbRoot')}</span>
            <span className="ms-breadcrumb-sep" aria-hidden="true">/</span>
            <span className="ms-breadcrumb-title" title={songTitle}>
              {songTitle || t('musicNewDraftTitle')}
            </span>
          </div>
          <span className="ms-vsep" aria-hidden="true" />
          <button
            type="button"
            className={`ms-status-pill ${statusClass}`}
            data-testid="music-status-badge"
            title={t('musicBtnProbe')}
            onClick={() => void probeStatusAndLoras(true)}
          >
            <span className="ms-status-dot" aria-hidden="true" />
            <span>{statusText}</span>
          </button>
        </div>

        <div className="ms-topbar-right">
          <button
            type="button"
            className={`ms-nav-btn ${drawerOpen && drawerTab === 'stems' ? 'active' : ''}`}
            data-testid="music-top-stems-btn"
            onClick={() => openDrawerTo('stems')}
          >
            {t('musicNavStems')}
          </button>
          <button
            type="button"
            className={`ms-nav-btn ${drawerOpen && drawerTab === 'score' ? 'active' : ''}`}
            data-testid="music-top-score-btn"
            onClick={() => openDrawerTo('score')}
          >
            {t('musicNavScore')}
          </button>
          <button
            type="button"
            className={`ms-nav-btn ${drawerOpen && drawerTab === 'regional' ? 'active' : ''}`}
            data-testid="music-top-regional-btn"
            onClick={openRegionalDrawer}
          >
            {t('musicNavRegional')}
          </button>
          <button
            type="button"
            className={`ms-nav-btn ${drawerOpen && drawerTab === 'mv' ? 'active' : ''}`}
            data-testid="music-top-mv-btn"
            onClick={() => openDrawerTo('mv')}
          >
            {t('musicNavMv')}
          </button>
          <button
            type="button"
            className="ms-icon-btn"
            data-testid="music-btn-open-settings"
            title={t('musicBtnOpenSettings')}
            onClick={onOpenSettings}
          >
            <StudioIcon name="gear" size={14} />
          </button>
        </div>
      </header>

      {/* Main 3-Pane Literary Songbook Stage */}
      <div className="ms-main">
        {/* Left Collapsible Songbook Rail */}
        <aside
          className={`ms-songbook ${sidebarCollapsed ? 'is-collapsed' : ''}`}
          data-testid="music-songbook-rail"
        >
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1, width: '100%' }}>
            <div className="ms-sb-head">
              {!sidebarCollapsed && <span className="ms-sb-title">{t('musicSongbookHeading')}</span>}
              <button
                type="button"
                className="ms-icon-btn"
                data-testid="music-songbook-toggle-btn"
                title={t('musicSongbookToggleLabel')}
                aria-label={t('musicSongbookToggleLabel')}
                onClick={() => setSidebarCollapsed((v) => !v)}
              >
                <StudioIcon name="book" size={14} />
              </button>
            </div>

            {!sidebarCollapsed && (
              <>
                <div className="ms-sb-list" data-testid="music-draft-list">
                  {drafts.map((d) => {
                    const isActive = d.id === activeDraftId
                    const secCount = parseLyricsToSections(d.lyrics || '').length
                    return (
                      <div
                        key={d.id}
                        role="button"
                        tabIndex={0}
                        data-testid={`music-draft-item-${d.id}`}
                        className={`ms-draft-item ${isActive ? 'active' : ''}`}
                        onClick={() => applyDraftToEditor(d)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') applyDraftToEditor(d)
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="ms-draft-name">{d.title}</div>
                          <div className="ms-draft-meta">
                            {t('musicDraftSavedMeta', { count: secCount, bpm: d.bpm || 92 })}
                          </div>
                        </div>
                        {isActive ? (
                          <span className="ms-draft-dot" aria-hidden="true" />
                        ) : drafts.length > 1 ? (
                          <button
                            type="button"
                            className="ms-icon-btn"
                            aria-label={t('musicDeleteDraftLabel')}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteDraft(d.id)
                            }}
                          >
                            <StudioIcon name="trash" size={12} />
                          </button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>

                <button
                  type="button"
                  className="ms-new-draft-btn"
                  data-testid="music-new-draft-btn"
                  onClick={handleCreateNewDraft}
                >
                  <StudioIcon name="plus" size={13} />
                  <span>{t('musicNewDraftBtn')}</span>
                </button>
              </>
            )}
          </div>

          {!sidebarCollapsed && (
            <div className="ms-sb-footer">
              <button
                type="button"
                className={`ms-cover-toggle ${mode === 'cover' ? 'active' : ''}`}
                data-testid="music-cover-mode-toggle"
                onClick={() => setMode((m) => (m === 'cover' ? 'song' : 'cover'))}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <StudioIcon name="mic" size={13} />
                  <span>{t('musicCoverRefLabel')}</span>
                </span>
                <span className={`ms-switch-pill ${mode === 'cover' ? 'on' : ''}`}>
                  <span className="ms-switch-knob" />
                </span>
              </button>
            </div>
          )}
        </aside>

        {/* Center Poetic Literary Lyric Canvas + Floating Composer Dock */}
        <section
          className={`ms-center ${drawerOpen ? 'is-dimmed' : ''}`}
          data-testid="music-center-canvas"
          onClick={() => {
            if (drawerOpen) setDrawerOpen(false)
          }}
        >
          <div className="ms-ambient-glow" aria-hidden="true" />

          <div className="ms-paper-scroll">
            <div className="ms-paper-col">
              {/* Song Title & Subtle Inline Metadata */}
              <div>
                <input
                  type="text"
                  className="ms-song-title-input"
                  data-testid="music-title-input"
                  value={songTitle}
                  placeholder={t('musicSongTitlePh')}
                  onChange={(e) => setSongTitle(e.target.value)}
                />
                <div className="ms-meta-strip">
                  <span className="mono">{bpm} BPM</span>
                  <span className="ms-meta-sep">·</span>
                  <span>{keySignature}</span>
                  <span className="ms-meta-sep">·</span>
                  <span>{t('musicMetaSections', { count: lyricsAudit.sectionCount })}</span>
                  <span className="ms-meta-sep">·</span>
                  <span>{t('musicMetaSyllables', { count: lyricsAudit.totalUnits })}</span>
                  <button
                    type="button"
                    className="ms-mode-link"
                    data-testid="music-raw-lyrics-toggle"
                    onClick={() => setRawEditMode((v) => !v)}
                  >
                    {rawEditMode ? t('musicSwitchToPoetic') : t('musicSwitchToRaw')}
                  </button>
                </div>
              </div>

              {/* Lyrics Editor: Poetic Stanza Mode vs Raw Text Mode */}
              {rawEditMode ? (
                <textarea
                  className="ms-raw-lyrics-textarea"
                  data-testid="music-lyrics-input"
                  value={lyrics}
                  placeholder={t('musicLyricsPh')}
                  onChange={(e) => setLyrics(e.target.value)}
                />
              ) : (
                <div className="ms-stanza-list" data-testid="music-poetic-stanzas">
                  {sections.map((sec, sIdx) => {
                    const isChorus = sec.kind === 'chorus'
                    const isFocusedSection = focusedLoc?.sectionIdx === sIdx
                    return (
                      <div
                        key={sec.id}
                        data-testid={`music-stanza-${sIdx}`}
                        className={`ms-stanza ${isChorus ? 'is-chorus' : ''}`}
                      >
                        <div className="ms-stanza-head">
                          <span className="ms-stanza-label mono">{sectionDisplayLabel(sec)}</span>
                          {isFocusedSection && (
                            <div className="ms-ai-float-pill" data-testid="music-ai-polish-pill">
                              <StudioIcon name="spark" size={11} />
                              <button
                                type="button"
                                data-testid="music-ai-rewrite-line-btn"
                                disabled={Boolean(busyAction)}
                                onClick={() =>
                                  handleAiWriteSong('rewrite_section', focusedLoc ?? { sectionIdx: sIdx, lineIdx: 0 })
                                }
                              >
                                {t('musicLineRewriteBtn')}
                              </button>
                              <span style={{ opacity: 0.35 }}>·</span>
                              <button
                                type="button"
                                data-testid="music-ai-rhyme-btn"
                                disabled={Boolean(busyAction)}
                                onClick={() =>
                                  handleAiWriteSong('polish_rhyme', focusedLoc ?? { sectionIdx: sIdx, lineIdx: 0 })
                                }
                              >
                                {t('musicLineRhymeBtn')}
                              </button>
                              <span style={{ opacity: 0.35 }}>·</span>
                              <button
                                type="button"
                                data-testid="music-ai-expand-chorus-btn"
                                disabled={Boolean(busyAction)}
                                onClick={() =>
                                  handleAiWriteSong('expand_chorus', focusedLoc ?? { sectionIdx: sIdx, lineIdx: 0 })
                                }
                              >
                                {t('musicLineExpandBtn')}
                              </button>
                            </div>
                          )}
                        </div>

                        {getDisplayLinesForSection(sec, sIdx).map((line, lIdx) => {
                          const analysis = lineAuditMap.get(`${sIdx}:${lIdx}`)
                          const isActiveLine =
                            focusedLoc?.sectionIdx === sIdx && focusedLoc?.lineIdx === lIdx
                          const rhymeIdx = analysis?.rhymeColorIndex ?? -1
                          const rhymeColor =
                            rhymeIdx >= 0 ? RHYME_PALETTE[rhymeIdx % RHYME_PALETTE.length] : null
                          return (
                            <div
                              key={`${sec.id}-ln-${lIdx}`}
                              className={`ms-lyric-line-row ${isActiveLine ? 'is-active' : ''}`}
                            >
                              <input
                                type="text"
                                className="ms-lyric-line-input"
                                data-testid={`music-lyric-line-${sIdx}-${lIdx}`}
                                value={line}
                                placeholder={t('musicLinePlaceholder')}
                                onFocus={() => setFocusedLoc({ sectionIdx: sIdx, lineIdx: lIdx })}
                                onChange={(e) => handleLineChange(sIdx, lIdx, e.target.value)}
                                onKeyDown={(e) => handleLineKeyDown(e, sIdx, lIdx)}
                              />
                              {analysis && analysis.unitCount > 0 && (
                                <span
                                  className={`ms-lyric-rhyme-tag mono ${
                                    isFocusedSection && rhymeColor ? 'has-rhyme' : ''
                                  }`}
                                >
                                  {analysis.unitCount}
                                  {rhymeColor && (
                                    <span
                                      className="ms-rhyme-underline"
                                      style={{ background: rhymeColor }}
                                      title={t('musicRhymeGroupLabel', { group: analysis.rhymeKey })}
                                    />
                                  )}
                                </span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )
                  })}

                  {/* Discreet add-section chips at bottom of paper */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 6 }}>
                    {SECTION_QUICK_KINDS.map((sk) => {
                      const localized = sectionDisplayLabel({
                        id: sk.kind,
                        kind: sk.kind,
                        label: sk.label,
                        energy: 3,
                        lines: []
                      })
                      return (
                        <button
                          key={sk.kind}
                          type="button"
                          className="ms-chip"
                          data-testid={`music-add-sec-${sk.kind}`}
                          onClick={() => handleAddSection(sk.kind, localized)}
                        >
                          + {localized}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {feedback && (
            <div
              className={`ms-feedback-toast ${feedback.isError ? 'is-error' : ''}`}
              data-testid="music-feedback-banner"
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                className="ms-icon-btn"
                aria-label={t('commonClose')}
                onClick={() => setFeedback(null)}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          )}

          {/* Floating Bottom Glass Prompt & Generate Dock + Upward Arrangement Popover */}
          <MusicComposerPopover
            lang={language}
            open={composerOpen}
            onToggleOpen={() => setComposerOpen((v) => !v)}
            stylePrompt={stylePrompt}
            onChangeStylePrompt={setStylePrompt}
            inspirationPrompt={inspirationPrompt}
            onChangeInspirationPrompt={setInspirationPrompt}
            onAiDraftSong={() => handleAiWriteSong('draft_song')}
            onApplyInspirationPreset={handleApplyInspirationPreset}
            activeInspirationId={activeInspirationId}
            mode={mode}
            onChangeMode={setMode}
            durationSec={durationSec}
            onChangeDurationSec={setDurationSec}
            batchSize={batchSize}
            onChangeBatchSize={setBatchSize}
            bpm={bpm}
            onChangeBpm={setBpm}
            keySignature={keySignature}
            onChangeKeySignature={setKeySignature}
            chordPresetId={chordPresetId}
            onChangeChordPresetId={setChordPresetId}
            onAuditionChords={() =>
              auditionChordProgression(resolveChordSymbols(keySignature, chordPresetId), bpm, 'epiano')
            }
            enginePreset={enginePreset}
            onSelectPreset={handleSelectPreset}
            enginePresetsMeta={enginePresetsMeta}
            aceBackend={aceBackend}
            onChangeAceBackend={setAceBackend}
            aceVariant={aceVariant}
            onChangeAceVariant={setAceVariant}
            loopDepth={loopDepth}
            onChangeLoopDepth={setLoopDepth}
            acestepMode={acestepMode}
            onChangeAcestepMode={setAcestepMode}
            loras={loras}
            selectedLora={selectedLora}
            onChangeSelectedLora={setSelectedLora}
            harmonyGuard={harmonyGuard}
            onChangeHarmonyGuard={setHarmonyGuard}
            autoImportTimeline={autoImportTimeline}
            onChangeAutoImportTimeline={setAutoImportTimeline}
            pendingInstall={pendingInstall}
            onRequestInstallRecipe={() => handleRequestInstallRecipe()}
            onConfirmInstallRecipe={handleConfirmInstallRecipe}
            onCancelInstallRecipe={() => setPendingInstall(null)}
            busyAction={busyAction}
            onCreateSong={() => handleCreateSong()}
          />
        </section>

        {/* Right Sculptural Vinyl Player & Multi-Take Library Rail */}
        <MusicVinylPlayerRail
          lang={language}
          activeTrack={activeTrack}
          tracks={tracks}
          isPlaying={isPlaying}
          currentTime={currentTime}
          duration={audioDuration}
          waveformPeaks={waveformPeaks}
          abLoop={abLoop}
          karaokeLines={syncedKaraokeLines}
          fallbackTitle={songTitle || t('musicNewDraftTitle')}
          fallbackBpm={bpm}
          fallbackLyricCur={fallbackKaraokePair.cur}
          fallbackLyricNext={fallbackKaraokePair.next}
          onTogglePlay={handleTogglePlay}
          onSeek={handleSeek}
          onSeekDelta={handleSeekDelta}
          onCycleAbLoop={handleCycleAbLoop}
          onSelectTrack={(tr) => {
            setActiveTrackId(tr.id)
            setInputAudioPath(tr.filePath)
            setCurrentTime(0)
            setIsPlaying(false)
            if (audioRef.current) {
              audioRef.current.pause()
              audioRef.current.src = toStudioMediaUrl(tr.filePath)
              audioRef.current.setAttribute('data-path', tr.filePath)
            }
          }}
          onToggleStar={handleToggleStar}
          onImportLocalAudio={() => void handleImportLocalAudio()}
          onOpenDrawer={openDrawerTo}
          onPushToTimeline={() => void handlePushTrackToTimeline()}
        />

        {/* Right 560px Frosted Slide-Over Post-Production Drawer */}
        <MusicPostDrawer
          lang={language}
          open={drawerOpen}
          activeTab={drawerTab}
          onChangeTab={setDrawerTab}
          onClose={() => setDrawerOpen(false)}
          busyAction={busyAction}
          inputAudioPath={inputAudioPath}
          onChangeInputAudioPath={setInputAudioPath}
          audioAssets={audioAssets}
          currentProgress={currentProgress}
          onSeekRatio={(ratio) => handleSeek(ratio * effectiveDuration)}
          stemResults={stemResults}
          stemMixer={stemMixer}
          onUpdateStemMix={(kind, patch) =>
            setStemMixer((prev) => ({
              ...prev,
              [kind]: { ...(prev[kind] ?? { id: kind, muted: false, solo: false, gain: 1 }), ...patch }
            }))
          }
          onSplitStems={handleSplitStems}
          onRestoreAudio={handleRestoreAudio}
          onPushStemsToTimeline={handlePushStemsToTimeline}
          onSliceVocalsForShots={handleSliceVocalsForShots}
          abcText={abcText}
          onChangeAbcText={setAbcText}
          abcMetrics={abcMetrics}
          bpm={bpm}
          onComposeScore={handleComposeScore}
          onTranscribeScore={handleTranscribeScore}
          onInspectAbc={handleInspectAbc}
          onInstrumentalizeAbc={handleInstrumentalizeAbc}
          onStripAbcChords={handleStripAbcChords}
          onRenderAbcSong={() => {
            setDrawerOpen(false)
            handleCreateSong(abcText)
          }}
          regional={{
            lang: language,
            culture: regionalCulture,
            durationSec: regionalDuration,
            busy: busyAction === 'regional',
            result: regionalResult,
            onCultureChange: setRegionalCulture,
            onDurationChange: setRegionalDuration,
            onRender: () => void handleRenderRegional(),
            onImportToTimeline: onImportAudioToTimeline
          }}
          karaokeLang={karaokeLang}
          onChangeKaraokeLang={setKaraokeLang}
          karaokeEngine={karaokeEngine}
          onChangeKaraokeEngine={setKaraokeEngine}
          karaokeVadSnap={karaokeVadSnap}
          onChangeKaraokeVadSnap={setKaraokeVadSnap}
          qwenAlignerReady={qwenAlignerReady}
          onRequestInstallQwen={() =>
            handleRequestInstallRecipe({ engine: 'qwen3_forced_aligner', model: 'qwen3-align-06b-q8' })
          }
          onAlignKaraoke={handleAlignKaraoke}
          karaokeVadSummary={karaokeVadSummary}
          karaokeCues={karaokeCues}
          currentTimeSec={currentTime}
          onJumpToSec={handleSeek}
          mvGenreKey={mvGenreKey}
          onChangeMvGenreKey={(gk) => {
            setMvGenreKey(gk)
            const g = MV_GENRE_MAPPINGS.find((x) => x.genreKey === gk)
            if (g) {
              setMvSkillKey(g.skillKey)
              setMvKaraoke(g.recommendedCaptionStyle === 'karaoke')
            }
          }}
          mvSkillKey={mvSkillKey}
          onChangeMvSkillKey={setMvSkillKey}
          mvRenderTier={mvRenderTier}
          onChangeMvRenderTier={setMvRenderTier}
          mvTwoStep={mvTwoStep}
          onChangeMvTwoStep={setMvTwoStep}
          mvRealBeats={mvRealBeats}
          onChangeMvRealBeats={setMvRealBeats}
          mvFilmLook={mvFilmLook}
          onChangeMvFilmLook={setMvFilmLook}
          mvKaraoke={mvKaraoke}
          onChangeMvKaraoke={setMvKaraoke}
          mvBusy={mvBusy}
          mvPlan={mvPlan}
          mvAudit={mvAudit}
          mvCompiled={mvCompiled}
          onMvPlan={() =>
            void callMvTool(
              {
                action: 'plan_storyboard',
                title: songTitle.trim() || undefined,
                abc_score: abcText.trim() || undefined,
                lyrics: lyrics.trim() || undefined,
                bpm,
                duration_sec: durationSec || 48,
                aspect_ratio: '16:9',
                skill_key: mvSkillKey,
                genre_key: mvGenreKey,
                render_tier: mvRenderTier,
                use_real_beats: mvRealBeats,
                song_path: inputAudioPath.trim() || undefined,
                caption_style: mvKaraoke ? 'karaoke' : 'cinema'
              },
              (data) => {
                const plan = (data as { plan?: MvStoryboardPlan } | undefined)?.plan
                if (plan) {
                  setMvPlan(plan)
                  setMvAudit(null)
                  setMvCompiled([])
                  onNotify(t('musicMvSummary', { shots: plan.shotCount, lip: plan.lipSyncShotCount, bpm: plan.bpm }), false)
                }
              }
            )
          }
          onMvCheck={() =>
            void callMvTool(
              {
                action: 'check_storyboard',
                skill_key: mvSkillKey,
                storyboard: mvPlan?.shots ?? []
              },
              (data) => {
                const aud = data as MvStoryboardAuditResult | undefined
                if (aud && typeof aud.score === 'number') {
                  setMvAudit(aud)
                  onNotify(
                    t('musicMvGateSummary', {
                      score: aud.score,
                      errors: aud.errorCount,
                      warnings: aud.warningCount
                    }),
                    !aud.ok
                  )
                }
              }
            )
          }
          onMvCompile={() =>
            void callMvTool(
              {
                action: 'compile_prompts',
                skill_key: mvSkillKey,
                render_tier: mvRenderTier,
                storyboard: mvPlan?.shots ?? []
              },
              (data) => {
                const prompts = (data as { prompts?: MvCompiledShotPrompt[] } | undefined)?.prompts
                if (Array.isArray(prompts)) {
                  setMvCompiled(prompts)
                  onNotify(t('musicMvPromptsTitle', { count: prompts.length }), false)
                }
              }
            )
          }
          onMvRenderPlan={() =>
            void callMvTool(
              {
                action: 'render_mv_shots',
                skill_key: mvSkillKey,
                render_tier: mvRenderTier,
                two_step_keyframes: mvTwoStep,
                storyboard: mvPlan?.shots ?? [],
                dry_run: true
              },
              () => onNotify(t('musicActionOk'), false)
            )
          }
          onMvSlice={() =>
            void callMvTool(
              {
                action: 'slice_vocals',
                song_path: inputAudioPath.trim() || undefined,
                storyboard: mvPlan?.shots ?? [],
                dry_run: !inputAudioPath.trim()
              },
              () => onNotify(t('musicActionOk'), false)
            )
          }
          onMvAssemble={() =>
            void callMvTool(
              {
                action: 'assemble_beat_cut',
                song_path: inputAudioPath.trim() || undefined,
                skill_key: mvSkillKey,
                apply_film_look: mvFilmLook,
                caption_style: mvKaraoke ? 'karaoke' : 'cinema',
                storyboard: mvPlan?.shots ?? [],
                dry_run: true
              },
              () => onNotify(t('musicActionOk'), false)
            )
          }
        />
      </div>
    </div>
  )
}

export const MusicStage: React.FC<MusicStageProps> = (props) => (
  <StudioI18nProvider lang={props.language}>
    <div className="dc-stage-page" data-testid="stage-view-music" style={{ overflow: 'hidden' }}>
      <MusicStageInner {...props} />
    </div>
  </StudioI18nProvider>
)
