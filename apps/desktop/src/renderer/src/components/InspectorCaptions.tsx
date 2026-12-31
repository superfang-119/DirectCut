// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import {
  CAPTION_ANCHORS,
  CAPTION_MOTIONS,
  CAPTION_STYLE_PRESETS,
  computeCaptionTranslationFingerprint,
  isCaptionTranslationStale,
  type CaptionAnchorKind,
  type CaptionMotionKind
} from '../../../shared/wave2Catalog'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  buildDynamicCaptionBlocks,
  defaultCaptionTrack,
  normalizeLoadedProject,
  resolveCaptionOutline,
  type CaptionOverride,
  type CaptionTrack,
  type Project
} from '../types/project'
import type { CaptionWord } from '../types/project'
import { hexToRgba, rgbaToHex } from './InspectorTextSolid'
import { CaptionPresetPreviewCard, CaptionWordPreview } from './CaptionPreview'
import { canMergeCaptionOverrides, captionOverrideEnd, captionOverrideKey } from './captionPreviewModel'

interface InspectorCaptionsProps {
  project: Project
  projectName?: string
  language: AppLanguage
  playheadRef: React.MutableRefObject<number>
  onMutateProject: (fn: (prev: Project) => Project) => void
  onLiveProject: (fn: (prev: Project) => Project) => void
  onCommit: () => void
  onSeek?: (timeSec: number) => void
  onToast?: (msg: string) => void
  onAvoidFaceSafeZone?: () => Promise<void> | void
  showSafeZones?: boolean
  onToggleSafeZones?: () => void
  transcriptsByPath?: Record<string, Array<{ start: number; end: number; text: string }>>
}

