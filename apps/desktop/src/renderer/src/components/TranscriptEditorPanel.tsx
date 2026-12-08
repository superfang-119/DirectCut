import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import type { AppLanguage } from '../i18n'
import type { Project } from '../types/project'

interface TranscriptWordEntry {
  id: string
  clip_id?: string
  text: string
  start: number
  end: number
  timeline_start?: number
  timeline_end?: number
  speaker?: string
  is_filler?: boolean
}

interface TranscriptEditorPanelProps {
  open: boolean
  language: AppLanguage
  project: Project
  playhead: number
  onSeek: (timeSec: number) => void
  onApplyRoomJson: (roomJson: string, toastMsg?: string) => void
  onToast: (msg: string, ms?: number) => void
  onClose: () => void
}

type PanelMode = 'words' | 'script'
type SilenceMode = 'tight' | 'natural' | 'broadcast'

const SPEAKER_PALETTE = ['#60A5FA', '#F59E0B', '#34D399', '#F472B6', '#A78BFA', '#38BDF8']

function speakerBadgeColor(speaker?: string): string {
  if (!speaker) return SPEAKER_PALETTE[0]
  let h = 0
  for (let i = 0; i < speaker.length; i++) h = (h * 31 + speaker.charCodeAt(i)) >>> 0
  return SPEAKER_PALETTE[h % SPEAKER_PALETTE.length]
}

function formatSec(sec: number): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const m = Math.floor(s / 60)
  const r = (s - m * 60).toFixed(2).padStart(5, '0')
  return `${String(m).padStart(2, '0')}:${r}`
}

