// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut
// Author: 方知微 (@superfang119) | GPL-3.0-or-later OR Commercial

import React, { useEffect, useMemo, useState } from 'react'
import { setShortcutRecordingActive } from '../hooks/useEditorShortcuts'
import type { AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  applyShortcutPreset,
  eventToCombo,
  formatComboDisplay,
  getActiveShortcutPreset,
  getEffectiveDefaultCombo,
  getResolvedShortcuts,
  getShortcutLabel,
  rebindShortcut,
  resetOneShortcut,
  SHORTCUT_DEFS,
  subscribeShortcutChanges,
  type ShortcutActionId,
  type ShortcutDef,
  type ShortcutGroupId,
  type ShortcutPresetId
} from '../utils/shortcuts'

export interface ShortcutGroupView {
  id: ShortcutGroupId
  title: string
  items: ShortcutDef[]
}

/**
 * 共享快捷键状态与录制钩子（供 ShortcutsModal 与 SettingsModal › 快捷键 共同复用）。
 */
export function useShortcutBindings(
  language: AppLanguage,
  query: string,
  options?: {
    prefixEditLabel?: boolean
    onToast?: (msg: string, ms?: number) => void
  }
): {
  bindings: Record<ShortcutActionId, string>
  recordingId: ShortcutActionId | null
  setRecordingId: React.Dispatch<React.SetStateAction<ShortcutActionId | null>>
  filteredGroups: ShortcutGroupView[]
  hasAnyCustom: boolean
} {
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)
  const zh = language === 'zh-CN'
  const prefixEdit = Boolean(options?.prefixEditLabel)
  const onToast = options?.onToast

  const [bindings, setBindings] = useState<Record<ShortcutActionId, string>>(() => getResolvedShortcuts())
  const [preset, setPreset] = useState<ShortcutPresetId>(() => getActiveShortcutPreset())
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null)

  useEffect(() => {
    return subscribeShortcutChanges(() => {
      setBindings(getResolvedShortcuts())
      setPreset(getActiveShortcutPreset())
    })
  }, [])

  useEffect(() => {
    setShortcutRecordingActive(recordingId !== null)
    if (!recordingId) return
    const onCapture = (e: KeyboardEvent): void => {
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') {
        setRecordingId(null)
        return
      }
      const combo = eventToCombo(e)
      if (!combo) return
      const res = rebindShortcut(recordingId, combo)
      setRecordingId(null)
      if (res.conflictActionId) {
        onToast?.(`${wb.scConflictReplaced}: ${getShortcutLabel(res.conflictActionId, language)}`, 2600)
      }
    }
    window.addEventListener('keydown', onCapture, true)
    return () => {
      setShortcutRecordingActive(false)
      window.removeEventListener('keydown', onCapture, true)
    }
  }, [recordingId, language, onToast, wb.scConflictReplaced])

  const filteredGroups = useMemo<ShortcutGroupView[]>(() => {
    const q = query.trim().toLowerCase()
    const prefix = prefixEdit ? (zh ? '剪辑 · ' : 'Edit · ') : ''
    const groupMeta: Array<{ id: ShortcutGroupId; title: string }> = [
      { id: 'playback', title: `${prefix}${ex.scGroupPlayback}` },
      { id: 'timeline', title: `${prefix}${ex.scGroupTimeline}` },
      { id: 'workspace', title: `${prefix}${ex.scGroupWorkspace}` }
    ]
    return groupMeta.map((g) => ({
      ...g,
      items: SHORTCUT_DEFS.filter((def) => {
        if (def.group !== g.id) return false
        if (!q) return true
        const label = getShortcutLabel(def.id, language).toLowerCase()
        const keyStr = formatComboDisplay(bindings[def.id]).toLowerCase()
        return label.includes(q) || keyStr.includes(q)
      })
    }))
  }, [bindings, language, query, prefixEdit, zh, ex.scGroupPlayback, ex.scGroupTimeline, ex.scGroupWorkspace])

  const hasAnyCustom = SHORTCUT_DEFS.some((d) => bindings[d.id] !== getEffectiveDefaultCombo(d.id, preset))

  return { bindings, recordingId, setRecordingId, filteredGroups, hasAnyCustom }
}

