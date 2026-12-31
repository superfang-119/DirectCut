// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import type { CaptionStylePresetDef } from '../../../shared/wave2Catalog'
import { resolveCaptionOutline, type CaptionTrack, type CaptionWord } from '../types/project'
import { rgbaToHex } from './InspectorTextSolid'
import { captionWordAtTime, captionWordsForPreview } from './captionPreviewModel'

export const CaptionPresetPreviewCard: React.FC<{
  preset: CaptionStylePresetDef
  active: boolean
  isZh: boolean
  onApply: () => void
}> = ({ preset, active, isZh, onApply }) => {
  const accent = preset.highlight ? rgbaToHex(preset.highlightColor) : rgbaToHex(preset.textColor)
  return (
    <button
      type="button"
      className={`caption-preset-chip${active ? ' active' : ''}`}
      data-testid={`caption-preset-${preset.id}`}
      style={{ background: preset.previewBg, color: preset.previewText }}
      onClick={onApply}
      title={`${preset.nameEn} / ${preset.nameZh}`}
    >
      <span
        className={`caption-preset-sample motion-${preset.motion}`}
        data-testid={`caption-preset-preview-${preset.id}`}
        data-motion={preset.motion}
        style={{
          color: rgbaToHex(preset.textColor),
          textShadow: preset.outline ? `0 0 ${Math.max(1, preset.outlineWidth / 2)}px ${rgbaToHex(preset.outlineColor)}` : undefined
        }}
      >
        <span
          style={preset.pillBg ? {
            background: rgbaToHex(preset.pillColor),
            borderRadius: preset.pillRadius,
            padding: '1px 4px'
          } : undefined}
        >
          Aa <strong style={{ color: accent }}>Hi</strong>
        </span>
      </span>
      <span className="caption-preset-label">{isZh ? preset.nameZh : preset.nameEn}</span>
    </button>
  )
}

export const CaptionWordPreview: React.FC<{
  text: string
  start: number
  end: number
  words?: readonly CaptionWord[]
  selectedWordIndex?: number
  style: CaptionTrack['style']
  isZh: boolean
  onSeek?: (timeSec: number) => void
  onSelectWord?: (index: number) => void
}> = ({ text, start, end, words, selectedWordIndex, style, isZh, onSeek, onSelectWord }) => {
  const timedWords = useMemo(() => captionWordsForPreview(text, start, end, words), [text, start, end, words])
  const duration = Math.max(0, end - start)
  const [elapsed, setElapsed] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    setElapsed(0)
    setPlaying(false)
  }, [text, start, end, words])

  useEffect(() => {
    if (!playing || duration <= 0) return
    let frame = 0
    const startedAt = performance.now()
    const tick = (now: number) => {
      const next = Math.min(duration, elapsed + (now - startedAt) / 1000)
      setElapsed(next)
      if (next >= duration) {
        setPlaying(false)
        return
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, duration, elapsed])

  const activeIndex = captionWordAtTime(timedWords, start + elapsed)
  const outline = resolveCaptionOutline(style)
  const canPlay = timedWords.length > 0 && duration > 0

  const togglePlaying = () => {
    if (!canPlay) return
    if (!playing && elapsed >= duration) setElapsed(0)
    onSeek?.(start)
    setPlaying((value) => !value)
  }

  return (
    <div className="caption-word-preview" data-testid="caption-word-preview">
      <div className="caption-subhead">
        <span>{isZh ? '逐字预览' : 'Word preview'}</span>
        <div style={{ display: 'flex', gap: 4 }}>
          <button type="button" className={`tool-btn ${playing ? 'active' : ''}`} data-testid="caption-word-preview-toggle" disabled={!canPlay} onClick={togglePlaying}>
            {playing ? (isZh ? '暂停' : 'Pause') : (isZh ? '播放' : 'Play')}
          </button>
          <button type="button" className="tool-btn" data-testid="caption-word-preview-replay" disabled={!canPlay} onClick={() => { setElapsed(0); onSeek?.(start); setPlaying(true) }}>
            {isZh ? '重播' : 'Replay'}
          </button>
        </div>
      </div>
      <div
        className={`caption-word-preview-stage motion-${style.motion || 'none'}`}
        data-testid="caption-word-preview-stage"
        data-active-word={activeIndex}
        style={{
          color: rgbaToHex(style.textColor ?? { r: 1, g: 1, b: 1, a: 1 }),
          background: style.pillBg ? rgbaToHex(style.pillColor ?? { r: 0, g: 0, b: 0, a: 0.75 }) : 'var(--well)',
          borderRadius: style.pillBg ? style.pillRadius ?? 12 : 6,
          fontSize: Math.max(16, Math.min(32, style.size / 2.4)),
          textShadow: outline.enabled ? `0 0 ${Math.max(1, outline.width / 2)}px ${rgbaToHex(style.outlineColor ?? { r: 0, g: 0, b: 0, a: 1 })}` : undefined
        }}
      >
        {timedWords.length > 0 ? timedWords.map((word, index) => (
          <button
            type="button"
            key={`${index}-${word.text}`}
            className={`caption-word-token${index === activeIndex ? ' is-active' : index < activeIndex ? ' is-spoken' : ''}${index === selectedWordIndex ? ' is-selected' : ''}`}
            data-testid={`caption-word-token-${index}`}
            aria-pressed={index === selectedWordIndex}
            disabled={!onSelectWord}
            onClick={() => {
              onSelectWord?.(index)
              onSeek?.(word.start)
            }}
            style={{
              color: index === activeIndex && style.highlight
                ? rgbaToHex(style.highlightColor ?? { r: 1, g: 0.85, b: 0.2, a: 1 })
                : word.color ?? undefined,
              fontWeight: word.fontWeight ?? 700,
              fontSize: Math.max(12, Math.min(48, (style.size / 2.4) * (word.fontScale ?? 1)))
            }}
          >
            {word.text}
          </button>
        )) : <span className="caption-word-preview-empty">{isZh ? '暂无字幕文本' : 'No caption text'}</span>}
      </div>
      <div className="caption-word-preview-meta">
        <span>{start.toFixed(2)}s → {end.toFixed(2)}s</span>
        <span aria-live="polite">{activeIndex >= 0 ? `${activeIndex + 1}/${timedWords.length}` : `0/${timedWords.length}`}</span>
      </div>
    </div>
  )
}
