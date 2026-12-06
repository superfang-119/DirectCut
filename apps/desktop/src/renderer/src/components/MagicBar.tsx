import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  DetectedLocalModels,
  MagicConfig,
  MagicProviderKind,
  MagicRunResult
} from '../../../preload/index.d'
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import {
  agentColor,
  parseProjectSafe,
  synthesizeShowPlanFromProjects,
  type MagicNotePayload,
  type MagicShowPlan,
  type MagicStageEvent
} from '../types/magicAnim'
import type { MagicHistoryEntry, Project } from '../types/project'
import { SparkIcon } from './Icons'

interface MentionCandidate {
  token: string
  kind: 'playhead' | 'selected' | 'track' | 'marker' | 'clip' | 'media'
  detail: string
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
  onRecordHistory: (entry: MagicHistoryEntry) => void
  onToast: (msg: string) => void
  onMagicStageChange?: (ev: MagicStageEvent) => void
  onStartShowPlan?: (plan: MagicShowPlan) => void
  onMagicNote?: (note: MagicNotePayload) => void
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

export const MagicBar: React.FC<MagicBarProps> = ({
  open,
  project,
  language,
  playheadRef,
  selectedClipId,
  swarmEnabled,
  onSwarmEnabledChange,
  onClose,
  onRecordHistory,
  onToast,
  onMagicStageChange,
  onStartShowPlan,
  onMagicNote
}) => {
  const ex = getExtraTranslations(language)
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<MagicRunResult | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [config, setConfig] = useState<MagicConfig>({
    provider: 'auto',
    baseUrl: '',
    apiKey: '',
    model: '',
    previewInDraft: true,
    swarmEnabled: true
  })
  const [detected, setDetected] = useState<DetectedLocalModels | null>(null)
  const [detectBusy, setDetectBusy] = useState(false)
  const [mentionState, setMentionState] = useState<{ start: number; query: string } | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)

  const inputRef = useRef<HTMLInputElement>(null)
  const isComposingRef = useRef(false)
  const activeDraftRef = useRef<string>('')
  const dialogRef = useDialogA11y(open, onClose, { busy, focusContainer: false })

  useEffect(() => {
    if (!open) return
    void window.openEditroom?.getMagicConfig?.().then((cfg) => {
      if (cfg) {
        setConfig(cfg)
        onSwarmEnabledChange(cfg.swarmEnabled)
      }
    })
    window.setTimeout(() => inputRef.current?.focus(), 30)
  }, [open, onSwarmEnabledChange])

  // Discard unapplied draft cleanly if bar unmounts.
  useEffect(() => {
    return () => {
      if (activeDraftRef.current) {
        void window.openEditroom?.discardMagicDraft?.(activeDraftRef.current)
        activeDraftRef.current = ''
      }
    }
  }, [])

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    if (!mentionState) return []
    const q = mentionState.query.toLowerCase()
    const all: MentionCandidate[] = [
      { token: '@playhead', kind: 'playhead', detail: `${playheadRef.current.toFixed(2)}s 当前播放头` }
    ]
    if (selectedClipId) {
      const sel = project.clips.find((c) => c.id === selectedClipId)
      const selName = sel?.assetID
        ? project.assets.find((a) => a.id === sel.assetID)?.name || sel.kind
        : sel?.text?.string || sel?.kind || 'clip'
      all.push({ token: '@selected', kind: 'selected', detail: `当前选中 · ${selName}` })
    }
    project.videoTracks.forEach((_, idx) => {
      all.push({ token: `@track:V${idx + 1}`, kind: 'track', detail: `视频轨 V${idx + 1}` })
    })
    project.audioTracks.forEach((_, idx) => {
      all.push({ token: `@track:A${idx + 1}`, kind: 'track', detail: `音频轨 A${idx + 1}` })
    })
    ;(project.markers || []).forEach((mk) => {
      all.push({
        token: `@marker:${mk.name.replace(/\s+/g, '_')}`,
        kind: 'marker',
        detail: `${mk.time.toFixed(2)}s 标记`
      })
    })
    const seenClip = new Set<string>()
    project.clips.forEach((c) => {
      const name = c.assetID
        ? project.assets.find((a) => a.id === c.assetID)?.name || c.id.slice(0, 6)
        : c.kind === 'text'
          ? c.text.string || 'Title'
          : c.kind
      const clean = name.replace(/\s+/g, '_')
      if (seenClip.has(clean)) return
      seenClip.add(clean)
      all.push({ token: `@clip:${clean}`, kind: 'clip', detail: `${c.start.toFixed(1)}s · ${c.duration.toFixed(1)}s` })
    })
    project.assets.slice(0, 12).forEach((a) => {
      all.push({ token: `@media:${a.name.replace(/\s+/g, '_')}`, kind: 'media', detail: `${a.kind} · ${a.duration.toFixed(1)}s` })
    })

