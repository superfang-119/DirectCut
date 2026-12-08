import React, { useEffect, useMemo, useState } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { setShortcutRecordingActive } from '../hooks/useEditorShortcuts'
import { getTranslations, type AppLanguage } from '../i18n'
import { getExtraTranslations } from '../i18nExtra'
import { getWaveBTranslations } from '../i18nWaveB'
import {
  eventToCombo,
  formatComboDisplay,
  getResolvedShortcuts,
  getShortcutLabel,
  rebindShortcut,
  resetAllShortcuts,
  resetOneShortcut,
  SHORTCUT_DEFS,
  subscribeShortcutChanges,
  type ShortcutActionId,
  type ShortcutGroupId
} from '../utils/shortcuts'

interface ShortcutsModalProps {
  language: AppLanguage
  onClose: () => void
  onToast?: (msg: string, ms?: number) => void
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ language, onClose, onToast }) => {
  const tr = getTranslations(language)
  const ex = getExtraTranslations(language)
  const wb = getWaveBTranslations(language)

  const [query, setQuery] = useState('')
  const [bindings, setBindings] = useState<Record<ShortcutActionId, string>>(() => getResolvedShortcuts())
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null)
  const dialogRef = useDialogA11y(true, onClose, { busy: recordingId !== null })

  useEffect(() => {
    return subscribeShortcutChanges(() => {
      setBindings(getResolvedShortcuts())
    })
  }, [])

  // Keep global recorder gate in sync & capture next key combination when recording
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

  const groupMeta: Array<{ id: ShortcutGroupId; title: string }> = [
    { id: 'playback', title: ex.scGroupPlayback },
    { id: 'timeline', title: ex.scGroupTimeline },
    { id: 'workspace', title: ex.scGroupWorkspace }
  ]

  const q = query.trim().toLowerCase()
  const filteredByGroup = useMemo(() => {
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
  }, [bindings, language, q, ex.scGroupPlayback, ex.scGroupTimeline, ex.scGroupWorkspace])

  const hasAnyCustom = SHORTCUT_DEFS.some((d) => bindings[d.id] !== d.defaultCombo)

  return (
    <div
      className="modal-backdrop"
      data-shortcut-surface="modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !recordingId) onClose()
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={ex.shortcutsTitle}
        className="modal-sheet shortcuts-sheet shortcuts-sheet-wide"
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{ex.shortcutsTitle}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{ex.shortcutsSubtitle}</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="text"
              className="search-box"
              style={{ margin: 0, width: 190, height: 26 }}
              placeholder={wb.scSearchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {hasAnyCustom && (
              <button
                type="button"
                className="tool-btn"
                style={{ height: 26 }}
                onClick={() => {
                  setRecordingId(null)
                  resetAllShortcuts()
                }}
              >
                {wb.scResetAll}
              </button>
            )}
            <button className="tool-btn" onClick={onClose} title={`${tr.close} (Esc)`}>
              ✕
            </button>
          </div>
        </div>

        <div className="shortcuts-grid">
          {filteredByGroup.map((g) => (
            <div key={g.id} className="shortcuts-group">
              <div className="section-label" style={{ marginBottom: 8 }}>{g.title}</div>
              <div className="shortcuts-list">
                {g.items.map((def) => {
                  const curCombo = bindings[def.id]
                  const isCustom = curCombo !== def.defaultCombo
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
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button className="pill-btn" onClick={onClose}>
            {ex.shortcutsDone}
          </button>
        </div>
      </div>
    </div>
  )
}