/** 快捷键方案一键切换（剪映专业版默认 vs DirectCut 原版） */
export const ShortcutPresetSwitcher: React.FC<{
  language: AppLanguage
  onToast?: (msg: string, ms?: number) => void
}> = ({ language, onToast }) => {
  const zh = language === 'zh-CN'
  const [preset, setPreset] = useState<ShortcutPresetId>(() => getActiveShortcutPreset())
  useEffect(() => subscribeShortcutChanges(() => setPreset(getActiveShortcutPreset())), [])

  const pick = (next: ShortcutPresetId): void => {
    if (next === preset) return
    applyShortcutPreset(next)
    onToast?.(
      next === 'jianying'
        ? zh
          ? '已切换为剪映专业版键位（A 选择 · B 刀片 · Ctrl+B 分割 · P 磁吸 · N 吸附）'
          : 'Switched to JianYing / CapCut shortcut preset (A/B/Ctrl+B/P/N)'
        : zh
          ? '已切换为 DirectCut 原版键位（V 选择 · C 刀片 · B 分割 · S 吸附）'
          : 'Switched to DirectCut Classic shortcut preset (V/C/B/S)',
      2600
    )
  }

  return (
    <div className="dc-sc-preset-bar" data-testid="shortcut-preset-bar">
      <div className="dc-sc-preset-info">
        <span className="dc-sc-preset-title">{zh ? '快捷键方案' : 'Keymap Preset'}</span>
        <span className="dc-sc-preset-hint">
          {preset === 'jianying'
            ? zh
              ? '剪映习惯：A 选择 · B 刀片 · Ctrl+B 分割 · Q/W 左右裁 · P 磁吸 · N 吸附'
              : 'JianYing style: A Select · B Blade · Ctrl+B Split · Q/W Trim · P Magnet · N Snap'
            : zh
              ? '原版习惯：V 选择 · C 刀片 · B 分割 · S 吸附 · Z 适应'
              : 'Classic style: V Select · C Blade · B Split · S Snap · Z Fit'}
        </span>
      </div>
      <div className="dc-sc-preset-seg" role="radiogroup" aria-label={zh ? '快捷键方案' : 'Keymap Preset'}>
        <button
          type="button"
          role="radio"
          aria-checked={preset === 'jianying'}
          data-testid="shortcut-preset-jianying"
          className={`dc-sc-preset-btn${preset === 'jianying' ? ' active' : ''}`}
          onClick={() => pick('jianying')}
        >
          {zh ? '剪映专业版' : 'JianYing'}
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={preset === 'directcut'}
          data-testid="shortcut-preset-directcut"
          className={`dc-sc-preset-btn${preset === 'directcut' ? ' active' : ''}`}
          onClick={() => pick('directcut')}
        >
          {zh ? 'DirectCut 原版' : 'Classic'}
        </button>
      </div>
    </div>
  )
}

/**
 * 共享可录制快捷键分组列表（零重复行渲染）。
 */
export const ShortcutEditableGroups: React.FC<{
  groups: ShortcutGroupView[]
  bindings: Record<ShortcutActionId, string>
  recordingId: ShortcutActionId | null
  setRecordingId: (id: ShortcutActionId | null) => void
  language: AppLanguage
  headingMarginBottom?: number
  hidePresetSwitcher?: boolean
  onToast?: (msg: string, ms?: number) => void
}> = ({ groups, bindings, recordingId, setRecordingId, language, headingMarginBottom = 6, hidePresetSwitcher = false, onToast }) => {
  const wb = getWaveBTranslations(language)
  const preset = getActiveShortcutPreset()
  return (
    <>
      {!hidePresetSwitcher && <ShortcutPresetSwitcher language={language} onToast={onToast} />}
      {groups.map((g) => (
        <div key={g.id} className="shortcuts-group">
          <div className="section-label" style={{ marginBottom: headingMarginBottom }}>
            {g.title}
          </div>
          <div className="shortcuts-list">
            {g.items.map((def) => {
              const curCombo = bindings[def.id]
              const isCustom = curCombo !== getEffectiveDefaultCombo(def.id, preset)
              const isRecording = recordingId === def.id
              return (
                <div key={def.id} className="shortcut-row">
                  <span className="shortcut-desc">{getShortcutLabel(def.id, language)}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`shortcut-kbd-btn mono ${isRecording ? 'recording' : ''} ${isCustom ? 'custom' : ''}`}
                      onClick={() => setRecordingId(isRecording ? null : def.id)}
                      title={wb.scRecordPrompt}
                    >
                      {isRecording ? wb.scRecordPrompt : formatComboDisplay(curCombo)}
                    </button>
                    {isCustom && !isRecording && (
                      <button
                        type="button"
                        className="shortcut-reset-btn"
                        onClick={() => resetOneShortcut(def.id)}
                        title={wb.scResetOne}
                      >
                        ↺
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </>
  )
}
