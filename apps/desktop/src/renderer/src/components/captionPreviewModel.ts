// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import type { CaptionOverride, CaptionWord } from '../types/project'

export function captionOverrideEnd(overrides: readonly CaptionOverride[], index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= overrides.length) {
    throw new RangeError(`Caption override index out of range: ${index}`)
  }
  const current = overrides[index]
  if (typeof current.end === 'number') return current.end
  const next = overrides[index + 1]
  return next ? Math.min(current.time + 10, next.time) : current.time + 3.5
}

export function captionWords(text: string): string[] {
  return text.match(/[A-Za-z0-9_]+|\s+|./gu) ?? []
}

export function captionWordAtTime(words: readonly CaptionWord[], time: number): number {
  if (!Number.isFinite(time)) return -1
  return words.findIndex((word) => time >= word.start && time < word.end)
}

export function captionWordsForPreview(text: string, start: number, end: number, words?: readonly CaptionWord[]): readonly CaptionWord[] {
  if (words && words.length > 0) return words
  const tokens = captionWords(text)
  if (tokens.length === 0) return []
  const duration = Math.max(0.05, end - start)
  const step = duration / tokens.length
  return tokens.map((token, index) => ({
    start: start + step * index,
    end: start + step * (index + 1),
    text: token
  }))
}

export function activeCaptionWordIndex(words: readonly string[], progress: number): number {
  if (words.length === 0) return -1
  const normalized = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0
  return Math.min(words.length - 1, Math.floor(normalized * words.length))
}

export function captionOverrideKey(override: CaptionOverride, index: number): string {
  return override.id?.trim() || `override:${index}:${override.time.toFixed(3)}`
}

export function canMergeCaptionOverrides(overrides: readonly CaptionOverride[], selectedIds: readonly string[]): boolean {
  if (selectedIds.length < 2 || new Set(selectedIds).size !== selectedIds.length) return false
  const indices = new Map(overrides.map((override, index) => [captionOverrideKey(override, index), index] as const))
  const selectedIndices = selectedIds.map((id) => indices.get(id)).filter((index): index is number => index !== undefined)
  if (selectedIndices.length !== selectedIds.length) return false
  const sorted = [...selectedIndices].sort((a, b) => a - b)
  for (let index = 1; index < sorted.length; ++index) {
    const previous = sorted[index - 1]
    if (previous === undefined || sorted[index] !== previous + 1) return false
  }
  return true
}