export const InspectorCaptions: React.FC<InspectorCaptionsProps> = ({
  project,
  projectName = 'Captions',
  language,
  playheadRef,
  onMutateProject,
  onLiveProject,
  onCommit,
  onSeek,
  onToast,
  onAvoidFaceSafeZone,
  showSafeZones,
  onToggleSafeZones,
  transcriptsByPath
}) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language.toLowerCase().startsWith('zh')

  const [overrideTimeStr, setOverrideTimeStr] = useState('0.00')
  const [overrideText, setOverrideText] = useState('')
  const [fixFrom, setFixFrom] = useState('')
  const [fixTo, setFixTo] = useState('')
  const [asrLang, setAsrLang] = useState<string>('auto')
  const [oneClickPreset, setOneClickPreset] = useState<string>(() => project.captions?.style.preset || 'tiktok_pop')
  const [asrBusy, setAsrBusy] = useState(false)
  const [avoidBusy, setAvoidBusy] = useState(false)
  const [showAllPresets, setShowAllPresets] = useState(false)
  const [selectedOverrideIds, setSelectedOverrideIds] = useState<string[]>([])
  const [batchFind, setBatchFind] = useState('')
  const [batchReplace, setBatchReplace] = useState('')
  const [batchDelta, setBatchDelta] = useState('0.00')
  const [batchStatus, setBatchStatus] = useState('')
  const [batchBusy, setBatchBusy] = useState(false)
  const [selectedWordIndex, setSelectedWordIndex] = useState<number | null>(null)

  const captions: CaptionTrack | undefined = project.captions
  const overrides: CaptionOverride[] = captions?.overrides ?? []
  const sortedOverrides = useMemo(() => overrides
    .map((override, sourceIndex) => ({
      override,
      sourceIndex,
      key: captionOverrideKey(override, sourceIndex),
      end: captionOverrideEnd(overrides, sourceIndex)
    }))
    .sort((a, b) => a.override.time - b.override.time || a.key.localeCompare(b.key)), [overrides])
  const fixesEntries = Object.entries(project.captionFixes ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string'
  )

  const currentFingerprint = useMemo(() => {
    const asrLines =
      overrides.length === 0
        ? buildDynamicCaptionBlocks(project, transcriptsByPath ?? {})
            .filter((b) => b.source === 'transcript')
            .map((b) => ({ start: b.start, text: b.text }))
        : undefined
    return computeCaptionTranslationFingerprint(overrides, asrLines, project.captionFixes)
  }, [overrides, project, transcriptsByPath])
  const bilingualStale = isCaptionTranslationStale(
    captions?.style.bilingualEnabled,
    captions?.style.translationFingerprint,
    currentFingerprint
  )

  const applyCaptionPreset = (presetId: string): void => {
    const preset = CAPTION_STYLE_PRESETS.find((p) => p.id === presetId)
    if (!preset) return
    onMutateProject((prev) => {
      const cap = prev.captions ?? defaultCaptionTrack()
      return {
        ...prev,
        captions: {
          ...cap,
          hidden: false,
          style: {
            ...cap.style,
            preset: preset.id,
            size: preset.size,
            y: preset.y,
            highlight: preset.highlight,
            textColor: { ...preset.textColor },
            highlightColor: { ...preset.highlightColor },
            outline: preset.outline,
            outlineWidth: preset.outlineWidth,
            outlineColor: { ...preset.outlineColor },
            ...(preset.pillBg
              ? { pillBg: true, pillColor: { ...preset.pillColor }, pillRadius: preset.pillRadius }
              : { pillBg: undefined, pillColor: undefined, pillRadius: undefined }),
            motion: preset.motion === 'none' ? undefined : preset.motion,
            anchor: preset.anchor
          }
        }
      }
    })
    onToast?.(zh ? `已套用字幕模板：${preset.nameZh}` : `Applied caption preset: ${preset.nameEn}`)
  }

  const handleAvoidFace = async (): Promise<void> => {
    if (avoidBusy) return
    setAvoidBusy(true)
    try {
      if (onAvoidFaceSafeZone) {
        await onAvoidFaceSafeZone()
      } else if (window.directCut?.callMcpTool) {
        const res = await window.directCut.callMcpTool('track_and_safe_zones', {
          action: 'apply_caption_avoidance',
          time: playheadRef.current
        })
        if (res?.ok && res.updatedRoomJson) {
          const parsed = JSON.parse(res.updatedRoomJson) as { project?: Project }
          const nextProj = normalizeLoadedProject((parsed.project ?? parsed) as Project)
          onMutateProject(() => nextProj)
          onToast?.(zh ? '已完成人脸安全区自动避让落位' : 'Applied face-safe caption placement')
        } else {
          onToast?.(res?.error || (zh ? '避脸避让分析未返回修改' : 'Safe-zone avoidance unchanged'))
        }
      }
    } finally {
      setAvoidBusy(false)
    }
  }

  const ensureEnabled = (): void => {
    onMutateProject((prev) => {
      if (prev.captions) {
        return {
          ...prev,
          captions: { ...prev.captions, hidden: !prev.captions.hidden }
        }
      }
      return {
        ...prev,
        captions: defaultCaptionTrack(),
        clips: prev.clips.map((c) => (c.kind === 'audio' ? { ...c, captioned: true } : c))
      }
    })
  }

  const updateStyleLive = (patch: Partial<CaptionTrack['style']>, commit = false): void => {
    onLiveProject((prev) => {
      const cap = prev.captions ?? defaultCaptionTrack()
      return {
        ...prev,
        captions: {
          ...cap,
          style: { ...cap.style, ...patch }
        }
      }
    })
    if (commit) onCommit()
  }

  const handleAddOverride = (): void => {
    const trimmed = overrideText.trim()
    if (!trimmed) return
    const parsedTime = Number(overrideTimeStr)
    const t = Number.isFinite(parsedTime) ? Math.max(0, Math.round(parsedTime * 100) / 100) : Math.round(playheadRef.current * 100) / 100
    onMutateProject((prev) => {
      const cap = prev.captions ?? defaultCaptionTrack()
      const existing = cap.overrides ?? []
      const filtered = existing.filter((o) => Math.abs(o.time - t) > 0.05)
      const nextOverrides = [...filtered, { time: t, text: trimmed }].sort((a, b) => a.time - b.time)
      return {
        ...prev,
        captions: { ...cap, overrides: nextOverrides }
      }
    })
    setOverrideText('')
  }

  const handleRemoveOverride = (overrideKey: string): void => {
    onMutateProject((prev) => {
      if (!prev.captions) return prev
      return {
        ...prev,
        captions: {
          ...prev.captions,
          overrides: (prev.captions.overrides ?? []).filter((override, index) => captionOverrideKey(override, index) !== overrideKey)
        }
      }
    })
  }

  const handleAddFix = (): void => {
    const wrong = fixFrom.trim()
    const right = fixTo.trim()
    if (!wrong || !right) return
    onMutateProject((prev) => ({
      ...prev,
      captionFixes: { ...(prev.captionFixes ?? {}), [wrong]: right }
    }))
    setFixFrom('')
    setFixTo('')
  }

  const handleRemoveFix = (key: string): void => {
    onMutateProject((prev) => {
      const next = { ...(prev.captionFixes ?? {}) }
      delete next[key]
      return {
        ...prev,
        captionFixes: Object.keys(next).length > 0 ? next : undefined
      }
    })
  }

  const runCaptionOperation = async (
    operation: 'find_replace' | 'retime' | 'split' | 'merge' | 'update_text' | 'style_words',
    dryRun = false,
    overrideId = '',
    text = '',
    wordStyle?: { index: number; color?: string; fontWeight?: number | null; fontScale?: number | null }
  ): Promise<Record<string, unknown> | null> => {
    if (batchBusy || !window.directCut?.callMcpTool) return null
    if (operation === 'find_replace' && !batchFind.trim()) {
      onToast?.(zh ? '请输入要查找的字幕文本' : 'Enter caption text to find')
      return null
    }
    if ((operation === 'split' || operation === 'update_text' || operation === 'style_words') && !overrideId) {
      onToast?.(zh ? '请先选择一条字幕' : 'Select one caption first')
      return null
    }
    if (operation === 'merge' && !canMergeCaptionOverrides(overrides, selectedOverrideIds)) {
      onToast?.(zh ? '请选择时间线上连续的两条或更多字幕' : 'Select at least two consecutive captions')
      return null
    }
    const deltaSec = Number(batchDelta)
    if (operation === 'retime' && !Number.isFinite(deltaSec)) {
      onToast?.(zh ? '时间平移必须是数字' : 'Time shift must be numeric')
      return null
    }
    setBatchBusy(true)
    setBatchStatus('')
    try {
      const args: Record<string, unknown> = {
        action: 'edit_overrides',
        operation,
        dryRun,
        ...(selectedOverrideIds.length > 0 ? { overrideIds: selectedOverrideIds } : {}),
        ...(overrideId ? { overrideId } : {}),
        ...(operation === 'find_replace' ? { find: batchFind, replace: batchReplace } : {}),
        ...(operation === 'retime' ? { deltaSec } : {}),
        ...(operation === 'split' ? { splitTime: playheadRef.current } : {}),
        ...(operation === 'update_text' ? { text } : {}),
        ...(operation === 'style_words' && wordStyle
          ? { wordIndex: wordStyle.index, wordColor: wordStyle.color, fontWeight: wordStyle.fontWeight, fontScale: wordStyle.fontScale }
          : {})
      }
      const res = await window.directCut.callMcpTool('set_captions', args) as {
        ok?: boolean
        error?: string
        updatedRoomJson?: string
        data?: { changed?: number; replacementCount?: number }
      }
      if (!res?.ok) {
        const message = res?.error || (zh ? '字幕操作失败' : 'Caption operation failed')
        setBatchStatus(message)
        onToast?.(message)
        return null
      }
      if (dryRun) {
        const changed = res.data?.changed ?? 0
        setBatchStatus(zh
          ? `预览：影响 ${changed} 条字幕，替换 ${res.data?.replacementCount ?? 0} 处文本；工程未修改`
          : `Preview: ${changed} captions, ${res.data?.replacementCount ?? 0} replacements; project unchanged`)
        return res as unknown as Record<string, unknown>
      }
      if (res.updatedRoomJson) {
        const parsed = JSON.parse(res.updatedRoomJson) as { project?: Project }
        onMutateProject(() => normalizeLoadedProject((parsed.project ?? parsed) as Project))
      }
      if (operation !== 'update_text') setSelectedOverrideIds([])
      const changed = res.data?.changed ?? 0
      setBatchStatus(zh ? `已更新 ${changed} 条字幕，可用一次撤销恢复` : `Updated ${changed} captions; one Undo restores them`)
      onToast?.(zh ? `字幕操作完成：${changed} 条` : `Caption operation complete: ${changed}`)
      return res as unknown as Record<string, unknown>
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setBatchStatus(message)
      onToast?.(message)
      return null
    } finally {
      setBatchBusy(false)
    }
  }

  const handleAutoTranscribe = async (): Promise<void> => {
    if (!window.directCut?.transcribeMedia || asrBusy) return
    setAsrBusy(true)
    try {
      const roomJson = JSON.stringify({ version: 1, project })
      const res = await window.directCut.transcribeMedia(roomJson, {
        language: asrLang,
        vadFallback: true,
        applyToCaptions: true,
        replaceExisting: true
      })
      if (!res?.ok) {
        onToast?.(res?.error || res?.note || 'Auto transcription failed')
        return
      }
      if (res.roomJson) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        onMutateProject(() => nextProj)
        onToast?.(
          `${ex.capAutoTranscribe}: ${res.cueCount ?? 0} cues (${res.backend ?? 'asr'})${res.note ? ` · ${res.note.slice(0, 48)}` : ''}`
        )
      } else {
        onToast?.(res.note || 'No speech detected')
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err))
    } finally {
      setAsrBusy(false)
    }
  }

  const handleOneClickStyledCaptions = async (): Promise<void> => {
    if (!window.directCut?.transcribeMedia || asrBusy) return
    setAsrBusy(true)
    try {
      const roomJson = JSON.stringify({ version: 1, project })
      const res = await window.directCut.transcribeMedia(roomJson, {
        language: asrLang,
        vadFallback: true,
        applyToCaptions: true,
        replaceExisting: true,
        oneClickStyled: true,
        preset: oneClickPreset
      })
      if (!res?.ok) {
        onToast?.(res?.error || res?.note || (zh ? '一键智能字幕失败' : 'One-click auto captions failed'))
        return
      }
      if (res.roomJson) {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = normalizeLoadedProject((parsed.project ?? parsed) as Project)
        onMutateProject(() => nextProj)
        onToast?.(
          zh
            ? `一键智能字幕完成：${res.cueCount ?? 0} 条 · 样式 ${oneClickPreset}`
            : `Auto captions ready: ${res.cueCount ?? 0} cues (${oneClickPreset})`
        )
      } else {
        onToast?.(res.note || (zh ? '未检测到语音内容' : 'No speech detected'))
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : String(err))
    } finally {
      setAsrBusy(false)
    }
  }

  const handleImportSubtitles = async (): Promise<void> => {
    if (!window.directCut?.importCaptionsDialog) return
    const roomJson = JSON.stringify({ version: 1, project })
    const res = await window.directCut.importCaptionsDialog(roomJson, true)
    if (!res?.ok) {
      if (res?.error && res.error !== 'Canceled') onToast?.(`Import captions failed: ${res.error}`)
      return
    }
    if (res.roomJson) {
      try {
        const parsed = JSON.parse(res.roomJson) as { project?: Project }
        const nextProj = (parsed.project ?? parsed) as Project
        onMutateProject(() => nextProj)
        onToast?.(`Imported ${res.cueCount ?? 0} ${String(res.format || 'srt').toUpperCase()} captions`)
      } catch {
        onToast?.('Failed to parse imported captions')
      }
    }
  }

  const handleExportSubtitles = async (format: 'srt' | 'vtt'): Promise<void> => {
    if (!window.directCut?.exportCaptionsDialog) return
    const roomJson = JSON.stringify({ version: 1, project })
    const baseName = projectName.replace(/\.(room|dcut|cutplay)$/i, '') || 'DirectCut_Captions'
    const res = await window.directCut.exportCaptionsDialog(roomJson, format, baseName)
    if (res?.ok) {
      onToast?.(`Exported ${res.cueCount ?? 0} cues to ${format.toUpperCase()}`)
    } else if (res?.error && res.error !== 'Canceled') {
      onToast?.(`Export captions failed: ${res.error}`)
    }
  }

  const previewEntry = sortedOverrides.find((entry) => {
    const time = playheadRef.current
    return time >= entry.override.time && time < entry.end
  }) ?? sortedOverrides[0]
  useEffect(() => {
    setSelectedWordIndex(null)
  }, [previewEntry?.key, previewEntry?.override.words?.length])
  const selectedWord: CaptionWord | undefined = selectedWordIndex === null ? undefined : previewEntry?.override.words?.[selectedWordIndex]
  const applySelectedWordStyle = (patch: { color?: string; fontWeight?: number | null; fontScale?: number | null }): void => {
    if (!previewEntry || selectedWordIndex === null || !selectedWord) return
    void runCaptionOperation('style_words', false, previewEntry.key, '', {
      index: selectedWordIndex,
      color: patch.color ?? selectedWord.color,
      fontWeight: patch.fontWeight === undefined ? selectedWord.fontWeight : patch.fontWeight,
      fontScale: patch.fontScale === undefined ? selectedWord.fontScale : patch.fontScale
    })
  }

  return (
    <div className="inspector-section">
      <div className="section-label" style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
        <span>{tr.captions}</span>
        <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={() => void handleImportSubtitles()}
            title="Import .srt or .vtt subtitle file"
          >
            {ex.capImport}
          </button>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={() => void handleExportSubtitles('srt')}
            title="Export captions to .srt"
          >
            {ex.capExport}
          </button>
          {captions && (
            <button
              type="button"
              className="tool-btn"
              style={{ height: 18, fontSize: 10, padding: '0 5px' }}
              onClick={() =>
                onMutateProject((prev) => ({
                  ...prev,
                  captions: undefined,
                  clips: prev.clips.map((c) => (c.captioned ? { ...c, captioned: undefined } : c))
                }))
              }
              title="Remove caption track"
            >
              {ex.capClear}
            </button>
          )}
          <button
            type="button"
            className={`tool-btn ${captions && !captions.hidden ? 'active' : ''}`}
            style={{ height: 18, fontSize: 10, padding: '0 5px' }}
            onClick={ensureEnabled}
          >
            {!captions ? `+ ${ex.lblOn}` : captions.hidden ? ex.capHide : ex.lblOn}
          </button>
        </div>
      </div>

      {/* Offline ASR Auto-Transcribe & One-Click Styled Captions Bar */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>
        <select
          className="search-box"
          style={{ margin: 0, width: 72, height: 24, fontSize: 10.5, padding: '0 4px', flexShrink: 0 }}
          value={asrLang}
          onChange={(e) => setAsrLang(e.target.value)}
          disabled={asrBusy}
        >
          <option value="auto">{ex.capLangAuto}</option>
          <option value="zh">中文</option>
          <option value="en">EN</option>
          <option value="ja">日本語</option>
          <option value="fr">FR</option>
          <option value="de">DE</option>
          <option value="ko">한국어</option>
        </select>
        <button
          type="button"
          className="tool-btn active"
          style={{ flex: 1, height: 24, fontSize: 10.5, justifyContent: 'center' }}
          disabled={asrBusy}
          onClick={() => void handleAutoTranscribe()}
        >
          {asrBusy ? ex.capTranscribing : `🎙 ${ex.capAutoTranscribe}`}
        </button>
      </div>
      <div style={{ display: 'flex', gap: 4, marginBottom: 8 }}>
        <select
          className="search-box"
          style={{ margin: 0, width: 96, height: 24, fontSize: 10.5, padding: '0 4px', flexShrink: 0 }}
          value={oneClickPreset}
          onChange={(e) => setOneClickPreset(e.target.value)}
          disabled={asrBusy}
        >
          {CAPTION_STYLE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {zh ? p.nameZh : p.nameEn}
            </option>
          ))}
        </select>
        <button
          type="button"
          data-testid="btn-one-click-captions"
          className="pill-btn"
          style={{ flex: 1, height: 26, fontSize: 12, justifyContent: 'center' }}
          disabled={asrBusy}
          onClick={() => void handleOneClickStyledCaptions()}
        >
          {asrBusy ? ex.capTranscribing : (zh ? '一键自动字幕' : 'One-Click Captions')}
        </button>
      </div>

      {captions && (
        <>
          {/* Wave 2: 18 Viral Caption Style Templates */}
          <div className="caption-subblock" style={{ marginBottom: 8 }}>
            <div className="caption-subhead">
              <span>{zh ? `爆款字幕模板 (${CAPTION_STYLE_PRESETS.length})` : `Viral Presets (${CAPTION_STYLE_PRESETS.length})`}</span>
              <div style={{ display: 'flex', gap: 4 }}>
                {onToggleSafeZones && (
                  <button
                    type="button"
                    className={`tool-btn ${showSafeZones ? 'active' : ''}`}
                    style={{ height: 18, fontSize: 10, padding: '0 5px' }}
                    onClick={onToggleSafeZones}
                    title={zh ? '切换 18×32 安全区绿框显示' : 'Toggle 18×32 safe-zone overlay'}
                  >
                    {zh ? '安全区' : 'Safe'}
                  </button>
                )}
                <button
                  type="button"
                  className="tool-btn"
                  style={{ height: 18, fontSize: 10, padding: '0 5px' }}
                  disabled={avoidBusy}
                  onClick={() => void handleAvoidFace()}
                  title={zh ? 'AI 自动检测人脸并调整字幕安全区位置' : 'Auto-place captions avoiding faces'}
                >
                  {avoidBusy ? '...' : zh ? '避脸落位' : 'Avoid Face'}
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  style={{ height: 18, fontSize: 10, padding: '0 5px' }}
                  onClick={() => setShowAllPresets((v) => !v)}
                >
                  {showAllPresets ? (zh ? '收起' : 'Less') : zh ? '全部18套' : 'All 18'}
                </button>
              </div>
            </div>
            <div className="caption-preset-grid" data-testid="caption-preset-grid">
              {(showAllPresets ? CAPTION_STYLE_PRESETS : CAPTION_STYLE_PRESETS.slice(0, 6)).map((preset) => {
                const active = (captions.style.preset || 'default') === preset.id
                return (
                  <CaptionPresetPreviewCard
                    key={preset.id}
                    preset={preset}
                    active={active}
                    isZh={zh}
                    onApply={() => applyCaptionPreset(preset.id)}
                  />
                )
              })}
            </div>
          </div>

          {previewEntry && (
            <CaptionWordPreview
              text={previewEntry.override.text}
              start={previewEntry.override.time}
              end={previewEntry.end}
              words={previewEntry.override.words}
              selectedWordIndex={selectedWordIndex ?? undefined}
              style={captions.style}
              isZh={zh}
              onSeek={onSeek}
              onSelectWord={setSelectedWordIndex}
            />
          )}

          {previewEntry?.override.words && (
            <div className="caption-word-style-editor" data-testid="caption-word-style-editor">
              <div className="caption-subhead">
                <span>{zh ? '逐词局部样式' : 'Local word style'}</span>
                <button
                  type="button"
                  className="tool-btn"
                  data-testid="btn-caption-word-style-reset"
                  disabled={!selectedWord || batchBusy}
                  onClick={() => applySelectedWordStyle({ color: '', fontWeight: null, fontScale: null })}
                >
                  {zh ? '清除局部样式' : 'Clear local style'}
                </button>
              </div>
              {selectedWord ? (
                <div className="caption-word-style-controls">
                  <label>
                    <span>{zh ? '颜色' : 'Color'}</span>
                    <input
                      type="color"
                      data-testid="caption-word-color"
                      value={(selectedWord.color ?? rgbaToHex(captions.style.textColor ?? { r: 1, g: 1, b: 1, a: 1 })).slice(0, 7)}
                      onChange={(event) => applySelectedWordStyle({ color: `${event.target.value}FF` })}
                    />
                  </label>
                  <label>
                    <span>{zh ? '字重' : 'Weight'}</span>
                    <select
                      className="search-box"
                      data-testid="caption-word-weight"
                      value={selectedWord.fontWeight ?? captions.style.fontWeight ?? 700}
                      onChange={(event) => applySelectedWordStyle({ fontWeight: Number(event.target.value) })}
                    >
                      {[100, 200, 300, 400, 500, 600, 700, 750, 800, 900].map((weight) => <option key={weight} value={weight}>{weight}</option>)}
                    </select>
                  </label>
                  <label>
                    <span>{zh ? '倍率' : 'Scale'}</span>
                    <input
                      className="inspector-input mono"
                      data-testid="caption-word-scale"
                      key={`${previewEntry.key}:${selectedWordIndex}:${selectedWord.fontScale ?? 1}`}
                      defaultValue={selectedWord.fontScale ?? 1}
                      type="number"
                      min={0.5}
                      max={2}
                      step={0.05}
                      onBlur={(event) => {
                        const value = Number(event.currentTarget.value)
                        if (Number.isFinite(value)) applySelectedWordStyle({ fontScale: Math.max(0.5, Math.min(2, value)) })
                      }}
                    />
                  </label>
                </div>
              ) : (
                <div className="caption-word-style-hint">{zh ? '点击上方词语设置局部样式' : 'Select a word above to edit its local style'}</div>
              )}
            </div>
          )}

          {/* Wave 2: Motion + 3×3 Anchor Grid */}
          <div className="param-row" style={{ gridTemplateColumns: '64px 1fr' }}>
            <span style={{ color: 'var(--text-dim)' }}>{zh ? '入场动效' : 'Motion'}</span>
            <select
              className="search-box"
              style={{ margin: 0, height: 22, fontSize: 10.5, padding: '0 6px' }}
              value={captions.style.motion ?? 'none'}
              onChange={(e) => {
                const nextMotion = e.target.value as CaptionMotionKind
                updateStyleLive({ motion: nextMotion === 'none' ? undefined : nextMotion }, true)
              }}
            >
              {CAPTION_MOTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {zh ? m.nameZh : m.nameEn}
                </option>
              ))}
            </select>
          </div>

          <div className="caption-anchor-row">
            <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>{zh ? '3×3 锚点' : 'Anchor 3×3'}</span>
            <div className="caption-anchor-grid" data-testid="caption-anchor-grid">
              {CAPTION_ANCHORS.map((anc) => {
                const isAct = (captions.style.anchor ?? 'bottom_center') === anc.id
                return (
                  <button
                    key={anc.id}
                    type="button"
                    className={`caption-anchor-cell${isAct ? ' active' : ''}`}
                    title={zh ? anc.labelZh : anc.labelEn}
                    onClick={() =>
                      updateStyleLive({ anchor: anc.id as CaptionAnchorKind, y: anc.defaultY }, true)
                    }
                  />
                )
              })}
            </div>
          </div>

          {/* Wave 2: Pill Backdrop */}
          <div className="inspector-subrow" style={{ marginTop: 4, marginBottom: 4 }}>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={Boolean(captions.style.pillBg)}
                onChange={(e) =>
                  updateStyleLive(
                    e.target.checked
                      ? {
                          pillBg: true,
                          pillColor: captions.style.pillColor ?? { r: 0.06, g: 0.07, b: 0.1, a: 0.82 },
                          pillRadius: captions.style.pillRadius ?? 12
                        }
                      : {
                          pillBg: undefined,
                          pillColor: undefined,
                          pillRadius: undefined
                        },
                    true
                  )
                }
              />
              <span>{zh ? '胶囊底块' : 'Pill Backdrop'}</span>
            </label>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={Boolean(captions.style.bilingualEnabled)}
                onChange={(e) => {
                  if (e.target.checked) {
                    updateStyleLive(
                      {
                        bilingualEnabled: true,
                        ...(!captions.style.translationFingerprint
                          ? { translationFingerprint: currentFingerprint }
                          : {})
                      },
                      true
                    )
                  } else {
                    const hasLines = Boolean(
                      captions.style.bilingualLines &&
                        Object.values(captions.style.bilingualLines).some((v) => v.trim().length > 0)
                    )
                    updateStyleLive(
                      {
                        bilingualEnabled: undefined,
                        translationFingerprint: undefined,
                        ...(hasLines ? {} : { bilingualLines: undefined })
                      },
                      true
                    )
                  }
                }}
              />
              <span>{zh ? '双语副轨' : 'Bilingual'}</span>
            </label>
          </div>

          {captions.style.pillBg && (
            <>
              <div className="param-row" style={{ gridTemplateColumns: '76px 30px 1fr' }}>
                <span style={{ color: 'var(--text-dim)' }}>{zh ? '底块颜色' : 'Pill Color'}</span>
                <input
                  type="color"
                  className="color-picker-input"
                  value={rgbaToHex(captions.style.pillColor ?? { r: 0.06, g: 0.07, b: 0.1, a: 0.82 })}
                  onChange={(e) =>
                    updateStyleLive({
                      pillColor: hexToRgba(e.target.value, captions.style.pillColor?.a ?? 0.82)
                    })
                  }
                  onBlur={onCommit}
                />
                <span className="param-val mono">
                  {rgbaToHex(captions.style.pillColor ?? { r: 0.06, g: 0.07, b: 0.1, a: 0.82 }).toUpperCase()}
                </span>
              </div>
              <div className="param-row">
                <span style={{ color: 'var(--text-dim)' }}>{zh ? '底块圆角' : 'Pill Radius'}</span>
                <input
                  type="range"
                  min={0}
                  max={64}
                  step={1}
                  value={Math.max(0, Math.min(64, captions.style.pillRadius ?? 12))}
                  onChange={(e) => updateStyleLive({ pillRadius: Number(e.target.value) })}
                  onMouseUp={onCommit}
                />
                <span className="param-val mono">{Math.round(Math.max(0, Math.min(64, captions.style.pillRadius ?? 12)))}px</span>
              </div>
            </>
          )}

          {captions.style.bilingualEnabled && (
            <div className={`caption-bilingual-banner${bilingualStale ? ' stale' : ''}`}>
              <div style={{ flex: 1 }}>
                {bilingualStale
                  ? zh
                    ? '⚠ 原文已修改，双语副轨译文可能已过期'
                    : '⚠ Source captions changed — bilingual translation may be stale'
                  : zh
                    ? '✓ 双语副轨指纹已同步最新原文'
                    : '✓ Bilingual subtitle fingerprint is up to date'}
              </div>
              {bilingualStale && (
                <button
                  type="button"
                  className="tool-btn active"
                  style={{ height: 20, fontSize: 10, padding: '0 6px' }}
                  onClick={() => updateStyleLive({ translationFingerprint: currentFingerprint }, true)}
                >
                  {zh ? '同步指纹' : 'Mark Synced'}
                </button>
              )}
            </div>
          )}

          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.capSize}</span>
            <input
              type="range"
              min={28}
              max={140}
              step={1}
              value={captions.style.size}
              onChange={(e) => updateStyleLive({ size: Number(e.target.value) })}
              onMouseUp={onCommit}
            />
            <span className="param-val mono">{Math.round(captions.style.size)}</span>
          </div>
          <div className="param-row">
            <span style={{ color: 'var(--text-dim)' }}>{ex.lblPosY}</span>
            <input
              type="range"
              min={0.1}
              max={0.95}
              step={0.01}
              value={captions.style.y}
              onChange={(e) => updateStyleLive({ y: Number(e.target.value) })}
              onMouseUp={onCommit}
            />
            <span className="param-val mono">{Math.round(captions.style.y * 100)}%</span>
          </div>
          <div className="inspector-subrow" style={{ marginTop: 2, marginBottom: 6 }}>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={captions.style.highlight}
                onChange={(e) => updateStyleLive({ highlight: e.target.checked }, true)}
              />
              <span>{ex.capWordHighlight}</span>
            </label>
            <label className="inspector-check">
              <input
                type="checkbox"
                checked={captions.hidden}
                onChange={(e) =>
                  onMutateProject((prev) => ({
                    ...prev,
                    captions: prev.captions ? { ...prev.captions, hidden: e.target.checked } : defaultCaptionTrack()
                  }))
                }
              />
              <span>{ex.capHide}</span>
            </label>
          </div>
          <div className="param-row" style={{ gridTemplateColumns: '76px 30px 1fr' }}>
            <span style={{ color: 'var(--text-dim)' }}>{wb.capTextColor}</span>
            <input
              type="color"
              className="color-picker-input"
              value={rgbaToHex(captions.style.textColor ?? { r: 1, g: 1, b: 1, a: 1 })}
              onChange={(e) => updateStyleLive({ textColor: hexToRgba(e.target.value, 1) })}
              onBlur={onCommit}
            />
            <span className="param-val mono">
              {rgbaToHex(captions.style.textColor ?? { r: 1, g: 1, b: 1, a: 1 }).toUpperCase()}
            </span>
          </div>
          {captions.style.highlight && (
            <div className="param-row" style={{ gridTemplateColumns: '76px 30px 1fr' }}>
              <span style={{ color: 'var(--text-dim)' }}>{wb.capHighlightColor}</span>
              <input
                type="color"
                className="color-picker-input"
                value={rgbaToHex(captions.style.highlightColor ?? { r: 1, g: 0.85, b: 0.2, a: 1 })}
                onChange={(e) => updateStyleLive({ highlightColor: hexToRgba(e.target.value, 1) })}
                onBlur={onCommit}
              />
              <span className="param-val mono">
                {rgbaToHex(captions.style.highlightColor ?? { r: 1, g: 0.85, b: 0.2, a: 1 }).toUpperCase()}
              </span>
            </div>
          )}
          {(() => {
            const { enabled: outlineOn, width: outlineW } = resolveCaptionOutline(captions.style)
            return (
              <>
                <div className="param-row">
                  <label className="inspector-check" style={{ gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={outlineOn}
                      onChange={(e) =>
                        updateStyleLive(
                          e.target.checked
                            ? { outline: true, outlineWidth: outlineW > 0 ? outlineW : 5 }
                            : { outline: false, outlineWidth: 0 },
                          true
                        )
                      }
                    />
                    <span style={{ color: 'var(--text-dim)' }}>{wb.capOutlineWidth}</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={16}
                    step={0.5}
                    value={outlineOn ? outlineW : 0}
                    onChange={(e) => {
                      const nextW = Number(e.target.value)
                      updateStyleLive({ outline: nextW > 0, outlineWidth: nextW })
                    }}
                    onMouseUp={onCommit}
                  />
                  <span className="param-val mono">{(outlineOn ? outlineW : 0).toFixed(1)}px</span>
                </div>
                {outlineOn && outlineW > 0 && (
                  <div className="param-row" style={{ gridTemplateColumns: '76px 30px 1fr', marginBottom: 8 }}>
                    <span style={{ color: 'var(--text-dim)' }}>{wb.capOutlineColor}</span>
                    <input
                      type="color"
                      className="color-picker-input"
                      value={rgbaToHex(captions.style.outlineColor ?? { r: 0, g: 0, b: 0, a: 1 })}
                      onChange={(e) => updateStyleLive({ outlineColor: hexToRgba(e.target.value, 1) })}
                      onBlur={onCommit}
                    />
                    <span className="param-val mono">
                      {rgbaToHex(captions.style.outlineColor ?? { r: 0, g: 0, b: 0, a: 1 }).toUpperCase()}
                    </span>
                  </div>
                )}
              </>
            )
          })()}
        </>
      )}

      <div className="caption-editor-batch" data-testid="caption-editor-batch">
        <div className="caption-subhead">
          <span>{zh ? `批量编辑 (${selectedOverrideIds.length}/${sortedOverrides.length})` : `Batch edit (${selectedOverrideIds.length}/${sortedOverrides.length})`}</span>
          <button
            type="button"
            className="tool-btn"
            data-testid="caption-select-all"
            disabled={batchBusy || sortedOverrides.length === 0}
            onClick={() => setSelectedOverrideIds(selectedOverrideIds.length === sortedOverrides.length ? [] : sortedOverrides.map((entry) => entry.key))}
          >
            {selectedOverrideIds.length === sortedOverrides.length ? (zh ? '全不选' : 'None') : (zh ? '全选' : 'All')}
          </button>
        </div>
        <div className="caption-editor-batch-grid">
          <input className="inspector-input" data-testid="caption-find-input" value={batchFind} onChange={(event) => setBatchFind(event.target.value)} placeholder={zh ? '查找文本' : 'Find text'} />
          <input className="inspector-input" data-testid="caption-replace-input" value={batchReplace} onChange={(event) => setBatchReplace(event.target.value)} placeholder={zh ? '替换为' : 'Replace with'} />
        </div>
        <div className="caption-editor-batch-actions">
          <button type="button" className="tool-btn" data-testid="btn-caption-find-preview" disabled={batchBusy} onClick={() => void runCaptionOperation('find_replace', true)}>{zh ? '预览' : 'Preview'}</button>
          <button type="button" className="tool-btn active" data-testid="btn-caption-find-apply" disabled={batchBusy} onClick={() => void runCaptionOperation('find_replace')}>{zh ? '应用替换' : 'Replace'}</button>
          <input className="inspector-input mono" data-testid="caption-delta-input" style={{ width: 64 }} value={batchDelta} onChange={(event) => setBatchDelta(event.target.value)} title={zh ? '秒数平移' : 'Shift seconds'} />
          <button type="button" className="tool-btn" data-testid="btn-caption-retime" disabled={batchBusy} onClick={() => void runCaptionOperation('retime')}>{zh ? '平移' : 'Shift'}</button>
          <button type="button" className="tool-btn" data-testid="btn-caption-split" disabled={batchBusy || selectedOverrideIds.length !== 1} onClick={() => void runCaptionOperation('split', false, selectedOverrideIds[0] || '')}>{zh ? '按播放头拆分' : 'Split at playhead'}</button>
          <button type="button" className="tool-btn" data-testid="btn-caption-merge" disabled={batchBusy || !canMergeCaptionOverrides(overrides, selectedOverrideIds)} onClick={() => void runCaptionOperation('merge')}>{zh ? '合并' : 'Merge'}</button>
        </div>
        {batchStatus && <div className="caption-editor-status" data-testid="caption-editor-status">{batchStatus}</div>}
      </div>

      {/* Timed Caption Overrides */}
      <div className="caption-subblock">
        <div className="caption-subhead">
          <span>{ex.capTimedOverrides} ({overrides.length})</span>
          <button
            type="button"
            className="tool-btn"
            style={{ height: 18, fontSize: 10, padding: '0 6px' }}
            onClick={() => setOverrideTimeStr(playheadRef.current.toFixed(2))}
            title="Capture current playhead time"
          >
            {ex.capAtPlayhead}
          </button>
        </div>
        <div className="caption-add-row">
          <input
            type="text"
            className="inspector-input mono"
            style={{ width: 56, flexShrink: 0 }}
            value={overrideTimeStr}
            onChange={(e) => setOverrideTimeStr(e.target.value)}
            placeholder="0.00"
            title="Time in seconds"
          />
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            value={overrideText}
            onChange={(e) => setOverrideText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleAddOverride()
              }
            }}
            placeholder={ex.capOverridePlaceholder}
          />
          <button type="button" className="tool-btn active" style={{ height: 24, padding: '0 7px' }} onClick={handleAddOverride}>
            +
          </button>
        </div>
        {overrides.length > 0 && (
          <div className="caption-list">
            {sortedOverrides.map(({ override: ov, key, end }) => {
              const lineKey = ov.time.toFixed(2)
              const biVal = captions?.style.bilingualLines?.[lineKey] ?? ''
              const selected = selectedOverrideIds.includes(key)
              return (
                <div key={`${key}:${ov.text}`} className="caption-list-item">
                  <div className={`caption-list-row${selected ? ' is-selected' : ''}`}>
                    <input
                      type="checkbox"
                      className="caption-id-check"
                      data-testid={`caption-select-${key}`}
                      checked={selected}
                      aria-label={zh ? '选择字幕' : 'Select caption'}
                      onChange={() => setSelectedOverrideIds((current) => current.includes(key) ? current.filter((id) => id !== key) : [...current, key])}
                    />
                    <button
                      type="button"
                      className="caption-time-btn mono"
                      onClick={() => onSeek?.(ov.time)}
                      title={zh ? '跳转到字幕时间' : 'Jump to caption time'}
                    >
                      {ov.time.toFixed(2)}–{end.toFixed(2)}s
                    </button>
                    <textarea
                      className="caption-edit-input"
                      data-testid={`caption-text-${key}`}
                      defaultValue={ov.text}
                      aria-label={zh ? '编辑字幕文本' : 'Edit caption text'}
                      onBlur={(event) => {
                        if (event.currentTarget.value !== ov.text) void runCaptionOperation('update_text', false, key, event.currentTarget.value)
                      }}
                    />
                    <button
                      type="button"
                      className="caption-del-btn"
                      onClick={() => handleRemoveOverride(key)}
                      title={zh ? '删除字幕' : 'Delete override'}
                    >
                      ×
                    </button>
                  </div>
                  {captions?.style.bilingualEnabled && (
                    <input
                      type="text"
                      className="inspector-input caption-bi-input"
                      value={biVal}
                      placeholder={zh ? '输入双语副轨译文...' : 'Bilingual secondary line...'}
                      onChange={(e) => {
                        const nextVal = e.target.value
                        const nextLines = { ...(captions.style.bilingualLines ?? {}) }
                        if (nextVal.trim().length > 0) {
                          nextLines[lineKey] = nextVal
                        } else {
                          delete nextLines[lineKey]
                        }
                        updateStyleLive({
                          bilingualLines: Object.keys(nextLines).length > 0 ? nextLines : undefined,
                          translationFingerprint: currentFingerprint
                        })
                      }}
                      onBlur={onCommit}
                    />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Caption Fixes Dictionary (captionFixes) */}
      <div className="caption-subblock" style={{ marginTop: 8 }}>
        <div className="caption-subhead">
          <span>{ex.capWordFixes} ({fixesEntries.length})</span>
        </div>
        <div className="caption-add-row">
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            value={fixFrom}
            onChange={(e) => setFixFrom(e.target.value)}
            placeholder={ex.capWrongPlaceholder}
          />
          <input
            type="text"
            className="inspector-input"
            style={{ flex: 1, minWidth: 0 }}
            value={fixTo}
            onChange={(e) => setFixTo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                handleAddFix()
              }
            }}
            placeholder={ex.capRightPlaceholder}
          />
          <button type="button" className="tool-btn active" style={{ height: 24, padding: '0 7px' }} onClick={handleAddFix}>
            +
          </button>
        </div>
        {fixesEntries.length > 0 && (
          <div className="caption-list">
            {fixesEntries.map(([wrong, right]) => (
              <div key={wrong} className="caption-list-row">
                <span className="caption-list-text mono" title={`${wrong} → ${right}`}>
                  {wrong} → {right}
                </span>
                <button
                  type="button"
                  className="caption-del-btn"
                  onClick={() => handleRemoveFix(wrong)}
                  title="Delete fix"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