    if (!q) return all.slice(0, 8)
    return all
      .filter((c) => c.token.toLowerCase().includes(q) || c.detail.toLowerCase().includes(q))
      .slice(0, 8)
  }, [mentionState, project, playheadRef, selectedClipId])

  const insertMention = useCallback(
    (cand: MentionCandidate) => {
      const el = inputRef.current
      if (!mentionState) return
      const caret = el?.selectionStart ?? prompt.length
      const next = `${prompt.slice(0, mentionState.start)}${cand.token} ${prompt.slice(caret)}`
      setPrompt(next)
      setMentionState(null)
      setMentionIdx(0)
      const nextPos = mentionState.start + cand.token.length + 1
      window.setTimeout(() => {
        el?.focus()
        el?.setSelectionRange(nextPos, nextPos)
      }, 0)
    },
    [mentionState, prompt]
  )

  const handleSaveConfig = useCallback(
    async (patch: Partial<MagicConfig>) => {
      const updated = await window.openEditroom?.setMagicConfig?.(patch)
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
      const res = await window.openEditroom?.detectLocalModels?.()
      if (res) {
        setDetected(res)
        if (res.recommended && !config.model) {
          await handleSaveConfig({
            provider: res.recommended.provider,
            baseUrl: res.recommended.baseUrl,
            model: res.recommended.model
          })
          onToast(`已自动连接本地 ${res.recommended.provider}: ${res.recommended.model}`)
        }
      }
    } finally {
      setDetectBusy(false)
    }
  }, [config.model, handleSaveConfig, onToast])

  const runPromptText = useCallback(
    async (rawText: string) => {
      const text = rawText.trim()
      if (!text || busy) return
      // Discard any stale unapplied draft before starting a new plan.
      if (activeDraftRef.current) {
        await window.openEditroom?.discardMagicDraft?.(activeDraftRef.current)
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
        const res = await window.openEditroom?.runMagic?.({
          prompt: text,
          playhead: playheadRef.current,
          selectedClipId: selectedClipId || undefined,
          previewInDraft: config.previewInDraft
        })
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
        if (res.needsConfig) {
          setShowSettings(true)
          onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
        }
        if (res.ok && res.appliedImmediately) {
          const summary = res.reply.split('\n')[0].slice(0, 120)
          onRecordHistory({
            id: crypto.randomUUID(),
            time: Date.now(),
            prompt: text,
            mode: res.mode,
            summary
          })
          if (res.showPlan && res.showPlan.ops && res.showPlan.ops.length > 0) {
            onStartShowPlan?.(res.showPlan)
          } else if (res.diff?.finalRoomJson) {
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
              onStartShowPlan?.(synth)
            } else {
              onMagicStageChange?.({ state: 'done', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
              onMagicNote?.({ agent: 'Magic AI', text: summary, detail: res.reply, changed: true, color: agentColor('Magic AI') })
            }
          } else {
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
      ex.magicDraftReview,
      onMagicNote,
      onMagicStageChange,
      onRecordHistory,
      onStartShowPlan,
      onToast,
      playheadRef,
      project,
      selectedClipId
    ]
  )

  const handleApplyDraft = useCallback(async () => {
    const token = result?.draftToken
    if (!token) return
    const baseProjSnapshot = project
    const draftDiff = result?.diff
    const summaryText = result.reply.split('\n')[0].slice(0, 120)
    const res = await window.openEditroom?.commitMagicDraft?.(token)
    activeDraftRef.current = ''
    if (res?.ok) {
      onRecordHistory({
        id: crypto.randomUUID(),
        time: Date.now(),
        prompt: prompt.trim() || result.route || 'Magic Edit',
        mode: result.mode,
        summary: summaryText
      })
      setResult(null)
      setPrompt('')
      onClose()
      if (res.showPlan && res.showPlan.ops && res.showPlan.ops.length > 0) {
        onStartShowPlan?.(res.showPlan)
      } else {
        const finalJson = res.roomJson || draftDiff?.finalRoomJson
        const finalProj = parseProjectSafe(finalJson)
        if (finalProj) {
          const synth = synthesizeShowPlanFromProjects(baseProjSnapshot, finalProj, {
            worker: 'Magic AI',
            color: agentColor('Magic AI'),
            summary: summaryText,
            detail: result.reply
          })
          if (draftDiff?.planOps && draftDiff.planOps.length > 0) {
            synth.ops = draftDiff.planOps
          }
          if (draftDiff?.ghostClips && draftDiff.ghostClips.length > 0) {
            synth.ghostClips = draftDiff.ghostClips
          }
          onStartShowPlan?.(synth)
        } else {
          onMagicStageChange?.({ state: 'done', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
          onMagicNote?.({
            agent: 'Magic AI',
            text: summaryText,
            detail: result.reply,
            changed: true,
            color: agentColor('Magic AI')
          })
        }
      }
      onToast('Magic Draft 已正式写入时间轴（Ctrl+Z 可一步撤销）')
    } else {
      onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
      onToast('Draft 提交失败或已过期')
    }
  }, [onClose, onMagicNote, onMagicStageChange, onRecordHistory, onStartShowPlan, onToast, project, prompt, result])

  const handleDiscardDraft = useCallback(async () => {
    const token = result?.draftToken
    if (token) {
      await window.openEditroom?.discardMagicDraft?.(token)
      activeDraftRef.current = ''
    }
    setResult(null)
    onMagicStageChange?.({ state: 'idle', worker: 'Magic AI', color: agentColor('Magic AI'), ghostClips: [] })
    onToast('已丢弃 Magic 沙箱草稿')
  }, [onMagicStageChange, onToast, result])

  if (!open) return null

  const recentHistory = (project.magicHistory || []).slice(0, 5)
  const diff = result?.diff

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="magic-bar-shell"
      role="dialog"
      aria-modal="true"
      aria-label={ex.magicTitle}
    >
      <div className="magic-bar-header">
        <div className="magic-bar-title">
          <SparkIcon />
          <span>{ex.magicTitle}</span>
          <span className="magic-kbd mono">Ctrl+K</span>
          <span className="magic-pill-meta mono">
            {config.provider === 'fastpath'
              ? 'Fast-Path 0ms'
              : config.model
                ? `${config.provider} · ${config.model}`
                : 'Fast-Path + Auto LLM'}
          </span>
        </div>
        <div className="magic-bar-actions">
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
            className={`tool-btn ${showSettings ? 'active' : ''}`}
            onClick={() => setShowSettings((v) => !v)}
          >
            {ex.magicModelSettings}
          </button>
          <button type="button" className="tool-btn" onClick={onClose} title="Esc">
            ✕
          </button>
        </div>
      </div>

      <div className="magic-input-wrap">
        <input
          ref={inputRef}
          className="magic-input"
          type="text"
          value={prompt}
          disabled={busy}
          placeholder={ex.magicPlaceholder}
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
            setPrompt(val)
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
            if (e.key === 'Enter') {
              e.preventDefault()
              void runPromptText(prompt)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            }
          }}
        />
        <button
          type="button"
          className="pill-btn prominent"
          disabled={busy || !prompt.trim()}
          onClick={() => void runPromptText(prompt)}
        >
          {busy ? ex.magicRunning : ex.magicRun}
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

      <div className="magic-quick-row">
        {ex.magicQuickPrompts.map((q) => (
          <button
            key={q.label}
            type="button"
            className="magic-chip"
            disabled={busy}
            onClick={() => {
              setPrompt(q.prompt)
              void runPromptText(q.prompt)
            }}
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
                <option value="auto">Auto (Fast-Path + Auto LLM)</option>
                <option value="fastpath">Fast-Path Only (0ms Local Rules)</option>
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
              </span>
            )}
          </div>
          {detected && (detected.ollama.length > 0 || detected.lmstudio.length > 0) && (
            <div className="magic-quick-row">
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

      {result && (
        <div className={`magic-result-card ${result.ok ? 'ok' : 'warn'}`}>
          <div className="magic-result-top">
            <span className="magic-mode-badge mono">
              {result.mode === 'fastpath' ? 'FAST-PATH <5ms' : result.mode === 'llm' ? 'LLM TOOLS' : 'GUIDE'}
            </span>
            <span className="magic-result-text">{result.reply}</span>
          </div>

          {diff && result.draftToken && (
            <div className="magic-diff-box">
              <div className="magic-diff-stats mono">
                <span className="diff-add">+{diff.added.length} added</span>
                <span className="diff-mod">~{diff.modified.length} modified</span>
                <span className="diff-rem">-{diff.removed.length} removed</span>
              </div>
              <div className="magic-diff-list mono">
                {diff.added.slice(0, 4).map((item, i) => (
                  <div key={`a-${i}`} className="diff-add">+ {summarizeDiffItem(item)}</div>
                ))}
                {diff.modified.slice(0, 4).map((item, i) => (
                  <div key={`m-${i}`} className="diff-mod">~ {summarizeDiffItem(item)}</div>
                ))}
                {diff.removed.slice(0, 4).map((item, i) => (
                  <div key={`r-${i}`} className="diff-rem">- {summarizeDiffItem(item)}</div>
                ))}
              </div>
              <div className="magic-diff-actions">
                <button type="button" className="pill-btn prominent" onClick={() => void handleApplyDraft()}>
                  {ex.magicApplyDraft}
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
              onClick={() => setPrompt(h.prompt)}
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
