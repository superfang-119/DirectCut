import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  DetectedLocalModels,
  MagicAuthRequired,
  MagicConfig,
  MagicEffort,
  MagicProviderKind,
  MagicRunResult
} from '../../../preload/index.d'
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  agentColor,
  parseProjectSafe,
  prefersReducedMotion,
  synthesizeShowPlanFromProjects,
  type MagicNotePayload,
  type MagicShowPlan,
  type MagicStageEvent
} from '../types/magicAnim'
import type { MagicHistoryEntry, Project } from '../types/project'
import { SparkIcon } from './Icons'
import { readBrandStorage, writeBrandStorage } from '../../../shared/brand'
import { computeProjectContentHash } from '../../../shared/mcpBridgeHelpers'
import { buildPartialProposalProject, stripMagicHistoryForRollback } from '../../../shared/magicLoopHelpers'

interface MentionCandidate {
  token: string
  kind: 'playhead' | 'selected' | 'inout' | 'track' | 'folder' | 'marker' | 'clip' | 'media'
  detail: string
}

// Preserves MagicBar draft text cleanly across close / reopen cycles
let persistedMagicDraft = ''

const EFFORT_STORAGE_KEY = 'directcut.magicEffort.v1'

function loadStoredEffort(): MagicEffort {
  const v = readBrandStorage(EFFORT_STORAGE_KEY, 'openeditroom.magicEffort.v1')
  if (v === 'low' || v === 'high') return v
  return 'medium'
}

type MagicEngineTier = 'local' | 'cli' | 'api'

function providerToEngineTier(p: MagicProviderKind): MagicEngineTier {
  if (p === 'fastpath') return 'local'
  if (p === 'claude-cli' || p === 'codex-cli') return 'cli'
  return 'api'
}

const MENTION_TOKEN_RE = /@(?:playhead|selected|in-out|(?:track|folder|marker|clip|media):[^\s]+)/g

interface MagicIdeaCategory {
  id: string
  labelZh: string
  labelEn: string
  items: Array<{ labelZh: string; labelEn: string; promptZh: string; promptEn: string }>
}

const MAGIC_IDEAS_MENU: MagicIdeaCategory[] = [
  {
    id: 'pacing',
    labelZh: '剪辑与节奏',
    labelEn: 'Pacing & Cuts',
    items: [
      {
        labelZh: '一键去除气口静音',
        labelEn: 'Remove speech silences',
        promptZh: '切除当前时间轴里超过 0.45 秒的静音空白，并收拢间隙',
        promptEn: 'Remove silences longer than 0.45s across the timeline and close gaps'
      },
      {
        labelZh: '按 2.5 秒紧凑快剪',
        labelEn: 'Tight 2.5s highlight montage',
        promptZh: '把 @track:V1 上的素材整理成每段约 2.5 秒的紧凑快剪并对齐节拍',
        promptEn: 'Trim clips on @track:V1 into a tight 2.5s montage aligned to the beat'
      },
      {
        labelZh: '在播放头处切分并加速',
        labelEn: 'Split & speed ramp at playhead',
        promptZh: '在 @playhead 处切开 @selected ，后半段设为 1.5x 变速并保持音调',
        promptEn: 'Split @selected at @playhead and speed up the second half to 1.5x with pitch preserved'
      }
    ]
  },
  {
    id: 'color',
    labelZh: '调色与影调',
    labelEn: 'Color & Looks',
    items: [
      {
        labelZh: '电影暖金胶片感',
        labelEn: 'Warm cinematic film look',
        promptZh: '给 @selected 应用电影暖金风格，微提对比度与自然饱和度并保留高光层次',
        promptEn: 'Apply a warm cinematic film grade to @selected with gentle contrast and natural saturation'
      },
      {
        labelZh: '统一全片曝光与白平衡',
        labelEn: 'Match exposure across V1',
        promptZh: '检查 @track:V1 所有片段的明暗反差，统一曝光与冷暖色调',
        promptEn: 'Balance exposure and white balance consistently across all clips on @track:V1'
      },
      {
        labelZh: '低饱和冷调纪录片风',
        labelEn: 'Cool documentary look',
        promptZh: '把 @selected 调成低饱和冷青纪录片影调，略压暗部',
        promptEn: 'Grade @selected with a desaturated cool documentary look and deeper shadows'
      }
    ]
  },
  {
    id: 'audio',
    labelZh: '字幕与声音',
    labelEn: 'Captions & Audio',
    items: [
      {
        labelZh: '人声闪避背景音乐',
        labelEn: 'Duck music under voice',
        promptZh: '开启 A2 背景音乐对 A1 人声的自动闪避（-12dB），并将响度均衡到 -14 LUFS',
        promptEn: 'Enable -12dB ducking on @track:A2 under @track:A1 and normalize loudness to -14 LUFS'
      },
      {
        labelZh: '开启人声降噪并清理底噪',
        labelEn: 'Isolate voice & clean noise',
        promptZh: '对 @selected 启用人声隔离降噪，并加上 0.25s 音频淡入淡出',
        promptEn: 'Enable Voice Isolation on @selected and add 0.25s audio fade-in and fade-out'
      },
      {
        labelZh: '在开头加片头大字',
        labelEn: 'Add opening title card',
        promptZh: '在 @playhead 处添加 3 秒现代无衬线标题文字，居中偏下显示并带轻微描边',
        promptEn: 'Add a clean 3-second title at @playhead centered with subtle outline'
      }
    ]
  },
  {
    id: 'motion',
    labelZh: '转场与镜头运动',
    labelEn: 'Transitions & Motion',
    items: [
      {
        labelZh: '为所有接缝加 0.4s 叠化',
        labelEn: 'Add 0.4s dissolves to cuts',
        promptZh: '在 @track:V1 相邻片段接缝处添加 0.4 秒平滑叠化转场',
        promptEn: 'Add 0.4s smooth dissolve transitions between consecutive clips on @track:V1'
      },
      {
        labelZh: '缓慢推镜头 Ken Burns',
        labelEn: 'Slow push-in zoom move',
        promptZh: '给 @selected 添加从 1.0x 到 1.12x 的平滑缓慢推镜头动态缩放',
        promptEn: 'Add a smooth 1.0x to 1.12x slow push-in zoom move on @selected'
      },
      {
        labelZh: '工程一键体检并自动修复',
        labelEn: 'Run health check & auto-fix',
        promptZh: '对当前工程执行完整健康体检，自动修复黑场空隙与响度异常',
        promptEn: 'Run project health check and auto-fix black gaps and loudness issues'
      }
    ]
  }
]

function renderHighlightedPrompt(text: string): React.ReactNode {
  if (!text) return ' '
  const out: React.ReactNode[] = []
  let last = 0
  let idx = 0
  for (const m of text.matchAll(MENTION_TOKEN_RE)) {
    const start = m.index ?? 0
    if (start > last) {
      out.push(<React.Fragment key={`t-${idx++}`}>{text.slice(last, start)}</React.Fragment>)
    }
    out.push(
      <mark key={`m-${idx++}`} className="magic-at-hl">
        {m[0]}
      </mark>
    )
    last = start + m[0].length
  }
  if (last < text.length) {
    out.push(<React.Fragment key={`t-${idx++}`}>{text.slice(last)}</React.Fragment>)
  }
  if (text.endsWith('\n')) {
    out.push(<React.Fragment key="nl-pad">{'\n '}</React.Fragment>)
  }
  return out
}

