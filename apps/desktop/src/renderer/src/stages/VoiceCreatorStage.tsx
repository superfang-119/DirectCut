// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { StudioIcon, type StudioIconName } from '../components/Icons'
import { PromptTextarea, PromptTextInput } from '../components/PromptInput'
import { StudioI18nProvider, useStudioI18n, type StudioTranslationKey } from '../i18nStudio'
import type { AppLanguage } from '../i18n'
import type {
  VoiceEmotionMode,
  VoiceQcReport,
  VoiceReverbPreset,
  VoiceStatusSnapshot,
  VoiceTargetGender
} from '../../../shared/voiceStudioTypes'
import { clampIndexTtsEmoVector } from '../../../shared/voiceQcEngine'
import {
  appendVoiceDescriptorTag,
  appendVoiceTake,
  applyEmotionVectorPreset,
  applyVoiceStylePreset,
  buildVoicePreviewToolCall,
  buildVoiceShotToolArgs,
  computeWavPeaks,
  createDefaultVoiceDraft,
  draftFromVoiceCharacter,
  makeVoiceTake,
  parseVoiceGenerationOutcome,
  upsertVoiceCharacter,
  validateVoiceDraft,
  EMOTION_VECTOR_PRESETS,
  VOICE_DESCRIPTOR_TAGS,
  VOICE_STYLE_PRESETS,
  VOICE_LIBRARY_BIBLE_ID,
  type VoiceCharacterRecord,
  type VoiceCreationMode,
  type VoiceCreatorDraft,
  type VoiceDraftErrorCode,
  type VoiceDraftLanguage,
  type VoicePreviewOutcome,
  type VoiceTake
} from '../../../shared/voiceCreatorModel'
import type { StudioAsset } from '../studio/studioTypes'
import './VoiceCreatorStage.css'

interface BibleRecord {
  id: string
  title: string
  characters?: VoiceCharacterRecord[]
  [key: string]: unknown
}

interface VoiceShotOption {
  id: string
  code: string
  title: string
  dialogue?: string
}

interface BatchItemState {
  shotId: string
  status: 'pending' | 'running' | 'ok' | 'fail'
  error?: string
}

type SideTabId = 'library' | 'shots' | 'bible'

interface Envelope<T = Record<string, unknown>> {
  ok: boolean
  data?: T & { error?: unknown }
  error?: string
}

export interface VoiceCreatorStageProps {
  language: AppLanguage
  assets?: StudioAsset[]
  shots?: VoiceShotOption[]
  onOpenSettings: () => void
  onRefreshState: () => Promise<void>
  onNotify: (message: string, err?: boolean) => void
  onImportAudioToTimeline?: (filePath: string) => Promise<void> | void
}

const EMO_LABEL_KEYS: StudioTranslationKey[] = [
  'voiceEmoHappy',
  'voiceEmoAngry',
  'voiceEmoSad',
  'voiceEmoAfraid',
  'voiceEmoDisgusted',
  'voiceEmoMelancholic',
  'voiceEmoSurprised',
  'voiceEmoCalm'
]

const EMO_PRESET_LABEL_KEYS: StudioTranslationKey[] = [
  'vcEmoPresetHappy',
  'vcEmoPresetCalm',
  'vcEmoPresetAngry',
  'vcEmoPresetSad',
  'vcEmoPresetSurprised',
  'vcEmoPresetTense'
]

const ERROR_MESSAGE_KEYS: Record<VoiceDraftErrorCode, StudioTranslationKey> = {
  name_required: 'vcErrName',
  description_required: 'vcErrDescription',
  reference_required: 'vcErrReference',
  transcript_required: 'vcErrTranscript',
  text_required: 'vcErrText'
}

const PLAYBACK_RATES = [1, 1.25, 1.5, 0.75]

function toBibleRecord(value: unknown): BibleRecord | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && item.id ? (item as BibleRecord) : null
}

function decodeBase64Bytes(base64: string): ArrayBuffer | null {
  try {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes.buffer
  } catch {
    return null
  }
}