export const TranscriptEditorPanel: React.FC<TranscriptEditorPanelProps> = ({
  open,
  language,
  project,
  playhead,
  onSeek,
  onApplyRoomJson,
  onToast,
  onClose
}) => {
  const zh = language === 'zh-CN'
  const dialogRef = useDialogA11y(open, onClose)

  const [mode, setMode] = useState<PanelMode>('words')
  const [busy, setBusy] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string>('')
  const [errorMsg, setErrorMsg] = useState<string>('')

  // Word-level editing state
  const [words, setWords] = useState<TranscriptWordEntry[]>([])
  const [selectedWordIds, setSelectedWordIds] = useState<Set<string>>(new Set())
  const [lastClickedIdx, setLastClickedIdx] = useState<number | null>(null)
  const [cutPadSec, setCutPadSec] = useState<number>(0.04)
  const [silenceMode, setSilenceMode] = useState<SilenceMode>('natural')
  const [filterText, setFilterText] = useState('')

  // Declarative timeline.md script state
  const [markdown, setMarkdown] = useState<string>('')
  const [scriptStamp, setScriptStamp] = useState<string>('')
  const [planResult, setPlanResult] = useState<Record<string, unknown> | null>(null)

  const loadWords = useCallback(async () => {
    if (!window.directCut?.callMcpTool) return
    setBusy(true)
    setErrorMsg('')
    try {
      const res = await window.directCut.callMcpTool('transcript_edit', { action: 'get_words' })
      if (!res.ok) {
        setErrorMsg(res.error || res.text || (zh ? '无法读取逐词转写' : 'Failed to load transcript words'))
        setWords([])
        return
      }
      const rawWords = Array.isArray(res.data?.words) ? (res.data!.words as Array<Record<string, unknown>>) : []
      const parsed: TranscriptWordEntry[] = rawWords.map((w, idx) => ({
        id: String(w.id ?? w.word_id ?? `w_${idx}`),
        clip_id: typeof w.clip_id === 'string' ? w.clip_id : undefined,
        text: String(w.text ?? w.word ?? ''),
        start: Number(w.timeline_start ?? w.start ?? 0),
        end: Number(w.timeline_end ?? w.end ?? 0),
        timeline_start: typeof w.timeline_start === 'number' ? w.timeline_start : undefined,
        timeline_end: typeof w.timeline_end === 'number' ? w.timeline_end : undefined,
        speaker: typeof w.speaker === 'string' && w.speaker.trim() ? w.speaker.trim() : undefined,
        is_filler: Boolean(w.is_filler)
      }))
      setWords(parsed)
      setSelectedWordIds(new Set())
      setLastClickedIdx(null)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [zh])

  const loadScript = useCallback(async () => {
    if (!window.directCut?.callMcpTool) return
    setBusy(true)
    setErrorMsg('')
    setPlanResult(null)
    try {
      const res = await window.directCut.callMcpTool('script_edit', { action: 'read' })
      if (!res.ok) {
        setErrorMsg(res.error || res.text || (zh ? '读取 timeline.md 失败' : 'Failed to read timeline.md'))
        return
      }
      const md = typeof res.data?.markdown === 'string' ? res.data.markdown : res.text || ''
      const stamp = typeof res.data?.script_stamp === 'string' ? res.data.script_stamp : ''
      setMarkdown(md)
      setScriptStamp(stamp)
      setStatusMsg(zh ? `已同步 timeline.md（stamp: ${stamp || 'none'}）` : `Loaded timeline.md (stamp: ${stamp || 'none'})`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [zh])

  useEffect(() => {
    if (!open) return
    if (mode === 'words') void loadWords()
    else void loadScript()
  }, [open, mode, loadWords, loadScript])

  const filteredWords = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    if (!q) return words
    return words.filter((w) => w.text.toLowerCase().includes(q) || (w.speaker || '').toLowerCase().includes(q))
  }, [words, filterText])

  const handleWordClick = (idx: number, word: TranscriptWordEntry, e: React.MouseEvent): void => {
    onSeek(word.timeline_start ?? word.start)
    setSelectedWordIds((prev) => {
      const next = new Set(prev)
      if (e.shiftKey && lastClickedIdx !== null) {
        const lo = Math.min(lastClickedIdx, idx)
        const hi = Math.max(lastClickedIdx, idx)
        for (let i = lo; i <= hi; i++) {
          const item = filteredWords[i]
          if (item) next.add(item.id)
        }
      } else if (e.ctrlKey || e.metaKey) {
        if (next.has(word.id)) next.delete(word.id)
        else next.add(word.id)
      } else {
        if (next.has(word.id) && next.size === 1) next.clear()
        else {
          next.clear()
          next.add(word.id)
        }
      }
      return next
    })
    setLastClickedIdx(idx)
  }

  const runTranscriptMutation = async (
    action: 'delete_words' | 'clean_fillers' | 'compress_silences',
    extraArgs: Record<string, unknown>,
    successLabel: string
  ): Promise<void> => {
    if (!window.directCut?.callMcpTool) return
    setBusy(true)
    setErrorMsg('')
    setStatusMsg('')
    try {
      const res = await window.directCut.callMcpTool('transcript_edit', {
        action,
        cut_pad_sec: cutPadSec,
        ...extraArgs
      })
      if (!res.ok) {
        setErrorMsg(res.error || res.text || 'Operation failed')
        return
      }
      if (res.updatedRoomJson) {
        onApplyRoomJson(res.updatedRoomJson, successLabel)
      } else {
        onToast(successLabel, 2400)
      }
      setStatusMsg(successLabel)
      await loadWords()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleTranscribeNow = async (): Promise<void> => {
    if (!window.directCut?.transcribeMedia) return
    setBusy(true)
    setErrorMsg('')
    setStatusMsg(zh ? '正在运行本地语音转写…' : 'Running local speech transcription…')
    try {
      const roomJson = JSON.stringify({ version: 1, project })
      const res = await window.directCut.transcribeMedia(roomJson, {
        applyToCaptions: true,
        vadFallback: true
      })
      if (res.ok && res.roomJson) {
        onApplyRoomJson(res.roomJson, zh ? '转写完成，已刷新逐词时间轴' : 'Transcription finished')
        await loadWords()
      } else {
        setErrorMsg(res.error || (zh ? '转写未返回结果' : 'Transcription failed'))
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handlePlanScript = async (): Promise<void> => {
    if (!window.directCut?.callMcpTool) return
    setBusy(true)
    setErrorMsg('')
    setPlanResult(null)
    try {
      const res = await window.directCut.callMcpTool('script_edit', {
        action: 'plan',
        markdown,
        script_stamp: scriptStamp,
        cut_pad_sec: cutPadSec
      })
      if (!res.ok) {
        setErrorMsg(res.error || res.text || (zh ? '脚本计划校验未通过' : 'Script plan validation failed'))
        return
      }
      setPlanResult(res.data || { text: res.text })
      setStatusMsg(zh ? 'Plan 校验通过，可点击「原子应用」同步真切音画' : 'Plan verified — ready for atomic apply')
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleApplyScript = async (): Promise<void> => {
    if (!window.directCut?.callMcpTool) return
    setBusy(true)
    setErrorMsg('')
    try {
      const res = await window.directCut.callMcpTool('script_edit', {
        action: 'apply',
        markdown,
        script_stamp: scriptStamp,
        cut_pad_sec: cutPadSec
      })
      if (!res.ok) {
        setErrorMsg(res.error || res.text || (zh ? '脚本应用失败（可能已过期或改词）' : 'Script apply rejected'))
        return
      }
      const msg = zh ? '已按 timeline.md 原子应用至时间轴（音画双轨联动）' : 'Applied timeline.md edits atomically'
      if (res.updatedRoomJson) {
        onApplyRoomJson(res.updatedRoomJson, msg)
      } else {
        onToast(msg, 2600)
      }
      setPlanResult(null)
      await loadScript()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="transcript"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={zh ? '文字剪辑与 timeline.md 脚本编辑器' : 'Transcript & timeline.md Script Editor'}
        data-testid="transcript-panel"
        data-shortcut-surface="transcript"
        className="modal-sheet transcript-editor-modal"
      >
        <div className="modal-header-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              {zh ? '文字剪辑 & timeline.md 脚本' : 'Transcript & Script Edit'}
            </span>
            <div className="segmented-toggle" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'words'}
                className={`seg-btn ${mode === 'words' ? 'active' : ''}`}
                onClick={() => setMode('words')}
              >
                {zh ? '逐词文字剪辑' : 'Word Cut'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'script'}
                className={`seg-btn ${mode === 'script' ? 'active' : ''}`}
                onClick={() => setMode('script')}
              >
                timeline.md
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label className="mono" style={{ fontSize: 11, color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>{zh ? '气口' : 'Pad'}</span>
              <input
                type="range"
                min={0}
                max={0.15}
                step={0.01}
                value={cutPadSec}
                onChange={(e) => setCutPadSec(Number(e.target.value))}
                style={{ width: 68 }}
              />
              <span>{cutPadSec.toFixed(2)}s</span>
            </label>
            <button type="button" className="tool-btn" onClick={onClose} disabled={busy}>
              ✕
            </button>
          </div>
        </div>

        {mode === 'words' ? (
          <>
            <div className="transcript-toolbar">
              <input
                type="text"
                className="inspector-input"
                style={{ flex: 1, minWidth: 160 }}
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={zh ? '搜索台词或说话人…' : 'Filter words or speaker…'}
              />
              <button
                type="button"
                className="pill-btn prominent"
                disabled={busy || selectedWordIds.size === 0}
                onClick={() =>
                  void runTranscriptMutation(
                    'delete_words',
                    { word_ids: Array.from(selectedWordIds) },
                    zh
                      ? `已真切删除 ${selectedWordIds.size} 个词（音画双轨联动）`
                      : `Cut ${selectedWordIds.size} word(s) across video + linked audio`
                  )
                }
              >
                {zh ? `真切删除所选 (${selectedWordIds.size})` : `Cut Selected (${selectedWordIds.size})`}
              </button>
              <button
                type="button"
                className="pill-btn"
                disabled={busy || words.length === 0}
                onClick={() =>
                  void runTranscriptMutation(
                    'clean_fillers',
                    { languages: ['zh', 'en'] },
                    zh ? '已一键清理中英口癖词' : 'Cleaned filler words'
                  )
                }
              >
                {zh ? '一键清口癖' : 'Clean Fillers'}
              </button>
              <select
                className="inspector-select"
                value={silenceMode}
                onChange={(e) => setSilenceMode(e.target.value as SilenceMode)}
                title={zh ? '静音压缩模式' : 'Silence compression preset'}
              >
                <option value="tight">{zh ? '紧凑 (Tight)' : 'Tight'}</option>
                <option value="natural">{zh ? '自然 (Natural)' : 'Natural'}</option>
                <option value="broadcast">{zh ? '广电 (Broadcast)' : 'Broadcast'}</option>
              </select>
              <button
                type="button"
                className="pill-btn"
                disabled={busy}
                onClick={() =>
                  void runTranscriptMutation(
                    'compress_silences',
                    { mode: silenceMode },
                    zh ? `已按 ${silenceMode} 模式压缩静音气口` : `Compressed silences (${silenceMode})`
                  )
                }
              >
                {zh ? '静音压缩' : 'Compress Silences'}
              </button>
              <button type="button" className="tool-btn" disabled={busy} onClick={() => void loadWords()}>
                {zh ? '刷新' : 'Refresh'}
              </button>
            </div>

            <div className="transcript-word-stream">
              {filteredWords.length === 0 ? (
                <div className="transcript-empty-state">
                  <div style={{ fontSize: 13, fontWeight: 500 }}>
                    {zh ? '当前时间轴暂无逐词转写数据' : 'No word-level transcript found on the active timeline'}
                  </div>
                  <div className="settings-hint">
                    {zh
                      ? '先运行本地语音转写（Whisper / Silero-VAD），即可像改文档一样选中词句真切视频与联动音频。'
                      : 'Run local transcription first to edit video + linked audio by selecting words directly.'}
                  </div>
                  <button
                    type="button"
                    className="pill-btn prominent"
                    disabled={busy || project.assets.length === 0}
                    onClick={() => void handleTranscribeNow()}
                  >
                    {busy ? (zh ? '转写中…' : 'Transcribing…') : zh ? '一键语音转写' : 'Transcribe Timeline'}
                  </button>
                </div>
              ) : (
                <div className="transcript-word-flow">
                  {filteredWords.map((w, idx) => {
                    const prevSpeaker = idx > 0 ? filteredWords[idx - 1].speaker : undefined
                    const showSpeakerHeader = Boolean(w.speaker && w.speaker !== prevSpeaker)
                    const isSelected = selectedWordIds.has(w.id)
                    const isPlaying = playhead >= w.start && playhead <= Math.max(w.end, w.start + 0.05)
                    return (
                      <React.Fragment key={w.id}>
                        {showSpeakerHeader && (
                          <div className="transcript-speaker-break">
                            <span
                              className="transcript-speaker-pill mono"
                              style={{ borderColor: speakerBadgeColor(w.speaker), color: speakerBadgeColor(w.speaker) }}
                            >
                              {w.speaker}
                            </span>
                            <span className="mono" style={{ fontSize: 10, color: 'var(--text-faint)' }}>
                              {formatSec(w.start)}
                            </span>
                          </div>
                        )}
                        <button
                          type="button"
                          className={`transcript-word-chip ${isSelected ? 'selected' : ''} ${isPlaying ? 'playing' : ''} ${w.is_filler ? 'filler' : ''}`}
                          onClick={(e) => handleWordClick(idx, w, e)}
                          title={`${formatSec(w.start)} – ${formatSec(w.end)}${w.speaker ? ` · ${w.speaker}` : ''}`}
                        >
                          {w.text}
                        </button>
                      </React.Fragment>
                    )
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="transcript-toolbar">
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                stamp: <strong>{scriptStamp || '—'}</strong>
              </span>
              <span style={{ flex: 1 }} />
              <button type="button" className="tool-btn" disabled={busy} onClick={() => void loadScript()}>
                {zh ? '重新读取' : 'Reload'}
              </button>
              <button type="button" className="pill-btn" disabled={busy || !markdown.trim()} onClick={() => void handlePlanScript()}>
                {zh ? 'Plan 预览差异' : 'Plan Diff'}
              </button>
              <button
                type="button"
                className="pill-btn prominent"
                disabled={busy || !markdown.trim()}
                onClick={() => void handleApplyScript()}
              >
                {zh ? '原子应用至时间轴' : 'Apply Atomically'}
              </button>
            </div>
            <textarea
              className="transcript-script-textarea mono"
              value={markdown}
              onChange={(e) => {
                setMarkdown(e.target.value)
                setPlanResult(null)
              }}
              spellCheck={false}
              placeholder={zh ? '点击「重新读取」拉取无帧号 timeline.md 声明式脚本…' : 'Click Reload to fetch declarative timeline.md…'}
            />
            {planResult && (
              <div className="transcript-plan-box mono">
                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                  {zh ? 'Plan 预览结果（未写入时间轴）' : 'Plan Preview (Dry-Run)'}
                </div>
                <pre style={{ margin: 0, whiteSpace: 'pre-wrap', maxHeight: 110, overflow: 'auto' }}>
                  {JSON.stringify(planResult, null, 2)}
                </pre>
              </div>
            )}
          </>
        )}

        {(errorMsg || statusMsg) && (
          <div className={`transcript-status-bar mono ${errorMsg ? 'error' : ''}`}>
            {errorMsg || statusMsg}
          </div>
        )}
      </div>
    </div>
  )
}