interface MagicBarProps {
  open: boolean
  project: Project
  language: AppLanguage
  playheadRef: React.MutableRefObject<number>
  selectedClipId: string | null
  swarmEnabled: boolean
  onSwarmEnabledChange: (next: boolean) => void
  onClose: () => void
  onAutoEdit?: () => void
  onRecordHistory: (entry: MagicHistoryEntry) => void
  onToast: (msg: string) => void
  onMagicStageChange?: (ev: MagicStageEvent) => void
  onStartShowPlan?: (plan: MagicShowPlan) => void
  onMagicNote?: (note: MagicNotePayload) => void
  onApplyPartialProject?: (roomJson: string) => void
}

function extractAtQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const at = before.lastIndexOf('@')
  if (at < 0) return null
  if (at > 0 && !/\s/.test(before[at - 1])) return null
  const fragment = before.slice(at + 1)
  if (/\s/.test(fragment)) return null
  return { start: at, query: fragment }
}

function summarizeDiffItem(item: Record<string, unknown>): string {
  const name = typeof item.name === 'string' ? item.name : typeof item.id === 'string' ? item.id.slice(0, 8) : 'clip'
  const kind = typeof item.kind === 'string' ? item.kind : ''
  const fields = Array.isArray(item.fields) ? item.fields.join(', ') : ''
  if (fields) return `${name} (${fields})`
  if (kind) return `${name} [${kind}]`
  return name
}

interface ProposalDiffItem {
  key: string
  clipId: string
  kind: 'add' | 'mod' | 'rem'
  label: string
}

function extractProposalItems(
  d: { added?: Array<Record<string, unknown>>; modified?: Array<Record<string, unknown>>; removed?: Array<Record<string, unknown>> } | null | undefined
): ProposalDiffItem[] {
  if (!d) return []
  const out: ProposalDiffItem[] = []
  ;(d.added ?? []).forEach((item, i) => {
    const clipId = typeof item.id === 'string' && item.id ? item.id : `add_${i}`
    out.push({ key: `a:${clipId}:${i}`, clipId, kind: 'add', label: summarizeDiffItem(item) })
  })
  ;(d.modified ?? []).forEach((item, i) => {
    const clipId = typeof item.id === 'string' && item.id ? item.id : `mod_${i}`
    out.push({ key: `m:${clipId}:${i}`, clipId, kind: 'mod', label: summarizeDiffItem(item) })
  })
  ;(d.removed ?? []).forEach((item, i) => {
    const clipId = typeof item.id === 'string' && item.id ? item.id : `rem_${i}`
    out.push({ key: `r:${clipId}:${i}`, clipId, kind: 'rem', label: summarizeDiffItem(item) })
  })
  return out
}

function computeProposalStaleFingerprint(proj: Project): string {
  return computeProjectContentHash(
    JSON.stringify({
      clips: proj.clips,
      videoTracks: proj.videoTracks,
      audioTracks: proj.audioTracks,
      captions: proj.captions,
      markers: proj.markers
    })
  )
}