const VoiceCreatorContent: React.FC<Omit<VoiceCreatorStageProps, 'language'> & { language: AppLanguage }> = ({
  language,
  assets = [],
  shots = [],
  onOpenSettings,
  onRefreshState,
  onNotify,
  onImportAudioToTimeline
}) => {
  const { t } = useStudioI18n()
  const isZh = language === 'zh-CN'
  const draftLocale = isZh ? 'zh' : 'en'
  const [status, setStatus] = useState<VoiceStatusSnapshot | null>(null)
  const [draft, setDraft] = useState<VoiceCreatorDraft>(() => createDefaultVoiceDraft(draftLocale))
  const [lastOutcome, setLastOutcome] = useState<VoicePreviewOutcome | null>(null)
  const [previewSignature, setPreviewSignature] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [qcReport, setQcReport] = useState<VoiceQcReport | null>(null)
  const [reusedWorker, setReusedWorker] = useState<boolean | null>(null)
  const [validationErrors, setValidationErrors] = useState<VoiceDraftErrorCode[]>([])
  const [errorMessage, setErrorMessage] = useState('')
  const [busyAction, setBusyAction] = useState('')
  const [busyElapsedSec, setBusyElapsedSec] = useState(0)
  const [selectedCharacterId, setSelectedCharacterId] = useState('')
  const [loadedReferenceAudio, setLoadedReferenceAudio] = useState('')
  const [libraryBible, setLibraryBible] = useState<BibleRecord | null>(null)
  const [otherBibles, setOtherBibles] = useState<BibleRecord[]>([])
  const [targetBibleId, setTargetBibleId] = useState('')
  const [newBibleTitle, setNewBibleTitle] = useState('')
  const [sideTab, setSideTab] = useState<SideTabId>('library')
  const [librarySearch, setLibrarySearch] = useState('')
  const [libraryFilter, setLibraryFilter] = useState<'all' | VoiceCreationMode>('all')
  const [librarySort, setLibrarySort] = useState<'recent' | 'name'>('recent')
  const [deleteConfirmId, setDeleteConfirmId] = useState('')
  const [shotId, setShotId] = useState('')
  const [shotLine, setShotLine] = useState('')
  const [shotEngine, setShotEngine] = useState<'indextts' | 'voxcpm2'>('indextts')
  const [shotLipSync, setShotLipSync] = useState(false)
  const [shotTimeline, setShotTimeline] = useState(false)
  const [shotMode, setShotMode] = useState<'single' | 'batch'>('single')
  const [nativeShots, setNativeShots] = useState<VoiceShotOption[]>([])
  const [batchDialogueOnly, setBatchDialogueOnly] = useState(true)
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([])
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; failed: number } | null>(null)
  const [batchItems, setBatchItems] = useState<BatchItemState[]>([])
  const [refQcReport, setRefQcReport] = useState<VoiceQcReport | null>(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [autoUnloadVram, setAutoUnloadVram] = useState(true)
  const [voxDir, setVoxDir] = useState('')
  const [indexDir, setIndexDir] = useState('')
  const [takes, setTakes] = useState<VoiceTake[]>([])
  const [activeTakeId, setActiveTakeId] = useState('')
  const [autoPlay, setAutoPlay] = useState(true)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [wavePeaks, setWavePeaks] = useState<number[]>([])
  const [playheadRatio, setPlayheadRatio] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [auditionReverb, setAuditionReverb] = useState<VoiceReverbPreset>('none')
  const [reverbBusy, setReverbBusy] = useState(false)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const configDetailsRef = useRef<HTMLDetailsElement | null>(null)
  const batchCancelRef = useRef(false)
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingAutoPlayRef = useRef(false)
  const takesRef = useRef<VoiceTake[]>(takes)
  const reverbCacheRef = useRef<Map<string, string>>(new Map())
  takesRef.current = takes

  useEffect(() => {
    if (!busyAction) {
      setBusyElapsedSec(0)
      return
    }
    const started = Date.now()
    setBusyElapsedSec(0)
    const timer = setInterval(() => setBusyElapsedSec((Date.now() - started) / 1000), 200)
    return () => clearInterval(timer)
  }, [busyAction])

  useEffect(() => {
    return () => {
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current)
    }
  }, [])

  const audioAssets = useMemo(() => assets.filter((asset) =>
    asset.kind === 'audio' || /\.(wav|mp3|m4a|flac|ogg|aac)$/i.test(asset.filePath || '')
  ), [assets])
  const libraryItems = useMemo(() => (libraryBible?.characters || []).filter((item) => item.voiceProfile), [libraryBible])
  const filteredLibraryItems = useMemo(() => {
    const query = librarySearch.trim().toLowerCase()
    const filtered = libraryItems.filter((item) => {
      const profile = item.voiceProfile || {}
      const creator = (profile.emoPresets as Record<string, unknown> | undefined)?.creator as Record<string, unknown> | undefined
      if (libraryFilter !== 'all' && String(creator?.source || '') !== libraryFilter) return false
      if (!query) return true
      return [item.name, String(profile.voiceDescription || ''), String(profile.toneNotes || '')]
        .some((text) => text.toLowerCase().includes(query))
    })
    if (librarySort === 'name') {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name, isZh ? 'zh-CN' : 'en-US'))
    }
    return filtered
  }, [isZh, libraryFilter, libraryItems, librarySearch, librarySort])

  const signature = JSON.stringify(draft)
  const previewFresh = Boolean(lastOutcome?.ok && previewSignature === signature && lastOutcome.wavPath)
  const activeReferenceAudio = draft.referenceAudioPath.trim() || (lastOutcome?.ok ? lastOutcome.masterReferenceAudioPath : '') || loadedReferenceAudio
  const activeTake = useMemo(() => takes.find((item) => item.id === activeTakeId) || null, [activeTakeId, takes])

  const shotOptions = useMemo(() => {
    const map = new Map<string, VoiceShotOption>()
    for (const item of shots) map.set(item.id, { id: item.id, code: item.code, title: item.title, dialogue: item.dialogue || '' })
    for (const item of nativeShots) map.set(item.id, item)
    return Array.from(map.values())
  }, [nativeShots, shots])
  const batchPool = useMemo(
    () => shotOptions.filter((item) => !batchDialogueOnly || (item.dialogue || '').trim().length > 0),
    [batchDialogueOnly, shotOptions]
  )
  const effectiveBatchIds = useMemo(() => {
    const poolIds = new Set(batchPool.map((item) => item.id))
    return batchSelectedIds.filter((id) => poolIds.has(id))
  }, [batchPool, batchSelectedIds])

  const callVoice = useCallback(async <T = Record<string, unknown>,>(args: Record<string, unknown>): Promise<Envelope<T>> => {
    const fn = window.directCut?.callMcpTool
    if (!fn) return { ok: false, error: 'Voice bridge unavailable' }
    return await fn('manage_voice_studio', args) as unknown as Envelope<T>
  }, [])

  const callBible = useCallback(async <T = Record<string, unknown>,>(args: Record<string, unknown>): Promise<Envelope<T>> => {
    if (!window.directStudio?.callTool) return { ok: false, error: 'Studio bridge unavailable' }
    return await window.directStudio.callTool<T>('manage_series_bible', args) as unknown as Envelope<T>
  }, [])

  const loadStatus = useCallback(async () => {
    const res = await callVoice<VoiceStatusSnapshot>({ action: 'status' })
    if (res.ok && res.data) {
      setStatus(res.data)
      setVoxDir(res.data.config?.voxcpm2Dir || '')
      setIndexDir(res.data.config?.indexttsDir || '')
      setAutoUnloadVram(res.data.config?.autoUnloadVram !== false)
    }
  }, [callVoice])

  const refreshBibles = useCallback(async () => {
    const res = await callBible<{ bibles?: BibleRecord[] }>({ action: 'list' })
    const all = res.ok && Array.isArray(res.data?.bibles) ? res.data.bibles : []
    const library = all.find((item) => item.id === VOICE_LIBRARY_BIBLE_ID) || null
    const others = all.filter((item) => item.id !== VOICE_LIBRARY_BIBLE_ID)
    setLibraryBible(library)
    setOtherBibles(others)
    setTargetBibleId((current) => current && others.some((item) => item.id === current) ? current : (others[0]?.id || ''))
    return all
  }, [callBible])

  const refreshShots = useCallback(async () => {
    if (!window.directStudio?.callTool) return
    try {
      const res = await window.directStudio.callTool<{ project?: { shots?: Array<Record<string, unknown>> }; shots?: Array<Record<string, unknown>> }>('get_studio_state', {})
      const raw = res.ok ? (res.data?.project?.shots || res.data?.shots || []) : []
      if (!Array.isArray(raw)) return
      setNativeShots(raw.map((item) => ({
        id: String(item.id || ''),
        code: String(item.code || item.id || ''),
        title: String(item.title || ''),
        dialogue: String(item.dialogue || '')
      })).filter((item) => item.id))
    } catch {
      // Keep prop-provided shots when native state is not ready yet.
    }
  }, [])

  useEffect(() => {
    void loadStatus()
    void refreshBibles()
    void refreshShots()
  }, [loadStatus, refreshBibles, refreshShots])

  const prevLanguageRef = useRef(language)
  useEffect(() => {
    const prev = prevLanguageRef.current
    if (prev === language) return
    prevLanguageRef.current = language
    const prevDefaults = createDefaultVoiceDraft(prev === 'zh-CN' ? 'zh' : 'en')
    const nextDefaults = createDefaultVoiceDraft(language === 'zh-CN' ? 'zh' : 'en')
    setDraft((current) => ({
      ...current,
      voiceDescription: current.voiceDescription === prevDefaults.voiceDescription ? nextDefaults.voiceDescription : current.voiceDescription,
      sampleText: current.sampleText === prevDefaults.sampleText ? nextDefaults.sampleText : current.sampleText
    }))
  }, [language])

  const loadPreviewAudio = useCallback(async (filePath: string, playNow = false) => {
    if (!filePath) {
      setPreviewUrl('')
      setWavePeaks([])
      return false
    }
    if (playNow) pendingAutoPlayRef.current = true
    const reader = window.directCut?.readAudioPreviewDataUrl
    if (reader) {
      try {
        const result = await reader(filePath)
        if (result?.ok && result.dataUrl) {
          const b64 = result.dataUrl.split(',')[1] || ''
          const buf = decodeBase64Bytes(b64)
          setWavePeaks(buf ? computeWavPeaks(buf, 96) : [])
          setPreviewUrl(result.dataUrl)
          setPlayheadRatio(0)
          return true
        }
      } catch {
        // Fall back to the media protocol URL below.
      }
    }
    setWavePeaks([])
    setPreviewUrl(window.directStudio?.mediaUrl(filePath) || filePath)
    setPlayheadRatio(0)
    return true
  }, [])

  useEffect(() => {
    if (!pendingAutoPlayRef.current || !previewUrl) return
    pendingAutoPlayRef.current = false
    const el = audioRef.current
    if (!el) return
    el.playbackRate = playbackRate
    el.currentTime = 0
    el.play().catch(() => {})
  }, [previewUrl, playbackRate])

  const patchDraft = useCallback((patch: Partial<VoiceCreatorDraft>) => {
    setDraft((current) => ({ ...current, ...patch }))
    setValidationErrors([])
    if (patch.referenceAudioPath !== undefined) setRefQcReport(null)
  }, [])

  const engineReadyForMode = useMemo(() => {
    if (!status || status.isolated) return false
    if (draft.mode === 'design' || draft.mode === 'clone') return status.voxcpm2Ready
    if (draft.mode === 'indextts') return status.indexttsReady
    return draft.referenceAudioPath.trim() ? status.indexttsReady : status.voxcpm2Ready && status.indexttsReady
  }, [draft.mode, draft.referenceAudioPath, status])

  const handlePickAudio = async (target: 'reference' | 'emotion') => {
    const picker = window.directCut?.pickAudioRefFile
    if (!picker) return
    const picked = await picker()
    if (!picked) return
    if (target === 'reference') patchDraft({ referenceAudioPath: picked })
    else patchDraft({ emotionAudioPath: picked })
  }

  const handlePreview = useCallback(async () => {
    if (busyAction) return
    const draftAtStart: VoiceCreatorDraft = { ...draft, emotionVector: [...draft.emotionVector] }
    const errors = validateVoiceDraft(draftAtStart, false)
    if (errors.length > 0) {
      setValidationErrors(errors)
      return
    }
    if (!engineReadyForMode) {
      setErrorMessage(t('vcEngineNotReadyForMode'))
      return
    }
    setBusyAction('preview')
    setErrorMessage('')
    try {
      const call = buildVoicePreviewToolCall(draftAtStart)
      const res = await callVoice(call.args)
      const outcome = parseVoiceGenerationOutcome(res, draftAtStart)
      setLastOutcome(outcome)
      setReusedWorker(typeof (res.data as Record<string, unknown> | undefined)?.reusedWorker === 'boolean'
        ? Boolean((res.data as Record<string, unknown>).reusedWorker)
        : null)
      const qc = (res.data as Record<string, unknown> | undefined)?.qc
      setQcReport(qc && typeof qc === 'object' ? qc as VoiceQcReport : null)
      if (!outcome.ok) {
        setErrorMessage(outcome.error || t('vcGenerationFailed'))
        onNotify(outcome.error || t('vcGenerationFailed'), true)
        return
      }
      const sig = JSON.stringify(draftAtStart)
      setPreviewSignature(sig)
      setAuditionReverb('none')
      const take = makeVoiceTake(draftAtStart, outcome, new Set(takesRef.current.map((item) => item.id)))
      setTakes((prev) => appendVoiceTake(prev, take))
      setActiveTakeId(take.id)
      await loadPreviewAudio(outcome.wavPath, autoPlay)
      await loadStatus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setErrorMessage(message)
      onNotify(message, true)
    } finally {
      setBusyAction('')
    }
  }, [autoPlay, busyAction, callVoice, draft, engineReadyForMode, loadPreviewAudio, loadStatus, onNotify, t])

  const ensureLibraryBible = async (): Promise<BibleRecord | null> => {
    if (libraryBible) return libraryBible
    const all = await refreshBibles()
    const existing = all.find((item) => item.id === VOICE_LIBRARY_BIBLE_ID)
    if (existing) return existing
    const created = await callBible<{ bible?: unknown }>({
      action: 'create',
      bibleId: VOICE_LIBRARY_BIBLE_ID,
      title: t('vcLibraryBibleTitle'),
      characters: []
    })
    if (!created.ok) throw new Error(created.error || String(created.data?.error || 'Create library Bible failed'))
    let bible = toBibleRecord(created.data?.bible)
    if (!bible) {
      const reloaded = await refreshBibles()
      bible = reloaded.find((item) => item.id === VOICE_LIBRARY_BIBLE_ID) || null
    }
    if (bible) setLibraryBible(bible)
    return bible
  }

  const handleSaveVoice = async (saveAsNew = false) => {
    if (busyAction) return
    const errors = validateVoiceDraft(draft, true)
    if (errors.length > 0) {
      setValidationErrors(errors)
      return
    }
    if (!previewFresh || !lastOutcome) {
      setErrorMessage(t('vcSaveHint'))
      return
    }
    setBusyAction('save')
    setErrorMessage('')
    try {
      const bible = await ensureLibraryBible()
      if (!bible) throw new Error('Voice library Bible unavailable')
      const merged = upsertVoiceCharacter(bible.characters || [], draft, lastOutcome, selectedCharacterId, { saveAsNew })
      const res = await callBible<{ bible?: unknown }>({
        action: 'update',
        bibleId: bible.id,
        characters: merged.characters
      })
      if (!res.ok) throw new Error(res.error || String(res.data?.error || t('vcGenerationFailed')))
      const updated = toBibleRecord(res.data?.bible)
      setLibraryBible(updated || { ...bible, characters: merged.characters })
      setSelectedCharacterId(merged.characterId)
      setSideTab('library')
      onNotify(t(saveAsNew ? 'vcSavedAsToast' : 'vcSavedToast'), false)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setErrorMessage(message)
      onNotify(message, true)
    } finally {
      setBusyAction('')
    }
  }

  const performDeleteVoice = async (item: VoiceCharacterRecord) => {
    if (!libraryBible || busyAction) return
    setBusyAction('delete')
    try {
      const nextCharacters = (libraryBible.characters || []).filter((entry) => entry.id !== item.id)
      const res = await callBible<{ bible?: unknown }>({
        action: 'update',
        bibleId: libraryBible.id,
        characters: nextCharacters
      })
      if (!res.ok) {
        setErrorMessage(res.error || String(res.data?.error || t('vcGenerationFailed')))
        return
      }
      setLibraryBible(toBibleRecord(res.data?.bible) || { ...libraryBible, characters: nextCharacters })
      if (selectedCharacterId === item.id) setSelectedCharacterId('')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction('')
    }
  }

  const handleDeleteClick = (item: VoiceCharacterRecord) => {
    if (deleteConfirmId === item.id) {
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current)
      setDeleteConfirmId('')
      void performDeleteVoice(item)
      return
    }
    setDeleteConfirmId(item.id)
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current)
    deleteTimerRef.current = setTimeout(() => setDeleteConfirmId(''), 3500)
  }

  const handleLoadVoice = (item: VoiceCharacterRecord, auditionOnly = false) => {
    const parsed = draftFromVoiceCharacter(item)
    const profile = item.voiceProfile || {}
    const ref = typeof profile.speakerRefAudio === 'string' ? profile.speakerRefAudio : ''
    const previewPath = parsed?.previewWavPath || ref
    if (!parsed) return
    setLoadedReferenceAudio(ref)
    setValidationErrors([])
    setErrorMessage('')
    const loadedOutcome: VoicePreviewOutcome = {
      ok: true,
      wavPath: previewPath,
      masterReferenceAudioPath: ref || previewPath,
      engineUsed: String(profile.engine || 'indextts'),
      designedMasterPath: '',
      medianF0Hz: typeof profile.medianF0Hz === 'number' ? profile.medianF0Hz : 0,
      durationSec: parsed.durationSec || 0,
      error: ''
    }
    if (auditionOnly) {
      setLastOutcome(loadedOutcome)
      setPreviewSignature('')
      setQcReport(null)
      setAuditionReverb('none')
      void loadPreviewAudio(previewPath, true)
      return
    }
    setDraft(parsed.draft)
    setSelectedCharacterId(item.id)
    setLastOutcome(loadedOutcome)
    setPreviewSignature(JSON.stringify(parsed.draft))
    setAuditionReverb('none')
    setQcReport(null)
    void loadPreviewAudio(previewPath, false)
  }

  const handleSelectTake = (takeId: string) => {
    const take = takes.find((item) => item.id === takeId)
    if (!take) return
    setActiveTakeId(take.id)
    setLastOutcome(take.outcome)
    setPreviewSignature(take.draftSignature)
    setAuditionReverb('none')
    void loadPreviewAudio(take.wavPath, true)
  }

  const handleUseTakeDraft = () => {
    if (!activeTake) return
    setDraft({ ...activeTake.draftSnapshot, emotionVector: [...activeTake.draftSnapshot.emotionVector] })
    setPreviewSignature(activeTake.draftSignature)
    setValidationErrors([])
    setErrorMessage('')
  }

  const handleDockReverb = async (preset: VoiceReverbPreset) => {
    if (!lastOutcome?.wavPath || reverbBusy) return
    if (preset === auditionReverb) return
    setReverbBusy(true)
    try {
      if (preset === 'none') {
        setAuditionReverb('none')
        await loadPreviewAudio(lastOutcome.wavPath, true)
        return
      }
      const cacheKey = `${lastOutcome.wavPath}|${preset}`
      let outPath = reverbCacheRef.current.get(cacheKey) || ''
      if (!outPath) {
        const res = await callVoice({ action: 'apply_scene_reverb', audio_path: lastOutcome.wavPath, reverb_preset: preset })
        outPath = typeof res.data?.outputPath === 'string' ? res.data.outputPath : ''
        if (!res.ok || !outPath) {
          setErrorMessage(res.error || String(res.data?.error || t('vcGenerationFailed')))
          return
        }
        reverbCacheRef.current.set(cacheKey, outPath)
      }
      const loaded = await loadPreviewAudio(outPath, true)
      if (loaded) setAuditionReverb(preset)
    } finally {
      setReverbBusy(false)
    }
  }

  const handleApplyToShot = async () => {
    const text = shotLine.trim() || draft.sampleText.trim()
    if (!shotId || !activeReferenceAudio || !text) {
      setErrorMessage(t('vcShotRequired'))
      return
    }
    if (shotEngine === 'voxcpm2' && !draft.referenceTranscript.trim()) {
      setValidationErrors(['transcript_required'])
      return
    }
    setBusyAction('shot')
    setErrorMessage('')
    try {
      const args = buildVoiceShotToolArgs({
        speaker: draft.name.trim(),
        referenceAudioPath: activeReferenceAudio,
        text,
        transcript: draft.referenceTranscript,
        voiceDescription: draft.voiceDescription,
        engine: shotEngine,
        shotId,
        language: draft.language,
        triggerLipSync: shotLipSync,
        addToTimeline: shotTimeline
      })
      const res = await callVoice(args)
      const ok = Boolean(res.ok && res.data?.ok !== false)
      if (!ok) {
        const message = String(res.data?.error || res.error || t('vcGenerationFailed'))
        setErrorMessage(message)
        onNotify(message, true)
        return
      }
      await refreshShots()
      await onRefreshState()
      onNotify(t('vcApplyShotSuccess'), false)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction('')
    }
  }

  const handleBatchApply = async () => {
    if (!activeReferenceAudio || !draft.sampleText.trim()) {
      setErrorMessage(t('vcShotRequired'))
      return
    }
    if (shotEngine === 'voxcpm2' && !draft.referenceTranscript.trim()) {
      setValidationErrors(['transcript_required'])
      return
    }
    const targetIds = effectiveBatchIds
    if (targetIds.length === 0) {
      setErrorMessage(t('vcBatchSelectRequired'))
      return
    }
    const shotMap = new Map(shotOptions.map((item) => [item.id, item]))
    batchCancelRef.current = false
    setBusyAction('batch')
    setErrorMessage('')
    setBatchProgress({ done: 0, total: targetIds.length, failed: 0 })
    setBatchItems(targetIds.map((id) => ({ shotId: id, status: 'pending' })))
    let done = 0
    let failed = 0
    for (const id of targetIds) {
      if (batchCancelRef.current) break
      setBatchItems((prev) => prev.map((item) => item.shotId === id ? { ...item, status: 'running' } : item))
      const text = (shotMap.get(id)?.dialogue || '').trim() || draft.sampleText.trim()
      try {
        const args = buildVoiceShotToolArgs({
          speaker: draft.name.trim(),
          referenceAudioPath: activeReferenceAudio,
          text,
          transcript: draft.referenceTranscript,
          voiceDescription: draft.voiceDescription,
          engine: shotEngine,
          shotId: id,
          language: draft.language,
          triggerLipSync: shotLipSync,
          addToTimeline: shotTimeline
        })
        const res = await callVoice(args)
        const ok = Boolean(res.ok && res.data?.ok !== false)
        if (ok) {
          setBatchItems((prev) => prev.map((item) => item.shotId === id ? { ...item, status: 'ok' } : item))
        } else {
          failed += 1
          const errText = String(res.data?.error || res.error || t('vcGenerationFailed'))
          setBatchItems((prev) => prev.map((item) => item.shotId === id ? { ...item, status: 'fail', error: errText } : item))
        }
      } catch (error) {
        failed += 1
        const errText = error instanceof Error ? error.message : String(error)
        setBatchItems((prev) => prev.map((item) => item.shotId === id ? { ...item, status: 'fail', error: errText } : item))
      }
      done += 1
      setBatchProgress({ done, total: targetIds.length, failed })
    }
    await refreshShots()
    await onRefreshState()
    setBusyAction('')
    onNotify(t('vcBatchSummaryToast', { done, total: targetIds.length, failed }), failed > 0)
  }

  const handleCreateTargetBible = async () => {
    if (!newBibleTitle.trim() || busyAction) return
    setBusyAction('bible')
    try {
      const res = await callBible<{ bible?: unknown }>({
        action: 'create',
        bibleId: `target-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: newBibleTitle.trim(),
        characters: []
      })
      const bible = toBibleRecord(res.data?.bible)
      if (bible) setTargetBibleId(bible.id)
      await refreshBibles()
      setNewBibleTitle('')
    } finally {
      setBusyAction('')
    }
  }

  const handleBindToBible = async () => {
    if (!targetBibleId || !activeReferenceAudio || !draft.name.trim()) {
      setErrorMessage(t('vcBibleRequired'))
      return
    }
    setBusyAction('bind')
    setErrorMessage('')
    try {
      const res = await callVoice({
        action: 'bind_bible_voice',
        bible_id: targetBibleId,
        character_name: draft.name.trim(),
        speaker_audio_path: activeReferenceAudio,
        voice_description: draft.voiceDescription.trim() || undefined,
        tone_notes: draft.referenceTranscript.trim() || undefined,
        median_f0_hz: lastOutcome?.medianF0Hz || 0,
        engine: shotEngine
      })
      if (!res.ok) {
        setErrorMessage(res.error || String(res.data?.error || 'Bind failed'))
        return
      }
      await refreshBibles()
      onNotify(t('vcBindBibleSuccess'), false)
    } finally {
      setBusyAction('')
    }
  }

  const handleSaveConfig = async () => {
    setBusyAction('config')
    try {
      const res = await callVoice({
        action: 'configure',
        indextts_dir: indexDir.trim(),
        voxcpm2_dir: voxDir.trim(),
        auto_unload_vram: autoUnloadVram
      })
      if (res.ok) {
        await loadStatus()
        onNotify(t('vcConfigSaved'), false)
      }
    } finally {
      setBusyAction('')
    }
  }

  const handleUnloadVram = async () => {
    if (busyAction) return
    setBusyAction('unload')
    try {
      await callVoice({ action: 'unload', engine: 'all' })
      await loadStatus()
      onNotify(t('vcVramUnloadedToast'), false)
    } finally {
      setBusyAction('')
    }
  }

  const handleAnalyzeReference = async () => {
    const ref = draft.referenceAudioPath.trim()
    if (!ref) {
      setValidationErrors(['reference_required'])
      return
    }
    setBusyAction('refqc')
    setErrorMessage('')
    try {
      const res = await callVoice({ action: 'analyze_voice_qc', audio_path: ref, text: draft.referenceTranscript.trim() || draft.sampleText.trim(), language: draft.language, target_gender: draft.targetGender })
      if (res.ok && res.data) setRefQcReport(res.data as unknown as VoiceQcReport)
      else setErrorMessage(String(res.data?.error || res.error || t('vcGenerationFailed')))
    } finally {
      setBusyAction('')
    }
  }

  const handleAddPreviewToTimeline = async () => {
    const wavPath = lastOutcome?.wavPath
    if (!wavPath || !onImportAudioToTimeline || busyAction) return
    setBusyAction('timeline')
    try {
      await onImportAudioToTimeline(wavPath)
    } finally {
      setBusyAction('')
    }
  }

  const handleCopyWavPath = async () => {
    const wavPath = lastOutcome?.wavPath
    if (!wavPath) return
    await window.directCut?.copyText?.(wavPath)
    onNotify(t('vcCopiedPathToast'), false)
  }

  const handleRevealWav = () => {
    const wavPath = lastOutcome?.wavPath
    if (wavPath) void window.directStudio?.openPath?.(wavPath)
  }

  const cyclePlaybackRate = () => {
    const next = PLAYBACK_RATES[(PLAYBACK_RATES.indexOf(playbackRate) + 1) % PLAYBACK_RATES.length]
    setPlaybackRate(next)
    if (audioRef.current) audioRef.current.playbackRate = next
  }

  const toggleDockPlay = () => {
    const el = audioRef.current
    if (!el) return
    if (el.paused) el.play().catch(() => {})
    else el.pause()
  }

  const openConfigPanel = () => {
    if (configDetailsRef.current) {
      configDetailsRef.current.open = true
      configDetailsRef.current.scrollIntoView({ block: 'nearest' })
    }
  }

  const verdictText = (verdict?: string) => verdict === 'pass' ? t('voiceQcVerdictPass') : verdict === 'fail' ? t('voiceQcVerdictFail') : t('voiceQcVerdictWarn')
  const modeOptions: Array<{ id: VoiceCreationMode; title: StudioTranslationKey; desc: StudioTranslationKey; icon: StudioIconName }> = [
    { id: 'design', title: 'vcModeDesign', desc: 'vcModeDesignDesc', icon: 'spark' },
    { id: 'clone', title: 'vcModeClone', desc: 'vcModeCloneDesc', icon: 'paperclip' },
    { id: 'indextts', title: 'vcModeIndex', desc: 'vcModeIndexDesc', icon: 'sliders' },
    { id: 'combo', title: 'vcModeCombo', desc: 'vcModeComboDesc', icon: 'bolt' }
  ]

  const statusText = !status || status.isolated
    ? t('voiceStatusIsolated')
    : status.statusText === 'ready'
      ? t('voiceStatusReady')
      : status.statusText === 'partial'
        ? t('voiceStatusPartial')
        : t('voiceStatusUnconfigured')
  const statusReady = Boolean(status && !status.isolated && (status.voxcpm2Ready || status.indexttsReady))
  const showEmotionFields = draft.mode === 'indextts' || draft.mode === 'combo' || draft.mode === 'clone'
  const shotMapForBatch = useMemo(() => new Map(shotOptions.map((item) => [item.id, item])), [shotOptions])

  return (
    <div
      className="vc-page"
      data-testid="view-voice-creator"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key === 'Enter') {
          event.preventDefault()
          void handlePreview()
        }
      }}
    >
      <header className="vc-hero">
        <div className="vc-hero-copy">
          <h2 className="vc-hero-title"><StudioIcon name="mic" size={19} /> {t('vcPageTitle')}</h2>
          <p className="vc-hero-subtitle">{t('vcPageSubtitle')}</p>
        </div>
        <div className="vc-hero-actions">
          <span className={`vc-engine-chip ${status?.voxcpm2Ready ? 'is-ready' : ''}`} title={status?.workers?.voxcpm2?.running ? t('vcWorkerRunning') : t('vcWorkerIdle')}>
            <span className="vc-dot" /> VoxCPM2
            <small>{status?.workers?.voxcpm2?.running ? t('vcWorkerRunning') : t('vcWorkerIdle')}</small>
          </span>
          <span className={`vc-engine-chip ${status?.indexttsReady ? 'is-ready' : ''}`} title={status?.workers?.indextts?.running ? t('vcWorkerRunning') : t('vcWorkerIdle')}>
            <span className="vc-dot" /> IndexTTS
            <small>{status?.workers?.indextts?.running ? t('vcWorkerRunning') : t('vcWorkerIdle')}</small>
          </span>
          <span className={`vc-status-pill ${statusReady ? 'is-ready' : ''}`} data-testid="voice-engine-status">
            {statusText}
          </span>
          <button type="button" className="btn btn-xs" data-testid="btn-voice-unload-vram" disabled={Boolean(busyAction)} title={t('vcUnloadVramBtn')} onClick={() => void handleUnloadVram()}>
            <StudioIcon name="bolt" size={11} /> {t('vcUnloadVramBtn')}
          </button>
          <button type="button" className="btn btn-xs" data-testid="btn-voice-refresh-status" disabled={Boolean(busyAction)} onClick={() => void loadStatus()}>
            <StudioIcon name="refresh" size={11} /> {t('vcRefreshStatus')}
          </button>
          <button type="button" className="btn btn-xs" data-testid="btn-voice-engine-settings" onClick={onOpenSettings}>
            <StudioIcon name="gear" size={11} /> {t('vcOpenSettings')}
          </button>
        </div>
      </header>

      <div className="vc-scroll-body">
        <details ref={configDetailsRef} className="vc-card vc-config-details" data-testid="voice-config-details">
          <summary className="vc-card-title" style={{ marginBottom: 0, cursor: 'pointer' }}>
            <span>{t('vcConfigTitle')}</span>
            <span className="vc-chip">{statusReady ? t('vcEngineConfiguredShort') : t('voiceStatusUnconfigured')}</span>
          </summary>
          <div className="vc-config-grid" style={{ marginTop: 10 }}>
            <div className="vc-field">
              <label htmlFor="vc-vox-dir">{t('vcVoxDirLabel')}</label>
              <input id="vc-vox-dir" data-testid="voice-vox-dir-input" value={voxDir} onChange={(event) => setVoxDir(event.target.value)} />
            </div>
            <div className="vc-field">
              <label htmlFor="vc-index-dir">{t('vcIndexDirLabel')}</label>
              <input id="vc-index-dir" data-testid="voice-index-dir-input" value={indexDir} onChange={(event) => setIndexDir(event.target.value)} />
            </div>
            <button type="button" className="btn btn-xs" data-testid="btn-voice-save-config" disabled={Boolean(busyAction)} onClick={() => void handleSaveConfig()}>{t('vcSaveConfigBtn')}</button>
          </div>
          <label className="vc-checkbox-row vc-config-auto-unload">
            <input type="checkbox" data-testid="voice-auto-unload" checked={autoUnloadVram} onChange={(event) => setAutoUnloadVram(event.target.checked)} />
            <span>{t('vcAutoUnloadLabel')}</span>
          </label>
        </details>

        {(errorMessage || validationErrors.length > 0) && (
          <div className="vc-notice vc-error vc-notice-dismissible" role="alert" data-testid="voice-creator-errors">
            <div className="vc-notice-content">
              {validationErrors.map((code) => <div key={code}>{t(ERROR_MESSAGE_KEYS[code])}</div>)}
              {errorMessage && <div>{errorMessage}</div>}
            </div>
            <div className="vc-inline-actions">
              {!engineReadyForMode && (
                <button type="button" className="btn btn-xs" data-testid="btn-voice-open-config" onClick={openConfigPanel}>{t('vcOpenConfigAction')}</button>
              )}
              <button type="button" className="btn btn-xs" data-testid="btn-voice-dismiss-error" onClick={() => { setErrorMessage(''); setValidationErrors([]) }}>{t('vcDismissError')}</button>
            </div>
          </div>
        )}

        <div className="vc-layout">
          <div className="vc-column">
            <section className="vc-card">
              <div className="vc-mode-grid">
                {modeOptions.map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    data-testid={`voice-mode-${mode.id}`}
                    className={`vc-mode-card ${draft.mode === mode.id ? 'is-active' : ''}`}
                    aria-pressed={draft.mode === mode.id}
                    onClick={() => patchDraft({ mode: mode.id })}
                  >
                    <div className="vc-mode-head"><StudioIcon name={mode.icon} size={14} /><strong>{t(mode.title)}</strong></div>
                    <span>{t(mode.desc)}</span>
                  </button>
                ))}
              </div>

              {draft.mode === 'design' && (
                <div className="vc-preset-strip" data-testid="voice-style-presets">
                  <div className="vc-mini-label">{t('vcStylePresetLabel')}</div>
                  <div className="vc-chip-wrap">
                    {VOICE_STYLE_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="btn btn-xs vc-preset-chip"
                        data-testid="voice-style-preset"
                        data-preset-id={preset.id}
                        onClick={() => patchDraft(applyVoiceStylePreset(draft, preset, isZh))}
                      >
                        <StudioIcon name="spark" size={10} /> {isZh ? preset.nameZh : preset.nameEn}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="vc-form-grid">
                <div className="vc-field">
                  <label htmlFor="vc-name">{t('vcNameLabel')}</label>
                  <PromptTextInput id="vc-name" data-testid="voice-creator-name" lang={language} value={draft.name} placeholder={t('vcNamePlaceholder')} onChange={(next) => patchDraft({ name: next })} />
                </div>
                <div className="vc-field">
                  <label htmlFor="vc-language">{t('voiceLangLabel')}</label>
                  <select id="vc-language" data-testid="voice-creator-language" value={draft.language} onChange={(event) => patchDraft({ language: event.target.value as VoiceDraftLanguage })}>
                    <option value="zh">{t('vcLanguageZh')}</option>
                    <option value="en">{t('vcLanguageEn')}</option>
                    <option value="ja">{t('vcLanguageJa')}</option>
                    <option value="ko">{t('vcLanguageKo')}</option>
                  </select>
                </div>

                <div className="vc-field is-wide">
                  <label htmlFor="vc-desc">{t('vcDescLabel')}</label>
                  <PromptTextarea id="vc-desc" data-testid="voice-creator-desc" lang={language} value={draft.voiceDescription} placeholder={t('vcDescPlaceholder')} onChange={(next) => patchDraft({ voiceDescription: next })} className="vc-textarea" />
                  <div className="vc-desc-tags">
                    <span className="vc-mini-label">{t('vcDescTagsLabel')}</span>
                    <div className="vc-chip-wrap">
                      {VOICE_DESCRIPTOR_TAGS.map((tag) => (
                        <button
                          key={tag.id}
                          type="button"
                          className="vc-tag-btn"
                          data-testid="voice-desc-tag"
                          data-tag-id={tag.id}
                          onClick={() => patchDraft({ voiceDescription: appendVoiceDescriptorTag(draft.voiceDescription, tag, isZh) })}
                        >
                          {isZh ? tag.labelZh : tag.labelEn}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {draft.mode !== 'design' && (
                  <>
                    <div className="vc-field is-wide">
                      <label htmlFor="vc-ref-path">{t('vcRefAudioLabel')}</label>
                      <div className="vc-inline-actions" style={{ flexWrap: 'nowrap' }}>
                        <input id="vc-ref-path" data-testid="voice-creator-ref-path" value={draft.referenceAudioPath} placeholder={t('vcRefAudioPlaceholder')} onChange={(event) => patchDraft({ referenceAudioPath: event.target.value })} style={{ flex: 1 }} />
                        <button type="button" className="btn btn-xs" data-testid="btn-voice-pick-ref" onClick={() => void handlePickAudio('reference')}>
                          <StudioIcon name="folder" size={11} /> {t('vcPickAudio')}
                        </button>
                        <button type="button" className="btn btn-xs" data-testid="btn-voice-qc-ref" disabled={Boolean(busyAction) || !draft.referenceAudioPath.trim()} onClick={() => void handleAnalyzeReference()}>
                          {t('vcRefQcBtn')}
                        </button>
                      </div>
                    </div>
                    {audioAssets.length > 0 && (
                      <div className="vc-field is-wide">
                        <label htmlFor="vc-ref-asset">{t('vcAssetRefLabel')}</label>
                        <select id="vc-ref-asset" data-testid="voice-creator-ref-asset" value={draft.referenceAudioPath} onChange={(event) => patchDraft({ referenceAudioPath: event.target.value })}>
                          <option value="">--</option>
                          {audioAssets.map((asset) => <option key={asset.id} value={asset.filePath}>{asset.name}</option>)}
                        </select>
                      </div>
                    )}
                    {refQcReport && (
                      <div className="vc-ref-qc-box is-wide" data-testid="voice-ref-qc-box" data-verdict={refQcReport.verdict}>
                        <div className="vc-inline-actions">
                          <strong>{t('vcRefQcTitle')}</strong>
                          <span className={`vc-chip vc-qc-${refQcReport.verdict}`} data-testid="voice-ref-qc-verdict">{verdictText(refQcReport.verdict)}</span>
                          <span>{t('voiceDuration')}: {refQcReport.durationSec.toFixed(2)}s</span>
                          {refQcReport.medianF0Hz ? <span>{t('vcMetaF0')}: {Math.round(refQcReport.medianF0Hz)}Hz</span> : null}
                          {typeof refQcReport.speakingRatio === 'number' ? <span>{(refQcReport.speakingRatio * 100).toFixed(0)}%</span> : null}
                        </div>
                        {refQcReport.suggestions.slice(0, 2).map((item, index) => <div key={index} className="vc-field-hint">{item}</div>)}
                      </div>
                    )}
                  </>
                )}

                {draft.mode === 'clone' && (
                  <div className="vc-field is-wide">
                    <label htmlFor="vc-ref-transcript">{t('vcRefTranscriptLabel')}</label>
                    <PromptTextarea id="vc-ref-transcript" data-testid="voice-creator-ref-transcript" lang={language} value={draft.referenceTranscript} placeholder={t('vcRefTranscriptPlaceholder')} onChange={(next) => patchDraft({ referenceTranscript: next })} className="vc-textarea" />
                    <span className="vc-field-hint">{t('vcNoticeCloneTranscript')}</span>
                  </div>
                )}

                <div className="vc-field is-wide">
                  <label htmlFor="vc-sample">{t('vcSampleTextLabel')}</label>
                  <PromptTextarea id="vc-sample" data-testid="voice-creator-sample-text" lang={language} value={draft.sampleText} placeholder={t('vcSampleTextPlaceholder')} onChange={(next) => patchDraft({ sampleText: next })} className="vc-textarea" />
                </div>
              </div>

              <details
                className="vc-advanced"
                open={advancedOpen}
                onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
                data-testid="voice-advanced-details"
              >
                <summary className="vc-advanced-summary">{t('vcAdvancedTitle')}</summary>
                <div className="vc-form-grid" style={{ marginTop: 10 }}>
                  <div className="vc-field">
                    <label htmlFor="vc-gender">{t('voiceGenderLabel')}</label>
                    <select id="vc-gender" data-testid="voice-creator-gender" value={draft.targetGender} onChange={(event) => patchDraft({ targetGender: event.target.value as VoiceTargetGender })}>
                      <option value="female_adult">{t('voiceGenderFemale')}</option>
                      <option value="male_adult">{t('voiceGenderMale')}</option>
                      <option value="neutral">{t('voiceGenderNeutral')}</option>
                    </select>
                  </div>
                  <div className="vc-field">
                    <label htmlFor="vc-reverb">{t('vcReverbLabel')}</label>
                    <select id="vc-reverb" data-testid="voice-creator-reverb" value={draft.reverbPreset} onChange={(event) => patchDraft({ reverbPreset: event.target.value as VoiceReverbPreset })}>
                      <option value="none">{t('vcReverbNone')}</option>
                      <option value="room_045s">{t('vcReverbRoom')}</option>
                      <option value="stage_pa_15s">{t('vcReverbStage')}</option>
                    </select>
                  </div>

                  {draft.mode !== 'design' && (
                    <>
                      <div className="vc-field is-wide">
                        <label htmlFor="vc-tts">{t('vcTtsTextLabel')}</label>
                        <PromptTextInput id="vc-tts" data-testid="voice-creator-tts-text" lang={language} value={draft.ttsText} placeholder={t('vcTtsTextPlaceholder')} onChange={(next) => patchDraft({ ttsText: next })} />
                      </div>
                      <div className="vc-field">
                        <label htmlFor="vc-emo-mode">{t('vcEmotionModeLabel')}</label>
                        <select id="vc-emo-mode" data-testid="voice-creator-emotion-mode" value={draft.emotionMode} onChange={(event) => patchDraft({ emotionMode: event.target.value as VoiceEmotionMode })}>
                          <option value="inherit">{t('vcEmotionInherit')}</option>
                          <option value="audio">{t('vcEmotionAudio')}</option>
                          <option value="vector">{t('vcEmotionVector')}</option>
                          <option value="text">{t('vcEmotionText')}</option>
                        </select>
                      </div>
                      <div className="vc-field">
                        <label htmlFor="vc-duration">{t('vcDurationLabel')}: {draft.durationFactor.toFixed(2)}</label>
                        <input id="vc-duration" data-testid="voice-creator-duration" type="range" min="0.5" max="2" step="0.05" value={draft.durationFactor} onChange={(event) => patchDraft({ durationFactor: Math.max(0.5, Math.min(2, Number(event.target.value) || 1)) })} />
                      </div>
                      {draft.emotionMode !== 'audio' && draft.emotionMode !== 'text' && (
                        <div className="vc-field is-wide">
                          <div className="vc-mini-label">{t('vcEmotionPresetLabel')}</div>
                          <div className="vc-chip-wrap">
                            {EMOTION_VECTOR_PRESETS.map((preset, index) => (
                              <button
                                key={preset.id}
                                type="button"
                                className="btn btn-xs"
                                data-testid="voice-emo-preset"
                                data-emo-preset={preset.id}
                                onClick={() => patchDraft(applyEmotionVectorPreset(draft, preset.vector))}
                              >
                                {t(EMO_PRESET_LABEL_KEYS[index])}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {draft.emotionMode === 'audio' && (
                        <div className="vc-field is-wide">
                          <label htmlFor="vc-emo-audio">{t('vcEmotionAudioLabel')}</label>
                          <div className="vc-inline-actions" style={{ flexWrap: 'nowrap' }}>
                            <input id="vc-emo-audio" data-testid="voice-creator-emotion-audio" value={draft.emotionAudioPath} onChange={(event) => patchDraft({ emotionAudioPath: event.target.value })} style={{ flex: 1 }} />
                            <button type="button" className="btn btn-xs" data-testid="btn-voice-pick-emotion" onClick={() => void handlePickAudio('emotion')}>{t('vcPickAudio')}</button>
                          </div>
                        </div>
                      )}
                      {draft.emotionMode === 'text' && (
                        <div className="vc-field is-wide">
                          <label htmlFor="vc-emo-text">{t('vcEmotionTextLabel')}</label>
                          <PromptTextInput id="vc-emo-text" data-testid="voice-creator-emotion-text" lang={language} value={draft.emotionText} onChange={(next) => patchDraft({ emotionText: next })} />
                        </div>
                      )}
                      {draft.emotionMode === 'vector' && (
                        <div className="vc-field is-wide vc-vector-grid">
                          {draft.emotionVector.map((value, index) => (
                            <div key={index} className="vc-range-row">
                              <span>{t(EMO_LABEL_KEYS[index])}</span>
                              <input type="range" min="0" max="1" step="0.01" value={value} data-testid={`voice-emotion-slider-${index}`} onChange={(event) => {
                                const next = draft.emotionVector.map((item, idx) => idx === index ? Number(event.target.value) : item)
                                patchDraft({ emotionVector: clampIndexTtsEmoVector(next).vector || next })
                              }} />
                              <span>{value.toFixed(2)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  <label className="vc-checkbox-row vc-field is-wide">
                    <input type="checkbox" data-testid="voice-creator-master" checked={draft.masterPostprocess} onChange={(event) => patchDraft({ masterPostprocess: event.target.checked })} />
                    <span>{t('vcMasterPostLabel')}</span>
                  </label>
                </div>
              </details>

              {draft.mode !== 'design' && showEmotionFields && draft.mode === 'combo' && (
                <div className="vc-field-hint" style={{ marginTop: 8 }}>{t('vcNoticeComboRef')}</div>
              )}

              <div className="vc-mode-actions vc-preview-cta-row">
                <button
                  type="button"
                  className="btn btn-sm vc-btn-primary vc-btn-lg"
                  data-testid="btn-voice-create-preview"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handlePreview()}
                >
                  <StudioIcon name="play" size={12} /> {busyAction === 'preview' ? `${t('vcPreviewBusy')} ${busyElapsedSec.toFixed(1)}s` : t('vcPreviewBtn')}
                </button>
                <kbd className="vc-kbd">{t('vcKbdHint')}</kbd>
                {!engineReadyForMode && (
                  <>
                    <span className="vc-field-hint" data-testid="voice-mode-engine-warning">{t('vcEngineNotReadyForMode')}</span>
                    <button type="button" className="btn btn-xs" onClick={openConfigPanel}>{t('vcOpenConfigAction')}</button>
                  </>
                )}
              </div>
            </section>
          </div>

          <div className="vc-column">
            <section className="vc-card vc-side-card">
              <div className="vc-side-tabs" role="tablist">
                <button type="button" role="tab" aria-selected={sideTab === 'library'} className={`vc-side-tab ${sideTab === 'library' ? 'is-active' : ''}`} data-testid="voice-side-tab-library" onClick={() => setSideTab('library')}>
                  {t('vcSideLibrary')} <span className="vc-chip" data-testid="voice-library-count">{libraryItems.length}</span>
                </button>
                <button type="button" role="tab" aria-selected={sideTab === 'shots'} className={`vc-side-tab ${sideTab === 'shots' ? 'is-active' : ''}`} data-testid="voice-side-tab-shots" onClick={() => setSideTab('shots')}>
                  {t('vcSideShots')}
                </button>
                <button type="button" role="tab" aria-selected={sideTab === 'bible'} className={`vc-side-tab ${sideTab === 'bible' ? 'is-active' : ''}`} data-testid="voice-side-tab-bible" onClick={() => setSideTab('bible')}>
                  {t('vcSideBible')}
                </button>
              </div>

              {sideTab === 'library' && (
                <div className="vc-side-panel" data-testid="voice-side-panel-library">
                  <div className="vc-library-toolbar">
                    <PromptTextInput data-testid="voice-library-search" lang={language} value={librarySearch} placeholder={t('vcSearchLibraryPlaceholder')} onChange={setLibrarySearch} />
                    <div className="vc-library-filter-row">
                      <select data-testid="voice-library-filter" value={libraryFilter} onChange={(event) => setLibraryFilter(event.target.value as 'all' | VoiceCreationMode)}>
                        <option value="all">{t('vcFilterAllModes')}</option>
                        <option value="design">{t('vcModeDesign')}</option>
                        <option value="clone">{t('vcModeClone')}</option>
                        <option value="indextts">{t('vcModeIndex')}</option>
                        <option value="combo">{t('vcModeCombo')}</option>
                      </select>
                      <select data-testid="voice-library-sort" value={librarySort} onChange={(event) => setLibrarySort(event.target.value as 'recent' | 'name')}>
                        <option value="recent">{t('vcSortRecent')}</option>
                        <option value="name">{t('vcSortName')}</option>
                      </select>
                    </div>
                  </div>

                  {selectedCharacterId && (
                    <div className="vc-editing-box" data-testid="voice-editing-banner">
                      <div>{t('vcEditingVoiceHint')}</div>
                      <button type="button" className="btn btn-xs" data-testid="btn-voice-save-as-new" disabled={!previewFresh || Boolean(busyAction)} onClick={() => void handleSaveVoice(true)}>
                        <StudioIcon name="plus" size={11} /> {t('vcSaveAsNewBtn')}
                      </button>
                    </div>
                  )}

                  {libraryItems.length === 0 ? (
                    <div className="vc-empty" data-testid="voice-library-empty">{t('vcLibraryEmpty')}</div>
                  ) : filteredLibraryItems.length === 0 ? (
                    <div className="vc-empty" data-testid="voice-library-no-match">
                      <div>{t('vcLibraryNoMatch')}</div>
                      <button type="button" className="btn btn-xs" style={{ marginTop: 8 }} data-testid="btn-voice-clear-library-filter" onClick={() => { setLibrarySearch(''); setLibraryFilter('all') }}>{t('vcFilterAllModes')}</button>
                    </div>
                  ) : (
                    <div className="vc-library-list">
                      {filteredLibraryItems.map((item) => {
                        const profile = item.voiceProfile || {}
                        const creator = (profile.emoPresets as Record<string, unknown> | undefined)?.creator as Record<string, unknown> | undefined
                        const previewPath = typeof creator?.previewWavPath === 'string' ? creator.previewWavPath : ''
                        const confirming = deleteConfirmId === item.id
                        return (
                          <article key={item.id} className={`vc-voice-card ${selectedCharacterId === item.id ? 'is-active' : ''}`} data-testid="voice-library-item" data-voice-id={item.id}>
                            <div className="vc-voice-head">
                              <strong title={item.name}>{item.name}</strong>
                              <span className="vc-chip">{String(profile.engine || 'indextts')}</span>
                            </div>
                            <p className="vc-voice-desc">{String(profile.voiceDescription || '')}</p>
                            <div className="vc-voice-meta">
                              {profile.medianF0Hz ? <span>{t('vcMetaF0')} {Math.round(Number(profile.medianF0Hz))}Hz</span> : null}
                              <span>{String(creator?.language || 'zh').toUpperCase()}</span>
                            </div>
                            <div className="vc-card-actions">
                              <button type="button" className="btn btn-xs" data-testid="voice-item-audition" onClick={() => handleLoadVoice(item, true)}><StudioIcon name="play" size={10} /> {t('vcAuditionVoice')}</button>
                              <button type="button" className="btn btn-xs" data-testid="voice-item-load" onClick={() => handleLoadVoice(item, false)}>{t('vcLoadVoice')}</button>
                              <button type="button" className={`btn btn-xs ${confirming ? 'vc-danger-btn' : ''}`} data-testid="voice-item-delete" data-confirm={confirming ? '1' : '0'} disabled={Boolean(busyAction)} onClick={() => handleDeleteClick(item)}>
                                {confirming ? t('vcConfirmDeleteBtn') : t('vcDeleteVoice')}
                              </button>
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  )}
                  <div className="vc-field-hint" style={{ marginTop: 8 }}>{t('vcDeleteNote')}</div>
                  <div className="vc-field-hint">{t('vcVoiceLibraryPath')}</div>
                </div>
              )}

              {sideTab === 'shots' && (
                <div className="vc-side-panel" data-testid="voice-side-panel-shots">
                  <div className="vc-segmented">
                    <button type="button" className={shotMode === 'single' ? 'is-active' : ''} data-testid="voice-shot-mode-single" onClick={() => setShotMode('single')}>{t('vcShotModeSingle')}</button>
                    <button
                      type="button"
                      className={shotMode === 'batch' ? 'is-active' : ''}
                      data-testid="voice-shot-mode-batch"
                      onClick={() => {
                        setShotMode('batch')
                        if (batchSelectedIds.length === 0) {
                          setBatchSelectedIds(shotOptions.filter((item) => !batchDialogueOnly || (item.dialogue || '').trim()).map((item) => item.id))
                        }
                      }}
                    >
                      {t('vcShotModeBatch')}
                    </button>
                  </div>

                  {shotMode === 'single' ? (
                    <div className="vc-form-grid">
                      <div className="vc-field is-wide">
                        <label htmlFor="vc-shot-id">{t('vcSelectShot')}</label>
                        <select
                          id="vc-shot-id"
                          data-testid="voice-shot-select"
                          value={shotId}
                          onChange={(event) => {
                            const nextId = event.target.value
                            setShotId(nextId)
                            const shot = shotOptions.find((item) => item.id === nextId)
                            setShotLine(shot?.dialogue || draft.sampleText)
                          }}
                        >
                          <option value="">-- {t('vcSelectShot')} --</option>
                          {shotOptions.map((shot) => <option key={shot.id} value={shot.id}>{shot.code} · {shot.title}</option>)}
                        </select>
                      </div>
                      <div className="vc-field is-wide">
                        <label htmlFor="vc-shot-line">{t('vcShotLineLabel')}</label>
                        <PromptTextarea id="vc-shot-line" data-testid="voice-shot-line" lang={language} value={shotLine} onChange={(next) => setShotLine(next)} className="vc-textarea" />
                      </div>
                    </div>
                  ) : (
                    <div className="vc-batch-panel" data-testid="voice-batch-panel">
                      <label className="vc-checkbox-row">
                        <input type="checkbox" data-testid="voice-batch-dialogue-only" checked={batchDialogueOnly} onChange={(event) => setBatchDialogueOnly(event.target.checked)} />
                        <span>{t('vcBatchDialogueOnlyLabel')}</span>
                      </label>
                      <div className="vc-batch-toolbar">
                        <span className="vc-field-hint" data-testid="voice-batch-selected-count">{t('vcBatchSelectedCount', { count: effectiveBatchIds.length, total: batchPool.length })}</span>
                        <div className="vc-inline-actions">
                          <button type="button" className="btn btn-xs" data-testid="btn-voice-batch-select-all" onClick={() => setBatchSelectedIds(batchPool.map((item) => item.id))}>{t('vcBatchSelectAll')}</button>
                          <button type="button" className="btn btn-xs" data-testid="btn-voice-batch-select-none" onClick={() => setBatchSelectedIds([])}>{t('vcBatchSelectNone')}</button>
                        </div>
                      </div>
                      <div className="vc-batch-list">
                        {batchPool.map((shot) => {
                          const checked = batchSelectedIds.includes(shot.id)
                          return (
                            <label key={shot.id} className="vc-batch-row">
                              <input type="checkbox" data-testid="voice-batch-shot-checkbox" value={shot.id} checked={checked} onChange={() => setBatchSelectedIds((prev) => prev.includes(shot.id) ? prev.filter((id) => id !== shot.id) : [...prev, shot.id])} />
                              <span className="vc-batch-shot-code">{shot.code}</span>
                              <span className="vc-batch-shot-title" title={shot.dialogue || shot.title}>{shot.dialogue || shot.title}</span>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  <div className="vc-form-grid" style={{ marginTop: 10 }}>
                    <div className="vc-field is-wide">
                      <label htmlFor="vc-shot-engine">{t('vcShotEngineLabel')}</label>
                      <select id="vc-shot-engine" data-testid="voice-shot-engine" value={shotEngine} onChange={(event) => setShotEngine(event.target.value as 'indextts' | 'voxcpm2')}>
                        <option value="indextts">IndexTTS 2.5</option>
                        <option value="voxcpm2">VoxCPM2</option>
                      </select>
                    </div>
                    <label className="vc-checkbox-row vc-field is-wide">
                      <input type="checkbox" data-testid="voice-shot-lipsync" checked={shotLipSync} onChange={(event) => setShotLipSync(event.target.checked)} />
                      <span>{t('vcLipSyncLabel')}</span>
                    </label>
                    <label className="vc-checkbox-row vc-field is-wide">
                      <input type="checkbox" data-testid="voice-shot-timeline" checked={shotTimeline} onChange={(event) => setShotTimeline(event.target.checked)} />
                      <span>{t('vcAddToTimelineLabel')}</span>
                    </label>
                  </div>

                  {shotMode === 'single' ? (
                    <button type="button" className="btn btn-xs vc-btn-primary" style={{ marginTop: 10 }} data-testid="btn-voice-apply-shot" disabled={Boolean(busyAction)} onClick={() => void handleApplyToShot()}>
                      <StudioIcon name="play" size={11} /> {t('vcApplyToShotBtn')}
                    </button>
                  ) : (
                    <div className="vc-batch-actions">
                      <button type="button" className="btn btn-xs vc-btn-primary" data-testid="btn-voice-batch-start" disabled={Boolean(busyAction) || effectiveBatchIds.length === 0} onClick={() => void handleBatchApply()}>
                        <StudioIcon name="play" size={11} /> {t('vcBatchStartBtn')}
                      </button>
                      {busyAction === 'batch' && (
                        <button type="button" className="btn btn-xs" data-testid="btn-voice-batch-cancel" onClick={() => { batchCancelRef.current = true }}>{t('vcBatchCancelBtn')}</button>
                      )}
                    </div>
                  )}

                  {batchProgress && (
                    <div className="vc-batch-progress-box" data-testid="voice-batch-progress" data-done={batchProgress.done} data-total={batchProgress.total} data-failed={batchProgress.failed}>
                      <div className="vc-field-hint">{t('vcBatchProgressLabel', { done: batchProgress.done, total: batchProgress.total, failed: batchProgress.failed })}</div>
                      <div className="vc-progress-track"><div className="vc-progress-fill" style={{ width: `${batchProgress.total > 0 ? (batchProgress.done / batchProgress.total) * 100 : 0}%` }} /></div>
                      <div className="vc-batch-status-list">
                        {batchItems.map((item) => (
                          <div key={item.shotId} className="vc-batch-status-item" data-testid="voice-batch-item" data-status={item.status} title={item.error || shotMapForBatch.get(item.shotId)?.title || ''}>
                            <span>{shotMapForBatch.get(item.shotId)?.code || item.shotId}</span>
                            <span>{item.status === 'running' ? t('vcBatchItemRunning') : item.status === 'ok' ? t('vcBatchItemOk') : item.status === 'fail' ? t('vcBatchItemFail') : t('vcBatchItemPending')}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {sideTab === 'bible' && (
                <div className="vc-side-panel" data-testid="voice-side-panel-bible">
                  <div className="vc-field-hint" style={{ marginBottom: 8 }}>
                    {t('vcRefUsedLabel')}: {activeReferenceAudio || t('vcNoRefLoaded')}
                  </div>
                  {otherBibles.length === 0 && <div className="vc-field-hint" style={{ marginBottom: 8 }}>{t('vcNoTargetBible')}</div>}
                  <div className="vc-form-grid">
                    <div className="vc-field is-wide">
                      <label htmlFor="vc-bible-select">{t('vcSelectBible')}</label>
                      <select id="vc-bible-select" data-testid="voice-target-bible-select" value={targetBibleId} onChange={(event) => setTargetBibleId(event.target.value)}>
                        <option value="">-- {t('vcSelectBible')} --</option>
                        {otherBibles.map((bible) => <option key={bible.id} value={bible.id}>{bible.title} ({bible.id}) · {t('vcBibleCharCount', { count: bible.characters?.length || 0 })}</option>)}
                      </select>
                    </div>
                    <div className="vc-field is-wide">
                      <div className="vc-inline-actions" style={{ flexWrap: 'nowrap' }}>
                        <input data-testid="voice-new-bible-title" value={newBibleTitle} placeholder={t('vcNewBiblePlaceholder')} onChange={(event) => setNewBibleTitle(event.target.value)} style={{ flex: 1 }} />
                        <button type="button" className="btn btn-xs" data-testid="btn-voice-create-bible" disabled={!newBibleTitle.trim() || Boolean(busyAction)} onClick={() => void handleCreateTargetBible()}>{t('vcCreateBibleBtn')}</button>
                      </div>
                    </div>
                  </div>
                  <button type="button" className="btn btn-xs vc-btn-primary" data-testid="btn-voice-bind-bible" disabled={!targetBibleId || Boolean(busyAction)} onClick={() => void handleBindToBible()}>{t('vcBindBibleBtn')}</button>
                </div>
              )}
            </section>

            <div className="vc-field-hint" style={{ padding: '0 4px' }}>
              <button type="button" className="btn btn-xs" data-testid="btn-voice-refresh-shots" disabled={Boolean(busyAction)} onClick={() => void refreshShots()}>
                <StudioIcon name="refresh" size={11} /> {t('vcRefreshShots')}
              </button>
            </div>
          </div>
        </div>
      </div>

      <footer className="vc-audition-dock" data-testid="voice-audition-dock">
        <div className="vc-dock-player" data-testid="voice-preview-box">
          <div className="vc-dock-head">
            <strong><StudioIcon name="waves" size={13} /> {t('vcAuditionDockTitle')}</strong>
            {lastOutcome?.engineUsed && <span className="vc-chip">{lastOutcome.engineUsed}</span>}
            {previewUrl && (
              <>
                <span className="vc-chip">{t('voiceDuration')}: {lastOutcome?.durationSec ? `${lastOutcome.durationSec.toFixed(2)}s` : '--'}</span>
                {lastOutcome?.medianF0Hz ? <span className="vc-chip">F0 {Math.round(lastOutcome.medianF0Hz)}Hz</span> : null}
                {qcReport && <span className={`vc-chip vc-qc-${qcReport.verdict}`}>QC: {qcReport.verdict}</span>}
                {reusedWorker !== null && <span className="vc-chip">{t(reusedWorker ? 'vcReusedWorker' : 'vcColdWorker')}</span>}
              </>
            )}
            {isPlaying && <span className="vc-chip vc-playing-chip">{t('vcPlayingBadge')}</span>}
          </div>

          {previewUrl ? (
            <>
              <div className="vc-wave-row">
                <button type="button" className="btn btn-xs vc-dock-play-btn" data-testid="btn-voice-dock-play" onClick={toggleDockPlay} aria-label={isPlaying ? 'pause' : 'play'}>
                  <StudioIcon name={isPlaying ? 'pause' : 'play'} size={12} />
                </button>
                <div
                  className="vc-waveform"
                  data-testid="voice-waveform"
                  role="slider"
                  aria-label="waveform"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(playheadRatio * 100)}
                  tabIndex={0}
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
                    const el = audioRef.current
                    const dur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (lastOutcome?.durationSec || 0)
                    if (el && dur > 0) el.currentTime = ratio * dur
                    setPlayheadRatio(ratio)
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                    event.preventDefault()
                    const el = audioRef.current
                    const dur = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (lastOutcome?.durationSec || 0)
                    if (!el || dur <= 0) return
                    const ratio = Math.max(0, Math.min(1, (el.currentTime / dur) + (event.key === 'ArrowRight' ? 0.05 : -0.05)))
                    el.currentTime = ratio * dur
                    setPlayheadRatio(ratio)
                  }}
                >
                  {(wavePeaks.length > 0 ? wavePeaks : Array.from({ length: 64 }, () => 0.2)).map((peak, index, arr) => (
                    <span
                      key={index}
                      className={`vc-wave-bar ${index / arr.length <= playheadRatio ? 'is-played' : ''}`}
                      style={{ height: `${Math.max(12, Math.round(peak * 100))}%` }}
                    />
                  ))}
                </div>
              </div>
              <audio
                ref={audioRef}
                key={previewUrl}
                controls
                src={previewUrl}
                data-testid="voice-preview-audio"
                className="vc-native-audio"
                onLoadedMetadata={() => {
                  if (audioRef.current) audioRef.current.playbackRate = playbackRate
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onTimeUpdate={(event) => {
                  const el = event.currentTarget
                  if (Number.isFinite(el.duration) && el.duration > 0) setPlayheadRatio(el.currentTime / el.duration)
                }}
              />
            </>
          ) : (
            <div className="vc-field-hint vc-dock-empty" data-testid="voice-preview-empty">{t('vcNoPreview')}</div>
          )}
        </div>

        <div className="vc-dock-controls">
          <div className="vc-dock-row">
            <label className="vc-mini-label" htmlFor="vc-take-select">{t('vcTakesLabel')}</label>
            <select id="vc-take-select" data-testid="voice-take-select" value={activeTakeId} disabled={takes.length === 0} onChange={(event) => handleSelectTake(event.target.value)}>
              {takes.length === 0 ? <option value="">{t('vcNoTakesShort')}</option> : null}
              {takes.map((item, index) => (
                <option key={item.id} value={item.id}>{t('vcTakeOption', { index: takes.length - index, time: new Date(item.createdAt).toLocaleTimeString(isZh ? 'zh-CN' : 'en-US', { hour12: false }) })}</option>
              ))}
            </select>
            <button type="button" className="btn btn-xs" data-testid="btn-voice-use-take-draft" disabled={!activeTake || activeTake.draftSignature === signature} onClick={handleUseTakeDraft}>{t('vcUseTakeDraftBtn')}</button>
          </div>
          <div className="vc-dock-row">
            <button type="button" className="btn btn-xs" data-testid="btn-voice-rate" title={t('vcRateBtnTitle')} onClick={cyclePlaybackRate}>{playbackRate}x</button>
            <button type="button" className={`btn btn-xs ${autoPlay ? 'vc-toggle-on' : ''}`} data-testid="btn-voice-autoplay" aria-pressed={autoPlay} onClick={() => setAutoPlay((prev) => !prev)}>{t('vcAutoplayBtn')}</button>
            <span className="vc-mini-label">{t('vcReverbAuditionLabel')}</span>
            <div className="vc-segmented vc-segmented-sm">
              {(['none', 'room_045s', 'stage_pa_15s'] as VoiceReverbPreset[]).map((preset) => (
                <button key={preset} type="button" className={auditionReverb === preset ? 'is-active' : ''} data-testid="voice-dock-reverb" data-reverb={preset} disabled={!lastOutcome?.wavPath || reverbBusy} onClick={() => void handleDockReverb(preset)}>
                  {preset === 'none' ? t('vcReverbNone') : preset === 'room_045s' ? t('vcReverbRoom') : t('vcReverbStage')}
                </button>
              ))}
            </div>
          </div>
          <div className="vc-dock-row vc-dock-file-row">
            <button type="button" className="btn btn-xs" data-testid="btn-voice-copy-wav" disabled={!lastOutcome?.wavPath} onClick={() => void handleCopyWavPath()}><StudioIcon name="clipboard" size={11} /> {t('vcCopyPathBtn')}</button>
            <button type="button" className="btn btn-xs" data-testid="btn-voice-reveal-wav" disabled={!lastOutcome?.wavPath} onClick={handleRevealWav}><StudioIcon name="folder" size={11} /> {t('vcRevealWavBtn')}</button>
            {auditionReverb !== 'none' && <span className="vc-field-hint">{t('vcPreviewingReverbHint')}</span>}
          </div>
        </div>

        <div className="vc-dock-save">
          <button type="button" className="btn btn-sm vc-btn-primary" data-testid="btn-voice-save-library" disabled={!previewFresh || Boolean(busyAction)} onClick={() => void handleSaveVoice(false)}>
            <StudioIcon name="check" size={12} /> {t('vcSaveVoiceBtn')}
          </button>
          <div className="vc-dock-secondary-actions">
            <button
              type="button"
              className="btn btn-xs"
              data-testid="btn-voice-new-draft"
              onClick={() => {
                setDraft(createDefaultVoiceDraft(draftLocale))
                setSelectedCharacterId('')
                setLoadedReferenceAudio('')
                setPreviewSignature('')
                setValidationErrors([])
                setErrorMessage('')
              }}
            >
              {t('vcNewVoiceBtn')}
            </button>
            {onImportAudioToTimeline && (
              <button type="button" className="btn btn-xs" data-testid="btn-voice-add-timeline" disabled={!lastOutcome?.wavPath || Boolean(busyAction)} onClick={() => void handleAddPreviewToTimeline()}>
                {t('vcAddToTimelineBtn')}
              </button>
            )}
          </div>
          {!previewFresh && previewUrl && <div className="vc-field-hint vc-dock-hint">{t('vcSaveHint')}</div>}
        </div>
      </footer>
    </div>
  )
}

export const VoiceCreatorStage: React.FC<VoiceCreatorStageProps> = (props) => (
  <StudioI18nProvider lang={props.language}>
    <VoiceCreatorContent {...props} />
  </StudioI18nProvider>
)