export const MagicBar: React.FC<MagicBarProps> = ({
  open,
  project,
  language,
  playheadRef,
  selectedClipId,
  swarmEnabled,
  onSwarmEnabledChange,
  onClose,
  onAutoEdit,
  onRecordHistory,
  onToast,
  onMagicStageChange,
  onStartShowPlan,
  onMagicNote,
  onApplyPartialProject
}) => {
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'
  const [prompt, setPrompt] = useState(() => persistedMagicDraft)
  const [historyNavIdx, setHistoryNavIdx] = useState<number>(-1)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<MagicRunResult | null>(null)
  const [draftBaseFingerprint, setDraftBaseFingerprint] = useState<string>('')
  const [proposalCheckedIds, setProposalCheckedIds] = useState<Set<string>>(new Set())
  const [showSettings, setShowSettings] = useState(false)
  const [showIdeas, setShowIdeas] = useState(false)
  const [activeIdeaCat, setActiveIdeaCat] = useState<string>(MAGIC_IDEAS_MENU[0].id)
  const [config, setConfig] = useState<MagicConfig>({
    provider: 'auto',
    baseUrl: '',
    apiKey: '',
    model: '',
    previewInDraft: true,
    swarmEnabled: true,
    effort: loadStoredEffort()
  })
  const [effort, setEffort] = useState<MagicEffort>(() => loadStoredEffort())
  const [authPending, setAuthPending] = useState<(MagicAuthRequired & { pendingPrompt: string; loginLaunched?: boolean }) | null>(null)
  const [detected, setDetected] = useState<DetectedLocalModels | null>(null)
  const [detectBusy, setDetectBusy] = useState(false)
  const [mentionState, setMentionState] = useState<{ start: number; query: string } | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const isComposingRef = useRef(false)
  const activeDraftRef = useRef<string>('')
  const dismissedRef = useRef(false)

  const handleDismiss = useCallback(() => {
    dismissedRef.current = true
    setShowIdeas(false)
    if (busy) {
      void window.directCut?.abortMagic?.()
      onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
    }
    if (activeDraftRef.current) {
      void window.directCut?.discardMagicDraft?.(activeDraftRef.current)
      activeDraftRef.current = ''
    }
    onClose()
  }, [busy, onClose, onMagicStageChange])

  const dialogRef = useDialogA11y(open, handleDismiss, { busy: false, focusContainer: false })

  const updatePromptValue = useCallback((next: string) => {
    persistedMagicDraft = next
    setPrompt(next)
  }, [])

  // Auto-resize multi-line textarea (2 to 6 rows smoothly) and keep highlight backdrop synced
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    const nextH = Math.max(42, Math.min(144, el.scrollHeight))
    el.style.height = `${nextH}px`
    if (backdropRef.current) {
      backdropRef.current.style.height = `${nextH}px`
      backdropRef.current.scrollTop = el.scrollTop
    }
  }, [prompt, open])

  useEffect(() => {
    if (!open) {
      dismissedRef.current = true
      setShowIdeas(false)
      return
    }
    dismissedRef.current = false
    if (!persistedMagicDraft.trim() && selectedClipId) {
      updatePromptValue('@selected ')
    } else if (persistedMagicDraft !== prompt) {
      setPrompt(persistedMagicDraft)
    }
    setHistoryNavIdx(-1)
    void window.directCut?.getMagicConfig?.().then((cfg) => {
      if (cfg) {
        setConfig(cfg)
        if (cfg.effort === 'low' || cfg.effort === 'medium' || cfg.effort === 'high') {
          setEffort(cfg.effort)
        }
        onSwarmEnabledChange(cfg.swarmEnabled)
      }
    })
    if (!detected) {
      void window.directCut?.detectLocalModels?.().then((res) => {
        if (res) setDetected(res)
      })
    }
    window.setTimeout(() => {
      const el = inputRef.current
      if (!el) return
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    }, 30)
  }, [open, onSwarmEnabledChange])

  // Discard unapplied draft cleanly if bar unmounts.
  useEffect(() => {
    const onExternalSync = (ev: Event): void => {
      const detail = (ev as CustomEvent<{ engine?: string; effort?: string; fromLocal?: boolean }>).detail
      if (!detail || detail.fromLocal) return
      void window.directCut?.getMagicConfig?.().then((cfg) => {
        if (cfg) {
          setConfig(cfg)
          if (cfg.effort === 'low' || cfg.effort === 'medium' || cfg.effort === 'high') {
            setEffort(cfg.effort)
          }
        }
      })
      if (detail.effort === 'low' || detail.effort === 'medium' || detail.effort === 'high') {
        setEffort(detail.effort)
      }
    }
    window.addEventListener('directcut:magic-config-sync', onExternalSync)
    return () => {
      window.removeEventListener('directcut:magic-config-sync', onExternalSync)
      if (activeDraftRef.current) {
        void window.directCut?.discardMagicDraft?.(activeDraftRef.current)
        activeDraftRef.current = ''
      }
    }
  }, [])

  const detectedMentionTokens = useMemo<string[]>(() => {
    const matches = prompt.match(MENTION_TOKEN_RE)
    return matches ? Array.from(new Set(matches)) : []
  }, [prompt])

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    if (!mentionState) return []
    const q = mentionState.query.toLowerCase()
    const all: MentionCandidate[] = [
      { token: '@playhead', kind: 'playhead', detail: `${playheadRef.current.toFixed(2)}s · ${ex.magicMentionPlayhead}` }
    ]
    if (selectedClipId) {
      const sel = project.clips.find((c) => c.id === selectedClipId)
      const selName = sel?.assetID
        ? project.assets.find((a) => a.id === sel.assetID)?.name || sel.kind
        : sel?.text?.string || sel?.kind || 'clip'
      all.push({ token: '@selected', kind: 'selected', detail: `${ex.magicMentionSelected} · ${selName}` })
    }
    if (project.inPoint !== undefined || project.outPoint !== undefined) {
      const i = (project.inPoint ?? 0).toFixed(1)
      const o = project.outPoint !== undefined ? project.outPoint.toFixed(1) : 'end'
      all.push({ token: '@in-out', kind: 'inout', detail: `${wb.magicInOutMention} · ${i}s–${o}s` })
    }
    project.videoTracks.forEach((_, idx) => {
      all.push({ token: `@track:V${idx + 1}`, kind: 'track', detail: `${ex.magicMentionVideoTrack} V${idx + 1}` })
    })
    project.audioTracks.forEach((_, idx) => {
      all.push({ token: `@track:A${idx + 1}`, kind: 'track', detail: `${ex.magicMentionAudioTrack} A${idx + 1}` })
    })
    ;(project.folders || []).forEach((fld) => {
      all.push({
        token: `@folder:${fld.name.replace(/\s+/g, '_')}`,
        kind: 'folder',
        detail: `${wb.magicFolderMention} · ${fld.assetIDs?.length ?? 0}`
      })
    })
    ;(project.markers || []).forEach((mk) => {
      all.push({
        token: `@marker:${mk.name.replace(/\s+/g, '_')}`,
        kind: 'marker',
        detail: `${mk.time.toFixed(2)}s · ${ex.magicMentionMarker}`
      })
    })
    // Disambiguate duplicate clip names with ·2 / ·3 suffixes
    const clipCountMap = new Map<string, number>()
    project.clips.forEach((c) => {
      const name = c.assetID
        ? project.assets.find((a) => a.id === c.assetID)?.name || c.id.slice(0, 6)
        : c.kind === 'text'
          ? c.text.string || 'Title'
          : c.kind
      const clean = name.replace(/\s+/g, '_')
      const cnt = (clipCountMap.get(clean) ?? 0) + 1
      clipCountMap.set(clean, cnt)
      const token = cnt > 1 ? `@clip:${clean}·${cnt}` : `@clip:${clean}`
      all.push({ token, kind: 'clip', detail: `${c.start.toFixed(1)}s · ${c.duration.toFixed(1)}s` })
    })
    const mediaCountMap = new Map<string, number>()
    project.assets.slice(0, 16).forEach((a) => {
      const clean = a.name.replace(/\s+/g, '_')
      const cnt = (mediaCountMap.get(clean) ?? 0) + 1
      mediaCountMap.set(clean, cnt)
      const token = cnt > 1 ? `@media:${clean}·${cnt}` : `@media:${clean}`
      all.push({ token, kind: 'media', detail: `${a.kind} · ${a.duration.toFixed(1)}s` })
    })

    if (!q) return all.slice(0, 10)
    return all
      .filter((c) => c.token.toLowerCase().includes(q) || c.detail.toLowerCase().includes(q))
      .slice(0, 10)
  }, [ex, wb, mentionState, project, playheadRef, selectedClipId])

  const insertMention = useCallback(
    (cand: MentionCandidate) => {
      const el = inputRef.current
      if (!mentionState) return
      const caret = el?.selectionStart ?? prompt.length
      const next = `${prompt.slice(0, mentionState.start)}${cand.token} ${prompt.slice(caret)}`
      updatePromptValue(next)
      setMentionState(null)
      setMentionIdx(0)
      const nextPos = mentionState.start + cand.token.length + 1
      window.setTimeout(() => {
        el?.focus()
        el?.setSelectionRange(nextPos, nextPos)
      }, 0)
    },
    [mentionState, prompt, updatePromptValue]
  )

  const handleSaveConfig = useCallback(
    async (patch: Partial<MagicConfig>) => {
      const updated = await window.directCut?.setMagicConfig?.(patch)
      if (updated) {
        setConfig(updated)
        if (typeof patch.swarmEnabled === 'boolean') {
          onSwarmEnabledChange(patch.swarmEnabled)
        }
      }
    },
    [onSwarmEnabledChange]
  )

  const handleDetectLocal = useCallback(async () => {
    setDetectBusy(true)
    try {
      const res = await window.directCut?.detectLocalModels?.()
      if (res) {
        setDetected(res)
        if (res.recommended && !config.model) {
          await handleSaveConfig({
            provider: res.recommended.provider,
            baseUrl: res.recommended.baseUrl,
            model: res.recommended.model
          })
          onToast(`${res.recommended.provider}: ${res.recommended.model}`)
        }
      }
    } finally {
      setDetectBusy(false)
    }
  }, [config.model, handleSaveConfig, onToast])

  const runPromptText = useCallback(
    async (rawText: string) => {
      const text = rawText.trim()
      if (busy) return
      // Empty submit triggers one-click Auto-Edit cleanly
      if (!text) {
        if (onAutoEdit) {
          handleDismiss()
          onAutoEdit()
        }
        return
      }
      dismissedRef.current = false
      setShowIdeas(false)
      setAuthPending(null)
      // Discard any stale unapplied draft before starting a new plan.
      if (activeDraftRef.current) {
        await window.directCut?.discardMagicDraft?.(activeDraftRef.current)
        activeDraftRef.current = ''
      }
      const baseProjSnapshot = project
      setBusy(true)
      setMentionState(null)
      onMagicStageChange?.({
        state: 'thinking',
        worker: 'Magic AI',
        color: agentColor('Magic AI'),
        activity: text.slice(0, 48)
      })
      try {
        const res = await window.directCut?.runMagic?.({
          prompt: text,
          playhead: playheadRef.current,
          selectedClipId: selectedClipId || undefined,
          previewInDraft: config.previewInDraft,
          effort
        })
        // Esc / dismissed guard: if user dismissed MagicBar while awaiting response, discard cleanly!
        if (dismissedRef.current) {
          if (res?.draftToken) {
            void window.directCut?.discardMagicDraft?.(res.draftToken)
          }
          onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
          return
        }
        if (!res) {
          onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
          return
        }
        if (res.aborted) {
          onMagicStageChange?.({ state: 'aborted', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
          return
        }
        setResult(res)
        if (res.draftToken) {
          activeDraftRef.current = res.draftToken
          setDraftBaseFingerprint(computeProposalStaleFingerprint(baseProjSnapshot))
          const items = extractProposalItems(res.diff)
          setProposalCheckedIds(new Set(items.map((it) => it.clipId)))
          if (res.diff?.ghostClips && res.diff.ghostClips.length > 0) {
            onMagicStageChange?.({
              state: 'thinking',
              worker: 'Magic AI',
              color: agentColor('Magic AI'),
              activity: ex.magicDraftReview,
              ghostClips: res.diff.ghostClips
            })
          } else {
            onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
          }
        }
        if (res.authRequired) {
          setAuthPending({ ...res.authRequired, pendingPrompt: text })
          if (res.authRequired.provider === 'api') {
            setShowSettings(true)
          }
          onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
        }
        if (res.needsConfig) {
          setShowSettings(true)
          onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
        }
        if (res.ok && res.appliedImmediately) {
          setAuthPending(null)
          updatePromptValue('')
          const summary = res.reply.split('\n')[0].slice(0, 120)
          const beforeRoomJson = stripMagicHistoryForRollback(baseProjSnapshot)
          const immediateItems = extractProposalItems(res.diff)
          const changedCount =
            immediateItems.length > 0
              ? immediateItems.length
              : Array.isArray(res.showPlan?.ops) && res.showPlan.ops.length > 0
                ? res.showPlan.ops.length
                : Array.isArray(res.stepOutputs) && res.stepOutputs.length > 0
                  ? res.stepOutputs.length
                  : undefined
          const pendingHistory = {
            prompt: text,
            mode: res.mode,
            summary,
            beforeRoomJson,
            ...(typeof changedCount === 'number' ? { changedCount } : {})
          }
          const canShow = swarmEnabled && !prefersReducedMotion() && Boolean(onStartShowPlan)

          if (canShow && res.showPlan && res.showPlan.ops && res.showPlan.ops.length > 0) {
            onClose()
            onStartShowPlan?.({ ...res.showPlan, ...(res.dag ? { dag: res.dag } : {}), historyEntry: pendingHistory })
          } else if (canShow && res.diff?.finalRoomJson) {
            const finalProj = parseProjectSafe(res.diff.finalRoomJson)
            if (finalProj) {
              const synth = synthesizeShowPlanFromProjects(baseProjSnapshot, finalProj, {
                worker: 'Magic AI',
                color: agentColor('Magic AI'),
                summary,
                detail: res.reply
              })
              if (res.diff.planOps && res.diff.planOps.length > 0) {
                synth.ops = res.diff.planOps
              }
              if (res.diff.ghostClips && res.diff.ghostClips.length > 0) {
                synth.ghostClips = res.diff.ghostClips
              }
              if (res.dag) synth.dag = res.dag
              synth.historyEntry = pendingHistory
              onClose()
              onStartShowPlan?.(synth)
            } else {
              onRecordHistory({ id: crypto.randomUUID(), time: Date.now(), ...pendingHistory })
              onMagicStageChange?.({ state: 'done', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
              onMagicNote?.({ agent: 'Magic AI', text: summary, detail: res.reply, changed: true, color: agentColor('Magic AI') })
            }
          } else {
            onRecordHistory({ id: crypto.randomUUID(), time: Date.now(), ...pendingHistory })
            onMagicStageChange?.({ state: 'done', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
            onMagicNote?.({ agent: 'Magic AI', text: summary, detail: res.reply, changed: true, color: agentColor('Magic AI') })
          }
          onToast(`Magic AI: ${summary.slice(0, 60)}`)
        } else if (!res.ok && !res.draftToken) {
          onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
        }
      } catch {
        onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
      } finally {
        setBusy(false)
      }
    },
    [
      busy,
      config.previewInDraft,
      effort,
      ex.magicDraftReview,
      handleDismiss,
      onAutoEdit,
      onClose,
      onMagicNote,
      onMagicStageChange,
      onRecordHistory,
      onStartShowPlan,
      onToast,
      playheadRef,
      project,
      selectedClipId,
      swarmEnabled,
      updatePromptValue
    ]
  )

  const handleSelectEffort = useCallback(
    (next: MagicEffort) => {
      setEffort(next)
      writeBrandStorage(EFFORT_STORAGE_KEY, next)
      void handleSaveConfig({ effort: next })
      window.dispatchEvent(new CustomEvent('directcut:magic-config-sync', { detail: { effort: next, fromLocal: true } }))
    },
    [handleSaveConfig]
  )

  const handleSelectEngineTier = useCallback(
    async (tier: MagicEngineTier) => {
      window.dispatchEvent(new CustomEvent('directcut:magic-config-sync', { detail: { engine: tier, fromLocal: true } }))
      if (tier === 'local') {
        await handleSaveConfig({ provider: 'fastpath' })
        return
      }
      if (tier === 'cli') {
        const curCli = config.provider === 'claude-cli' || config.provider === 'codex-cli' ? config.provider : null
        if (curCli && detected?.claudeCli && detected?.codexCli) {
          const nextCli = curCli === 'claude-cli' ? 'codex-cli' : 'claude-cli'
          await handleSaveConfig({ provider: nextCli, baseUrl: '', model: nextCli === 'claude-cli' ? 'claude' : 'codex' })
          return
        }
        if (detected?.claudeCli) {
          await handleSaveConfig({ provider: 'claude-cli', baseUrl: '', model: 'claude' })
          return
        }
        if (detected?.codexCli) {
          await handleSaveConfig({ provider: 'codex-cli', baseUrl: '', model: 'codex' })
          return
        }
        await handleSaveConfig({ provider: 'claude-cli', baseUrl: '', model: 'claude' })
        setShowSettings(true)
        return
      }
      // API & Ollama tier
      if (detected && detected.ollama.length > 0 && !config.apiKey) {
        await handleSaveConfig({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: detected.ollama[0] })
      } else if (detected && detected.lmstudio.length > 0 && !config.apiKey) {
        await handleSaveConfig({ provider: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', model: detected.lmstudio[0] })
      } else {
        await handleSaveConfig({ provider: config.apiKey ? 'openai' : 'auto' })
        if (!config.apiKey && !config.model) setShowSettings(true)
      }
    },
    [config.apiKey, config.model, config.provider, detected, handleSaveConfig]
  )

  const handleLaunchAuthLogin = useCallback(async () => {
    if (!authPending) return
    if (authPending.provider === 'api') {
      setShowSettings(true)
      return
    }
    const res = await window.directCut?.launchMagicLogin?.(authPending.provider)
    setAuthPending((prev) => (prev ? { ...prev, loginLaunched: true } : null))
    if (res?.message) onToast(res.message)
  }, [authPending, onToast])

  const handleRetryAfterAuth = useCallback(() => {
    if (!authPending) return
    const replay = authPending.pendingPrompt
    setAuthPending(null)
    updatePromptValue(replay)
    void runPromptText(replay)
  }, [authPending, runPromptText, updatePromptValue])

  const currentProjectFingerprint = useMemo(
    () => computeProposalStaleFingerprint(project),
    [project]
  )
  const isProposalStale = Boolean(
    result?.draftToken && draftBaseFingerprint && currentProjectFingerprint !== draftBaseFingerprint
  )

  const proposalItems = useMemo(() => extractProposalItems(result?.diff), [result?.diff])

  const toggleProposalItem = (clipId: string): void => {
    setProposalCheckedIds((prev) => {
      const next = new Set(prev)
      if (next.has(clipId)) next.delete(clipId)
      else next.add(clipId)
      return next
    })
  }

  const handleApplyDraft = useCallback(async () => {
    const token = result?.draftToken
    if (!token || isProposalStale) return
    const baseProjSnapshot = project
    const beforeRoomJson = stripMagicHistoryForRollback(baseProjSnapshot)
    const draftDiff = result?.diff
    const summaryText = result.reply.split('\n')[0].slice(0, 120)
    const promptText = prompt.trim() || result.route || 'Magic Edit'
    const modeText = result.mode
    const allIds = new Set(proposalItems.map((p) => p.clipId))
    const selectedCount = Array.from(allIds).filter((id) => proposalCheckedIds.has(id)).length

    // Partial selection branch: merge only user-checked clip changes atomically & discard sandbox
    if (
      allIds.size > 0 &&
      selectedCount > 0 &&
      selectedCount < allIds.size &&
      draftDiff?.baseRoomJson &&
      draftDiff?.finalRoomJson &&
      onApplyPartialProject
    ) {
      const baseProj = parseProjectSafe(draftDiff.baseRoomJson)
      const finalProj = parseProjectSafe(draftDiff.finalRoomJson)
      if (baseProj && finalProj) {
        const merged = buildPartialProposalProject(baseProj, finalProj, proposalCheckedIds)
        const mergedJson = JSON.stringify({ version: 1, project: merged })
        await window.directCut?.discardMagicDraft?.(token)
        activeDraftRef.current = ''
        onApplyPartialProject(mergedJson)
        onRecordHistory({
          id: crypto.randomUUID(),
          time: Date.now(),
          prompt: promptText,
          mode: `${modeText}-partial`,
          summary: `${summaryText} (${selectedCount}/${allIds.size})`,
          beforeRoomJson,
          changedCount: selectedCount
        })
        setResult(null)
        updatePromptValue('')
        onClose()
        onMagicStageChange?.({ state: 'done', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
        onToast(
          zh
            ? `已按勾选应用 ${selectedCount}/${allIds.size} 项提案改动`
            : `Applied ${selectedCount}/${allIds.size} selected proposal items`
        )
        return
      }
    }

    // P0-6: When MagicShow choreography is enabled, defer commit until the show finishes cleanly so Esc/Stop discards with zero residue.
    if (swarmEnabled && !prefersReducedMotion() && draftDiff?.finalRoomJson) {
      const finalProj = parseProjectSafe(draftDiff.finalRoomJson)
      if (finalProj) {
        const plan =
          draftDiff.planOps && draftDiff.planOps.length > 0 && draftDiff.baseRoomJson
            ? {
                id: crypto.randomUUID(),
                agent: 'Magic AI',
                color: agentColor('Magic AI'),
                summary: summaryText,
                detail: result.reply,
                baseRoomJson: draftDiff.baseRoomJson,
                finalRoomJson: draftDiff.finalRoomJson,
                draftToken: token,
                ops: draftDiff.planOps,
                ghostClips: draftDiff.ghostClips || [],
                source: 'draft' as const
              }
            : {
                ...synthesizeShowPlanFromProjects(baseProjSnapshot, finalProj, {
                  worker: 'Magic AI',
                  color: agentColor('Magic AI'),
                  summary: summaryText,
                  detail: result.reply
                }),
                draftToken: token,
                source: 'draft' as const
              }
        if (plan.ops && plan.ops.length > 0) {
          // Hand draft & deferred history ownership over to useMagicChoreography; history commits only onShowComplete!
          activeDraftRef.current = ''
          const planWithHistory: MagicShowPlan = {
            ...plan,
            ...(result.dag ? { dag: result.dag } : {}),
            historyEntry: {
              prompt: promptText,
              mode: modeText,
              summary: summaryText,
              beforeRoomJson,
              changedCount: allIds.size || plan.ops.length
            }
          }
          setResult(null)
          updatePromptValue('')
          onClose()
          onStartShowPlan?.(planWithHistory)
          return
        }
      }
    }

    const res = await window.directCut?.commitMagicDraft?.(token, true)
    activeDraftRef.current = ''
    if (res?.ok) {
      onRecordHistory({
        id: crypto.randomUUID(),
        time: Date.now(),
        prompt: promptText,
        mode: modeText,
        summary: summaryText,
        beforeRoomJson,
        changedCount: allIds.size || undefined
      })
      setResult(null)
      updatePromptValue('')
      onClose()
      onMagicStageChange?.({ state: 'done', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
      onMagicNote?.({
        agent: 'Magic AI',
        text: summaryText,
        detail: result.reply,
        changed: true,
        color: agentColor('Magic AI')
      })
      onToast(ex.magicDraftAppliedToast)
    } else {
      onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
      onToast(ex.magicDraftCommitFailed)
    }
  }, [
    ex.magicDraftAppliedToast,
    ex.magicDraftCommitFailed,
    isProposalStale,
    onApplyPartialProject,
    onClose,
    onMagicNote,
    onMagicStageChange,
    onRecordHistory,
    onStartShowPlan,
    onToast,
    project,
    prompt,
    proposalCheckedIds,
    proposalItems,
    result,
    swarmEnabled,
    zh
  ])

  const handleDiscardDraft = useCallback(async () => {
    const token = result?.draftToken
    if (token) {
      await window.directCut?.discardMagicDraft?.(token)
      activeDraftRef.current = ''
    }
    setResult(null)
    onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
    onToast(ex.magicDraftDiscardedToast)
  }, [ex.magicDraftDiscardedToast, onMagicStageChange, onToast, result])

  if (!open) return null

  const recentHistory = (project.magicHistory || []).slice(0, 5)
  const diff = result?.diff
  const activeTier = providerToEngineTier(config.provider)
  const cliAvailable = Boolean(detected?.claudeCli || detected?.codexCli)
  const apiAvailable = Boolean((detected?.ollama?.length ?? 0) > 0 || (detected?.lmstudio?.length ?? 0) > 0 || config.apiKey)
  const cliStatusLabel =
    config.provider === 'codex-cli'
      ? 'Codex CLI'
      : config.provider === 'claude-cli'
        ? 'Claude CLI'
        : detected?.claudeCli && detected?.codexCli
          ? 'Claude / Codex'
          : detected?.codexCli
            ? 'Codex CLI'
            : 'Claude CLI'

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="magic-bar-shell"
      data-shortcut-surface="modal"
      role="dialog"
      aria-modal="true"
      aria-label={ex.magicTitle}
    >
      <div className="magic-bar-header">
        <div className="magic-bar-title">
          <SparkIcon />
          <span>{ex.magicTitle}</span>
          <span className="magic-kbd mono">Ctrl+K</span>
          <div
            className="magic-tier-switcher"
            data-testid="magic-engine-mode"
            role="group"
            aria-label={zh ? 'Magic 引擎模式' : 'Magic engine mode'}
          >
            <button
              type="button"
              data-testid="magic-engine-local"
              className={`magic-tier-btn ${activeTier === 'local' ? 'active' : ''}`}
              onClick={() => void handleSelectEngineTier('local')}
              title={zh ? '纯本地 0ms 确定性规划与 DAG 编排' : 'Zero-latency local Fast-Path & DAG planner'}
            >
              <span className="magic-tier-dot on" />
              <span>{zh ? '本地 Fastpath' : 'Local'}</span>
            </button>
            <button
              type="button"
              data-testid="magic-engine-cli"
              className={`magic-tier-btn ${activeTier === 'cli' ? 'active' : ''}`}
              onClick={() => void handleSelectEngineTier('cli')}
              title={
                cliAvailable
                  ? zh
                    ? '本机已检测到订阅 CLI，点击切换（双 CLI 存在时再点切换 Claude/Codex）'
                    : 'Local subscription CLI detected; click to use or toggle Claude/Codex'
                  : zh
                    ? '未检测到 claude / codex CLI，点击打开配置'
                    : 'No local claude/codex CLI detected yet'
              }
            >
              <span className={`magic-tier-dot ${cliAvailable ? 'on' : 'off'}`} />
              <span>{cliStatusLabel}</span>
            </button>
            <button
              type="button"
              data-testid="magic-engine-api"
              className={`magic-tier-btn ${activeTier === 'api' ? 'active' : ''}`}
              onClick={() => void handleSelectEngineTier('api')}
              title={zh ? '本地 Ollama / LM Studio 或 OpenAI 兼容 API' : 'Local Ollama / LM Studio or OpenAI-compatible API'}
            >
              <span className={`magic-tier-dot ${apiAvailable ? 'on' : 'off'}`} />
              <span>{config.provider === 'ollama' ? 'Ollama' : config.provider === 'lmstudio' ? 'LM Studio' : 'API / Ollama'}</span>
            </button>
          </div>
        </div>
        <div className="magic-bar-actions">
          <div
            className="magic-effort-chip"
            data-testid="magic-effort-chip"
            role="group"
            aria-label={zh ? '规划思考深度' : 'Planning effort'}
          >
            {(['low', 'medium', 'high'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                data-testid={`magic-effort-${lvl}`}
                className={`magic-effort-btn mono ${effort === lvl ? 'active' : ''}`}
                onClick={() => handleSelectEffort(lvl)}
                title={
                  lvl === 'low'
                    ? zh
                      ? 'Low：极速轻量规划'
                      : 'Low: fast lightweight planning'
                    : lvl === 'medium'
                      ? zh
                        ? 'Med：平衡规划深度（默认）'
                        : 'Med: balanced planning depth'
                      : zh
                        ? 'High：深度多步推理与精细剪辑'
                        : 'High: deep multi-step planning'
                }
              >
                {lvl === 'low' ? 'Low' : lvl === 'medium' ? 'Med' : 'High'}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`tool-btn ${swarmEnabled ? 'active' : ''}`}
            onClick={() => void handleSaveConfig({ swarmEnabled: !swarmEnabled })}
            title={ex.magicShowToggle}
          >
            {ex.magicShowToggle} {swarmEnabled ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            className={`tool-btn ${config.previewInDraft ? 'active' : ''}`}
            onClick={() => void handleSaveConfig({ previewInDraft: !config.previewInDraft })}
            title={ex.magicDraftReview}
          >
            {ex.magicDraftReview}
          </button>
          <button
            type="button"
            className={`tool-btn ${showIdeas ? 'active' : ''}`}
            onClick={() => setShowIdeas((v) => !v)}
            title={zh ? '分类灵感库（点击填入不直发）' : 'Categorized prompt ideas (fills without auto-running)'}
          >
            {zh ? '💡 灵感' : '💡 Ideas'}
          </button>
          <button
            type="button"
            className={`tool-btn ${showSettings ? 'active' : ''}`}
            onClick={() => setShowSettings((v) => !v)}
          >
            {ex.magicModelSettings}
          </button>
          <button type="button" className="tool-btn" onClick={handleDismiss} title="Esc">
            ✕
          </button>
        </div>
      </div>

      <div className="magic-input-wrap magic-input-wrap-multi">
        <div className="magic-textarea-col">
          <div className="magic-textarea-stack">
            <div ref={backdropRef} className="magic-textarea-backdrop" aria-hidden="true">
              {renderHighlightedPrompt(prompt)}
            </div>
            <textarea
              ref={inputRef}
              data-testid="magic-bar-input"
              className="magic-input magic-textarea magic-textarea-overlay"
              rows={2}
              value={prompt}
              disabled={busy}
              placeholder={
                onAutoEdit
                  ? zh
                    ? `${ex.magicPlaceholder}（留空按 Enter 一键自动剪辑）`
                    : `${ex.magicPlaceholder} (Empty + Enter for Auto-Edit)`
                  : ex.magicPlaceholder
              }
              onScroll={(e) => {
                if (backdropRef.current) backdropRef.current.scrollTop = e.currentTarget.scrollTop
              }}
              onCompositionStart={() => {
                isComposingRef.current = true
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false
                const caret = e.currentTarget.selectionStart ?? e.currentTarget.value.length
                setMentionState(extractAtQuery(e.currentTarget.value, caret))
              }}
              onChange={(e) => {
                const val = e.target.value
                updatePromptValue(val)
                setHistoryNavIdx(-1)
                if (!isComposingRef.current) {
                  const caret = e.target.selectionStart ?? val.length
                  setMentionState(extractAtQuery(val, caret))
                  setMentionIdx(0)
                }
              }}
              onClick={(e) => {
                const caret = e.currentTarget.selectionStart ?? prompt.length
                setMentionState(extractAtQuery(prompt, caret))
              }}
              onKeyDown={(e) => {
                // Strict CJK IME guard: never intercept composition confirm keys.
                if (isComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
                  return
                }
                if (mentionState && mentionCandidates.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setMentionIdx((i) => (i + 1) % mentionCandidates.length)
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setMentionIdx((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length)
                    return
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault()
                    insertMention(mentionCandidates[mentionIdx] || mentionCandidates[0])
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    setMentionState(null)
                    return
                  }
                }
                // ArrowUp / ArrowDown history cycling when input is empty or navigating history
                const historyList = (project.magicHistory || []).map((h) => h.prompt).filter(Boolean)
                if (historyList.length > 0 && (prompt.trim() === '' || historyNavIdx >= 0)) {
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    const nextIdx = Math.min(historyList.length - 1, historyNavIdx + 1)
                    setHistoryNavIdx(nextIdx)
                    updatePromptValue(historyList[nextIdx])
                    return
                  }
                  if (e.key === 'ArrowDown' && historyNavIdx >= 0) {
                    e.preventDefault()
                    const nextIdx = historyNavIdx - 1
                    setHistoryNavIdx(nextIdx)
                    updatePromptValue(nextIdx < 0 ? '' : historyList[nextIdx])
                    return
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void runPromptText(prompt)
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  handleDismiss()
                }
              }}
            />
          </div>
          <div className="magic-input-footer">
            {detectedMentionTokens.length > 0 ? (
              <div className="magic-mention-pills">
                {detectedMentionTokens.map((tok) => (
                  <span key={tok} className="magic-mention-pill mono">
                    {tok}
                  </span>
                ))}
              </div>
            ) : (
              <span className="magic-input-hint mono">{wb.magicShiftEnterHint}</span>
            )}
          </div>
        </div>
        <button
          type="button"
          className="pill-btn prominent"
          style={{ alignSelf: 'flex-start', marginTop: 2 }}
          disabled={busy || (!prompt.trim() && !onAutoEdit)}
          onClick={() => void runPromptText(prompt)}
          title={!prompt.trim() && onAutoEdit ? (zh ? '留空点击直接运行一键自动剪辑' : 'Click while empty to run Auto-Edit') : undefined}
        >
          {busy ? ex.magicRunning : prompt.trim() ? ex.magicRun : zh ? '自动剪辑' : 'Auto-Edit'}
        </button>

        {mentionState && mentionCandidates.length > 0 && (
          <div className="magic-mention-menu">
            {mentionCandidates.map((cand, i) => (
              <button
                key={cand.token}
                type="button"
                className={`magic-mention-item ${i === mentionIdx ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  insertMention(cand)
                }}
              >
                <span className="magic-mention-token mono">{cand.token}</span>
                <span className="magic-mention-detail">{cand.detail}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {showIdeas && (
        <div className="magic-ideas-panel">
          <div className="magic-ideas-cats">
            {MAGIC_IDEAS_MENU.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`pill-btn ${activeIdeaCat === cat.id ? 'active' : ''}`}
                onClick={() => setActiveIdeaCat(cat.id)}
              >
                {zh ? cat.labelZh : cat.labelEn}
              </button>
            ))}
          </div>
          <div className="magic-ideas-list">
            {(MAGIC_IDEAS_MENU.find((c) => c.id === activeIdeaCat) ?? MAGIC_IDEAS_MENU[0]).items.map((item, idx) => {
              const pText = zh ? item.promptZh : item.promptEn
              return (
                <button
                  key={`${activeIdeaCat}-${idx}`}
                  type="button"
                  className="magic-idea-row"
                  onClick={() => {
                    // Fill-only (never auto-runs) so user can edit or add @mentions before Enter
                    updatePromptValue(pText)
                    setShowIdeas(false)
                    window.setTimeout(() => {
                      const el = inputRef.current
                      if (!el) return
                      el.focus()
                      el.setSelectionRange(pText.length, pText.length)
                    }, 0)
                  }}
                >
                  <span className="magic-idea-title">{zh ? item.labelZh : item.labelEn}</span>
                  <span className="magic-idea-prompt">{pText}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="magic-quick-row">
        {ex.magicQuickPrompts.map((q) => (
          <button
            key={q.label}
            type="button"
            className="magic-chip"
            disabled={busy}
            onClick={() => {
              updatePromptValue(q.prompt)
              window.setTimeout(() => {
                const el = inputRef.current
                if (!el) return
                el.focus()
                el.setSelectionRange(q.prompt.length, q.prompt.length)
              }, 0)
            }}
            title={zh ? '点击填入输入框（按 Enter 运行）' : 'Click to fill prompt (press Enter to run)'}
          >
            {q.label}
          </button>
        ))}
      </div>

      {showSettings && (
        <div className="magic-settings-panel">
          <div className="magic-settings-grid">
            <label className="magic-field">
              <span>{ex.magicProvider}</span>
              <select
                value={config.provider}
                onChange={(e) => void handleSaveConfig({ provider: e.target.value as MagicProviderKind })}
              >
                <option value="auto">Auto (Fast-Path + Local LLM / CLI)</option>
                <option value="fastpath">Fast-Path Only (0ms Local Rules)</option>
                <option value="claude-cli">{ex.magicCliClaude}</option>
                <option value="codex-cli">{ex.magicCliCodex}</option>
                <option value="ollama">Ollama (127.0.0.1:11434)</option>
                <option value="lmstudio">LM Studio (127.0.0.1:1234)</option>
                <option value="openai">OpenAI-Compatible API</option>
              </select>
            </label>
            <label className="magic-field">
              <span>{ex.magicModelName}</span>
              <input
                type="text"
                value={config.model}
                placeholder="qwen2.5:14b / gpt-4o-mini"
                onChange={(e) => setConfig((prev) => ({ ...prev, model: e.target.value }))}
                onBlur={() => void handleSaveConfig({ model: config.model })}
              />
            </label>
            <label className="magic-field">
              <span>{ex.magicBaseUrl}</span>
              <input
                type="text"
                value={config.baseUrl}
                placeholder="http://127.0.0.1:11434/v1"
                onChange={(e) => setConfig((prev) => ({ ...prev, baseUrl: e.target.value }))}
                onBlur={() => void handleSaveConfig({ baseUrl: config.baseUrl })}
              />
            </label>
            <label className="magic-field">
              <span>{ex.magicApiKey}</span>
              <input
                type="password"
                value={config.apiKey}
                placeholder="userData/magic-config.json"
                onChange={(e) => setConfig((prev) => ({ ...prev, apiKey: e.target.value }))}
                onBlur={() => void handleSaveConfig({ apiKey: config.apiKey })}
              />
            </label>
            <label className="magic-field">
              <span>{zh ? '视觉副模型（纯文本主模型旁路）' : 'Vision Sidecar Model (Optional)'}</span>
              <input
                type="text"
                value={config.visionModel || ''}
                placeholder="qwen2.5-vl / gpt-4o-mini"
                onChange={(e) => setConfig((prev) => ({ ...prev, visionModel: e.target.value }))}
                onBlur={() => void handleSaveConfig({ visionModel: config.visionModel || '' })}
              />
            </label>
            <label className="magic-field">
              <span>{zh ? '视觉副模型 Base URL（留空复用主地址）' : 'Vision Sidecar Base URL (Optional)'}</span>
              <input
                type="text"
                value={config.visionBaseUrl || ''}
                placeholder="http://127.0.0.1:11434/v1"
                onChange={(e) => setConfig((prev) => ({ ...prev, visionBaseUrl: e.target.value }))}
                onBlur={() => void handleSaveConfig({ visionBaseUrl: config.visionBaseUrl || '' })}
              />
            </label>
          </div>
          <div className="magic-detect-row">
            <button
              type="button"
              className="tool-btn active"
              disabled={detectBusy}
              onClick={() => void handleDetectLocal()}
            >
              {detectBusy ? ex.magicDetecting : ex.magicDetectBtn}
            </button>
            {detected && (
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                Ollama: {detected.ollama.length} · LM Studio: {detected.lmstudio.length}
                {detected.claudeCli ? ' · Claude CLI' : ''}
                {detected.codexCli ? ' · Codex CLI' : ''}
              </span>
            )}
          </div>
          {detected &&
            (detected.ollama.length > 0 || detected.lmstudio.length > 0 || detected.claudeCli || detected.codexCli) && (
            <div className="magic-quick-row">
              {detected.claudeCli && (
                <button
                  type="button"
                  className="magic-chip mono"
                  onClick={() => void handleSaveConfig({ provider: 'claude-cli', baseUrl: '', model: 'claude' })}
                >
                  Claude CLI
                </button>
              )}
              {detected.codexCli && (
                <button
                  type="button"
                  className="magic-chip mono"
                  onClick={() => void handleSaveConfig({ provider: 'codex-cli', baseUrl: '', model: 'codex' })}
                >
                  Codex CLI
                </button>
              )}
              {detected.ollama.slice(0, 6).map((m) => (
                <button
                  key={`ol:${m}`}
                  type="button"
                  className="magic-chip mono"
                  onClick={() =>
                    void handleSaveConfig({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: m })
                  }
                >
                  Ollama · {m}
                </button>
              ))}
              {detected.lmstudio.slice(0, 6).map((m) => (
                <button
                  key={`lm:${m}`}
                  type="button"
                  className="magic-chip mono"
                  onClick={() =>
                    void handleSaveConfig({ provider: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1', model: m })
                  }
                >
                  LM Studio · {m}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {authPending && (
        <div className="magic-auth-banner">
          <div className="magic-auth-info">
            <span className="magic-mode-badge mono">AUTH 401</span>
            <span className="magic-auth-text">
              {authPending.provider === 'api'
                ? zh
                  ? 'API 鉴权失败（401/未授权）。请在上方设置中更新 API Key 后点击「立即续跑」，原指令已自动保留。'
                  : 'API authentication failed (401). Update your API key above and click Resume — your prompt is preserved.'
                : zh
                  ? `${authPending.provider === 'claude-cli' ? 'Claude CLI' : 'Codex CLI'} 尚未登录或凭证过期。一键打开终端登录后点击「我已登录，立即续跑」自动重放原指令。`
                  : `${authPending.provider === 'claude-cli' ? 'Claude CLI' : 'Codex CLI'} requires login. Sign in via terminal, then click Resume to replay your exact prompt.`}
            </span>
          </div>
          <div className="magic-auth-actions">
            {authPending.provider !== 'api' && (
              <button type="button" className="pill-btn" onClick={() => void handleLaunchAuthLogin()}>
                {authPending.loginLaunched
                  ? zh
                    ? '重新打开登录终端'
                    : 'Reopen Login Terminal'
                  : zh
                    ? '一键登录 CLI'
                    : 'Launch CLI Login'}
              </button>
            )}
            <button type="button" className="pill-btn prominent" disabled={busy} onClick={handleRetryAfterAuth}>
              {zh ? '已登录，立即续跑' : 'Signed In · Resume Prompt'}
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className={`magic-result-card ${result.ok ? 'ok' : 'warn'}`}>
          <div className="magic-result-top">
            <span className="magic-mode-badge mono">
              {result.mode === 'fastpath' ? 'FAST-PATH <5ms' : result.mode === 'llm' ? 'LLM TOOLS' : 'GUIDE'}
            </span>
            {result.dag && result.dag.tasks.length > 0 && (
              <span className="magic-dag-badge mono">
                DAG · {Math.max(...result.dag.tasks.map((t) => t.wave)) + 1}W · {result.dag.tasks.length}T
              </span>
            )}
            <span className="magic-result-text">{result.reply}</span>
          </div>

          {diff && result.draftToken && (
            <div className="magic-diff-box" data-testid="magic-proposal-card">
              {isProposalStale && (
                <div className="magic-stale-banner mono" data-testid="magic-proposal-stale">
                  <span>
                    {zh
                      ? '⚠ STALE：时间轴在提案生成后已发生手动变动，直接应用可能导致覆盖。'
                      : '⚠ STALE: Timeline changed after this proposal was generated. Re-plan to avoid clobbering edits.'}
                  </span>
                  <button
                    type="button"
                    className="pill-btn"
                    disabled={busy}
                    onClick={() => void runPromptText(prompt)}
                  >
                    {zh ? '重新规划' : 'Re-plan'}
                  </button>
                </div>
              )}
              <div className="magic-diff-stats mono" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: 10 }}>
                  <span className="diff-add">+{diff.added.length} added</span>
                  <span className="diff-mod">~{diff.modified.length} modified</span>
                  <span className="diff-rem">-{diff.removed.length} removed</span>
                </div>
                {proposalItems.length > 1 && (
                  <button
                    type="button"
                    className="tool-btn mono"
                    style={{ fontSize: 10, padding: '1px 6px' }}
                    onClick={() => {
                      const allIds = proposalItems.map((p) => p.clipId)
                      const allChecked = allIds.every((id) => proposalCheckedIds.has(id))
                      setProposalCheckedIds(allChecked ? new Set() : new Set(allIds))
                    }}
                  >
                    {proposalItems.every((p) => proposalCheckedIds.has(p.clipId))
                      ? zh
                        ? '取消全选'
                        : 'Uncheck All'
                      : zh
                        ? '全选'
                        : 'Check All'}
                  </button>
                )}
              </div>
              <div className="magic-diff-list mono">
                {proposalItems.slice(0, 12).map((item) => {
                  const checked = proposalCheckedIds.has(item.clipId)
                  const cls = item.kind === 'add' ? 'diff-add' : item.kind === 'mod' ? 'diff-mod' : 'diff-rem'
                  const sign = item.kind === 'add' ? '+' : item.kind === 'mod' ? '~' : '-'
                  return (
                    <label key={item.key} className={`magic-proposal-row ${cls}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleProposalItem(item.clipId)}
                      />
                      <span>
                        {sign} {item.label}
                      </span>
                    </label>
                  )
                })}
                {proposalItems.length > 12 && (
                  <div style={{ color: 'var(--text-faint)', fontSize: 10 }}>
                    … +{proposalItems.length - 12} {zh ? '项更多变更' : 'more changes'}
                  </div>
                )}
              </div>
              <div className="magic-diff-actions">
                <button
                  type="button"
                  className="pill-btn prominent"
                  disabled={
                    isProposalStale ||
                    (proposalItems.length > 0 &&
                      proposalItems.filter((p) => proposalCheckedIds.has(p.clipId)).length === 0)
                  }
                  onClick={() => void handleApplyDraft()}
                >
                  {proposalItems.length > 0
                    ? `${ex.magicApplyDraft} (${proposalItems.filter((p) => proposalCheckedIds.has(p.clipId)).length}/${proposalItems.length})`
                    : ex.magicApplyDraft}
                </button>
                <button type="button" className="pill-btn" onClick={() => void handleDiscardDraft()}>
                  {ex.magicDiscardDraft}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {recentHistory.length > 0 && !result && !showSettings && (
        <div className="magic-history-row">
          <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>{ex.magicRecent}</span>
          {recentHistory.map((h) => (
            <button
              key={h.id}
              type="button"
              className="magic-history-item"
              onClick={() => updatePromptValue(h.prompt)}
              title={h.summary}
            >
              {h.prompt}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
